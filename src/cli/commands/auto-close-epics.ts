import { EpicAutoClose } from "../../core/epic-auto-close.js";
import { LINE_SEPARATOR } from "../../core/text.js";
import { TICKET_STATUS_CLOSED } from "../../core/ticket.js";
import type { TicketStore } from "../../core/ticket-store.js";
import { TicketStoreRules } from "../../core/ticket-store-rules.js";
import type { CommandEnvironment } from "../command-environment.js";
import { ExitCode } from "../exit-codes.js";

/** Said when the run found nothing: a mutating command that prints nothing looks broken. */
const NOTHING_TO_CLOSE = "No epics to auto-close";

/**
 * `auto-close-epics`: close every epic whose deps and descendants are all done.
 *
 * WHY it is a command and never a side effect of `close`: closing an epic is a statement
 * about a body of work being finished, and the owner's rule is that the tool makes it only
 * when asked to. Nothing else in the CLI triggers it.
 *
 * Reversible by `reopen <id>`, and every closed id is named on stdout, so the run needs no
 * confirmation prompt.
 */
export class AutoCloseEpicsCommand {
    /**
     * WHY the clock is read once for the whole run: the epics closed here are closed by ONE
     * decision, so they carry one `closed_iso` rather than timestamps that drift apart on a
     * large directory. Same reasoning as `StatusCommand`'s single reading.
     */
    static run(store: TicketStore, environment: CommandEnvironment): number {
        const doneStatuses = TicketStoreRules.forStoreRoot(store.storeRoot).doneStatuses;
        const closed = EpicAutoClose.closedEpics(store.loadAll(), environment.clock.nowIso(), doneStatuses);
        for (const epic of closed) {
            store.save(epic);
            // At once, not after the loop: when a later save fails, the closed ones must still be named.
            // `close`'s wording, so the two read alike.
            process.stdout.write(`Updated ${epic.id} -> ${TICKET_STATUS_CLOSED}${LINE_SEPARATOR}`);
        }
        if (closed.length === 0) {
            process.stdout.write(`${NOTHING_TO_CLOSE}${LINE_SEPARATOR}`);
        }
        return ExitCode.SUCCESS;
    }
}
