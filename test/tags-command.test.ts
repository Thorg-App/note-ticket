/** `tags`: which tags it offers for a new ticket, and in what order. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CliError } from "../src/cli/cli-error.js";
import { TagsCommand } from "../src/cli/commands/tags.js";
import { Ticket } from "../src/core/ticket.js";

const RECENT_TICKETS = 200;

function ticketOf(title: string, tags: string, createdIso = "2026-01-01T00:00:00Z"): Ticket {
    const created = createdIso === "" ? "" : `created_iso: ${createdIso}\n`;
    return Ticket.parse("/t/a.md", `---\nid: a1\ntitle: "${title}"\n${created}tags: ${tags}\n---\n`);
}

function tagsOutput(tickets: readonly Ticket[], ...args: string[]): string {
    return TagsCommand.render(tickets, args, "ticket");
}

describe("GIVEN a store where many newer tickets no longer use an old tag", () => {
    const old = Array.from({ length: 300 }, () => ticketOf("Old", "[retired]", "2025-01-01T00:00:00Z"));
    const recent = Array.from({ length: RECENT_TICKETS }, () => ticketOf("New", "[current]", "2026-01-01T00:00:00Z"));
    const tickets = [...old, ...recent];

    it("THEN the overview leaves the old tag out and says how to see it", () => {
        assert.equal(
            tagsOutput(tickets),
            "Tags on the newest 200 tickets (how many carry each): current (200)\n" +
                "1 older or rarer tags not shown. By topic: ticket tags <topic>. Every tag: ticket tags --all\n",
        );
    });

    it("THEN --all lists both, most used first", () => {
        assert.equal(tagsOutput(tickets, "--all"), "All tags (tickets that carry each): retired (300), current (200)\n");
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
        assert.match(tagsOutput(tickets, "login"), /in the title: ui \(2\), auth \(1\), speed \(1\)\n/);
    });

    it("THEN space and hyphen are the same in a topic", () => {
        assert.match(tagsOutput(tickets, "ui export"), /named like it .*: ui-export \(1, unknown\)\n/);
    });

    it("THEN a topic is plain text, not a pattern", () => {
        assert.match(tagsOutput(tickets, "u.*"), /named like it .*: none\n/);
    });

    for (const args of [["--bogus"], ["--all", "ui"], ["-"], [" "]]) {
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
