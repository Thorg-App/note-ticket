import { existsSync } from "node:fs";
import { dirname } from "node:path";

import { FileSystemError } from "../core/file-system-error.js";
import { LINE_SEPARATOR } from "../core/text.js";
import { SHARED_STORE_FLAG, TICKET_CONFIG_RELATIVE_PATH, TicketConfigError } from "../core/ticket-config.js";
import { TicketsDirectory } from "../core/ticket-store.js";
import { TicketStoreRules } from "../core/ticket-store-rules.js";
import { ExitCode } from "./exit-codes.js";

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
        lines.push(...TicketsDirDescription.storeRules(TicketStoreRules.forStoreRoot(dirname(resolution.path))));
        return lines.join(LINE_SEPARATOR);
    }

    /** What the store's config changes about the commands; nothing when it changes nothing. */
    private static storeRules(rules: TicketStoreRules): readonly string[] {
        if (!rules.changesDefaults) {
            return [];
        }
        const lines = [`  Store rules from ${rules.configPath}:`];
        if (rules.declaredFields.length > 0) {
            const fields = rules.declaredFields.map((field) => (field.required ? `${field.name} (required)` : field.name));
            lines.push(
                `    Declared fields: ${fields.join(", ")}. Set with \`create --<field> <value>\` or ` +
                    "`set <id> <field> [<value>]` (no value removes it); filter with " +
                    "`ls|ready|blocked|closed|next|queued --<field>=X`.",
            );
            for (const { name, schema } of rules.declaredFields) {
                if (schema !== undefined) {
                    const parts = [schema.valueRule, schema.help].filter((part) => part !== "");
                    lines.push(`      ${name}: ${parts.join(". ")}`);
                }
            }
        }
        if (rules.board !== undefined) {
            lines.push("    Board: `board [--leader=X]` prints the tickets by what they need next.");
        }
        if (rules.tagsRequired) {
            lines.push("    Tags are required: `create` fails without `--tags a,b`.");
        }
        if (!rules.defaultAssigneeFromGit) {
            lines.push("    No default assignee: `create` writes `assignee` only when `-a` is given.");
        }
        if (rules.commitTicketChanges) {
            lines.push(
                "    Ticket changes are committed: create, set, queue and start/close/reopen/status commit the one " +
                    `ticket file (message prefix from $TICKET_COMMIT_PREFIX). A failed commit warns and exits ${ExitCode.TICKET_COMMIT_FAILED}.`,
            );
        }
        if (rules.doneStatuses.custom.length > 0) {
            lines.push(
                `    Done statuses (count as closed: unblock dependents, listed by \`closed\`): ` +
                    `${rules.doneStatuses.custom.join(", ")}.`,
            );
        }
        lines.push(
            `    Done statuses only for tickets with the same leader: ${rules.doneStatuses.forSameLeader.join(", ") || "none"}.`,
        );
        if (rules.plainCloseRefusedForTags.length > 0) {
            lines.push(
                `    Plain \`closed\` is refused for tickets tagged: ${rules.plainCloseRefusedForTags.join(", ")}. ` +
                    "Close those with a done status.",
            );
        }
        return lines;
    }
}
