import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { Git } from "../src/core/git.js";

const CONFIGURED_USER_NAME = "Golden Tester";

/**
 * A `user.name` bash would write to the `assignee:` line VERBATIM: command substitution
 * strips trailing newlines only, so the surrounding spaces survive.
 */
const PADDED_USER_NAME = "  Padded Name  ";

/**
 * A throwaway repository with its own `user.name`.
 *
 * WHY the process is chdir'd into it: `Git.configuredUserName` reads the config of the
 * CURRENT directory's repository, exactly as bash `git config user.name` does, and a
 * repository-local setting is the only way to assert a known value without touching the
 * developer's global config.
 */
class ScratchRepo {
    readonly root: string;

    constructor() {
        this.root = realpathSync(mkdtempSync(join(tmpdir(), "ticket-git-test-")));
        this.git(["init", "--quiet"]);
        this.git(["config", "user.name", CONFIGURED_USER_NAME]);
    }

    setUserName(name: string): void {
        this.git(["config", "user.name", name]);
    }

    private git(args: readonly string[]): void {
        execFileSync("git", args, { cwd: this.root, stdio: "ignore" });
    }

    remove(): void {
        rmSync(this.root, { recursive: true, force: true });
    }
}

describe("Git", () => {
    let repo: ScratchRepo;
    let originalCwd: string;

    before(() => {
        repo = new ScratchRepo();
        originalCwd = process.cwd();
        process.chdir(repo.root);
    });

    after(() => {
        process.chdir(originalCwd);
        repo.remove();
    });

    it("reads user.name from the enclosing repository", () => {
        assert.equal(Git.configuredUserName(), CONFIGURED_USER_NAME);
    });

    // Bash's `$(git config user.name)` strips trailing newlines and NOTHING else, so a
    // `.trim()` here would silently reshape the assignee the user configured.
    it("keeps the surrounding whitespace of a configured user.name", () => {
        repo.setUserName(PADDED_USER_NAME);
        try {
            assert.equal(Git.configuredUserName(), PADDED_USER_NAME);
        } finally {
            repo.setUserName(CONFIGURED_USER_NAME);
        }
    });

    it("reports the repository root", () => {
        assert.equal(Git.repoRoot(repo.root), repo.root);
    });

    it("answers undefined outside any repository", () => {
        assert.equal(Git.repoRoot(realpathSync(tmpdir())), undefined);
    });
});

describe("Git.commitAncestry", () => {
    // GIVEN a repo with `base` on main and `ahead` only on a side branch
    let root: string;
    let base: string;
    let ahead: string;
    const git = (args: readonly string[]): string =>
        execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

    before(() => {
        root = realpathSync(mkdtempSync(join(tmpdir(), "ticket-git-ancestry-test-")));
        git(["init", "--quiet", "--initial-branch=main"]);
        git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "--allow-empty", "-m", "base"]);
        base = git(["rev-parse", "HEAD"]);
        git(["checkout", "--quiet", "-b", "side"]);
        git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "--allow-empty", "-m", "ahead"]);
        ahead = git(["rev-parse", "HEAD"]);
        git(["checkout", "--quiet", "main"]);
    });

    after(() => {
        rmSync(root, { recursive: true, force: true });
    });

    it("GIVEN a commit in the ref THEN ancestor", () => {
        assert.equal(Git.commitAncestry(root, base, "main"), "ancestor");
    });

    it("GIVEN an abbreviated sha in the ref THEN ancestor", () => {
        assert.equal(Git.commitAncestry(root, base.slice(0, 7), "main"), "ancestor");
    });

    it("GIVEN a commit not in the ref THEN not-ancestor", () => {
        assert.equal(Git.commitAncestry(root, ahead, "main"), "not-ancestor");
    });

    it("GIVEN an unknown sha THEN unknown-commit", () => {
        assert.equal(Git.commitAncestry(root, "deadbeef", "main"), "unknown-commit");
    });

    it("GIVEN an unknown ref THEN unknown-ref", () => {
        assert.equal(Git.commitAncestry(root, base, "no-such-branch"), "unknown-ref");
    });

    it("GIVEN a ref that looks like a flag THEN unknown-ref, not a git option", () => {
        assert.equal(Git.commitAncestry(root, base, "--all"), "unknown-ref");
    });

    it("GIVEN a missing directory THEN missing-repo-dir", () => {
        assert.equal(Git.commitAncestry(join(root, "missing"), base, "main"), "missing-repo-dir");
    });

    it("GIVEN a directory outside any repo THEN not-a-repo", () => {
        const outside = realpathSync(mkdtempSync(join(tmpdir(), "ticket-git-no-repo-")));
        try {
            assert.equal(Git.commitAncestry(outside, base, "main"), "not-a-repo");
        } finally {
            rmSync(outside, { recursive: true, force: true });
        }
    });
});
