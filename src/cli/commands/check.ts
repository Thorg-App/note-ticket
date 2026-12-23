import type { Ticket } from "../../core/ticket.js";
import type { TicketStoreRules } from "../../core/ticket-store-rules.js";
import type { ListOptions } from "../list-options.js";
import { TicketRow } from "../ticket-row.js";

/**
 * `check`: one row per field value the store's schema would refuse today, e.g. in a ticket older
 * than the schema. It only lists: such a ticket stays readable, and nothing is rewritten.
 */
export class CheckCommand {
    static render(tickets: readonly Ticket[], options: ListOptions, rules: TicketStoreRules): string {
        const rows = tickets
            .filter((ticket) => options.filter.matches(ticket))
            .flatMap((ticket) =>
                rules.declaredFields.flatMap(({ name, schema }) => {
                    const problem = schema?.problemIn(ticket, name);
                    return problem === undefined
                        ? []
                        : [`${ticket.id} [${ticket.status}] ${name} '${ticket.textField(name)}' ${problem}`];
                }),
            );
        return TicketRow.text(rows);
    }
}
