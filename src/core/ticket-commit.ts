import { Git, LOCK_RETRY_DEADLINE_MS, type SingleFileCommitResult } from "./git.js";
import type { Ticket } from "./ticket.js";
import type { TicketStoreRules } from "./ticket-store-rules.js";

/** `off`: the store does not set `commit_ticket_changes`, so nothing was tried. */
export type TicketCommitResult = { readonly kind: "off" } | SingleFileCommitResult;

export interface TicketCommitOptions {
    /** Text in front of the commit message, e.g. `[bob] `. */
    readonly messagePrefix?: string;
    /**
     * How long to retry while another git process holds the lock. The retry BLOCKS the thread,
     * so a UI passes a short one.
     */
    readonly lockRetryMs?: number;
}

/** `commit_ticket_changes`: after ONE ticket was saved, commit that file alone. */
export class TicketCommit {
    /**
     * @param action what was done, as the message names it: `create`, `close`, `set leader=bob`.
     */
    static after(
        rules: TicketStoreRules,
        ticket: Ticket,
        action: string,
        options: TicketCommitOptions = {},
    ): TicketCommitResult {
        if (!rules.commitTicketChanges) {
            return { kind: "off" };
        }
        // `<prefix>ticket: <action> <id> "<title>"`
        const message = `${options.messagePrefix ?? ""}ticket: ${action} ${ticket.id} "${ticket.title}"`;
        return Git.commitOnlyFile(ticket.path, message, options.lockRetryMs ?? LOCK_RETRY_DEADLINE_MS);
    }
}
