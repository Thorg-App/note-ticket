import { FileSystemError } from "../core/file-system-error.js";
import { QueueCycleError } from "../core/queue-update.js";
import { TicketConfigError } from "../core/ticket-config.js";
import { CorruptTicketFileError } from "../core/ticket-file-error.js";
import { TicketChangedMeanwhileError, type TicketStore } from "../core/ticket-store.js";
import { TicketStoreRules } from "../core/ticket-store-rules.js";
import { BackgroundSync } from "./background-sync.js";
import { BrokenPipe } from "./broken-pipe.js";
import { CliError } from "./cli-error.js";
import { CommandEnvironment } from "./command-environment.js";
import { AddNoteCommand } from "./commands/add-note.js";
import { AutoCloseEpicsCommand } from "./commands/auto-close-epics.js";
import { BlockedCommand } from "./commands/blocked.js";
import { BoardCommand } from "./commands/board.js";
import { CheckCommand } from "./commands/check.js";
import { ClosedCommand } from "./commands/closed.js";
import { CreateCommand } from "./commands/create.js";
import { DepCommand } from "./commands/dep.js";
import { EditCommand } from "./commands/edit.js";
import { HELP_FULL_CLI_FLAG, HelpCommand } from "./commands/help.js";
import { LinkCommand } from "./commands/link.js";
import { FindCommand } from "./commands/find.js";
import { PathCommand } from "./commands/path.js";
import { LsCommand } from "./commands/ls.js";
import { NextCommand } from "./commands/next.js";
import { ProfileCommand } from "./commands/profile.js";
import { PromoteCommand } from "./commands/promote.js";
import { QueryCommand } from "./commands/query.js";
import { QueueCommand } from "./commands/queue.js";
import { QueuedCommand } from "./commands/queued.js";
import { ReadyCommand } from "./commands/ready.js";
import { ReplacesCommand } from "./commands/replaces.js";
import { SetCommand } from "./commands/set.js";
import { ShowCommand } from "./commands/show.js";
import { STATUS_WRAPPERS, StatusCommand, type StatusWrapper } from "./commands/status.js";
import { StuckCommand } from "./commands/stuck.js";
import { SyncCommand } from "./commands/sync.js";
import { TagsCommand } from "./commands/tags.js";
import { UndepCommand } from "./commands/undep.js";
import { UnlinkCommand } from "./commands/unlink.js";
import { UnreplacesCommand } from "./commands/unreplaces.js";
import { UseRepoCommand } from "./commands/use-repo.js";
import { ExitCode } from "./exit-codes.js";
import { ListOptions } from "./list-options.js";
import { StoreResolver } from "./store-resolver.js";
import { TicketsDirDescription } from "./tickets-dir-description.js";

const SYNC_COMMAND = "sync";

/** How a read command turns an open tickets directory into printable output. */
type ReadCommandBody = (store: TicketStore, options: ListOptions, rules: TicketStoreRules) => string;

/**
 * CLI entrypoint. Mirrors the bash `case` dispatch in ./ticket for the commands
 * `./ticket` is a thin launcher that exec's this bundle for EVERY invocation.
 */
class Cli {
    static run(argv: string[]): number {
        const command = argv[0] ?? "help";
        const args = argv.slice(1);
        const stores = new StoreResolver();
        const exitCode = Cli.exitCodeOf(command, args, stores);
        if (command !== SYNC_COMMAND) {
            BackgroundSync.after(stores.opened);
        }
        return exitCode;
    }

    private static exitCodeOf(command: string, args: readonly string[], stores: StoreResolver): number {
        try {
            return Cli.dispatch(command, args, CommandEnvironment.forProcess(), stores);
        } catch (error) {
            const failure = Cli.userFacingFailure(error);
            if (failure === undefined) {
                throw error;
            }
            process.stderr.write(failure.stderrText);
            return failure.exitCode;
        }
    }

    private static dispatch(
        command: string,
        args: readonly string[],
        environment: CommandEnvironment,
        stores: StoreResolver,
    ): number {
        switch (command) {
            case "help":
            case "--help":
            case "-h":
                process.stdout.write(Cli.shortHelp(environment));
                return ExitCode.SUCCESS;
            case HELP_FULL_CLI_FLAG:
                process.stdout.write(
                    HelpCommand.full(environment.programName, Cli.ticketsDirDescription(environment)),
                );
                return ExitCode.SUCCESS;
            case "ls":
            case "list":
                return Cli.read(stores, args, (store, options) => LsCommand.render(store.loadAll(), options));
            case "find":
                return Cli.read(stores, args, (store, options) => FindCommand.render(store.loadAll(), options));
            case "path":
                // Not Cli.read: it takes ids rather than list filters.
                process.stdout.write(PathCommand.render(stores.forReadCommand().loadAll(), args));
                return ExitCode.SUCCESS;
            case "ready":
                return Cli.read(stores, args, (store, options, rules) =>
                    ReadyCommand.render(store.loadAll(), options, rules.doneStatuses),
                );
            case "blocked":
                return Cli.read(stores, args, (store, options, rules) =>
                    BlockedCommand.render(store.loadAll(), options, rules.doneStatuses),
                );
            case "next":
                return Cli.read(stores, args, (store, options, rules) =>
                    NextCommand.render(store.loadAll(), options, rules.doneStatuses),
                );
            case "queued":
                return Cli.read(stores, args, (store, options, rules) =>
                    QueuedCommand.render(store.loadAll(), options, rules.doneStatuses, environment.programName),
                );
            case "check":
                return Cli.read(stores, args, (store, options, rules) => CheckCommand.render(store.loadAll(), options, rules));
            case "board":
                // Not Cli.read: it refuses the arguments the listing commands skip.
                return Cli.board(stores, args, environment);
            case "stuck":
                // Not Cli.read: it refuses the arguments the listing commands skip.
                return Cli.stuck(stores, args, environment);
            case "closed":
                // The store, not loadAll(): `closed` orders by file mtime and reads only the
                // most recently modified files.
                return Cli.read(stores, args, (store, options, rules) => ClosedCommand.render(store, options, rules.doneStatuses));
            case "tags":
                // Not Cli.read: its positionals are topics, and it refuses the flags the listing commands skip.
                process.stdout.write(TagsCommand.render(stores.forReadCommand().loadAll(), args, environment.programName));
                return ExitCode.SUCCESS;
            case "query":
                // Not Cli.read: `query` may hand its output to jq and exit with jq's code,
                // so it owns its own writing.
                return QueryCommand.run(stores.forReadCommand(), args);
            // One resolution serves all three `dep` forms: `dep <id> <dep-id>` writes while
            // `tree`/`cycle` only read, but bash applies the identical rule to every form.
            case "dep":
                return DepCommand.run(stores.forWriteCommand(), args);
            // Write commands. `create` is the only one allowed to create the tickets
            // directory (bash WRITE_COMMANDS); the rest require an existing one.
            case "create":
                return CreateCommand.run(stores.forCreateCommand(), args, environment);
            case "status":
                return StatusCommand.run(stores.forWriteCommand(), args, environment);
            case "start":
                return Cli.setStatus(stores, args, environment, STATUS_WRAPPERS.start);
            case "close":
                return Cli.setStatus(stores, args, environment, STATUS_WRAPPERS.close);
            case "reopen":
                return Cli.setStatus(stores, args, environment, STATUS_WRAPPERS.reopen);
            case "queue":
                return QueueCommand.run(stores.forWriteCommand(), args, environment);
            case "promote":
                return PromoteCommand.run(stores.forWriteCommand(), args, environment);
            case "profile":
                return ProfileCommand.run(stores.forWriteCommand(), args, environment);
            case "set":
                return SetCommand.run(stores.forWriteCommand(), args, environment);
            // No arguments: the whole tickets directory is the subject. Extra words are
            // ignored, as every other command here ignores what it does not recognise.
            case "auto-close-epics":
                return AutoCloseEpicsCommand.run(stores.forWriteCommand(), environment);
            case "undep":
                return UndepCommand.run(stores.forWriteCommand(), args);
            case "link":
                return LinkCommand.run(stores.forWriteCommand(), args);
            case "unlink":
                return UnlinkCommand.run(stores.forWriteCommand(), args);
            case "replaces":
                return ReplacesCommand.run(stores.forWriteCommand(), args, environment);
            case "unreplaces":
                return UnreplacesCommand.run(stores.forWriteCommand(), args, environment);
            case "add-note":
                return AddNoteCommand.run(stores.forWriteCommand(), args, environment);
            case "edit":
                // A write command by intent: it hands the file to an editor, and bash required
                // an existing tickets directory for it like every non-`create` command.
                return EditCommand.run(stores.forWriteCommand(), args, environment);
            case "show":
                // Not Cli.read: `show` takes an id rather than list filters, and may hand its
                // output to a pager and exit with the pager's code.
                return ShowCommand.run(stores.forReadCommand(), args);
            case SYNC_COMMAND:
                return SyncCommand.run(stores, args, environment);
            case "use-repo":
                return UseRepoCommand.run(args, environment);
            default:
                process.stderr.write(`Unknown command: ${command}\n`);
                process.stderr.write(Cli.shortHelp(environment));
                return ExitCode.FAILURE;
        }
    }

    /**
     * The shape every read command shares: open an EXISTING tickets directory, then print
     * what the command renders. An existing-but-empty directory prints nothing and succeeds.
     */
    private static read(stores: StoreResolver, args: readonly string[], body: ReadCommandBody): number {
        const store = stores.forReadCommand();
        const rules = TicketStoreRules.forStoreRoot(store.storeRoot);
        process.stdout.write(body(store, ListOptions.parse(args, rules.declaredFieldNames), rules));
        return ExitCode.SUCCESS;
    }

    private static board(stores: StoreResolver, args: readonly string[], environment: CommandEnvironment): number {
        const store = stores.forReadCommand();
        const rules = TicketStoreRules.forStoreRoot(store.storeRoot);
        process.stdout.write(BoardCommand.render(store, args, rules, environment));
        return ExitCode.SUCCESS;
    }

    private static stuck(stores: StoreResolver, args: readonly string[], environment: CommandEnvironment): number {
        const store = stores.forReadCommand();
        const rules = TicketStoreRules.forStoreRoot(store.storeRoot);
        process.stdout.write(StuckCommand.render(store.loadAll(), args, rules, environment));
        return ExitCode.SUCCESS;
    }

    private static shortHelp(environment: CommandEnvironment): string {
        return HelpCommand.short(environment.programName, Cli.ticketsDirDescription(environment));
    }

    private static ticketsDirDescription(environment: CommandEnvironment): string {
        return TicketsDirDescription.of(environment.workingDirectory);
    }

    private static setStatus(
        stores: StoreResolver,
        args: readonly string[],
        environment: CommandEnvironment,
        wrapper: StatusWrapper,
    ): number {
        return StatusCommand.runWrapper(stores.forWriteCommand(), args, environment, wrapper);
    }

    /**
     * The failure as the user should see it, or undefined for a defect, which must keep
     * its stack trace instead of masquerading as a usage error.
     */
    private static userFacingFailure(error: unknown): CliError | undefined {
        if (error instanceof CliError) {
            return error;
        }
        // A corrupt repo is the user's problem, not a defect, but core knows nothing of
        // the CLI, so its error is adopted into the one user-facing channel here.
        if (error instanceof CorruptTicketFileError) {
            return new CliError(error.message);
        }
        // Likewise an unwritable ticket or a read-only checkout: the user's environment, not
        // a defect, so it gets the `Error: ` line instead of node's stack trace.
        if (error instanceof FileSystemError) {
            return new CliError(error.message);
        }
        // Likewise a broken config or a missing tickets repo: the user's to fix.
        if (error instanceof TicketConfigError) {
            return new CliError(error.message);
        }
        // Likewise a queue order that would be a cycle: the message says which ticket to move.
        if (error instanceof QueueCycleError) {
            return new CliError(error.message);
        }
        // Core cannot say how to redo the change; for a command it is to run it again.
        if (error instanceof TicketChangedMeanwhileError) {
            return new CliError(`${error.message}. Run the command again.`);
        }
        return undefined;
    }
}

BrokenPipe.reportAsSignalDeath();
// WHY this assignment does not clobber the EPIPE exit code: `Cli.run` is fully SYNCHRONOUS,
// so a failed stdout write inside it emits its `error` event only after this line has already
// stored the command's code — the handler then overwrites it with 141, which is the intent.
// Make any part of `Cli.run` async and that order flips: the handler would fire first and this
// assignment would silently bury the broken-pipe code. Keep the entrypoint synchronous, or
// have `run` return the code to write and stop writing `process.exitCode` from two places.
process.exitCode = Cli.run(process.argv.slice(2));
