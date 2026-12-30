import { LINE_SEPARATOR } from "../../core/text.js";
import type { Ticket } from "../../core/ticket.js";
import { CliError, UsageError } from "../cli-error.js";
import type { ListOptions } from "../list-options.js";
import { TicketRow } from "../ticket-row.js";

const USAGE = "Usage: ticket find <regex> [--status=X] [-T tag] [--leader=X] [--limit=N]";
/** How much of the first matching line a row quotes. */
const QUOTE_LENGTH = 120;
/** How much of the quote is text before the match. */
const QUOTE_LEAD = 40;
const TITLE_LINE = /^title:/;

interface Hit {
    readonly ticket: Ticket;
    readonly inTitle: boolean;
    readonly lineCount: number;
    readonly quote: string;
}

/**
 * `find <regex>`: the tickets, closed ones too, with a line that matches; one row each. Title matches
 * first, then the tickets with the most matching lines.
 */
export class FindCommand {
    static render(tickets: readonly Ticket[], options: ListOptions): string {
        const [pattern, ...others] = options.positionals;
        const stray = options.unknownFlags[0] ?? others[0];
        if (pattern === undefined || pattern === "" || stray !== undefined) {
            const problem = stray === undefined ? [] : [`Error: unexpected argument '${stray}' (quote a regex with spaces)`];
            throw new UsageError([...problem, USAGE]);
        }
        const regex = FindCommand.regexOf(pattern);
        const hits = tickets
            .filter((ticket) => options.filter.matches(ticket))
            .flatMap((ticket) => FindCommand.hitOf(ticket, regex))
            .sort((a, b) => Number(b.inTitle) - Number(a.inTitle) || b.lineCount - a.lineCount);
        if (hits.length === 0) {
            return `No ticket has a line that matches /${pattern}/i.${LINE_SEPARATOR}`;
        }
        const shown = options.rowLimit.applyTo(hits);
        const hidden = hits.length - shown.length;
        const rows = [
            ...shown.map((hit) => FindCommand.row(hit)),
            ...(hidden > 0 ? [`${hidden} more tickets not shown: --limit=${hits.length}, or a narrower regex`] : []),
        ];
        return rows.map((row) => `${row}${LINE_SEPARATOR}`).join("");
    }

    private static regexOf(pattern: string): RegExp {
        try {
            return new RegExp(pattern, "i");
        } catch (error) {
            throw new CliError(`not a valid regex: '${pattern}' (${(error as Error).message})`);
        }
    }

    /** One hit or none. */
    private static hitOf(ticket: Ticket, regex: RegExp): readonly Hit[] {
        const matching = ticket
            .text()
            .split(LINE_SEPARATOR)
            .filter((line) => regex.test(line));
        const inTitle = regex.test(ticket.titleText);
        // The row prints the title anyway, so another line tells more.
        const quoted = matching.find((line) => !TITLE_LINE.test(line));
        return matching.length === 0 && !inTitle
            ? []
            : [
                  {
                      ticket,
                      inTitle,
                      lineCount: matching.length,
                      quote: quoted === undefined ? "" : FindCommand.quoteOf(quoted, regex),
                  },
              ];
    }

    private static quoteOf(line: string, regex: RegExp): string {
        const start = Math.max(0, line.search(regex) - QUOTE_LEAD);
        const end = start + QUOTE_LENGTH;
        return `${start > 0 ? "…" : ""}${line.slice(start, end).trim()}${end < line.length ? "…" : ""}`;
    }

    private static row(hit: Hit): string {
        const quote = hit.quote === "" ? "" : `  | ${hit.lineCount}x: ${hit.quote}`;
        return `${TicketRow.withStatus(hit.ticket)}${quote}`;
    }
}
