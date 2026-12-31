import { readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";

import { BlockingPause } from "./blocking-pause.js";

const POLL_MS = 100;

interface LockHolder {
    readonly pid: number;
    readonly host: string;
}

/** `abandoned`: the file is there, and its holder is dead. */
type LockState = "free" | "held" | "abandoned";

/** A lock file that names its holder, so that the lock of a dead process is taken over. */
export class FileLock {
    /** @param expiryMs a lock nobody touched for this long is dead. */
    constructor(
        readonly path: string,
        private readonly expiryMs: number,
    ) {}

    /**
     * Takes the lock, also from a holder that is dead. WHY-NOT atomic for a dead one: two takers at
     * the same instant may both get it; every user of this class heals from that (for the index
     * lock: the next sync).
     */
    tryLock(): boolean {
        // WHY not also when it is free: that would remove a lock taken since the look.
        if (this.state() === "abandoned") {
            rmSync(this.path, { force: true });
        }
        try {
            const holder: LockHolder = { pid: process.pid, host: hostname() };
            writeFileSync(this.path, JSON.stringify(holder), { flag: "wx" });
            return true;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "EEXIST") {
                return false;
            }
            throw error;
        }
    }

    /** `tryLock` until it works or `waitMs` passed. */
    lockWithin(waitMs: number): boolean {
        const deadline = Date.now() + waitMs;
        while (!this.tryLock()) {
            if (Date.now() >= deadline) {
                return false;
            }
            BlockingPause.for(POLL_MS);
        }
        return true;
    }

    /** Shows other processes that the holder of the lock is alive. */
    touch(): void {
        const now = new Date();
        try {
            utimesSync(this.path, now, now);
        } catch {
            // The lock was taken over; the holder goes on, see `tryLock`.
        }
    }

    unlock(): void {
        const holder = this.holder();
        if (holder?.pid === process.pid && holder.host === hostname()) {
            rmSync(this.path, { force: true });
        }
    }

    /** Whether a living process holds the lock. */
    isLocked(): boolean {
        return this.state() === "held";
    }

    private state(): LockState {
        const touchedMs = statSync(this.path, { throwIfNoEntry: false })?.mtimeMs;
        if (touchedMs === undefined) {
            return "free";
        }
        if (Math.abs(Date.now() - touchedMs) > this.expiryMs) {
            return "abandoned";
        }
        const holder = this.holder();
        // A process id says nothing about another machine or container; there only the age counts.
        // No holder: the file is being written right now.
        if (holder === undefined || holder.host !== hostname() || FileLock.isAlive(holder.pid)) {
            return "held";
        }
        // WHY read again: it may have unlocked and exited since the first read, and another may hold the lock now.
        return this.holder()?.pid === holder.pid ? "abandoned" : "held";
    }

    /** `undefined` for a file that is absent or not (yet) whole. */
    private holder(): LockHolder | undefined {
        try {
            const holder = JSON.parse(readFileSync(this.path, "utf8")) as Partial<LockHolder> | null;
            return typeof holder?.pid === "number" && typeof holder.host === "string"
                ? { pid: holder.pid, host: holder.host }
                : undefined;
        } catch {
            return undefined;
        }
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
}
