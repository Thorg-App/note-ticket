/**
 * The frontmatter change a status move makes. Pure — no I/O, no output — so the resulting
 * file bytes (key order included) can be asserted directly. Shared by the CLI's `status`
 * family and the library's `TicketManager.setStatus`.
 */

import type { DoneStatuses } from "./done-statuses.js";
import {
    type Ticket,
    TICKET_STATUS_IN_PROGRESS,
    TICKET_STATUS_QUEUED,
    TicketField,
    type TicketStatus,
} from "./ticket.js";

export class StatusUpdate {
    /**
     * The ticket with its status and stamps updated. `closed_iso` records when work ENDED, so
     * it is written only while the ticket is closed (`closed` or one of the store's
     * `doneStatuses`) and dropped again on any other status — a reopened ticket that kept a
     * `closed_iso` would misreport as finished work. Moving from one done status to another
     * restamps it, as closing a closed ticket does.
     *
     * `status_updated_iso` is restamped on EVERY call, including one that sets the status the
     * ticket already has: the stamp records when the status was last SET, the same way closing
     * a closed ticket refreshes `closed_iso` (bash behaved identically).
     *
     * `queued_behind` is dropped when the ticket's turn is over (started, or finished) and when it
     * joins the queue anew. Any other status keeps it: the ticket stepped out of the queue, and
     * the tickets behind it stay behind what it was behind (`TicketQueue` walks through it).
     * To queue a ticket use `QueueUpdate.queued`, which holds the rules of the queue.
     *
     * A field the file does not have yet is inserted as the FIRST frontmatter entry
     * (`Frontmatter.withField`), which is where bash's `sed` insert lands it.
     */
    static applied(ticket: Ticket, status: TicketStatus, now: string, doneStatuses: DoneStatuses): Ticket {
        const updated = ticket
            .withField(TicketField.STATUS, status)
            .withField(TicketField.STATUS_UPDATED_ISO, now);
        const stamped = doneStatuses.countsAsClosed(status)
            ? updated.withField(TicketField.CLOSED_ISO, now)
            : updated.withoutField(TicketField.CLOSED_ISO);
        return StatusUpdate.endsQueuePlace(status, doneStatuses)
            ? stamped.withoutField(TicketField.QUEUED_BEHIND)
            : stamped;
    }

    private static endsQueuePlace(status: TicketStatus, doneStatuses: DoneStatuses): boolean {
        return (
            status === TICKET_STATUS_QUEUED ||
            status === TICKET_STATUS_IN_PROGRESS ||
            doneStatuses.meansWorkIsOver(status)
        );
    }
}
