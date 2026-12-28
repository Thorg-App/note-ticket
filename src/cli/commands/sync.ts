import type { Ticket } from "../../core/ticket.js";
import { CorruptTicketFileError } from "../../core/ticket-file-error.js";
import { SyncSession } from "../../core/sync-session.js";
import { SyncWorkspace } from "../../core/sync-workspace.js";
import { LINE_SEPARATOR } from "../../core/text.js";
import type { TicketStore } from "../../core/ticket-store.js";
import { TicketStoreRules } from "../../core/ticket-store-rules.js";
import { SyncFailure, type SyncReport, TicketSync } from "../../core/ticket-sync.js";
import { BackgroundSync, SYNC_BACKGROUND_FLAG } from "../background-sync.js";
import { CliError, UsageError } from "../cli-error.js";
import type { CommandEnvironment } from "../command-environment.js";
import { ExitCode } from "../exit-codes.js";
import type { StoreResolver } from "../store-resolver.js";

/** `sync`: share the ticket changes of this store with the other people, and bring in theirs. */
export class SyncCommand {
    static run(stores: StoreResolver, args: readonly string[], environment: CommandEnvironment): number {
        const [flag, backgroundTicketsDir] = args;
        if (flag === SYNC_BACKGROUND_FLAG && backgroundTicketsDir !== undefined) {
            SyncCommand.session(backgroundTicketsDir, false).session.runInBackground();
            return ExitCode.SUCCESS;
        }
        if (args.length > 0) {
            throw new UsageError([`Usage: ${environment.programName} sync`]);
        }
        const store = stores.forSyncCommand();
        const { ticketsDir } = store;
        try {
            // A person at a terminal can type a passphrase; for anyone else the question would hang.
            const { session, workspace } = SyncCommand.session(
                ticketsDir,
                environment.terminal.isStdinTerminal(),
                environment.ticketCommitPrefix,
            );
            const report = session.runNow();
            if (workspace.isRequested()) {
                BackgroundSync.start(ticketsDir, workspace);
            }
            process.stdout.write(`${SyncCommand.summary(report)}${LINE_SEPARATOR}`);
            if (report.heldBack.length > 0) {
                throw new CliError(SyncSession.heldBackText(report));
            }
            // WHY here: a hand edit passes no command that could refuse it.
            SyncCommand.warnUnknownStatuses(store);
            return ExitCode.SUCCESS;
        } catch (error) {
            if (error instanceof SyncFailure) {
                throw new CliError(`${error.reason}.`, [error.fix]);
            }
            throw error;
        }
    }

    private static warnUnknownStatuses(store: TicketStore): void {
        const rules = TicketStoreRules.forStoreRoot(store.storeRoot);
        if (rules.knownStatusesOnlyForTags.length === 0) {
            return;
        }
        for (const path of store.collectFiles()) {
            let ticket: Ticket;
            try {
                ticket = store.load(path);
            } catch (error) {
                // The sync is done: a file that is no ticket must not turn it into a failure.
                if (error instanceof CorruptTicketFileError) {
                    process.stderr.write(`Warning: ${error.message}${LINE_SEPARATOR}`);
                    continue;
                }
                throw error;
            }
            const tag = rules.unknownStatusTag(ticket, ticket.status);
            if (tag !== undefined) {
                process.stderr.write(
                    `Warning: ticket ${ticket.id} is tagged '${tag}' but has the unknown status '${ticket.status}'. ` +
                        `Set one of: ${rules.allowedStatusesFor(ticket).join(", ")}${LINE_SEPARATOR}`,
                );
            }
        }
    }

    /** @param messagePrefix none in the background: that sync commits what anyone changed, not only its starter. */
    private static session(
        ticketsDir: string,
        interactive: boolean,
        messagePrefix = "",
    ): { readonly session: SyncSession; readonly workspace: SyncWorkspace } {
        const workspace = SyncWorkspace.of(ticketsDir);
        if (workspace === undefined) {
            throw new SyncFailure(`${ticketsDir} is not in a git repo`, "Tickets are shared through git: put them in a clone");
        }
        const sync = (): SyncReport =>
            new TicketSync(ticketsDir, {
                interactive,
                messagePrefix,
                onStep: () => workspace.touchLock(),
            }).run();
        return { session: new SyncSession(workspace, sync), workspace };
    }

    private static summary({ committed, received, sent }: SyncReport): string {
        return committed + received + sent === 0
            ? "Tickets are in sync"
            : `Tickets synced: ${committed} changed files committed, ${received} commits received, ${sent} commits sent`;
    }
}
