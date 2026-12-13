import { LINE_SEPARATOR } from "../../core/text.js";
import { TicketField } from "../../core/ticket.js";
import type { TicketStore } from "../../core/ticket-store.js";
import { TicketStoreRules } from "../../core/ticket-store-rules.js";
import { CliError, UsageError } from "../cli-error.js";
import type { CommandEnvironment } from "../command-environment.js";
import { DeclaredFieldFlag } from "../declared-field-flag.js";
import { TicketChangeCommit } from "../ticket-change-commit.js";
import { TicketLookup } from "../ticket-lookup.js";

/** No value (or `""`) removes the field's line. */
const NO_VALUE = "";

/**
 * `set <id> <field> [<value>]`: set or remove one field the store's config declares (plus
 * `assignee`). The built-in fields keep their own commands (`status`, `dep`, `profile`, ...),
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
        const value = DeclaredFieldFlag.writableValue(field, args[2] ?? NO_VALUE);
        const ticket = TicketLookup.byId(store.loadAll(), args[0] as string);
        const updated = value === NO_VALUE ? ticket.withoutField(field) : ticket.withField(field, value);
        store.save(updated);
        const outcome = value === NO_VALUE ? "removed" : `-> ${value}`;
        process.stdout.write(`Updated ${ticket.id} ${field} ${outcome}${LINE_SEPARATOR}`);
        return TicketChangeCommit.after(rules, updated, `set ${field}=${value}`, environment);
    }

    /** `assignee` first, then the declared fields in config order. */
    private static settableFields(rules: TicketStoreRules): readonly string[] {
        return [TicketField.ASSIGNEE, ...rules.declaredFieldNames];
    }
}
