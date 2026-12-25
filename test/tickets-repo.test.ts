import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { FileTicketManager } from "../src/index.js";
import { GlobalTicketConfig, NotAGitRepoRootError } from "../src/core/global-ticket-config.js";
import {
    SHARED_STORE_FLAG,
    TICKET_CONFIG_RELATIVE_PATH,
    TICKETS_REPO_KEY,
    TicketConfigError,
} from "../src/core/ticket-config.js";
import { TicketStore, TicketsDirectory } from "../src/core/ticket-store.js";

/** A scratch HOME with a tickets repo, a code repo and a folder outside every repo. */
class Machine {
    readonly root = realpathSync(mkdtempSync(join(tmpdir(), "ticket-repo-test-")));
    readonly home = this.dir("home");
    private readonly previousHome = process.env.HOME;

    constructor() {
        process.env.HOME = this.home;
    }

    dir(relativePath: string): string {
        const path = join(this.root, relativePath);
        mkdirSync(path, { recursive: true });
        return path;
    }

    repo(relativePath: string): string {
        const path = this.dir(relativePath);
        execFileSync("git", ["init", "-q"], { cwd: path });
        return path;
    }

    config(folder: string, keys: Record<string, unknown>): string {
        const path = join(folder, TICKET_CONFIG_RELATIVE_PATH);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, JSON.stringify(keys));
        return path;
    }

    remove(): void {
        process.env.HOME = this.previousHome;
        rmSync(this.root, { recursive: true, force: true });
    }
}

function storeAt(cwd: string): TicketStore {
    const resolution = TicketsDirectory.resolve(cwd);
    assert.ok(resolution.kind === "resolved");
    return TicketStore.at(resolution);
}

function configErrorAt(cwd: string): string {
    try {
        TicketsDirectory.resolve(cwd);
    } catch (error) {
        assert.ok(error instanceof TicketConfigError, String(error));
        return error.message;
    }
    return assert.fail("expected a TicketConfigError");
}

describe("tickets_repo", () => {
    let machine: Machine;
    let tickets: string;

    beforeEach(() => {
        machine = new Machine();
        tickets = machine.repo("clones/tickets");
    });

    afterEach(() => {
        machine.remove();
    });

    describe("GIVEN a folder config", () => {
        it("WHEN the value is absolute THEN every folder below uses that repo", () => {
            const top = machine.dir("top");
            const configPath = machine.config(top, { [TICKETS_REPO_KEY]: tickets });
            assert.deepEqual(TicketsDirectory.resolve(machine.repo("top/sub")), {
                kind: "resolved",
                path: join(tickets, "_tickets"),
                redirect: { scope: "folder", configPath, folder: top },
            });
        });

        it("WHEN the value is relative THEN it is relative to the folder that holds .config", () => {
            machine.config(machine.dir("top"), { [TICKETS_REPO_KEY]: "../clones/tickets" });
            assert.equal(storeAt(machine.dir("top/a/b")).storeRoot, tickets);
        });

        it("WHEN the value starts with ~/ THEN it is relative to HOME", () => {
            const inHome = machine.repo("home/shared");
            machine.config(machine.dir("top"), { [TICKETS_REPO_KEY]: "~/shared" });
            assert.equal(storeAt(machine.dir("top")).storeRoot, inHome);
        });

        it("WHEN a lower folder shares its own store THEN the topmost folder still wins", () => {
            machine.config(machine.dir("top"), { [TICKETS_REPO_KEY]: tickets });
            machine.config(machine.dir("top/sub"), { [SHARED_STORE_FLAG]: true });
            assert.equal(storeAt(machine.dir("top/sub")).storeRoot, tickets);
        });

        it("WHEN the same file also has the shared-store flag THEN tickets_repo wins", () => {
            machine.config(machine.dir("top"), { [SHARED_STORE_FLAG]: true, [TICKETS_REPO_KEY]: tickets });
            assert.equal(storeAt(machine.dir("top")).storeRoot, tickets);
        });

        it("WHEN the repo is missing THEN it is an error that names the repo and the fix", () => {
            machine.config(machine.repo("top"), { [TICKETS_REPO_KEY]: "../gone" });
            const message = configErrorAt(machine.dir("top"));
            assert.match(message, new RegExp(`${join(machine.root, "gone")} does not exist.*[Cc]lone`));
        });

        it("WHEN the folder is not a git repo root THEN it is an error", () => {
            machine.config(machine.dir("top"), { [TICKETS_REPO_KEY]: machine.dir("plain") });
            assert.match(configErrorAt(machine.dir("top")), /not the root of a git repo/);
        });

        it("WHEN the value is not a non-empty string THEN it is an error", () => {
            machine.config(machine.dir("top"), { [TICKETS_REPO_KEY]: "" });
            assert.match(configErrorAt(machine.dir("top")), /tickets_repo/);
        });

        it("THEN created_from_dir and commit entries stay relative to the folder", () => {
            machine.config(machine.dir("top"), { [TICKETS_REPO_KEY]: tickets });
            const store = storeAt(machine.repo("top/app/src"));
            assert.deepEqual(
                [store.createdFromDir(machine.dir("top/app/src")), store.commitEntriesRoot],
                ["app/src", join(machine.root, "top")],
            );
        });
    });

    describe("GIVEN the global config", () => {
        let configPath: string;

        beforeEach(() => {
            configPath = machine.config(machine.home, { [TICKETS_REPO_KEY]: tickets });
        });

        it("THEN a folder outside every git repo uses the tickets repo", () => {
            assert.deepEqual(TicketsDirectory.resolve(machine.dir("anywhere")), {
                kind: "resolved",
                path: join(tickets, "_tickets"),
                redirect: { scope: "global", configPath },
            });
        });

        it("THEN it wins over the git root", () => {
            assert.equal(storeAt(machine.repo("home/code")).storeRoot, tickets);
        });

        it("THEN a folder config under HOME wins over it", () => {
            const top = machine.dir("home/top");
            machine.config(top, { [SHARED_STORE_FLAG]: true });
            assert.equal(storeAt(machine.repo("home/top/sub")).storeRoot, top);
        });

        it("WHEN it also has the shared-store flag THEN a folder config under HOME still wins", () => {
            machine.config(machine.home, { [SHARED_STORE_FLAG]: true, [TICKETS_REPO_KEY]: tickets });
            const top = machine.dir("home/top");
            machine.config(top, { [SHARED_STORE_FLAG]: true });
            assert.equal(storeAt(top).storeRoot, top);
        });

        it("WHEN its repo is missing THEN it is an error, never the git root", () => {
            rmSync(tickets, { recursive: true });
            assert.match(configErrorAt(machine.repo("code")), /ticket use-repo <dir>/);
        });

        it("THEN created_from_dir is the repo folder name and the path in it", () => {
            machine.repo("home/code/app");
            const cwd = machine.dir("home/code/app/src/ui");
            assert.equal(storeAt(cwd).createdFromDir(cwd), "app/src/ui");
        });

        it("WHEN cwd is a linked worktree THEN created_from_dir names the main checkout's folder", () => {
            const app = machine.repo("home/app");
            const identity = ["-c", "user.name=T", "-c", "user.email=t@example.com"];
            execFileSync("git", [...identity, "commit", "-q", "--allow-empty", "-m", "x"], { cwd: app });
            const worktree = join(machine.root, "tid_7_topic");
            execFileSync("git", ["worktree", "add", "-q", worktree], { cwd: app, stdio: "ignore" });
            assert.equal(storeAt(worktree).createdFromDir(worktree), "app");
        });

        it("WHEN cwd is in no git repo THEN there is no created_from_dir", () => {
            const cwd = machine.dir("home/notes");
            assert.equal(storeAt(cwd).createdFromDir(cwd), "");
        });

        it("THEN the library resolves the same store and records the same created_from_dir", () => {
            const manager = FileTicketManager.forRepository(machine.repo("home/app"), { newTicketId: () => "tid_x_e" });
            const ticket = manager.create({ title: "From the library" });
            assert.deepEqual(
                [dirname(ticket.path), ticket.textField("created_from_dir")],
                [join(tickets, "_tickets"), "app"],
            );
        });
    });

    it("GIVEN a global file with only the shared-store flag THEN it acts as a folder config, as before", () => {
        machine.config(machine.home, { [SHARED_STORE_FLAG]: true });
        assert.equal(storeAt(machine.repo("home/code")).storeRoot, machine.home);
    });

    // root ignores file modes.
    it("GIVEN a HOME this user may not enter THEN the git root is used, as without a HOME", { skip: process.getuid?.() === 0 }, () => {
        const code = machine.repo("code");
        chmodSync(machine.home, 0o000);
        try {
            assert.equal(storeAt(code).storeRoot, code);
        } finally {
            chmodSync(machine.home, 0o755);
        }
    });

    // root ignores file modes.
    it("GIVEN a HOME whose .config this user may not enter THEN the git root is used", { skip: process.getuid?.() === 0 }, () => {
        const code = machine.repo("code");
        const configDir = machine.dir("home/.config");
        chmodSync(configDir, 0o000);
        try {
            assert.equal(storeAt(code).storeRoot, code);
        } finally {
            chmodSync(configDir, 0o755);
        }
    });

    describe("GlobalTicketConfig.useRepo", () => {
        it("GIVEN no global config THEN writes one that names the repo", () => {
            GlobalTicketConfig.useRepo(tickets);
            assert.equal(storeAt(machine.dir("anywhere")).storeRoot, tickets);
        });

        it("GIVEN a global config with other keys THEN keeps them", () => {
            const path = machine.config(machine.home, { other: { a: 1 } });
            GlobalTicketConfig.useRepo(tickets);
            assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { other: { a: 1 }, [TICKETS_REPO_KEY]: tickets });
        });

        it("GIVEN a global config that is not JSON THEN refuses and leaves it", () => {
            const path = machine.config(machine.home, {});
            writeFileSync(path, "{nope");
            assert.throws(() => GlobalTicketConfig.useRepo(tickets), TicketConfigError);
            assert.equal(readFileSync(path, "utf8"), "{nope");
        });

        it("GIVEN a folder inside a repo THEN refuses and names the root", () => {
            assert.throws(
                () => GlobalTicketConfig.useRepo(machine.dir("clones/tickets/_tickets")),
                (error: unknown) => error instanceof NotAGitRepoRootError && error.repoRoot === tickets,
            );
        });

        it("GIVEN a folder in no repo THEN refuses", () => {
            assert.throws(() => GlobalTicketConfig.useRepo(machine.dir("plain")), NotAGitRepoRootError);
        });
    });
});
