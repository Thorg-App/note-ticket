/**
 * Tickets that will not move unless someone steps in, each with every reason and how sure it is.
 *
 * Only the ticket that carries the problem is reported. Tickets that merely wait behind it are its
 * `holdsUpIds`: they move again once it is fixed.
 */

import { DepGraph, TicketOrder } from "./dep-graph.js";
import type { DoneStatuses } from "./done-statuses.js";
import { type Ticket, TICKET_STATUS_DONE, TICKET_STATUS_IN_PROGRESS, TICKET_STATUS_PUNTED } from "./ticket.js";

const MS_PER_HOUR = 3_600_000;
const CYCLE_ARROW = " -> ";

/** `certain`: the tickets as they are can never unblock it. `likely`: work may still go on unseen. */
export type StuckConfidence = "certain" | "likely";

const CONFIDENCE_BY_TYPE = {
    dep_cycle: "certain",
    dropped_dep: "certain",
    missing_dep: "certain",
    done_dep: "certain",
    punted_dep: "likely",
    long_in_progress: "likely",
} as const satisfies Record<string, StuckConfidence>;

export type StuckType = keyof typeof CONFIDENCE_BY_TYPE;

export interface StuckReason {
    readonly type: StuckType;
    readonly confidence: StuckConfidence;
    /** One sentence, with the ids it is about. */
    readonly why: string;
}

export interface StuckTicket {
    readonly ticket: Ticket;
    /** Never empty. */
    readonly reasons: readonly StuckReason[];
    /** Unfinished tickets that wait on this one, directly or through others; sorted. */
    readonly holdsUpIds: readonly string[];
}

export interface StuckLimits {
    readonly nowIso: string;
    /** A ticket in progress for longer than this is likely stuck. */
    readonly maxHoursInProgress: number;
}

export class StuckTickets {
    private readonly graph: DepGraph;
    private readonly unfinished: readonly Ticket[];
    /** Unfinished ticket id -> the dependencies that still block it, each once. */
    private readonly blockerIds: ReadonlyMap<string, readonly string[]>;
    /** The same edges the other way round. */
    private readonly dependentIds: ReadonlyMap<string, readonly string[]>;

    private constructor(
        tickets: readonly Ticket[],
        private readonly doneStatuses: DoneStatuses,
        private readonly limits: StuckLimits,
    ) {
        this.graph = DepGraph.build(tickets, doneStatuses);
        this.unfinished = this.graph.tickets().filter((ticket) => !doneStatuses.meansWorkIsOver(ticket.status));
        this.blockerIds = new Map(this.unfinished.map(({ id }) => [id, [...new Set(this.graph.blockerIdsOf(id))]]));
        this.dependentIds = StuckTickets.reversed(this.blockerIds);
    }

    /** Certain ones first, then by priority and id. */
    static find(tickets: readonly Ticket[], doneStatuses: DoneStatuses, limits: StuckLimits): readonly StuckTicket[] {
        return new StuckTickets(tickets, doneStatuses, limits).all();
    }

    private all(): readonly StuckTicket[] {
        return this.unfinished
            .map((ticket) => ({ ticket, reasons: this.reasonsOf(ticket), holdsUpIds: this.holdsUpIdsOf(ticket.id) }))
            .filter(({ reasons }) => reasons.length > 0)
            .sort(
                (left, right) =>
                    Number(StuckTickets.isCertain(right)) - Number(StuckTickets.isCertain(left)) ||
                    TicketOrder.byPriorityThenId(left.ticket, right.ticket),
            );
    }

    private reasonsOf(ticket: Ticket): readonly StuckReason[] {
        return [
            ...this.cycleReasons(ticket.id),
            ...this.blockersOf(ticket.id).flatMap((depId) => this.depReasons(depId)),
            ...this.inProgressReasons(ticket),
        ];
    }

    private cycleReasons(id: string): readonly StuckReason[] {
        const path = this.cycleThrough(id);
        return path === undefined
            ? []
            : [StuckTickets.reason("dep_cycle", `Waits on itself: ${path.join(CYCLE_ARROW)}`)];
    }

    private depReasons(depId: string): readonly StuckReason[] {
        const dep = this.graph.get(depId);
        if (dep === undefined) {
            return [StuckTickets.reason("missing_dep", `Depends on ${depId}, and no ticket has this id`)];
        }
        const label = `Depends on ${depId} [${dep.status}]`;
        if (this.doneStatuses.isDropped(dep.status)) {
            return [StuckTickets.reason("dropped_dep", `${label}: its work was dropped`)];
        }
        // Work on it is over, yet the plain `done` never unlocks a dependent (see `Ticket.isFinished`).
        if (dep.status === TICKET_STATUS_DONE) {
            return [StuckTickets.reason("done_dep", `${label}: this status does not unblock, only a closed one does`)];
        }
        if (dep.status === TICKET_STATUS_PUNTED) {
            return [StuckTickets.reason("punted_dep", `${label}: its work was put off`)];
        }
        return [];
    }

    /** WHY not epics: an epic is in progress as long as the work it holds. */
    private inProgressReasons(ticket: Ticket): readonly StuckReason[] {
        if (ticket.status !== TICKET_STATUS_IN_PROGRESS || ticket.isEpic) {
            return [];
        }
        const { nowIso, maxHoursInProgress } = this.limits;
        const hours = (Date.parse(nowIso) - Date.parse(ticket.statusUpdatedIso)) / MS_PER_HOUR;
        if (Number.isNaN(hours)) {
            return [
                StuckTickets.reason("long_in_progress", "In progress since an unknown time: no valid status_updated_iso"),
            ];
        }
        return hours > maxHoursInProgress
            ? [
                  StuckTickets.reason(
                      "long_in_progress",
                      `In progress for ${hours.toFixed(1)} h (limit ${maxHoursInProgress} h), since ${ticket.statusUpdatedIso}`,
                  ),
              ]
            : [];
    }

    /**
     * The shortest walk from `id` back to itself, `[a, b, a]`; `undefined` when there is none.
     *
     * WHY-NOT `DepGraph.cycles()`: it reports one cycle per back edge, so a ticket that is only on
     * an overlapping cycle is in none of them.
     */
    private cycleThrough(id: string): readonly string[] | undefined {
        const cameFrom = new Map<string, string>();
        const pending = [id];
        // `pending` grows while it is walked; for-of picks the new ids up.
        for (const current of pending) {
            for (const next of this.blockersOf(current)) {
                if (next === id) {
                    return [...StuckTickets.walkTo(current, cameFrom), id];
                }
                if (!cameFrom.has(next)) {
                    cameFrom.set(next, current);
                    pending.push(next);
                }
            }
        }
        return undefined;
    }

    private static walkTo(id: string, cameFrom: ReadonlyMap<string, string>): readonly string[] {
        const path = [id];
        for (let previous = cameFrom.get(id); previous !== undefined; previous = cameFrom.get(previous)) {
            path.unshift(previous);
        }
        return path;
    }

    private holdsUpIdsOf(id: string): readonly string[] {
        const reached = new Set([id]);
        // A Set visits the ids added while it is walked.
        for (const current of reached) {
            for (const dependent of this.dependentIds.get(current) ?? []) {
                reached.add(dependent);
            }
        }
        reached.delete(id);
        return [...reached].sort();
    }

    private blockersOf(id: string): readonly string[] {
        return this.blockerIds.get(id) ?? [];
    }

    private static reversed(edges: ReadonlyMap<string, readonly string[]>): ReadonlyMap<string, readonly string[]> {
        const reversed = new Map<string, string[]>();
        for (const [from, targets] of edges) {
            for (const target of targets) {
                reversed.set(target, [...(reversed.get(target) ?? []), from]);
            }
        }
        return reversed;
    }

    private static isCertain({ reasons }: StuckTicket): boolean {
        return reasons.some(({ confidence }) => confidence === "certain");
    }

    private static reason(type: StuckType, why: string): StuckReason {
        return { type, confidence: CONFIDENCE_BY_TYPE[type], why };
    }
}
