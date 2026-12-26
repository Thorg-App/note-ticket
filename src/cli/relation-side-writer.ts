import type { Ticket } from "../core/ticket.js";
import type { TicketRelation } from "../core/ticket-relations.js";
import { TicketChangedMeanwhileError, type TicketStore } from "../core/ticket-store.js";
import type { TicketStoreRules } from "../core/ticket-store-rules.js";
import type { CommandEnvironment } from "./command-environment.js";
import { ExitCode } from "./exit-codes.js";
import { TicketChangeCommit } from "./ticket-change-commit.js";

export interface WrittenSide {
    /** The ticket as it is on disk now. */
    readonly ticket: Ticket;
    /** false: the file already said it, so nothing was written. */
    readonly changed: boolean;
    /** SUCCESS, or TICKET_COMMIT_FAILED. */
    readonly exitCode: number;
}

/**
 * Writes ONE side of a relation: saves that file, then commits it (`commit_ticket_changes`).
 *
 * WHY file by file: when the next save fails, no saved file is left uncommitted.
 * WHY the file is read again: committing the file before can take seconds, and saving the ticket as
 * it was read before that would undo an edit made meanwhile.
 */
export class RelationSideWriter {
    constructor(
        private readonly store: TicketStore,
        private readonly rules: TicketStoreRules,
        private readonly environment: CommandEnvironment,
    ) {}

    add(relation: TicketRelation, ticket: Ticket, ids: readonly string[]): WrittenSide {
        const current = this.reread(ticket);
        const addition = relation.withAllAdded(current, ids);
        return this.written(relation, current, addition.addedCount === 0 ? undefined : addition.ticket);
    }

    remove(relation: TicketRelation, ticket: Ticket, id: string): WrittenSide {
        const current = this.reread(ticket);
        return this.written(relation, current, relation.withRemoved(current, id));
    }

    /** @throws TicketChangedMeanwhileError when the file now holds another ticket, which MUST NOT get the relation. */
    private reread(ticket: Ticket): Ticket {
        const current = this.store.load(ticket.path);
        if (current.id !== ticket.id) {
            throw new TicketChangedMeanwhileError(ticket.id, ticket.path);
        }
        return current;
    }

    private written(relation: TicketRelation, current: Ticket, updated: Ticket | undefined): WrittenSide {
        if (updated === undefined) {
            return { ticket: current, changed: false, exitCode: ExitCode.SUCCESS };
        }
        this.store.save(updated);
        const action = `set ${relation.field}=${relation.idsOf(updated).join(",")}`;
        return { ticket: updated, changed: true, exitCode: TicketChangeCommit.after(this.rules, updated, action, this.environment) };
    }
}
