import { LINE_SEPARATOR } from "../../core/text.js";
import { TicketRelation } from "../../core/ticket-relations.js";
import type { TicketStore } from "../../core/ticket-store.js";
import { TicketStoreRules } from "../../core/ticket-store-rules.js";
import { UsageError } from "../cli-error.js";
import type { CommandEnvironment } from "../command-environment.js";
import { ExitCode } from "../exit-codes.js";
import { RelationSideWriter } from "../relation-side-writer.js";
import { TicketLookup } from "../ticket-lookup.js";

const ARGUMENT_COUNT = 2;

/** Printed on STDOUT although the command fails with 1, as `unlink` does. */
const NOT_FOUND = "Replacement not found";

/** `unreplaces <id> <old-id>`: remove "`<id>` replaces `<old-id>`" from both files, or from the one that has it. */
export class UnreplacesCommand {
    /** @returns SUCCESS, FAILURE when no side had it, or TICKET_COMMIT_FAILED. */
    static run(store: TicketStore, args: readonly string[], environment: CommandEnvironment): number {
        const [search, oldSearch] = args;
        // WHY more ids are refused: ignoring them would leave relations that the user thinks are gone.
        if (search === undefined || oldSearch === undefined || args.length > ARGUMENT_COUNT) {
            throw new UsageError([`Usage: ${environment.programName} unreplaces <id> <old-id>`]);
        }
        const rules = TicketStoreRules.forStoreRoot(store.storeRoot);
        const tickets = store.loadAll();
        const subject = TicketLookup.byId(tickets, search);
        const old = TicketLookup.byId(tickets, oldSearch);

        const writer = new RelationSideWriter(store, rules, environment);
        const newSide = writer.remove(TicketRelation.REPLACES, subject, old.id);
        const oldSide = writer.remove(TicketRelation.REPLACED_BY, old, subject.id);
        if (!newSide.changed && !oldSide.changed) {
            process.stdout.write(`${NOT_FOUND}${LINE_SEPARATOR}`);
            return ExitCode.FAILURE;
        }
        process.stdout.write(`Removed: ${subject.id} replaces ${old.id}${LINE_SEPARATOR}`);
        return newSide.exitCode === ExitCode.SUCCESS ? oldSide.exitCode : newSide.exitCode;
    }
}
