import type { FilledBoardSection } from "../../core/board.js";
import type { DoneStatuses } from "../../core/done-statuses.js";
import { FIELD_TYPE_TEXT } from "../../core/field-schema.js";
import { charactersOf } from "../../core/text.js";
import type { Ticket } from "../../core/ticket.js";
import type { TicketStore } from "../../core/ticket-store.js";
import { BOARD_KEY, type TicketStoreRules } from "../../core/ticket-store-rules.js";
import { CliError, UsageError } from "../cli-error.js";
import type { CommandEnvironment } from "../command-environment.js";
import { ListOptions } from "../list-options.js";
import { TicketRow } from "../ticket-row.js";

/** Prints every ticket of every section, whatever the config's limits. */
const ALL_FLAG = "--all";
const DETAIL_INDENT = "    ";
/** Longer titles are cut: the board is for a glance, `show <id>` has the rest. */
const MAX_TITLE_LENGTH = 90;
const CUT_MARK = "...";

const MS_PER_HOUR = 3_600_000;
const HOURS_PER_DAY = 24;

/**
 * `board`: the store's tickets under the sections its config names (`board`), one or two lines
 * per ticket. Takes the filters of the listing commands (`--leader=X`, `-T tag`, ...).
 */
export class BoardCommand {
    /** @throws CliError when the config has no board, UsageError for an unknown argument. */
    static render(
        store: TicketStore,
        args: readonly string[],
        rules: TicketStoreRules,
        environment: CommandEnvironment,
    ): string {
        const printAll = args.includes(ALL_FLAG);
        // WHY taken out first: a store may declare a field `all`, whose filter would take the flag.
        const options = ListOptions.parse(
            args.filter((arg) => arg !== ALL_FLAG),
            rules.declaredFieldNames,
        );
        const stray =
            options.unknownFlags[0] ??
            options.positionals[0] ??
            (options.limitText === undefined ? undefined : `--limit=${options.limitText}`);
        if (stray !== undefined) {
            // WHY not skipped as `ls` does: `board bob` would print everyone's tickets as if they were bob's.
            throw new UsageError([
                `Unknown argument: ${stray}`,
                `Usage: ${environment.programName} board [${ALL_FLAG}] [--leader=X] [--<field>=X] [-a X] [-T tag]`,
            ]);
        }
        if (rules.board === undefined) {
            throw new CliError(
                `this ticket store has no board. Add "${BOARD_KEY}" to its ticket_config.json ` +
                    `(see docs/cli.md, "Board"), or list tickets with \`${environment.programName} ls\`.`,
            );
        }
        const all = store.loadAll();
        const now = environment.clock.nowIso();
        const shown = all.filter((ticket) => options.filter.matches(ticket));
        const board = rules.board.filledWith(shown, all, rules.doneStatuses, now);
        const rows = new BoardRows(store, rules, new Map(all.map((ticket) => [ticket.id, ticket])), Date.parse(now));
        const blocks = board.sections
            .filter(({ tickets }) => tickets.length > 0)
            .map((filled) => BoardCommand.block(filled, rows, printAll, environment.programName));
        if (board.unplaced.length > 0) {
            blocks.push([`Not on the board: ${BoardCommand.statusCounts(board.unplaced)}`]);
        }
        if (options.filter.isForOneLeader) {
            blocks.push(...BoardCommand.withoutLeader(all, rules.doneStatuses));
        }
        return blocks.length === 0
            ? TicketRow.text(["No tickets to show."])
            : blocks.map((block) => TicketRow.text(block)).join("\n");
    }

    private static block(
        { section, tickets }: FilledBoardSection,
        rows: BoardRows,
        printAll: boolean,
        programName: string,
    ): readonly string[] {
        const printed = printAll ? tickets : tickets.slice(0, section.limit);
        const hidden = tickets.length - printed.length;
        return [
            `## ${section.title} (${tickets.length})`,
            ...printed.flatMap((ticket) => rows.of(ticket, section.show, section.expect)),
            ...(hidden > 0 ? [`${CUT_MARK} ${hidden} more: \`${programName} board ${ALL_FLAG}\` with the same filters`] : []),
        ];
    }

    /** WHY said on every leader's board: a ticket without a leader is on none of them, and nobody would notice. */
    private static withoutLeader(all: readonly Ticket[], doneStatuses: DoneStatuses): readonly (readonly string[])[] {
        const count = all.filter((ticket) => ticket.leader === "" && !doneStatuses.meansWorkIsOver(ticket.status)).length;
        return count === 0 ? [] : [[`On no leader's board, for they have no leader: ${count} not-done tickets`]];
    }

    /** `13 punted, 2 p2`, in order of first appearance. */
    private static statusCounts(tickets: readonly Ticket[]): string {
        const counts = new Map<string, number>();
        tickets.forEach(({ status }) => counts.set(status, (counts.get(status) ?? 0) + 1));
        return [...counts].map(([status, count]) => `${count} ${status}`).join(", ");
    }
}

/** The lines of one ticket: a row, then one line per long text field. */
class BoardRows {
    private readonly textFields: ReadonlySet<string>;
    private readonly doneStatuses: DoneStatuses;

    constructor(
        private readonly store: TicketStore,
        rules: TicketStoreRules,
        private readonly byId: ReadonlyMap<string, Ticket>,
        private readonly nowMs: number,
    ) {
        this.textFields = new Set(
            rules.declaredFields.filter(({ schema }) => schema?.type === FIELD_TYPE_TEXT).map(({ name }) => name),
        );
        this.doneStatuses = rules.doneStatuses;
    }

    /** `<id> P1 [<status>] <short fields> <title> <- [open deps] (<age>)`, then `<field>: <text>` lines. */
    of(ticket: Ticket, show: readonly string[], expect: readonly string[]): readonly string[] {
        const short = show
            .filter((field) => !this.textFields.has(field))
            .map((field) => ticket.textField(field))
            .filter((value) => value !== "");
        const openDeps = ticket.deps.filter((id) => this.holds(ticket, id));
        const row = [
            ticket.id,
            `P${ticket.priority}`,
            `[${ticket.status}]`,
            ...short,
            BoardRows.cutTitle(ticket.titleText),
            ...(openDeps.length > 0 ? [`<- [${openDeps.join(", ")}]`] : []),
            `(${this.age(ticket)})`,
        ].join(" ");
        const details = show
            .filter((field) => this.textFields.has(field) && ticket.textField(field) !== "")
            .map((field) => `${DETAIL_INDENT}${field}: ${ticket.textField(field)}`);
        const missing = expect.filter((field) => ticket.textField(field) === "");
        return [row, ...details, ...missing.map((field) => `${DETAIL_INDENT}${field}: NOT SET`)];
    }

    private holds(ticket: Ticket, depId: string): boolean {
        const dep = this.byId.get(depId);
        return dep === undefined || !this.doneStatuses.countsAsClosedFor(ticket, dep);
    }

    /** Time since the file last changed, a note included: `3h`, `2d`. */
    private age(ticket: Ticket): string {
        const hours = Math.max(0, Math.floor((this.nowMs - this.store.modifiedMs(ticket)) / MS_PER_HOUR));
        return hours < HOURS_PER_DAY ? `${hours}h` : `${Math.floor(hours / HOURS_PER_DAY)}d`;
    }

    private static cutTitle(title: string): string {
        const characters = charactersOf(title);
        return characters.length <= MAX_TITLE_LENGTH
            ? title
            : `${characters.slice(0, MAX_TITLE_LENGTH - CUT_MARK.length).join("").trimEnd()}${CUT_MARK}`;
    }
}
