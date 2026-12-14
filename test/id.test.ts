import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { IdResolver, TicketId } from "../src/core/id.js";

const ALPHA = "nid_aaaaaaaaaaaaaaaaaaaaaaaaa_e";
const BETA = "nid_bbbbbbbbbbbbbbbbbbbbbbbbb_e";
/** Contains ALPHA's random part as a substring, so a partial can hit both. */
const ALPHA_SUPERSET = "nid_aaaaaaaaaaaaaaaaaaaaaaaaa_ex";

const resolver = new IdResolver([
    { id: ALPHA, path: "/t/a.md" },
    { id: BETA, path: "/t/b.md" },
]);

describe("TicketId.generate", () => {
    it("matches the tid_<14 chars of [a-z0-9]>_e shape", () => {
        assert.match(TicketId.generate(), /^tid_[a-z0-9]{14}_e$/);
    });

    it("uses the whole alphabet, not a biased subset", () => {
        const chars = new Set(Array.from({ length: 200 }, () => TicketId.generate()).join("").split(""));
        assert.equal("abcdefghijklmnopqrstuvwxyz0123456789".split("").every((c) => chars.has(c)), true);
    });

    it("does not repeat", () => {
        const ids = new Set(Array.from({ length: 200 }, () => TicketId.generate()));
        assert.equal(ids.size, 200);
    });

    it("draws again when the random part is all digits, so it can never equal a counter id", () => {
        const draws = ["01234567890123", "0123456789012a"];
        assert.equal(
            TicketId.generate(() => draws.shift() as string),
            "tid_0123456789012a_e",
        );
    });
});

describe("TicketId.ofCounter", () => {
    it("is tid_<claimed>_e", () => {
        assert.equal(TicketId.ofCounter(42), "tid_42_e");
    });
});

describe("IdResolver", () => {
    it("resolves a full id", () => {
        assert.deepEqual(resolver.resolve(ALPHA), { kind: "resolved", candidate: { id: ALPHA, path: "/t/a.md" } });
    });

    it("resolves a unique partial id", () => {
        const resolution = resolver.resolve("aaaaa");
        assert.equal(resolution.kind === "resolved" && resolution.candidate.id, ALPHA);
    });

    it("trims surrounding whitespace", () => {
        const resolution = resolver.resolve(`  ${ALPHA}\n`);
        assert.equal(resolution.kind === "resolved" && resolution.candidate.id, ALPHA);
    });

    it("reports an unknown id as not found", () => {
        assert.deepEqual(resolver.resolve("nid_zzz"), { kind: "not-found", search: "nid_zzz" });
    });

    it("reports a partial matching several tickets as ambiguous", () => {
        assert.equal(resolver.resolve("nid_").kind, "ambiguous");
    });

    it("lists every ambiguous candidate", () => {
        const resolution = resolver.resolve("nid_");
        assert.deepEqual(resolution.kind === "ambiguous" && resolution.candidates.map((c) => c.id), [ALPHA, BETA]);
    });

    // Exact beats partial: the search string IS one ticket's id, so the fact that it is
    // also a substring of another id must not make it ambiguous.
    it("prefers an exact match over a substring match", () => {
        const withSuperset = new IdResolver([
            { id: ALPHA, path: "/t/a.md" },
            { id: ALPHA_SUPERSET, path: "/t/a2.md" },
        ]);
        const resolution = withSuperset.resolve(ALPHA);
        assert.equal(resolution.kind === "resolved" && resolution.candidate.id, ALPHA);
    });

    it("reports duplicate exact ids as ambiguous", () => {
        const duplicated = new IdResolver([
            { id: ALPHA, path: "/t/a.md" },
            { id: ALPHA, path: "/t/copy.md" },
        ]);
        assert.equal(duplicated.resolve(ALPHA).kind, "ambiguous");
    });

    /**
     * DIVERGENCE (deliberate, ticket nid_5g3eta9cf7yi6iukmscxma6wc_e): awk
     * `index(s, "")` is 1, so bash resolves `""` to the sole ticket in a one-ticket repo
     * and reports "ambiguous" otherwise. Here an empty search never resolves, in a repo
     * of any size, so `tk close "$UNSET_VAR"` cannot mutate an arbitrary ticket.
     */
    it("does not match everything on an empty search", () => {
        assert.equal(resolver.resolve("").kind, "not-found");
    });

    it("does not resolve an empty search even when only one ticket exists", () => {
        assert.equal(new IdResolver([{ id: ALPHA, path: "/t/a.md" }]).resolve("").kind, "not-found");
    });

    it("does not resolve a whitespace-only search", () => {
        assert.equal(resolver.resolve("   ").kind, "not-found");
    });

    it("reports not found when there are no tickets", () => {
        assert.equal(new IdResolver([]).resolve(ALPHA).kind, "not-found");
    });
});

/** Divergence #24: a digit-only search names the counter id `tid_<digits>_e` exactly. */
describe("IdResolver with a digit-only search", () => {
    const COUNTER_7 = "tid_7_e";
    const COUNTER_17 = "tid_17_e";
    const COUNTER_123 = "tid_123_e";
    /** A random fallback id whose random part holds the digits `7` and `12`. */
    const RANDOM_WITH_DIGITS = "tid_a7b12cdefghijk_e";
    const LEGACY_WITH_DIGITS = "nid_7aaaaaaaaaaaaaaaaaaaaaa12_e";
    const counterResolver = new IdResolver([
        { id: COUNTER_7, path: "/t/7.md" },
        { id: COUNTER_17, path: "/t/17.md" },
        { id: COUNTER_123, path: "/t/123.md" },
        { id: RANDOM_WITH_DIGITS, path: "/t/r.md" },
        { id: LEGACY_WITH_DIGITS, path: "/t/n.md" },
    ]);

    function resolvedId(search: string): string | false {
        const resolution = counterResolver.resolve(search);
        return resolution.kind === "resolved" && resolution.candidate.id;
    }

    it("resolves the digits to tid_<digits>_e", () => {
        assert.equal(resolvedId("7"), COUNTER_7);
    });

    it("trims surrounding whitespace before testing for digits", () => {
        assert.equal(resolvedId(" 17\n"), COUNTER_17);
    });

    it("drops leading zeros", () => {
        assert.equal(resolvedId("007"), COUNTER_7);
    });

    it("reports a miss as tid_<digits>_e not found, even when a substring would match", () => {
        assert.deepEqual(counterResolver.resolve("12"), { kind: "not-found", search: "tid_12_e" });
    });

    it("keeps a lone zero as tid_0_e", () => {
        assert.deepEqual(counterResolver.resolve("000"), { kind: "not-found", search: "tid_0_e" });
    });

    it("still prefers a ticket whose id is literally the digits", () => {
        const withDigitId = new IdResolver([
            { id: "7", path: "/t/digits.md" },
            { id: COUNTER_7, path: "/t/7.md" },
        ]);
        const resolution = withDigitId.resolve("7");
        assert.equal(resolution.kind === "resolved" && resolution.candidate.path, "/t/digits.md");
    });

    it("still resolves a partial with a non-digit to a random tid_ id", () => {
        assert.equal(resolvedId("a7b"), RANDOM_WITH_DIGITS);
    });

    it("still resolves a partial with a non-digit to a legacy nid_ id", () => {
        assert.equal(resolvedId("nid_7"), LEGACY_WITH_DIGITS);
    });
});
