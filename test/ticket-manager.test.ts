import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { FixedClock } from "../src/core/clock.js";
import { CustomTicketStatusParser } from "../src/core/custom-ticket-status.js";
import { DepGraph } from "../src/core/dep-graph.js";
import { DoneStatuses } from "../src/core/done-statuses.js";
import { TICKET_ID_COUNTER_URL_ENV } from "../src/core/ticket-id-counter.js";
import { FileTicketManager, TICKET_ID_COUNTER_WARNING_TYPE } from "../src/lib/file-ticket-manager.js";
import { TICKET_CONFIG_RELATIVE_PATH } from "../src/core/ticket-config.js";
import { AmbiguousTicketIdError, PlainCloseRefusedError, TicketNotFoundError } from "../src/lib/ticket-manager-error.js";

const NOW = "2026-08-02T12:00:00Z";
const ID_A = "nid_aaaaaaaaaaaaaaaaaaaaaaaaa_e";
const ID_B = "nid_bbbbbbbbbbbbbbbbbbbbbbbbb_e";

let root: string;

/** Port 1 refuses connections, so the counter claim fails at once without any network. */
const UNREACHABLE_COUNTER_URL = "http://127.0.0.1:1/";

/** A manager whose id source is the library DEFAULT (no `newTicketId` injected). */
function defaultIdManager(): FileTicketManager {
    return FileTicketManager.forDirectory(join(root, "_tickets"), { defaultAssignee: () => "" });
}

/** Runs `body` with `TICKET_ID_COUNTER_URL` set to `url`, restoring the previous value after. */
function withCounterUrl<T>(url: string, body: () => T): T {
    const previous = process.env[TICKET_ID_COUNTER_URL_ENV];
    process.env[TICKET_ID_COUNTER_URL_ENV] = url;
    try {
        return body();
    } finally {
        if (previous === undefined) {
            delete process.env[TICKET_ID_COUNTER_URL_ENV];
        } else {
            process.env[TICKET_ID_COUNTER_URL_ENV] = previous;
        }
    }
}

/** The counter-fallback warnings `body` emits; `process.emitWarning` delivers them on a later tick. */
async function counterWarningsDuring(body: () => void): Promise<string[]> {
    const warnings: string[] = [];
    const listener = (warning: Error): void => {
        if (warning.name === TICKET_ID_COUNTER_WARNING_TYPE) {
            warnings.push(warning.message);
        }
    };
    process.on("warning", listener);
    try {
        body();
        await new Promise((resolve) => setImmediate(resolve));
    } finally {
        process.off("warning", listener);
    }
    return warnings;
}

function managerOf(nextId: string = ID_A): FileTicketManager {
    return FileTicketManager.forDirectory(join(root, "_tickets"), {
        clock: new FixedClock(NOW),
        newTicketId: () => nextId,
        defaultAssignee: () => "",
    });
}

interface TicketFileFields {
    readonly status?: string;
    readonly type?: string;
    readonly deps?: readonly string[];
    readonly statusUpdatedIso?: string;
}

/** A stamp long before `NOW`, so a test can tell a rewritten `status_updated_iso` from a kept one. */
const EARLIER = "2024-01-01T00:00:00Z";

function ticketFileOf(id: string, title: string, fields: TicketFileFields = {}): string {
    const lines = ["---", `id: ${id}`, `title: "${title}"`, `status: ${fields.status ?? "open"}`];
    if (fields.deps !== undefined) {
        lines.push(`deps: [${fields.deps.join(", ")}]`);
    }
    if (fields.type !== undefined) {
        lines.push(`type: ${fields.type}`);
    }
    if (fields.statusUpdatedIso !== undefined) {
        lines.push(`status_updated_iso: ${fields.statusUpdatedIso}`);
    }
    lines.push("---", "");
    return lines.join("\n");
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ticket-manager-test-"));
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

describe("FileTicketManager.get with a digit-only id", () => {
    function writeTicketFile(filename: string, text: string): void {
        const ticketsDir = managerOf().ticketsDir;
        mkdirSync(ticketsDir, { recursive: true });
        writeFileSync(join(ticketsDir, filename), text);
    }

    it("resolves the digits to tid_<digits>_e", () => {
        writeTicketFile("seven.md", ticketFileOf("tid_7_e", "Seven"));
        assert.equal(managerOf().get("7").id, "tid_7_e");
    });

    it("throws TicketNotFoundError rather than matching a substring", () => {
        writeTicketFile("one-two-three.md", ticketFileOf("tid_123_e", "One two three"));
        assert.throws(() => managerOf().get("12"), TicketNotFoundError);
    });
});

describe("FileTicketManager with a YAML block list", () => {
    it("GIVEN block-form deps WHEN it is queued THEN the unclosed one still blocks it", () => {
        const manager = managerOf();
        mkdirSync(manager.ticketsDir, { recursive: true });
        const blockDeps = ticketFileOf(ID_A, "Work").replace("status: open", `status: open\ndeps:\n  - ${ID_B}`);
        writeFileSync(join(manager.ticketsDir, "work.md"), blockDeps);
        writeFileSync(join(manager.ticketsDir, "other.md"), ticketFileOf(ID_B, "Other"));
        manager.setStatus(ID_A, "queued");
        assert.deepEqual(DepGraph.build(manager.list(), DoneStatuses.NONE).blockerIdsOf(ID_A), [ID_B]);
    });
});

describe("FileTicketManager.create", () => {
    it("writes the leader of the input", () => {
        assert.equal(managerOf().create({ title: "Led", leader: "ann" }).leader, "ann");
    });

    it("makes a random tid_ id, without a warning, when TICKET_ID_COUNTER_URL is empty", async () => {
        const warnings = await counterWarningsDuring(() => {
            withCounterUrl("", () => {
                assert.match(defaultIdManager().create({ title: "Default id" }).id, /^tid_[a-z0-9]{14}_e$/);
            });
        });
        assert.deepEqual(warnings, []);
    });

    // WHY an unreachable LOCAL url: it proves the default asks the counter without reaching
    // the network (port 1 refuses the connection at once).
    it("asks the counter at TICKET_ID_COUNTER_URL by default, warning when it is unavailable", async () => {
        const warnings = await counterWarningsDuring(() => {
            withCounterUrl(UNREACHABLE_COUNTER_URL, () => defaultIdManager().create({ title: "Counter id" }));
        });
        assert.match(warnings.join(""), /ticket id counter unavailable/);
    });

    it("writes the same bytes tk create writes, creating the directory", () => {
        const ticket = managerOf().create({ title: "My ticket", description: "Body text" });
        assert.equal(
            readFileSync(ticket.path, "utf8"),
            [
                "---",
                `id: ${ID_A}`,
                'title: "My ticket"',
                "status: open",
                "deps: []",
                "links: []",
                `created_iso: ${NOW}`,
                `status_updated_iso: ${NOW}`,
                "type: task",
                "priority: 2",
                "tags: []",
                "---",
                "",
                "Body text",
                "",
                "",
            ].join("\n"),
        );
    });

    it("stores a partial parent id as the full one", () => {
        const manager = managerOf(ID_B);
        mkdirSync(manager.ticketsDir, { recursive: true });
        writeFileSync(join(manager.ticketsDir, "existing.md"), ticketFileOf(ID_A, "Existing"));
        const child = manager.create({ title: "Child", parent: "aaa" });
        assert.equal(child.parent, ID_A);
    });

    it("creates no file when the parent does not resolve", () => {
        const manager = managerOf();
        assert.throws(() => manager.create({ title: "Child", parent: "nosuch" }), TicketNotFoundError);
        assert.deepEqual(manager.list(), []);
    });
});

describe("FileTicketManager.forRepository with a shared-store config", () => {
    let workDir: string;

    beforeEach(() => {
        const configDir = join(root, ".config", "ticket");
        mkdirSync(configDir, { recursive: true });
        writeFileSync(join(configDir, "ticket_config.json"), '{"use_this_repo_tickets_for_all_subdirectories": true}');
        workDir = join(root, "sub", "src");
        mkdirSync(workDir, { recursive: true });
    });

    function managerFromWorkDir(): FileTicketManager {
        return FileTicketManager.forRepository(workDir, {
            clock: new FixedClock(NOW),
            newTicketId: () => ID_A,
            defaultAssignee: () => "",
        });
    }

    it("uses the config directory's _tickets", () => {
        assert.equal(managerFromWorkDir().ticketsDir, join(realpathSync(root), "_tickets"));
    });

    it("records cwd relative to the config directory as created_from_dir", () => {
        const ticket = managerFromWorkDir().create({ title: "From sub" });
        assert.equal(ticket.frontmatter.getString("created_from_dir"), "sub/src");
    });
});

describe("FileTicketManager.get", () => {
    beforeEach(() => {
        const manager = managerOf();
        manager.create({ title: "Aaa" });
        writeFileSync(join(manager.ticketsDir, "bbb.md"), ticketFileOf(ID_B, "Bbb"));
    });

    it("resolves a partial id", () => {
        assert.equal(managerOf().get("bbb").id, ID_B);
    });

    it("throws TicketNotFoundError for an unknown id", () => {
        assert.throws(() => managerOf().get("zzz"), TicketNotFoundError);
    });

    it("throws AmbiguousTicketIdError naming every match", () => {
        assert.throws(
            () => managerOf().get("nid_"),
            (error: unknown) =>
                error instanceof AmbiguousTicketIdError &&
                error.matchingIds.length === 2 &&
                error.matchingIds.includes(ID_A) &&
                error.matchingIds.includes(ID_B),
        );
    });
});

describe("FileTicketManager.setStatus", () => {
    it("persists the closed status with closed_iso", () => {
        const manager = managerOf();
        manager.create({ title: "Work" });
        manager.setStatus(ID_A, "closed");
        const reloaded = manager.get(ID_A);
        assert.equal(reloaded.frontmatter.getString("closed_iso"), NOW);
    });

    describe("GIVEN a ticket whose status_updated_iso predates the clock", () => {
        function managerWithStampedTicket(status: string): FileTicketManager {
            const manager = managerOf();
            mkdirSync(manager.ticketsDir, { recursive: true });
            writeFileSync(
                join(manager.ticketsDir, "work.md"),
                ticketFileOf(ID_A, "Work", { status, statusUpdatedIso: EARLIER }),
            );
            return manager;
        }

        it("WHEN its status changes THEN status_updated_iso is restamped from the clock", () => {
            const manager = managerWithStampedTicket("open");
            manager.setStatus(ID_A, "in_progress");
            assert.equal(manager.get(ID_A).frontmatter.getString("status_updated_iso"), NOW);
        });

        it("WHEN it is set to the status it already has THEN status_updated_iso is still restamped", () => {
            const manager = managerWithStampedTicket("in_progress");
            manager.setStatus(ID_A, "in_progress");
            assert.equal(manager.get(ID_A).frontmatter.getString("status_updated_iso"), NOW);
        });
    });
});

describe("FileTicketManager.setStatus queued", () => {
    function managerWith(fields: TicketFileFields): FileTicketManager {
        const manager = managerOf();
        mkdirSync(manager.ticketsDir, { recursive: true });
        writeFileSync(join(manager.ticketsDir, "work.md"), ticketFileOf(ID_A, "Work", { ...fields, statusUpdatedIso: EARLIER }));
        writeFileSync(join(manager.ticketsDir, "other.md"), ticketFileOf(ID_B, "Other"));
        return manager;
    }

    it("GIVEN no unclosed dep THEN it is queued and stamped", () => {
        const manager = managerWith({});
        manager.setStatus(ID_A, "queued");
        assert.deepEqual([manager.get(ID_A).status, manager.get(ID_A).statusUpdatedIso], ["queued", NOW]);
    });

    it("GIVEN an unclosed dep THEN it is queued and keeps the dep", () => {
        const manager = managerWith({ deps: [ID_B] });
        manager.setStatus(ID_A, "queued");
        assert.deepEqual([manager.get(ID_A).status, manager.get(ID_A).deps], ["queued", [ID_B]]);
    });

    it("GIVEN a ticket that is already queued THEN it keeps its stamp", () => {
        const manager = managerWith({ status: "queued" });
        manager.setStatus(ID_A, "queued");
        assert.equal(manager.get(ID_A).statusUpdatedIso, EARLIER);
    });
});

describe("FileTicketManager.setStatus with a custom status", () => {
    it("persists the custom status", () => {
        const manager = managerOf();
        manager.create({ title: "Work" });
        manager.setStatus(ID_A, CustomTicketStatusParser.of("p2"));
        assert.equal(manager.get(ID_A).status, "p2");
    });
});

describe("FileTicketManager.autoCloseEpics", () => {
    /** An epic over one task, with the task's status as given. */
    function epicOverTask(taskStatus: string): FileTicketManager {
        const manager = managerOf();
        mkdirSync(manager.ticketsDir, { recursive: true });
        writeFileSync(join(manager.ticketsDir, "task.md"), ticketFileOf(ID_A, "Task", { status: taskStatus }));
        writeFileSync(
            join(manager.ticketsDir, "epic.md"),
            ticketFileOf(ID_B, "Epic", { type: "epic", deps: [ID_A], statusUpdatedIso: EARLIER }),
        );
        return manager;
    }

    it("returns the epic it closed", () => {
        assert.deepEqual(
            epicOverTask("closed").autoCloseEpics().map((epic) => epic.id),
            [ID_B],
        );
    });

    it("persists the closed status to disk", () => {
        const manager = epicOverTask("closed");
        manager.autoCloseEpics();
        assert.equal(manager.get(ID_B).status, "closed");
    });

    it("stamps closed_iso from the clock", () => {
        const manager = epicOverTask("closed");
        manager.autoCloseEpics();
        assert.equal(manager.get(ID_B).frontmatter.getString("closed_iso"), NOW);
    });

    it("restamps status_updated_iso from the clock", () => {
        const manager = epicOverTask("closed");
        manager.autoCloseEpics();
        assert.equal(manager.get(ID_B).frontmatter.getString("status_updated_iso"), NOW);
    });

    it("leaves an epic with an open dependency alone", () => {
        const manager = epicOverTask("open");
        manager.autoCloseEpics();
        assert.equal(manager.get(ID_B).status, "open");
    });

    it("is idempotent: a second run closes nothing", () => {
        const manager = epicOverTask("closed");
        manager.autoCloseEpics();
        assert.deepEqual(manager.autoCloseEpics(), []);
    });
});

/** Writes the store root's `ticket_config.json` (the root holds `_tickets`). */
function writeStoreConfig(config: Record<string, unknown>): void {
    const path = join(root, TICKET_CONFIG_RELATIVE_PATH);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, JSON.stringify(config));
}

describe("FileTicketManager with done_statuses in the store config", () => {
    // GIVEN a store whose config lists `closed__merged` and an epic over a task in that status
    function epicOverMergedTask(): FileTicketManager {
        writeStoreConfig({ done_statuses: ["closed__merged"] });
        const manager = managerOf();
        mkdirSync(manager.ticketsDir, { recursive: true });
        writeFileSync(join(manager.ticketsDir, "task.md"), ticketFileOf(ID_A, "Task", { status: "closed__merged" }));
        writeFileSync(join(manager.ticketsDir, "epic.md"), ticketFileOf(ID_B, "Epic", { type: "epic", deps: [ID_A] }));
        return manager;
    }

    it("autoCloseEpics closes an epic whose deps are in a done status", () => {
        assert.deepEqual(
            epicOverMergedTask().autoCloseEpics().map((epic) => epic.id),
            [ID_B],
        );
    });

    it("setStatus to a done status stamps closed_iso", () => {
        writeStoreConfig({ done_statuses: ["closed__merged"] });
        const manager = managerOf();
        manager.create({ title: "Work" });
        manager.setStatus(ID_A, CustomTicketStatusParser.of("closed__merged"));
        assert.equal(manager.get(ID_A).frontmatter.getString("closed_iso"), NOW);
    });
});

describe("FileTicketManager with plain_close_refused_for_tags in the store config", () => {
    // GIVEN a store that refuses plain `closed` for `agent-task` tickets, and one such ticket
    function managerWithAgentTask(): FileTicketManager {
        writeStoreConfig({ done_statuses: ["closed__merged"], plain_close_refused_for_tags: ["agent-task"] });
        const manager = managerOf();
        manager.create({ title: "Work", tags: "agent-task" });
        return manager;
    }

    it("setStatus closed throws PlainCloseRefusedError", () => {
        const manager = managerWithAgentTask();
        assert.throws(() => manager.setStatus(ID_A, "closed"), PlainCloseRefusedError);
    });

    it("setStatus closed leaves the ticket as it was", () => {
        const manager = managerWithAgentTask();
        assert.throws(() => manager.setStatus(ID_A, "closed"));
        assert.equal(manager.get(ID_A).status, "open");
    });

    it("setStatus to a done status is allowed", () => {
        const manager = managerWithAgentTask();
        manager.setStatus(ID_A, CustomTicketStatusParser.of("closed__merged"));
        assert.equal(manager.get(ID_A).status, "closed__merged");
    });
});

describe("FileTicketManager.addNote", () => {
    it("appends a timestamped note under a new Notes heading", () => {
        const manager = managerOf();
        const ticket = manager.create({ title: "Work" });
        manager.addNote(ID_A, "a note");
        assert.equal(
            readFileSync(ticket.path, "utf8").endsWith(`\n## Notes\n\n**${NOW}**\n\na note\n`),
            true,
        );
    });
});

describe("FileTicketManager.save", () => {
    it("persists a field edit made through Ticket.withField", () => {
        const manager = managerOf();
        const ticket = manager.create({ title: "Work" });
        manager.save(ticket.withField("assignee", "somebody"));
        assert.equal(manager.get(ID_A).assignee, "somebody");
    });
});

describe("FileTicketManager.list", () => {
    it("lists tickets in byte-wise path order", () => {
        const manager = managerOf();
        mkdirSync(manager.ticketsDir, { recursive: true });
        writeFileSync(join(manager.ticketsDir, "zz.md"), ticketFileOf(ID_A, "Zz"));
        writeFileSync(join(manager.ticketsDir, "aa.md"), ticketFileOf(ID_B, "Aa"));
        assert.deepEqual(
            manager.list().map((ticket) => ticket.id),
            [ID_B, ID_A],
        );
    });
});
