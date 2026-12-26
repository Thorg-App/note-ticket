import { LINE_SEPARATOR } from "../../core/text.js";
import type { Ticket } from "../../core/ticket.js";
import { TicketRelation } from "../../core/ticket-relations.js";
import { TicketReplacements } from "../../core/ticket-replacements.js";
import type { TicketStore } from "../../core/ticket-store.js";
import { TicketStoreRules } from "../../core/ticket-store-rules.js";
import { CliError, UsageError } from "../cli-error.js";
import type { CommandEnvironment } from "../command-environment.js";
import { ExitCode } from "../exit-codes.js";
import { RelationSideWriter } from "../relation-side-writer.js";
import { ReplacedTicketNote } from "../replaced-ticket-note.js";
import { TicketLookup } from "../ticket-lookup.js";

/**
 * `replaces <id> <old-id> [<old-id>...]`: record in every file that `<id>` replaces the old tickets.
 *
 * Idempotent: it writes only the sides that are missing, so running it again completes a pair
 * whose second save failed. It never changes a status.
 */
export class ReplacesCommand {
    /** @returns SUCCESS, or TICKET_COMMIT_FAILED when at least one saved file could not be committed. */
    static run(store: TicketStore, args: readonly string[], environment: CommandEnvironment): number {
        const [search, ...oldSearches] = args;
        if (search === undefined || oldSearches.length === 0) {
            throw new UsageError([`Usage: ${environment.programName} replaces <id> <old-id> [<old-id>...]`]);
        }
        const rules = TicketStoreRules.forStoreRoot(store.storeRoot);
        const tickets = store.loadAll();
        const subject = TicketLookup.byId(tickets, search);
        const oldTickets = TicketLookup.distinctByIds(tickets, oldSearches);
        ReplacesCommand.refuseLoop(tickets, subject, oldTickets, environment.programName);

        const writer = new RelationSideWriter(store, rules, environment);
        const newSide = writer.add(
            TicketRelation.REPLACES,
            subject,
            oldTickets.map((old) => old.id),
        );
        let exitCode = newSide.exitCode;
        for (const old of oldTickets) {
            const oldSide = writer.add(TicketRelation.REPLACED_BY, old, [subject.id]);
            const wasRecorded = !oldSide.changed && subject.replaces.includes(old.id);
            process.stdout.write(
                `${subject.id} ${wasRecorded ? "already replaces" : "replaces"} ${old.id}${LINE_SEPARATOR}` +
                    ReplacedTicketNote.of(oldSide.ticket, rules.doneStatuses),
            );
            exitCode = oldSide.exitCode === ExitCode.SUCCESS ? exitCode : oldSide.exitCode;
        }
        return exitCode;
    }

    /** @throws CliError when `subject` is an old ticket itself, or one of them already replaces it. */
    private static refuseLoop(
        tickets: readonly Ticket[],
        subject: Ticket,
        oldTickets: readonly Ticket[],
        programName: string,
    ): void {
        const replacements = TicketReplacements.among(tickets);
        for (const old of oldTickets) {
            if (old.id === subject.id) {
                throw new CliError(`ticket ${subject.id} cannot replace itself. Nothing was changed`);
            }
            if (replacements.replacesDirectlyOrThroughOthers(old.id, subject.id)) {
                throw new CliError(
                    `${subject.id} cannot replace ${old.id}: ${old.id} already replaces ${subject.id}, directly or ` +
                        `through other tickets. Nothing was changed. If that is wrong, remove it: ${programName} unreplaces <id> <old-id>, ` +
                        `or by hand for an id that has no ticket file`,
                );
            }
        }
    }
}
