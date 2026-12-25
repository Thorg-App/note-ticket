/**
 * Writes the user's global ticket config (`~/.config/ticket/ticket_config.json`).
 */

import { mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { FileSystemError } from "./file-system-error.js";
import { Git } from "./git.js";
import { TICKETS_REPO_KEY, TicketConfig, TicketConfigError } from "./ticket-config.js";

const JSON_INDENT = 2;

/** `useRepo` was given a directory that cannot be a tickets repo. Nothing is written. */
export class NotAGitRepoRootError extends Error {
    /** @param repoRoot the root of the repo that `directory` is inside of, if any. */
    constructor(
        readonly directory: string,
        readonly repoRoot: string | undefined,
    ) {
        super(
            repoRoot === undefined
                ? `${directory} is not a git repo. Clone the tickets repo first, then name the clone`
                : `${directory} is not the root of a git repo; its root is ${repoRoot}`,
        );
        // WHY spelled out rather than `new.target.name`: the bundler renames classes.
        this.name = "NotAGitRepoRootError";
    }
}

export interface GlobalRepoChoice {
    readonly repo: string;
    readonly configPath: string;
}

export class GlobalTicketConfig {
    /**
     * Makes the git repo at `directory` the store of every directory without its own config.
     * All other keys of the file stay.
     *
     * @throws NotAGitRepoRootError when `directory` is not the root of a git checkout.
     * @throws TicketConfigError when the existing file is not a JSON object (it is left as it is), or HOME is unknown.
     * @throws FileSystemError when the OS refuses to read or write it.
     */
    static useRepo(directory: string): GlobalRepoChoice {
        const repo = GlobalTicketConfig.repoAt(directory);
        const configPath = TicketConfig.globalConfigPath();
        if (configPath === undefined) {
            throw new TicketConfigError("~", "cannot be written: this user has no home directory", "Set HOME.");
        }
        const config = { ...TicketConfig.objectIfPresent(configPath), [TICKETS_REPO_KEY]: repo };
        GlobalTicketConfig.write(configPath, `${JSON.stringify(config, undefined, JSON_INDENT)}\n`);
        return { repo, configPath };
    }

    private static repoAt(directory: string): string {
        const absolute = resolve(directory);
        let physical: string;
        try {
            physical = realpathSync(absolute);
        } catch {
            throw new NotAGitRepoRootError(absolute, undefined);
        }
        const repoRoot = Git.repoRoot(physical);
        if (repoRoot === undefined || realpathSync(repoRoot) !== physical) {
            throw new NotAGitRepoRootError(absolute, repoRoot);
        }
        return physical;
    }

    /** Write-then-rename, so a crash never leaves half a config, which would fail every command. */
    private static write(configPath: string, text: string): void {
        FileSystemError.guarding("write", configPath, () => {
            mkdirSync(dirname(configPath), { recursive: true });
            const target = GlobalTicketConfig.linkTarget(configPath);
            const scratch = `${target}.tmp.${process.pid}`;
            try {
                writeFileSync(scratch, text);
                renameSync(scratch, target);
            } finally {
                rmSync(scratch, { force: true });
            }
        });
    }

    /** WHY: people symlink their config into a dotfiles repo, and a rename would replace the link. */
    private static linkTarget(path: string): string {
        try {
            return realpathSync(path);
        } catch {
            return path;
        }
    }
}
