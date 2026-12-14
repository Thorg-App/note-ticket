/**
 * The id-resolution failures `TicketManager` methods throw. Library-level (not core's)
 * because core reports resolution outcomes as data (`IdResolution`); turning an outcome
 * into a thrown error is this facade's contract.
 */

/** No ticket matched under `IdResolver`'s rules. */
export class TicketNotFoundError extends Error {
    /** @param search the NORMALIZED search: trimmed, and `tid_<digits>_e` for a digit-only one. */
    constructor(readonly search: string) {
        super(`ticket '${search}' not found`);
        this.name = new.target.name;
    }
}

/** More than one ticket matched at the winning tier of `IdResolver`'s rules. */
export class AmbiguousTicketIdError extends Error {
    constructor(
        readonly search: string,
        /** The full ids of every ticket that matched. */
        readonly matchingIds: readonly string[],
    ) {
        super(`ticket id '${search}' is ambiguous: matches ${matchingIds.join(", ")}`);
        this.name = new.target.name;
    }
}
