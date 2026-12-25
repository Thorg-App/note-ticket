import { GlobalTicketConfig, NotAGitRepoRootError } from "../../core/global-ticket-config.js";
import { LINE_SEPARATOR } from "../../core/text.js";
import { CliError, UsageError } from "../cli-error.js";
import type { CommandEnvironment } from "../command-environment.js";
import { ExitCode } from "../exit-codes.js";

/** `use-repo <dir>`: make one git repo the ticket store of this user, from any folder. */
export class UseRepoCommand {
    static run(args: readonly string[], environment: CommandEnvironment): number {
        const [directory] = args;
        if (directory === undefined || directory === "" || args.length > 1) {
            throw new UsageError([`Usage: ${environment.programName} use-repo <dir of your clone of the tickets repo>`]);
        }
        try {
            const { repo, configPath } = GlobalTicketConfig.useRepo(directory);
            process.stdout.write(
                [
                    `Tickets now live in ${repo} (written to ${configPath}).`,
                    `A folder with its own ticket config keeps its store. \`${environment.programName} help\` names the store of the folder you are in.`,
                    "",
                ].join(LINE_SEPARATOR),
            );
            return ExitCode.SUCCESS;
        } catch (error) {
            if (error instanceof NotAGitRepoRootError) {
                throw new CliError(error.message);
            }
            throw error;
        }
    }
}
