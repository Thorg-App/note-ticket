/**
 * Which statuses mean "the work is over": the built-in `closed`, plus the custom statuses a
 * store's config lists under `done_statuses` (e.g. `closed__merged-master`) or `dropped_statuses`
 * (`closed__dropped`). Only DONE work unlocks its dependents: a dropped ticket is closed, but what it
 * was to deliver will never come, so its dependents stay blocked until someone changes their deps.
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

    /**
     * What a store without its own setting gets: work merged onto its leader's branch is done for
     * that leader, and dropped work never unlocks a dependent.
     */
    static readonly DEFAULT = new DoneStatuses(
        [],
        [CustomTicketStatusParser.of("closed__merged-leader-master")],
        [CustomTicketStatusParser.of("closed__dropped")],
    );

    /**
     * @param custom the configured statuses, in config order (help and error text list them so).
     * @param forSameLeader a dependency in one of these counts as closed only for a dependent
     *   with the same leader (e.g. work merged to one leader's branch is done for that leader's
     *   tickets, not yet for the others).
     * @param dropped closed without the work being done: a dependency in one of these blocks.
     */
    constructor(
        readonly custom: readonly CustomTicketStatus[],
        readonly forSameLeader: readonly CustomTicketStatus[] = [],
        readonly dropped: readonly CustomTicketStatus[] = [],
    ) {}

    /**
     * What to close a ticket with that may not become plain `closed`. `[]` when the store has no
     * status for finished work: a dropped status alone would be the wrong advice for it.
     */
    get insteadOfPlainClosed(): readonly CustomTicketStatus[] {
        return this.custom.length === 0 ? [] : [...this.custom, ...this.dropped];
    }

    /**
     * `closed`, a configured done status or a dropped status: writing it stamps `closed_iso`. Says
     * nothing about dependents: see `unlocksDependents`.
     */
    countsAsClosed(status: string): boolean {
        return this.unlocksDependents(status) || this.isDropped(status);
    }

    /**
     * `closed` or a configured done status: a dependency in it no longer blocks, and an active epic
     * whose deps are all in it is complete.
     */
    unlocksDependents(status: string): boolean {
        return status === TICKET_STATUS_CLOSED || this.custom.some((done) => done === status);
    }

    /** Closed without the work being done: whatever depends on the ticket is blocked. */
    isDropped(status: string): boolean {
        return this.dropped.some((dropped) => dropped === status);
    }

    /** `unlocksDependents`, or a same-leader done status and both tickets have the same, non-empty leader. */
    countsAsClosedFor(dependent: Ticket, dependency: Ticket): boolean {
        if (this.unlocksDependents(dependency.status)) {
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
