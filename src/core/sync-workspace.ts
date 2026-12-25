/**
 * The files through which the syncs of one checkout, and the commands that start them, know of
 * each other: `<git dir>/ticket-sync/`. Plain files and no git call, because every command reads them.
 */

import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";

import { FileSystemError } from "./file-system-error.js";

/** After this long without a sync, any command starts one, to bring in what others changed. */
export const SYNC_INTERVAL_MS = 2 * 60_000;

/**
 * A lock nobody touched for this long is dead. WHY longer than any single step of a sync (a git
 * call and its lock retry): the holder touches it only between steps.
 */
const LOCK_EXPIRY_MS = 10 * 60_000;

const DIRECTORY_NAME = "ticket-sync";
const GIT_ENTRY = ".git";
const GIT_FILE_POINTER = /^gitdir: (.*)$/m;

/** What is known about past syncs. */
export interface SyncState {
    readonly lastAttemptMs: number;
    /** The last sync that shared everything; absent before the first. */
    readonly lastSuccessMs?: number;
    /** Why the last sync did not share everything, and the fix, as sentences for the user. */
    readonly problem?: string;
}

const NEVER_SYNCED: SyncState = { lastAttemptMs: 0 };

interface LockHolder {
    readonly pid: number;
    readonly host: string;
}

export class SyncWorkspace {
    readonly lockPath: string;
    private readonly requestPath: string;
    private readonly statePath: string;

    private constructor(readonly directory: string) {
        this.lockPath = join(directory, "lock");
        this.requestPath = join(directory, "requested");
        this.statePath = join(directory, "state.json");
    }

    /**
     * The workspace of the git checkout that physically holds `ticketsDir`; `undefined` when none does.
     *
     * @throws FileSystemError when the OS refuses to read a directory on the way.
     */
    static of(ticketsDir: string): SyncWorkspace | undefined {
        return FileSystemError.guarding("read", ticketsDir, () => SyncWorkspace.above(ticketsDir));
    }

    private static above(ticketsDir: string): SyncWorkspace | undefined {
        let directory = realpathSync(ticketsDir);
        for (;;) {
            const gitDir = SyncWorkspace.gitDirIn(directory);
            if (gitDir !== undefined) {
                return new SyncWorkspace(join(gitDir, DIRECTORY_NAME));
            }
            const parent = dirname(directory);
            if (parent === directory) {
                return undefined;
            }
            directory = parent;
        }
    }

    state(): SyncState {
        const state = SyncWorkspace.json(this.statePath) as Partial<SyncState> | undefined;
        return typeof state?.lastAttemptMs === "number" ? { ...state, lastAttemptMs: state.lastAttemptMs } : NEVER_SYNCED;
    }

    /** @throws FileSystemError when the OS refuses, as every writing method here does. */
    saveState(state: SyncState): void {
        this.writing(this.statePath, () => {
            // Write-then-rename: a command may read it at any moment.
            const scratch = `${this.statePath}.${process.pid}`;
            writeFileSync(scratch, JSON.stringify(state));
            renameSync(scratch, this.statePath);
        });
    }

    /** Whether a command should start a sync although it changed nothing. */
    isDue(nowMs: number): boolean {
        // `abs`: a last attempt in the future (the clock was set back) is no reason to wait.
        return this.isRequested() || Math.abs(nowMs - this.state().lastAttemptMs) > SYNC_INTERVAL_MS;
    }

    /**
     * Asks for a sync of everything that is on disk now. Whoever holds the lock looks for a request
     * AFTER releasing it, so a request made while the lock is held is never missed.
     */
    requestSync(): void {
        this.writing(this.requestPath, () => writeFileSync(this.requestPath, ""));
    }

    isRequested(): boolean {
        return this.requestedAtMs() !== undefined;
    }

    requestedAtMs(): number | undefined {
        return SyncWorkspace.modifiedMs(this.requestPath);
    }

    clearRequest(): void {
        rmSync(this.requestPath, { force: true });
    }

    /**
     * Takes the lock, also from a holder that is dead. Two syncs that both took a dead lock at the
     * same instant do no harm: git's own locks keep their steps apart, and the slower one starts over.
     */
    tryLock(): boolean {
        return this.writing(this.lockPath, () => {
            if (!this.isLocked()) {
                rmSync(this.lockPath, { force: true });
            }
            try {
                const holder: LockHolder = { pid: process.pid, host: hostname() };
                writeFileSync(this.lockPath, JSON.stringify(holder), { flag: "wx" });
                return true;
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code === "EEXIST") {
                    return false;
                }
                throw error;
            }
        });
    }

    /** Shows other processes that the holder of the lock is alive. */
    touchLock(): void {
        const now = new Date();
        try {
            utimesSync(this.lockPath, now, now);
        } catch {
            // The lock was taken over; the sync goes on, see `tryLock`.
        }
    }

    unlock(): void {
        const holder = this.lockHolder();
        if (holder?.pid === process.pid && holder.host === hostname()) {
            rmSync(this.lockPath, { force: true });
        }
    }

    /** Whether a living sync holds the lock. */
    isLocked(): boolean {
        const touchedMs = SyncWorkspace.modifiedMs(this.lockPath);
        if (touchedMs === undefined || Math.abs(Date.now() - touchedMs) > LOCK_EXPIRY_MS) {
            return false;
        }
        const holder = this.lockHolder();
        // A process id says nothing about another machine or container; there only the age counts.
        // No holder: the file is being written right now.
        return holder === undefined || holder.host !== hostname() || SyncWorkspace.isAlive(holder.pid);
    }

    private lockHolder(): LockHolder | undefined {
        const holder = SyncWorkspace.json(this.lockPath) as Partial<LockHolder> | undefined;
        return typeof holder?.pid === "number" && typeof holder.host === "string"
            ? { pid: holder.pid, host: holder.host }
            : undefined;
    }

    private static isAlive(pid: number): boolean {
        try {
            process.kill(pid, 0);
            return true;
        } catch (error) {
            // EPERM: it exists and belongs to another user.
            return (error as NodeJS.ErrnoException).code === "EPERM";
        }
    }

    private writing<T>(path: string, body: () => T): T {
        return FileSystemError.guarding("write", path, () => {
            // WHY not `recursive`: a checkout deleted during a sync must not come back as an empty shell.
            if (!existsSync(this.directory)) {
                SyncWorkspace.createdBySomeone(this.directory);
            }
            return body();
        });
    }

    private static createdBySomeone(directory: string): void {
        try {
            mkdirSync(directory);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
                throw error;
            }
        }
    }

    /** `<directory>/.git`, or where that file points in a worktree or submodule. */
    private static gitDirIn(directory: string): string | undefined {
        const entry = join(directory, GIT_ENTRY);
        const stats = statSync(entry, { throwIfNoEntry: false });
        if (stats === undefined || stats.isDirectory()) {
            return stats === undefined ? undefined : entry;
        }
        const target = GIT_FILE_POINTER.exec(readFileSync(entry, "utf8"))?.[1];
        return target === undefined ? undefined : resolve(directory, target);
    }

    private static modifiedMs(path: string): number | undefined {
        return FileSystemError.guarding("read", path, () => statSync(path, { throwIfNoEntry: false })?.mtimeMs);
    }

    /** `undefined` for a file that is absent or not (yet) JSON. */
    private static json(path: string): unknown {
        try {
            return JSON.parse(readFileSync(path, "utf8")) ?? undefined;
        } catch {
            return undefined;
        }
    }
}
