/**
 * The relation "this ticket replaces that one", as a set of tickets tells it.
 *
 * It is stored in both files (`replaces` in the new ticket, `replaced_by` in the old one), and
 * either side alone counts: a hand edit or a failed save can leave one side out.
 */

import type { Ticket } from "./ticket.js";
import { TicketRelation } from "./ticket-relations.js";

type IdsById = Map<string, Set<string>>;

export class TicketReplacements {
    private constructor(
        private readonly replacedIds: IdsById,
        private readonly replacerIds: IdsById,
    ) {}

    static among(tickets: readonly Ticket[]): TicketReplacements {
        const replacements = new TicketReplacements(new Map(), new Map());
        for (const ticket of tickets) {
            for (const oldId of TicketRelation.REPLACES.idsOf(ticket)) {
                replacements.record(ticket.id, oldId);
            }
            for (const newId of TicketRelation.REPLACED_BY.idsOf(ticket)) {
                replacements.record(newId, ticket.id);
            }
        }
        return replacements;
    }

    /** Ids of the tickets that `id` replaces, each once; also ids without a file. */
    replacedIdsOf(id: string): readonly string[] {
        return [...(this.replacedIds.get(id) ?? [])];
    }

    /** Ids of the tickets that replace `id`, each once; also ids without a file. */
    replacersOf(id: string): readonly string[] {
        return [...(this.replacerIds.get(id) ?? [])];
    }

    /**
     * Whether `newId` already replaces `oldId`, directly or through other tickets. The path may
     * go through ids without a file, and a loop on disk does not keep it from ending.
     */
    replacesDirectlyOrThroughOthers(newId: string, oldId: string): boolean {
        const visited = new Set<string>();
        const pending = [newId];
        for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
            if (visited.has(id)) {
                continue;
            }
            visited.add(id);
            const replaced = this.replacedIdsOf(id);
            if (replaced.includes(oldId)) {
                return true;
            }
            pending.push(...replaced);
        }
        return false;
    }

    private record(newId: string, oldId: string): void {
        TicketReplacements.add(this.replacedIds, newId, oldId);
        TicketReplacements.add(this.replacerIds, oldId, newId);
    }

    private static add(idsById: IdsById, key: string, id: string): void {
        const ids = idsById.get(key) ?? new Set<string>();
        idsById.set(key, ids.add(id));
    }
}
