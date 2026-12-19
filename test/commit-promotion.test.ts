/**
 * `CommitPromotion.verdictFor`: when a ticket's recorded commits count as merged. Git is a
 * fake probe here; `Git.commitAncestry` itself is covered in test/git.test.ts and the CLI
 * surface in features/ticket_promote.feature.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CommitPromotion, type CommitAncestryProbe } from "../src/core/commit-promotion.js";
import type { CommitAncestry } from "../src/core/git.js";
import { Ticket } from "../src/core/ticket.js";

const STORE_ROOT = "/store";
const FIELD = "merged_commits";
const INTO = "origin/main";

/** Answers per `<absolute repo dir>:<sha>`; anything unlisted is not yet merged. */
function probeOf(answers: Readonly<Record<string, CommitAncestry>>): CommitAncestryProbe {
    return (repoDir, commit) => answers[`${repoDir}:${commit}`] ?? "not-ancestor";
}

function ticketWithField(rawValue: string | undefined): Ticket {
    const lines = ["---", "id: a", 'title: "a"', "status: leader-merged"];
    if (rawValue !== undefined) {
        lines.push(`${FIELD}: ${rawValue}`);
    }
    return Ticket.parse("/store/_tickets/a.md", [...lines, "---", ""].join("\n"));
}

function verdictOf(rawValue: string | undefined, answers: Readonly<Record<string, CommitAncestry>> = {}) {
    return new CommitPromotion(STORE_ROOT, FIELD, INTO, probeOf(answers)).verdictFor(ticketWithField(rawValue));
}

describe("CommitPromotion.verdictFor", () => {
    it("GIVEN every entry is an ancestor THEN merged", () => {
        const answers = { "/store/app:abc1234": "ancestor", "/store/docs:def5678": "ancestor" } as const;
        assert.deepEqual(verdictOf("[app:abc1234, docs:def5678]", answers), { kind: "merged" });
    });

    it("GIVEN one entry is not yet an ancestor THEN not-merged", () => {
        assert.deepEqual(verdictOf("[app:abc1234, docs:def5678]", { "/store/app:abc1234": "ancestor" }), {
            kind: "not-merged",
        });
    });

    it("GIVEN a single scalar entry THEN it is checked", () => {
        assert.deepEqual(verdictOf("app:abc1234", { "/store/app:abc1234": "ancestor" }), { kind: "merged" });
    });

    it("GIVEN a quoted scalar entry THEN the quotes are dropped", () => {
        assert.deepEqual(verdictOf('"app:abc1234"', { "/store/app:abc1234": "ancestor" }), { kind: "merged" });
    });

    it("GIVEN the store repo itself as `.` THEN its dir is the store root", () => {
        assert.deepEqual(verdictOf("[.:abc1234]", { "/store:abc1234": "ancestor" }), { kind: "merged" });
    });

    it("GIVEN no field THEN no-entries", () => {
        assert.deepEqual(verdictOf(undefined), { kind: "no-entries" });
    });

    it("GIVEN an empty list THEN no-entries", () => {
        assert.deepEqual(verdictOf("[]"), { kind: "no-entries" });
    });

    it("GIVEN an entry without a colon THEN a malformed-entry problem", () => {
        assert.deepEqual(verdictOf("[abc1234]"), {
            kind: "problems",
            issues: [{ entry: "abc1234", problem: "malformed-entry" }],
        });
    });

    it("GIVEN a ref name instead of a sha THEN a malformed-entry problem", () => {
        assert.deepEqual(verdictOf("[app:HEAD]"), { kind: "problems", issues: [{ entry: "app:HEAD", problem: "malformed-entry" }] });
    });

    it("GIVEN an entry git cannot check THEN its problem is reported even when others are merged", () => {
        const answers = { "/store/app:abc1234": "ancestor", "/store/gone:def5678": "missing-repo-dir" } as const;
        assert.deepEqual(verdictOf("[app:abc1234, gone:def5678]", answers), {
            kind: "problems",
            issues: [{ entry: "gone:def5678", problem: "missing-repo-dir" }],
        });
    });

    it("GIVEN several problems THEN all of them are reported", () => {
        const answers = { "/store/app:abc1234": "unknown-commit", "/store/app:def5678": "unknown-ref" } as const;
        const verdict = verdictOf("[app:abc1234, app:def5678]", answers);
        assert.equal(verdict.kind === "problems" ? verdict.issues.length : 0, 2);
    });
});
