/** `tags`: which tags it offers for a new ticket, and in what order. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CliError } from "../src/cli/cli-error.js";
import { TagsCommand } from "../src/cli/commands/tags.js";
import { Ticket } from "../src/core/ticket.js";

function ticketOf(title: string, tags: string, createdIso = "2026-01-01T00:00:00Z"): Ticket {
    const created = createdIso === "" ? "" : `created_iso: ${createdIso}\n`;
    return Ticket.parse("/t/a.md", `---\nid: a1\ntitle: "${title}"\n${created}tags: ${tags}\n---\n`);
}

function tagsOutput(tickets: readonly Ticket[], ...args: string[]): string {
    return TagsCommand.render(tickets, args, "ticket");
}

describe("GIVEN an old tag on more tickets than a burst of newer work", () => {
    const old = Array.from({ length: 300 }, () => ticketOf("Old", "[steady]", "2025-01-01T00:00:00Z"));
    const burst = Array.from({ length: 200 }, () => ticketOf("New", "[burst]", "2026-01-01T00:00:00Z"));
    const tickets = [...old, ...burst];

    it("THEN the most used tag comes first, however old its tickets are", () => {
        assert.equal(tagsOutput(tickets), "Most used tags (tickets that carry each): steady (300), burst (200)\n");
    });

    it("THEN a count shows that many and says how to see the rest", () => {
        assert.equal(
            tagsOutput(tickets, "1"),
            "Most used tags (tickets that carry each): steady (300)\n" +
                "1 rarer tags not shown. By topic: ticket tags <topic>. Every tag: ticket tags --all\n",
        );
    });
});

describe("GIVEN more tags than the default count", () => {
    const tickets = Array.from({ length: 41 }, (_, index) => ticketOf("T", `[tag-${index}]`));

    it("THEN the default leaves one out", () => {
        assert.match(tagsOutput(tickets), /\n1 rarer tags not shown/);
    });

    it("THEN --all leaves none out", () => {
        assert.doesNotMatch(tagsOutput(tickets, "--all"), /not shown/);
    });
});

describe("GIVEN tickets with near-duplicate tags", () => {
    const tickets = [
        ticketOf("Login fails", "[auth, ui, ui]", "2026-01-03T00:00:00Z"),
        ticketOf("Slow LOGIN page", "[speed, ui]", "2026-02-04T00:00:00Z"),
        ticketOf("Export", "[ui-export, build]", ""),
    ];

    it("THEN a topic lists tags named like it from a word start, with count and last use", () => {
        assert.match(tagsOutput(tickets, "UI"), /named like it .*: ui \(2, 2026-02-04\), ui-export \(1, unknown\)\n/);
    });

    it("THEN a topic lists the tags of tickets with it in the title", () => {
        assert.match(tagsOutput(tickets, "login"), /in the title .*: ui \(2\), auth \(1\), speed \(1\)\n/);
    });

    it("THEN space and hyphen are the same in a topic", () => {
        assert.match(tagsOutput(tickets, "ui export"), /named like it .*: ui-export \(1, unknown\)\n/);
    });

    it("THEN a topic is plain text, not a pattern", () => {
        assert.match(tagsOutput(tickets, "u.*"), /named like it .*: none\n/);
    });

    for (const args of [["--bogus"], ["--all", "ui"], ["--all", "5"], ["0"], ["-"], [" "]]) {
        it(`THEN ${JSON.stringify(args)} is a usage error`, () => {
            assert.throws(() => tagsOutput(tickets, ...args), CliError);
        });
    }
});

describe("GIVEN a store without tags", () => {
    it("THEN the overview says so", () => {
        assert.equal(tagsOutput([ticketOf("T", "[]")]), "No tags in this ticket store yet.\n");
    });
});
