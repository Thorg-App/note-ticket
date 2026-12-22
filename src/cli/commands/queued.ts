import type { DoneStatuses } from "../../core/done-statuses.js";
import { type Ticket, TICKET_STATUS_QUEUED } from "../../core/ticket.js";
import { TicketQueue } from "../../core/ticket-queue.js";
import { UsageError } from "../cli-error.js";
import type { ListOptions } from "../list-options.js";
import { TicketRow } from "../ticket-row.js";

/**
 * `queued`: every ticket with status `queued` in processing order. After `<-`: what each still
 * waits for, unclosed deps first, then the queued tickets ahead; no `<-` = may start now.
 *
 * See `ReadyCommand` for why the filter runs on the result rather than the population.
 */
export class QueuedCommand {
    /** @throws UsageError for a positional argument: `queued 7` is almost surely meant as `queue 7`. */
    static render(
        tickets: readonly Ticket[],
        options: ListOptions,
        doneStatuses: DoneStatuses,
        programName: string,
    ): string {
        if (options.positionals.length > 0) {
            throw new UsageError([
                `Usage: ${programName} queued [-a X] [-T X]   (to queue a ticket: ${programName} queue <id>)`,
            ]);
        }
        const filter = options.filterIgnoringStatus;
        const rows = TicketQueue.build(tickets, doneStatuses)
            .entries.filter(({ ticket }) => ticket.status === TICKET_STATUS_QUEUED && filter.matches(ticket))
            .map(({ ticket, unclosedDepIds, queuedAheadIds }) =>
                TicketRow.withBlockers({ ticket, blockerIds: [...new Set([...unclosedDepIds, ...queuedAheadIds])] }),
            );
        return TicketRow.text(rows);
    }
}
