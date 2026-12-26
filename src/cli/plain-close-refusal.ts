import type { Ticket } from "../core/ticket.js";
import {
    DONE_STATUSES_KEY,
    PLAIN_CLOSE_REFUSED_FOR_TAGS_KEY,
    type TicketStoreRules,
} from "../core/ticket-store-rules.js";

/**
 * `plain_close_refused_for_tags`: the user-facing text for "this ticket may not be set to plain
 * `closed`", shared by `status`/`close` (an error) and `promote` (a warning), so both name the
 * same way out.
 */
export class PlainCloseRefusal {
    /**
     * What went wrong and how to close the ticket instead, or `undefined` when moving `ticket`
     * to `status` is allowed.
     */
    static messageFor(
        rules: TicketStoreRules,
        ticket: Ticket,
        status: string,
        programName: string,
    ): string | undefined {
        const tag = rules.plainCloseRefusedTag(ticket, status);
        if (tag === undefined) {
            return undefined;
        }
        const problem = `ticket ${ticket.id} is tagged '${tag}'; plain '${status}' is refused for it`;
        const allowed = rules.doneStatuses.insteadOfPlainClosed;
        if (allowed.length === 0) {
            return (
                `${problem} ("${PLAIN_CLOSE_REFUSED_FOR_TAGS_KEY}" in ${rules.configPath}), and the store lists no ` +
                `"${DONE_STATUSES_KEY}" to close it with. Add them to that config, or remove the tag from the ticket`
            );
        }
        const hint = rules.plainCloseHint === "" ? "" : `\n${rules.plainCloseHint}`;
        return (
            `${problem}. Close it with one of: ${allowed.join(", ")} ` +
            `(${programName} status ${ticket.id} <status>)${hint}`
        );
    }
}
