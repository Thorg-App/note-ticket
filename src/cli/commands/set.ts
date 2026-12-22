import { LINE_SEPARATOR } from "../../core/text.js";
import { TicketField } from "../../core/ticket.js";
import type { TicketStore } from "../../core/ticket-store.js";
import { TicketStoreRules } from "../../core/ticket-store-rules.js";
import { ChoiceArgument } from "../choice-argument.js";
import { CliError, UsageError } from "../cli-error.js";
import type { CommandEnvironment } from "../command-environment.js";
import { DeclaredFieldFlag } from "../declared-field-flag.js";
import { TicketChangeCommit } from "../ticket-change-commit.js";
import { TicketLookup } from "../ticket-lookup.js";

/** No value (or `""`) removes the field's line. */
const NO_VALUE = "";

/** 0 = highest. `next`/`ready` sort by it, so a typo here would silently misplace the ticket. */
const PRIORITY = new ChoiceArgument("priority", ["0", "1", "2", "3", "4"]);

/**
 * `set <id> <field> [<value>]`: set or remove `assignee`, `priority`, `leader` or a field
 * the store's config declares. The other built-in fields keep their own commands (`status`, `dep`, `profile`, ...),
 * which carry rules a free-text write would skip.
 */
export class SetCommand {
    static run(store: TicketStore, args: readonly string[], environment: CommandEnvironment): number {
        const rules = TicketStoreRules.forStoreRoot(store.storeRoot);
        const settable = SetCommand.settableFields(rules);
        if (args.length < 2) {
            throw new UsageError([
                `Usage: ${environment.programName} set <id> <field> [<value>]   (no value removes the field)`,
                `Settable fields: ${settable.join(", ")}`,
            ]);
        }
        const field = args[1] as string;
        // Validated BEFORE the id is resolved, as `status`/`profile` do: a bad field mutates nothing.
        if (!settable.includes(field)) {
            throw new CliError(`field '${field}' cannot be set. Settable fields: ${settable.join(", ")}`);
        }
        const value = SetCommand.writableValue(field, args[2] ?? NO_VALUE);
        const ticket = TicketLookup.byId(store.loadAll(), args[0] as string);
        const updated = value === NO_VALUE ? ticket.withoutField(field) : ticket.withField(field, value);
        store.save(updated);
        const outcome = value === NO_VALUE ? "removed" : `-> ${value}`;
        process.stdout.write(`Updated ${ticket.id} ${field} ${outcome}${LINE_SEPARATOR}`);
        return TicketChangeCommit.after(rules, updated, `set ${field}=${value}`, environment);
    }

    /** @throws CliError for a priority outside 0-4, "no value" included, or a value with a line break. */
    private static writableValue(field: string, value: string): string {
        return field === TicketField.PRIORITY ? PRIORITY.parsed(value) : DeclaredFieldFlag.writableValue(field, value);
    }

    /** The built-in ones first, then the declared fields in config order. A set: a config may still declare `leader`. */
    private static settableFields(rules: TicketStoreRules): readonly string[] {
        return [
            ...new Set([TicketField.ASSIGNEE, TicketField.PRIORITY, TicketField.LEADER, ...rules.declaredFieldNames]),
        ];
    }
}
