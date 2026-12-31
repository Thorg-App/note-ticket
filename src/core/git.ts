/**
 * The few facts this tool reads from git, and the one commit it makes (`commit_ticket_changes`).
 */

import { execFileSync, spawnSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";

import { BlockingPause } from "./blocking-pause.js";
import { FileSystemError } from "./file-system-error.js";
import type { FileLock } from "./file-lock.js";
import { IndexWriteLock } from "./index-write-lock.js";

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

/** `git commit` when a new file's intent-to-add mark is not in the index (`git add` words it differently). */
const MARK_LOST = /did not match any file\(s\) known to git/;
const MAX_MARK_ATTEMPTS = 5;

/** The variables that make git use another repo than the one at its working directory. Git sets them for hooks. */
const REPO_LOCATION_VARIABLES = [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_PREFIX",
] as const;

const GIT_DIR_SUFFIX = /\.git$/;

interface GitRun {
    readonly ok: boolean;
    readonly status: number | null;
    /** Everything git printed, trimmed. */
    readonly detail: string;
}

/** The checkout a directory is in. */
export interface GitCheckout {
    readonly root: string;
    /** The folder name of the repo: for a linked worktree the main checkout's, because the worktree's own goes away. */
    readonly repoName: string;
}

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

    /**
     * This process's environment without `REPO_LOCATION_VARIABLES`: git then finds the repo by its
     * working directory, also when the caller is a git hook of another repo.
     */
    static environmentByDirectory(): NodeJS.ProcessEnv {
        const environment = { ...process.env };
        for (const name of REPO_LOCATION_VARIABLES) {
            delete environment[name];
        }
        return environment;
    }

    static checkout(cwd: string): GitCheckout | undefined {
        const output = Git.output(["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"], cwd);
        const [root, gitDir, commonDir] = output?.split("\n") ?? [];
        if (root === undefined || gitDir === undefined || commonDir === undefined) {
            return undefined;
        }
        // WHY resolved: git answers `--git-common-dir` relative to `cwd`.
        const sharedGitDir = realpathSync(resolve(cwd, commonDir));
        if (realpathSync(gitDir) === sharedGitDir) {
            return { root, repoName: basename(root) };
        }
        // `<main checkout>/.git`; or, for a submodule or bare repo, a git dir that has the repo's own name.
        const name = basename(sharedGitDir).replace(GIT_DIR_SUFFIX, "");
        return { root, repoName: name === "" ? basename(dirname(sharedGitDir)) : name };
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
    private static output(
        args: readonly string[],
        cwd?: string,
        environment?: NodeJS.ProcessEnv,
    ): string | undefined {
        try {
            const stdout = execFileSync(GIT_BINARY, args, {
                ...(cwd === undefined ? {} : { cwd }),
                // WHY never `env: process.env`: node then reads every variable through its slow live object (~50 ms).
                ...(environment === undefined ? {} : { env: environment }),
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
        const environment = Git.environmentByDirectory();
        const location = Git.output(["rev-parse", "--show-toplevel", "--absolute-git-dir"], dirname(physicalPath), environment);
        const [repoRoot, gitDir] = location?.split("\n") ?? [];
        if (repoRoot === undefined || gitDir === undefined) {
            return { kind: "not-a-repo" };
        }
        const pathInRepo = relative(repoRoot, physicalPath);
        const run = (args: readonly string[]): GitRun => Git.run(args, repoRoot, environment);
        const runRetrying = (args: readonly string[]): GitRun => Git.retryingOnLock(() => run(args), lockRetryMs);
        const isTracked = (): boolean => run(["ls-files", "--error-unmatch", "--", pathInRepo]).ok;
        const isCommitted = (): boolean => run(["diff", "--quiet", "HEAD", "--", pathInRepo]).ok;
        const isNew = !isTracked();
        if (!isNew && isCommitted()) {
            // WHY only for a tracked file: `diff` does not see an untracked one, it reads as clean.
            // A tracked file in an unborn branch fails this `diff` (no HEAD) and is committed.
            return { kind: "unchanged" };
        }
        const lock = IndexWriteLock.of(gitDir);
        const refusal = Git.lockRefusal(lock, lockRetryMs);
        if (refusal !== undefined) {
            return { kind: "failed", detail: refusal };
        }
        let committed: GitRun;
        try {
            committed = Git.committingMarked(
                () => (isNew ? runRetrying(["add", "--intent-to-add", "--", pathInRepo]) : undefined),
                () => runRetrying(["commit", "--quiet", "--only", "-m", message, "--", pathInRepo]),
            );
        } finally {
            lock.unlock();
        }
        if (committed.ok) {
            return { kind: "committed" };
        }
        // A background ticket sync may have committed the file since the check above; then git has nothing to commit.
        return isTracked() && isCommitted() ? { kind: "unchanged" } : { kind: "failed", detail: committed.detail };
    }

    /** Takes `lock`; why that did not work, else `undefined`. */
    private static lockRefusal(lock: FileLock, waitMs: number): string | undefined {
        try {
            return FileSystemError.guarding("write", lock.path, () => lock.lockWithin(waitMs))
                ? undefined
                : `another ticket command holds ${lock.path}; remove that file if none runs`;
        } catch (error) {
            // E.g. a read-only git dir: a failed commit to report, as when git itself refuses.
            if (error instanceof FileSystemError) {
                return error.message;
            }
            throw error;
        }
    }

    /**
     * Marks new files intent-to-add, then commits them; both again when the mark got lost. WHY it does:
     * `git commit --only` of another process reads the index before it locks it, so it can write
     * back an index without a mark that was made in between.
     *
     * @param mark `undefined` when there is no new file.
     */
    static committingMarked<R extends { readonly ok: boolean; readonly detail: string }>(mark: () => R | undefined, commit: () => R): R {
        for (let attempt = 1; ; attempt += 1) {
            const marked = mark();
            if (marked?.ok === false) {
                return marked;
            }
            const committed = commit();
            if (committed.ok || !MARK_LOST.test(committed.detail) || attempt >= MAX_MARK_ATTEMPTS) {
                return committed;
            }
        }
    }

    /** `attempt`, repeated with a short jittered pause while git reports lock contention (`LOCK_CONTENTION`). */
    static retryingOnLock<R extends { readonly ok: boolean; readonly detail: string }>(attempt: () => R, lockRetryMs: number): R {
        const deadline = Date.now() + lockRetryMs;
        for (;;) {
            const result = attempt();
            if (result.ok || !LOCK_CONTENTION.test(result.detail) || Date.now() >= deadline) {
                return result;
            }
            BlockingPause.for(LOCK_RETRY_MIN_PAUSE_MS + Math.random() * LOCK_RETRY_PAUSE_JITTER_MS);
        }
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
        environment?: NodeJS.ProcessEnv,
    ): GitRun {
        const result = spawnSync(GIT_BINARY, args, {
            cwd,
            ...(environment === undefined ? {} : { env: environment }),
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
