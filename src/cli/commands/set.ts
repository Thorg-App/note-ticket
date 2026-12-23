import { charactersOf, LINE_SEPARATOR } from "../../core/text.js";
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

const FLAG_PREFIX = "--";
const INLINE_VALUE_SEPARATOR = "=";
/** `--walk`, `--walk=short`; not a text that only starts with dashes (`--all fails`). */
const FLAG_SHAPE = /^--[A-Za-z][\w-]*(?:=|$)/;
/** Longest value in the commit subject of the flag form; the diff has the whole one. */
const MAX_COMMIT_VALUE_LENGTH = 40;
const CUT_MARK = "...";

interface FieldChange {
    readonly field: string;
    /** As its frontmatter line holds it; `NO_VALUE` removes the line. */
    readonly rawValue: string;
}

/**
 * `set <id> <field> [<value>]`, or several at once: `set <id> --<field> <value> --<field> <value> ...`.
 * Sets or removes `assignee`, `priority`, `leader` or a field the store's config declares. The other
 * built-in fields keep their own commands (`status`, `dep`, `profile`, ...), which carry rules a
 * free-text write would skip.
 *
 * All or nothing: every value is checked before the file is written, once.
 */
export class SetCommand {
    static run(store: TicketStore, args: readonly string[], environment: CommandEnvironment): number {
        const rules = TicketStoreRules.forStoreRoot(store.storeRoot);
        const settable = SetCommand.settableFields(rules);
        if (args.length < 2) {
            throw new UsageError([
                `Usage: ${environment.programName} set <id> <field> [<value>]   (no value removes the field)`,
                `       ${environment.programName} set <id> --<field> <value> [--<field> <value> ...]   ("" removes the field)`,
                `Settable fields: ${settable.join(", ")}`,
            ]);
        }
        const isFlagForm = (args[1] as string).startsWith(FLAG_PREFIX);
        const typed = isFlagForm ? SetCommand.flagPairs(args.slice(1)) : SetCommand.singlePair(args.slice(1));
        // Validated BEFORE the id is resolved, as `status`/`profile` do: a bad field mutates nothing.
        const changes = typed.map(([field, value]) => SetCommand.checked(field, value, settable, rules));
        const ticket = TicketLookup.byId(store.loadAll(), args[0] as string);
        const updated = changes.reduce(
            (changed, { field, rawValue }) =>
                rawValue === NO_VALUE ? changed.withoutField(field) : changed.withField(field, rawValue),
            ticket,
        );
        store.save(updated);
        for (const { field, rawValue } of changes) {
            const outcome = rawValue === NO_VALUE ? "removed" : `-> ${rawValue}`;
            process.stdout.write(`Updated ${ticket.id} ${field} ${outcome}${LINE_SEPARATOR}`);
        }
        const summary = changes.map(
            ({ field, rawValue }) => `${field}=${isFlagForm ? SetCommand.cut(rawValue) : rawValue}`,
        );
        return TicketChangeCommit.after(rules, updated, `set ${summary.join(" ")}`, environment);
    }

    private static singlePair(args: readonly string[]): readonly (readonly [string, string])[] {
        // WHY refused: an unquoted `set 7 next_step wait for it` would save only "wait".
        if (args.length > 2) {
            throw new CliError(`too many arguments after '${args[1]}'. Put a value with spaces in quotes`);
        }
        return [[args[0] as string, args[1] ?? NO_VALUE]];
    }

    /** `--a x --b=y` -> `[a, x], [b, y]`. */
    private static flagPairs(args: readonly string[]): readonly (readonly [string, string])[] {
        const pairs: (readonly [string, string])[] = [];
        for (let index = 0; index < args.length; index++) {
            const arg = args[index] as string;
            if (!arg.startsWith(FLAG_PREFIX)) {
                throw new CliError(`expected --<field>, got '${arg}'. Put a value with spaces in quotes`);
            }
            const separator = arg.indexOf(INLINE_VALUE_SEPARATOR);
            const field = arg.slice(FLAG_PREFIX.length, separator < 0 ? undefined : separator);
            const value = separator < 0 ? args[++index] : arg.slice(separator + 1);
            // WHY not a missing value = remove, as in the one-field form: here it is likely a forgotten one.
            if (value === undefined) {
                throw new CliError(`option '${arg}' requires a value ("" removes the field)`);
            }
            // WHY refused, a mistyped flag too: `--mechanic --wlak=short` would save "--wlak=short" as the mechanic.
            if (separator < 0 && FLAG_SHAPE.test(value)) {
                throw new CliError(
                    `option '${arg}' requires a value, got the flag '${value}'. ` +
                        `If that is the value, write ${arg}=${value}`,
                );
            }
            if (pairs.some(([name]) => name === field)) {
                throw new CliError(`'${FLAG_PREFIX}${field}' is given twice`);
            }
            pairs.push([field, value]);
        }
        return pairs;
    }

    /** @throws CliError for a field that cannot be set, a priority outside 0-4 ("no value" included) or a refused value. */
    private static checked(
        field: string,
        value: string,
        settable: readonly string[],
        rules: TicketStoreRules,
    ): FieldChange {
        if (!settable.includes(field)) {
            throw new CliError(`field '${field}' cannot be set. Settable fields: ${settable.join(", ")}`);
        }
        const rawValue =
            field === TicketField.PRIORITY
                ? PRIORITY.parsed(value)
                : DeclaredFieldFlag.checkedValue(field, value, rules);
        return { field, rawValue };
    }

    private static cut(value: string): string {
        const characters = charactersOf(value);
        return characters.length <= MAX_COMMIT_VALUE_LENGTH
            ? value
            : `${characters.slice(0, MAX_COMMIT_VALUE_LENGTH - CUT_MARK.length).join("")}${CUT_MARK}`;
    }

    /** The built-in ones first, then the declared fields in config order. A set: a config may still declare `leader`. */
    private static settableFields(rules: TicketStoreRules): readonly string[] {
        return [
            ...new Set([TicketField.ASSIGNEE, TicketField.PRIORITY, TicketField.LEADER, ...rules.declaredFieldNames]),
        ];
    }
}
