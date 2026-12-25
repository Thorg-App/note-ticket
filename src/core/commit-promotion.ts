/**
 * Whether a ticket's recorded commits have all landed in a ref — the check behind
 * `promote`. A ticket records them in a frontmatter field the caller names (no field name is
 * built in), one entry per commit: `<repo dir relative to `TicketStore.commitEntriesRoot`>:<sha>`, e.g.
 * `[app:1a2b3c4, docs:5d6e7f8]` (or the same as a YAML block list) or a single scalar `app:1a2b3c4`.
 */

import { join } from "node:path";

import type { CommitAncestry } from "./git.js";
import type { Ticket } from "./ticket.js";

/** Splits `<repo dir>:<sha>`; the LAST colon, because a sha never holds one. */
const ENTRY_SEPARATOR = ":";
/**
 * An abbreviated or full sha. WHY hex only: a ref name (`HEAD`, `main`) in an entry would
 * always "be merged" into itself and promote by accident.
 */
const SHA_PATTERN = /^[0-9a-fA-F]{4,64}$/;

/** The one call this check needs from git; `Git.commitAncestry` in production, a fake in tests. */
export type CommitAncestryProbe = (repoDir: string, commit: string, ref: string) => CommitAncestry;

/** Why one recorded entry could not be checked. The ticket stays as it is. */
export type CommitEntryProblem = "malformed-entry" | "missing-repo-dir" | "not-a-repo" | "unknown-commit" | "unknown-ref";

export interface CommitEntryIssue {
    /** The entry as the ticket spells it. */
    readonly entry: string;
    readonly problem: CommitEntryProblem;
}

/**
 * - `merged`: every entry is an ancestor of the ref — promote.
 * - `not-merged`: every entry could be checked, at least one is not in the ref yet — wait.
 * - `no-entries`: nothing recorded — never promote on an empty list.
 * - `problems`: at least one entry could not be checked — never promote on a guess.
 */
export type CommitPromotionVerdict =
    | { readonly kind: "merged" }
    | { readonly kind: "not-merged" }
    | { readonly kind: "no-entries" }
    | { readonly kind: "problems"; readonly issues: readonly CommitEntryIssue[] };

export class CommitPromotion {
    /**
     * @param entriesRoot the directory the entry repo dirs are relative to (`TicketStore.commitEntriesRoot`).
     * @param commitsField the frontmatter key holding the entries (need not be a declared field).
     * @param intoRef the ref every entry must be an ancestor of, resolved in each entry's repo.
     */
    constructor(
        private readonly entriesRoot: string,
        private readonly commitsField: string,
        private readonly intoRef: string,
        private readonly probe: CommitAncestryProbe,
    ) {}

    /** Every entry is checked, so the user sees all problems of a ticket in one run. */
    verdictFor(ticket: Ticket): CommitPromotionVerdict {
        const entries = ticket.arrayField(this.commitsField);
        if (entries.length === 0) {
            return { kind: "no-entries" };
        }
        const issues: CommitEntryIssue[] = [];
        let allMerged = true;
        for (const entry of entries) {
            const ancestry = this.ancestryOf(entry);
            if (ancestry === "ancestor") {
                continue;
            }
            if (ancestry === "not-ancestor") {
                allMerged = false;
                continue;
            }
            issues.push({ entry, problem: ancestry });
        }
        if (issues.length > 0) {
            return { kind: "problems", issues };
        }
        return allMerged ? { kind: "merged" } : { kind: "not-merged" };
    }

    private ancestryOf(entry: string): CommitAncestry | "malformed-entry" {
        const separator = entry.lastIndexOf(ENTRY_SEPARATOR);
        const repoDir = entry.slice(0, separator);
        const sha = entry.slice(separator + 1);
        if (separator < 0 || repoDir === "" || !SHA_PATTERN.test(sha)) {
            return "malformed-entry";
        }
        return this.probe(join(this.entriesRoot, repoDir), sha, this.intoRef);
    }
}
