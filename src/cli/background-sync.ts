import { spawn } from "node:child_process";
import { dirname } from "node:path";

import { FileSystemError } from "../core/file-system-error.js";
import { SyncWorkspace } from "../core/sync-workspace.js";
import { LINE_SEPARATOR } from "../core/text.js";
import { TicketConfigError } from "../core/ticket-config.js";
import type { TicketStore } from "../core/ticket-store.js";
import { TicketStoreRules } from "../core/ticket-store-rules.js";

/** `sync --background <tickets dir>`: how a command starts the process that syncs. Not for users. */
export const SYNC_BACKGROUND_FLAG = "--background";

/**
 * `sync_ticket_changes`: after a command, show why the last sync failed, and start a new one when
 * the command changed a ticket or the last one is old.
 *
 * The sync is one detached process that ends when it is done; there is no service. The command
 * never waits for it, and nothing here changes the command's exit code.
 */
export class BackgroundSync {
    /** @param store the store the command opened; `undefined` when it opened none (`help`, no repo). */
    static after(store: TicketStore | undefined): void {
        if (store === undefined) {
            return;
        }
        if (!BackgroundSync.isOn(store)) {
            return;
        }
        try {
            BackgroundSync.warnAndStart(store);
        } catch (error) {
            // E.g. a git dir this user may not write to.
            if (error instanceof FileSystemError) {
                BackgroundSync.warn(`it could not start: ${error.message}`);
                return;
            }
            throw error;
        }
    }

    private static isOn(store: TicketStore): boolean {
        try {
            return TicketStoreRules.forStoreRoot(store.storeRoot).syncTicketChanges;
        } catch (error) {
            // A command that needs the config has reported this itself.
            if (error instanceof TicketConfigError || error instanceof FileSystemError) {
                return false;
            }
            throw error;
        }
    }

    /** Asks for a sync, and starts the process for it unless one is running, which then serves the request. */
    static start(ticketsDir: string, workspace: SyncWorkspace): void {
        workspace.requestSync();
        if (workspace.isLocked()) {
            return;
        }
        const child = spawn(
            process.execPath,
            [process.argv[1] as string, "sync", SYNC_BACKGROUND_FLAG, ticketsDir],
            // `detached`: its own session, so it outlives the terminal. `ignore`: a caller that reads
            // this command's output to the end, like `$(ticket ls)`, must not wait for the sync.
            // WHY the cwd: the caller's may be a worktree that is about to be deleted.
            { detached: true, stdio: "ignore", cwd: dirname(ticketsDir) },
        );
        // The request stays, so the next command tries again.
        child.on("error", (error) => BackgroundSync.warn(`it could not start: ${error.message}`));
        child.unref();
    }

    private static warnAndStart(store: TicketStore): void {
        const workspace = SyncWorkspace.of(store.ticketsDir);
        if (workspace === undefined) {
            BackgroundSync.warn(`${store.ticketsDir} is not in a git repo, but sync_ticket_changes is on.`);
            return;
        }
        const { problem } = workspace.state();
        if (problem !== undefined) {
            BackgroundSync.warn(problem);
        }
        if (store.hasChanges || workspace.isDue(Date.now())) {
            BackgroundSync.start(store.ticketsDir, workspace);
        }
    }

    private static warn(text: string): void {
        process.stderr.write(`Warning: ticket sync: ${text}${LINE_SEPARATOR}`);
    }
}
