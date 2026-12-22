/**
 * The per-store rules a ticket config may declare: extra frontmatter fields and how `create`
 * and the write commands behave. No config, or a config without these keys, is exactly the
 * behavior of a store that never heard of them.
 */

import { join } from "node:path";

import { CUSTOM_TICKET_STATUS_RULE, type CustomTicketStatus, CustomTicketStatusParser } from "./custom-ticket-status.js";
import { DoneStatuses } from "./done-statuses.js";
import { JSON_KEY_FULL_PATH, TICKET_STATUS_CLOSED, type Ticket, TicketField, VALID_TICKET_STATUSES } from "./ticket.js";
import { TICKET_CONFIG_RELATIVE_PATH, TicketConfig, TicketConfigError } from "./ticket-config.js";

/** Config key: the list of declared fields. */
export const FIELDS_KEY = "fields";
/** Config key: `false` makes `create` without `-a` write no `assignee` line. */
export const DEFAULT_ASSIGNEE_FROM_GIT_KEY = "default_assignee_from_git";
/** Config key: `true` makes `create` refuse a ticket without tags. */
export const TAGS_REQUIRED_KEY = "tags_required";
/** Config key: `true` commits each ticket change made by `create`, `set` and the status commands. */
export const COMMIT_TICKET_CHANGES_KEY = "commit_ticket_changes";
/** Config key: custom statuses that count as closed (`DoneStatuses`). */
export const DONE_STATUSES_KEY = "done_statuses";
/** Config key: `{<custom status>: <declared field>}`, closed only for a dependent with the same field value. */
export const DONE_STATUSES_FOR_SAME_FIELD_KEY = "done_statuses_for_same_field";
/** Config key: tags whose tickets MUST NOT be set to plain `closed`. */
export const PLAIN_CLOSE_REFUSED_FOR_TAGS_KEY = "plain_close_refused_for_tags";

/** Config key: free text appended to the plain-close refusal (e.g. when to use each done status). */
export const PLAIN_CLOSE_HINT_KEY = "plain_close_hint";

const FIELD_NAME_KEY = "name";
const FIELD_REQUIRED_KEY = "required";

/** Lowercase, so a field name is also a plain `--<name>` flag. */
const FIELD_NAME_PATTERN = /^[a-z][a-z0-9_]*$/;
const FIELD_NAME_RULE = "lowercase [a-z][a-z0-9_]*";

/** One tag as `tags: [a, b]` stores it: no whitespace, comma or bracket, which would split or end the list. */
const TAG_PATTERN = /^[^\s,[\]]+$/;
const TAG_RULE = "a non-empty tag without spaces, commas or brackets";

/**
 * Names a declared field MUST NOT take: every frontmatter key this tool writes, the key `query`
 * appends, and the words already used as `create` flags (`--description`, ...) or list flags
 * (`--tag=`, `--limit=`), so `--<name>` never means two things.
 */
const RESERVED_FIELD_NAMES: ReadonlySet<string> = new Set([
    TicketField.ID,
    TicketField.TITLE,
    TicketField.STATUS,
    TicketField.DEPS,
    TicketField.QUEUED_BEHIND,
    TicketField.LINKS,
    TicketField.CREATED_ISO,
    TicketField.STATUS_UPDATED_ISO,
    TicketField.CLOSED_ISO,
    TicketField.TYPE,
    TicketField.PRIORITY,
    TicketField.ASSIGNEE,
    TicketField.EXTERNAL_REF,
    TicketField.PARENT,
    TicketField.CREATED_FROM_DIR,
    TicketField.TAGS,
    TicketField.PROFILE,
    JSON_KEY_FULL_PATH,
    "description",
    "design",
    "acceptance",
    "tag",
    "limit",
]);

const RULES_FIX_HINT = "Fix that rule (see `ticket --help-full-cli`), or remove it.";

/** A frontmatter key the store's config adds; `create --<name> <value>` sets it. */
export interface DeclaredField {
    readonly name: string;
    /** `create` refuses a ticket without it. */
    readonly required: boolean;
}

/** A rule `create` broke: what is missing and the flag that supplies it. */
export interface MissingCreateValue {
    /** `tags` or a declared field's name. */
    readonly what: string;
    /** The flag and a value placeholder, e.g. `--tags a,b`. */
    readonly flagUsage: string;
}

/**
 * The rules of one ticket store, read from the config of the directory that holds `_tickets`.
 *
 * WHY the store root's config and no other: that is the file which already decides WHERE the
 * tickets live (the shared-store config that won, or a config at the git root), so the rules
 * and the store can never come from two different files.
 */
export class TicketStoreRules {
    /** A store without a config, or with a config that sets none of the rule keys. */
    static readonly NONE = new TicketStoreRules(undefined, [], true, false, false, DoneStatuses.NONE, [], "");

    private constructor(
        /** The config these rules came from; `undefined` for `NONE`. */
        readonly configPath: string | undefined,
        /** In config order, which is also the order `create` writes them. */
        readonly declaredFields: readonly DeclaredField[],
        readonly defaultAssigneeFromGit: boolean,
        readonly tagsRequired: boolean,
        readonly commitTicketChanges: boolean,
        readonly doneStatuses: DoneStatuses,
        /** Tickets carrying any of these tags MUST NOT be set to plain `closed`. */
        readonly plainCloseRefusedForTags: readonly string[],
        /** Text appended to the plain-close refusal; empty for none. */
        readonly plainCloseHint: string,
    ) {}

    /**
     * The rules of the store whose `_tickets` sits in `storeRoot`.
     *
     * @throws TicketConfigError for a config that is not a JSON object or holds a bad rule.
     * @throws FileSystemError when the OS refuses to read the config.
     */
    static forStoreRoot(storeRoot: string): TicketStoreRules {
        const configPath = join(storeRoot, TICKET_CONFIG_RELATIVE_PATH);
        const config = TicketConfig.objectIfPresent(configPath);
        return config === undefined ? TicketStoreRules.NONE : TicketStoreRules.parsed(configPath, config);
    }

    /** @throws TicketConfigError for a bad rule. */
    static parsed(configPath: string, config: Record<string, unknown>): TicketStoreRules {
        const declaredFields = TicketStoreRules.declaredFieldsOf(configPath, config[FIELDS_KEY]);
        const doneStatuses = TicketStoreRules.doneStatusesOf(configPath, config[DONE_STATUSES_KEY]);
        return new TicketStoreRules(
            configPath,
            declaredFields,
            TicketStoreRules.booleanOf(configPath, config, DEFAULT_ASSIGNEE_FROM_GIT_KEY, true),
            TicketStoreRules.booleanOf(configPath, config, TAGS_REQUIRED_KEY, false),
            TicketStoreRules.booleanOf(configPath, config, COMMIT_TICKET_CHANGES_KEY, false),
            new DoneStatuses(
                doneStatuses,
                TicketStoreRules.sameFieldDoneStatusesOf(
                    configPath,
                    config[DONE_STATUSES_FOR_SAME_FIELD_KEY],
                    declaredFields,
                    doneStatuses,
                ),
            ),
            TicketStoreRules.refusedTagsOf(configPath, config[PLAIN_CLOSE_REFUSED_FOR_TAGS_KEY]),
            TicketStoreRules.hintOf(configPath, config[PLAIN_CLOSE_HINT_KEY]),
        );
    }

    get declaredFieldNames(): readonly string[] {
        return this.declaredFields.map((field) => field.name);
    }

    /** `true` when any rule differs from a store without a config. */
    get changesDefaults(): boolean {
        return (
            this.declaredFields.length > 0 ||
            !this.defaultAssigneeFromGit ||
            this.tagsRequired ||
            this.commitTicketChanges ||
            this.doneStatuses.custom.length > 0 ||
            this.doneStatuses.sameField.size > 0 ||
            this.plainCloseRefusedForTags.length > 0
        );
    }

    /**
     * The refused tag that forbids moving `ticket` to `status`, or `undefined` when the move is
     * allowed. Only plain `closed` is ever refused; a ticket that is ALREADY closed is not
     * judged here, only a new write of `closed` is.
     */
    plainCloseRefusedTag(ticket: Ticket, status: string): string | undefined {
        if (status !== TICKET_STATUS_CLOSED) {
            return undefined;
        }
        return this.plainCloseRefusedForTags.find((tag) => ticket.hasTag(tag));
    }

    /**
     * The first value `create` needs and did not get: tags first, then the required declared
     * fields in config order. `undefined` when the ticket may be written.
     *
     * @param tags the comma-separated `--tags` text as typed.
     * @param declaredValues declared field name -> value; an empty value counts as missing.
     */
    missingOnCreate(tags: string, declaredValues: ReadonlyMap<string, string>): MissingCreateValue | undefined {
        if (this.tagsRequired && !tags.split(",").some((tag) => tag.trim() !== "")) {
            return { what: TicketField.TAGS, flagUsage: "--tags a,b" };
        }
        const missing = this.declaredFields.find(
            (field) => field.required && (declaredValues.get(field.name) ?? "") === "",
        );
        return missing === undefined ? undefined : { what: missing.name, flagUsage: `--${missing.name} <value>` };
    }

    private static doneStatusesOf(configPath: string, value: unknown): DoneStatuses["custom"] {
        return TicketStoreRules.stringListOf(configPath, DONE_STATUSES_KEY, value).map((status) =>
            TicketStoreRules.doneStatusOf(configPath, DONE_STATUSES_KEY, status),
        );
    }

    /** WHY built-in names are refused: `closed` is closed already, and `open` as "done" would be a contradiction. */
    private static doneStatusOf(configPath: string, key: string, status: string): CustomTicketStatus {
        if (VALID_TICKET_STATUSES.some((builtIn) => builtIn === status)) {
            throw new TicketConfigError(
                configPath,
                `lists the built-in status "${status}" in "${key}", which takes custom statuses only`,
                RULES_FIX_HINT,
            );
        }
        if (!CustomTicketStatusParser.isValid(status)) {
            throw new TicketConfigError(
                configPath,
                `lists "${status}" in "${key}"; a custom status may contain only ${CUSTOM_TICKET_STATUS_RULE}`,
                RULES_FIX_HINT,
            );
        }
        // WHY not TicketStatusLookalikeError's text: its "Use '<built-in>'" is refused here (above).
        const builtIn = CustomTicketStatusParser.builtInLookalikeOf(status);
        if (builtIn !== undefined) {
            throw new TicketConfigError(
                configPath,
                `lists "${status}" in "${key}", which looks like the built-in status '${builtIn}'; ` +
                    "pick a custom name that is not this close to a built-in status",
                RULES_FIX_HINT,
            );
        }
        return CustomTicketStatusParser.of(status);
    }

    private static sameFieldDoneStatusesOf(
        configPath: string,
        value: unknown,
        declaredFields: readonly DeclaredField[],
        doneStatuses: DoneStatuses["custom"],
    ): DoneStatuses["sameField"] {
        const key = DONE_STATUSES_FOR_SAME_FIELD_KEY;
        if (value === undefined) {
            return new Map();
        }
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
            throw new TicketConfigError(
                configPath,
                `has "${key}" that is not an object like {"closed__merged-branch": "leader"}`,
                RULES_FIX_HINT,
            );
        }
        return new Map(
            Object.entries(value).map(([statusText, field]) => {
                const status = TicketStoreRules.doneStatusOf(configPath, key, statusText);
                if (doneStatuses.includes(status)) {
                    throw new TicketConfigError(
                        configPath,
                        `lists "${status}" in both "${DONE_STATUSES_KEY}" and "${key}"; keep it in one`,
                        RULES_FIX_HINT,
                    );
                }
                if (!declaredFields.some((declared) => declared.name === field)) {
                    throw new TicketConfigError(
                        configPath,
                        `has "${key}" with "${status}": ${JSON.stringify(field)}, which must be a field declared in "${FIELDS_KEY}"`,
                        RULES_FIX_HINT,
                    );
                }
                return [status, field as string];
            }),
        );
    }

    private static hintOf(configPath: string, value: unknown): string {
        if (value === undefined) {
            return "";
        }
        if (typeof value !== "string") {
            throw new TicketConfigError(configPath, `"${PLAIN_CLOSE_HINT_KEY}" must be a string`, RULES_FIX_HINT);
        }
        return value;
    }

    private static refusedTagsOf(configPath: string, value: unknown): readonly string[] {
        const tags = TicketStoreRules.stringListOf(configPath, PLAIN_CLOSE_REFUSED_FOR_TAGS_KEY, value);
        const bad = tags.find((tag) => !TAG_PATTERN.test(tag));
        if (bad !== undefined) {
            throw new TicketConfigError(
                configPath,
                `lists ${JSON.stringify(bad)} in "${PLAIN_CLOSE_REFUSED_FOR_TAGS_KEY}", which must be ${TAG_RULE}`,
                RULES_FIX_HINT,
            );
        }
        return tags;
    }

    /** An absent key is the empty list. */
    private static stringListOf(configPath: string, key: string, value: unknown): readonly string[] {
        if (value === undefined) {
            return [];
        }
        if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
            throw new TicketConfigError(configPath, `has "${key}" that is not a list of strings`, RULES_FIX_HINT);
        }
        return value as string[];
    }

    private static declaredFieldsOf(configPath: string, value: unknown): readonly DeclaredField[] {
        if (value === undefined) {
            return [];
        }
        if (!Array.isArray(value)) {
            throw new TicketConfigError(configPath, `has "${FIELDS_KEY}" that is not a list`, RULES_FIX_HINT);
        }
        const fields = value.map((entry) => TicketStoreRules.declaredFieldOf(configPath, entry));
        const seen = new Set<string>();
        for (const field of fields) {
            if (seen.has(field.name)) {
                throw new TicketConfigError(
                    configPath,
                    `declares the field "${field.name}" twice in "${FIELDS_KEY}"`,
                    RULES_FIX_HINT,
                );
            }
            seen.add(field.name);
        }
        return fields;
    }

    private static declaredFieldOf(configPath: string, entry: unknown): DeclaredField {
        if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
            throw new TicketConfigError(
                configPath,
                `has a "${FIELDS_KEY}" entry ${JSON.stringify(entry)} that is not an object like {"${FIELD_NAME_KEY}": "leader"}`,
                RULES_FIX_HINT,
            );
        }
        const record = entry as Record<string, unknown>;
        const name = record[FIELD_NAME_KEY];
        if (typeof name !== "string" || !FIELD_NAME_PATTERN.test(name)) {
            throw new TicketConfigError(
                configPath,
                `has a "${FIELDS_KEY}" entry with "${FIELD_NAME_KEY}": ${JSON.stringify(name)}, which must be ${FIELD_NAME_RULE}`,
                RULES_FIX_HINT,
            );
        }
        if (RESERVED_FIELD_NAMES.has(name)) {
            throw new TicketConfigError(
                configPath,
                `declares the field "${name}", which is a built-in ticket key or flag`,
                RULES_FIX_HINT,
            );
        }
        const required = record[FIELD_REQUIRED_KEY] ?? false;
        if (typeof required !== "boolean") {
            throw new TicketConfigError(
                configPath,
                `has the field "${name}" with "${FIELD_REQUIRED_KEY}": ${JSON.stringify(required)}, which must be true or false`,
                RULES_FIX_HINT,
            );
        }
        return { name, required };
    }

    private static booleanOf(
        configPath: string,
        config: Record<string, unknown>,
        key: string,
        defaultValue: boolean,
    ): boolean {
        const value = config[key] ?? defaultValue;
        if (typeof value !== "boolean") {
            throw new TicketConfigError(
                configPath,
                `has "${key}": ${JSON.stringify(value)}, which must be true or false`,
                RULES_FIX_HINT,
            );
        }
        return value;
    }
}
