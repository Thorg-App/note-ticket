import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CustomTicketStatusParser } from "../src/core/custom-ticket-status.js";
import { DoneStatuses } from "../src/core/done-statuses.js";
import { type QueueEntry, TicketQueue } from "../src/core/ticket-queue.js";
import { idsOf, type QueueTicketSpec, ticketsOf } from "./queue-fixtures.js";

const MERGED_LEADER = CustomTicketStatusParser.of("closed__merged-leader-master");
const SAME_LEADER = new DoneStatuses([], [MERGED_LEADER]);

function queueOf(specs: readonly QueueTicketSpec[], doneStatuses: DoneStatuses = DoneStatuses.NONE): TicketQueue {
    return TicketQueue.build(ticketsOf(specs), doneStatuses);
}

function orderOf(queue: TicketQueue): readonly string[] {
    return idsOf(queue.entries.map((entry) => entry.ticket));
}

function nextOf(queue: TicketQueue): readonly string[] {
    return idsOf(queue.startable());
}

function entryOf(queue: TicketQueue, id: string): QueueEntry {
    const entry = queue.entries.find((candidate) => candidate.ticket.id === id);
    assert.ok(entry, `${id} is not in the queue`);
    return entry;
}

describe("GIVEN the sketch: two running, two chains and loose tickets", () => {
    const sketch = queueOf([
        { id: "1", status: "in_progress" },
        { id: "2", status: "in_progress" },
        { id: "3" },
        { id: "4", behind: ["3"] },
        { id: "5", status: "open", behind: ["3"], deps: ["4"] },
        { id: "6" },
        { id: "7" },
        { id: "8" },
    ]);

    it("THEN entries are in processing order", () => {
        assert.deepEqual(orderOf(sketch), ["1", "2", "3", "4", "5", "6", "7", "8"]);
    });

    it("THEN the head of the chain and the loose tickets may start", () => {
        assert.deepEqual(nextOf(sketch), ["3", "6", "7", "8"]);
    });

    it("THEN the open ticket waits on its dep, with the queued ticket ahead kept", () => {
        const { state, unclosedDepIds, queuedAheadIds } = entryOf(sketch, "5");
        assert.deepEqual({ state, unclosedDepIds, queuedAheadIds }, {
            state: "blocked",
            unclosedDepIds: ["4"],
            queuedAheadIds: ["3"],
        });
    });

    it("THEN a running ticket has state in_progress", () => {
        assert.equal(entryOf(sketch, "1").state, "in_progress");
    });
});

describe("GIVEN a common line without queued_behind", () => {
    it("THEN priority comes first, then the longest queued", () => {
        assert.deepEqual(nextOf(queueOf([{ id: "a" }, { id: "b" }, { id: "c", priority: 1 }])), ["c", "a", "b"]);
    });

    it("THEN equal stamps are ordered by id", () => {
        const stamp = "2026-01-01T00:00:00Z";
        assert.deepEqual(nextOf(queueOf([{ id: "b", stamp }, { id: "a", stamp }])), ["a", "b"]);
    });

    it("THEN a ticket without a stamp comes first", () => {
        assert.deepEqual(nextOf(queueOf([{ id: "a" }, { id: "b", stamp: null }])), ["b", "a"]);
    });
});

describe("GIVEN a ticket queued behind another", () => {
    it("WHEN the one ahead is queued THEN it holds", () => {
        assert.deepEqual(nextOf(queueOf([{ id: "a" }, { id: "b", behind: ["a"], priority: 0 }])), ["a"]);
    });

    it("WHEN the one ahead is running THEN it is released", () => {
        assert.deepEqual(nextOf(queueOf([{ id: "a", status: "in_progress" }, { id: "b", behind: ["a"] }])), ["b"]);
    });

    for (const status of ["open", "closed", "punted", "p2"]) {
        it(`WHEN the one ahead is ${status} THEN the walk goes on through what IT was behind`, () => {
            const queue = queueOf([{ id: "a" }, { id: "b", status, behind: ["a"] }, { id: "c", behind: ["b"] }]);
            assert.deepEqual(entryOf(queue, "c").queuedAheadIds, ["a"]);
        });
    }

    it("WHEN the one ahead waits on a reopened dep THEN it does not hold", () => {
        const queue = queueOf([{ id: "x", status: "open" }, { id: "a", deps: ["x"] }, { id: "b", behind: ["a"] }]);
        assert.deepEqual({ next: nextOf(queue), order: orderOf(queue) }, { next: ["b"], order: ["b", "a"] });
    });

    it("WHEN that dep closes again THEN it holds again", () => {
        const queue = queueOf([{ id: "x", status: "closed" }, { id: "a", deps: ["x"] }, { id: "b", behind: ["a"] }]);
        assert.deepEqual({ next: nextOf(queue), order: orderOf(queue) }, { next: ["a"], order: ["a", "b"] });
    });

    it("WHEN the id is unknown THEN it holds nothing", () => {
        assert.deepEqual(nextOf(queueOf([{ id: "c", behind: ["ghost"] }])), ["c"]);
    });

    it("WHEN it names itself THEN it holds nothing", () => {
        assert.deepEqual(nextOf(queueOf([{ id: "c", behind: ["c"] }])), ["c"]);
    });
});

describe("GIVEN a queued_behind cycle on disk", () => {
    const cycle = queueOf([
        { id: "a", behind: ["b"] },
        { id: "b", behind: ["a"] },
        { id: "c", behind: ["a"], priority: 0 },
        { id: "d" },
    ]);

    it("THEN it is broken at its first-ranked member", () => {
        assert.deepEqual(orderOf(cycle), ["d", "a", "c", "b"]);
    });

    it("THEN the released member may start", () => {
        assert.deepEqual(nextOf(cycle), ["d", "a"]);
    });
});

describe("GIVEN tickets that wait on deps", () => {
    it("WHEN a queued ticket has an unknown dep THEN it is last and never startable", () => {
        const queue = queueOf([{ id: "e", deps: ["ghost"], priority: 0 }, { id: "f" }]);
        assert.deepEqual({ next: nextOf(queue), order: orderOf(queue) }, { next: ["f"], order: ["f", "e"] });
    });

    it("WHEN a dep repeats in the file THEN it is named once", () => {
        assert.deepEqual(entryOf(queueOf([{ id: "e", deps: ["x", "x"] }]), "e").unclosedDepIds, ["x"]);
    });

    it("WHEN every unclosed dep is in the line THEN the ticket is too, transitively", () => {
        const queue = queueOf([{ id: "a" }, { id: "c", status: "open", deps: ["b"] }, { id: "b", status: "p2", deps: ["a"] }]);
        assert.deepEqual(orderOf(queue), ["a", "b", "c"]);
    });

    const LEFT_OUT: ReadonlyArray<readonly [string, QueueTicketSpec]> = [
        ["waits on nothing (backlog)", { id: "z", status: "open" }],
        ["also waits on a ticket outside the line", { id: "z", status: "open", deps: ["a", "backlog"] }],
        ["is an epic", { id: "z", status: "open", deps: ["a"], type: "epic" }],
        ["is punted", { id: "z", status: "punted", deps: ["a"] }],
        ["is in the legacy done status", { id: "z", status: "done", deps: ["a"] }],
        ["is closed", { id: "z", status: "closed", deps: ["a"] }],
        ["is in a same-leader done status", { id: "z", status: MERGED_LEADER, deps: ["a"] }],
    ];
    for (const [reason, spec] of LEFT_OUT) {
        it(`WHEN an unqueued ticket ${reason} THEN it is not in the line`, () => {
            assert.deepEqual(orderOf(queueOf([{ id: "a" }, { id: "backlog", status: "open" }, spec], SAME_LEADER)), ["a"]);
        });
    }

    it("WHEN the dep is done for the same leader THEN the ticket may start", () => {
        const queue = queueOf(
            [{ id: "d", status: MERGED_LEADER, leader: "L" }, { id: "t", deps: ["d"], leader: "L" }],
            SAME_LEADER,
        );
        assert.deepEqual(nextOf(queue), ["t"]);
    });
});

describe("GIVEN random stores", () => {
    const STORE_COUNT = 300;
    const TICKETS_PER_STORE = 12;
    const STATUSES = ["queued", "queued", "queued", "in_progress", "open", "closed", "punted"];

    /** Deterministic, so a failure repeats (mulberry32). */
    function randomOf(seed: number): (below: number) => number {
        let state = seed;
        return (below) => {
            state = (state + 0x6d2b79f5) | 0;
            let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
            mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
            return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
        };
    }

    const stores = Array.from({ length: STORE_COUNT }, (_, seed) => {
        const random = randomOf(seed);
        const someIds = (): string[] => Array.from({ length: random(3) }, () => `t${random(TICKETS_PER_STORE + 1)}`);
        return ticketsOf(
            Array.from({ length: TICKETS_PER_STORE }, (_unused, index) => ({
                id: `t${index}`,
                status: STATUSES[random(STATUSES.length)] as string,
                behind: someIds(),
                deps: random(3) === 0 ? someIds() : [],
                priority: random(3),
            })),
        );
    });

    it("THEN the order does not depend on the input order", () => {
        for (const store of stores) {
            assert.deepEqual(
                orderOf(TicketQueue.build([...store].reverse(), DoneStatuses.NONE)),
                orderOf(TicketQueue.build(store, DoneStatuses.NONE)),
            );
        }
    });

    it("THEN every queued ticket is listed exactly once", () => {
        for (const store of stores) {
            const listed = TicketQueue.build(store, DoneStatuses.NONE).entries.map((entry) => entry.ticket);
            assert.deepEqual(
                [...idsOf(listed.filter((ticket) => ticket.status === "queued"))].sort(),
                [...idsOf(store.filter((ticket) => ticket.status === "queued"))].sort(),
            );
        }
    });

    it("THEN something may start whenever a queued ticket has its deps closed", () => {
        for (const store of stores) {
            const queue = TicketQueue.build(store, DoneStatuses.NONE);
            assert.equal(queue.startable().length > 0, queue.entries.some((entry) => entry.state === "queued"));
        }
    });

    it("THEN queuedAheadIds only name earlier entries", () => {
        for (const store of stores) {
            const seen = new Set<string>();
            for (const entry of TicketQueue.build(store, DoneStatuses.NONE).entries) {
                assert.ok(entry.queuedAheadIds.every((id) => seen.has(id)));
                seen.add(entry.ticket.id);
            }
        }
    });
});

describe("GIVEN a queued ticket with a dep done for the leader L", () => {
    /** What may start; `leader` goes to the file as written, quotes included. */
    function nextWithLeaders(depLeader: string, leader: string | undefined): readonly string[] {
        const dependent: QueueTicketSpec = { id: "t", deps: ["d"], ...(leader === undefined ? {} : { leader }) };
        return nextOf(queueOf([{ id: "d", status: MERGED_LEADER, leader: depLeader }, dependent], SAME_LEADER));
    }

    for (const [name, depLeader] of [["the same leader", "L"], ["the same leader with other spaces around the name", '" L "']] as const) {
        it(`WHEN it has ${name} THEN it may start`, () => {
            assert.deepEqual(nextWithLeaders(depLeader, "L"), ["t"]);
        });
    }

    for (const [name, depLeader, leader] of [["another", "L", "M"], ["no", "L", undefined], ["an empty", "", ""], ["a blank", '" "', '" "']] as const) {
        it(`WHEN it has ${name} leader THEN it may not start`, () => {
            assert.deepEqual(nextWithLeaders(depLeader, leader), []);
        });
    }
});
