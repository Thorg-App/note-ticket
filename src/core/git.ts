/**
 * The few facts this tool reads from git, and the one commit it makes (`commit_ticket_changes`).
 */

import { execFileSync, spawnSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { dirname, relative } from "node:path";

const GIT_BINARY = "git";
const OUTPUT_ENCODING = "utf8";

/** What `Git.commitOnlyFile` did. `failed.detail` is git's own output, for the user. */
export type SingleFileCommitResult =
    | { readonly kind: "committed" }
    | { readonly kind: "unchanged" }
    | { readonly kind: "not-a-repo" }
    | { readonly kind: "failed"; readonly detail: string };

/** What `Git.commitAncestry` found out about one commit and one ref in one repository. */
export type CommitAncestry =
    | "ancestor"
    | "not-ancestor"
    | "missing-repo-dir"
    | "not-a-repo"
    | "unknown-commit"
    | "unknown-ref";

/** `git merge-base --is-ancestor` exits 1 for "no"; any other non-zero is a failure. */
const NOT_ANCESTOR_EXIT_CODE = 1;
/** Peels a tag or ref to the commit it names, so `--verify` accepts only commits. */
const COMMIT_PEEL_SUFFIX = "^{commit}";

/** What bash `$( )` strips from a command's output: trailing newlines, nothing else. */
const TRAILING_NEWLINES = /\n+$/;

/**
 * Git's own "another git process holds the lock" failures (the index or a ref). WHY retried:
 * agents run `create` in parallel in one checkout, and each commits; without a retry all but
 * one would fail with exit 3 although nothing is wrong. Nothing was written when git says this.
 */
const LOCK_CONTENTION = /index\.lock|cannot lock ref|Unable to create '.*\.lock'/;
/** How long a lock-contended mutation keeps retrying before it reports git's error. */
export const LOCK_RETRY_DEADLINE_MS = 60_000;
const LOCK_RETRY_MIN_PAUSE_MS = 50;
/** WHY jittered: parallel writers that collided once must not retry in lockstep. */
const LOCK_RETRY_PAUSE_JITTER_MS = 250;

/**
 * Every query (not `commitOnlyFile`, which reports what happened) is best-effort and answers `undefined` rather than throwing: git may be
 * missing, the directory may not be a repository, and the setting may simply be unset.
 * Bash swallows all three the same way (`2>/dev/null || true`), and the callers have a
 * defined behavior for "unknown" in each case.
 */
export class Git {
    /** Absolute path of the enclosing repository's root, as `git rev-parse --show-toplevel`. */
    static repoRoot(cwd: string): string | undefined {
        return Git.output(["rev-parse", "--show-toplevel"], cwd);
    }

    /** `git config user.name` — the assignee `create` falls back to. */
    static configuredUserName(): string | undefined {
        return Git.output(["config", "user.name"]);
    }

    /**
     * Stdout of a git invocation with its trailing newlines removed; `undefined` when git
     * failed or said nothing.
     *
     * WHY stderr is discarded: these are probes, and git's complaints about them are not
     * this tool's output.
     *
     * WHY trailing newlines only, and NOT `.trim()`: bash reads the same values through
     * command substitution, which strips trailing newlines and nothing else. A
     * `user.name` of `"  Padded  "` therefore reaches the `assignee:` line with its spaces
     * intact, and a repository path ending in whitespace is not corrupted. `.trim()` was
     * wrong on both counts.
     */
    private static output(args: readonly string[], cwd?: string): string | undefined {
        try {
            const stdout = execFileSync(GIT_BINARY, args, {
                ...(cwd === undefined ? {} : { cwd }),
                encoding: OUTPUT_ENCODING,
                stdio: ["ignore", "pipe", "ignore"],
            }).replace(TRAILING_NEWLINES, "");
            return stdout === "" ? undefined : stdout;
        } catch {
            return undefined;
        }
    }

    /**
     * Whether `commit` is reachable from `ref` (`git merge-base --is-ancestor`) in the repository
     * at `repoDir`, or why that cannot be said. A commit equal to the ref's tip is an ancestor.
     *
     * WHY both names are verified first: `merge-base` fails the same way for an unknown commit
     * and an unknown ref, and the caller must tell the user which of the two to fix.
     * `--end-of-options` keeps a value starting with `-` from being read as a flag, and the
     * ancestry check is then run on the RESOLVED full shas only.
     */
    static commitAncestry(repoDir: string, commit: string, ref: string): CommitAncestry {
        if (!Git.isDirectory(repoDir)) {
            return "missing-repo-dir";
        }
        if (Git.repoRoot(repoDir) === undefined) {
            return "not-a-repo";
        }
        const commitSha = Git.verifiedCommit(repoDir, commit);
        if (commitSha === undefined) {
            return "unknown-commit";
        }
        const refSha = Git.verifiedCommit(repoDir, ref);
        if (refSha === undefined) {
            return "unknown-ref";
        }
        const result = Git.run(["merge-base", "--is-ancestor", commitSha, refSha], repoDir);
        // Both commits exist here, so a failure other than "no" is not expected; reporting it as
        // "not-ancestor" would hide it, so it reads as the commit git could not use.
        if (result.ok) {
            return "ancestor";
        }
        return result.status === NOT_ANCESTOR_EXIT_CODE ? "not-ancestor" : "unknown-commit";
    }

    /** The full sha `name` resolves to as a commit, or `undefined`. */
    private static verifiedCommit(repoDir: string, name: string): string | undefined {
        return Git.output(["rev-parse", "--verify", "--quiet", "--end-of-options", `${name}${COMMIT_PEEL_SUFFIX}`], repoDir);
    }

    private static isDirectory(path: string): boolean {
        try {
            return statSync(path).isDirectory();
        } catch {
            return false;
        }
    }

    /**
     * Commits exactly `filePath` (its current content) on top of HEAD of the repository that
     * holds it, leaving the user's index as it was for every other path: other staged and
     * unstaged changes stay where they were. Hooks run normally.
     *
     * HOW: `git commit --only -- <path>` builds the commit from HEAD plus that one path in a
     * temporary index, then updates the real index entry for that path alone. An untracked
     * file is first marked intent-to-add (`add -N`), the only way `--only` can name it.
     *
     * WHY-NOT a scratch `GIT_INDEX_FILE` seeded with `read-tree HEAD` + plain `commit`: the
     * scratch tree is taken from HEAD one or more processes before `commit` picks its parent,
     * so a commit landing in between (another agent's) is silently reverted by ours. `--only`
     * reads HEAD once, in the committing process, and `update-ref` refuses a moved HEAD.
     */
    static commitOnlyFile(
        filePath: string,
        message: string,
        lockRetryMs: number = LOCK_RETRY_DEADLINE_MS,
    ): SingleFileCommitResult {
        const physicalPath = realpathSync(filePath);
        const repoRoot = Git.repoRoot(dirname(physicalPath));
        if (repoRoot === undefined) {
            return { kind: "not-a-repo" };
        }
        const pathInRepo = relative(repoRoot, physicalPath);
        const tracked = Git.run(["ls-files", "--error-unmatch", "--", pathInRepo], repoRoot).ok;
        if (!tracked) {
            const marked = Git.runRetryingOnLock(["add", "--intent-to-add", "--", pathInRepo], repoRoot, lockRetryMs);
            if (!marked.ok) {
                return { kind: "failed", detail: marked.detail };
            }
        } else if (Git.run(["diff", "--quiet", "HEAD", "--", pathInRepo], repoRoot).ok) {
            // WHY only for a tracked file: `diff` does not see an untracked one, it reads as clean.
            // A tracked file in an unborn branch fails this `diff` (no HEAD) and is committed.
            return { kind: "unchanged" };
        }
        const committed = Git.runRetryingOnLock(
            ["commit", "--quiet", "--only", "-m", message, "--", pathInRepo],
            repoRoot,
            lockRetryMs,
        );
        return committed.ok ? { kind: "committed" } : { kind: "failed", detail: committed.detail };
    }

    /** `run`, retried with a short jittered pause while git reports lock contention (`LOCK_CONTENTION`). */
    private static runRetryingOnLock(
        args: readonly string[],
        cwd: string,
        lockRetryMs: number,
    ): { readonly ok: boolean; readonly detail: string } {
        const deadline = Date.now() + lockRetryMs;
        for (;;) {
            const result = Git.run(args, cwd);
            if (result.ok || !LOCK_CONTENTION.test(result.detail) || Date.now() >= deadline) {
                return result;
            }
            Git.pause(LOCK_RETRY_MIN_PAUSE_MS + Math.random() * LOCK_RETRY_PAUSE_JITTER_MS);
        }
    }

    /** A blocking pause: the CLI entrypoint is synchronous. */
    private static pause(milliseconds: number): void {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
    }

    /**
     * One git invocation whose failure matters: `ok` plus git's combined output (hooks write to
     * either stream) as one trimmed text.
     *
     * WHY output is captured, never inherited: `create` prints JSON on stdout, which a hook's
     * chatter must not corrupt.
     */
    private static run(
        args: readonly string[],
        cwd: string,
    ): { readonly ok: boolean; readonly status: number | null; readonly detail: string } {
        const result = spawnSync(GIT_BINARY, args, {
            cwd,
            encoding: OUTPUT_ENCODING,
            stdio: ["ignore", "pipe", "pipe"],
        });
        const detail = [result.stderr, result.stdout, result.error?.message]
            .filter((text): text is string => typeof text === "string" && text.trim() !== "")
            .map((text) => text.trim())
            .join("\n");
        return { ok: result.status === 0, status: result.status, detail };
    }
}
