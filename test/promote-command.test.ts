/**
 * `promote`'s argument parsing. The run itself (git, files, output) is covered end to end in
 * features/ticket_promote.feature.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CliError, UsageError } from "../src/cli/cli-error.js";
import { PromoteOptionsParser } from "../src/cli/commands/promote.js";

const PROGRAM = "ticket";
const ALL_FLAGS = ["--from", "a-done", "--to", "b-done", "--commits-field", "merged", "--into", "main"];

describe("PromoteOptionsParser.parse", () => {
    it("GIVEN all four flags THEN reads each value", () => {
        assert.deepEqual(PromoteOptionsParser.parse(ALL_FLAGS, PROGRAM), {
            from: "a-done",
            to: "b-done",
            commitsField: "merged",
            into: "main",
        });
    });

    it("GIVEN --flag=value spellings THEN reads them too", () => {
        const options = PromoteOptionsParser.parse(["--from=a", "--to=b", "--commits-field=m", "--into=origin/main"], PROGRAM);
        assert.equal(options.into, "origin/main");
    });

    for (const missing of ["--from", "--to", "--commits-field", "--into"]) {
        it(`GIVEN no ${missing} THEN a usage error`, () => {
            const index = ALL_FLAGS.indexOf(missing);
            const args = [...ALL_FLAGS.slice(0, index), ...ALL_FLAGS.slice(index + 2)];
            assert.throws(() => PromoteOptionsParser.parse(args, PROGRAM), UsageError);
        });
    }

    it("GIVEN a flag without its value THEN a usage error", () => {
        assert.throws(() => PromoteOptionsParser.parse([...ALL_FLAGS, "--into"], PROGRAM), UsageError);
    });

    it("GIVEN an unknown flag THEN a usage error", () => {
        assert.throws(() => PromoteOptionsParser.parse([...ALL_FLAGS, "--force"], PROGRAM), UsageError);
    });

    it("GIVEN the same --from and --to THEN an error naming both", () => {
        const args = ALL_FLAGS.map((arg) => (arg === "b-done" ? "a-done" : arg));
        assert.throws(() => PromoteOptionsParser.parse(args, PROGRAM), /--from and --to are both 'a-done'/);
    });

    it("GIVEN a --to that status would refuse THEN the status error", () => {
        const args = ALL_FLAGS.map((arg) => (arg === "b-done" ? "bad status" : arg));
        assert.throws(
            () => PromoteOptionsParser.parse(args, PROGRAM),
            (error: unknown) => error instanceof CliError && !(error instanceof UsageError) && /invalid status 'bad status'/.test(error.message),
        );
    });
});
