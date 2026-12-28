import type { Ticket } from "../core/ticket.js";
import type { TicketStoreRules } from "../core/ticket-store-rules.js";
import { PlainCloseRefusal } from "./plain-close-refusal.js";

/** Why a store's rules refuse to move a ticket to a status; `status` and `promote` both ask here. */
export class StatusRefusal {
    /** What went wrong and what to do instead, or `undefined` when the move is allowed. */
    static messageFor(
        rules: TicketStoreRules,
        ticket: Ticket,
        status: string,
        programName: string,
    ): string | undefined {
        return (
            PlainCloseRefusal.messageFor(rules, ticket, status, programName) ??
            StatusRefusal.unknownStatusMessage(rules, ticket, status, programName)
        );
    }

    private static unknownStatusMessage(
        rules: TicketStoreRules,
        ticket: Ticket,
        status: string,
        programName: string,
    ): string | undefined {
        const tag = rules.unknownStatusTag(ticket, status);
        if (tag === undefined) {
            return undefined;
        }
        const allowed = rules.allowedStatusesFor(ticket);
        return (
            `ticket ${ticket.id} is tagged '${tag}'; status '${status}' is refused for it. ` +
            `Use one of: ${allowed.join(", ")}\n` +
            `Waits on deps? Use \`${programName} queue ${ticket.id}\`: it starts once they are closed.`
        );
    }
}
