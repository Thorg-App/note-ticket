import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CustomTicketStatusParser } from "../src/core/custom-ticket-status.js";
import { DoneStatuses } from "../src/core/done-statuses.js";
import { QueueCycleError, QueueUpdate, UnclosedDepsError } from "../src/core/queue-update.js";
import { StatusUpdate } from "../src/core/status-update.js";
import { Ticket, type TicketStatus } from "../src/core/ticket.js";
import { TicketQueue } from "../src/core/ticket-queue.js";
import { idsOf, type QueueTicketSpec, ticketsOf } from "./queue-fixtures.js";

const NOW = "2026-12-21T12:00:00Z";
const MERGED_LEADER = CustomTicketStatusParser.of("closed__merged-leader-master");
const MERGED = CustomTicketStatusParser.of("closed__merged");
const DONE = new DoneStatuses([MERGED], [MERGED_LEADER]);

function find(tickets: readonly Ticket[], id: string): Ticket {
    const ticket = tickets.find((candidate) => candidate.id === id);
    assert.ok(ticket);
    return ticket;
}

function queued(specs: readonly QueueTicketSpec[], id: string, behindIds: readonly string[] = []): Ticket | undefined {
    const tickets = ticketsOf(specs);
    return QueueUpdate.queued(find(tickets, id), tickets, behindIds, NOW, DONE);
}

describe("QueueUpdate.queued", () => {
    it("GIVEN an open ticket THEN it is queued and stamped", () => {
        const updated = queued([{ id: "a", status: "open" }], "a");
        assert.deepEqual([updated?.status, updated?.statusUpdatedIso], ["queued", NOW]);
    });

    it("GIVEN an open ticket with an old queued_behind THEN it joins without it", () => {
        assert.equal(queued([{ id: "b", status: "open", behind: ["a"] }], "b")?.frontmatter.has("queued_behind"), false);
    });

    it("GIVEN ids to be behind THEN they replace queued_behind, without repeats", () => {
        const specs = [{ id: "a" }, { id: "b", status: "open", behind: ["z"] }];
        assert.deepEqual(queued(specs, "b", ["a", "a"])?.queuedBehind, ["a"]);
    });

    it("GIVEN a queued ticket and no ids THEN nothing changes", () => {
        assert.equal(queued([{ id: "a" }, { id: "b", behind: ["a"] }], "b"), undefined);
    });

    it("GIVEN a queued ticket already behind the same ids THEN nothing changes", () => {
        assert.equal(queued([{ id: "a" }, { id: "b", behind: ["a"] }], "b", ["a"]), undefined);
    });

    it("GIVEN a queued ticket and other ids THEN it moves and keeps its waiting time", () => {
        const stamp = "2025-01-01T00:00:00Z";
        const moved = queued([{ id: "a" }, { id: "b", stamp }], "b", ["a"]);
        assert.deepEqual([moved?.queuedBehind, moved?.statusUpdatedIso], [["a"], stamp]);
    });

    it("GIVEN unclosed deps THEN it is refused, naming each with its status", () => {
        const specs = [{ id: "a", status: "open", deps: ["x", "ghost", "y"] }, { id: "x", status: "open" }, { id: "y", status: MERGED }];
        assert.throws(() => queued(specs, "a"), new UnclosedDepsError("a", [
            { id: "x", status: "open" },
            { id: "ghost", status: undefined },
        ]));
    });

    it("GIVEN only unknown deps THEN the error does not advise undep, which cannot find them", () => {
        assert.throws(() => queued([{ id: "a", status: "open", deps: ["ghost"] }], "a"), {
            message:
                "cannot queue a: it waits on tickets that are not closed: ghost [not found]. " +
                "Remove the unknown ids from the deps line of its file",
        });
    });

    it("GIVEN a dep done for the same leader THEN it is queued", () => {
        const specs = [{ id: "d", status: MERGED_LEADER, leader: "L" }, { id: "t", status: "open", deps: ["d"], leader: "L" }];
        assert.equal(queued(specs, "t")?.status, "queued");
    });

    it("GIVEN a dep done for the same leader with other spaces around the name THEN it is queued", () => {
        const specs = [{ id: "d", status: MERGED_LEADER, leader: '" L "' }, { id: "t", status: "open", deps: ["d"], leader: "L" }];
        assert.equal(queued(specs, "t")?.status, "queued");
    });

    for (const [name, dLeader, tLeader] of [["another", "L", "M"], ["no", "L", undefined], ["an empty", "", ""], ["a blank", '" "', '" "']] as const) {
        it(`GIVEN a dep done for a leader and a ticket with ${name} leader THEN it is refused`, () => {
            const specs: QueueTicketSpec[] = [
                { id: "d", status: MERGED_LEADER, leader: dLeader },
                { id: "t", status: "open", deps: ["d"], ...(tLeader === undefined ? {} : { leader: tLeader }) },
            ];
            assert.throws(() => queued(specs, "t"), UnclosedDepsError);
        });
    }

    it("GIVEN itself as the one ahead THEN it is refused", () => {
        assert.throws(() => queued([{ id: "a" }], "a", ["a"]), { message: "cannot queue a behind itself" });
    });

    it("GIVEN a target already behind it, through any status THEN it is refused with the path", () => {
        const specs = [{ id: "b" }, { id: "m", status: "open", behind: ["b"] }, { id: "c", behind: ["m"] }];
        assert.throws(() => queued(specs, "b", ["c"]), new QueueCycleError("b", ["c", "m", "b"]));
    });

    it("GIVEN the ticket directly behind it waits on a dep THEN the error does not advise queue, which would refuse", () => {
        const specs = [{ id: "b" }, { id: "c", status: "open", behind: ["b"], deps: ["y"] }, { id: "y", status: "open" }];
        assert.throws(() => queued(specs, "b", ["c"]), {
            message:
                "cannot queue b behind c: c is already behind it (c -> b). c waits on a dependency, so it cannot be " +
                "queued elsewhere: remove the queued_behind line from its file (ticket edit c)",
        });
    });

    it("GIVEN a cycle among OTHER tickets on disk THEN the check still ends", () => {
        const specs = [{ id: "a", behind: ["b"] }, { id: "b", behind: ["a"] }, { id: "c" }];
        assert.deepEqual(queued(specs, "c", ["a"])?.queuedBehind, ["a"]);
    });
});

describe("QueueUpdate.dependencyAdded", () => {
    // GIVEN the chain a <- b <- c, all queued, and an open y that b now depends on
    const tickets = ticketsOf([{ id: "a" }, { id: "b", behind: ["a"] }, { id: "c", behind: ["b"] }, { id: "y", status: "open" }]);
    const withDep = find(tickets, "b").withArrayField("deps", ["y"]);
    const addition = QueueUpdate.dependencyAdded(withDep, tickets, NOW, DONE);
    const storeAfter = tickets.map((ticket) => (ticket.id === "b" ? addition.ticket : ticket));

    it("THEN the ticket is open and keeps queued_behind", () => {
        assert.deepEqual([addition.ticket.status, addition.ticket.queuedBehind], ["open", ["a"]]);
    });

    it("THEN the deps that did it are named", () => {
        assert.deepEqual(addition.leftQueueForDepIds, ["y"]);
    });

    it("THEN the ticket behind it is held by the one ahead of it", () => {
        const entry = TicketQueue.build(storeAfter, DONE).entries.find(({ ticket }) => ticket.id === "c");
        assert.deepEqual(entry?.queuedAheadIds, ["a"]);
    });

    it("WHEN y closes and b is queued again THEN it holds c again and only a may start with it", () => {
        const closed = storeAfter.map((ticket) => (ticket.id === "y" ? ticket.withField("status", "closed") : ticket));
        const back = QueueUpdate.queued(find(closed, "b"), closed, [], NOW, DONE) as Ticket;
        const queue = TicketQueue.build(closed.map((ticket) => (ticket.id === "b" ? back : ticket)), DONE);
        const c = queue.entries.find(({ ticket }) => ticket.id === "c");
        assert.deepEqual([idsOf(queue.startable()), c?.queuedAheadIds], [["a", "b"], ["b"]]);
    });

    it("GIVEN a closed dep THEN the ticket stays queued", () => {
        const store = ticketsOf([{ id: "a", deps: ["y"] }, { id: "y", status: "closed" }]);
        assert.equal(QueueUpdate.dependencyAdded(find(store, "a"), store, NOW, DONE).ticket.status, "queued");
    });

    it("GIVEN a ticket that is not queued THEN its status does not change", () => {
        const store = ticketsOf([{ id: "a", status: "in_progress", deps: ["y"] }]);
        assert.equal(QueueUpdate.dependencyAdded(find(store, "a"), store, NOW, DONE).ticket.status, "in_progress");
    });
});

describe("StatusUpdate and queued_behind", () => {
    const behindA = (): Ticket => ticketsOf([{ id: "b", behind: ["a"] }])[0] as Ticket;
    const after = (status: TicketStatus): readonly string[] =>
        StatusUpdate.applied(behindA(), status, NOW, DONE).queuedBehind;

    for (const status of ["in_progress", "closed", "queued", MERGED, MERGED_LEADER] as const) {
        it(`WHEN the status becomes ${status} THEN queued_behind is removed`, () => {
            assert.deepEqual(after(status), []);
        });
    }

    for (const status of ["open", "punted", CustomTicketStatusParser.of("p2")] as const) {
        it(`WHEN the status becomes ${status} THEN queued_behind is kept`, () => {
            assert.deepEqual(after(status), ["a"]);
        });
    }
});

/** Obsidian's Properties editor rewrites `[a]` as a block list; its items MUST go with the field. */
describe("GIVEN queued_behind as a YAML block list", () => {
    const blockListTicket = Ticket.parse(
        "/t/b.md",
        "---\nid: b\nstatus: queued\nqueued_behind:\n  - a\n  - c\npriority: 2\n---\n",
    );

    it("WHEN the ticket starts THEN no item is left behind", () => {
        const started = StatusUpdate.applied(blockListTicket, "in_progress", NOW, DoneStatuses.NONE);
        assert.equal(
            started.text(),
            `---\nstatus_updated_iso: ${NOW}\nid: b\nstatus: in_progress\npriority: 2\n---\n`,
        );
    });

    it("WHEN it moves behind another ticket THEN only the new id is left", () => {
        const moved = QueueUpdate.queued(blockListTicket, [blockListTicket, ...ticketsOf([{ id: "d" }])], ["d"], NOW, DoneStatuses.NONE);
        assert.equal(moved?.text(), "---\nqueued_behind: [d]\nid: b\nstatus: queued\npriority: 2\n---\n");
    });
});
