import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Ticket } from "../src/core/ticket.js";
import { TicketRelation } from "../src/core/ticket-relations.js";
import { TicketReplacements } from "../src/core/ticket-replacements.js";

function ticketOf(id: string, ...fields: readonly string[]): Ticket {
    return Ticket.parse(`/x/_tickets/${id}.md`, ["---", `id: ${id}`, ...fields, "---", "", "Body.", ""].join("\n"));
}

describe("TicketReplacements GIVEN the relation in one file only", () => {
    const newSideOnly = TicketReplacements.among([ticketOf("new", "replaces: [old]"), ticketOf("old")]);
    const oldSideOnly = TicketReplacements.among([ticketOf("new"), ticketOf("old", "replaced_by: [new]")]);

    it("THEN the replaced ids come from either file", () => {
        assert.deepEqual([newSideOnly.replacedIdsOf("new"), oldSideOnly.replacedIdsOf("new")], [["old"], ["old"]]);
    });

    it("THEN the replacers come from either file", () => {
        assert.deepEqual([newSideOnly.replacersOf("old"), oldSideOnly.replacersOf("old")], [["new"], ["new"]]);
    });
});

describe("TicketReplacements GIVEN the relation in both files", () => {
    it("THEN each id is listed once", () => {
        const both = TicketReplacements.among([ticketOf("new", "replaces: [old, old]"), ticketOf("old", "replaced_by: [new]")]);
        assert.deepEqual([both.replacedIdsOf("new"), both.replacersOf("old")], [["old"], ["new"]]);
    });
});

describe("TicketReplacements.replacesDirectlyOrThroughOthers", () => {
    it("finds a direct replacement", () => {
        const direct = TicketReplacements.among([ticketOf("a", "replaces: [b]")]);
        assert.equal(direct.replacesDirectlyOrThroughOthers("a", "b"), true);
    });

    it("does not read the relation backwards", () => {
        const direct = TicketReplacements.among([ticketOf("a", "replaces: [b]")]);
        assert.equal(direct.replacesDirectlyOrThroughOthers("b", "a"), false);
    });

    it("finds a path whose steps are stored in different files", () => {
        const chain = TicketReplacements.among([ticketOf("a", "replaces: [b]"), ticketOf("b"), ticketOf("c", "replaced_by: [b]")]);
        assert.equal(chain.replacesDirectlyOrThroughOthers("a", "c"), true);
    });

    it("goes through an id without a file", () => {
        const chain = TicketReplacements.among([ticketOf("a", "replaces: [ghost]"), ticketOf("c", "replaced_by: [ghost]")]);
        assert.equal(chain.replacesDirectlyOrThroughOthers("a", "c"), true);
    });

    it("ends on a loop that is already on disk", () => {
        const loop = TicketReplacements.among([ticketOf("a", "replaces: [b]"), ticketOf("b", "replaces: [a]"), ticketOf("c")]);
        assert.equal(loop.replacesDirectlyOrThroughOthers("a", "c"), false);
    });
});

describe("TicketRelation.REPLACES / REPLACED_BY", () => {
    it("removes the key with its last id", () => {
        const updated = TicketRelation.REPLACES.withRemoved(ticketOf("a", "replaces: [b]", "status: open"), "b");
        assert.equal(updated?.text(), ticketOf("a", "status: open").text());
    });

    it("removes a key written as a YAML block list whole", () => {
        const updated = TicketRelation.REPLACED_BY.withRemoved(ticketOf("a", "replaced_by:", "  - b", "status: open"), "b");
        assert.equal(updated?.text(), ticketOf("a", "status: open").text());
    });

    it("keeps the other ids", () => {
        const updated = TicketRelation.REPLACES.withRemoved(ticketOf("a", "replaces: [b, c]"), "b");
        assert.deepEqual(updated?.replaces, ["c"]);
    });
});
