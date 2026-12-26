/**
 * The frontmatter change that puts a ticket in the queue, and the rule that refuses it.
 * WHY-NOT refuse a ticket with an unclosed dependency: `queued` means handed off, and the read
 * side already keeps such a ticket from starting.
 * Pure: the caller saves. Only the ticket's OWN file ever changes; how the tickets behind it react
 * is a read rule (`ticket-queue.ts`).
 */

import { DepGraph } from "./dep-graph.js";
import type { DoneStatuses } from "./done-statuses.js";
import { StatusUpdate } from "./status-update.js";
import { type Ticket, TICKET_STATUS_QUEUED, TicketField } from "./ticket.js";

/** The requested `queued_behind` would put a ticket behind itself. Nothing was written. */
export class QueueCycleError extends Error {
    constructor(
        readonly ticketId: string,
        /** From the requested ticket ahead to `ticketId`, each behind the next; `[ticketId]` for "behind itself". */
        readonly pathIds: readonly string[],
    ) {
        super(QueueCycleError.describe(ticketId, pathIds));
        // WHY spelled out rather than `new.target.name`: the bundler renames classes.
        this.name = "QueueCycleError";
    }

    private static describe(ticketId: string, pathIds: readonly string[]): string {
        const [aheadId, ...rest] = pathIds;
        if (rest.length === 0) {
            return `cannot queue ${ticketId} behind itself`;
        }
        const directlyBehindId = pathIds[pathIds.length - 2];
        const fix =
            `Move ${directlyBehindId} first: ticket queue ${directlyBehindId} --behind <other id>, ` +
            `or ticket reopen ${directlyBehindId}, then ticket queue ${directlyBehindId}`;
        return (
            `cannot queue ${ticketId} behind ${aheadId}: ${aheadId} is already behind it (${pathIds.join(" -> ")}). ${fix}`
        );
    }
}

export class QueueUpdate {
    /**
     * `ticket` in the queue, or `undefined` when it already is there as asked (nothing to save).
     *
     * @param tickets the whole store: queue chains are looked up in it.
     * @param behindIds FULL ids that become `queued_behind`; `[]` = by priority and queue time.
     *   For a ticket that is already queued `[]` changes nothing, and other ids move it without a
     *   new status stamp: it keeps its waiting time.
     * @throws QueueCycleError when `ticket` would come behind itself.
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
        for (const behindId of behindIds) {
            const pathIds = QueueUpdate.queuedBehindPath(behindId, ticket.id, graph);
            if (pathIds !== undefined) {
                throw new QueueCycleError(ticket.id, pathIds);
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

    /** Removed first, so that `queued_behind` is the first field after a move too, as when it is new. */
    private static behind(ticket: Ticket, behindIds: readonly string[]): Ticket {
        return behindIds.length === 0
            ? ticket
            : ticket.withoutField(TicketField.QUEUED_BEHIND).withArrayField(TicketField.QUEUED_BEHIND, behindIds);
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
