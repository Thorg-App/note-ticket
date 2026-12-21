import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    CustomTicketStatusParser,
    InvalidTicketStatusError,
    TicketStatusLookalikeError,
} from "../src/core/custom-ticket-status.js";

describe("CustomTicketStatusParser", () => {
    for (const valid of ["p2", "backlog", "Waiting_on-QA", "2", "old", "follow-up", "closed__dropped", "todo", "wip", "reopen", "spec", "pinned"]) {
        it(`GIVEN '${valid}' WHEN validated THEN it is accepted`, () => {
            assert.equal(CustomTicketStatusParser.of(valid), valid);
        });
    }

    for (const invalid of ["", "p 2", "a:b", "-p2", "_p2", '"p2"', "p2\nid: x"]) {
        it(`GIVEN ${JSON.stringify(invalid)} WHEN validated THEN InvalidTicketStatusError is thrown`, () => {
            assert.throws(() => CustomTicketStatusParser.of(invalid), InvalidTicketStatusError);
        });
    }

    // Near misses of a built-in status are typos, not custom statuses (tid_949_e, top repo).
    for (const [nearMiss, builtIn] of [
        ["queud", "queued"],
        ["Queued", "queued"],
        ["in-progress", "in_progress"],
        ["inprogress", "in_progress"],
        ["puntd", "punted"],
        ["Closd", "closed"],
    ]) {
        it(`GIVEN '${nearMiss}' WHEN validated THEN it is refused as a lookalike of '${builtIn}'`, () => {
            assert.throws(
                () => CustomTicketStatusParser.of(nearMiss as string),
                (error: unknown) => error instanceof TicketStatusLookalikeError && error.builtIn === builtIn,
            );
        });
    }
});
