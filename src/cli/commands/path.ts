import { LINE_SEPARATOR } from "../../core/text.js";
import type { Ticket } from "../../core/ticket.js";
import { UsageError } from "../cli-error.js";
import { TicketLookup } from "../ticket-lookup.js";

const USAGE = "Usage: ticket path <id>...";

/** `path <id>...`: the absolute path of each ticket's file, one line each. */
export class PathCommand {
    static render(tickets: readonly Ticket[], ids: readonly string[]): string {
        if (ids.length === 0) {
            throw new UsageError([USAGE]);
        }
        return ids.map((id) => `${TicketLookup.byId(tickets, id).path}${LINE_SEPARATOR}`).join("");
    }
}
