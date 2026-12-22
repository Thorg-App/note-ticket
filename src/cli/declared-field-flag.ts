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
