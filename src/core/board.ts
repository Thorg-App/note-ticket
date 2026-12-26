/**
 * The board: a store's tickets sorted into the sections its config names. Each ticket is in
 * the FIRST section it fits, so nothing shows twice. The sections are config, so the tool
 * itself knows no role and no workflow.
 */

import { TicketOrder } from "./dep-graph.js";
import type { DoneStatuses } from "./done-statuses.js";
import { FIELD_TYPE_DATE, FIELD_TYPE_ENUM, FIELD_TYPE_LIST, FieldSchema } from "./field-schema.js";
import { type Ticket, TICKET_STATUS_QUEUED, TicketField } from "./ticket.js";
import { TicketQueue } from "./ticket-queue.js";

const SECTIONS_KEY = "sections";
const TITLE_KEY = "title";
const WHERE_KEY = "where";
const SHOW_KEY = "show";
const EXPECT_KEY = "expect";
const LIMIT_KEY = "limit";
const SECTION_KEYS: readonly string[] = [TITLE_KEY, WHERE_KEY, SHOW_KEY, EXPECT_KEY, LIMIT_KEY];

/** `where` words for a field, next to a list of values. */
const DUE = "due";
const LATER = "later";
type DateWord = typeof DUE | typeof LATER;

/**
 * A `where` value for `status`: a queued ticket with an unclosed dependency.
 * WHY this spelling: a CLI that does not know the value just finds no match, while a new `board`
 * key would make every command of it fail. No stored status can hold a `:`.
 */
const STATUS_QUEUED_BLOCKED = `${TICKET_STATUS_QUEUED}:blocked`;

/** Length of `2026-12-23` in an ISO timestamp. */
const ISO_DATE_LENGTH = 10;

/** The config's text is wrong. `TicketStoreRules` adds the config path. */
export class BoardConfigError extends Error {}

/** One `where` entry: the field holds one of `values`, or a date that is due / still ahead. */
interface FieldCondition {
    readonly field: string;
    readonly test: readonly string[] | DateWord;
    /** The field is a list: one item among `test` is enough. */
    readonly isList: boolean;
}

export interface BoardSection {
    readonly title: string;
    /** ALL must hold. */
    readonly where: readonly FieldCondition[];
    /** Fields to print, in this order. */
    readonly show: readonly string[];
    /** Fields every ticket here should have; the board says so when one is missing. */
    readonly expect: readonly string[];
    /** Most tickets to print; `undefined` for all. */
    readonly limit: number | undefined;
}

/** A section with its tickets, in the order to print them. */
export interface FilledBoardSection {
    readonly section: BoardSection;
    readonly tickets: readonly Ticket[];
}

export interface Board {
    /** Every section, in config order, empty ones too. */
    readonly sections: readonly FilledBoardSection[];
    /** Tickets that fit no section and are not done. */
    readonly unplaced: readonly Ticket[];
}

/** What the layout needs to know of a declared field (`DeclaredField`). */
interface BoardField {
    readonly name: string;
    readonly schema?: FieldSchema;
}

/** Fields a section MAY name; the value is the schema of a declared field that has one. */
type KnownFields = ReadonlyMap<string, FieldSchema | undefined>;

/** A `where` value that a ticket without the field matches. */
const NO_VALUE = "";

/** The `board` key of a store's config. */
export class BoardLayout {
    private constructor(readonly sections: readonly BoardSection[]) {}

    /**
     * @param declaredFields what `where`, `show` and `expect` MAY name, next to the built-in fields.
     * @throws BoardConfigError for a bad layout.
     */
    static parsed(value: unknown, declaredFields: readonly BoardField[]): BoardLayout {
        const sections = BoardLayout.record(value, "the board")[SECTIONS_KEY];
        if (!Array.isArray(sections) || sections.length === 0) {
            throw new BoardConfigError(`needs a non-empty list "${SECTIONS_KEY}"`);
        }
        const builtIn = [
            TicketField.STATUS,
            TicketField.PRIORITY,
            TicketField.TYPE,
            TicketField.ASSIGNEE,
            TicketField.LEADER,
        ];
        const known: KnownFields = new Map([
            ...builtIn.map((name) => [name, undefined] as const),
            ...declaredFields.map(({ name, schema }) => [name, schema] as const),
        ]);
        return new BoardLayout(sections.map((entry) => BoardLayout.sectionOf(entry, known)));
    }

    /**
     * @param shown the tickets to place.
     * @param all every ticket of the store: a queued ticket's place depends on tickets that are not shown.
     * @param nowIso decides which dates are due (UTC).
     */
    filledWith(shown: readonly Ticket[], all: readonly Ticket[], doneStatuses: DoneStatuses, nowIso: string): Board {
        const today = nowIso.slice(0, ISO_DATE_LENGTH);
        const queuedEntries = TicketQueue.build(all, doneStatuses).entries.filter(
            ({ ticket }) => ticket.status === TICKET_STATUS_QUEUED,
        );
        const queuePositions = new Map(queuedEntries.map(({ ticket }, position) => [ticket.id, position]));
        const blockedIds = new Set(
            queuedEntries.filter(({ state }) => state === "blocked").map(({ ticket }) => ticket.id),
        );
        const placed = new Map<BoardSection, Ticket[]>(this.sections.map((section) => [section, []]));
        const unplaced: Ticket[] = [];
        for (const ticket of shown) {
            const section = this.sections.find((candidate) => BoardLayout.fits(ticket, candidate, today, blockedIds));
            if (section !== undefined) {
                placed.get(section)?.push(ticket);
            } else if (!doneStatuses.meansWorkIsOver(ticket.status)) {
                unplaced.push(ticket);
            }
        }
        return {
            sections: this.sections.map((section) => ({
                section,
                tickets: (placed.get(section) ?? []).sort(BoardLayout.order(section, queuePositions)),
            })),
            unplaced,
        };
    }

    private static fits(
        ticket: Ticket,
        section: BoardSection,
        today: string,
        blockedIds: ReadonlySet<string>,
    ): boolean {
        return section.where.every(({ field, test, isList }) => {
            if (isList) {
                const items = ticket.arrayField(field);
                return (items.length === 0 ? [NO_VALUE] : items).some((item) => test.includes(item));
            }
            if (field === TicketField.STATUS && blockedIds.has(ticket.id) && test.includes(STATUS_QUEUED_BLOCKED)) {
                return true;
            }
            const value = field === TicketField.PRIORITY ? ticket.priority : ticket.textField(field);
            if (test === DUE) {
                // WHY a malformed date is due: `2026-9-1` sorts after `2026-12-23` and would stay "later" for good.
                return value !== NO_VALUE && (value <= today || !FieldSchema.isDate(value));
            }
            return test === LATER ? value > today && FieldSchema.isDate(value) : test.includes(value);
        });
    }

    /** The section's date first, then the queue's own order (queued tickets come first), then priority and id. */
    private static order(
        section: BoardSection,
        queuePositions: ReadonlyMap<string, number>,
    ): (left: Ticket, right: Ticket) => number {
        const dateField = section.where.find(({ test }) => test === DUE || test === LATER)?.field;
        const dateOf = (ticket: Ticket) => (dateField === undefined ? "" : ticket.textField(dateField));
        const positionOf = (ticket: Ticket) => queuePositions.get(ticket.id) ?? Number.MAX_SAFE_INTEGER;
        return (left, right) =>
            TicketOrder.compareText(dateOf(left), dateOf(right)) ||
            positionOf(left) - positionOf(right) ||
            TicketOrder.byPriorityThenId(left, right);
    }

    private static sectionOf(value: unknown, known: KnownFields): BoardSection {
        const entry = BoardLayout.record(value, "a section");
        const title = entry[TITLE_KEY];
        if (typeof title !== "string" || title === "") {
            throw new BoardConfigError(`has a section without a "${TITLE_KEY}"`);
        }
        const name = `section "${title}"`;
        const unknownKey = Object.keys(entry).find((key) => !SECTION_KEYS.includes(key));
        if (unknownKey !== undefined) {
            throw new BoardConfigError(`has "${unknownKey}" in ${name}, which takes only: ${SECTION_KEYS.join(", ")}`);
        }
        const limit = entry[LIMIT_KEY];
        if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1)) {
            throw new BoardConfigError(`has "${LIMIT_KEY}" in ${name} that is not a whole number above 0`);
        }
        return {
            title,
            where: BoardLayout.whereOf(entry[WHERE_KEY], name, known),
            show: BoardLayout.fieldsOf(entry[SHOW_KEY], SHOW_KEY, name, known),
            expect: BoardLayout.fieldsOf(entry[EXPECT_KEY], EXPECT_KEY, name, known),
            limit,
        };
    }

    private static whereOf(value: unknown, name: string, known: KnownFields): readonly FieldCondition[] {
        const entries = Object.entries(BoardLayout.record(value, `"${WHERE_KEY}" in ${name}`));
        if (entries.length === 0) {
            throw new BoardConfigError(`has an empty "${WHERE_KEY}" in ${name}`);
        }
        return entries.map(([field, test]) => {
            BoardLayout.requireKnown(field, name, known);
            const schema = known.get(field);
            if (test === DUE || test === LATER) {
                if (schema?.type !== FIELD_TYPE_DATE) {
                    throw new BoardConfigError(
                        `has "${field}": "${test}" in ${name}, but "${field}" is not a field of type "${FIELD_TYPE_DATE}"`,
                    );
                }
                return { field, test, isList: false };
            }
            if (!BoardLayout.isTextList(test) || test.length === 0) {
                throw new BoardConfigError(
                    `has "${field}" in ${name} that is not a list of values, "${DUE}" or "${LATER}"`,
                );
            }
            const impossible =
                schema?.type === FIELD_TYPE_ENUM
                    ? test.find((value) => value !== NO_VALUE && !schema.values.includes(value))
                    : undefined;
            if (impossible !== undefined) {
                throw new BoardConfigError(
                    `has "${field}": "${impossible}" in ${name}, which "${field}" never holds. It takes ${schema?.valueRule}`,
                );
            }
            return { field, test, isList: schema?.type === FIELD_TYPE_LIST };
        });
    }

    private static fieldsOf(value: unknown, key: string, name: string, known: KnownFields): readonly string[] {
        if (value === undefined) {
            return [];
        }
        if (!BoardLayout.isTextList(value)) {
            throw new BoardConfigError(`has "${key}" in ${name} that is not a list of field names`);
        }
        value.forEach((field) => BoardLayout.requireKnown(field, name, known));
        return value;
    }

    private static requireKnown(field: string, name: string, known: KnownFields): void {
        if (!known.has(field)) {
            throw new BoardConfigError(`names the field "${field}" in ${name}. Known fields: ${[...known.keys()].join(", ")}`);
        }
    }

    private static isTextList(value: unknown): value is readonly string[] {
        return Array.isArray(value) && value.every((item) => typeof item === "string");
    }

    private static record(value: unknown, what: string): Record<string, unknown> {
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
            throw new BoardConfigError(`needs ${what} to be an object`);
        }
        return value as Record<string, unknown>;
    }
}
