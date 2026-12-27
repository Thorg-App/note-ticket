import { StuckTickets } from "../../core/stuck-tickets.js";
import { LINE_SEPARATOR } from "../../core/text.js";
import type { Ticket } from "../../core/ticket.js";
import type { TicketStoreRules } from "../../core/ticket-store-rules.js";
import { CliError, UsageError } from "../cli-error.js";
import type { CommandEnvironment } from "../command-environment.js";
import { ListOptions } from "../list-options.js";

const HOURS_FLAG = "--hours";
const HOURS_INLINE_PREFIX = `${HOURS_FLAG}=`;
const DEFAULT_MAX_HOURS_IN_PROGRESS = 12;
const WHOLE_NUMBER = /^\d+$/;
const JSON_INDENT = 2;

/**
 * `stuck`: tickets that will not move unless someone steps in, as one JSON array (`[]` for none).
 * Each entry: why it is stuck, whom it holds up, and the ticket's `query` record.
 */
export class StuckCommand {
    /** @throws UsageError for an unknown argument, CliError for an `--hours` that is no whole number. */
    static render(
        tickets: readonly Ticket[],
        args: readonly string[],
        rules: TicketStoreRules,
        environment: CommandEnvironment,
    ): string {
        const { maxHoursInProgress, otherArgs } = StuckCommand.hoursFrom(args);
        const options = ListOptions.parse(otherArgs, rules.declaredFieldNames);
        if (options.strayArgument !== undefined) {
            throw new UsageError([
                `Unknown argument: ${options.strayArgument}`,
                `Usage: ${environment.programName} stuck [${HOURS_INLINE_PREFIX}N] [--leader=X] [--<field>=X] [-a X] [-T tag]`,
            ]);
        }
        // Filtered after the search: what blocks a ticket may be outside the filter.
        const entries = StuckTickets.find(tickets, rules.doneStatuses, {
            nowIso: environment.clock.nowIso(),
            maxHoursInProgress,
        })
            .filter(({ ticket }) => options.filter.matches(ticket))
            .map(({ ticket, reasons, holdsUpIds }) => ({
                stuck: reasons,
                holds_up: holdsUpIds,
                ticket: ticket.toJsonRecord(),
            }));
        return `${JSON.stringify(entries, undefined, JSON_INDENT)}${LINE_SEPARATOR}`;
    }

    /** Takes `--hours=N` / `--hours N` out of the arguments; the last one wins. */
    private static hoursFrom(args: readonly string[]): { maxHoursInProgress: number; otherArgs: readonly string[] } {
        let maxHoursInProgress = DEFAULT_MAX_HOURS_IN_PROGRESS;
        const otherArgs: string[] = [];
        for (let index = 0; index < args.length; index++) {
            const arg = args[index] as string;
            if (arg === HOURS_FLAG) {
                maxHoursInProgress = StuckCommand.parsedHours(args[++index] ?? "");
            } else if (arg.startsWith(HOURS_INLINE_PREFIX)) {
                maxHoursInProgress = StuckCommand.parsedHours(arg.slice(HOURS_INLINE_PREFIX.length));
            } else {
                otherArgs.push(arg);
            }
        }
        return { maxHoursInProgress, otherArgs };
    }

    private static parsedHours(text: string): number {
        if (!WHOLE_NUMBER.test(text)) {
            throw new CliError(`${HOURS_FLAG} must be a whole number of hours, got '${text}'`);
        }
        return Number(text);
    }
}
