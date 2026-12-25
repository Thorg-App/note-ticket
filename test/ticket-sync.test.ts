import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { FileSystemError } from "../src/core/file-system-error.js";
import { SyncSession } from "../src/core/sync-session.js";
import { SYNC_INTERVAL_MS, SyncWorkspace } from "../src/core/sync-workspace.js";
import { TicketField } from "../src/core/ticket.js";
import { TicketChangedMeanwhileError, TicketStore } from "../src/core/ticket-store.js";
import { SyncFailure, type SyncReport, TicketSync } from "../src/core/ticket-sync.js";

const BRANCH = "main";
const CONFLICTED_BODY = "<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> origin/main\n";

function ticketText(id: string, body = "Body\n"): string {
    return `---\nid: ${id}\ntitle: "${id}"\nstatus: open\n---\n\n${body}`;
}

function git(cwd: string, ...args: string[]): string {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** One person's clone of the shared tickets repo. */
class Clone {
    constructor(readonly root: string) {}

    get ticketsDir(): string {
        return join(this.root, "_tickets");
    }

    path(name: string): string {
        return join(this.ticketsDir, name);
    }

    write(name: string, text: string): void {
        mkdirSync(join(this.path(name), ".."), { recursive: true });
        writeFileSync(this.path(name), text);
    }

    read(name: string): string {
        return readFileSync(this.path(name), "utf8");
    }

    commitAll(message = "by hand"): void {
        git(this.root, "add", "-A");
        git(this.root, "commit", "-q", "-m", message);
    }

    sync(): SyncReport {
        return new TicketSync(this.ticketsDir, { interactive: false }).run();
    }

    syncFailure(): SyncFailure {
        try {
            this.sync();
        } catch (error) {
            assert.ok(error instanceof SyncFailure, String((error as Error).stack));
            return error;
        }
        return assert.fail("expected a SyncFailure");
    }

    status(): string {
        return git(this.root, "status", "--porcelain");
    }
}

/** A bare remote with one ticket, and two clones of it. */
class Team {
    readonly root = realpathSync(mkdtempSync(join(tmpdir(), "ticket-sync-test-")));
    readonly remote = join(this.root, "remote.git");
    readonly ann: Clone;
    readonly bob: Clone;

    constructor() {
        git(this.root, "init", "-q", "--bare", "-b", BRANCH, this.remote);
        this.ann = this.clone("ann");
        this.ann.write("shared.md", ticketText("tid_1_e", "one\ntwo\nthree\nfour\nfive\nsix\nseven\n"));
        this.ann.commitAll();
        git(this.ann.root, "push", "-q", "-u", "origin", BRANCH);
        this.bob = this.clone("bob");
    }

    private clone(name: string): Clone {
        const root = join(this.root, name);
        execFileSync("git", ["clone", "-q", this.remote, root], { stdio: "ignore" });
        git(root, "checkout", "-q", "-B", BRANCH);
        git(root, "config", "user.name", name);
        git(root, "config", "user.email", `${name}@example.com`);
        return new Clone(root);
    }

    remoteFile(name: string): string {
        return git(this.remote, "show", `${BRANCH}:_tickets/${name}`);
    }

    remoteHead(): string {
        return git(this.remote, "rev-parse", BRANCH);
    }

    remove(): void {
        rmSync(this.root, { recursive: true, force: true });
    }
}

describe("TicketSync", () => {
    let team: Team;

    beforeEach(() => {
        team = new Team();
    });

    afterEach(() => {
        team.remove();
    });

    it("GIVEN nothing changed THEN reports nothing done", () => {
        assert.deepEqual(team.ann.sync(), { committed: 0, received: 0, sent: 0, heldBack: [] });
    });

    it("GIVEN a new, an edited, a moved and a deleted ticket THEN the other clone receives all of it", () => {
        team.ann.write("gone.md", ticketText("tid_2_e"));
        team.ann.write("moved.md", ticketText("tid_3_e"));
        team.ann.sync();
        rmSync(team.ann.path("gone.md"));
        rmSync(team.ann.path("moved.md"));
        team.ann.write("sub/moved.md", ticketText("tid_3_e"));
        team.ann.write("new.md", ticketText("tid_4_e"));
        team.ann.write("shared.md", ticketText("tid_1_e", "edited\n"));
        team.ann.sync();
        team.bob.sync();
        assert.deepEqual(
            ["gone.md", "moved.md", "sub/moved.md", "new.md"].map((name) => existsSync(team.bob.path(name))),
            [false, false, true, true],
        );
        assert.match(team.bob.read("shared.md"), /edited/);
    });

    it("GIVEN a ticket deleted or moved with git rm THEN it syncs too", () => {
        git(team.ann.root, "mv", "_tickets/shared.md", "_tickets/renamed.md");
        team.ann.sync();
        assert.equal(git(team.remote, "ls-tree", "--name-only", BRANCH, "_tickets/"), "_tickets/renamed.md");
    });

    it("GIVEN both sides changed different tickets THEN merges, without a rebase", () => {
        team.bob.write("bob.md", ticketText("tid_5_e"));
        team.bob.sync();
        team.ann.write("ann.md", ticketText("tid_6_e"));
        const report = team.ann.sync();
        assert.deepEqual([report.committed, report.received, report.sent], [1, 1, 2]);
        assert.equal(git(team.ann.root, "rev-list", "--merges", "--count", "HEAD"), "1");
        assert.equal(existsSync(team.ann.path("bob.md")), true);
        assert.equal(team.remoteHead(), git(team.ann.root, "rev-parse", "HEAD"));
    });

    it("GIVEN staged and edited files that are not tickets THEN leaves them as they are", () => {
        writeFileSync(join(team.ann.root, "staged.txt"), "x");
        git(team.ann.root, "add", "staged.txt");
        writeFileSync(join(team.ann.root, "loose.txt"), "x");
        team.ann.write("new.md", ticketText("tid_4_e"));
        team.ann.write("new.md.tmp.123", "scratch of a running save");
        team.ann.write(".trash/old.md", "not a ticket");
        team.ann.sync();
        assert.deepEqual(team.ann.status().split("\n").sort(), [
            "?? _tickets/.trash/",
            "?? _tickets/new.md.tmp.123",
            "?? loose.txt",
            "A  staged.txt",
        ]);
    });

    describe("GIVEN both sides changed the same lines", () => {
        beforeEach(() => {
            team.bob.write("shared.md", ticketText("tid_1_e", "bob\n"));
            team.bob.sync();
            team.ann.write("shared.md", ticketText("tid_1_e", "ann\n"));
        });

        it("THEN fails and names the ticket and the fix", () => {
            const failure = team.ann.syncFailure();
            assert.match(failure.message, /_tickets\/shared\.md.*git -C .* pull --no-rebase/s);
        });

        it("WHEN the branch has no upstream THEN the command of the fix still merges", () => {
            git(team.ann.root, "branch", "--unset-upstream");
            const command = /git -C .*? pull [^,]*/.exec(team.ann.syncFailure().fix)?.[0] ?? "";
            spawnSync("sh", ["-c", command], { stdio: "ignore" });
            assert.match(team.ann.status(), /^UU _tickets\/shared\.md$/);
        });

        it("THEN the local edit is committed, unmarked, and no merge is left open", () => {
            team.ann.syncFailure();
            assert.equal(team.ann.read("shared.md"), ticketText("tid_1_e", "ann\n"));
            assert.equal(existsSync(join(team.ann.root, ".git", "MERGE_HEAD")), false);
            assert.equal(team.ann.status(), "");
        });

        it("WHEN the user merges by hand THEN the next sync shares it", () => {
            team.ann.syncFailure();
            spawnSync("git", ["pull", "-q", "--no-rebase"], { cwd: team.ann.root, stdio: "ignore" });
            assert.match(team.ann.syncFailure().message, /merge/);
            team.ann.write("shared.md", ticketText("tid_1_e", "both\n"));
            team.ann.commitAll();
            team.ann.sync();
            assert.match(team.remoteFile("shared.md"), /both/);
        });
    });

    describe("GIVEN a broken ticket file", () => {
        it("WHEN it is not committed THEN it is held back, named, and the others sync", () => {
            team.ann.write("shared.md", ticketText("tid_1_e", CONFLICTED_BODY));
            team.ann.write("no-id.md", "just text\n");
            team.ann.write("good.md", ticketText("tid_4_e"));
            const report = team.ann.sync();
            assert.equal(report.heldBack.length, 2);
            assert.match([...report.heldBack].sort().join("\n"), /no-id\.md has no YAML.*\n.*shared\.md has git conflict markers/);
            assert.equal(git(team.remote, "ls-tree", "--name-only", BRANCH, "_tickets/"), "_tickets/good.md\n_tickets/shared.md");
            assert.doesNotMatch(team.remoteFile("shared.md"), /<<<<<<</);
        });

        it("WHEN it is already committed THEN nothing is pushed and the file is named", () => {
            const before = team.remoteHead();
            team.ann.write("shared.md", ticketText("tid_1_e", CONFLICTED_BODY));
            team.ann.commitAll();
            assert.match(team.ann.syncFailure().message, /shared\.md has git conflict markers/);
            assert.equal(team.remoteHead(), before);
        });

        it("WHEN the commit with it is followed by a fix THEN it syncs", () => {
            team.ann.write("shared.md", ticketText("tid_1_e", CONFLICTED_BODY));
            team.ann.commitAll();
            team.ann.write("shared.md", ticketText("tid_1_e", "fixed\n"));
            assert.equal(team.ann.sync().committed, 1);
        });
    });

    it("GIVEN a held back file that the remote changed too THEN the file is not overwritten", () => {
        team.bob.write("shared.md", ticketText("tid_1_e", "bob\n"));
        team.bob.sync();
        const broken = ticketText("tid_1_e", CONFLICTED_BODY);
        team.ann.write("shared.md", broken);
        assert.match(team.ann.syncFailure().message, /shared\.md/);
        assert.equal(team.ann.read("shared.md"), broken);
    });

    it("GIVEN merge.autoStash is configured THEN an edit that is not a ticket is never stashed", () => {
        git(team.ann.root, "config", "merge.autoStash", "true");
        writeFileSync(join(team.bob.root, "README"), "bob");
        team.bob.commitAll();
        git(team.bob.root, "push", "-q", "origin", BRANCH);
        writeFileSync(join(team.ann.root, "README"), "ann");
        assert.match(team.ann.syncFailure().message, /README/);
        assert.equal(git(team.ann.root, "stash", "list"), "");
        assert.equal(readFileSync(join(team.ann.root, "README"), "utf8"), "ann");
    });

    it("GIVEN an own commit with a file that is not a ticket THEN pushes nothing and names it", () => {
        const before = team.remoteHead();
        writeFileSync(join(team.ann.root, "app.ts"), "code");
        team.ann.commitAll();
        assert.match(team.ann.syncFailure().message, /app\.ts/);
        assert.equal(team.remoteHead(), before);
    });

    it("GIVEN own commits that add and remove a file that is not a ticket THEN pushes nothing and names it", () => {
        const before = team.remoteHead();
        writeFileSync(join(team.ann.root, "secret.txt"), "secret");
        team.ann.commitAll();
        rmSync(join(team.ann.root, "secret.txt"));
        team.ann.commitAll();
        assert.match(team.ann.syncFailure().message, /secret\.txt/);
        assert.equal(team.remoteHead(), before);
    });

    for (const addOption of ["--force", "--intent-to-add"]) {
        it(`GIVEN a new ticket marked with git add ${addOption} and then deleted THEN the others sync`, () => {
            team.ann.write("gone.md", ticketText("tid_2_e"));
            git(team.ann.root, "add", addOption, "_tickets/gone.md");
            rmSync(team.ann.path("gone.md"));
            assert.equal(team.ann.sync().committed, 0);
            team.ann.write("new.md", ticketText("tid_4_e"));
            assert.equal(team.ann.sync().sent, 1);
        });
    }

    it("GIVEN push.followTags is configured THEN no tag is pushed", () => {
        git(team.ann.root, "config", "push.followTags", "true");
        git(team.ann.root, "tag", "-a", "-m", "mine", "private");
        team.ann.write("new.md", ticketText("tid_4_e"));
        team.ann.sync();
        assert.equal(git(team.remote, "tag"), "");
    });

    it("GIVEN a ticket replaced by a similar new one THEN an edit of the old one never lands in the new one", () => {
        team.bob.write("shared.md", `${team.bob.read("shared.md")}note by Bob\n`);
        team.bob.sync();
        const similar = team.ann.read("shared.md").replaceAll("tid_1_e", "tid_4_e");
        rmSync(team.ann.path("shared.md"));
        team.ann.write("other.md", similar);
        assert.match(team.ann.syncFailure().message, /_tickets\/other\.md.*pull --no-rebase -X find-renames=100%/s);
        assert.equal(team.ann.read("other.md"), similar);
        // The advice: git then names the ticket that one deleted and the other edited.
        spawnSync("git", ["pull", "-q", "--no-rebase", "-X", "find-renames=100%"], { cwd: team.ann.root, stdio: "ignore" });
        assert.equal(team.ann.status(), "DU _tickets/shared.md");
    });

    it("GIVEN two new tickets with the same file name THEN says so, and a rename is enough to share both", () => {
        team.bob.write("fix.md", ticketText("tid_5_e"));
        team.bob.sync();
        team.ann.write("fix.md", ticketText("tid_6_e"));
        assert.match(team.ann.syncFailure().message, /each created a ticket with the file name _tickets\/fix\.md.*Rename yours/s);
        git(team.ann.root, "mv", "_tickets/fix.md", "_tickets/fix-2.md");
        team.ann.sync();
        assert.match(team.remoteFile("fix.md") + team.remoteFile("fix-2.md"), /tid_5_e.*tid_6_e/s);
    });

    it("GIVEN a ticket that is a symlink THEN it syncs as one", () => {
        const outside = join(team.root, "outside.md");
        writeFileSync(outside, ticketText("tid_4_e"));
        symlinkSync(outside, team.ann.path("link.md"));
        assert.equal(team.ann.sync().sent, 1);
        assert.equal(team.remoteFile("link.md"), outside);
    });

    it("GIVEN a conflict in a file with a name that git quotes THEN the message shows the name as it is", () => {
        team.ann.write("é.md", ticketText("tid_4_e", "base\n"));
        team.ann.sync();
        team.bob.sync();
        team.bob.write("é.md", ticketText("tid_4_e", "bob\n"));
        team.bob.sync();
        team.ann.write("é.md", ticketText("tid_4_e", "ann\n"));
        assert.match(team.ann.syncFailure().message, /same lines of _tickets\/é\.md/);
    });

    it("GIVEN a ticket moved here and edited there THEN the edit follows it", () => {
        team.bob.write("shared.md", `${team.bob.read("shared.md")}note by Bob\n`);
        team.bob.sync();
        git(team.ann.root, "mv", "_tickets/shared.md", "_tickets/moved.md");
        team.ann.sync();
        assert.match(team.ann.read("moved.md"), /note by Bob/);
    });

    it("GIVEN an own commit of the ticket config THEN it is pushed", () => {
        mkdirSync(join(team.ann.root, ".config/ticket"), { recursive: true });
        writeFileSync(join(team.ann.root, ".config/ticket/ticket_config.json"), "{}");
        team.ann.commitAll();
        assert.equal(team.ann.sync().sent, 1);
    });

    it("GIVEN the remote is gone THEN fails with the reason and keeps the edit committed", () => {
        rmSync(team.remote, { recursive: true });
        team.ann.write("new.md", ticketText("tid_4_e"));
        assert.match(team.ann.syncFailure().message, /origin/);
        assert.equal(team.ann.read("new.md"), ticketText("tid_4_e"));
    });

    it("GIVEN a push raced by another person THEN merges and pushes again", () => {
        team.bob.write("bob.md", ticketText("tid_5_e"));
        team.bob.commitAll();
        // The first push finds that Bob pushed after Ann's fetch.
        const hook = join(team.ann.root, ".git/hooks/pre-push");
        mkdirSync(join(hook, ".."), { recursive: true });
        writeFileSync(hook, `#!/bin/sh\ncd '${team.bob.root}' && env -u GIT_DIR git push -q origin ${BRANCH}\nexit 0\n`);
        chmodSync(hook, 0o755);
        team.ann.write("ann.md", ticketText("tid_6_e"));
        team.ann.sync();
        assert.equal(team.remoteFile("bob.md") !== "" && team.remoteFile("ann.md") !== "", true);
    });

    it("GIVEN a branch that is not on the remote THEN fails and says how to push it once", () => {
        git(team.ann.root, "checkout", "-q", "-b", "topic");
        assert.match(team.ann.syncFailure().message, /push -u origin topic/);
    });

    it("GIVEN a rebase that is not finished THEN names it, not the detached HEAD it causes", () => {
        team.bob.write("shared.md", ticketText("tid_1_e", "bob\n"));
        team.bob.sync();
        team.ann.write("shared.md", ticketText("tid_1_e", "ann\n"));
        team.ann.commitAll();
        spawnSync("git", ["pull", "-q", "--rebase"], { cwd: team.ann.root, stdio: "ignore" });
        assert.match(team.ann.syncFailure().message, /a git rebase is not finished.*git rebase --continue/s);
    });

    it("GIVEN another branch is checked out during the fetch THEN its commits are not pushed to the first one", () => {
        git(team.ann.root, "checkout", "-q", "-b", "topic");
        team.ann.write("topic.md", ticketText("tid_7_e"));
        team.ann.commitAll();
        git(team.ann.root, "checkout", "-q", BRANCH);
        const before = team.remoteHead();
        const uploadPack = join(team.root, "upload-pack");
        writeFileSync(uploadPack, `#!/bin/sh\n(cd '${team.ann.root}' && env -u GIT_DIR git checkout -q topic)\nexec git-upload-pack "$@"\n`);
        chmodSync(uploadPack, 0o755);
        git(team.ann.root, "config", "remote.origin.uploadpack", uploadPack);
        assert.match(team.ann.syncFailure().message, /'topic' is not on the remote/);
        assert.equal(team.remoteHead(), before);
    });

    it("GIVEN an ignored file with the name of a ticket of the remote THEN it is not overwritten", () => {
        team.bob.write("draft.md", ticketText("tid_5_e"));
        team.bob.sync();
        writeFileSync(join(team.ann.root, ".git/info/exclude"), "_tickets/draft.md\n");
        team.ann.write("draft.md", "mine");
        assert.match(team.ann.syncFailure().message, /draft\.md/);
        assert.equal(team.ann.read("draft.md"), "mine");
    });

    it("GIVEN a detached HEAD THEN fails and says so", () => {
        git(team.ann.root, "checkout", "-q", "--detach");
        assert.match(team.ann.syncFailure().message, /not on a branch/);
    });

    it("GIVEN _tickets is a symlink into the clone THEN syncs the clone", () => {
        const top = join(team.root, "top");
        mkdirSync(top);
        git(top, "init", "-q");
        execFileSync("ln", ["-s", team.ann.ticketsDir, join(top, "_tickets")]);
        team.ann.write("new.md", ticketText("tid_4_e"));
        assert.equal(new TicketSync(join(top, "_tickets"), { interactive: false }).run().sent, 1);
    });

    it("GIVEN git location variables of another repo, as a git hook sets them THEN syncs the tickets repo", (t) => {
        process.env.GIT_DIR = join(team.bob.root, ".git");
        t.after(() => {
            delete process.env.GIT_DIR;
        });
        team.ann.write("new.md", ticketText("tid_4_e"));
        const report = team.ann.sync();
        delete process.env.GIT_DIR;
        assert.equal(report.sent, 1);
        assert.notEqual(team.remoteFile("new.md"), "");
    });

    it("GIVEN a remote that asks for a password THEN a background sync fails instead of asking", () => {
        // An http server that always answers 401, in its own process: the sync blocks this one.
        const server = `
            const s = require("http").createServer((q, r) => { r.writeHead(401, {"WWW-Authenticate": "Basic"}); r.end(); });
            s.listen(0, "127.0.0.1", () => require("fs").writeFileSync(process.argv[1], String(s.address().port)));
            setTimeout(() => process.exit(0), 30000);`;
        const portFile = join(team.root, "port");
        const script = `'${process.execPath}' -e '${server.replace(/\n\s*/g, " ")}' '${portFile}' >/dev/null 2>&1 & echo $!`;
        const pid = Number(execFileSync("sh", ["-c", script], { encoding: "utf8" }));
        try {
            while (!existsSync(portFile) || readFileSync(portFile, "utf8") === "") {
                spawnSync("sleep", ["0.05"]);
            }
            git(team.ann.root, "remote", "set-url", "origin", `http://127.0.0.1:${readFileSync(portFile, "utf8")}/x.git`);
            assert.match(team.ann.syncFailure().message, /origin/);
        } finally {
            process.kill(pid);
        }
    });
});

describe("SyncSession", () => {
    let team: Team;
    let workspace: SyncWorkspace;

    beforeEach(() => {
        team = new Team();
        workspace = SyncWorkspace.of(team.ann.ticketsDir) as SyncWorkspace;
    });

    afterEach(() => {
        team.remove();
    });

    function lockText(pid: number, host = hostname()): string {
        return JSON.stringify({ pid, host });
    }

    function deadPid(): number {
        return spawnSync(process.execPath, ["-e", ""]).pid;
    }

    function session(): SyncSession {
        return new SyncSession(workspace, () => team.ann.sync());
    }

    it("GIVEN a sync that failed THEN the state holds the problem until one succeeds", () => {
        const failing = new SyncSession(workspace, () => {
            throw new SyncFailure("the network is down", "Connect");
        });
        assert.throws(() => failing.runNow(), SyncFailure);
        assert.match(workspace.state().problem ?? "", /the network is down\. Connect/);
        session().runNow();
        assert.equal(workspace.state().problem, undefined);
    });

    it("GIVEN a file held back THEN the state names it", () => {
        team.ann.write("bad.md", "text\n");
        session().runNow();
        assert.match(workspace.state().problem ?? "", /bad\.md/);
    });

    it("GIVEN a lock of a live process THEN a background sync leaves the work to it", () => {
        workspace.requestSync();
        writeFileSync(workspace.lockPath, lockText(process.pid));
        let runs = 0;
        new SyncSession(workspace, () => {
            runs += 1;
            return team.ann.sync();
        }).runInBackground();
        assert.equal(runs, 0);
        assert.equal(workspace.isRequested(), true);
    });

    it("GIVEN a lock left by a dead process THEN syncs", () => {
        workspace.requestSync();
        writeFileSync(workspace.lockPath, lockText(deadPid()));
        assert.deepEqual(session().runNow().heldBack, []);
        assert.equal(existsSync(workspace.lockPath), false);
    });

    it("GIVEN an old lock of another machine THEN syncs", () => {
        workspace.requestSync();
        writeFileSync(workspace.lockPath, lockText(1, "another-host"));
        assert.equal(workspace.isLocked(), true);
        const longAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
        utimesSync(workspace.lockPath, longAgo, longAgo);
        assert.equal(workspace.isLocked(), false);
    });

    it("GIVEN a request that arrives during a background sync THEN it syncs once more", () => {
        workspace.requestSync();
        let runs = 0;
        new SyncSession(workspace, () => {
            runs += 1;
            if (runs === 1) {
                workspace.requestSync();
            }
            return { committed: 0, received: 0, sent: 0, heldBack: [] };
        }).runInBackground();
        assert.deepEqual([runs, workspace.isRequested(), workspace.isLocked()], [2, false, false]);
    });

    it("GIVEN changes that never pause THEN a waiting `ticket sync` still gets its turn", () => {
        // Its own process, as `runNow` in another terminal: it takes the lock as soon as it is free.
        const waiter = `
            const fs = require("fs"), [lock, holder, tookIt] = process.argv.slice(1);
            const end = Date.now() + 30000;
            (function poll() {
                try { fs.writeFileSync(lock, holder, { flag: "wx" }); fs.writeFileSync(tookIt, ""); }
                catch { if (Date.now() < end) setTimeout(poll, 100); }
            })();`;
        const tookIt = join(team.root, "waiter-took-the-lock");
        const holder = lockText(process.pid);
        let runs = 0;
        workspace.requestSync();
        const child = spawn(process.execPath, ["-e", waiter, workspace.lockPath, holder, tookIt], { stdio: "ignore" });
        try {
            new SyncSession(workspace, () => {
                runs += 1;
                if (runs < 3) {
                    workspace.requestSync();
                }
                return { committed: 0, received: 0, sent: 0, heldBack: [] };
            }).runInBackground();
            assert.deepEqual([runs, existsSync(tookIt)], [1, true]);
        } finally {
            child.kill();
        }
    });

    it("GIVEN a sync just ran THEN none is due until the interval passed", () => {
        session().runNow();
        const now = Date.now();
        assert.deepEqual([workspace.isDue(now), workspace.isDue(now + SYNC_INTERVAL_MS + 1)], [false, true]);
    });

    // root ignores file modes.
    it("GIVEN a sync directory the OS refuses to read THEN fails with a FileSystemError", { skip: process.getuid?.() === 0 }, () => {
        workspace.requestSync();
        chmodSync(workspace.directory, 0o000);
        try {
            assert.throws(() => workspace.isDue(Date.now()), FileSystemError);
        } finally {
            chmodSync(workspace.directory, 0o755);
        }
    });

    it("GIVEN a linked worktree THEN the workspace is in that worktree's git dir", () => {
        const worktree = join(team.root, "linked");
        git(team.ann.root, "worktree", "add", "-q", "-b", "linked", worktree);
        assert.equal(
            SyncWorkspace.of(join(worktree, "_tickets"))?.directory,
            join(git(worktree, "rev-parse", "--absolute-git-dir"), "ticket-sync"),
        );
    });
});

describe("TicketStore.save GIVEN a ticket that was loaded", () => {
    const NAME = "shared.md";
    const NOTE = "Bob's note\n";
    let team: Team;
    let store: TicketStore;

    const setSyncRule = (isOn: boolean): void => {
        mkdirSync(join(team.ann.root, ".config", "ticket"), { recursive: true });
        writeFileSync(
            join(team.ann.root, ".config", "ticket", "ticket_config.json"),
            JSON.stringify({ sync_ticket_changes: isOn }),
        );
    };
    const syncInBobsNote = (): void => {
        team.bob.write(NAME, team.bob.read(NAME) + NOTE);
        team.bob.sync();
        team.ann.sync();
    };
    const loadPunted = (): ReturnType<TicketStore["load"]> =>
        store.load(team.ann.path(NAME)).withField(TicketField.STATUS, "punted");

    beforeEach(() => {
        team = new Team();
        store = new TicketStore(team.ann.ticketsDir);
        setSyncRule(true);
    });

    afterEach(() => {
        team.remove();
    });

    it("WHEN a sync brought in another edit THEN refuses and keeps that edit", () => {
        const punted = loadPunted();
        syncInBobsNote();
        const synced = team.ann.read(NAME);
        assert.throws(() => store.save(punted), TicketChangedMeanwhileError);
        assert.equal(team.ann.read(NAME), synced);
    });

    it("WHEN the ticket is loaded again THEN saves on top of the other edit", () => {
        loadPunted();
        syncInBobsNote();
        store.save(loadPunted());
        assert.match(team.ann.read(NAME), /status: punted[^]*Bob's note/);
    });

    it("WHEN the file is gone THEN refuses and does not bring it back", () => {
        const punted = loadPunted();
        rmSync(team.ann.path(NAME));
        assert.throws(() => store.save(punted), TicketChangedMeanwhileError);
        assert.equal(existsSync(team.ann.path(NAME)), false);
    });

    it("WHEN nothing else wrote it THEN it can be saved twice", () => {
        const punted = loadPunted();
        store.save(punted);
        store.save(punted.withField(TicketField.STATUS, "open"));
        assert.match(team.ann.read(NAME), /status: open/);
    });

    it("WHEN it was refused THEN nothing counts as changed", () => {
        const punted = loadPunted();
        syncInBobsNote();
        assert.throws(() => store.save(punted));
        assert.equal(store.hasChanges, false);
    });

    it("WHEN a new ticket takes the name of a deleted one THEN saves it", () => {
        const loaded = loadPunted();
        rmSync(team.ann.path(NAME));
        store.saveNew(loaded);
        assert.match(team.ann.read(NAME), /status: punted/);
    });

    it("WHEN the store does not sync by itself THEN the last write wins, as before", () => {
        setSyncRule(false);
        const punted = loadPunted();
        syncInBobsNote();
        store.save(punted);
        assert.equal(team.ann.read(NAME), punted.text());
    });
});
