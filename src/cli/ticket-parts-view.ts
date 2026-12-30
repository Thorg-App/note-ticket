import { LINE_SEPARATOR } from "../core/text.js";
import type { Ticket } from "../core/ticket.js";
import { type TicketPart, TicketParts } from "../core/ticket-parts.js";
import { CliError } from "./cli-error.js";
import type { ShowOptions } from "./show-options.js";

const EMPTY_VALUES: ReadonlySet<string> = new Set(["", "[]", '""', "''"]);
const PART_SEPARATOR = `${LINE_SEPARATOR}${LINE_SEPARATOR}`;

/** The sections of `show` that are computed from other tickets: heading -> its rows. */
export type RelationRows = ReadonlyMap<string, readonly string[]>;

/** The relations that say whether the ticket can move; `--brief` prints them and only counts the others. */
const RELATIONS_IN_BRIEF: ReadonlySet<string> = new Set(["Replaced by", "Blockers"]);

/** `show` with `--brief`, `--section` or `--notes`: the parts asked for, then one line that names the rest. */
export class TicketPartsView {
    /** @throws CliError for a section the ticket does not have; the message lists those it has. */
    static render(ticket: Ticket, relations: RelationRows, options: ShowOptions): string {
        const parts = TicketParts.of(ticket.body);
        const wanted = new Set(options.sections.flatMap((name) => TicketPartsView.sectionsNamed(name, parts, ticket)));
        // `--brief` is for "how does it stand?", so it brings the newest note.
        const noteCount = Math.max(options.noteCount, options.brief ? 1 : 0);
        const notes = noteCount === 0 ? [] : parts.notes.slice(-noteCount);
        const blocks = [
            options.brief ? TicketPartsView.setFields(ticket) : `${ticket.id} [${ticket.status}] ${ticket.titleText}`,
            ...(options.brief ? TicketPartsView.relationBlocks(relations) : []),
            ...parts.sections.filter((section) => wanted.has(section)).map((section) => section.text),
            ...(noteCount > 0 && notes.length === 0 ? ["(no notes)"] : notes.map((note) => note.text)),
            TicketPartsView.leftOut(
                parts.sections.filter((section) => !wanted.has(section)),
                parts.notes.length - notes.length,
                notes.length > 0,
                options.brief ? TicketPartsView.relationCounts(relations) : [],
            ),
        ];
        return `${blocks.filter((block) => block !== "").join(PART_SEPARATOR)}${LINE_SEPARATOR}`;
    }

    private static sectionsNamed(name: string, parts: TicketParts, ticket: Ticket): readonly TicketPart[] {
        const found = parts.sectionsNamed(name);
        if (found.length > 0) {
            return found;
        }
        const existing = parts.sections.map((section) => section.name).join(", ");
        const notes = parts.notes.length > 0 ? `. Its ${parts.notes.length} notes: --notes [N|all]` : "";
        throw new CliError(`${ticket.id} has no section '${name}'. It has: ${existing || "none"}${notes}`);
    }

    /** The frontmatter lines that hold a value. */
    private static setFields(ticket: Ticket): string {
        return ticket.frontmatter
            .entries()
            .map(({ key, rawValue }) => ({ key, value: rawValue === "" ? ticket.textField(key) : rawValue }))
            .filter(({ value }) => !EMPTY_VALUES.has(value))
            .map(({ key, value }) => `${key}: ${value}`)
            .join(LINE_SEPARATOR);
    }

    private static relationBlocks(relations: RelationRows): readonly string[] {
        return [...relations]
            .filter(([heading]) => RELATIONS_IN_BRIEF.has(heading))
            .map(([heading, rows]) => [`${heading}:`, ...rows].join(LINE_SEPARATOR));
    }

    private static relationCounts(relations: RelationRows): readonly string[] {
        return [...relations]
            .filter(([heading]) => !RELATIONS_IN_BRIEF.has(heading))
            .map(([heading, rows]) => `${heading} (${rows.length} tickets)`);
    }

    /** `Not shown (characters): …`, or "" when nothing of the body is left out. */
    private static leftOut(
        sections: readonly TicketPart[],
        noteCount: number,
        someNotesShown: boolean,
        relationCounts: readonly string[],
    ): string {
        const notes = noteCount > 0 ? [`${noteCount} ${someNotesShown ? "older " : ""}notes (--notes all)`] : [];
        const named = sections.map((section) => `${section.name} (${section.text.length})`);
        const all = [...named, ...notes, ...relationCounts];
        const how = named.length > 0 ? "Not shown (characters; print with --section NAME)" : "Not shown";
        return all.length === 0 ? "" : `${how}: ${all.join(", ")}`;
    }
}
