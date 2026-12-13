/**
 * Ticket ID generation and partial-ID resolution.
 */

import { randomBytes } from "node:crypto";

/** `tid_` marks the current id scheme; older `nid_` ids on disk stay valid (nothing checks the prefix). */
const ID_PREFIX = "tid_";
const ID_SUFFIX = "_e";
/** 36^14 ≈ 6e21 values: collision-free in practice for the rare counter-unavailable case. */
const ID_RANDOM_LENGTH = 14;
const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const ALL_DIGITS = /^[0-9]+$/;

/** Largest multiple of the alphabet size that fits in a byte, for rejection sampling. */
const UNBIASED_BYTE_LIMIT = 256 - (256 % ID_ALPHABET.length);

/** Source of `length` characters drawn from `ID_ALPHABET`; injectable so a test can force all digits. */
export type RandomIdChars = (length: number) => string;

export class TicketId {
    /** `tid_<claimed>_e`: the id for a number claimed from the shared ticket-id counter. */
    static ofCounter(claimed: number): string {
        return `${ID_PREFIX}${claimed}${ID_SUFFIX}`;
    }

    /**
     * `tid_<14 chars of [a-z0-9], at least one letter>_e`: the id when the counter is off or failed.
     *
     * WHY at least one letter: an all-digit random part would be a valid counter id, so it could
     * equal one the counter hands out later.
     */
    static generate(randomChars: RandomIdChars = TicketId.unbiasedRandomChars): string {
        let random = randomChars(ID_RANDOM_LENGTH);
        while (ALL_DIGITS.test(random)) {
            random = randomChars(ID_RANDOM_LENGTH);
        }
        return `${ID_PREFIX}${random}${ID_SUFFIX}`;
    }

    private static unbiasedRandomChars(length: number): string {
        let random = "";
        while (random.length < length) {
            for (const byte of randomBytes(length)) {
                if (byte < UNBIASED_BYTE_LIMIT) {
                    random += ID_ALPHABET[byte % ID_ALPHABET.length];
                    if (random.length === length) {
                        break;
                    }
                }
            }
        }
        return random;
    }
}

/** One candidate the resolver searches. */
export interface IdCandidate {
    readonly id: string;
    readonly path: string;
}

export type IdResolution =
    | { readonly kind: "resolved"; readonly candidate: IdCandidate }
    | { readonly kind: "not-found"; readonly search: string }
    | { readonly kind: "ambiguous"; readonly search: string; readonly candidates: readonly IdCandidate[] };

/**
 * Resolves a user-supplied (possibly partial) ID against known ticket IDs.
 *
 * Tiers: an exact match wins over any number of substring matches; more than one
 * match at the winning tier is an ambiguity. Input is whitespace-trimmed because
 * IDs are routinely pasted by agents.
 */
export class IdResolver {
    constructor(private readonly candidates: readonly IdCandidate[]) {}

    resolve(search: string): IdResolution {
        const trimmed = search.trim();
        const exact = this.candidates.filter((candidate) => candidate.id === trimmed);
        const matches = exact.length > 0 ? exact : this.partialMatches(trimmed);
        const first = matches[0];
        if (first === undefined) {
            return { kind: "not-found", search: trimmed };
        }
        if (matches.length > 1) {
            return { kind: "ambiguous", search: trimmed, candidates: matches };
        }
        return { kind: "resolved", candidate: first };
    }

    /**
     * An empty search matches NOTHING.
     *
     * DIVERGENCE (deliberate): awk `index(s, "")` is 1, so bash resolves `""` to the
     * only ticket in a single-ticket repo and calls it "ambiguous" otherwise. That makes
     * `tk close "$UNSET_VAR"` mutate an arbitrary ticket, so it is treated as a bug, not
     * a contract. Confirmed as a bug by the owner in nid_5g3eta9cf7yi6iukmscxma6wc_e
     * (closed); divergence #9 in docs-internal/migration-to-ts-high-level.md.
     */
    private partialMatches(search: string): readonly IdCandidate[] {
        if (search === "") {
            return [];
        }
        return this.candidates.filter((candidate) => candidate.id.includes(search));
    }
}
