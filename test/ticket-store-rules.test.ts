/**
 * Store rules from `ticket_config.json` (declared fields, tags_required, ...): parsing and the
 * pure checks. The CLI surface is covered by features/ticket_config_fields.feature.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";

import { CreateOptionsParser } from "../src/cli/commands/create.js";
import { CliError, UsageError } from "../src/cli/cli-error.js";
import { ListOptions } from "../src/cli/list-options.js";
import { Ticket } from "../src/core/ticket.js";
import { TICKET_CONFIG_RELATIVE_PATH, TicketConfigError } from "../src/core/ticket-config.js";
import { TicketStoreRules } from "../src/core/ticket-store-rules.js";

const CONFIG_PATH = "/top/.config/ticket/ticket_config.json";

function rulesOf(config: Record<string, unknown>): TicketStoreRules {
    return TicketStoreRules.parsed(CONFIG_PATH, config);
}

function configErrorOf(config: Record<string, unknown>): TicketConfigError {
    try {
        rulesOf(config);
    } catch (error) {
        assert.ok(error instanceof TicketConfigError, `expected a TicketConfigError, got ${String(error)}`);
        return error;
    }
    return assert.fail("expected the config to be refused");
}

function ticketWith(lines: readonly string[]): Ticket {
    return Ticket.parse("/t/a.md", ["---", "id: a", 'title: "a"', "status: open", ...lines, "---", ""].join("\n"));
}

describe("TicketStoreRules.parsed defaults", () => {
    it("GIVEN an empty config THEN nothing changes the defaults", () => {
        assert.equal(rulesOf({}).changesDefaults, false);
    });

    it("GIVEN an empty config THEN the git default assignee stays on", () => {
        assert.equal(rulesOf({}).defaultAssigneeFromGit, true);
    });

    it("GIVEN a field without required THEN it is optional", () => {
        assert.deepEqual(rulesOf({ fields: [{ name: "leader" }] }).declaredFields, [{ name: "leader", required: false }]);
    });

    it("GIVEN fields THEN their names keep config order", () => {
        const rules = rulesOf({ fields: [{ name: "walk" }, { name: "leader" }] });
        assert.deepEqual(rules.declaredFieldNames, ["walk", "leader"]);
    });
});

describe("TicketStoreRules.parsed errors", () => {
    it("GIVEN fields that is not a list THEN fails", () => {
        assert.match(configErrorOf({ fields: { name: "leader" } }).message, /"fields" that is not a list/);
    });

    it("GIVEN a field entry that is not an object THEN fails", () => {
        assert.match(configErrorOf({ fields: ["leader"] }).message, /entry "leader" that is not an object/);
    });

    it("GIVEN an uppercase field name THEN fails naming the rule", () => {
        assert.match(configErrorOf({ fields: [{ name: "Leader" }] }).message, /must be lowercase/);
    });

    it("GIVEN a field without a name THEN fails", () => {
        assert.match(configErrorOf({ fields: [{ required: true }] }).message, /"name": undefined/);
    });

    for (const reserved of ["status", "assignee", "created_iso", "full_path", "design", "tag", "limit"]) {
        it(`GIVEN the reserved name ${reserved} THEN fails`, () => {
            assert.match(configErrorOf({ fields: [{ name: reserved }] }).message, /built-in ticket key or flag/);
        });
    }

    it("GIVEN a field declared twice THEN fails", () => {
        assert.match(configErrorOf({ fields: [{ name: "walk" }, { name: "walk" }] }).message, /"walk" twice/);
    });

    it("GIVEN a non-boolean required THEN fails", () => {
        assert.match(configErrorOf({ fields: [{ name: "walk", required: "yes" }] }).message, /"required": "yes"/);
    });

    for (const key of ["default_assignee_from_git", "tags_required", "commit_ticket_changes"]) {
        it(`GIVEN a non-boolean ${key} THEN fails`, () => {
            assert.match(configErrorOf({ [key]: 1 }).message, new RegExp(`"${key}": 1, which must be true or false`));
        });
    }

    it("GIVEN a bad rule THEN the error names the config", () => {
        assert.equal(configErrorOf({ tags_required: 1 }).configPath, CONFIG_PATH);
    });
});

describe("TicketStoreRules.forStoreRoot", () => {
    it("GIVEN no config file THEN answers NONE", () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "store-rules-test-")));
        try {
            assert.equal(TicketStoreRules.forStoreRoot(root), TicketStoreRules.NONE);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("GIVEN a config file THEN reads its rules", () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "store-rules-test-")));
        try {
            const path = join(root, TICKET_CONFIG_RELATIVE_PATH);
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, JSON.stringify({ tags_required: true }));
            assert.equal(TicketStoreRules.forStoreRoot(root).tagsRequired, true);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe("TicketStoreRules done_statuses", () => {
    it("GIVEN no done_statuses THEN only closed counts as closed", () => {
        assert.equal(rulesOf({}).doneStatuses.countsAsClosed("closed__merged"), false);
    });

    it("GIVEN done_statuses THEN a listed status counts as closed", () => {
        assert.equal(rulesOf({ done_statuses: ["closed__merged"] }).doneStatuses.countsAsClosed("closed__merged"), true);
    });

    it("GIVEN done_statuses THEN the rules change the defaults", () => {
        assert.equal(rulesOf({ done_statuses: ["closed__merged"] }).changesDefaults, true);
    });

    it("GIVEN done_statuses that is not a list THEN fails", () => {
        assert.match(configErrorOf({ done_statuses: "closed__merged" }).message, /"done_statuses" that is not a list of strings/);
    });

    it("GIVEN a done status breaking the custom-status rule THEN fails naming the rule", () => {
        assert.match(configErrorOf({ done_statuses: ["closed merged"] }).message, /a custom status may contain only letters/);
    });

    it("GIVEN a near miss of a built-in status in done_statuses THEN fails naming the built-in", () => {
        assert.match(configErrorOf({ done_statuses: ["queud"] }).message, /looks like the built-in status 'queued'/);
    });

    it("GIVEN a near miss of a built-in status in done_statuses THEN does not advise the built-in, which it refuses", () => {
        assert.doesNotMatch(configErrorOf({ done_statuses: ["queud"] }).message, /Use 'queued'/);
    });

    it("GIVEN queued in done_statuses THEN fails as a built-in status", () => {
        assert.match(configErrorOf({ done_statuses: ["queued"] }).message, /built-in status "queued"/);
    });

    it("GIVEN a built-in status in done_statuses THEN fails", () => {
        assert.match(configErrorOf({ done_statuses: ["open"] }).message, /built-in status "open"/);
    });
});

describe("TicketStoreRules done_statuses_for_same_field", () => {
    const FIELDS = [{ name: "leader" }];

    it("GIVEN a status and a declared field THEN the mapping is read", () => {
        const rules = rulesOf({ fields: FIELDS, done_statuses_for_same_field: { closed__leader: "leader" } });
        assert.deepEqual([...rules.doneStatuses.sameField], [["closed__leader", "leader"]]);
    });

    it("GIVEN such a status THEN it does not count as closed for the whole store", () => {
        const rules = rulesOf({ fields: FIELDS, done_statuses_for_same_field: { closed__leader: "leader" } });
        assert.equal(rules.doneStatuses.countsAsClosed("closed__leader"), false);
    });

    const BAD: ReadonlyArray<readonly [string, Record<string, unknown>, RegExp]> = [
        ["a list", { done_statuses_for_same_field: ["closed__leader"] }, /"done_statuses_for_same_field" that is not an object/],
        ["an undeclared field", { done_statuses_for_same_field: { closed__leader: "leader" } }, /must be a field declared in "fields"/],
        ["a non-text field", { done_statuses_for_same_field: { closed__leader: 1 } }, /must be a field declared in "fields"/],
        ["a built-in status", { done_statuses_for_same_field: { closed: "leader" } }, /built-in status "closed" in "done_statuses_for_same_field"/],
        [
            "a status that is in done_statuses too",
            { fields: FIELDS, done_statuses: ["closed__leader"], done_statuses_for_same_field: { closed__leader: "leader" } },
            /in both "done_statuses" and "done_statuses_for_same_field"/,
        ],
    ];
    for (const [name, config, message] of BAD) {
        it(`GIVEN ${name} THEN fails`, () => {
            assert.match(configErrorOf(config).message, message);
        });
    }

    it("GIVEN a declared field named queued_behind THEN fails as a built-in key", () => {
        assert.match(configErrorOf({ fields: [{ name: "queued_behind" }] }).message, /built-in ticket key/);
    });
});

describe("TicketStoreRules plain_close_refused_for_tags", () => {
    const rules = rulesOf({ plain_close_refused_for_tags: ["agent-task"] });

    it("GIVEN a ticket with the tag THEN plain closed is refused naming the tag", () => {
        assert.equal(rules.plainCloseRefusedTag(ticketWith(["tags: [ui, agent-task]"]), "closed"), "agent-task");
    });

    it("GIVEN a ticket with the tag THEN a done status is allowed", () => {
        assert.equal(rules.plainCloseRefusedTag(ticketWith(["tags: [agent-task]"]), "closed__merged"), undefined);
    });

    it("GIVEN a ticket without the tag THEN plain closed is allowed", () => {
        assert.equal(rules.plainCloseRefusedTag(ticketWith(["tags: [ui]"]), "closed"), undefined);
    });

    it("GIVEN no such key THEN plain closed is allowed for any tag", () => {
        assert.equal(rulesOf({}).plainCloseRefusedTag(ticketWith(["tags: [agent-task]"]), "closed"), undefined);
    });

    it("GIVEN a tag with a comma THEN fails", () => {
        assert.match(configErrorOf({ plain_close_refused_for_tags: ["a,b"] }).message, /without spaces, commas or brackets/);
    });
});

describe("TicketStoreRules.missingOnCreate", () => {
    const rules = rulesOf({ tags_required: true, fields: [{ name: "mechanic", required: true }, { name: "walk" }] });

    it("GIVEN no tags THEN names tags first", () => {
        assert.equal(rules.missingOnCreate("", new Map())?.what, "tags");
    });

    it("GIVEN only blank tags THEN names tags", () => {
        assert.equal(rules.missingOnCreate(" , ", new Map([["mechanic", "m"]]))?.what, "tags");
    });

    it("GIVEN tags and no required field THEN names its flag", () => {
        assert.equal(rules.missingOnCreate("a", new Map())?.flagUsage, "--mechanic <value>");
    });

    it("GIVEN an empty required value THEN it counts as missing", () => {
        assert.equal(rules.missingOnCreate("a", new Map([["mechanic", ""]]))?.what, "mechanic");
    });

    it("GIVEN everything required THEN nothing is missing", () => {
        assert.equal(rules.missingOnCreate("a", new Map([["mechanic", "m"]])), undefined);
    });
});

describe("CreateOptionsParser with declared fields", () => {
    it("GIVEN flags out of config order THEN values come back in config order", () => {
        const options = CreateOptionsParser.parse(["--walk", "w", "--leader", "l"], ["leader", "walk"]);
        assert.deepEqual([...options.declaredFieldValues], [["leader", "l"], ["walk", "w"]]);
    });

    it("GIVEN no declaration THEN a field flag is an unknown option", () => {
        assert.throws(() => CreateOptionsParser.parse(["--leader", "l"]), UsageError);
    });

    it("GIVEN a declared flag at the end THEN it requires a value", () => {
        assert.throws(() => CreateOptionsParser.parse(["--leader"], ["leader"]), CliError);
    });

    it("GIVEN a value with a line break THEN it is refused", () => {
        assert.throws(() => CreateOptionsParser.parse(["--leader", "a\nstatus: closed"], ["leader"]), /must be one line/);
    });
});

describe("ListOptions with declared fields", () => {
    it("GIVEN --<field>=X THEN matches the ticket with that value", () => {
        const filter = ListOptions.parse(["--leader=bob"], ["leader"]).filter;
        assert.equal(filter.matches(ticketWith(["leader: bob"])), true);
    });

    it("GIVEN --<field>=X THEN skips a ticket with another value", () => {
        const filter = ListOptions.parse(["--leader=bob"], ["leader"]).filter;
        assert.equal(filter.matches(ticketWith(["leader: ann"])), false);
    });

    it("GIVEN --<field> X THEN skips a ticket without the field", () => {
        const filter = ListOptions.parse(["--leader", "bob"], ["leader"]).filter;
        assert.equal(filter.matches(ticketWith([])), false);
    });

    it("GIVEN a field filter and -a THEN both must hold", () => {
        const filter = ListOptions.parse(["--leader=bob", "-a", "x"], ["leader"]).filter;
        assert.equal(filter.matches(ticketWith(["leader: bob", "assignee: y"])), false);
    });

    it("GIVEN a field filter THEN ignoringStatus keeps it", () => {
        const filter = ListOptions.parse(["--leader=bob"], ["leader"]).filterIgnoringStatus;
        assert.equal(filter.matches(ticketWith(["leader: ann"])), false);
    });

    it("GIVEN no declaration THEN --<field>=X is skipped as before", () => {
        assert.equal(ListOptions.parse(["--leader=bob"]).filter.matches(ticketWith([])), true);
    });

    it("GIVEN a field name that prefixes another THEN each flag selects its own field", () => {
        const filter = ListOptions.parse(["--walk_id=7"], ["walk", "walk_id"]).filter;
        assert.equal(filter.matches(ticketWith(["walk_id: 7"])), true);
    });
});
