import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { HttpPost, HttpPostResult } from "../src/core/sync-http-post.js";
import { type AsyncHttpPost, CounterTicketIdSource, DEFAULT_TICKET_ID_COUNTER_URL, TICKET_ID_COUNTER_URL_ENV } from "../src/core/ticket-id-counter.js";

const URL = "http://counter.test/";
const RANDOM_ID = /^tid_[a-z0-9]{14}_e$/;

/** Answers every post with `result` and records what was asked. */
class FakeHttpPost implements HttpPost {
    readonly requests: { url: string; jsonBody: string; timeoutMs: number }[] = [];

    constructor(private readonly result: HttpPostResult) {}

    post(url: string, jsonBody: string, timeoutMs: number): HttpPostResult {
        this.requests.push({ url, jsonBody, timeoutMs });
        return this.result;
    }
}

function nextIdFor(result: HttpPostResult): { id: string; warnings: string[]; http: FakeHttpPost } {
    const warnings: string[] = [];
    const http = new FakeHttpPost(result);
    const id = new CounterTicketIdSource(URL, http, (warning) => warnings.push(warning)).next();
    return { id, warnings, http };
}

const ok = (body: string): HttpPostResult => ({ kind: "response", status: 200, body });

describe("CounterTicketIdSource.next on success", () => {
    const outcome = nextIdFor(ok('{"name":"ticket","claimed":824}'));

    it("is tid_<claimed>_e", () => {
        assert.equal(outcome.id, "tid_824_e");
    });

    it("warns nothing", () => {
        assert.deepEqual(outcome.warnings, []);
    });

    it("claims from the ticket counter", () => {
        assert.deepEqual(JSON.parse(outcome.http.requests[0]?.jsonBody ?? ""), { name: "ticket" });
    });

    it("bounds the request with a short timeout", () => {
        assert.equal((outcome.http.requests[0]?.timeoutMs ?? Infinity) <= 5000, true);
    });
});

describe("CounterTicketIdSource.next on failure", () => {
    const failures: [string, HttpPostResult][] = [
        ["network error", { kind: "failed", reason: "ECONNREFUSED" }],
        ["timeout", { kind: "failed", reason: "TimeoutError" }],
        ["non-200", { kind: "response", status: 500, body: '{"error":"x"}' }],
        ["malformed JSON", ok("not json")],
        ["JSON null", ok("null")],
        ["missing claimed", ok('{"name":"ticket"}')],
        ["zero claimed", ok('{"claimed":0}')],
        ["negative claimed", ok('{"claimed":-3}')],
        ["fractional claimed", ok('{"claimed":1.5}')],
        ["string claimed", ok('{"claimed":"7"}')],
    ];
    for (const [name, result] of failures) {
        it(`${name}: falls back to a random tid_ id`, () => {
            assert.match(nextIdFor(result).id, RANDOM_ID);
        });

        it(`${name}: warns once, naming the id it used`, () => {
            const { id, warnings } = nextIdFor(result);
            assert.equal(warnings.length === 1 && warnings[0]?.includes(id), true);
        });
    }
});

describe("CounterTicketIdSource.forEnvironment", () => {
    it("an empty TICKET_ID_COUNTER_URL gives random ids without warning", () => {
        const warnings: string[] = [];
        const id = CounterTicketIdSource.forEnvironment({ TICKET_ID_COUNTER_URL: "" }, (w) => warnings.push(w))();
        assert.equal(RANDOM_ID.test(id) && warnings.length === 0, true);
    });

    it("the default URL is https", () => {
        assert.match(DEFAULT_TICKET_ID_COUNTER_URL, /^https:\/\//);
    });
});

describe("CounterTicketIdSource.nextAsync", () => {
    const env = { [TICKET_ID_COUNTER_URL_ENV]: URL };
    const claims = (post: AsyncHttpPost, warnings: string[] = []): Promise<string> =>
        CounterTicketIdSource.nextAsync(env, post, (warning) => warnings.push(warning));

    it("is tid_<claimed>_e", async () => {
        assert.equal(await claims(() => Promise.resolve(ok('{"claimed":824}'))), "tid_824_e");
    });

    it("falls back to a random id with one warning when the post rejects", async () => {
        const warnings: string[] = [];
        assert.match(await claims(() => Promise.reject(new Error("offline")), warnings), RANDOM_ID);
        assert.equal(warnings.length, 1);
        assert.match(warnings[0] ?? "", /offline/);
    });

    it("posts nothing and warns nothing when the counter is turned off", async () => {
        const unexpected = (): never => assert.fail("must not be called");
        const id = await CounterTicketIdSource.nextAsync({ [TICKET_ID_COUNTER_URL_ENV]: "" }, unexpected, unexpected);
        assert.match(id, RANDOM_ID);
    });
});
