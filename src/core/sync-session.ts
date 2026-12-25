import { BlockingPause } from "./blocking-pause.js";
import type { SyncState, SyncWorkspace } from "./sync-workspace.js";
import { SyncFailure, type SyncReport } from "./ticket-sync.js";

/** A background sync starts once no change came for this long, so a burst of changes is one push. */
const QUIET_MS = 1_500;
/** Changes that never pause are still shared after this long. */
const MAX_WAIT_FOR_QUIET_MS = 15_000;
/** How long `ticket sync` waits for a sync that is already running. */
const LOCK_WAIT_MS = 3 * 60_000;
const POLL_MS = 100;
/** How long the lock stays free between two background syncs: long enough for a waiting `ticket sync` to see it. */
const HANDOVER_MS = 3 * POLL_MS;

/** One process's turn at syncing a checkout: one at a time, with the outcome kept for the next command. */
export class SyncSession {
    constructor(
        private readonly workspace: SyncWorkspace,
        private readonly sync: () => SyncReport,
    ) {}

    /**
     * Syncs now, after a sync that is already running.
     *
     * @throws SyncFailure when the tickets could not be shared.
     */
    runNow(): SyncReport {
        const deadline = Date.now() + LOCK_WAIT_MS;
        while (!this.workspace.tryLock()) {
            if (Date.now() >= deadline) {
                throw new SyncFailure(`another ticket sync has been running for ${LOCK_WAIT_MS / 60_000} min`, "Try again later");
            }
            BlockingPause.for(POLL_MS);
        }
        try {
            return this.syncOnce();
        } finally {
            this.workspace.unlock();
        }
    }

    /** Serves every request, also those that arrive meanwhile. Returns at once when another sync is running: it serves them. */
    runInBackground(): void {
        while (this.workspace.isRequested() && this.workspace.tryLock()) {
            try {
                this.waitForQuiet();
                this.syncOnce();
            } catch (error) {
                if (!(error instanceof SyncFailure)) {
                    throw error;
                }
                // Kept in the state; the next command shows it.
            } finally {
                this.workspace.unlock();
            }
            // WHY: with changes that never pause, this loop would take the lock back at once, and a waiting `ticket sync`
            // would give up after minutes.
            if (this.workspace.isRequested()) {
                BlockingPause.for(HANDOVER_MS);
            }
        }
    }

    private waitForQuiet(): void {
        const startedMs = Date.now();
        while (
            Date.now() - (this.workspace.requestedAtMs() ?? 0) < QUIET_MS &&
            Date.now() - startedMs < MAX_WAIT_FOR_QUIET_MS
        ) {
            BlockingPause.for(POLL_MS);
        }
    }

    private syncOnce(): SyncReport {
        // Before the sync, not after: a change made during it asks for another one.
        this.workspace.clearRequest();
        const { lastSuccessMs } = this.workspace.state();
        const lastSuccess = lastSuccessMs === undefined ? {} : { lastSuccessMs };
        try {
            const report = this.sync();
            this.save(
                report.heldBack.length === 0
                    ? { lastSuccessMs: Date.now() }
                    : { ...lastSuccess, problem: `${SyncSession.heldBackText(report)}.` },
            );
            return report;
        } catch (error) {
            const problem = error instanceof SyncFailure ? error.message : `the sync itself failed: ${String(error)}`;
            this.save({ ...lastSuccess, problem: `${problem}.` });
            throw error;
        }
    }

    private save(outcome: Omit<SyncState, "lastAttemptMs">): void {
        this.workspace.saveState({ lastAttemptMs: Date.now(), ...outcome });
    }

    static heldBackText({ heldBack }: SyncReport): string {
        return `these ticket files are broken and were not shared: ${heldBack.join("; ")}. Fix them, then run \`ticket sync\``;
    }
}
