/**
 * The processing order of a store: what runs, what is queued, and what waits only on those.
 *
 * The order is computed at read time from facts on disk (`status: queued`, `queued_behind`, the
 * status stamp), so no command ever has to rewrite the tickets behind the one it changes.
 * Two different waits: a dependency holds until it is CLOSED; a ticket ahead in the queue holds
 * only while it is itself waiting in the queue, i.e. until it starts or leaves.
 */

import { DepGraph, TicketOrder } from "./dep-graph.js";
import type { DoneStatuses } from "./done-statuses.js";
import { type Ticket, TICKET_STATUS_IN_PROGRESS, TICKET_STATUS_PUNTED, TICKET_STATUS_QUEUED } from "./ticket.js";

/** `waiting_on_deps` wins over `queued`: a queued ticket with an unclosed dep cannot start. */
export type QueueEntryState = "in_progress" | "queued" | "waiting_on_deps";

export interface QueueEntry {
    readonly ticket: Ticket;
    readonly state: QueueEntryState;
    /** Dependencies that are not closed, unknown ids included; `[]` unless `waiting_on_deps`. */
    readonly unclosedDepIds: readonly string[];
    /** The nearest queued tickets ahead of this one; always earlier in `TicketQueue.entries`. */
    readonly queuedAheadIds: readonly string[];
}

export class TicketQueue {
    private constructor(
        /** In processing order: index + 1 is the position. */
        readonly entries: readonly QueueEntry[],
    ) {}

    /** The order depends only on the tickets' content, never on the order of `tickets`. */
    static build(tickets: readonly Ticket[], doneStatuses: DoneStatuses): TicketQueue {
        const members = new QueueMembership(DepGraph.build(tickets, doneStatuses), doneStatuses).entries();
        return new TicketQueue(new ProcessingOrder(members).entries());
    }

    /** Queued tickets that may start now, best first: deps closed and nothing queued ahead. */
    startable(): readonly Ticket[] {
        return this.entries
            .filter((entry) => entry.state === "queued" && entry.queuedAheadIds.length === 0)
            .map((entry) => entry.ticket);
    }
}

/** Decides which tickets are in the queue view and what holds each of them. */
class QueueMembership {
    private readonly unclosedDepIdsById: ReadonlyMap<string, readonly string[]>;

    constructor(
        private readonly graph: DepGraph,
        private readonly doneStatuses: DoneStatuses,
    ) {
        this.unclosedDepIdsById = new Map(
            graph.tickets().map((ticket) => [ticket.id, [...new Set(graph.blockerIdsOf(ticket.id))]]),
        );
    }

    entries(): readonly QueueEntry[] {
        const memberIds = this.memberIds();
        return this.graph
            .tickets()
            .filter((ticket) => memberIds.has(ticket.id))
            .map((ticket) => this.entryOf(ticket));
    }

    /** Running and queued tickets, then (to a fixed point) every ticket that waits ONLY on members. */
    private memberIds(): ReadonlySet<string> {
        const memberIds = new Set<string>();
        const candidates: Ticket[] = [];
        for (const ticket of this.graph.tickets()) {
            if (ticket.status === TICKET_STATUS_IN_PROGRESS || ticket.status === TICKET_STATUS_QUEUED) {
                memberIds.add(ticket.id);
            } else if (this.mayWaitInLine(ticket)) {
                candidates.push(ticket);
            }
        }
        for (;;) {
            const added = candidates.filter(
                (ticket) =>
                    !memberIds.has(ticket.id) && this.unclosedDepIdsOf(ticket).every((depId) => memberIds.has(depId)),
            );
            if (added.length === 0) {
                return memberIds;
            }
            for (const ticket of added) {
                memberIds.add(ticket.id);
            }
        }
    }

    /** WHY at least one unclosed dep: a ticket that waits on nothing and is not queued is plain backlog. */
    private mayWaitInLine(ticket: Ticket): boolean {
        return (
            this.unclosedDepIdsOf(ticket).length > 0 &&
            !ticket.isEpic &&
            ticket.status !== TICKET_STATUS_PUNTED &&
            !this.doneStatuses.meansWorkIsOver(ticket.status)
        );
    }

    private entryOf(ticket: Ticket): QueueEntry {
        const queuedAheadIds = this.queuedAheadIdsOf(ticket);
        if (ticket.status === TICKET_STATUS_IN_PROGRESS) {
            return { ticket, state: "in_progress", unclosedDepIds: [], queuedAheadIds };
        }
        const unclosedDepIds = this.unclosedDepIdsOf(ticket);
        const state = unclosedDepIds.length === 0 ? "queued" : "waiting_on_deps";
        return { ticket, state, unclosedDepIds, queuedAheadIds };
    }

    /**
     * Walks `queued_behind`: a ticket that holds its place stops the walk; any other known ticket
     * holds nothing, but the walk goes on through ITS `queued_behind`, so a ticket that left the
     * queue does not release the ones behind it from what it was behind itself.
     */
    private queuedAheadIdsOf(ticket: Ticket): readonly string[] {
        const visited = new Set([ticket.id]);
        const ahead: string[] = [];
        const pending = [...ticket.queuedBehind];
        // `pending` grows while it is walked; for-of picks the new ids up.
        for (const id of pending) {
            const candidate = this.graph.get(id);
            if (candidate === undefined || visited.has(id)) {
                continue;
            }
            visited.add(id);
            if (this.holdsItsPlace(candidate)) {
                ahead.push(id);
            } else {
                pending.push(...candidate.queuedBehind);
            }
        }
        return ahead;
    }

    /** A queued ticket that waits on deps cannot start, so it must not keep others waiting. */
    private holdsItsPlace(ticket: Ticket): boolean {
        return ticket.status === TICKET_STATUS_QUEUED && this.unclosedDepIdsOf(ticket).length === 0;
    }

    private unclosedDepIdsOf(ticket: Ticket): readonly string[] {
        return this.unclosedDepIdsById.get(ticket.id) ?? [];
    }
}

/**
 * Puts the members in line: running first, then repeatedly the best ticket whose holders (unclosed
 * deps and queued tickets ahead) are all placed. A cycle is broken at its best member, so no
 * ticket is ever dropped and nothing hangs.
 */
class ProcessingOrder {
    private readonly memberIds: ReadonlySet<string>;
    private readonly placed: QueueEntry[] = [];
    private readonly placedIds = new Set<string>();

    constructor(private readonly members: readonly QueueEntry[]) {
        this.memberIds = new Set(members.map((entry) => entry.ticket.id));
    }

    entries(): readonly QueueEntry[] {
        const running = this.members.filter((entry) => entry.state === "in_progress");
        for (const entry of running.sort(ProcessingOrder.byLongestInStatus)) {
            this.place(entry);
        }
        // Kept sorted, so the first match below is always the best one.
        let waiting = this.members.filter((entry) => entry.state !== "in_progress").sort(ProcessingOrder.byRank);
        while (waiting.length > 0) {
            const next = this.nextOf(waiting);
            this.place(next);
            waiting = waiting.filter((entry) => entry !== next);
        }
        return this.placed;
    }

    private nextOf(waiting: readonly QueueEntry[]): QueueEntry {
        const placeable = waiting.filter((entry) => this.holderIdsOf(entry).every((id) => this.placedIds.has(id)));
        return (
            placeable.find((entry) => entry.unclosedDepIds.every((id) => this.memberIds.has(id))) ??
            // Only tickets that wait on something outside the line are left: they come last.
            placeable[0] ??
            this.bestOfCycle(waiting)
        );
    }

    /**
     * PRECONDITION: every waiting entry has an unplaced holder, which is itself waiting, so
     * following holders must come back to an entry already seen.
     */
    private bestOfCycle(waiting: readonly QueueEntry[]): QueueEntry {
        const path: QueueEntry[] = [];
        let current = waiting[0] as QueueEntry;
        while (!path.includes(current)) {
            path.push(current);
            const holderIds = this.holderIdsOf(current);
            current = waiting.find((entry) => holderIds.includes(entry.ticket.id)) as QueueEntry;
        }
        const cycle = path.slice(path.indexOf(current));
        return waiting.find((entry) => cycle.includes(entry)) as QueueEntry;
    }

    /** Dependencies outside the line can never be placed, so they are not waited for here. */
    private holderIdsOf(entry: QueueEntry): readonly string[] {
        return [...entry.unclosedDepIds.filter((id) => this.memberIds.has(id)), ...entry.queuedAheadIds];
    }

    /** Only a broken cycle leaves a ticket "ahead" that is placed later; it no longer holds. */
    private place(entry: QueueEntry): void {
        this.placed.push({ ...entry, queuedAheadIds: entry.queuedAheadIds.filter((id) => this.placedIds.has(id)) });
        this.placedIds.add(entry.ticket.id);
    }

    private static byRank(left: QueueEntry, right: QueueEntry): number {
        return (
            TicketOrder.comparePriority(left.ticket.priority, right.ticket.priority) ||
            ProcessingOrder.byLongestInStatus(left, right)
        );
    }

    /** A missing stamp (`""`) sorts first: it is older than the stamp itself. */
    private static byLongestInStatus(left: QueueEntry, right: QueueEntry): number {
        return (
            TicketOrder.compareText(left.ticket.statusUpdatedIso, right.ticket.statusUpdatedIso) ||
            TicketOrder.compareText(left.ticket.id, right.ticket.id)
        );
    }
}
