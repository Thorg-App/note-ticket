/**
 * The failure arms of `replaces`, `unreplaces` and `create --replaces` that need a save to fail at
 * an exact moment. The rest is covered end to end in features/ticket_replaces.feature.
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { FixedClock } from "../src/core/clock.js";
import type { Ticket } from "../src/core/ticket.js";
import { TicketChangedMeanwhileError, TicketStore } from "../src/core/ticket-store.js";
import { CommandEnvironment } from "../src/cli/command-environment.js";
import { CreateCommand } from "../src/cli/commands/create.js";
import { ReplacesCommand } from "../src/cli/commands/replaces.js";
import { UnreplacesCommand } from "../src/cli/commands/unreplaces.js";
import { ExitCode } from "../src/cli/exit-codes.js";

const NEW_ID = "fresh";

/** Refuses to save one ticket, as a store does when a sync changed that file meanwhile. */
class SaveFailsForStore extends TicketStore {
    constructor(
        dir: string,
        private readonly failingId: string,
    ) {
        super(dir);
    }

    override save(ticket: Ticket): void {
        if (ticket.id === this.failingId) {
            throw new TicketChangedMeanwhileError(ticket.id, ticket.path);
        }
        super.save(ticket);
    }
}

let dir: string;
let stderr: string;

function writeTicket(id: string, ...fields: readonly string[]): void {
    writeFileSync(join(dir, `${id}.md`), ["---", `id: ${id}`, "status: open", ...fields, "---", "", "Body.", ""].join("\n"));
}

function environment(newTicketId: () => string = () => NEW_ID): CommandEnvironment {
    return new CommandEnvironment("ticket", new FixedClock("2026-07-30T10:03:41Z"), newTicketId, () => "");
}

function sidesOf(id: string): readonly (readonly string[])[] {
    const ticket = new TicketStore(dir).load(join(dir, `${id}.md`));
    return [ticket.replaces, ticket.replacedBy];
}

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "replaces-test-"));
    stderr = "";
    mock.method(process.stdout, "write", () => true);
    mock.method(process.stderr, "write", (text: string) => {
        stderr += text;
        return true;
    });
});

afterEach(() => {
    mock.restoreAll();
    rmSync(dir, { recursive: true, force: true });
});

describe("GIVEN `replaces` whose save of the old side failed", () => {
    beforeEach(() => {
        writeTicket("new");
        writeTicket("old");
        assert.throws(() => ReplacesCommand.run(new SaveFailsForStore(dir, "old"), ["new", "old"], environment()), TicketChangedMeanwhileError);
    });

    it("THEN only the new side is on disk", () => {
        assert.deepEqual([sidesOf("new"), sidesOf("old")], [[["old"], []], [[], []]]);
    });

    it("WHEN it runs again THEN it completes the old side", () => {
        ReplacesCommand.run(new TicketStore(dir), ["new", "old"], environment());
        assert.deepEqual([sidesOf("new"), sidesOf("old")], [[["old"], []], [[], ["new"]]]);
    });
});

describe("GIVEN `unreplaces` whose save of the old side failed WHEN it runs again", () => {
    it("THEN it removes the old side", () => {
        writeTicket("new", "replaces: [old]");
        writeTicket("old", "replaced_by: [new]");
        assert.throws(() => UnreplacesCommand.run(new SaveFailsForStore(dir, "old"), ["new", "old"], environment()));
        const exitCode = UnreplacesCommand.run(new TicketStore(dir), ["new", "old"], environment());
        assert.deepEqual([exitCode, sidesOf("old")], [ExitCode.SUCCESS, [[], []]]);
    });
});

describe("GIVEN `create --replaces` WHEN the save of the first of two old tickets fails", () => {
    let exitCode: number;

    beforeEach(() => {
        writeTicket("old-a");
        writeTicket("old-b");
        exitCode = CreateCommand.run(new SaveFailsForStore(dir, "old-a"), ["Fresh", "--replaces", "old-a,old-b"], environment());
    });

    it("THEN the new ticket names both", () => {
        assert.deepEqual(sidesOf(NEW_ID), [["old-a", "old-b"], []]);
    });

    it("THEN the other old ticket is still written", () => {
        assert.deepEqual(sidesOf("old-b"), [[], [NEW_ID]]);
    });

    it("THEN it names the command that completes the pair", () => {
        assert.match(stderr, /^fresh is created; run: ticket replaces fresh old-a$/m);
    });

    it("THEN it does not tell to run the command again", () => {
        assert.doesNotMatch(stderr, /again/);
    });

    it("THEN the exit code says that the new ticket exists", () => {
        assert.equal(exitCode, ExitCode.REPLACED_TICKET_NOT_UPDATED);
    });
});

describe("GIVEN an old ticket that is edited while `create --replaces` claims the id", () => {
    it("THEN the edit is kept", () => {
        writeTicket("old");
        const claimSlowly = (): string => {
            appendFileSync(join(dir, "old.md"), "Edited meanwhile.\n");
            return NEW_ID;
        };
        CreateCommand.run(new TicketStore(dir), ["Fresh", "--replaces", "old"], environment(claimSlowly));
        const old = new TicketStore(dir).load(join(dir, "old.md"));
        assert.deepEqual([old.body.includes("Edited meanwhile."), old.replacedBy], [true, [NEW_ID]]);
    });
});

describe("GIVEN another ticket that takes the file name of the old one while `create --replaces` claims the id", () => {
    let exitCode: number;

    beforeEach(() => {
        writeTicket("old");
        const claimSlowly = (): string => {
            writeFileSync(join(dir, "old.md"), "---\nid: other\nstatus: open\n---\n");
            return NEW_ID;
        };
        exitCode = CreateCommand.run(new TicketStore(dir), ["Fresh", "--replaces", "old"], environment(claimSlowly));
    });

    it("THEN the other ticket is not marked as replaced", () => {
        assert.deepEqual(sidesOf("old"), [[], []]);
    });

    it("THEN the exit code says that the old ticket is not updated", () => {
        assert.equal(exitCode, ExitCode.REPLACED_TICKET_NOT_UPDATED);
    });
});
