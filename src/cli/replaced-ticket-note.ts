import type { DoneStatuses } from "../core/done-statuses.js";
import { LINE_SEPARATOR } from "../core/text.js";
import { type Ticket, TICKET_STATUS_QUEUED } from "../core/ticket.js";

/** Tells that a replaced ticket keeps its status, because replacing one never closes it. */
export class ReplacedTicketNote {
    /** One line, or `""` when the work of `old` is over. */
    static of(old: Ticket, doneStatuses: DoneStatuses): string {
        if (doneStatuses.meansWorkIsOver(old.status)) {
            return "";
        }
        const queued = old.status === TICKET_STATUS_QUEUED ? " It is still in the queue and will be started." : "";
        return `${old.id} stays [${old.status}].${queued} Close it if its work is over.${LINE_SEPARATOR}`;
    }
}
