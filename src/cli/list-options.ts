import { TicketField } from "../core/ticket.js";
import { CliError } from "./cli-error.js";
import { DeclaredFieldFlag } from "./declared-field-flag.js";
import { RowLimit } from "./row-limit.js";
import { TicketFilter } from "./ticket-filter.js";

const OPTION_STATUS = "--status=";
const OPTION_ASSIGNEE_SHORT = "-a";
const OPTION_ASSIGNEE = "--assignee=";
const OPTION_TAG_SHORT = "-T";
const OPTION_TAG = "--tag=";
const OPTION_LIMIT = "--limit=";

/**
 * Command-line options of the listing commands (`ls`, `ready`, `blocked`, `closed`, `next`, `queued`).
 *
 * WHY one parser for the union of the four flag sets rather than one per command: each
 * bash command loop consumes `-a`/`-T` values identically and silently skips anything it
 * does not recognise (`*) shift`), so parsing the union and letting each command read only
 * the fields it cares about is observationally identical. Verified against ./ticket:
 * `ls --limit=1` ignores the limit and `ready --status=X` ignores the status.
 */
export class ListOptions {
    private constructor(
        /** Status + assignee + tag. Only `ls` accepts a status, so only `ls` uses this. */
        readonly filter: TicketFilter,
        /**
         * Raw `--limit=` text, undefined when the flag was not given. Only `closed` reads it.
         * WHY not "" for absent: bash rejects an empty `--limit=` (`head: invalid number of
         * lines: ''`) but defaults to 20 when the flag is missing, so the two must differ.
         */
        readonly limitText: string | undefined,
        /** Skipped arguments that are not flags. Only `queued` reads them, to catch a mistyped `queue <id>`. */
        readonly positionals: readonly string[],
        /** Skipped arguments that look like flags. Read through `strayArgument`, to refuse a typo. */
        readonly unknownFlags: readonly string[],
    ) {}

    /** Assignee + tag only — the filter of every command that fixes the status itself. */
    get filterIgnoringStatus(): TicketFilter {
        return this.filter.ignoringStatus();
    }

    /** The first argument the listing commands skip (`--limit=` included), for a command that refuses it instead. */
    get strayArgument(): string | undefined {
        return (
            this.unknownFlags[0] ??
            this.positionals[0] ??
            (this.limitText === undefined ? undefined : `${OPTION_LIMIT}${this.limitText}`)
        );
    }

    /**
     * The `--limit=` as a row count, or the default when it was not given.
     *
     * WHY parsed on ACCESS rather than in `parse`: bash's `ls`/`ready`/`blocked` have no
     * `--limit` arm at all and silently ignore the flag, so validating it eagerly would
     * make `ls --limit=abc` fail where bash listed happily. Only `closed` looks at it.
     */
    get rowLimit(): RowLimit {
        return RowLimit.parse(this.limitText);
    }

    /**
     * @param declaredFieldNames the store's declared fields (`TicketStoreRules`): each takes
     *   `--<name>=X` or `--<name> X` and filters by exact value, as the built-in `leader` does. Without a declaration such a
     *   flag is skipped like any other unrecognised argument.
     */
    static parse(args: readonly string[], declaredFieldNames: readonly string[] = []): ListOptions {
        let statusFilter = "";
        let assignee = "";
        let tag = "";
        let limit: string | undefined;
        const positionals: string[] = [];
        const unknownFlags: string[] = [];
        const fieldValues = new Map<string, string>();
        const fieldNames = [TicketField.LEADER, ...declaredFieldNames];
        for (let index = 0; index < args.length; index++) {
            const arg = args[index] as string;
            const fieldName = ListOptions.fieldOf(arg, fieldNames);
            if (fieldName !== undefined) {
                fieldValues.set(
                    fieldName,
                    arg === DeclaredFieldFlag.of(fieldName)
                        ? ListOptions.separateValue(args, ++index, arg)
                        : ListOptions.inlineValue(arg, DeclaredFieldFlag.inlinePrefix(fieldName)),
                );
            } else if (arg.startsWith(OPTION_STATUS)) {
                statusFilter = ListOptions.inlineValue(arg, OPTION_STATUS);
            } else if (arg.startsWith(OPTION_ASSIGNEE)) {
                assignee = ListOptions.inlineValue(arg, OPTION_ASSIGNEE);
            } else if (arg.startsWith(OPTION_TAG)) {
                tag = ListOptions.inlineValue(arg, OPTION_TAG);
            } else if (arg.startsWith(OPTION_LIMIT)) {
                limit = ListOptions.inlineValue(arg, OPTION_LIMIT);
            } else if (arg === OPTION_ASSIGNEE_SHORT) {
                assignee = ListOptions.separateValue(args, ++index, arg);
            } else if (arg === OPTION_TAG_SHORT) {
                tag = ListOptions.separateValue(args, ++index, arg);
            } else if (!arg.startsWith("-")) {
                positionals.push(arg);
            } else {
                // Skipped by the listing commands, as in bash.
                unknownFlags.push(arg);
            }
        }
        return new ListOptions(
            new TicketFilter(statusFilter, assignee, tag, fieldValues),
            limit,
            positionals,
            unknownFlags,
        );
    }

    /** The field `arg` names, as `--<name>` or `--<name>=X`; `undefined` for any other argument. */
    private static fieldOf(arg: string, fieldNames: readonly string[]): string | undefined {
        return fieldNames.find(
            (name) => arg === DeclaredFieldFlag.of(name) || arg.startsWith(DeclaredFieldFlag.inlinePrefix(name)),
        );
    }

    private static inlineValue(arg: string, prefix: string): string {
        return arg.slice(prefix.length);
    }

    /**
     * The next argument, whatever it looks like — bash takes `$2` unconditionally, so
     * `-a -T` really does filter on the assignee `-T`.
     *
     * DIVERGENCE (deliberate): with no next argument bash dies on `set -u` with
     * `$2: unbound variable` and a bash line number, which cannot be reproduced. The
     * exit code is kept and the message made intelligible.
     */
    private static separateValue(args: readonly string[], index: number, flag: string): string {
        const value = args[index];
        if (value === undefined) {
            throw new CliError(`option '${flag}' requires a value`);
        }
        return value;
    }
}
