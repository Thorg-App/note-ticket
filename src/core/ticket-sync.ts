/**
 * Shares the tickets of one store through the git repo that holds them: commit the changed ticket
 * files, fetch, merge, push.
 *
 * People and agents edit the ticket files WHILE this runs, so the merge is made beside the
 * checkout (`git merge-tree`), and only a finished merge reaches it, as a fast-forward. Git
 * refuses that fast-forward when it would overwrite an uncommitted edit; the sync then commits the
 * edit and starts over. So a conflict never shows up in a live file, and no merge is ever left open.
 */

import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { FileSystemError } from "./file-system-error.js";
import { Git, LOCK_RETRY_DEADLINE_MS } from "./git.js";
import { IndexWriteLock } from "./index-write-lock.js";
import { SyncGit } from "./sync-git.js";
import { TICKET_CONFIG_RELATIVE_PATH } from "./ticket-config.js";
import { CorruptTicketFileError } from "./ticket-file-error.js";
import { Ticket } from "./ticket.js";
import { TicketStore } from "./ticket-store.js";

/** How often a sync starts over because a person or another clone was faster. */
const MAX_ATTEMPTS = 5;
const MAX_NAMED_PATHS = 5;
const DEFAULT_REMOTE = "origin";
const BRANCH_REF_PREFIX = "refs/heads/";
const NUL = "\0";

const UNTRACKED = "??";
/** `XY <path>` in `git status --porcelain`. */
const STATUS_CODE_LENGTH = 2;

const MERGE_TREE_CONFLICT_EXIT_CODE = 1;
/** How `git ls-tree` starts the line of a symlink. */
const SYMLINK_MODE = "120000 ";
/** Files in a git dir that mean "the user is in the middle of something". */
const UNFINISHED_OPERATIONS: ReadonlyMap<string, string> = new Map([
    ["MERGE_HEAD", "merge"],
    ["rebase-merge", "rebase"],
    ["rebase-apply", "rebase"],
    ["CHERRY_PICK_HEAD", "cherry-pick"],
    ["REVERT_HEAD", "revert"],
]);

const REMOTE_BRANCH_MISSING = /couldn't find remote ref/i;
/** The remote has moved on since the fetch. `[remote rejected]` (a server rule) is not that. */
const PUSH_RACE = /! \[rejected\]|cannot lock ref|failed to update ref/;
const UNKNOWN_MERGE_TREE = /--write-tree|usage: git merge-tree/;

/** All three markers at line starts, in order. */
const CONFLICT_MARKERS = /^<{7} .*$[^]*?^={7}$[^]*?^>{7} .*$/m;

/** Why nothing (more) was shared, and what the user can do. All edits are still on disk. */
export class SyncFailure extends Error {
    constructor(
        readonly reason: string,
        readonly fix: string,
    ) {
        super(`${reason}. ${fix}`);
        this.name = "SyncFailure";
    }
}

export interface SyncReport {
    /** Ticket files this sync committed. */
    readonly committed: number;
    /** Commits that came from the remote. */
    readonly received: number;
    /** Commits that went to the remote. */
    readonly sent: number;
    /** What is wrong with each ticket file that was left out: broken, or with conflict markers. */
    readonly heldBack: readonly string[];
}

export interface TicketSyncOptions {
    /** See `SyncGit`. */
    readonly interactive: boolean;
    /** Starts every commit message, e.g. `[bob] `. */
    readonly messagePrefix?: string;
    readonly onStep?: () => void;
}

/** The remote branch that the checked out branch shares. */
interface SyncTarget {
    readonly localBranch: string;
    readonly remote: string;
    readonly branch: string;
    /** Where the fetched state of the branch is kept. */
    readonly trackingRef: string;
}

interface ChangedFile {
    readonly path: string;
    readonly untracked: boolean;
}

export class TicketSync {
    private readonly git: SyncGit;
    /** Relative to the repo root, with `/`; `""` when it is the repo root. */
    private readonly ticketsPath: string;
    private readonly messagePrefix: string;

    /** @throws SyncFailure when `ticketsDir` is not in a git repo. */
    constructor(ticketsDir: string, options: TicketSyncOptions) {
        const onStep = options.onStep ?? ((): void => undefined);
        // WHY physical: `_tickets` may be a symlink into the clone that has to be synced.
        const physicalDir = realpathSync(ticketsDir);
        const repoRoot = new SyncGit(physicalDir, options.interactive, onStep).line(["rev-parse", "--show-toplevel"]);
        if (repoRoot === undefined) {
            throw new SyncFailure(`${ticketsDir} is not in a git repo`, "Tickets are shared through git: put them in a clone");
        }
        this.git = new SyncGit(repoRoot, options.interactive, onStep);
        this.ticketsPath = relative(repoRoot, physicalDir);
        this.messagePrefix = options.messagePrefix ?? "";
    }

    /** @throws SyncFailure when the tickets could not be shared; commits made so far stay. */
    run(): SyncReport {
        let committed = 0;
        let received = 0;
        let obstacle = "";
        for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
            // Before the branch: a rebase detaches HEAD, and "check out a branch" would be the wrong advice.
            this.refuseUnfinishedOperation();
            const target = this.target();
            const commit = this.writingIndex(() => this.commitChangedTickets());
            committed += commit.committed;
            this.fetch(target);
            const head = this.commitAt("HEAD");
            const upstream = this.commitAt(target.trackingRef);
            // WHY after `head` is read: a fetch takes long enough to switch branches, and the commits of
            // another branch must not be pushed to this one's.
            if (this.checkedOutBranch() !== target.localBranch) {
                obstacle = `the checked out branch changed from '${target.localBranch}' during the sync`;
                continue;
            }
            this.refuseUnshareable(head, upstream, target);
            const merged = this.merge(head, upstream, target);
            if (merged !== head) {
                // `--no-overwrite-ignore`: by default git replaces a file that is in `.gitignore` without a word.
                const advanced = this.writingIndex(() =>
                    this.git.runRetryingOnLock([
                        "-c", "merge.autoStash=false", "merge", "--quiet", "--ff-only", "--no-overwrite-ignore", merged,
                    ]),
                );
                if (!advanced.ok) {
                    obstacle = [advanced.detail, ...commit.heldBack].join("; ");
                    continue;
                }
                received += this.countCommits(head, upstream);
            }
            if (merged === upstream) {
                return { committed, received, sent: 0, heldBack: commit.heldBack };
            }
            const sent = this.countCommits(upstream, merged);
            // WHY the exact commit, not the branch: only this one was checked for broken tickets.
            const push = this.git.run(["push", "--quiet", "--no-follow-tags", target.remote, `${merged}:${BRANCH_REF_PREFIX}${target.branch}`]);
            if (push.ok) {
                return { committed, received, sent, heldBack: commit.heldBack };
            }
            if (!PUSH_RACE.test(push.detail)) {
                throw this.remoteFailure("push to", target.remote, push.detail);
            }
            obstacle = push.detail;
        }
        throw new SyncFailure(
            `the shared tickets could not be brought in: ${obstacle}`,
            `Commit or undo the change git names in ${this.git.repoRoot}, then run \`ticket sync\``,
        );
    }

    /** @throws SyncFailure without a branch or a remote. */
    private target(): SyncTarget {
        const localBranch = this.checkedOutBranch();
        if (localBranch === undefined) {
            throw new SyncFailure(`${this.git.repoRoot} is not on a branch`, "Check out the branch that holds the shared tickets");
        }
        const remote = this.git.line(["config", `branch.${localBranch}.remote`]) ?? DEFAULT_REMOTE;
        if (this.git.line(["config", `remote.${remote}.url`]) === undefined) {
            throw new SyncFailure(
                `${this.git.repoRoot} has no git remote '${remote}' to share tickets through`,
                `Add it: git -C ${this.git.repoRoot} remote add ${remote} <url>`,
            );
        }
        const branch = (this.git.line(["config", `branch.${localBranch}.merge`]) ?? localBranch).replace(BRANCH_REF_PREFIX, "");
        return { localBranch, remote, branch, trackingRef: `refs/remotes/${remote}/${branch}` };
    }

    /** `undefined` for a detached HEAD. */
    private checkedOutBranch(): string | undefined {
        return this.git.line(["symbolic-ref", "--quiet", "--short", "HEAD"]);
    }

    /** WHY it names remote and branch: a plain `git pull` fails on a branch without an upstream, which a sync accepts. */
    private pullCommand({ remote, branch }: SyncTarget, options = ""): string {
        return `git -C ${this.git.repoRoot} pull --no-rebase ${options}${remote} ${branch}`;
    }

    /** WHY refused: during a merge git cannot commit single files, and the user's half-done work is theirs to finish. */
    private refuseUnfinishedOperation(): void {
        const gitDir = this.git.line(["rev-parse", "--absolute-git-dir"]) ?? "";
        for (const [file, operation] of UNFINISHED_OPERATIONS) {
            if (existsSync(join(gitDir, file))) {
                throw new SyncFailure(
                    `a git ${operation} is not finished in ${this.git.repoRoot}`,
                    `Finish it (fix the files, git add, git ${operation} --continue) or abort it (git ${operation} --abort), then run \`ticket sync\``,
                );
            }
        }
    }

    private writingIndex<T>(body: () => T): T {
        const gitDir = this.git.line(["rev-parse", "--absolute-git-dir"]);
        if (gitDir === undefined) {
            throw new SyncFailure(`git cannot find the git dir of ${this.git.repoRoot}`, "Check that clone");
        }
        const lock = IndexWriteLock.of(gitDir);
        if (!FileSystemError.guarding("write", lock.path, () => lock.lockWithin(LOCK_RETRY_DEADLINE_MS))) {
            throw new SyncFailure(`another ticket command holds ${lock.path}`, "Remove that file if none runs, then run `ticket sync`");
        }
        try {
            return body();
        } finally {
            lock.unlock();
        }
    }

    /**
     * Sets the index back to HEAD for each ticket file that on disk equals HEAD but not the index: a
     * leftover of two commits at once (see `IndexWriteLock`), which shows as changed with nothing to
     * commit. No file is touched, and every other staged change stays.
     */
    private healStaleIndex(): void {
        const staged = this.git.run([
            "diff", "--cached", "--name-only", "-z", "--no-renames", "--diff-filter=AMDT", "HEAD", "--", this.ticketsPath || ".",
        ]);
        const stale = TicketSync.nulSeparatedPaths(staged.stdout).filter((path) => this.isTicketPath(path) && this.isAsInHead(path));
        if (stale.length > 0) {
            // A failure shows below, as the files that stay changed.
            this.git.runRetryingOnLock(["reset", "--quiet", "--pathspec-from-file=-", "--pathspec-file-nul"], stale.join(NUL));
        }
    }

    /** Whether the disk holds what HEAD holds at `path`, "no file" included. */
    private isAsInHead(path: string): boolean {
        const inHead = this.git.line(["rev-parse", "--verify", "--quiet", `HEAD:${path}`]);
        if (!this.isOnDisk(path)) {
            return inHead === undefined;
        }
        return inHead !== undefined && this.git.line(["hash-object", "--", path]) === inHead;
    }

    /** Commits every changed ticket file that is sound; the others stay as they are, uncommitted. */
    private commitChangedTickets(): { readonly committed: number; readonly heldBack: readonly string[] } {
        this.healStaleIndex();
        const heldBack: string[] = [];
        const sound = this.changedTicketFiles().filter(({ path }) => {
            const problem = this.problemOnDisk(path);
            if (problem !== undefined) {
                heldBack.push(problem);
            }
            return problem === undefined;
        });
        if (sound.length === 0) {
            return { committed: 0, heldBack };
        }
        const fromStdin = ["--pathspec-from-file=-", "--pathspec-file-nul"];
        const untracked = sound.filter((file) => file.untracked);
        const subject = sound.length === 1 ? (sound[0] as ChangedFile).path : `${sound.length} ticket files`;
        const message = `${this.messagePrefix}ticket: sync ${subject}`;
        // `--only`: whatever else is staged stays staged, see `Git.commitOnlyFile`.
        const commit = Git.committingMarked(
            () =>
                untracked.length === 0
                    ? undefined
                    : this.git.runRetryingOnLock(["add", "--intent-to-add", ...fromStdin], TicketSync.nulSeparated(untracked)),
            () =>
                this.git.runRetryingOnLock(
                    ["commit", "--quiet", "--only", "-m", message, ...fromStdin],
                    TicketSync.nulSeparated(sound),
                ),
        );
        if (commit.ok) {
            return { committed: sound.length, heldBack };
        }
        // Someone's own `git` may have committed the same files first, or left the index stale.
        this.healStaleIndex();
        const stillChanged = new Set(this.changedTicketFiles().map((file) => file.path));
        if (!sound.some((file) => stillChanged.has(file.path))) {
            return { committed: 0, heldBack };
        }
        throw new SyncFailure(
            `the changed tickets could not be committed in ${this.git.repoRoot}: ${commit.detail}`,
            `See it: git -C ${this.git.repoRoot} status. Fix what git names, then run \`ticket sync\``,
        );
    }

    private changedTicketFiles(): readonly ChangedFile[] {
        const status = this.git.run([
            "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--", this.ticketsPath || ".",
        ]);
        if (!status.ok) {
            throw new SyncFailure(`git status failed in ${this.git.repoRoot}: ${status.detail}`, "Fix what git names, then run `ticket sync`");
        }
        const changed = TicketSync.nulSeparatedPaths(status.stdout)
            .map((entry) => ({
                path: entry.slice(STATUS_CODE_LENGTH + 1),
                untracked: entry.startsWith(UNTRACKED),
            }))
            .filter(({ path }) => this.isTicketPath(path));
        // WHY by path: a file that is in HEAD and on disk but not in the index has two lines, `D ` and
        // then `??`; the last one wins.
        return this.withoutNeverCommitted([...new Map(changed.map((file) => [file.path, file])).values()]);
    }

    /**
     * Drops files that were only staged (`git add`, `add -N`) and are gone from the disk again. WHY: git
     * reports them as changed, but there is nothing to commit, so every sync would fail on them.
     */
    private withoutNeverCommitted(changed: readonly ChangedFile[]): readonly ChangedFile[] {
        const gone = new Set(changed.map((file) => file.path).filter((path) => !this.isOnDisk(path)));
        if (gone.size === 0) {
            return changed;
        }
        const inHead = this.git.run(["ls-tree", "-r", "--name-only", "-z", "HEAD", "--", this.ticketsPath || "."]);
        const committed = new Set(TicketSync.nulSeparatedPaths(inHead.stdout));
        return changed.filter(({ path }) => !gone.has(path) || committed.has(path));
    }

    private isOnDisk(path: string): boolean {
        return lstatSync(join(this.git.repoRoot, path), { throwIfNoEntry: false }) !== undefined;
    }

    /** @throws SyncFailure when the remote cannot be read. */
    private fetch(target: SyncTarget): void {
        const refspec = `+${BRANCH_REF_PREFIX}${target.branch}:${target.trackingRef}`;
        const fetched = this.git.runRetryingOnLock(["fetch", "--quiet", "--no-tags", target.remote, refspec]);
        if (fetched.ok) {
            return;
        }
        if (REMOTE_BRANCH_MISSING.test(fetched.detail)) {
            throw new SyncFailure(
                `the branch '${target.branch}' is not on the remote '${target.remote}' yet`,
                `Push it once yourself: git -C ${this.git.repoRoot} push -u ${target.remote} ${target.branch}`,
            );
        }
        throw this.remoteFailure("fetch from", target.remote, fetched.detail);
    }

    private remoteFailure(action: string, remote: string, detail: string): SyncFailure {
        return new SyncFailure(
            `could not ${action} the git remote '${remote}' of ${this.git.repoRoot}: ${detail}`,
            "Your changes are safe on this machine. Check your network and your access to the repo, then run `ticket sync`",
        );
    }

    /**
     * Looks at what a push would publish, before anything is merged.
     *
     * @throws SyncFailure for a committed ticket that is broken, and for a commit with other files:
     *   those are for their author to review and push, a ticket tool MUST NOT publish them unasked.
     */
    private refuseUnshareable(head: string, upstream: string, target: SyncTarget): void {
        const diff = this.git.run(["diff", "--name-only", "-z", "--no-renames", `${upstream}...${head}`]);
        // WHY each commit too: a file that one commit adds and a later one removes is still published, in the history.
        const history = this.git.run([
            "log", "--no-merges", "--no-show-signature", "--format=", "--name-only", "-z", "--no-renames", `${upstream}..${head}`,
        ]);
        const failed = [diff, history].find((result) => !result.ok);
        if (failed !== undefined) {
            throw new SyncFailure(
                `git cannot compare ${this.git.repoRoot} with '${target.remote}/${target.branch}': ${failed.detail}`,
                "Check that it is a clone of the shared tickets repo",
            );
        }
        const outgoing = TicketSync.nulSeparatedPaths(diff.stdout);
        const published = new Set([...outgoing, ...TicketSync.nulSeparatedPaths(history.stdout)]);
        const foreign = [...published].filter((path) => !this.isPartOfStore(path));
        if (foreign.length > 0) {
            throw new SyncFailure(
                `commits in ${this.git.repoRoot} that are not on '${target.remote}/${target.branch}' change files that are not tickets: ` +
                    TicketSync.named(foreign),
                "Sync pushes tickets only. Push those commits yourself " +
                    `(${this.pullCommand(target)}, git push), then run \`ticket sync\``,
            );
        }
        const broken = outgoing.filter((path) => this.isTicketPath(path)).flatMap((path) => this.problemIn(head, path) ?? []);
        if (broken.length > 0) {
            throw new SyncFailure(
                `a commit holds a broken ticket file, so nothing was pushed: ${TicketSync.named(broken)}`,
                "Fix the file, then run `ticket sync`",
            );
        }
    }

    /**
     * The commit that holds both sides; `head` or `upstream` itself when it already does. Touches no file.
     *
     * @throws SyncFailure for a conflict.
     */
    private merge(head: string, upstream: string, target: SyncTarget): string {
        if (this.isAncestor(upstream, head)) {
            return head;
        }
        if (this.isAncestor(head, upstream)) {
            return upstream;
        }
        const tree = this.git.run(["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", head, upstream]);
        const [treeId = "", ...conflicts] = TicketSync.nulSeparatedPaths(tree.stdout);
        const mixedUp = treeId === "" ? [] : this.mixedUpTickets(head, upstream, treeId);
        if (mixedUp.length > 0) {
            throw new SyncFailure(
                `git would write an edit of a deleted ticket into another one: ${TicketSync.named(mixedUp)}`,
                `Your version is safe and committed. Merge by hand: ${this.pullCommand(target, "-X find-renames=100% ")}, ` +
                    "keep or delete the ticket git names, git add, git commit, then run `ticket sync`",
            );
        }
        const sameName = conflicts.find((path) => this.areDifferentTickets(head, upstream, path));
        if (sameName !== undefined) {
            throw new SyncFailure(
                `you and someone else each created a ticket with the file name ${sameName}`,
                `Rename yours: git -C ${this.git.repoRoot} mv '${sameName}' '<new name>.md', then run \`ticket sync\``,
            );
        }
        if (tree.status === MERGE_TREE_CONFLICT_EXIT_CODE && conflicts.length > 0) {
            throw new SyncFailure(
                `you and someone else changed the same lines of ${TicketSync.named(conflicts)}`,
                `Your version is safe and committed. Merge by hand: ${this.pullCommand(target)}, ` +
                    "fix the files, git add, git commit, then run `ticket sync`",
            );
        }
        if (!tree.ok) {
            throw UNKNOWN_MERGE_TREE.test(tree.detail)
                ? new SyncFailure("this git is too old to merge tickets", "Install git 2.38 or newer")
                : new SyncFailure(`git could not merge the shared tickets: ${tree.detail}`, `Look at ${this.git.repoRoot}`);
        }
        const message = `${this.messagePrefix}ticket: merge ${target.remote}/${target.branch}`;
        const commit = this.git.run(["commit-tree", treeId, "-p", head, "-p", upstream, "-m", message]);
        if (!commit.ok) {
            throw new SyncFailure(`git could not commit the merge: ${commit.detail}`, "Fix what git names, then run `ticket sync`");
        }
        return commit.stdout.trim();
    }

    /**
     * New tickets of one side into which the merge wrote the other side's edit of a DIFFERENT ticket.
     * WHY it happens: tickets look alike, so when a side deleted one and added another, git's rename
     * detection may take the new one for the old one. A moved ticket keeps its `id`, so it is not that.
     * WHY-NOT a merge without rename detection: `merge-tree` has no such option in git 2.38.
     */
    private mixedUpTickets(head: string, upstream: string, mergedTree: string): readonly string[] {
        const base = this.git.line(["merge-base", head, upstream]);
        if (base === undefined) {
            return [];
        }
        return [head, upstream].flatMap((side) => {
            const changedByMerge = new Set(this.changedTicketPaths("M", side, mergedTree));
            const other = side === head ? upstream : head;
            // A file that both sides have is an ordinary merge of that file.
            const onlyHere = new Set(this.changedTicketPaths("D", side, other));
            const suspects = this.changedTicketPaths("A", base, side).filter((path) => changedByMerge.has(path) && onlyHere.has(path));
            if (suspects.length === 0) {
                return [];
            }
            const idsBefore = new Set(this.changedTicketPaths("D", base, side).map((path) => this.idIn(base, path)));
            return suspects.filter((path) => !idsBefore.has(this.idIn(side, path)));
        });
    }

    /** The ticket files added (`A`), deleted (`D`) or modified (`M`) between two commits or trees. */
    private changedTicketPaths(change: "A" | "D" | "M", from: string, to: string): readonly string[] {
        const files = this.git.run(["diff", "--name-only", "-z", "--no-renames", `--diff-filter=${change}`, from, to]);
        return TicketSync.nulSeparatedPaths(files.stdout).filter((path) => this.isTicketPath(path));
    }

    /** Whether both commits have a ticket at `path`, with different ids: the file name comes from the title. */
    private areDifferentTickets(head: string, upstream: string, path: string): boolean {
        const [mine, theirs] = [this.idIn(head, path), this.idIn(upstream, path)];
        return this.isTicketPath(path) && mine !== "" && theirs !== "" && mine !== theirs;
    }

    /** `""` when the commit has no such ticket. */
    private idIn(commit: string, path: string): string {
        return Ticket.parse(path, this.git.run(["show", `${commit}:${path}`]).stdout).id;
    }

    private isAncestor(ancestor: string, descendant: string): boolean {
        return this.git.run(["merge-base", "--is-ancestor", ancestor, descendant]).ok;
    }

    private commitAt(ref: string): string {
        const commit = this.git.line(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
        if (commit === undefined) {
            throw new SyncFailure(`${this.git.repoRoot} has no commit at ${ref}`, "Check that it is a clone of the shared tickets repo");
        }
        return commit;
    }

    private countCommits(from: string, to: string): number {
        return Number(this.git.line(["rev-list", "--count", `${from}..${to}`]) ?? 0);
    }

    private problemOnDisk(path: string): string | undefined {
        const absolutePath = join(this.git.repoRoot, path);
        if (!this.isOnDisk(path)) {
            return undefined; // Deleted or moved: that is a change to share.
        }
        try {
            return TicketSync.problemWith(absolutePath, readFileSync(absolutePath, "utf8"));
        } catch (error) {
            return `${absolutePath} cannot be read (${(error as NodeJS.ErrnoException).code ?? String(error)})`;
        }
    }

    private problemIn(commit: string, path: string): string | undefined {
        // Git stores a symlinked ticket as the path it points to, which is no ticket text.
        if (this.git.run(["ls-tree", commit, "--", path]).stdout.startsWith(SYMLINK_MODE)) {
            return undefined;
        }
        const file = this.git.run(["show", `${commit}:${path}`]);
        // A path that the commit deleted has no content to judge.
        return file.ok ? TicketSync.problemWith(join(this.git.repoRoot, path), file.stdout) : undefined;
    }

    /** Why a file must not reach other people: one broken ticket fails every list command of theirs. */
    private static problemWith(path: string, text: string): string | undefined {
        if (CONFLICT_MARKERS.test(text)) {
            return `${path} has git conflict markers (if they are meant as text, indent them)`;
        }
        try {
            TicketStore.parsed(path, text);
            return undefined;
        } catch (error) {
            if (error instanceof CorruptTicketFileError) {
                return error.message;
            }
            throw error;
        }
    }

    private isTicketPath(path: string): boolean {
        const inTicketsDir = this.pathInTicketsDir(path);
        return inTicketsDir !== undefined && TicketStore.isTicketPath(inTicketsDir);
    }

    private isPartOfStore(path: string): boolean {
        return this.pathInTicketsDir(path) !== undefined || path === join(dirname(this.ticketsPath), TICKET_CONFIG_RELATIVE_PATH);
    }

    private pathInTicketsDir(path: string): string | undefined {
        const prefix = this.ticketsPath === "" ? "" : `${this.ticketsPath}/`;
        return path.startsWith(prefix) ? path.slice(prefix.length) : undefined;
    }

    private static nulSeparatedPaths(output: string): readonly string[] {
        return output.split(NUL).filter((path) => path !== "");
    }

    private static nulSeparated(files: readonly ChangedFile[]): string {
        return files.map((file) => file.path).join(NUL);
    }

    private static named(paths: readonly string[]): string {
        const rest = paths.length - MAX_NAMED_PATHS;
        return paths.slice(0, MAX_NAMED_PATHS).join(", ") + (rest > 0 ? ` and ${rest} more` : "");
    }
}
