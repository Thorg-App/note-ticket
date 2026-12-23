import { isDeepStrictEqual } from "node:util";

import { FrontmatterValue } from "../core/frontmatter.js";
import { type Ticket, TicketField } from "../core/ticket.js";

/**
 * The `--status` / `--assignee` / `--tag` / `--leader` / declared-field selection shared by every listing
 * command. All criteria must hold (AND).
 *
 * An empty criterion matches everything, mirroring bash's `filter == ""` guards, so an
 * unset flag is the same as no flag.
 */
export class TicketFilter {
    constructor(
        /**
         * Literal text compared against the status ON DISK — deliberately NOT a
         * `TicketStatus`. Bash never validates `--status=`, so `--status=bogus` (and
         * `--status=done`, which no command writes) must list nothing rather than fail.
         */
        private readonly statusFilter: string,
        private readonly assignee: string,
        private readonly tag: string,
        /** Field name (`leader` or a declared field) -> the exact value it must have (`--leader=alice`). */
        private readonly fieldValues: ReadonlyMap<string, string> = new Map(),
    ) {}

    /** Whether it keeps one leader's tickets only. */
    get isForOneLeader(): boolean {
        return (this.fieldValues.get(TicketField.LEADER) ?? "") !== "";
    }

    matches(ticket: Ticket): boolean {
        return (
            this.statusMatches(ticket) &&
            this.assigneeMatches(ticket) &&
            this.tagMatches(ticket) &&
            this.fieldsMatch(ticket)
        );
    }

    /**
     * The same filter with the status criterion dropped.
     *
     * WHY: only `ls` takes `--status`. `ready`/`blocked` fix the status set themselves and
     * `closed` fixes it to closed|done, so all three IGNORE a `--status=` on the command
     * line (bash never looks at it there). Verified against ./ticket.
     */
    ignoringStatus(): TicketFilter {
        return new TicketFilter("", this.assignee, this.tag, this.fieldValues);
    }

    private statusMatches(ticket: Ticket): boolean {
        return this.statusFilter === "" || ticket.status === this.statusFilter;
    }

    private assigneeMatches(ticket: Ticket): boolean {
        return this.assignee === "" || ticket.assignee === this.assignee;
    }

    private tagMatches(ticket: Ticket): boolean {
        return this.tag === "" || ticket.hasTag(this.tag);
    }

    /** Same rule as the assignee: an empty value matches everything, an absent field reads as `""`. */
    private fieldsMatch(ticket: Ticket): boolean {
        return [...this.fieldValues].every(
            ([name, value]) => value === "" || TicketFilter.fieldHolds(ticket, name, value),
        );
    }

    /** WHY lists by their items: `set` writes `[#12,a]` as `["#12", a]`, and the typed text must still find it. */
    private static fieldHolds(ticket: Ticket, name: string, value: string): boolean {
        const text = ticket.textField(name);
        return (
            text === value ||
            (FrontmatterValue.isArray(text) &&
                FrontmatterValue.isArray(value) &&
                isDeepStrictEqual(ticket.arrayField(name), FrontmatterValue.parseArray(value)))
        );
    }
}
