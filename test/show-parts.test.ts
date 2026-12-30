/** `show --brief|--section|--notes` and `find`: what they print, and that they name what they leave out. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { FindCommand } from "../src/cli/commands/find.js";
import { ListOptions } from "../src/cli/list-options.js";
import { ShowOptions } from "../src/cli/show-options.js";
import { TicketPartsView } from "../src/cli/ticket-parts-view.js";
import { TicketParts } from "../src/core/ticket-parts.js";
import { Ticket } from "../src/core/ticket.js";

const BODY = `
Intro.

## Why
Because.

## Design
\`\`\`
## not a heading
\`\`\`
Plan.

## Notes

**2026-01-01T00:00:00Z**

first

**2026-01-02T00:00:00Z**

second

## Approaches tried
- one

**2026-01-03T00:00:00Z**

third
`;

function ticketOf(body: string, title = "T", id = "a1"): Ticket {
    return Ticket.parse(`/t/${id}.md`, `---\nid: ${id}\ntitle: "${title}"\nstatus: open\ndeps: []\nleader: ann\n---\n${body}`);
}

function shown(...args: string[]): string {
    return TicketPartsView.render(ticketOf(BODY), new Map([["Linked", ["- b [open] B"]]]), ShowOptions.parse(["a1", ...args]));
}

describe("GIVEN a body with a section and a note below its notes", () => {
    const parts = TicketParts.of(BODY);

    it("THEN each heading outside a code block is a section", () => {
        assert.deepEqual(parts.sections.map((part) => part.name), ["(top)", "Why", "Design", "Approaches tried"]);
    });

    it("THEN every timestamp is a note, the one below the later section too", () => {
        assert.deepEqual(parts.notes.map((part) => part.text.split("\n").at(-1)), ["first", "second", "third"]);
    });

    it("THEN --section prints it by the start of its name, and names the rest", () => {
        assert.equal(
            shown("--section", "appro"),
            "a1 [open] T\n\n## Approaches tried\n- one\n\n" +
                "Not shown (characters; print with --section NAME): (top) (6), Why (15), Design (40), 3 notes (--notes all)\n",
        );
    });

    it("THEN --notes 1 prints the newest and counts the older ones", () => {
        assert.match(shown("--notes", "1"), /third\n\nNot shown .*2 older notes \(--notes all\)\n$/);
    });

    it("THEN --notes all leaves no note out", () => {
        assert.doesNotMatch(shown("--notes", "all"), /older notes/);
    });

    it("THEN --brief prints the set fields without the empty ones", () => {
        assert.match(shown("--brief"), /^id: a1\ntitle: "T"\nstatus: open\nleader: ann\n\n/);
    });

    it("THEN --brief counts the relations it leaves out", () => {
        assert.match(shown("--brief"), /Linked \(1 tickets\)\n$/);
    });

    it("THEN an unknown section is an error that lists the ones there are", () => {
        assert.throws(() => shown("--section", "Goal"), /no section 'Goal'\. It has: \(top\), Why, Design, Approaches tried/);
    });
});

describe("GIVEN a code block that is never closed above the notes", () => {
    it("THEN the notes are still found", () => {
        assert.equal(TicketParts.of("## Why\n```\nx\n\n## Notes\n\n**2026-01-01T00:00:00Z**\n\nn\n").notes.length, 1);
    });
});

describe("GIVEN notes that add-note put below a heading that only starts with Notes", () => {
    const parts = TicketParts.of("## Notes for QA\nx\n\n**2026-01-01T00:00:00Z**\n\nn\n");

    it("THEN the notes are found", () => {
        assert.deepEqual(parts.notes.map((part) => part.name), ["2026-01-01T00:00:00Z"]);
    });

    it("THEN the heading stays a section", () => {
        assert.deepEqual(parts.sections.map((part) => part.name), ["Notes for QA"]);
    });
});

describe("GIVEN a line that looks like a code fence but opens or closes no block", () => {
    const sectionsOf = (body: string): readonly string[] => TicketParts.of(body).sections.map((part) => part.name);

    it("THEN inline code in three backticks hides no later section", () => {
        assert.deepEqual(sectionsOf("## Why\n```npm test``` fails\n\n## Design\nx\n"), ["Why", "Design"]);
    });

    it("THEN a shorter or other fence inside a block does not close it", () => {
        assert.deepEqual(sectionsOf("## Why\n````\n```\n~~~\n## no\n````\n\n## Design\nx\n"), ["Why", "Design"]);
    });
});

describe("GIVEN a heading whose text starts with #", () => {
    const parts = TicketParts.of("## #2993 follow-up\nx\n");

    for (const search of ["#2993", "## #2993 follow-up"]) {
        it(`THEN '${search}' finds it`, () => {
            assert.deepEqual(parts.sectionsNamed(search).map((part) => part.name), ["#2993 follow-up"]);
        });
    }
});

describe("GIVEN --fields without a field name", () => {
    it("THEN it is an error, not the whole file", () => {
        assert.throws(() => ShowOptions.parse(["a1", "--fields", ","]), /'--fields' requires a field name/);
    });
});

describe("GIVEN tickets with a word in the title, in the text, and in neither", () => {
    const tickets = [ticketOf("a bridge\nbridge", "Other", "a1"), ticketOf("", "Low Bridge", "b2"), ticketOf("x", "None", "c3")];
    const find = (...args: string[]): string => FindCommand.render(tickets, ListOptions.parse(args));

    it("THEN find prints the title match first and quotes the text match", () => {
        assert.equal(find("bridge"), "b2       [open] - Low Bridge\na1       [open] - Other  | 2x: a bridge\n");
    });

    it("THEN a limit names how many are left out", () => {
        assert.match(find("bridge", "--limit=1"), /\n1 more tickets not shown: --limit=2/);
    });

    it("THEN no match is said, not silent", () => {
        assert.equal(find("tunnel"), "No ticket has a line that matches /tunnel/i.\n");
    });

    it("THEN an unquoted second word is an error", () => {
        assert.throws(() => find("low", "bridge"), /unexpected argument 'bridge'/);
    });
});

describe("GIVEN a number right after --notes and no id before it", () => {
    it("THEN show refuses it: it could be an id", () => {
        assert.throws(() => ShowOptions.parse(["--notes", "2993", "2994"]), /an id or a count/);
    });

    it("THEN --notes=N is taken as the count", () => {
        assert.equal(ShowOptions.parse(["--notes=2", "2994"]).noteCount, 2);
    });
});
