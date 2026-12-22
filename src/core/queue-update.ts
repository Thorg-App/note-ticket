/**
 * The frontmatter changes that put a ticket in the queue or take it out, and the rules that
 * refuse them. Pure: the caller saves. Only the ticket's OWN file ever changes; how the tickets
 * behind it react is a read rule (`ticket-queue.ts`).
 */

import { DepGraph } from "./dep-graph.js";
import type { DoneStatuses } from "./done-statuses.js";
import { StatusUpdate } from "./status-update.js";
import { type Ticket, TICKET_STATUS_OPEN, TICKET_STATUS_QUEUED, TicketField } from "./ticket.js";

/** A dependency that keeps a ticket out of the queue. */
export interface UnclosedDep {
    readonly id: string;
    /** `undefined` when no ticket has this id. */
    readonly status: string | undefined;
}

/** A queued ticket may wait only for a free slot, never for other work. Nothing was written. */
export class UnclosedDepsError extends Error {
    constructor(
        readonly ticketId: string,
        /** Never empty. */
        readonly unclosedDeps: readonly UnclosedDep[],
    ) {
        const list = unclosedDeps.map((dep) => `${dep.id} [${dep.status ?? "not found"}]`).join(", ");
        // `undep` resolves both ids, so it cannot drop an id that no ticket has.
        const droppable = unclosedDeps.find((dep) => dep.status !== undefined);
        const fix =
            droppable === undefined
                ? "Remove the unknown ids from the deps line of its file"
                : `Queue it when they close, or drop a dependency: ticket undep ${ticketId} ${droppable.id}`;
        super(`cannot queue ${ticketId}: it waits on tickets that are not closed: ${list}. ${fix}`);
        // WHY spelled out rather than `new.target.name`: the bundler renames classes.
        this.name = "UnclosedDepsError";
    }
}

/** The requested `queued_behind` would put a ticket behind itself. Nothing was written. */
export class QueueCycleError extends Error {
    constructor(
        readonly ticketId: string,
        /** From the requested ticket ahead to `ticketId`, each behind the next; `[ticketId]` for "behind itself". */
        readonly pathIds: readonly string[],
        /** The ticket directly behind `ticketId` has an unclosed dep, so `queue` cannot move it. */
        directlyBehindWaitsOnDeps = false,
    ) {
        super(QueueCycleError.describe(ticketId, pathIds, directlyBehindWaitsOnDeps));
        this.name = "QueueCycleError";
    }

    private static describe(
        ticketId: string,
        pathIds: readonly string[],
        directlyBehindWaitsOnDeps: boolean,
    ): string {
        const [aheadId, ...rest] = pathIds;
        if (rest.length === 0) {
            return `cannot queue ${ticketId} behind itself`;
        }
        const directlyBehindId = pathIds[pathIds.length - 2];
        const fix = directlyBehindWaitsOnDeps
            ? `${directlyBehindId} waits on a dependency, so it cannot be queued elsewhere: ` +
              `remove the queued_behind line from its file (ticket edit ${directlyBehindId})`
            : `Move ${directlyBehindId} first: ticket queue ${directlyBehindId} --behind <other id>, ` +
              `or ticket reopen ${directlyBehindId}, then ticket queue ${directlyBehindId}`;
        return (
            `cannot queue ${ticketId} behind ${aheadId}: ${aheadId} is already behind it (${pathIds.join(" -> ")}). ${fix}`
        );
    }
}

/** A ticket that got a new dependency. */
export interface DependencyAddition {
    readonly ticket: Ticket;
    /** The unclosed deps that took the ticket out of the queue; `[]` when its status did not change. */
    readonly leftQueueForDepIds: readonly string[];
}

export class QueueUpdate {
    /**
     * `ticket` in the queue, or `undefined` when it already is there as asked (nothing to save).
     *
     * @param tickets the whole store: deps and queue chains are looked up in it.
     * @param behindIds FULL ids that become `queued_behind`; `[]` = by priority and queue time.
     *   For a ticket that is already queued `[]` changes nothing, and other ids move it without a
     *   new status stamp: it keeps its waiting time.
     * @throws QueueCycleError when `ticket` would come behind itself.
     * @throws UnclosedDepsError when a dependency is not closed.
     */
    static queued(
        ticket: Ticket,
        tickets: readonly Ticket[],
        behindIds: readonly string[],
        now: string,
        doneStatuses: DoneStatuses,
    ): Ticket | undefined {
        if (behindIds.includes(ticket.id)) {
            throw new QueueCycleError(ticket.id, [ticket.id]);
        }
        const graph = DepGraph.build(tickets, doneStatuses);
        const unclosedDepIds = QueueUpdate.unclosedDepIdsOf(ticket, graph);
        if (unclosedDepIds.length > 0) {
            throw new UnclosedDepsError(
                ticket.id,
                unclosedDepIds.map((id) => ({ id, status: graph.get(id)?.status })),
            );
        }
        for (const behindId of behindIds) {
            const pathIds = QueueUpdate.queuedBehindPath(behindId, ticket.id, graph);
            if (pathIds !== undefined) {
                const directlyBehindId = pathIds[pathIds.length - 2] as string;
                throw new QueueCycleError(ticket.id, pathIds, graph.blockerIdsOf(directlyBehindId).length > 0);
            }
        }
        const distinctBehindIds = [...new Set(behindIds)];
        if (ticket.status !== TICKET_STATUS_QUEUED) {
            const queued = StatusUpdate.applied(ticket, TICKET_STATUS_QUEUED, now, doneStatuses);
            return QueueUpdate.behind(queued, distinctBehindIds);
        }
        const isAsAsked =
            distinctBehindIds.length === 0 || distinctBehindIds.join() === ticket.queuedBehind.join();
        return isAsAsked ? undefined : QueueUpdate.behind(ticket, distinctBehindIds);
    }

    /**
     * A queued ticket that waits on a dependency goes back to `open`, keeping `queued_behind` so
     * that the tickets behind it stay behind what it was behind.
     *
     * @param ticket the ticket with the new dependency already in `deps`.
     * @param tickets the whole store; its copy of `ticket` may be the old one.
     */
    static dependencyAdded(
        ticket: Ticket,
        tickets: readonly Ticket[],
        now: string,
        doneStatuses: DoneStatuses,
    ): DependencyAddition {
        const unclosedDepIds = QueueUpdate.unclosedDepIdsOf(ticket, DepGraph.build(tickets, doneStatuses));
        if (ticket.status !== TICKET_STATUS_QUEUED || unclosedDepIds.length === 0) {
            return { ticket, leftQueueForDepIds: [] };
        }
        return {
            ticket: StatusUpdate.applied(ticket, TICKET_STATUS_OPEN, now, doneStatuses),
            leftQueueForDepIds: unclosedDepIds,
        };
    }

    /** WHY removed first: overwriting only the key line of a block list would leave its old items behind. */
    private static behind(ticket: Ticket, behindIds: readonly string[]): Ticket {
        return behindIds.length === 0
            ? ticket
            : ticket.withoutField(TicketField.QUEUED_BEHIND).withArrayField(TicketField.QUEUED_BEHIND, behindIds);
    }

    private static unclosedDepIdsOf(ticket: Ticket, graph: DepGraph): readonly string[] {
        return [...new Set(ticket.deps)].filter((depId) => !graph.isClosedFor(ticket, depId));
    }

    /**
     * The `queued_behind` chain from one ticket to another, or `undefined` when there is none.
     * Followed through EVERY status: a ticket that left the queue may come back, and the read rule
     * walks through it anyway.
     */
    private static queuedBehindPath(fromId: string, toId: string, graph: DepGraph): readonly string[] | undefined {
        const visited = new Set([fromId]);
        const paths: string[][] = [[fromId]];
        // `paths` grows while it is walked; for-of picks the new ones up, shortest first.
        for (const path of paths) {
            const lastId = path[path.length - 1] as string;
            if (lastId === toId) {
                return path;
            }
            for (const nextId of graph.get(lastId)?.queuedBehind ?? []) {
                if (!visited.has(nextId)) {
                    visited.add(nextId);
                    paths.push([...path, nextId]);
                }
            }
        }
        return undefined;
    }
}
