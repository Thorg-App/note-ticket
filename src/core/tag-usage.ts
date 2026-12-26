import type { Ticket } from "./ticket.js";
import { TicketField } from "./ticket.js";

/** One tag and how the counted tickets use it. */
export interface TagUsage {
    readonly tag: string;
    /** Tickets that carry the tag; a tag repeated inside one ticket counts once. */
    readonly ticketCount: number;
    /** `created_iso` of the newest ticket that carries the tag, `""` when none of them has one. */
    readonly lastUsedIso: string;
}

/**
 * Which tags tickets use, so a new ticket reuses a current one instead of inventing a near-duplicate.
 *
 * WHY creation time, not status or file time, decides what is recent: a tag is chosen when the ticket is
 * created. Closing an old ticket does not make its tags current.
 */
export class TagUsages {
    /** Newest first by `created_iso`; tickets without one come last. */
    private constructor(private readonly newestFirst: readonly Ticket[]) {}

    static of(tickets: readonly Ticket[]): TagUsages {
        const created = (ticket: Ticket): string => ticket.textField(TicketField.CREATED_ISO);
        return new TagUsages([...tickets].sort((a, b) => TagUsages.compareText(created(b), created(a))));
    }

    /** Only the `count` newest of these tickets. */
    newest(count: number): TagUsages {
        return new TagUsages(this.newestFirst.slice(0, count));
    }

    /** Only the tickets with `topic` in the title. */
    titled(topic: TagTopic): TagUsages {
        return new TagUsages(this.newestFirst.filter((ticket) => topic.isIn(ticket.titleText)));
    }

    /** Every tag, most used first; ties by name. */
    mostUsedFirst(): readonly TagUsage[] {
        const usages = new Map<string, TagUsage>();
        for (const ticket of this.newestFirst) {
            for (const tag of new Set(ticket.tags)) {
                const known = usages.get(tag);
                usages.set(tag, {
                    tag,
                    ticketCount: (known?.ticketCount ?? 0) + 1,
                    // Newest first: the first ticket seen with the tag is its last use.
                    lastUsedIso: known?.lastUsedIso ?? ticket.textField(TicketField.CREATED_ISO),
                });
            }
        }
        return [...usages.values()].sort(
            (a, b) => b.ticketCount - a.ticketCount || TagUsages.compareText(a.tag, b.tag),
        );
    }

    private static compareText(a: string, b: string): number {
        return a < b ? -1 : a > b ? 1 : 0;
    }
}

/**
 * A topic word to look for in tags and titles: any case, from the start of a word ("ui" is not in
 * "build"). Space, `-` and `_` are the same: "trust gate" finds `trust-gate`.
 */
export class TagTopic {
    private constructor(private readonly pattern: RegExp) {}

    /** `undefined` when `text` holds nothing to look for. */
    static parse(text: string): TagTopic | undefined {
        const words = text.split(/[\s_-]+/).filter((word) => word !== "");
        if (words.length === 0) {
            return undefined;
        }
        const escaped = words.map((word) => word.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"));
        return new TagTopic(new RegExp(`(?<![\\p{L}\\p{N}])${escaped.join("[\\s_-]*")}`, "iu"));
    }

    isIn(text: string): boolean {
        return this.pattern.test(text);
    }
}
