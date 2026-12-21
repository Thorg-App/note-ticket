/**
 * A user-chosen status name (`p2`, `backlog`, …) beyond the built-in `VALID_TICKET_STATUSES`.
 *
 * WHY it needs no behavior of its own: `ready`/`blocked` treat ONLY `open`/`in_progress` as
 * active and only `closed` as finished, so a custom status is automatically "parked" — never
 * offered for pick up, and still blocking its dependents (the same as `punted`).
 */

import { type BuiltInTicketStatus, VALID_TICKET_STATUSES } from "./ticket.js";

declare const CUSTOM_TICKET_STATUS_BRAND: unique symbol;

/** Text that passed `CustomTicketStatusParser.of` — branded, so a raw typo is still a type error. */
export type CustomTicketStatus = string & { readonly [CUSTOM_TICKET_STATUS_BRAND]: true };

/**
 * Letters, digits, `_` and `-`, starting with a letter or digit.
 *
 * WHY this narrow: the value is written UNQUOTED into frontmatter, so whitespace, `:`, quotes
 * or a newline would corrupt the file; a leading `-` would read as a CLI flag.
 */
const CUSTOM_STATUS_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** Plain-language rule, shared by every rejection message. */
export const CUSTOM_TICKET_STATUS_RULE = "letters, digits, '_' and '-', starting with a letter or digit";

export class InvalidTicketStatusError extends Error {
    constructor(readonly statusText: string) {
        super(`invalid status '${statusText}'. A custom status may contain only ${CUSTOM_TICKET_STATUS_RULE}`);
        this.name = "InvalidTicketStatusError";
    }
}

/**
 * A custom name this close to a built-in status (case-insensitive edit distance) is refused.
 *
 * WHY: a typo of a built-in (`queud`, `Queued`, `inprogress`) would otherwise be written as a
 * silent custom status that `ready`/`blocked` never list. WHY 1, not 2: 2 refuses real words
 * close to the short built-ins (`reopen`, `spec` near `open`; `pinned`, `posted` near `punted`).
 * On ~2600 real tickets, 1 refuses no status in use (`p2`, `backlog`, `old`, `follow-up`).
 */
const LOOKALIKE_MAX_EDIT_DISTANCE = 1;

export class TicketStatusLookalikeError extends Error {
    constructor(
        readonly statusText: string,
        readonly builtIn: BuiltInTicketStatus,
    ) {
        super(
            `'${statusText}' looks like the built-in status '${builtIn}'. Use '${builtIn}', ` +
                "or pick a custom name that is not this close to a built-in status.",
        );
        this.name = "TicketStatusLookalikeError";
    }
}

export class CustomTicketStatusParser {
    static isValid(text: string): boolean {
        return CUSTOM_STATUS_PATTERN.test(text);
    }

    /**
     * The NEAREST built-in status `text` is a near miss of (`queted` is `queued`, not the also
     * 2-edit `punted`); `undefined` for an exact built-in or a far name.
     */
    static builtInLookalikeOf(text: string): BuiltInTicketStatus | undefined {
        if (VALID_TICKET_STATUSES.some((builtIn) => builtIn === text)) {
            return undefined;
        }
        const lowered = text.toLowerCase();
        let nearest: BuiltInTicketStatus | undefined;
        let nearestDistance = LOOKALIKE_MAX_EDIT_DISTANCE + 1;
        for (const builtIn of VALID_TICKET_STATUSES) {
            const distance = EditDistance.between(lowered, builtIn);
            if (distance < nearestDistance) {
                nearest = builtIn;
                nearestDistance = distance;
            }
        }
        return nearest;
    }

    /**
     * @throws InvalidTicketStatusError when `text` breaks `CUSTOM_TICKET_STATUS_RULE`.
     * @throws TicketStatusLookalikeError when `text` is a near miss of a built-in status.
     */
    static of(text: string): CustomTicketStatus {
        if (!CustomTicketStatusParser.isValid(text)) {
            throw new InvalidTicketStatusError(text);
        }
        const builtIn = CustomTicketStatusParser.builtInLookalikeOf(text);
        if (builtIn !== undefined) {
            throw new TicketStatusLookalikeError(text, builtIn);
        }
        return text as CustomTicketStatus;
    }
}

/** Levenshtein distance: single-character inserts, deletes and substitutions. */
class EditDistance {
    static between(left: string, right: string): number {
        let previousRow = Array.from({ length: right.length + 1 }, (_, index) => index);
        for (let leftIndex = 1; leftIndex <= left.length; leftIndex++) {
            const row = [leftIndex];
            for (let rightIndex = 1; rightIndex <= right.length; rightIndex++) {
                const substitutionCost = left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1;
                row.push(
                    Math.min(
                        (previousRow[rightIndex] as number) + 1,
                        (row[rightIndex - 1] as number) + 1,
                        (previousRow[rightIndex - 1] as number) + substitutionCost,
                    ),
                );
            }
            previousRow = row;
        }
        return previousRow[right.length] as number;
    }
}
