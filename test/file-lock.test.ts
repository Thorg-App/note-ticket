import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

import { FileLock } from "../src/core/file-lock.js";

const TAKERS = 8;
const HAMMER_MS = 2_000;

interface Shared {
    readonly lockPath: string;
    /** How many takers hold the lock right now. */
    readonly holders: Int32Array;
}

/** Takes and releases the lock without a pause; counts the takes that found another holder. */
function hammer({ lockPath, holders }: Shared): number {
    const lock = new FileLock(lockPath, 60_000);
    const end = Date.now() + HAMMER_MS;
    let overlaps = 0;
    while (Date.now() < end) {
        if (!lock.tryLock()) {
            continue;
        }
        overlaps += Atomics.add(holders, 0, 1) === 0 ? 0 : 1;
        for (let spin = 0; spin < 1_000; spin += 1) {
            Atomics.load(holders, 0);
        }
        Atomics.sub(holders, 0, 1);
        lock.unlock();
    }
    return overlaps;
}

if (!isMainThread) {
    parentPort?.postMessage(hammer(workerData as Shared));
} else {
    describe("GIVEN many takers of one file lock", () => {
        it("WHEN they take and release it at once THEN only one holds it at a time", async () => {
            const directory = fs.mkdtempSync(path.join(os.tmpdir(), "file-lock-"));
            const shared: Shared = { lockPath: path.join(directory, "lock"), holders: new Int32Array(new SharedArrayBuffer(4)) };
            const overlaps = await Promise.all(
                Array.from(
                    { length: TAKERS },
                    () =>
                        new Promise((done, failed) => {
                            new Worker(new URL(import.meta.url), { workerData: shared }).on("message", done).on("error", failed);
                        }),
                ),
            );
            fs.rmSync(directory, { recursive: true, force: true });
            assert.deepEqual(overlaps, Array.from({ length: TAKERS }, () => 0));
        });
    });
}
