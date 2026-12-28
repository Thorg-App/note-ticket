/**
 * The public library facade another package takes a dependency on.
 *
 * Interface only — the file-backed implementation lives in `file-ticket-manager.ts`, so a
 * consumer (or a test double) can depend on this contract without pulling in any I/O.
 */

import type { CreateOptions } from "../core/new-ticket.js";
import type { Ticket, TicketStatus } from "../core/ticket.js";

/**
 * What a new ticket is created from. Every omitted field takes the same default the
 * `tk create` CLI uses (title `Untitled`, priority `2`, type `task`, assignee from
 * `git config user.name`, everything else empty/omitted).
 *
 * Values are written RAW, exactly as the CLI writes its flags: `tags` is a comma-separated
 * string, and `priority`/`type` are not validated.
 *
 * WHY no config-declared fields (`create --<field>` in the CLI): the library applies no store
 * rules, so it would write unvalidated keys. Add them with `Ticket.withField` + `save`.
 */
export type NewTicketInput = Partial<Omit<CreateOptions, "declaredFieldValues">>;

/**
 * Manages the tickets of one tickets directory (by default the one the CLI resolves — see
 * `FileTicketManager.forRepository`).
 *
 * Ids: every `id` parameter accepts a partial id with the CLI's resolution rules (core's
 * `IdResolver`: digits alone name `tid_<digits>_e` exactly, else exact beats substring,
 * several matches at the winning tier are an error). Methods taking an id throw
 * `TicketNotFoundError` / `AmbiguousTicketIdError` (see `ticket-manager-error.ts`).
 *
 * Corrupt files: any method that reads tickets throws core's `CorruptTicketFileError`
 * when a `.md` file under the tickets directory has no frontmatter block or no `id`.
 * OS-level failures (permissions, read-only checkout) surface as core's `FileSystemError`.
 * A shared-store config that cannot be understood throws core's `TicketConfigError` (`forRepository`).
 *
 * Concurrency: writes are atomic per file (write-then-rename), but there is no cross-file
 * locking — last write wins, exactly as with the CLI.
 */
export interface TicketManager {
    /** Absolute-or-as-given path of the tickets directory this manager operates on. */
    readonly ticketsDir: string;

    /** Every ticket, in byte-wise path order (the order `tk ls`/`tk query` list them). */
    list(): readonly Ticket[];

    /** The ticket `id` resolves to. */
    get(id: string): Ticket;

    /**
     * Create a new ticket file at the top level of the tickets directory (creating the
     * directory itself if needed) and return it. `input.parent` may be a partial id and is
     * stored as the full one.
     */
    create(input: NewTicketInput): Ticket;

    /**
     * Move a ticket to `status`, restamping `status_updated_iso` (and `closed_iso`, which
     * exists exactly while the ticket is closed: `closed` or one of the store's
     * `done_statuses`) — even when `status` is the one it already has. Returns the updated ticket.
     *
     * `queued` is the exception: a ticket that is already queued is returned unchanged and not
     * written, because the stamp is its place in the queue (`TicketQueue`).
     *
     * @throws PlainCloseRefusedError for `closed` on a ticket carrying a tag the store's
     *   `plain_close_refused_for_tags` lists; nothing is written.
     * @throws UnknownStatusRefusedError for a status that is neither built in nor configured, on a
     *   ticket carrying a tag in `known_statuses_only_for_tags`; nothing is written.
     */
    setStatus(id: string, status: TicketStatus): Ticket;

    /**
     * Close every epic (`type: epic`) whose dependencies are ALL closed (`closed` or one of
     * the store's `done_statuses`), and return them in
     * their closed form. Nothing else in this interface ever closes an epic — the owner's rule
     * is that the tool only makes that statement when asked to.
     *
     * An epic with NO dependencies is left alone: it tracks nothing, so nothing about it is
     * finished. Closing runs to a fixed point, so an epic that depends only on other epics
     * closed by the same call closes in that call too, and a second call right after closes
     * nothing. Reversible one ticket at a time with `setStatus(id, "open")`.
     */
    autoCloseEpics(): readonly Ticket[];

    /**
     * Append a timestamped note under the ticket's `## Notes` heading (added only if the
     * file has none). Only appends bytes — the frontmatter is untouched and a symlinked
     * ticket file stays a symlink.
     */
    addNote(id: string, note: string): void;

    /**
     * Persist a ticket you modified through its immutable `withField`/`withoutField`/
     * `withArrayField` accessors — the escape hatch for field-level edits (deps, links,
     * tags, …) this interface has no dedicated method for.
     */
    save(ticket: Ticket): void;
}
