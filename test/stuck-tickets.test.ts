/** `StuckTickets`: which tickets cannot move, why, and how sure that is. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DoneStatuses } from "../src/core/done-statuses.js";
import { StuckTickets, type StuckTicket } from "../src/core/stuck-tickets.js";
import { Ticket } from "../src/core/ticket.js";

const NOW = "2026-01-02T00:00:00Z";
const MAX_HOURS = 12;

interface TicketSpec {
    readonly status?: string;
    readonly deps?: string;
    readonly type?: string;
    readonly statusUpdated?: string;
}

function ticketOf(id: string, { status = "open", deps = "", type = "task", statusUpdated = NOW }: TicketSpec = {}): Ticket {
    const lines = [
        "---", `id: ${id}`, `title: "Title ${id}"`, `status: ${status}`, `deps: [${deps}]`, `type: ${type}`,
        ...(statusUpdated === "" ? [] : [`status_updated_iso: ${statusUpdated}`]), "---", "",
    ];
    return Ticket.parse(`/t/${id}.md`, lines.join("\n"));
}

function stuckIn(...tickets: readonly Ticket[]): readonly StuckTicket[] {
    return StuckTickets.find(tickets, DoneStatuses.DEFAULT, { nowIso: NOW, maxHoursInProgress: MAX_HOURS });
}

/** `<id> <type> <confidence>` per reason. */
function summary(stuck: readonly StuckTicket[]): readonly string[] {
    return stuck.flatMap(({ ticket, reasons }) =>
        reasons.map(({ type, confidence }) => `${ticket.id} ${type} ${confidence}`),
    );
}

describe("GIVEN dependencies that can never close", () => {
    it("THEN every member of a cycle is stuck for certain", () => {
        assert.deepEqual(summary(stuckIn(ticketOf("a", { deps: "b" }), ticketOf("b", { deps: "a" }))), [
            "a dep_cycle certain",
            "b dep_cycle certain",
        ]);
    });

    it("THEN the reason shows the walk through the cycle", () => {
        const [first] = stuckIn(ticketOf("a", { deps: "b" }), ticketOf("b", { deps: "a" }));
        assert.match(first?.reasons[0]?.why ?? "", /a -> b -> a/);
    });

    it("THEN a member of two overlapping cycles is not missed", () => {
        const stuck = stuckIn(
            ticketOf("a", { deps: "b, d" }), ticketOf("b", { deps: "c" }), ticketOf("c", { deps: "a" }), ticketOf("d", { deps: "c" }),
        );
        assert.deepEqual(stuck.map(({ ticket }) => ticket.id), ["a", "b", "c", "d"]);
    });

    it("THEN a ticket that depends on itself is a cycle", () => {
        assert.deepEqual(summary(stuckIn(ticketOf("a", { deps: "a" }))), ["a dep_cycle certain"]);
    });

    it("THEN a cycle with a closed member is not stuck", () => {
        assert.deepEqual(stuckIn(ticketOf("a", { deps: "b" }), ticketOf("b", { deps: "a", status: "closed" })), []);
    });

    it("THEN a dropped dependency is stuck for certain, also for a queued ticket", () => {
        const stuck = stuckIn(ticketOf("a", { deps: "b", status: "queued" }), ticketOf("b", { status: "closed__dropped" }));
        assert.deepEqual(summary(stuck), ["a dropped_dep certain"]);
    });

    it("THEN a dependency in the legacy status done is stuck for certain", () => {
        assert.deepEqual(summary(stuckIn(ticketOf("a", { deps: "b" }), ticketOf("b", { status: "done" }))), [
            "a done_dep certain",
        ]);
    });

    it("THEN a dependency on an unknown id is stuck for certain", () => {
        assert.deepEqual(summary(stuckIn(ticketOf("a", { deps: "gone" }))), ["a missing_dep certain"]);
    });

    it("THEN a dependency listed twice is one reason", () => {
        assert.deepEqual(summary(stuckIn(ticketOf("a", { deps: "gone, gone" }))), ["a missing_dep certain"]);
    });

    it("THEN a finished ticket is never stuck", () => {
        assert.deepEqual(stuckIn(ticketOf("a", { deps: "gone", status: "closed" })), []);
    });
});

describe("GIVEN a store that counts closed__dropped as done", () => {
    it("THEN a dropped dependency does not block, so nothing is stuck", () => {
        const dropped = DoneStatuses.DEFAULT.dropped;
        const stuck = StuckTickets.find(
            [ticketOf("a", { deps: "b" }), ticketOf("b", { status: "closed__dropped" })],
            new DoneStatuses(dropped, [], dropped),
            { nowIso: NOW, maxHoursInProgress: MAX_HOURS },
        );
        assert.deepEqual(stuck, []);
    });
});

describe("GIVEN dependencies that are only delayed", () => {
    it("THEN one on an open ticket is not stuck", () => {
        assert.deepEqual(stuckIn(ticketOf("a", { deps: "b" }), ticketOf("b")), []);
    });

    it("THEN one on a punted ticket is likely stuck", () => {
        assert.deepEqual(summary(stuckIn(ticketOf("a", { deps: "b" }), ticketOf("b", { status: "punted" }))), [
            "a punted_dep likely",
        ]);
    });
});

describe("GIVEN tickets in progress", () => {
    const inProgress = (statusUpdated: string, type = "task") => ticketOf("a", { status: "in_progress", statusUpdated, type });

    it("THEN one past the limit is likely stuck", () => {
        assert.deepEqual(summary(stuckIn(inProgress("2026-01-01T11:59:59Z"))), ["a long_in_progress likely"]);
    });

    it("THEN one exactly at the limit is not", () => {
        assert.deepEqual(stuckIn(inProgress("2026-01-01T12:00:00Z")), []);
    });

    it("THEN one without a readable stamp is reported, not hidden", () => {
        assert.match(stuckIn(inProgress(""))[0]?.reasons[0]?.why ?? "", /unknown/);
    });

    it("THEN an epic is not: it is open as long as its work", () => {
        assert.deepEqual(stuckIn(inProgress("2025-01-01T00:00:00Z", "epic")), []);
    });
});

describe("GIVEN tickets behind a stuck one", () => {
    const stuck = stuckIn(
        ticketOf("a", { status: "in_progress", statusUpdated: "2026-01-01T00:00:00Z" }),
        ticketOf("b", { deps: "a" }),
        ticketOf("c", { deps: "b" }),
        ticketOf("z", { deps: "gone" }),
    );

    it("THEN it names all of them, through any number of steps", () => {
        assert.deepEqual(stuck.find(({ ticket }) => ticket.id === "a")?.holdsUpIds, ["b", "c"]);
    });

    it("THEN certain ones come before likely ones", () => {
        assert.deepEqual(stuck.map(({ ticket }) => ticket.id), ["z", "a"]);
    });
});
