/**
 * The ticket entity: a markdown file's frontmatter + body, plus the path it was
 * loaded from. Field names mirror the on-disk keys.
 */

import type { CustomTicketStatus } from "./custom-ticket-status.js";
import { Frontmatter, FrontmatterValue, type FrontmatterJsonValue, TicketDocument } from "./frontmatter.js";

// Statuses `create`/`status` accept. `done` also occurs in legacy files.

/** What `create` writes, and what `reopen` returns a ticket to. */
export const TICKET_STATUS_OPEN = "open";
/** Being worked on — still "active", so `ready`/`blocked` list it. */
export const TICKET_STATUS_IN_PROGRESS = "in_progress";
/** Work is over; a closed dependency no longer blocks. */
export const TICKET_STATUS_CLOSED = "closed";
/** Legacy status found in old files; `create`/`status` never write it. */
export const TICKET_STATUS_DONE = "done";
/**
 * Deferred to the future. NOT "active" (`ready`/`blocked` skip it), yet NOT finished
 * either — a punted dependency still blocks its dependents.
 */
export const TICKET_STATUS_PUNTED = "punted";
/**
 * Handed off: starts at its turn, once its `deps` are closed; no one works on it yet
 * (`in_progress` means someone does). The order, and what may start, is `TicketQueue`'s.
 * Like `punted`: NOT active (`ready`/`blocked` skip it), and a queued dependency still blocks
 * its dependents.
 */
export const TICKET_STATUS_QUEUED = "queued";

/** The built-in statuses. `TicketStatus` also admits a validated `CustomTicketStatus`. */
export const VALID_TICKET_STATUSES = [
    TICKET_STATUS_OPEN,
    TICKET_STATUS_IN_PROGRESS,
    TICKET_STATUS_CLOSED,
    TICKET_STATUS_PUNTED,
    TICKET_STATUS_QUEUED,
] as const;

/** One of `VALID_TICKET_STATUSES`. */
export type BuiltInTicketStatus = (typeof VALID_TICKET_STATUSES)[number];

/**
 * A status this CLI is willing to WRITE: a built-in one, or a custom name that passed
 * `CustomTicketStatusParser.of`. A mistyped status literal anywhere downstream is a type error
 * rather than a runtime `invalid status`, because a raw string is not a `CustomTicketStatus`.
 *
 * WHY it does not describe what is ON DISK: frontmatter is hand-editable, so `Ticket.status`
 * is arbitrary text (the legacy `done`, or a typo). Text becomes a `TicketStatus` in exactly
 * one place — the parse at the CLI boundary — and everything past that point is typed.
 */
export type TicketStatus = BuiltInTicketStatus | CustomTicketStatus;

/** Priority when the field is absent — 0 is highest, 4 lowest. */
export const DEFAULT_PRIORITY = "2";

/**
 * The `type` of a ticket that TRACKS other tickets instead of being work itself.
 *
 * WHY this one type is named while `bug`/`feature`/`chore` are not: `type` is free text that
 * nothing validates, and only `epic` changes behavior — an epic is excluded from `ready`
 * (nobody "works on" it) and is what `auto-close-epics` acts on.
 */
export const TICKET_TYPE_EPIC = "epic";

/** The ordinary processing profile. */
export const TICKET_PROFILE_STANDARD = "standard";
/** A profile calling for heavier processing than the default. */
export const TICKET_PROFILE_HIGHER = "higher";

/** The values the `profile` field accepts — the argument `ticket profile` takes. */
export const VALID_TICKET_PROFILES = [TICKET_PROFILE_STANDARD, TICKET_PROFILE_HIGHER] as const;

/**
 * A profile this CLI is willing to WRITE, as a compile-time union — the same guard the
 * status union gives (see `TicketStatus`): a mistyped literal downstream is a type error.
 *
 * WHY optional and never defaulted: unlike `status` or `priority`, a ticket has NO profile
 * until one is set explicitly, so the field is simply absent rather than carrying a default.
 */
export type TicketProfile = (typeof VALID_TICKET_PROFILES)[number];

/**
 * The on-disk frontmatter key names, in one place.
 *
 * WHY exported: the write commands address fields by name (`status`, `closed_iso`, `deps`,
 * …) and a second spelling of a key in a command module would be a silent data-model fork.
 */
export class TicketField {
    static readonly ID = "id";
    static readonly TITLE = "title";
    static readonly STATUS = "status";
    static readonly DEPS = "deps";
    /** Optional: ids a queued ticket comes after (`TicketQueue`). */
    static readonly QUEUED_BEHIND = "queued_behind";
    static readonly LINKS = "links";
    /** Optional: ids of the tickets this one replaces. Each of them names this one in `replaced_by`. */
    static readonly REPLACES = "replaces";
    /** Optional: ids of the tickets that replace this one. The other side of `replaces`. */
    static readonly REPLACED_BY = "replaced_by";
    static readonly TAGS = "tags";
    static readonly PRIORITY = "priority";
    static readonly ASSIGNEE = "assignee";
    /** Optional: who leads the ticket (`DoneStatuses.countsAsClosedFor` compares it). */
    static readonly LEADER = "leader";
    static readonly PROFILE = "profile";
    static readonly PARENT = "parent";
    static readonly TYPE = "type";
    /** Hyphenated on disk, unlike every other key. */
    static readonly EXTERNAL_REF = "external-ref";
    static readonly CREATED_ISO = "created_iso";
    static readonly STATUS_UPDATED_ISO = "status_updated_iso";
    static readonly CLOSED_ISO = "closed_iso";
    /** Where `create` was run from, relative to the directory holding `_tickets`. */
    static readonly CREATED_FROM_DIR = "created_from_dir";
}

/** Key `query` appends after the frontmatter fields. */
export const JSON_KEY_FULL_PATH = "full_path";

/**
 * One ticket file, in memory.
 *
 * IMMUTABLE: every `with…` method returns a NEW ticket and changes nothing on disk. Persist
 * the result with `TicketManager.save` / `TicketStore.save`.
 *
 * Accessors return INTERPRETED values (quotes stripped, arrays split); the mutators take RAW
 * frontmatter text, exactly as it is to appear after the `key: `.
 */
export class Ticket {
    constructor(
        /** Path of the file this ticket was read from — the path `save` writes back to. */
        readonly path: string,
        /** Frontmatter block + body, preserving the file's bytes and key order. */
        readonly document: TicketDocument,
    ) {}

    /** Parse file text. Does NOT validate that it is a ticket — `TicketStore.load` does that. */
    static parse(path: string, text: string): Ticket {
        return new Ticket(path, TicketDocument.parse(text));
    }

    /** The frontmatter block, for fields this class has no named accessor for. */
    get frontmatter(): Frontmatter {
        return this.document.frontmatter;
    }

    /**
     * Stable identity. Empty only for a corrupt file: `TicketStore.load` rejects such a
     * file with a `CorruptTicketFileError`, so a ticket obtained from the store always has one.
     */
    get id(): string {
        return this.frontmatter.getString(TicketField.ID) ?? "";
    }

    /** Title with the surrounding quotes stripped; inner escapes kept as on disk. */
    get title(): string {
        return this.frontmatter.getString(TicketField.TITLE) ?? "";
    }

    /** The title as its author typed it: `title` without the escapes the file needs. */
    get titleText(): string {
        return this.textField(TicketField.TITLE);
    }

    /** The text under `key`, unescaped, a list as `[a, b]`; `""` when the field is absent. */
    textField(key: string): string {
        return this.frontmatter.getText(key) ?? "";
    }

    /**
     * The status text as the file spells it — deliberately NOT a `TicketStatus`: a
     * hand-edited or legacy file may hold anything (`done`, a typo, nothing at all), and
     * narrowing it here would be a lie about the bytes on disk.
     */
    get status(): string {
        return this.frontmatter.getString(TicketField.STATUS) ?? "";
    }

    /**
     * The id array under `key` (inline or a YAML block list), empty when the field is absent.
     *
     * WHY public: `TicketRelation` addresses `deps`/`links` by field name and MUST read them
     * exactly as the accessors below do — two expressions of "an id array of this ticket"
     * would drift the moment either side started normalizing.
     */
    arrayField(key: string): readonly string[] {
        return this.frontmatter.getArray(key);
    }

    /** Ids this ticket waits on, in file order. NOT deduplicated — the file may repeat one. */
    get deps(): readonly string[] {
        return this.arrayField(TicketField.DEPS);
    }

    /** Ids this ticket comes after in the queue; each holds it only while itself queued. */
    get queuedBehind(): readonly string[] {
        return this.arrayField(TicketField.QUEUED_BEHIND);
    }

    /** Ids of related tickets. `link` keeps this symmetric, but hand edits need not. */
    get links(): readonly string[] {
        return this.arrayField(TicketField.LINKS);
    }

    /** Ids of the tickets this one replaces, as this file says it; hand edits can miss a side. */
    get replaces(): readonly string[] {
        return this.arrayField(TicketField.REPLACES);
    }

    /** Ids of the tickets that replace this one, as this file says it; hand edits can miss a side. */
    get replacedBy(): readonly string[] {
        return this.arrayField(TicketField.REPLACED_BY);
    }

    get tags(): readonly string[] {
        return this.arrayField(TicketField.TAGS);
    }

    /** Raw priority text, defaulted — kept a string because it is echoed verbatim. */
    get priority(): string {
        const priority = this.frontmatter.getString(TicketField.PRIORITY);
        return priority === undefined || priority === "" ? DEFAULT_PRIORITY : priority;
    }

    /** When the status was last set, `""` when the file does not say. */
    get statusUpdatedIso(): string {
        return this.frontmatter.getString(TicketField.STATUS_UPDATED_ISO) ?? "";
    }

    /** `""` when the file carries no `assignee` line. */
    get assignee(): string {
        return this.frontmatter.getString(TicketField.ASSIGNEE) ?? "";
    }

    /** Who leads the ticket, `""` when the file carries no `leader` line. */
    get leader(): string {
        return this.frontmatter.getString(TicketField.LEADER) ?? "";
    }

    /** Free-text `type` as the file spells it (`task`, `epic`, …), `""` when absent. */
    get type(): string {
        return this.frontmatter.getString(TicketField.TYPE) ?? "";
    }

    /** A container ticket rather than work — see `TICKET_TYPE_EPIC`. */
    get isEpic(): boolean {
        return this.type === TICKET_TYPE_EPIC;
    }

    /** FULL id of the parent ticket, `""` when there is none. */
    get parent(): string {
        return this.frontmatter.getString(TicketField.PARENT) ?? "";
    }

    /** Exactly `status == "closed"` — the legacy `done` is NOT closed here; see `isFinished`. */
    get isClosed(): boolean {
        return this.status === TICKET_STATUS_CLOSED;
    }

    /**
     * Work is over: `closed`, or the legacy `done`.
     *
     * WHY this is NOT `isClosed`: the two notions are deliberately different in bash. The
     * `closed` listing selects `status == "closed" || status == "done"`, while dependency
     * resolution (`ready`/`blocked`) compares against `"closed"` alone, so a `done`
     * dependency still blocks. Verified against ./ticket; collapsing them would change
     * either the listing or the graph.
     */
    get isFinished(): boolean {
        return this.isClosed || this.status === TICKET_STATUS_DONE;
    }

    /** Markdown after the closing `---`, verbatim (the description, `## Notes`, …). */
    get body(): string {
        return this.document.body();
    }

    hasTag(tag: string): boolean {
        return this.tags.includes(tag);
    }

    /**
     * The `query` record: frontmatter fields in file order, then `full_path`.
     * A `full_path` field already in the frontmatter is overwritten, matching the
     * bash emitter where the appended pair wins in any JSON parser.
     */
    toJsonRecord(): Record<string, FrontmatterJsonValue> {
        return { ...this.frontmatter.toJsonRecord(), [JSON_KEY_FULL_PATH]: this.path };
    }

    /**
     * `toJsonRecord` as one compact JSON line, no trailing newline: the unit `query`
     * emits per ticket and `create` prints for the ticket it just wrote (bash shares one
     * `_file_to_jsonl` between the two, and so does this).
     *
     * DIVERGENCE (deliberate): bash escapes only `\` and `"`, so a value containing a raw
     * control character — reachable via `tk create $'tab\there'` — produces a line that is
     * not valid JSON and that `jq` rejects. `JSON.stringify` escapes it properly.
     */
    toJsonText(): string {
        return JSON.stringify(this.toJsonRecord());
    }

    /**
     * This ticket with `key` set to `rawValue` — the RAW on-disk text, so a value that needs
     * quoting (a title) or brackets (an array) must arrive already quoted or bracketed. Use
     * `TicketField` for `key`.
     *
     * An existing key keeps its position; a NEW key becomes the FIRST field (see
     * `Frontmatter.withField` for why).
     */
    withField(key: string, rawValue: string): Ticket {
        return this.withFrontmatter(this.frontmatter.withField(key, rawValue));
    }

    /** This ticket without `key`. Idempotent — an absent key returns an equivalent ticket. */
    withoutField(key: string): Ticket {
        return this.withFrontmatter(this.frontmatter.withoutField(key));
    }

    /** `withField` for id arrays: `["a", "b"]` is written as the inline `[a, b]`, also over a YAML block list. */
    withArrayField(key: string, items: readonly string[]): Ticket {
        return this.withField(key, FrontmatterValue.serializeArray(items));
    }

    /** The whole file as text — byte-identical to what was parsed when nothing changed. */
    text(): string {
        return this.document.text();
    }

    private withFrontmatter(frontmatter: Frontmatter): Ticket {
        return new Ticket(this.path, this.document.withFrontmatter(frontmatter));
    }
}
