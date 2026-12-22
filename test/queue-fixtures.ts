import { Ticket } from "../src/core/ticket.js";

/** One ticket of a queue test; everything but the id is optional. */
export interface QueueTicketSpec {
    readonly id: string;
    readonly status?: string;
    readonly behind?: readonly string[];
    readonly deps?: readonly string[];
    readonly priority?: number;
    readonly type?: string;
    readonly leader?: string;
    /** `null` writes no stamp; absent = the spec's place in the list, so "queued in the order written". */
    readonly stamp?: string | null;
}

const BASE_TIME_MS = Date.UTC(2026, 0, 1);
const MINUTE_MS = 60_000;

/** Tickets whose status stamps are one minute apart, in the order written. */
export function ticketsOf(specs: readonly QueueTicketSpec[]): readonly Ticket[] {
    return specs.map((spec, index) => {
        const stamp = spec.stamp === undefined ? new Date(BASE_TIME_MS + index * MINUTE_MS).toISOString() : spec.stamp;
        const lines = ["---", `id: ${spec.id}`, `title: "${spec.id}"`, `status: ${spec.status ?? "queued"}`];
        lines.push(`deps: [${(spec.deps ?? []).join(", ")}]`, `priority: ${spec.priority ?? 2}`);
        if (stamp !== null) {
            lines.push(`status_updated_iso: ${stamp}`);
        }
        if (spec.behind !== undefined) {
            lines.push(`queued_behind: [${spec.behind.join(", ")}]`);
        }
        if (spec.type !== undefined) {
            lines.push(`type: ${spec.type}`);
        }
        if (spec.leader !== undefined) {
            lines.push(`leader: ${spec.leader}`);
        }
        return Ticket.parse(`/t/${spec.id}.md`, [...lines, "---", ""].join("\n"));
    });
}

export function idsOf(tickets: readonly Ticket[]): readonly string[] {
    return tickets.map((ticket) => ticket.id);
}
