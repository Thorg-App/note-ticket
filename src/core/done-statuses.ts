/**
 * Which statuses mean "the work is over": the built-in `closed`, plus the custom statuses a
 * store's config lists under `done_statuses` (e.g. `closed__merged-master`).
 *
 * WHY a store-level list and not a naming rule: the tool knows nothing about any one team's
 * workflow, so which custom names count as finished is the store's decision. Every other
 * custom status keeps blocking its dependents (see `custom-ticket-status.ts`).
 */

import type { CustomTicketStatus } from "./custom-ticket-status.js";
import { type Ticket, TICKET_STATUS_CLOSED, TICKET_STATUS_DONE } from "./ticket.js";

export class DoneStatuses {
    /** A store that configures none: only `closed` is closed, exactly the old behavior. */
    static readonly NONE = new DoneStatuses([]);

    /**
     * @param custom the configured statuses, in config order (help and error text list them so).
     * @param sameField status -> frontmatter field: a dependency in that status counts as closed
     *   only for a dependent with the same non-empty value in that field (e.g. work merged to one
     *   leader's branch is done for that leader's tickets, not yet for the others).
     */
    constructor(
        readonly custom: readonly CustomTicketStatus[],
        readonly sameField: ReadonlyMap<string, string> = new Map(),
    ) {}

    /**
     * `closed` or a configured done status: a dependency in it no longer blocks, an active epic
     * whose deps are all in it is complete, and writing it stamps `closed_iso`.
     */
    countsAsClosed(status: string): boolean {
        return status === TICKET_STATUS_CLOSED || this.custom.some((done) => done === status);
    }

    /** `countsAsClosed`, or a same-field done status whose field has the same value on both tickets. */
    countsAsClosedFor(dependent: Ticket, dependency: Ticket): boolean {
        if (this.countsAsClosed(dependency.status)) {
            return true;
        }
        const field = this.sameField.get(dependency.status);
        if (field === undefined) {
            return false;
        }
        const value = dependency.frontmatter.getString(field) ?? "";
        return value !== "" && value === dependent.frontmatter.getString(field);
    }

    /** No one will work on a ticket in this status any more, whoever counts it as closed. */
    meansWorkIsOver(status: string): boolean {
        return this.countsAsFinished(status) || this.sameField.has(status);
    }

    /**
     * What the `closed` listing selects: `countsAsClosed` plus the legacy `done`, which the
     * listing has always shown while dependency resolution never treated it as closed
     * (see `Ticket.isFinished`).
     */
    countsAsFinished(status: string): boolean {
        return this.countsAsClosed(status) || status === TICKET_STATUS_DONE;
    }
}
