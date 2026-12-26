import { DepGraph } from "../../core/dep-graph.js";
import { QueueUpdate } from "../../core/queue-update.js";
import { LINE_SEPARATOR } from "../../core/text.js";
import { type Ticket, TICKET_STATUS_QUEUED } from "../../core/ticket.js";
import type { TicketStore } from "../../core/ticket-store.js";
import { TicketStoreRules } from "../../core/ticket-store-rules.js";
import { UsageError } from "../cli-error.js";
import type { CommandEnvironment } from "../command-environment.js";
import { ExitCode } from "../exit-codes.js";
import { TicketChangeCommit } from "../ticket-change-commit.js";
import { TicketLookup } from "../ticket-lookup.js";

const COMMAND = "queue";
const BEHIND_FLAG = "--behind";

/**
 * `queue <id> [--behind <id>...]`: hand a ticket to the queue, open dependencies or not. The rules
 * (and their refusal) are core's `QueueUpdate`; `status <id> queued` goes through `apply` too,
 * so the two can never differ.
 */
export class QueueCommand {
    static run(store: TicketStore, args: readonly string[], environment: CommandEnvironment): number {
        const [search, flag, ...behindSearches] = args;
        const isPlain = args.length === 1;
        const isBehind = flag === BEHIND_FLAG && behindSearches.length > 0;
        // WHY strict: `queue 7 5` would otherwise queue 7 and silently drop the order the user meant.
        if (search === undefined || search === BEHIND_FLAG || !(isPlain || isBehind)) {
            throw new UsageError([`Usage: ${environment.programName} ${COMMAND} <id> [${BEHIND_FLAG} <id> [<id>...]]`]);
        }
        return QueueCommand.apply(store, search, behindSearches, environment, COMMAND);
    }

    /** @param commitAction what the ticket commit message (`commit_ticket_changes`) says was done. */
    static apply(
        store: TicketStore,
        search: string,
        behindSearches: readonly string[],
        environment: CommandEnvironment,
        commitAction: string,
    ): number {
        // Read before the write, so a broken config fails with nothing changed.
        const rules = TicketStoreRules.forStoreRoot(store.storeRoot);
        const tickets = store.loadAll();
        const ticket = TicketLookup.byId(tickets, search);
        const behind = behindSearches.map((behindSearch) => TicketLookup.byId(tickets, behindSearch));
        const updated = QueueUpdate.queued(
            ticket,
            tickets,
            behind.map((ahead) => ahead.id),
            environment.clock.nowIso(),
            rules.doneStatuses,
        );
        const waitsOnLines = QueueCommand.waitsOnLines(ticket, DepGraph.build(tickets, rules.doneStatuses));
        if (updated === undefined) {
            QueueCommand.print([`Already queued: ${ticket.id}${QueueCommand.behindText(ticket)}`, ...waitsOnLines]);
            return ExitCode.SUCCESS;
        }
        store.save(updated);
        QueueCommand.print([
            `Updated ${ticket.id} -> ${TICKET_STATUS_QUEUED}${QueueCommand.behindText(updated)}`,
            ...waitsOnLines,
            ...new Set(
                behind
                    .filter((ahead) => ahead.status !== TICKET_STATUS_QUEUED)
                    .map(
                        (ahead) =>
                            `Note: ${ahead.id} is ${ahead.status}, not queued, so it does not hold ${ticket.id} back`,
                    ),
            ),
        ]);
        return TicketChangeCommit.after(rules, updated, commitAction, environment);
    }

    /** `Waits on: a [open], ghost [not found]`: the unclosed deps that keep it from starting; `[]` without one. */
    private static waitsOnLines(ticket: Ticket, graph: DepGraph): readonly string[] {
        const unclosedDepIds = [...new Set(graph.blockerIdsOf(ticket.id))];
        return unclosedDepIds.length === 0
            ? []
            : [`Waits on: ${unclosedDepIds.map((id) => `${id} [${graph.get(id)?.status ?? "not found"}]`).join(", ")}`];
    }

    private static print(lines: readonly string[]): void {
        process.stdout.write(lines.map((line) => `${line}${LINE_SEPARATOR}`).join(""));
    }

    /** `, behind [a, b]`, or nothing for a ticket without `queued_behind`. */
    private static behindText(ticket: Ticket): string {
        return ticket.queuedBehind.length === 0 ? "" : `, behind [${ticket.queuedBehind.join(", ")}]`;
    }
}
