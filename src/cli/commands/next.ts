import type { DoneStatuses } from "../../core/done-statuses.js";
import type { Ticket } from "../../core/ticket.js";
import { TicketQueue } from "../../core/ticket-queue.js";
import type { ListOptions } from "../list-options.js";
import { TicketRow } from "../ticket-row.js";

/**
 * `next`: the queued tickets that may start now, best first. It lists all of them because the
 * CLI does not know how many slots are free; the caller takes one per slot.
 *
 * See `ReadyCommand` for why the filter runs on the result rather than the population.
 */
export class NextCommand {
    static render(tickets: readonly Ticket[], options: ListOptions, doneStatuses: DoneStatuses): string {
        const filter = options.filterIgnoringStatus;
        const rows = TicketQueue.build(tickets, doneStatuses)
            .startable()
            .filter((ticket) => filter.matches(ticket))
            .map((ticket) => TicketRow.withPriority(ticket));
        return TicketRow.text(rows);
    }
}
