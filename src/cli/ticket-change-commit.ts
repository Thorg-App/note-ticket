import { LINE_SEPARATOR } from "../core/text.js";
import type { Ticket } from "../core/ticket.js";
import { TicketCommit } from "../core/ticket-commit.js";
import type { TicketStoreRules } from "../core/ticket-store-rules.js";
import type { CommandEnvironment } from "./command-environment.js";
import { ExitCode } from "./exit-codes.js";

const WARNING_PREFIX = "Warning: ";

/**
 * `commit_ticket_changes`: after a write command saved ONE ticket, commit that file alone.
 *
 * WHY only a warning when the commit fails: the ticket change is already on disk and is the
 * user's real intent; undoing it would lose work. The exit code still says the commit is missing.
 */
export class TicketChangeCommit {
    /**
     * @param action what the command did, as the message names it: `create`, `close`, `set leader=bob`.
     * @returns the command's exit code: SUCCESS, or TICKET_COMMIT_FAILED after a warning on stderr.
     */
    static after(rules: TicketStoreRules, ticket: Ticket, action: string, environment: CommandEnvironment): number {
        const result = TicketCommit.after(rules, ticket, action, { messagePrefix: environment.ticketCommitPrefix });
        switch (result.kind) {
            case "off":
            case "committed":
            case "unchanged":
                return ExitCode.SUCCESS;
            case "not-a-repo":
                TicketChangeCommit.warn(
                    `${ticket.path} is not inside a git repository, so the change is not committed ` +
                        `(commit_ticket_changes in ${rules.configPath}).`,
                );
                return ExitCode.SUCCESS;
            case "failed":
                TicketChangeCommit.warn(
                    `the ticket change was saved but not committed. Commit ${ticket.path} yourself. git said:`,
                    result.detail,
                );
                return ExitCode.TICKET_COMMIT_FAILED;
        }
    }

    private static warn(line: string, detail = ""): void {
        const lines = detail === "" ? [line] : [line, detail];
        process.stderr.write(`${WARNING_PREFIX}${lines.join(LINE_SEPARATOR)}${LINE_SEPARATOR}`);
    }
}
