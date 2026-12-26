import {
    CUSTOM_TICKET_STATUS_RULE,
    CustomTicketStatusParser,
    TicketStatusLookalikeError,
} from "../../core/custom-ticket-status.js";
import { DepGraph } from "../../core/dep-graph.js";
import { StatusUpdate } from "../../core/status-update.js";
import {
    TICKET_STATUS_CLOSED,
    TICKET_STATUS_IN_PROGRESS,
    TICKET_STATUS_OPEN,
    TICKET_STATUS_QUEUED,
    type Ticket,
    type TicketStatus,
    VALID_TICKET_STATUSES,
} from "../../core/ticket.js";
import type { TicketStore } from "../../core/ticket-store.js";
import { TicketStoreRules } from "../../core/ticket-store-rules.js";
import { ChoiceArgument } from "../choice-argument.js";
import { CliError, UsageError } from "../cli-error.js";
import type { CommandEnvironment } from "../command-environment.js";
import { PlainCloseRefusal } from "../plain-close-refusal.js";
import { TicketChangeCommit } from "../ticket-change-commit.js";
import { TicketLookup } from "../ticket-lookup.js";
import { QueueCommand } from "./queue.js";
import { LINE_SEPARATOR } from "../../core/text.js";

/**
 * A command that is `status` with the status already decided.
 *
 * WHY as data: bash's `cmd_start`/`cmd_close`/`cmd_reopen` differ in exactly two tokens —
 * the name in their usage line and the status they pass on — and then delegate.
 */
export interface StatusWrapper {
    readonly command: string;
    readonly status: TicketStatus;
}

/**
 * The ONE place user-typed text becomes a `TicketStatus`: a built-in status, or any
 * `CustomTicketStatus` name (`p2`). WHY not a `ChoiceArgument` like `profile`: the set is open.
 */
export class TicketStatusArgument {
    private static readonly BUILT_IN = new ChoiceArgument("status", VALID_TICKET_STATUSES);

    /** The usage tail after `Valid statuses: `. */
    static get list(): string {
        return `${TicketStatusArgument.BUILT_IN.list}, or a custom status (e.g. p2)`;
    }

    /** @throws CliError naming both the built-in statuses and the custom-name rule. */
    static parsed(text: string): TicketStatus {
        if (VALID_TICKET_STATUSES.some((builtIn) => builtIn === text)) {
            return TicketStatusArgument.BUILT_IN.parsed(text);
        }
        if (CustomTicketStatusParser.isValid(text)) {
            try {
                return CustomTicketStatusParser.of(text);
            } catch (error) {
                if (error instanceof TicketStatusLookalikeError) {
                    throw new CliError(error.message);
                }
                throw error;
            }
        }
        throw new CliError(
            `invalid status '${text}'. Must be one of: ${TicketStatusArgument.BUILT_IN.list}, ` +
                `or a custom status of ${CUSTOM_TICKET_STATUS_RULE}`,
        );
    }
}

export const STATUS_WRAPPERS = {
    start: { command: "start", status: TICKET_STATUS_IN_PROGRESS },
    close: { command: "close", status: TICKET_STATUS_CLOSED },
    reopen: { command: "reopen", status: TICKET_STATUS_OPEN },
} as const satisfies Record<string, StatusWrapper>;

/**
 * `status <id> <status>` and its fixed-status wrappers: move one ticket to a new status and
 * restamp the timestamps that describe the move.
 */
export class StatusCommand {
    static run(store: TicketStore, args: readonly string[], environment: CommandEnvironment): number {
        if (args.length < 2) {
            throw new UsageError([
                `Usage: ${environment.programName} status <id> <status>`,
                `Valid statuses: ${TicketStatusArgument.list}`,
            ]);
        }
        const status = TicketStatusArgument.parsed(args[1] as string);
        const commitAction = `status ${status}`;
        // The queue has its own rules (deps, no restamp), so there is one way in: `queue`.
        return status === TICKET_STATUS_QUEUED
            ? QueueCommand.apply(store, args[0] as string, [], environment, commitAction)
            : StatusCommand.apply(store, args[0] as string, status, environment, commitAction);
    }

    static runWrapper(
        store: TicketStore,
        args: readonly string[],
        environment: CommandEnvironment,
        wrapper: StatusWrapper,
    ): number {
        if (args.length < 1) {
            throw new UsageError([`Usage: ${environment.programName} ${wrapper.command} <id>`]);
        }
        return StatusCommand.apply(store, args[0] as string, wrapper.status, environment, wrapper.command);
    }

    /**
     * Bash's order of operations, which decides what a failure leaves behind: the status is
     * validated BEFORE the id is resolved (the caller's `TicketStatusArgument.parsed` is
     * that check), and the id is resolved before anything is written.
     * A ticket whose tag refuses plain `closed` (`plain_close_refused_for_tags`) fails after
     * the lookup, before the write, so its file is unchanged too.
     * An unresolvable id therefore mutates NOTHING — including the empty id an unset shell
     * variable expands to (`tk close "$UNSET_VAR"`), which matches no ticket at all.
     *
     * WHY the clock is read once: bash calls `_iso_date` separately for `status_updated_iso`
     * and `closed_iso`, so the two can differ by a second on a slow machine although they
     * describe the same event. One reading is the same contract without the seam.
     */
    private static apply(
        store: TicketStore,
        search: string,
        status: TicketStatus,
        environment: CommandEnvironment,
        /** What the ticket commit message (`commit_ticket_changes`) says was done. */
        commitAction: string,
    ): number {
        // Read before the write, so a broken config fails with nothing changed.
        const rules = TicketStoreRules.forStoreRoot(store.storeRoot);
        const tickets = store.loadAll();
        const ticket = TicketLookup.byId(tickets, search);
        const refusal = PlainCloseRefusal.messageFor(rules, ticket, status, environment.programName);
        if (refusal !== undefined) {
            throw new CliError(refusal);
        }
        const updated = StatusUpdate.applied(ticket, status, environment.clock.nowIso(), rules.doneStatuses);
        store.save(updated);
        process.stdout.write(`Updated ${ticket.id} -> ${status}${LINE_SEPARATOR}`);
        if (rules.doneStatuses.isDropped(status)) {
            process.stdout.write(StatusCommand.blockedByDropText(updated, tickets, rules, environment.programName));
        }
        return TicketChangeCommit.after(rules, updated, commitAction, environment);
    }

    /**
     * The tickets the drop leaves blocked, and the way out; `""` without one. WHY said here: nothing
     * will ever unlock them by itself, and a queued one would wait unnoticed.
     */
    private static blockedByDropText(
        dropped: Ticket,
        tickets: readonly Ticket[],
        rules: TicketStoreRules,
        programName: string,
    ): string {
        const dependents = DepGraph.build(tickets, rules.doneStatuses)
            .activeDependents(dropped.id)
            .filter((ticket) => ticket.id !== dropped.id && !rules.doneStatuses.meansWorkIsOver(ticket.status));
        if (dependents.length === 0) {
            return "";
        }
        const names = dependents.map((ticket) => `${ticket.id} [${ticket.status}]`).join(", ");
        return (
            `Blocked by this drop: ${names}. For each: ${programName} undep <id> ${dropped.id} ` +
            `if it can go on without it, or drop it too${LINE_SEPARATOR}`
        );
    }
}
