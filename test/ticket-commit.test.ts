import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { FileTicketManager, type Ticket, TicketCommit, TicketStoreRules } from "../src/index.js";

describe("GIVEN a new ticket in a git repository", () => {
    let repoDir: string;
    let ticket: Ticket;
    const git = (...args: string[]): string => execFileSync("git", args, { cwd: repoDir, encoding: "utf8" }).trim();
    const rulesOf = (config: object): TicketStoreRules => {
        const configDir = path.join(repoDir, ".config", "ticket");
        fs.mkdirSync(configDir, { recursive: true });
        fs.writeFileSync(path.join(configDir, "ticket_config.json"), JSON.stringify(config));
        return TicketStoreRules.forStoreRoot(repoDir);
    };
    beforeEach(() => {
        repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "ticket-commit-"));
        fs.mkdirSync(path.join(repoDir, "_tickets"));
        git("init", "--quiet");
        git("config", "user.name", "Test");
        git("config", "user.email", "test@example.com");
        ticket = FileTicketManager.forDirectory(path.join(repoDir, "_tickets"), { newTicketId: () => "tid_7_e" }).create({
            title: "Fix it",
            assignee: "",
        });
    });
    afterEach(() => {
        fs.rmSync(repoDir, { recursive: true, force: true });
    });

    it("WHEN the store commits ticket changes THEN that file is committed, with the prefix and the action", () => {
        TicketCommit.after(rulesOf({ commit_ticket_changes: true }), ticket, "create", { messagePrefix: "[bob] " });
        assert.equal(
            git("show", "--name-only", "--format=%s", "HEAD"),
            '[bob] ticket: create tid_7_e "Fix it"\n\n_tickets/fix-it.md',
        );
    });

    it("WHEN the store does not commit ticket changes THEN nothing is tried", () => {
        assert.deepEqual(TicketCommit.after(rulesOf({}), ticket, "create"), { kind: "off" });
    });

    it("WHEN another git process keeps the lock longer than `lockRetryMs` THEN the commit fails", () => {
        const rules = rulesOf({ commit_ticket_changes: true });
        fs.writeFileSync(path.join(repoDir, ".git", "index.lock"), "");
        assert.equal(TicketCommit.after(rules, ticket, "create", { lockRetryMs: 1 }).kind, "failed");
    });
});
