/**
 * Which statuses mean "the work is over": the built-in `closed`, plus the custom statuses a
 * store's config lists under `done_statuses` (e.g. `closed__merged-master`).
 *
 * WHY a store-level list and not a naming rule: the tool knows nothing about any one team's
 * workflow, so which custom names count as finished is the store's decision. Every other
 * custom status keeps blocking its dependents (see `custom-ticket-status.ts`).
 */

import { type CustomTicketStatus, CustomTicketStatusParser } from "./custom-ticket-status.js";
import { type Ticket, TICKET_STATUS_CLOSED, TICKET_STATUS_DONE } from "./ticket.js";

export class DoneStatuses {
    /** Only `closed` is closed. */
    static readonly NONE = new DoneStatuses([]);

    /** What a store without its own setting gets: work merged onto its leader's branch is done for that leader. */
    static readonly DEFAULT = new DoneStatuses([], [CustomTicketStatusParser.of("closed__merged-leader-master")]);

    /**
     * @param custom the configured statuses, in config order (help and error text list them so).
     * @param forSameLeader a dependency in one of these counts as closed only for a dependent
     *   with the same leader (e.g. work merged to one leader's branch is done for that leader's
     *   tickets, not yet for the others).
     */
    constructor(
        readonly custom: readonly CustomTicketStatus[],
        readonly forSameLeader: readonly CustomTicketStatus[] = [],
    ) {}

    /**
     * `closed` or a configured done status: a dependency in it no longer blocks, an active epic
     * whose deps are all in it is complete, and writing it stamps `closed_iso`.
     */
    countsAsClosed(status: string): boolean {
        return status === TICKET_STATUS_CLOSED || this.custom.some((done) => done === status);
    }

    /** `countsAsClosed`, or a same-leader done status and both tickets have the same, non-empty leader. */
    countsAsClosedFor(dependent: Ticket, dependency: Ticket): boolean {
        if (this.countsAsClosed(dependency.status)) {
            return true;
        }
        const leader = dependency.leader.trim();
        return this.isForSameLeader(dependency.status) && leader !== "" && leader === dependent.leader.trim();
    }

    /** No one will work on a ticket in this status any more, whoever counts it as closed. */
    meansWorkIsOver(status: string): boolean {
        return this.countsAsFinished(status) || this.isForSameLeader(status);
    }

    /**
     * What the `closed` listing selects: `countsAsClosed` plus the legacy `done`, which the
     * listing has always shown while dependency resolution never treated it as closed
     * (see `Ticket.isFinished`).
     */
    countsAsFinished(status: string): boolean {
        return this.countsAsClosed(status) || status === TICKET_STATUS_DONE;
    }

    private isForSameLeader(status: string): boolean {
        return this.forSameLeader.some((done) => done === status);
    }
}
