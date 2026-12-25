import {
    type CommitEntryIssue,
    type CommitEntryProblem,
    CommitPromotion,
} from "../../core/commit-promotion.js";
import { Git } from "../../core/git.js";
import { StatusUpdate } from "../../core/status-update.js";
import { LINE_SEPARATOR } from "../../core/text.js";
import { type Ticket, TICKET_STATUS_QUEUED, type TicketStatus } from "../../core/ticket.js";
import type { TicketStore } from "../../core/ticket-store.js";
import { TicketStoreRules } from "../../core/ticket-store-rules.js";
import { CliError, UsageError } from "../cli-error.js";
import type { CommandEnvironment } from "../command-environment.js";
import { ExitCode } from "../exit-codes.js";
import { PlainCloseRefusal } from "../plain-close-refusal.js";
import { TicketChangeCommit } from "../ticket-change-commit.js";
import { TicketRow } from "../ticket-row.js";
import { TicketStatusArgument } from "./status.js";

const WARNING_PREFIX = "Warning: ";
const FLAG_VALUE_SEPARATOR = "=";

/** The four flags, all required; each takes one value (`--from X` or `--from=X`). */
const FLAGS = {
    from: "--from",
    to: "--to",
    commitsField: "--commits-field",
    into: "--into",
} as const;

type PromoteFlag = keyof typeof FLAGS;

export interface PromoteOptions {
    readonly from: TicketStatus;
    readonly to: TicketStatus;
    readonly commitsField: string;
    readonly into: string;
}

export class PromoteOptionsParser {
    static usage(programName: string): UsageError {
        return new UsageError([
            `Usage: ${programName} promote ${FLAGS.from} <status> ${FLAGS.to} <status> ` +
                `${FLAGS.commitsField} <field> ${FLAGS.into} <ref>`,
            `Valid statuses: ${TicketStatusArgument.list}`,
        ]);
    }

    /**
     * @throws UsageError for a missing, unknown or valueless flag, or a positional argument.
     * @throws CliError for a status that `status` would refuse too, `--to queued`, or `--from` equal to `--to`
     *   (every run would "promote" the same tickets again, so the command would not be idempotent).
     */
    static parse(args: readonly string[], programName: string): PromoteOptions {
        const values = new Map<PromoteFlag, string>();
        const flagByName = new Map<string, PromoteFlag>(
            Object.entries(FLAGS).map(([key, flag]) => [flag, key as PromoteFlag]),
        );
        let index = 0;
        while (index < args.length) {
            const arg = args[index] as string;
            const separator = arg.indexOf(FLAG_VALUE_SEPARATOR);
            const name = separator < 0 ? arg : arg.slice(0, separator);
            const key = flagByName.get(name);
            if (key === undefined) {
                throw PromoteOptionsParser.usage(programName);
            }
            const value = separator < 0 ? args[index + 1] : arg.slice(separator + 1);
            if (value === undefined || value === "") {
                throw PromoteOptionsParser.usage(programName);
            }
            values.set(key, value);
            index += separator < 0 ? 2 : 1;
        }
        const from = values.get("from");
        const to = values.get("to");
        const commitsField = values.get("commitsField");
        const into = values.get("into");
        if (from === undefined || to === undefined || commitsField === undefined || into === undefined) {
            throw PromoteOptionsParser.usage(programName);
        }
        if (from === to) {
            throw new CliError(`${FLAGS.from} and ${FLAGS.to} are both '${from}'; promote moves tickets to a different status`);
        }
        if (to === TICKET_STATUS_QUEUED) {
            throw new CliError(`promote cannot set queued: it moves finished work. Use: ${programName} queue <id>`);
        }
        return {
            from: TicketStatusArgument.parsed(from),
            to: TicketStatusArgument.parsed(to),
            commitsField,
            into,
        };
    }
}

/**
 * `promote --from <status> --to <status> --commits-field <field> --into <ref>`: move every
 * ticket in `--from` whose recorded commits (`CommitPromotion`) are ALL in `--into` to `--to`.
 *
 * Idempotent: a promoted ticket is no longer in `--from`, so a second run promotes nothing.
 * A ticket that cannot be checked (an entry git cannot resolve, a malformed entry) is left as
 * it is with a warning: a guess MUST NOT move a ticket. Every other ticket is still processed.
 */
export class PromoteCommand {
    /**
     * @returns SUCCESS, or TICKET_COMMIT_FAILED when `commit_ticket_changes` could not commit
     *   at least one promoted ticket (each such failure warns on its own).
     */
    static run(store: TicketStore, args: readonly string[], environment: CommandEnvironment): number {
        const options = PromoteOptionsParser.parse(args, environment.programName);
        // Read before any write, so a broken config fails with nothing changed.
        const rules = TicketStoreRules.forStoreRoot(store.storeRoot);
        const promotion = new CommitPromotion(store.commitEntriesRoot, options.commitsField, options.into, Git.commitAncestry);
        // The clock is read once: one run is one decision, as in `auto-close-epics`.
        const now = environment.clock.nowIso();
        let exitCode: number = ExitCode.SUCCESS;
        for (const ticket of store.loadAll().filter((candidate) => candidate.status === options.from)) {
            const verdict = promotion.verdictFor(ticket);
            if (verdict.kind === "problems") {
                for (const issue of verdict.issues) {
                    PromoteCommand.warn(PromoteCommand.issueText(ticket, issue, options));
                }
                continue;
            }
            if (verdict.kind !== "merged") {
                continue;
            }
            const refusal = PlainCloseRefusal.messageFor(rules, ticket, options.to, environment.programName);
            if (refusal !== undefined) {
                PromoteCommand.warn(`${refusal}. It is not promoted.`);
                continue;
            }
            const updated = StatusUpdate.applied(ticket, options.to, now, rules.doneStatuses);
            store.save(updated);
            process.stdout.write(`${TicketRow.identified(updated.id, updated)}${LINE_SEPARATOR}`);
            const committed = TicketChangeCommit.after(rules, updated, `promote ${options.to}`, environment);
            if (committed !== ExitCode.SUCCESS) {
                exitCode = committed;
            }
        }
        return exitCode;
    }

    private static issueText(ticket: Ticket, issue: CommitEntryIssue, options: PromoteOptions): string {
        return (
            `ticket ${ticket.id} ${options.commitsField} entry '${issue.entry}': ` +
            `${PromoteCommand.problemText(issue.problem, options.into)}. It stays ${options.from}.`
        );
    }

    private static problemText(problem: CommitEntryProblem, into: string): string {
        switch (problem) {
            case "malformed-entry":
                return "not <repo dir>:<sha> (a dir relative to the directory holding _tickets, then a hex sha)";
            case "missing-repo-dir":
                return "its repo dir does not exist";
            case "not-a-repo":
                return "its repo dir is not inside a git repository";
            case "unknown-commit":
                return "the commit is not known in its repo (fetch it, or fix the sha)";
            case "unknown-ref":
                return `the ref '${into}' is not known in its repo`;
        }
    }

    private static warn(text: string): void {
        process.stderr.write(`${WARNING_PREFIX}${text}${LINE_SEPARATOR}`);
    }
}
