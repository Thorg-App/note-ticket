/**
 * What a store's config says about the VALUE of a declared field: its type, limits and help
 * line. A field without any of these keys has no schema and takes every one-line value.
 */

import { FrontmatterValue } from "./frontmatter.js";
import { charactersOf } from "./text.js";
import type { Ticket } from "./ticket.js";

export const FIELD_TYPE_TEXT = "text";
export const FIELD_TYPE_ENUM = "enum";
export const FIELD_TYPE_DATE = "date";
export const FIELD_TYPE_LIST = "list";
const FIELD_TYPES = [FIELD_TYPE_TEXT, FIELD_TYPE_ENUM, FIELD_TYPE_DATE, FIELD_TYPE_LIST] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

const TYPE_KEY = "type";
const VALUES_KEY = "values";
const MAX_LENGTH_KEY = "max_length";
const HELP_KEY = "help";
const LINE_BREAK = /[\r\n]/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** An enum value: one word, so it needs no shell quotes. */
const ENUM_VALUE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** The config's text is wrong. `TicketStoreRules` adds the config path and the field name. */
export class FieldSchemaError extends Error {}

export class FieldSchema {
    private constructor(
        /** `undefined`: a help line only, values stay free. */
        readonly type: FieldType | undefined,
        /** The allowed values; empty unless `type` is `enum`. */
        readonly values: readonly string[],
        /** Longest `text` value in characters; `undefined` for no limit. */
        readonly maxLength: number | undefined,
        /** One line for the help; empty for none. */
        readonly help: string,
    ) {}

    /**
     * The schema in one `fields` entry, `undefined` when the entry has no schema key.
     *
     * @throws FieldSchemaError for a bad schema key.
     */
    static parsed(entry: Record<string, unknown>): FieldSchema | undefined {
        const keys = [TYPE_KEY, VALUES_KEY, MAX_LENGTH_KEY, HELP_KEY];
        if (keys.every((key) => entry[key] === undefined)) {
            return undefined;
        }
        const type = FieldSchema.typeOf(entry[TYPE_KEY]);
        return new FieldSchema(
            type,
            FieldSchema.valuesOf(entry[VALUES_KEY], type),
            FieldSchema.maxLengthOf(entry[MAX_LENGTH_KEY], type),
            FieldSchema.helpOf(entry[HELP_KEY]),
        );
    }

    /** What the field takes, for the help and the refusal; empty when values are free. */
    get valueRule(): string {
        switch (this.type) {
            case FIELD_TYPE_ENUM:
                return `one of: ${this.values.join(", ")}`;
            case FIELD_TYPE_DATE:
                return "a date YYYY-MM-DD";
            case FIELD_TYPE_LIST:
                return "a list [a, b]";
            case FIELD_TYPE_TEXT:
                return this.maxLength === undefined ? "text" : `text, at most ${this.maxLength} characters`;
            case undefined:
                return "";
        }
    }

    /** Why `value` (not empty, one line) is refused, e.g. `must be a date YYYY-MM-DD`; `undefined` when it is fine. */
    problemOf(value: string): string | undefined {
        if (this.accepts(value)) {
            return undefined;
        }
        const length = this.type === FIELD_TYPE_TEXT ? ` (this one has ${charactersOf(value).length})` : "";
        return `must be ${this.valueRule}${length}`;
    }

    /** `value` as its frontmatter line holds it. */
    rawValueOf(value: string): string {
        switch (this.type) {
            case FIELD_TYPE_TEXT:
            // WHY an enum too: YAML would read the values `1.10` and `true` as a number and a boolean.
            case FIELD_TYPE_ENUM:
                return FrontmatterValue.serializeText(value);
            case FIELD_TYPE_LIST:
                return FrontmatterValue.quotedArray(value);
            default:
                return value;
        }
    }

    /** The same check for a value already on disk: a list MAY also be a YAML block list there. */
    problemIn(ticket: Ticket, name: string): string | undefined {
        const value = ticket.textField(name);
        return value === "" ? undefined : this.problemOf(value);
    }

    private accepts(value: string): boolean {
        switch (this.type) {
            case FIELD_TYPE_ENUM:
                return this.values.includes(value);
            case FIELD_TYPE_DATE:
                return FieldSchema.isDate(value);
            case FIELD_TYPE_LIST:
                return FrontmatterValue.isArray(value);
            case FIELD_TYPE_TEXT:
                return this.maxLength === undefined || charactersOf(value).length <= this.maxLength;
            case undefined:
                return true;
        }
    }

    /** A real day as `YYYY-MM-DD`. WHY the round trip: `new Date("2026-02-30")` is either invalid or another day, never this text. */
    static isDate(value: string): boolean {
        const time = ISO_DATE.test(value) ? Date.parse(`${value}T00:00:00Z`) : Number.NaN;
        return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
    }

    private static typeOf(value: unknown): FieldType | undefined {
        if (value === undefined) {
            return undefined;
        }
        const type = FIELD_TYPES.find((known) => known === value);
        if (type === undefined) {
            throw new FieldSchemaError(
                `with "${TYPE_KEY}": ${JSON.stringify(value)}, which must be one of: ${FIELD_TYPES.join(", ")}`,
            );
        }
        return type;
    }

    private static valuesOf(value: unknown, type: FieldType | undefined): readonly string[] {
        if ((value !== undefined) !== (type === FIELD_TYPE_ENUM)) {
            throw new FieldSchemaError(`where "${VALUES_KEY}" and "${TYPE_KEY}": "${FIELD_TYPE_ENUM}" do not come together`);
        }
        if (value === undefined) {
            return [];
        }
        const isValid =
            Array.isArray(value) &&
            value.length > 0 &&
            value.every((item) => typeof item === "string" && ENUM_VALUE_PATTERN.test(item));
        if (!isValid) {
            throw new FieldSchemaError(`with "${VALUES_KEY}" that is not a non-empty list of single words`);
        }
        return value as string[];
    }

    private static maxLengthOf(value: unknown, type: FieldType | undefined): number | undefined {
        if (value === undefined) {
            return undefined;
        }
        if (type !== FIELD_TYPE_TEXT || typeof value !== "number" || !Number.isInteger(value) || value < 1) {
            throw new FieldSchemaError(
                `with "${MAX_LENGTH_KEY}", which must be a whole number above 0 and needs "${TYPE_KEY}": "${FIELD_TYPE_TEXT}"`,
            );
        }
        return value;
    }

    private static helpOf(value: unknown): string {
        if (value === undefined) {
            return "";
        }
        if (typeof value !== "string" || LINE_BREAK.test(value)) {
            throw new FieldSchemaError(`with "${HELP_KEY}" that is not one line of text`);
        }
        return value;
    }
}
