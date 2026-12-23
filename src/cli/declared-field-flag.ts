import type { TicketStoreRules } from "../core/ticket-store-rules.js";
import { CliError } from "./cli-error.js";

/** The prefix that turns a declared field name into its flag: `leader` -> `--leader`. */
const LONG_FLAG_PREFIX = "--";
/** Separates an inline value: `--leader=alice`. */
const INLINE_VALUE_SEPARATOR = "=";

/**
 * The CLI spelling of `leader` and a store's declared fields (`TicketStoreRules.declaredFields`): the flag
 * that names one, and the one rule for a value written into a frontmatter line.
 */
export class DeclaredFieldFlag {
    static of(name: string): string {
        return `${LONG_FLAG_PREFIX}${name}`;
    }

    /** `--<name>=` for each name, so a listing command can match the inline form. */
    static inlinePrefix(name: string): string {
        return `${DeclaredFieldFlag.of(name)}${INLINE_VALUE_SEPARATOR}`;
    }

    /**
     * The value as written on its frontmatter line: `""` for no value (white space alone is none),
     * else checked against the field's schema when the store declares one.
     *
     * @throws CliError for a value the schema refuses, naming the right ones, or a line break.
     */
    static checkedValue(name: string, value: string, rules: TicketStoreRules): string {
        const line = DeclaredFieldFlag.writableValue(name, value);
        const schema = rules.schemaOf(name);
        if (schema === undefined) {
            return line;
        }
        const trimmed = line.trim();
        if (trimmed === "") {
            return "";
        }
        const problem = schema.problemOf(trimmed);
        if (problem !== undefined) {
            throw new CliError(`${name} ${problem}. Got '${trimmed}'. Nothing was changed.`);
        }
        return schema.rawValueOf(trimmed);
    }

    /**
     * The value as written on its frontmatter line.
     *
     * @throws CliError for a line break: it would end the `key: value` line and corrupt the file.
     */
    static writableValue(name: string, value: string): string {
        if (/[\r\n]/.test(value)) {
            throw new CliError(`the value of '${name}' must be one line`);
        }
        return value;
    }
}
