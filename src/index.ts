/**
 * Public entry point of the npm package: the `TicketManager` facade plus the core types a
 * consumer needs to use it. `src/cli/` is deliberately NOT exported — the CLI is reachable
 * as the `ticket` bin, not as an API.
 *
 * The rule for what belongs here: every type NAMED IN A PUBLIC SIGNATURE must be exported,
 * or a consumer can read the value but cannot declare a variable holding it. `docs/npm-library.md`
 * is the prose guide to this surface.
 */

export type { NewTicketInput, TicketManager } from "./lib/ticket-manager.js";
export { FileTicketManager, type FileTicketManagerOptions, TICKET_ID_COUNTER_WARNING_TYPE } from "./lib/file-ticket-manager.js";
export { AmbiguousTicketIdError, PlainCloseRefusedError, TicketNotFoundError } from "./lib/ticket-manager-error.js";

export {
    Ticket,
    TicketField,
    TICKET_STATUS_OPEN,
    TICKET_STATUS_IN_PROGRESS,
    TICKET_STATUS_CLOSED,
    TICKET_STATUS_DONE,
    TICKET_STATUS_PUNTED,
    TICKET_STATUS_QUEUED,
    TICKET_TYPE_EPIC,
    VALID_TICKET_STATUSES,
    type BuiltInTicketStatus,
    type TicketStatus,
} from "./core/ticket.js";
export {
    CustomTicketStatusParser,
    InvalidTicketStatusError,
    TicketStatusLookalikeError,
    type CustomTicketStatus,
    CUSTOM_TICKET_STATUS_RULE,
} from "./core/custom-ticket-status.js";
export type { CreateOptions } from "./core/new-ticket.js";
// The frontmatter layer `Ticket.frontmatter` / `Ticket.document` hand back: without these a
// consumer cannot name the type of what those accessors return.
export {
    Frontmatter,
    FrontmatterValue,
    TicketDocument,
    type FrontmatterEntry,
    type FrontmatterJsonValue,
} from "./core/frontmatter.js";
export { TicketChangedMeanwhileError, TicketStore, TicketsDirectory, type TicketsDirResolution } from "./core/ticket-store.js";
export { TicketId, IdResolver, type IdCandidate, type IdResolution } from "./core/id.js";
export {
    CounterTicketIdSource,
    TICKET_ID_COUNTER_URL_ENV,
    type AsyncHttpPost,
    type TicketIdWarning,
} from "./core/ticket-id-counter.js";
export type { HttpPostResult } from "./core/sync-http-post.js";
export type { SingleFileCommitResult } from "./core/git.js";
export { TicketCommit, type TicketCommitOptions, type TicketCommitResult } from "./core/ticket-commit.js";
export { TicketRelation, type RelationAddition } from "./core/ticket-relations.js";
// `DepGraph.build` and `EpicAutoClose.closedEpics` take the store's `DoneStatuses`
// (`TicketStoreRules.forStoreRoot(root).doneStatuses`, or `DoneStatuses.DEFAULT` without a store).
export { DoneStatuses } from "./core/done-statuses.js";
export { BoardLayout, type Board, type BoardSection, type FilledBoardSection } from "./core/board.js";
export { FieldSchema, type FieldType } from "./core/field-schema.js";
export { TicketStoreRules, type DeclaredField, type MissingCreateValue } from "./core/ticket-store-rules.js";
export { DepGraph, type BlockedTicket, type DepCycle, type TreeOptions, type TreeRow } from "./core/dep-graph.js";
export { TicketQueue, type QueueEntry, type QueueEntryState } from "./core/ticket-queue.js";
export {
    QueueCycleError,
    QueueUpdate,
    UnclosedDepsError,
    type DependencyAddition,
    type UnclosedDep,
} from "./core/queue-update.js";
// The pure computation behind `TicketManager.autoCloseEpics`, for a consumer that wants to
// PREVIEW a run (or apply it through its own persistence) instead of writing files.
export { EpicAutoClose } from "./core/epic-auto-close.js";
export { type Clock, SystemClock, FixedClock } from "./core/clock.js";
export {
    CorruptTicketFileError,
    MissingFrontmatterBlockError,
    MissingTicketIdError,
} from "./core/ticket-file-error.js";
export { FileSystemError, type FileOperation } from "./core/file-system-error.js";
export { TicketConfigError, type TicketsRepoRedirect } from "./core/ticket-config.js";
