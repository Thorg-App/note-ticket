import { DepGraph } from "../../core/dep-graph.js";
import { TicketReplacements } from "../../core/ticket-replacements.js";
import { TicketStoreRules } from "../../core/ticket-store-rules.js";
import { type Ticket, TicketField } from "../../core/ticket.js";
import type { TicketStore } from "../../core/ticket-store.js";
import { CliError } from "../cli-error.js";
import { Pager } from "../pager.js";
import { ShowOptions } from "../show-options.js";
import { TicketLookup } from "../ticket-lookup.js";
import { type RelationRows, TicketPartsView } from "../ticket-parts-view.js";
import { TicketRow } from "../ticket-row.js";
import { LINE_SEPARATOR } from "../../core/text.js";

/** From this size on, a whole-file `show` says on stderr how to print less. */
const LONG_TICKET_CHARACTERS = 8000;

const FRONTMATTER_FENCE = "---";
/** `parent: <id>` inside the frontmatter — the only line `show` rewrites. */
const PARENT_LINE = /^parent: */;
const PARENT_TITLE_MARKER = "  # ";
const SECTION_BULLET = "- ";

/**
 * `show <id>...`: the ticket file as it is on disk, plus the relationships that are not in it.
 * With `--brief`, `--section`, `--notes` (`TicketPartsView`) or `--fields`: only that part.
 *
 * The file is echoed LINE BY LINE rather than parsed and re-serialised, so whatever the
 * author wrote survives verbatim; only the `parent:` line is annotated with the parent's
 * title. The computed sections follow in a fixed order: Replaced by, Blockers, Blocking, Children, Linked,
 * Replaces.
 */
export class ShowCommand {
    static run(store: TicketStore, args: readonly string[]): number {
        const options = ShowOptions.parse(args);
        const tickets = store.loadAll();
        const targets = TicketLookup.distinctByIds(tickets, options.ids);
        const rules = TicketStoreRules.forStoreRoot(store.storeRoot);
        if (options.fields.length > 0) {
            ShowCommand.refuseUnknownFields(options.fields, tickets, rules.declaredFieldNames);
            return Pager.write(targets.map((target) => ShowCommand.fieldsLine(target, options.fields)).join(""));
        }
        const graph = DepGraph.build(tickets, rules.doneStatuses);
        const replacements = TicketReplacements.among(tickets);
        const outputs = targets.map((target) =>
            options.isWholeFile
                ? ShowCommand.render(target, graph, replacements)
                : TicketPartsView.render(target, ShowCommand.relationRows(target, graph, replacements), options),
        );
        const text = outputs.join(LINE_SEPARATOR);
        if (options.isWholeFile && text.length >= LONG_TICKET_CHARACTERS) {
            process.stderr.write(
                `Long ticket (${text.length} characters). Only a part: show <id> --brief | --section NAME | --notes [N]\n`,
            );
        }
        return Pager.write(text);
    }

    /** `<id> <field>=[<value>] …`; a field the ticket does not have reads `=[]`. */
    private static fieldsLine(target: Ticket, fields: readonly string[]): string {
        const values = fields.map((field) => {
            const value = target.textField(field);
            return `${field}=${value.startsWith("[") && value.endsWith("]") ? value : `[${value}]`}`;
        });
        return `${target.id} ${values.join(" ")}${LINE_SEPARATOR}`;
    }

    /** A name that no ticket has is a typo; printed as empty it would read as "not set". */
    private static refuseUnknownFields(
        fields: readonly string[],
        tickets: readonly Ticket[],
        declaredFieldNames: readonly string[],
    ): void {
        const known = new Set([
            ...declaredFieldNames,
            ...Object.values(TicketField),
            ...tickets.flatMap((ticket) => ticket.frontmatter.entries().map((entry) => entry.key)),
        ]);
        const unknown = fields.filter((field) => !known.has(field));
        if (unknown.length > 0) {
            throw new CliError(`no ticket has the field '${unknown.join("', '")}'. Fields: ${[...known].sort().join(", ")}`);
        }
    }

    /** The whole output for one ticket: its file, then the computed sections. */
    static render(target: Ticket, graph: DepGraph, replacements: TicketReplacements): string {
        return ShowCommand.fileLines(target, graph) + ShowCommand.sections(target, graph, replacements);
    }

    /**
     * The file's own lines, with the parent's title appended to the `parent:` line.
     *
     * WHY line-based and not `Ticket.text()`: bash read the file with `getline`, which drops
     * a missing final newline — so a file not ending in one gains one here. Reproduced so
     * the two implementations are byte-identical on such a file.
     */
    private static fileLines(target: Ticket, graph: DepGraph): string {
        let fenceCount = 0;
        return ShowCommand.linesOf(target.text())
            .map((line) => {
                if (line === FRONTMATTER_FENCE) {
                    fenceCount++;
                    return line;
                }
                const inFrontmatter = fenceCount === 1;
                if (!inFrontmatter || !PARENT_LINE.test(line)) {
                    return line;
                }
                return ShowCommand.annotatedParent(line, graph);
            })
            .map((line) => `${line}${LINE_SEPARATOR}`)
            .join("");
    }

    /** `parent: <id>  # <title>`, or the line untouched when the parent is unknown. */
    private static annotatedParent(line: string, graph: DepGraph): string {
        const parentId = line.replace(PARENT_LINE, "");
        const parent = graph.get(parentId);
        return parent === undefined ? line : `${line}${PARENT_TITLE_MARKER}${parent.title}`;
    }

    /**
     * Text split into lines the way awk's `getline` reads records: the final newline is a
     * TERMINATOR, not a separator, so it does not produce a trailing empty line.
     */
    private static linesOf(text: string): readonly string[] {
        const lines = text.split(LINE_SEPARATOR);
        return lines[lines.length - 1] === "" ? lines.slice(0, -1) : lines;
    }

    /**
     * The computed sections, each omitted when it has no rows. `Replaced by` is first: it tells
     * the reader to look at another ticket instead.
     *
     * DIVERGENCE (deliberate): bash built Blocking and Children by iterating an awk
     * associative array, whose order is UNSPECIFIED, and appended one Blocking row per
     * matching `deps` ENTRY — so a ticket listing the target twice was printed twice. These
     * follow enumeration (path) order and list each ticket once. See
     * `docs-internal/migration-to-ts-high-level.md` (divergence #8).
     */
    private static sections(target: Ticket, graph: DepGraph, replacements: TicketReplacements): string {
        return [...ShowCommand.relationRows(target, graph, replacements)]
            .map(([heading, rows]) => TicketRow.text(["", `## ${heading}`, "", ...rows]))
            .join("");
    }

    /** Heading -> `- <id> [<status>] <title>` rows, in print order, without the empty ones. */
    private static relationRows(target: Ticket, graph: DepGraph, replacements: TicketReplacements): RelationRows {
        const targetId = target.id;
        const relations: readonly (readonly [string, readonly string[]])[] = [
            ["Replaced by", replacements.replacersOf(targetId)],
            ["Blockers", graph.blockerIdsOf(targetId)],
            ["Blocking", ShowCommand.idsOf(graph.activeDependents(targetId))],
            ["Children", ShowCommand.idsOf(graph.children(targetId))],
            ["Linked", target.links],
            ["Replaces", replacements.replacedIdsOf(targetId)],
        ];
        return new Map(
            relations
                .filter(([, ids]) => ids.length > 0)
                .map(([heading, ids]) => [
                    heading,
                    ids.map((id) => `${SECTION_BULLET}${TicketRow.identified(id, graph.get(id))}`),
                ]),
        );
    }

    private static idsOf(tickets: readonly Ticket[]): readonly string[] {
        return tickets.map((ticket) => ticket.id);
    }
}
