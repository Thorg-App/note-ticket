/** A ticket body as its parts: `## ` sections and timestamped notes. Pure; used to show only some of them. */

import { LINE_SEPARATOR } from "./text.js";

const SECTION_HEADING = /^## +(.+?)\s*$/;
const NOTES_HEADING = "Notes";
/** What `add-note` takes for an existing notes section (`ticket-note.ts`): `## Notes for QA` too. */
const HOLDS_NOTES = /^## +Notes/;
/** Opens a code block. Backticks with another backtick behind them are inline code, not a fence. */
const CODE_FENCE = /^ {0,3}(`{3,}(?!.*`)|~{3,})/;
/** Closes one, when it is the same character and at least as long as the fence that opened it. */
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})\s*$/;
/** The line `add-note` puts above each note. */
const NOTE_STAMP = /^\*\*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\*\*$/;

/** The name of the text above the first heading. */
export const TOP_SECTION = "(top)";

export interface TicketPart {
    /** A section's heading without `## `, or a note's timestamp. */
    readonly name: string;
    /** The part as it is in the file, its heading or timestamp line included, without blank lines around it. */
    readonly text: string;
}

export class TicketParts {
    private constructor(
        /** In file order; without `## Notes`, whose content is `notes`. */
        readonly sections: readonly TicketPart[],
        /** In file order, so the last one is the newest. */
        readonly notes: readonly TicketPart[],
    ) {}

    /**
     * Every non-blank line of `body` lands in exactly one part, so a caller can name all it leaves out.
     *
     * WHY a heading below `## Notes` starts a section: people add sections at the end of the file, and
     * `add-note` then appends below them. So a note is known by its timestamp line, wherever it is after `## Notes`.
     */
    static of(body: string): TicketParts {
        const sections: TicketPart[] = [];
        const notes: TicketPart[] = [];
        let name = TOP_SECTION;
        let target = sections;
        let lines: string[] = [];
        let notesSeen = false;
        /** The fence of the code block the line is in; "" outside one. */
        let openFence = "";
        const startPart = (nextName: string, nextTarget: TicketPart[], firstLines: string[]): void => {
            const text = lines.join(LINE_SEPARATOR).trim();
            if (text !== "") {
                target.push({ name, text });
            }
            [name, target, lines] = [nextName, nextTarget, firstLines];
        };
        for (const line of body.split(LINE_SEPARATOR)) {
            // A stamp and `## Notes` also count in a code block: one that is never closed MUST NOT hide the notes.
            notesSeen ||= HOLDS_NOTES.test(line);
            const stamp = notesSeen ? NOTE_STAMP.exec(line)?.[1] : undefined;
            const headingText = SECTION_HEADING.exec(line)?.[1];
            const heading = openFence !== "" && headingText !== NOTES_HEADING ? undefined : headingText;
            if (stamp !== undefined) {
                openFence = "";
                startPart(stamp, notes, [line]);
            } else if (heading === NOTES_HEADING) {
                openFence = "";
                // Text written by hand under the heading, before the first stamp, counts as a note.
                startPart("no timestamp", notes, []);
            } else if (heading !== undefined) {
                startPart(heading, sections, [line]);
            } else {
                openFence = TicketParts.openFenceAfter(line, openFence);
                lines.push(line);
            }
        }
        startPart("", sections, []);
        return new TicketParts(sections, notes);
    }

    private static openFenceAfter(line: string, openFence: string): string {
        if (openFence === "") {
            return CODE_FENCE.exec(line)?.[1] ?? "";
        }
        return CLOSING_FENCE.exec(line)?.[1]?.startsWith(openFence) ? "" : openFence;
    }

    /** The sections with this heading, else those whose heading starts with it. Case does not count. */
    sectionsNamed(search: string): readonly TicketPart[] {
        // Only a `#` run with a space behind it is heading markup: `#2993 follow-up` is a name.
        const wanted = search.replace(/^#+ +/, "").trim().toLowerCase();
        const exact = this.sections.filter((section) => section.name.toLowerCase() === wanted);
        return exact.length > 0 || wanted === ""
            ? exact
            : this.sections.filter((section) => section.name.toLowerCase().startsWith(wanted));
    }
}
