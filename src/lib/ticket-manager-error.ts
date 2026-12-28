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

/**
 * `setStatus(id, "closed")` on a ticket whose tag the store's config lists under
 * `plain_close_refused_for_tags`. Nothing was written.
 */
export class PlainCloseRefusedError extends Error {
    constructor(
        readonly ticketId: string,
        /** The configured tag the ticket carries. */
        readonly tag: string,
        /** The store's `done_statuses`, then its `dropped_statuses`: what to close the ticket with instead. May be empty. */
        readonly allowedStatuses: readonly string[],
    ) {
        const fix =
            allowedStatuses.length === 0
                ? "The store lists no done_statuses to close it with: add them to its ticket_config.json, or remove the tag."
                : `Close it with one of: ${allowedStatuses.join(", ")}.`;
        super(`ticket ${ticketId} is tagged '${tag}'; plain 'closed' is refused for it. ${fix}`);
        this.name = new.target.name;
    }
}

/**
 * `setStatus` to a status that is neither built in nor configured, on a ticket whose tag the store's
 * config lists under `known_statuses_only_for_tags`. Nothing was written.
 */
export class UnknownStatusRefusedError extends Error {
    constructor(
        readonly ticketId: string,
        /** The configured tag the ticket carries. */
        readonly tag: string,
        readonly status: string,
        /** The built-in statuses, then the configured closing ones; no `closed` where the ticket refuses it. */
        readonly allowedStatuses: readonly string[],
    ) {
        super(
            `ticket ${ticketId} is tagged '${tag}'; status '${status}' is refused for it. ` +
                `Use one of: ${allowedStatuses.join(", ")}.`,
        );
        this.name = new.target.name;
    }
}
