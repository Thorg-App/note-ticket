import { type Clock, SystemClock } from "../core/clock.js";
import { Git } from "../core/git.js";
import { TicketId } from "../core/id.js";
import { CounterTicketIdSource } from "../core/ticket-id-counter.js";
import { LINE_SEPARATOR } from "../core/text.js";
import { ProgramName } from "./program-name.js";
import { ProcessTerminal, type Terminal } from "./terminal.js";

/** Bash omits the `assignee:` line entirely when `git config user.name` says nothing. */
const NO_ASSIGNEE = "";

/** Optional env var: the text every ticket commit message starts with. */
export const TICKET_COMMIT_PREFIX_ENV = "TICKET_COMMIT_PREFIX";
const NO_COMMIT_PREFIX = "";

/**
 * What a command needs from the ambient process, beyond its arguments and the tickets
 * directory: the invoked program name (usage text), the clock, the two sources of freshly
 * generated content `create` uses, the standard streams (`add-note`, `edit`), and the working
 * directory (`create`'s `created_from_dir`).
 *
 * WHY this exists rather than each command reaching for the globals: all of them are
 * non-deterministic or environment-dependent, which is exactly what a unit test asserting
 * the bytes of a written ticket has to hold still. `forProcess()` is the one place the real
 * environment is bound.
 */
export class CommandEnvironment {
    /** WHY the id default is random, not the counter: only `forProcess()` may reach the network, so a test never does. */
    constructor(
        readonly programName: string,
        readonly clock: Clock,
        readonly newTicketId: () => string = () => TicketId.generate(),
        readonly defaultAssignee: () => string = () => Git.configuredUserName() ?? NO_ASSIGNEE,
        readonly terminal: Terminal = new ProcessTerminal(),
        /** WHY a function: `help` must not fail in a deleted directory, and only `create` asks. */
        readonly workingDirectory: () => string = () => process.cwd(),
        /** Starts every ticket commit message (`commit_ticket_changes`), e.g. `[mechanic-7] `. */
        readonly ticketCommitPrefix: string = NO_COMMIT_PREFIX,
    ) {}

    static forProcess(): CommandEnvironment {
        return new CommandEnvironment(
            ProgramName.invoked(),
            new SystemClock(),
            CounterTicketIdSource.forEnvironment(process.env, (warning) => process.stderr.write(`Warning: ${warning}${LINE_SEPARATOR}`)),
            undefined,
            undefined,
            undefined,
            process.env[TICKET_COMMIT_PREFIX_ENV] ?? NO_COMMIT_PREFIX,
        );
    }
}
