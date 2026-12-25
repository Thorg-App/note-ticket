/**
 * Where tickets live and how they are enumerated, read and written.
 */

import {
    appendFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    realpathSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import { CreatedFromDir } from "./created-from-dir.js";
import { FileSystemError } from "./file-system-error.js";
import { Git } from "./git.js";
import { Ticket } from "./ticket.js";
import { TicketConfig, type TicketsRepoRedirect } from "./ticket-config.js";
import { TicketStoreRules } from "./ticket-store-rules.js";
import { MissingFrontmatterBlockError, MissingTicketIdError } from "./ticket-file-error.js";

const TICKETS_DIR_NAME = "_tickets";
const TICKET_FILE_EXTENSION = ".md";
const FILE_ENCODING = "utf8";

/** Sibling scratch name used by `save`; deliberately not a `.md` suffix. */
const TEMP_FILE_SUFFIX = ".tmp";

export type TicketsDirResolution =
    | {
          readonly kind: "resolved";
          readonly path: string;
          /** The shared-store config file that chose `path`; absent when the git root did. */
          readonly sharedStoreConfig?: string;
          /** The config that sent the caller to a tickets repo (`tickets_repo`); absent when none did. */
          readonly redirect?: TicketsRepoRedirect;
      }
    | { readonly kind: "no-git-repo" };

/**
 * Resolves the tickets directory, so commands work from any subdirectory:
 *
 * 1. What the config of the TOPMOST ancestor (`cwd` included) says — see `TicketConfig`:
 *    its own `_tickets`, or the one of the tickets repo it names.
 * 2. Otherwise the `_tickets` of the tickets repo the user's global config names.
 * 3. Otherwise `<git-repo-root>/_tickets`.
 *
 * For 1 and 2 `cwd` need not be in a git repo: the config decides.
 *
 * WHY-NOT an env override: one tree means one ticket store. A `TICKETS_DIR` variable
 * existed and was removed — an exported override silently redirected every command in
 * that shell, including ones run against a DIFFERENT repo, and it bought nothing a
 * checkout of the intended repo does not. The shared-store config is not that: it is a
 * file IN the tree, so it applies exactly to the directories below it and nowhere else.
 */
export class TicketsDirectory {
    /**
     * @throws TicketConfigError / FileSystemError for a shared-store config that cannot be read
     *   or understood — never silently skipped, see `TicketConfig`.
     */
    static resolve(cwd: string = process.cwd()): TicketsDirResolution {
        const choice = TicketConfig.storeChoice(cwd);
        if (choice?.kind === "shared-store") {
            return {
                kind: "resolved",
                path: join(choice.folder, TICKETS_DIR_NAME),
                sharedStoreConfig: choice.configPath,
            };
        }
        if (choice?.kind === "tickets-repo") {
            return { kind: "resolved", path: join(choice.repo, TICKETS_DIR_NAME), redirect: choice.redirect };
        }
        const repoRoot = Git.repoRoot(cwd);
        if (repoRoot === undefined) {
            return { kind: "no-git-repo" };
        }
        return { kind: "resolved", path: join(repoRoot, TICKETS_DIR_NAME) };
    }
}

/**
 * Byte-wise path ordering.
 *
 * WHY-NOT `String` comparison: JS compares UTF-16 code units, so an astral
 * character sorts before U+FFFF-range ones — the opposite of `LC_ALL=C sort`,
 * which the enumeration order is contractually defined by.
 */
class PathOrder {
    static compare(left: string, right: string): number {
        return Buffer.compare(Buffer.from(left, "utf8"), Buffer.from(right, "utf8"));
    }
}

/** The ticket was changed, moved or deleted after this store read it; saving would undo that. It is not written. */
export class TicketChangedMeanwhileError extends Error {
    constructor(
        readonly ticketId: string,
        readonly path: string,
    ) {
        super(
            `ticket ${ticketId} was changed, moved or deleted after it was read, e.g. by a sync, ` +
                `so the change to it was not saved (${path})`,
        );
        // WHY spelled out rather than `new.target.name`: the bundler renames classes.
        this.name = "TicketChangedMeanwhileError";
    }
}

/** A ticket file with its modification time, the pair `loadRecent` orders by. */
interface TimestampedFile {
    readonly path: string;
    /** Nanoseconds, so files written in the same millisecond still order correctly. */
    readonly modifiedAt: bigint;
}

/**
 * Reads and writes tickets under one directory.
 *
 * `collectFiles` is the single source of truth for "what is a ticket file":
 * every `.md` file at any depth, symlinks followed, hidden *directories* pruned
 * whole (`.obsidian`, `.trash`, `.git`), hidden *files* included, in byte-wise
 * path order.
 */
export class TicketStore {
    private changed = false;
    /** Path -> the text this object last read from or wrote to it; what `save` expects to replace. */
    private readonly knownTexts = new Map<string, string>();

    /** @param redirect the config that sent the caller to this store; `undefined` when none did. */
    constructor(
        readonly ticketsDir: string,
        private readonly redirect?: TicketsRepoRedirect,
    ) {}

    static at(resolution: Extract<TicketsDirResolution, { kind: "resolved" }>): TicketStore {
        return new TicketStore(resolution.path, resolution.redirect);
    }

    /** The directory holding the tickets directory (for a resolved store: the shared-store config's directory, the tickets repo or the git root). */
    get storeRoot(): string {
        return dirname(resolve(this.ticketsDir));
    }

    /**
     * What the repo dirs in recorded commit entries (`promote`) are relative to. WHY not always
     * the store root: a folder that redirects to a tickets repo holds the code repos, that repo does not.
     */
    get commitEntriesRoot(): string {
        return this.redirect?.scope === "folder" ? this.redirect.folder : this.storeRoot;
    }

    /** The `created_from_dir` of a ticket created from `cwd`; `""` writes no such line. */
    createdFromDir(cwd: string): string {
        return this.redirect?.scope === "global"
            ? CreatedFromDir.inGitRepo(cwd)
            : CreatedFromDir.of(this.commitEntriesRoot, cwd);
    }

    /** Whether a `tickets_repo` config chose this store. */
    get isInTicketsRepo(): boolean {
        return this.redirect !== undefined;
    }

    /** Whether this object wrote a ticket, or was told that one was written (`recordChange`). */
    get hasChanges(): boolean {
        return this.changed;
    }

    /** A ticket file was changed by something else, e.g. the user's editor. */
    recordChange(): void {
        this.changed = true;
    }

    exists(): boolean {
        return TicketStore.isDirectory(this.ticketsDir);
    }

    ensureDir(): void {
        FileSystemError.guarding("create directory", this.ticketsDir, () => {
            mkdirSync(this.ticketsDir, { recursive: true });
        });
    }

    /** Absolute-or-as-given paths of every ticket file, deterministically ordered. */
    collectFiles(): readonly string[] {
        if (!this.exists()) {
            return [];
        }
        const files: string[] = [];
        this.collectInto(this.ticketsDir, files, new Set<string>());
        return files.sort(PathOrder.compare);
    }

    /** Throws a `CorruptTicketFileError` for a file that is not a ticket — see that class. */
    load(path: string): Ticket {
        const text = FileSystemError.guarding("read", path, () => readFileSync(path, FILE_ENCODING));
        this.knownTexts.set(path, text);
        return TicketStore.parsed(path, text);
    }

    /** `load` for text that is already read; `path` names it in the error. */
    static parsed(path: string, text: string): Ticket {
        const ticket = Ticket.parse(path, text);
        // Order matters: no block at all is a DIFFERENT failure from a block without an
        // `id`, and only the second may name the `id` field.
        if (!ticket.document.hasFrontmatterBlock()) {
            throw new MissingFrontmatterBlockError(path, text);
        }
        if (ticket.id === "") {
            throw new MissingTicketIdError(path);
        }
        return ticket;
    }

    /** Every ticket file parsed, in `collectFiles` order. */
    loadAll(): readonly Ticket[] {
        return this.collectFiles().map((path) => this.load(path));
    }

    /**
     * The `maxFiles` most recently modified ticket files, newest first.
     *
     * Mirrors bash `cmd_closed`'s `ls -t "${TICKET_FILES[@]}" | head -n 100`: the cap is on
     * FILES SCANNED, applied before any filtering, so an old closed ticket behind 100 newer
     * files is invisible to `closed` no matter what `--limit` says. Verified against ./ticket.
     *
     * Files that cannot be stat'ed (removed mid-run, broken permissions) are dropped, as
     * `ls -t 2>/dev/null` drops them. A symlinked ticket is ordered by the LINK's own mtime
     * — see `modifiedAtOrUndefined`.
     */
    loadRecent(maxFiles: number): readonly Ticket[] {
        const stamped: TimestampedFile[] = [];
        for (const path of this.collectFiles()) {
            const modifiedAt = TicketStore.modifiedAtOrUndefined(path);
            if (modifiedAt !== undefined) {
                stamped.push({ path, modifiedAt });
            }
        }
        return stamped
            .sort(TicketStore.byRecency)
            .slice(0, maxFiles)
            .map((file) => this.load(file.path));
    }

    /**
     * When the ticket's text last changed, in ms since the epoch; 0 when it cannot be read any more.
     *
     * WHY not `modifiedAtOrUndefined`: that is a symlink's own time, which `add-note` leaves alone.
     */
    modifiedMs(ticket: Ticket): number {
        try {
            return statSync(ticket.path).mtimeMs;
        } catch {
            return 0;
        }
    }

    /**
     * Newest first, ties broken by ascending byte-wise path — GNU `ls -t`'s ordering.
     *
     * WHY nanoseconds: `ls -t` compares the full `st_mtim`, and `statSync().mtimeMs` is
     * truncated to milliseconds, which would reorder files written in the same millisecond.
     * WHY byte-wise for ties: `ls` breaks them with `strcoll`, i.e. the caller's locale;
     * byte-wise matches it under `LC_ALL=C` and is the ordering the rest of this class uses.
     */
    private static byRecency(left: TimestampedFile, right: TimestampedFile): number {
        if (left.modifiedAt !== right.modifiedAt) {
            return left.modifiedAt > right.modifiedAt ? -1 : 1;
        }
        return PathOrder.compare(left.path, right.path);
    }

    /**
     * Write a ticket back, replacing the file atomically.
     *
     * WHY write-then-rename: a truncating in-place write loses the ticket if the disk
     * fills or the process dies mid-write, and lets a concurrent read see a partial
     * file. Bash gets this right via `_sed_i` (`sed … > tmp && mv tmp file`), so an
     * in-place write would be a durability REGRESSION on the path every mutation
     * command takes.
     * WHY the temp name does not end in `.md`: a leftover temp file from a crash would
     * otherwise be enumerated as a ticket by `collectFiles`.
     *
     * @throws TicketChangedMeanwhileError in a store with `sync_ticket_changes`, when the file is
     *   no longer what this object read: a sync writes other people's edits into it at any moment,
     *   and the next sync would share their loss. Between this check and the rename a tiny gap stays.
     */
    save(ticket: Ticket): void {
        this.refuseIfChangedMeanwhile(ticket);
        const tempPath = `${ticket.path}${TEMP_FILE_SUFFIX}.${process.pid}`;
        // The reported path is the TICKET's, not the scratch file's: the scratch name is an
        // implementation detail of this method and means nothing to whoever has to fix the
        // permissions.
        FileSystemError.guarding("write", ticket.path, () => {
            try {
                writeFileSync(tempPath, ticket.text(), FILE_ENCODING);
                renameSync(tempPath, ticket.path);
            } catch (error) {
                TicketStore.discardScratch(tempPath);
                throw error;
            }
        });
        this.knownTexts.set(ticket.path, ticket.text());
        this.recordChange();
    }

    /** `save` for a ticket that replaces no file, also when this object once read one with that name. */
    saveNew(ticket: Ticket): void {
        this.knownTexts.delete(ticket.path);
        this.save(ticket);
    }

    private refuseIfChangedMeanwhile(ticket: Ticket): void {
        const known = this.knownTexts.get(ticket.path);
        if (known === undefined || known === TicketStore.textOrUndefined(ticket.path)) {
            return;
        }
        // Read last: only a file that did change needs the rule.
        if (TicketStoreRules.forStoreRoot(this.storeRoot).syncTicketChanges) {
            throw new TicketChangedMeanwhileError(ticket.id, ticket.path);
        }
    }

    private static textOrUndefined(path: string): string | undefined {
        try {
            return readFileSync(path, FILE_ENCODING);
        } catch {
            return undefined;
        }
    }

    /**
     * Append text to a ticket file, bash `printf … >> "$file"`.
     *
     * WHY-NOT `save` with the text already concatenated onto the document: `save` replaces the
     * file by renaming a new one over it, which turns a SYMLINKED ticket (a shape this repo
     * supports and enumerates) into a regular file and detaches every other name for it. bash
     * appended through the link. Rewriting also means re-serializing bytes nobody asked to
     * change, so a file whose frontmatter block the parser normalizes at all would be edited by
     * a command that is documented to touch only the end of the file.
     * WHY-NOT the write-then-rename durability `save` argues for: that protects a TRUNCATING
     * write, which loses the whole ticket if it fails halfway. An append cannot lose what is
     * already there.
     */
    appendTo(ticket: Ticket, text: string): void {
        FileSystemError.guarding("append to", ticket.path, () => {
            appendFileSync(ticket.path, text, FILE_ENCODING);
        });
        this.recordChange();
    }

    /**
     * Best-effort scratch cleanup. WHY the failure is swallowed: the caller must see the
     * ORIGINAL write error, and a cleanup that cannot run leaves only a stray non-`.md`
     * file, which nothing else in the system looks at.
     */
    private static discardScratch(path: string): void {
        try {
            rmSync(path, { force: true, recursive: true });
        } catch {
            /* intentionally ignored — see doc comment */
        }
    }

    /** Path a newly created ticket takes: always the top level of the tickets dir. */
    pathForNewTicket(filename: string): string {
        return join(this.ticketsDir, filename);
    }

    /**
     * "Is this name taken at the top level?" — for ANY kind of entry, not just a regular file.
     *
     * DIVERGENCE (deliberate, #12 in docs-internal/migration-to-ts-high-level.md): bash asked `[[ -f ]]`, which
     * is false for a DIRECTORY, so a `_tickets/<slug>.md/` directory made `create` redirect
     * into it and die with `Is a directory` at exit 1. Treating the name as taken picks
     * `<slug>-1.md` and the create succeeds.
     */
    topLevelFileExists(filename: string): boolean {
        return existsSync(this.pathForNewTicket(filename));
    }

    /**
     * WHY the ancestor set and not a global visited set: symlinks are followed, so the
     * same real directory can legitimately be reachable by two paths and must be listed
     * under both (as `find -L` does). Only a link back into the current descent is a
     * loop, and that is what has to be cut.
     */
    private collectInto(dir: string, files: string[], ancestorRealPaths: Set<string>): void {
        const realDir = TicketStore.realPathOrUndefined(dir);
        if (realDir === undefined || ancestorRealPaths.has(realDir)) {
            return;
        }
        const descent = new Set([...ancestorRealPaths, realDir]);
        const names = FileSystemError.guarding("list", dir, () => readdirSync(dir));
        for (const name of names) {
            const path = join(dir, name);
            if (TicketStore.isDirectory(path)) {
                // Hidden DIRECTORY: prune the whole subtree (.obsidian, .trash, .git).
                // Hidden FILES are tickets, so the test is on directories only.
                if (!name.startsWith(".")) {
                    this.collectInto(path, files, descent);
                }
            } else if (name.endsWith(TICKET_FILE_EXTENSION) && TicketStore.isFile(path)) {
                files.push(path);
            }
        }
    }

    /** Whether a path below a tickets directory names a ticket file: `collectFiles`' rule, without the file system. */
    static isTicketPath(pathInTicketsDir: string): boolean {
        const folders = pathInTicketsDir.split("/").slice(0, -1);
        return pathInTicketsDir.endsWith(TICKET_FILE_EXTENSION) && !folders.some((name) => name.startsWith("."));
    }

    /** Symlinks are followed; dangling ones answer false rather than throwing. */
    private static isDirectory(path: string): boolean {
        return TicketStore.statOrUndefined(path)?.isDirectory() ?? false;
    }

    private static isFile(path: string): boolean {
        return TicketStore.statOrUndefined(path)?.isFile() ?? false;
    }

    private static statOrUndefined(path: string): ReturnType<typeof statSync> | undefined {
        try {
            return statSync(path);
        } catch {
            return undefined;
        }
    }

    /**
     * Modification time in nanoseconds, or undefined when the file cannot be stat'ed.
     *
     * WHY `lstatSync`: GNU `ls -t` does not dereference a symlink given as an operand (it
     * has no `-L`/`-H` here), so bash `closed` orders a symlinked ticket by the LINK's own
     * mtime, not the target's. Verified against ./ticket: a link stamped 2030 pointing at a
     * file stamped 2020 sorts FIRST in bash. Following the link here would reorder the
     * listing for the symlinked layout README documents as supported.
     */
    private static modifiedAtOrUndefined(path: string): bigint | undefined {
        try {
            return lstatSync(path, { bigint: true }).mtimeNs;
        } catch {
            return undefined;
        }
    }

    private static realPathOrUndefined(path: string): string | undefined {
        try {
            return realpathSync(path);
        } catch {
            return undefined;
        }
    }
}
