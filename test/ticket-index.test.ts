import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { Git } from "../src/core/git.js";
import { IndexWriteLock } from "../src/core/index-write-lock.js";
import { TicketSync } from "../src/core/ticket-sync.js";

/** Few by default, to keep the suite fast: without the lock a stale entry mostly shows within 30. Set 200 to be sure. */
const ROUNDS = Number(process.env.TICKET_RACE_ROUNDS || 30);
const WRITERS = 8;
/** Untracked: each commit looks through them, which slows commits enough that two of them race. */
const FILLER_FILES = 20_000;
/** The launcher of this checkout: tests run at its root. */
const TICKET = path.join(process.cwd(), "ticket");

let root: string;
let repo: string;
const git = (...args: string[]): string => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
const file = (name: string): string => path.join(repo, "_tickets", name);
const write = (name: string, body: string): void => {
    fs.writeFileSync(file(name), `---\nid: tid_${name[0]}_e\ntitle: "${name}"\nstatus: open\npriority: 2\n---\n\n${body}\n`);
};
const commitAll = (message: string): void => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
};

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "ticket-index-"));
    repo = path.join(root, "repo");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", path.join(root, "remote.git")]);
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    git("remote", "add", "origin", path.join(root, "remote.git"));
    fs.mkdirSync(path.join(repo, "_tickets"));
    fs.mkdirSync(path.join(repo, ".config", "ticket"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".config", "ticket", "ticket_config.json"), '{"commit_ticket_changes": true}');
});
afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
});

describe("GIVEN several commands that change tickets at the same time", () => {
    it(`WHEN they do so ${ROUNDS} times THEN no index entry is left stale`, async () => {
        const ids = Array.from({ length: WRITERS }, (_, index) => `tid_${index}_e`);
        ids.forEach((_, index) => write(`${index}.md`, "Body"));
        git("add", "-A");
        git("commit", "-q", "-m", "start");
        fs.mkdirSync(path.join(repo, "filler"));
        for (let index = 0; index < FILLER_FILES; index += 1) {
            fs.writeFileSync(path.join(repo, "filler", String(index)), "x");
        }
        // One build before the writers: with a stale bundle each of them would build it at once.
        execFileSync(TICKET, ["help"], { cwd: repo, stdio: "ignore" });
        const change = (id: string, priority: number): Promise<number | null> =>
            new Promise((done) => {
                spawn(TICKET, ["set", id, "priority", String(priority)], { cwd: repo, stdio: "ignore" }).on("close", done);
            });
        for (let round = 0; round < ROUNDS; round += 1) {
            const codes = await Promise.all(ids.map((id) => change(id, round % 2 === 0 ? 1 : 3)));
            assert.deepEqual(codes, ids.map(() => 0), `round ${round}`);
            assert.equal(git("status", "--porcelain", "--", "_tickets"), "", `round ${round}`);
        }
    });
});

describe("GIVEN another command that holds the index lock", () => {
    beforeEach(() => {
        write("1.md", "one");
        commitAll("start");
        write("1.md", "newer");
        IndexWriteLock.of(path.join(repo, ".git")).tryLock();
    });

    it("WHEN committing a ticket THEN nothing is committed past the lock", () => {
        assert.equal(Git.commitOnlyFile(file("1.md"), "change", 200).kind, "failed");
    });
});

describe("GIVEN a git dir that refuses new files", () => {
    beforeEach(() => {
        write("1.md", "one");
        commitAll("start");
        write("1.md", "newer");
        fs.chmodSync(path.join(repo, ".git"), 0o555);
    });
    afterEach(() => fs.chmodSync(path.join(repo, ".git"), 0o755));

    it("WHEN committing a ticket THEN the commit is reported as failed, not thrown", () => {
        assert.equal(Git.commitOnlyFile(file("1.md"), "change").kind, "failed");
    });
});

describe("GIVEN an unpushed commit of a ticket whose index entry is stale", () => {
    const sync = () => new TicketSync(path.join(repo, "_tickets"), { interactive: false }).run();

    beforeEach(() => {
        write("1.md", "one");
        write("2.md", "two");
        fs.writeFileSync(path.join(repo, "notes.txt"), "notes");
        commitAll("start");
        git("push", "-q", "-u", "origin", "main");
        write("1.md", "newer");
        commitAll("newer");
        git("reset", "-q", "HEAD~1", "--", "_tickets/1.md");
    });

    it("WHEN syncing THEN the entry is set back and the commit goes out", () => {
        assert.equal(git("status", "--porcelain"), "MM _tickets/1.md");
        assert.deepEqual([sync().sent, git("status", "--porcelain")], [1, ""]);
    });

    it("WHEN a ticket is also missing from the index, as after another's create, THEN it is set back too", () => {
        git("rm", "-q", "--cached", "_tickets/2.md");
        sync();
        assert.equal(git("status", "--porcelain"), "");
    });

    it("WHEN a changed ticket is missing from the index THEN it counts as one file", () => {
        git("rm", "-q", "--cached", "_tickets/2.md");
        write("2.md", "edited");
        assert.equal(sync().committed, 1);
    });

    it("WHEN another ticket has an uncommitted change THEN that change is committed as it is on disk", () => {
        write("2.md", "edited");
        git("add", "_tickets/2.md");
        write("2.md", "edited again");
        sync();
        assert.match(git("show", "HEAD:_tickets/2.md"), /edited again/);
    });

    it("WHEN a file that is no ticket has a staged change THEN it stays staged", () => {
        fs.writeFileSync(path.join(repo, "notes.txt"), "staged");
        git("add", "notes.txt");
        fs.writeFileSync(path.join(repo, "notes.txt"), "notes");
        sync();
        assert.equal(git("status", "--porcelain"), "MM notes.txt");
    });
});
