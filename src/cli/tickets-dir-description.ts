import { existsSync } from "node:fs";
import { dirname } from "node:path";

import { FileSystemError } from "../core/file-system-error.js";
import { LINE_SEPARATOR } from "../core/text.js";
import { SHARED_STORE_FLAG, TICKET_CONFIG_RELATIVE_PATH, TicketConfigError } from "../core/ticket-config.js";
import { TicketsDirectory } from "../core/ticket-store.js";

const LABEL = "Tickets dir for this cwd:";

/**
 * The help's "where do my tickets live" text for one working directory: the ACTUAL directory
 * the commands would use, and why (git root or a shared-store config).
 *
 * WHY it never throws for a setup problem: help is the first thing a lost caller runs, so it
 * must still print when the store cannot be resolved; it explains the problem instead.
 * Anything that is not a setup problem (a defect) still throws, keeping its stack trace.
 */
export class TicketsDirDescription {
    static of(workingDirectory: () => string): string {
        let cwd: string;
        try {
            cwd = workingDirectory();
        } catch {
            // WHY: `process.cwd()` throws once the directory is deleted (e.g. a removed worktree).
            return `${LABEL} unknown. The current directory cannot be read (deleted?); cd to an existing one.`;
        }
        try {
            return TicketsDirDescription.resolved(cwd);
        } catch (error) {
            if (error instanceof TicketConfigError || error instanceof FileSystemError) {
                return `${LABEL} unknown. ${error.message}`;
            }
            throw error;
        }
    }

    private static resolved(cwd: string): string {
        const resolution = TicketsDirectory.resolve(cwd);
        if (resolution.kind === "no-git-repo") {
            return (
                `${LABEL} none. This directory is not inside a git repo and no shared-store config ` +
                `(<dir>/${TICKET_CONFIG_RELATIVE_PATH} with {"${SHARED_STORE_FLAG}": true}) applies. ` +
                "Run inside a git repo."
            );
        }
        const lines =
            resolution.sharedStoreConfig === undefined
                ? [`${LABEL} ${resolution.path} (<git-repo-root>/_tickets)`]
                : [
                      `${LABEL} ${resolution.path}`,
                      `  Set by shared-store config ${resolution.sharedStoreConfig}: every directory at or below ` +
                          `${dirname(resolution.path)}, nested repos included, uses this one store.`,
                  ];
        if (!existsSync(resolution.path)) {
            lines.push("  It does not exist yet: `create` makes it; other commands fail until then.");
        }
        return lines.join(LINE_SEPARATOR);
    }
}
