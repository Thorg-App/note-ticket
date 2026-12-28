/**
 * The file-backed `TicketManager`: the same on-disk behavior as the CLI commands, reusing
 * the same core pieces (`NewTicketDocument`, `StatusUpdate`, `TicketNote`, `TicketStore`),
 * so a library consumer and `tk` produce byte-identical files.
 */

import { resolve } from "node:path";

import { type Clock, SystemClock } from "../core/clock.js";
import { EpicAutoClose } from "../core/epic-auto-close.js";
import { Git } from "../core/git.js";
import { type IdResolution, IdResolver } from "../core/id.js";
import { CreateOptionsDefaults, NewTicketDocument, type NewTicketFacts } from "../core/new-ticket.js";
import { QueueUpdate } from "../core/queue-update.js";
import { Slug } from "../core/slug.js";
import { StatusUpdate } from "../core/status-update.js";
import { Ticket, TICKET_STATUS_QUEUED, type TicketStatus } from "../core/ticket.js";
import { CounterTicketIdSource } from "../core/ticket-id-counter.js";
import { TicketNote } from "../core/ticket-note.js";
import { TicketsDirectory, TicketStore } from "../core/ticket-store.js";
import { TicketStoreRules } from "../core/ticket-store-rules.js";
import type { NewTicketInput, TicketManager } from "./ticket-manager.js";
import { AmbiguousTicketIdError, PlainCloseRefusedError, UnknownStatusRefusedError, TicketNotFoundError } from "./ticket-manager-error.js";

/** The `assignee:` line is omitted entirely when `git config user.name` says nothing. */
const NO_ASSIGNEE = "";

/**
 * The `type` of the `process.emitWarning` a counter fallback raises. WHY emitWarning, not a
 * raw stderr write: it reaches stderr by default, yet a consumer can route it
 * (`process.on("warning")`) or silence it (`--no-warnings`).
 */
export const TICKET_ID_COUNTER_WARNING_TYPE = "TicketIdCounterWarning";

/**
 * The non-deterministic collaborators, injectable so a test asserting written bytes can
 * hold them still. Every omitted one is the real thing.
 */
export interface FileTicketManagerOptions {
    readonly clock?: Clock;
    /**
     * Default: the CLI's rule — a `tid_<N>_e` id claimed from the shared counter
     * (`TICKET_ID_COUNTER_URL`, read HERE at construction; empty = off), else a random `tid_` id plus a
     * `process.emitWarning`. The claim BLOCKS the event loop for up to the counter timeout.
     */
    readonly newTicketId?: () => string;
    /** Source of the assignee used when `create`'s input has none. */
    readonly defaultAssignee?: () => string;
}

export class FileTicketManager implements TicketManager {
    private readonly store: TicketStore;
    private readonly clock: Clock;
    private readonly newTicketId: () => string;
    private readonly defaultAssignee: () => string;
    /** The directory `create` records as `created_from_dir`; `undefined` writes no such line. */
    private readonly createdFromCwd: string | undefined;

    private constructor(store: TicketStore, options: FileTicketManagerOptions, createdFromCwd: string | undefined) {
        this.store = store;
        this.createdFromCwd = createdFromCwd;
        this.clock = options.clock ?? new SystemClock();
        this.newTicketId =
            options.newTicketId ??
            CounterTicketIdSource.forEnvironment(process.env, (warning) =>
                process.emitWarning(warning, TICKET_ID_COUNTER_WARNING_TYPE),
            );
        this.defaultAssignee = options.defaultAssignee ?? (() => Git.configuredUserName() ?? NO_ASSIGNEE);
    }

    /**
     * A manager over an explicit tickets directory (need not exist yet — `create` makes it).
     * There is no "run from" directory, so `create` writes no `created_from_dir` line.
     */
    static forDirectory(ticketsDir: string, options: FileTicketManagerOptions = {}): FileTicketManager {
        return new FileTicketManager(new TicketStore(ticketsDir), options, undefined);
    }

    /**
     * A manager over the directory the CLI would use from `cwd` (`TicketsDirectory.resolve`):
     * the topmost folder config, else the global config, else `<git-repo-root>/_tickets`. `create` records `cwd` as `created_from_dir`, as the CLI does.
     *
     * @throws Error when no config applies and `cwd` is not inside a git repository.
     * @throws TicketConfigError / FileSystemError for a config that cannot be read or understood, or that names a missing tickets repo.
     */
    static forRepository(cwd: string = process.cwd(), options: FileTicketManagerOptions = {}): FileTicketManager {
        const resolution = TicketsDirectory.resolve(cwd);
        if (resolution.kind === "no-git-repo") {
            throw new Error(`'${cwd}' is not inside a git repository`);
        }
        // WHY resolved now: a relative `cwd` must not be re-read against a later `process.chdir`.
        return new FileTicketManager(TicketStore.at(resolution), options, resolve(cwd));
    }

    get ticketsDir(): string {
        return this.store.ticketsDir;
    }

    list(): readonly Ticket[] {
        return this.store.loadAll();
    }

    get(id: string): Ticket {
        return FileTicketManager.resolved(this.list(), id);
    }

    create(input: NewTicketInput): Ticket {
        const options = CreateOptionsDefaults.resolved(input);
        // As the CLI orders it: resolve the parent BEFORE writing anything, so an
        // unresolvable parent creates no file.
        // WHY the parent first: claiming an id is a remote write when the counter is used.
        const parentId = options.parent === "" ? "" : this.get(options.parent).id;
        const facts: NewTicketFacts = {
            id: this.newTicketId(),
            now: this.clock.nowIso(),
            parentId,
            replacedIds: [],
            assignee: options.assignee ?? this.defaultAssignee(),
            createdFromDir: this.createdFromCwd === undefined ? "" : this.store.createdFromDir(this.createdFromCwd),
        };
        this.store.ensureDir();
        const title = NewTicketDocument.titleOf(options);
        const filename = Slug.uniqueFilename(title, (candidate) => this.store.topLevelFileExists(candidate));
        const ticket = new Ticket(this.store.pathForNewTicket(filename), NewTicketDocument.of(options, facts));
        this.store.saveNew(ticket);
        return ticket;
    }

    setStatus(id: string, status: TicketStatus): Ticket {
        const rules = this.rules();
        const tickets = this.list();
        const ticket = FileTicketManager.resolved(tickets, id);
        if (status === TICKET_STATUS_QUEUED) {
            const queued = QueueUpdate.queued(ticket, tickets, [], this.clock.nowIso(), rules.doneStatuses);
            if (queued === undefined) {
                return ticket;
            }
            this.store.save(queued);
            return queued;
        }
        const refusedTag = rules.plainCloseRefusedTag(ticket, status);
        if (refusedTag !== undefined) {
            throw new PlainCloseRefusedError(ticket.id, refusedTag, rules.doneStatuses.insteadOfPlainClosed);
        }
        const unknownTag = rules.unknownStatusTag(ticket, status);
        if (unknownTag !== undefined) {
            throw new UnknownStatusRefusedError(ticket.id, unknownTag, status, rules.allowedStatusesFor(ticket));
        }
        const updated = StatusUpdate.applied(ticket, status, this.clock.nowIso(), rules.doneStatuses);
        this.store.save(updated);
        return updated;
    }

    autoCloseEpics(): readonly Ticket[] {
        const closed = EpicAutoClose.closedEpics(this.list(), this.clock.nowIso(), this.rules().doneStatuses);
        for (const epic of closed) {
            this.store.save(epic);
        }
        return closed;
    }

    addNote(id: string, note: string): void {
        const ticket = this.get(id);
        this.store.appendTo(ticket, TicketNote.appendedTo(ticket.text(), note, this.clock.nowIso()));
    }

    save(ticket: Ticket): void {
        this.store.save(ticket);
    }

    /**
     * The store root's config rules, read on every call as the CLI reads them per command, so a
     * long-lived manager sees an edited config.
     */
    private rules(): TicketStoreRules {
        return TicketStoreRules.forStoreRoot(this.store.storeRoot);
    }

    /** The ONE place an `IdResolution` becomes this facade's thrown errors. */
    private static resolved(tickets: readonly Ticket[], search: string): Ticket {
        const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
        const resolution: IdResolution = new IdResolver(
            tickets.map((ticket) => ({ id: ticket.id, path: ticket.path })),
        ).resolve(search);
        switch (resolution.kind) {
            case "resolved":
                // The candidate came from `tickets`, so the map lookup cannot miss.
                return byId.get(resolution.candidate.id) as Ticket;
            case "not-found":
                throw new TicketNotFoundError(resolution.search);
            case "ambiguous":
                throw new AmbiguousTicketIdError(
                    resolution.search,
                    resolution.candidates.map((candidate) => candidate.id),
                );
        }
    }
}
