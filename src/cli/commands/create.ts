import {
    type CreateOptions,
    CreateOptionsDefaults,
    NewTicketDocument,
    type NewTicketFacts,
} from "../../core/new-ticket.js";
import { TicketRelation } from "../../core/ticket-relations.js";
import { Slug } from "../../core/slug.js";
import { Ticket, TicketField } from "../../core/ticket.js";
import type { TicketStore } from "../../core/ticket-store.js";
import { TicketStoreRules } from "../../core/ticket-store-rules.js";
import { CliError, UsageError } from "../cli-error.js";
import type { CommandEnvironment } from "../command-environment.js";
import { ExitCode } from "../exit-codes.js";
import { DeclaredFieldFlag } from "../declared-field-flag.js";
import { TicketChangeCommit } from "../ticket-change-commit.js";
import { RelationSideWriter } from "../relation-side-writer.js";
import { ReplacedTicketNote } from "../replaced-ticket-note.js";
import { TicketLookup } from "../ticket-lookup.js";
import { LINE_SEPARATOR } from "../../core/text.js";

/** Bash `-*)` arm: any argument starting with a hyphen that is not a known flag. */
const OPTION_PREFIX = "-";
const UNKNOWN_OPTION_MESSAGE = "Unknown option: ";
/** An empty assignee writes no `assignee:` line. */
const NO_ASSIGNEE = "";
/** What the ticket commit message says `create` did. */
const CREATE_ACTION = "create";

const LEADER_FLAG = DeclaredFieldFlag.of(TicketField.LEADER);

const REPLACES_FLAG = "--replaces";
const ID_SEPARATOR = ",";

/** The raw values of the CLI: `CreateOptions` plus what the library's `create` does not take. */
export interface CreateArguments extends CreateOptions {
    /** Old tickets, as typed (maybe partial ids). */
    readonly replaces: readonly string[];
}

type MutableCreateOptions = { -readonly [K in keyof CreateOptions]: CreateOptions[K] };

/** The `-d`-style options: every field except the declared ones, which have no fixed flag. */
type BuiltInOptionKey = Exclude<keyof CreateOptions, "declaredFieldValues">;

/** Flag spellings bash accepts, each taking the next argument as its value. */
const VALUE_FLAGS: ReadonlyMap<string, BuiltInOptionKey> = new Map([
    ["-d", "description"],
    ["--description", "description"],
    ["--design", "design"],
    ["--acceptance", "acceptance"],
    ["-p", "priority"],
    ["--priority", "priority"],
    ["-t", "type"],
    ["--type", "type"],
    ["-a", "assignee"],
    ["--assignee", "assignee"],
    [LEADER_FLAG, "leader"],
    ["--external-ref", "externalRef"],
    ["--parent", "parent"],
    ["--tags", "tags"],
]);

export class CreateOptionsParser {
    /**
     * @throws UsageError for an unknown flag — bash prints `Unknown option: <arg>` with NO
     *   `Error: ` prefix and exits 1.
     * @throws CliError when a flag ends the argument list. DIVERGENCE (deliberate): bash
     *   dereferences `$2` under `set -u` and dies with the shell's own
     *   `./ticket: line 308: $2: unbound variable`, which names a line of the script and
     *   tells the user nothing. Same exit code 1, actionable message.
     */
    static parse(args: readonly string[], declaredFieldNames: readonly string[] = []): CreateArguments {
        const options: MutableCreateOptions = CreateOptionsDefaults.resolved({});
        const declaredFlags = new Map(declaredFieldNames.map((name) => [DeclaredFieldFlag.of(name), name]));
        const declaredValues = new Map<string, string>();
        const replaces: string[] = [];
        let index = 0;
        while (index < args.length) {
            const arg = args[index] as string;
            const flag = VALUE_FLAGS.get(arg);
            const declaredName = declaredFlags.get(arg);
            if (flag !== undefined || declaredName !== undefined || arg === REPLACES_FLAG) {
                const value = args[index + 1];
                if (value === undefined) {
                    throw new CliError(`option '${arg}' requires a value`);
                }
                // A built-in flag wins, so a config that still declares `leader` never writes it twice.
                if (arg === REPLACES_FLAG) {
                    // WHY added up, unlike the other flags: dropping an old ticket silently would lose its relation.
                    replaces.push(...(value === "" ? [] : value.split(ID_SEPARATOR)));
                } else if (flag !== undefined) {
                    options[flag] = arg === LEADER_FLAG ? DeclaredFieldFlag.writableValue(arg, value) : value;
                } else {
                    declaredValues.set(declaredName as string, DeclaredFieldFlag.writableValue(arg, value));
                }
                index += 2;
                continue;
            }
            if (arg.startsWith(OPTION_PREFIX)) {
                throw new UsageError([`${UNKNOWN_OPTION_MESSAGE}${arg}`]);
            }
            // Bash assigns `title="$1"` on every positional, so the LAST one wins.
            options.title = arg;
            index += 1;
        }
        // Config order, not argument order: the file layout must not depend on how flags were typed.
        options.declaredFieldValues = new Map(
            declaredFieldNames.filter((name) => declaredValues.has(name)).map((name) => [name, declaredValues.get(name) as string]),
        );
        return { ...options, replaces };
    }
}

/**
 * `create [title] [flags]`: write a new ticket at the top level of the tickets directory
 * and print it as one JSON line.
 */
export class CreateCommand {
    static run(store: TicketStore, args: readonly string[], environment: CommandEnvironment): number {
        const rules = TicketStoreRules.forStoreRoot(store.storeRoot);
        const typed = CreateOptionsParser.parse(args, rules.declaredFieldNames);
        const options: CreateOptions = {
            ...typed,
            // WHY the leader too: a config may declare it with a type, but its flag is built in.
            leader: DeclaredFieldFlag.checkedValue(TicketField.LEADER, typed.leader, rules),
            declaredFieldValues: new Map(
                [...typed.declaredFieldValues].map(([name, value]) => [
                    name,
                    DeclaredFieldFlag.checkedValue(name, value, rules),
                ]),
            ),
        };
        // WHY before the id: a refused ticket must not claim a number from the counter.
        CreateCommand.requireStoreRules(rules, options, environment.programName);
        // WHY these ids first: an unresolvable one must fail before an id is claimed from
        // the counter (a remote write and up to a few seconds of waiting).
        const parentId = CreateCommand.parentId(store, options.parent);
        const replaced = CreateCommand.replacedTickets(store, typed.replaces);
        const facts: NewTicketFacts = {
            id: environment.newTicketId(),
            now: environment.clock.nowIso(),
            parentId,
            replacedIds: replaced.map((ticket) => ticket.id),
            assignee: options.assignee ?? (rules.defaultAssigneeFromGit ? environment.defaultAssignee() : NO_ASSIGNEE),
            createdFromDir: store.createdFromDir(environment.workingDirectory()),
        };
        const title = NewTicketDocument.titleOf(options);
        const filename = Slug.uniqueFilename(title, (candidate) => store.topLevelFileExists(candidate));
        const ticket = new Ticket(store.pathForNewTicket(filename), NewTicketDocument.of(options, facts));
        store.saveNew(ticket);
        process.stdout.write(`${ticket.toJsonText()}${LINE_SEPARATOR}`);
        const committed = TicketChangeCommit.after(rules, ticket, CREATE_ACTION, environment);
        const updated = CreateCommand.updateReplaced(store, rules, ticket, replaced, environment);
        return updated === ExitCode.SUCCESS ? committed : updated;
    }

    /**
     * Writes `replaced_by` into the old tickets, after the new one is safe on disk. All text goes
     * to stderr: stdout is the one JSON line.
     *
     * WHY every error is caught, a defect included: the new ticket exists. The user MUST learn how
     * to complete it, and MUST NOT see a plain failure that invites a second `create`.
     */
    private static updateReplaced(
        store: TicketStore,
        rules: TicketStoreRules,
        ticket: Ticket,
        replaced: readonly Ticket[],
        environment: CommandEnvironment,
    ): number {
        const writer = new RelationSideWriter(store, rules, environment);
        let exitCode: number = ExitCode.SUCCESS;
        for (const old of replaced) {
            try {
                const written = writer.add(TicketRelation.REPLACED_BY, old, [ticket.id]);
                process.stderr.write(ReplacedTicketNote.of(written.ticket, rules.doneStatuses));
                exitCode = exitCode === ExitCode.SUCCESS ? written.exitCode : exitCode;
            } catch (error) {
                const reason = error instanceof Error ? error.message : String(error);
                process.stderr.write(
                    `Warning: ${reason}${LINE_SEPARATOR}` +
                        `${ticket.id} is created; run: ${environment.programName} replaces ${ticket.id} ${old.id}${LINE_SEPARATOR}`,
                );
                exitCode = ExitCode.REPLACED_TICKET_NOT_UPDATED;
            }
        }
        return exitCode;
    }

    /** @throws CliError when an id cannot be resolved — nothing is written in that case. */
    private static replacedTickets(store: TicketStore, searches: readonly string[]): readonly Ticket[] {
        return searches.length === 0 ? [] : TicketLookup.distinctByIds(store.loadAll(), searches);
    }

    /** @throws CliError naming the missing flag and the config that requires it — nothing is written. */
    private static requireStoreRules(rules: TicketStoreRules, options: CreateOptions, programName: string): void {
        // WHY the leader too: a config may still declare it, with `required`.
        const values = new Map([...options.declaredFieldValues, [TicketField.LEADER, options.leader]]);
        const missing = rules.missingOnCreate(options.tags, values);
        if (missing !== undefined) {
            const hint = missing.what === TicketField.TAGS ? `. Tags in use: ${programName} tags [topic...]` : "";
            throw new CliError(
                `this ticket store requires ${missing.what}: pass ${missing.flagUsage} (set in ${rules.configPath})${hint}`,
            );
        }
    }

    /**
     * `--parent` accepts a partial id and is stored as the FULL one, so the parent link does
     * not depend on which abbreviation happened to be unique on the day.
     *
     * @throws CliError when the parent cannot be resolved — nothing is written in that case.
     */
    private static parentId(store: TicketStore, parent: string): string {
        if (parent === "") {
            return "";
        }
        return TicketLookup.byId(store.loadAll(), parent).id;
    }
}
