/**
 * The ticket config files that choose the store: one in the directory tree sends every directory
 * below it to ONE store, the global one in HOME sends every directory that no other config covers.
 */

import { accessSync, constants, existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { FileSystemError } from "./file-system-error.js";

/** Where the config sits, relative to the directory it applies to. */
export const TICKET_CONFIG_RELATIVE_PATH = join(".config", "ticket", "ticket_config.json");

/** `true` makes the config's directory the store root for every directory below it. */
export const SHARED_STORE_FLAG = "use_this_repo_tickets_for_all_subdirectories";

/** The path of a git repo whose `_tickets` is used instead. */
export const TICKETS_REPO_KEY = "tickets_repo";

const HOME_SHORTHAND = "~";
/** A directory in a normal checkout, a file in a worktree or submodule; only a repo's root has it. */
const GIT_ENTRY = ".git";

const FILE_ENCODING = "utf8";

/** WHY stripped: Windows editors save UTF-8 with a BOM, and `JSON.parse` rejects it. */
const LEADING_BYTE_ORDER_MARK = /^\uFEFF/;

/** Errnos that mean "no config here", not "a config we cannot read". */
const ABSENT_FILE_CODES: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"]);

const FIX_HINT =
    `Fix it to a JSON object such as {"${SHARED_STORE_FLAG}": true}, or delete it.`;

/**
 * A config file that exists but cannot be understood.
 *
 * WHY loud and never skipped: a skipped shared-store config silently sends tickets back to
 * each repo's own `_tickets`, scattering them — the exact thing the config exists to stop.
 * Core has no CLI knowledge; the CLI adopts this into its `Error: ` line.
 */
export class TicketConfigError extends Error {
    /** @param fixHint how to fix THIS problem; the default suits a file that is not a usable JSON object. */
    constructor(
        readonly configPath: string,
        problem: string,
        fixHint: string = FIX_HINT,
    ) {
        super(`ticket config ${configPath} ${problem}. ${fixHint}`);
        // WHY spelled out rather than `new.target.name`: the bundler renames classes.
        this.name = "TicketConfigError";
    }
}

/** Which config sent the caller to a tickets repo, and what that means for paths relative to the code. */
export type TicketsRepoRedirect =
    | {
          readonly scope: "folder";
          readonly configPath: string;
          /** The folder that holds the config; the code repos are under it. */
          readonly folder: string;
      }
    | { readonly scope: "global"; readonly configPath: string };

export type StoreChoice =
    | { readonly kind: "shared-store"; readonly folder: string; readonly configPath: string }
    | { readonly kind: "tickets-repo"; readonly repo: string; readonly redirect: TicketsRepoRedirect };

/** The keys of one config file that choose a store. */
export interface StoreChoiceKeys {
    readonly sharedStore: boolean;
    /** As written, see `TICKETS_REPO_KEY`. */
    readonly ticketsRepo: string | undefined;
}

interface FolderConfig {
    readonly folder: string;
    readonly configPath: string;
    readonly keys: StoreChoiceKeys;
}

/**
 * Finds the config that chooses the store of a directory.
 *
 * WHY walk directories, not git: from a submodule's own worktree (`top/sub/.worktree/x/`) git
 * cannot see the superproject, but directory nesting always holds.
 */
export class TicketConfig {
    /**
     * The TOPMOST directory, from `cwd` up to the filesystem root, whose config sets
     * `SHARED_STORE_FLAG` or `TICKETS_REPO_KEY` (which wins when one file has both); else the
     * global config's `TICKETS_REPO_KEY`; `undefined` when none applies.
     *
     * Every config on the way up is read, so a broken one fails even when a higher one wins.
     * The walk follows PHYSICAL ancestors (symlinks resolved), as the CLI's `process.cwd()` and
     * git's repo root do, so a library caller passing a symlinked `cwd` gets the CLI's store.
     *
     * WHY the walk skips a global config with a tickets repo: it is the default for directories
     * without a config. As the topmost one it would beat every folder config under HOME. Without
     * that key the file is an ordinary folder config, as it was before the key existed.
     *
     * @throws TicketConfigError for a config that is not a JSON object, holds a key of the wrong
     *   type, or names a tickets repo that is not there.
     * @throws FileSystemError for a config (or a directory on its path) the OS refuses to read.
     */
    static storeChoice(cwd: string): StoreChoice | undefined {
        const home = TicketConfig.home();
        let topmost: FolderConfig | undefined;
        let directory = TicketConfig.physical(cwd);
        for (;;) {
            const config = TicketConfig.folderConfig(directory);
            const isGlobal = directory === home && config?.keys.ticketsRepo !== undefined;
            if (config !== undefined && !isGlobal) {
                topmost = config;
            }
            const parent = dirname(directory);
            if (parent === directory) {
                break;
            }
            directory = parent;
        }
        if (topmost !== undefined) {
            return TicketConfig.chosenBy(topmost, "folder");
        }
        const global = home === undefined ? undefined : TicketConfig.folderConfig(home);
        return global?.keys.ticketsRepo === undefined ? undefined : TicketConfig.chosenBy(global, "global");
    }

    /** The user's global config file; `undefined` without a home directory. */
    static globalConfigPath(): string | undefined {
        const home = TicketConfig.home();
        return home === undefined ? undefined : join(home, TICKET_CONFIG_RELATIVE_PATH);
    }

    /**
     * The store-choosing keys in one config file's text.
     *
     * @throws TicketConfigError when the text is not a JSON object or a key has the wrong type.
     */
    static parsed(configPath: string, text: string): StoreChoiceKeys {
        const config = TicketConfig.parsedObject(configPath, text);
        const sharedStore = config[SHARED_STORE_FLAG];
        if (sharedStore !== undefined && typeof sharedStore !== "boolean") {
            throw new TicketConfigError(
                configPath,
                `has "${SHARED_STORE_FLAG}": ${JSON.stringify(sharedStore)}, which must be true or false`,
            );
        }
        const ticketsRepo = config[TICKETS_REPO_KEY];
        if (ticketsRepo !== undefined && (typeof ticketsRepo !== "string" || ticketsRepo.trim() === "")) {
            throw new TicketConfigError(
                configPath,
                `has "${TICKETS_REPO_KEY}": ${JSON.stringify(ticketsRepo)}, which must be the path of a git repo`,
                "Fix that path, or remove the key.",
            );
        }
        return { sharedStore: sharedStore === true, ticketsRepo };
    }

    /** One directory's config when it chooses a store. */
    private static folderConfig(folder: string): FolderConfig | undefined {
        const configPath = join(folder, TICKET_CONFIG_RELATIVE_PATH);
        const text = TicketConfig.readIfPresent(configPath);
        if (text === undefined) {
            return undefined;
        }
        const keys = TicketConfig.parsed(configPath, text);
        return keys.sharedStore || keys.ticketsRepo !== undefined ? { folder, configPath, keys } : undefined;
    }

    private static chosenBy({ folder, configPath, keys }: FolderConfig, scope: TicketsRepoRedirect["scope"]): StoreChoice {
        if (keys.ticketsRepo === undefined) {
            return { kind: "shared-store", folder, configPath };
        }
        return {
            kind: "tickets-repo",
            repo: TicketConfig.existingRepo(configPath, folder, keys.ticketsRepo),
            redirect: scope === "folder" ? { scope, configPath, folder } : { scope, configPath },
        };
    }

    /**
     * The physical path of the repo a config names.
     *
     * @throws TicketConfigError when it is not there. WHY never a fall back to the git root: the
     *   tickets would scatter over the code repos, and nobody else would see them.
     */
    private static existingRepo(configPath: string, folder: string, value: string): string {
        const path = TicketConfig.expanded(folder, value);
        const problem = !existsSync(path)
            ? `${path} does not exist`
            : !existsSync(join(path, GIT_ENTRY))
              ? `${path} is not the root of a git repo`
              : undefined;
        if (problem !== undefined) {
            throw new TicketConfigError(
                configPath,
                `sends tickets to "${TICKETS_REPO_KEY}": ${JSON.stringify(value)}, but ${problem}`,
                `Clone the tickets repo there, or name your clone: edit "${TICKETS_REPO_KEY}" in that file ` +
                    "(for the global config: `ticket use-repo <dir>`).",
            );
        }
        return TicketConfig.physical(path);
    }

    /** Absolute, `~/...`, or relative to the folder that holds the config's `.config`. */
    private static expanded(folder: string, value: string): string {
        if (value === HOME_SHORTHAND || value.startsWith(`${HOME_SHORTHAND}/`)) {
            return join(homedir(), value.slice(HOME_SHORTHAND.length));
        }
        return resolve(folder, value);
    }

    private static home(): string | undefined {
        try {
            const home = homedir();
            return home === "" || TicketConfig.isForbidden(dirname(join(home, TICKET_CONFIG_RELATIVE_PATH))) ? undefined : TicketConfig.physical(home);
        } catch {
            // WHY: `homedir()` throws for a user id without a passwd entry (some containers).
            return undefined;
        }
    }

    /**
     * Whether this user may not enter the directory. WHY a HOME whose config directory is forbidden counts
     * as none: it is another user's (kept after a switch of user; often only its `.config` is private),
     * and its config must not fail every command.
     */
    private static isForbidden(directory: string): boolean {
        try {
            accessSync(directory, constants.X_OK);
            return false;
        } catch (error) {
            return (error as NodeJS.ErrnoException).code === "EACCES";
        }
    }

    /** A `cwd` that does not exist keeps its lexical spelling; git then reports no repo either. */
    private static physical(path: string): string {
        try {
            return realpathSync(path);
        } catch {
            return resolve(path);
        }
    }

    /**
     * One config file's JSON object; `undefined` when the file does not exist.
     *
     * @throws TicketConfigError when the text is not a JSON object.
     * @throws FileSystemError when the OS refuses to read it.
     */
    static objectIfPresent(configPath: string): Record<string, unknown> | undefined {
        const text = TicketConfig.readIfPresent(configPath);
        return text === undefined ? undefined : TicketConfig.parsedObject(configPath, text);
    }

    /** WHY read-and-catch rather than `existsSync` first: `existsSync` answers `false` for EACCES too. */
    private static readIfPresent(configPath: string): string | undefined {
        return FileSystemError.guarding("read", configPath, () => {
            try {
                return readFileSync(configPath, FILE_ENCODING);
            } catch (error) {
                if (ABSENT_FILE_CODES.has((error as NodeJS.ErrnoException).code ?? "")) {
                    return undefined;
                }
                throw error;
            }
        });
    }

    static parsedObject(configPath: string, text: string): Record<string, unknown> {
        let parsed: unknown;
        try {
            parsed = JSON.parse(text.replace(LEADING_BYTE_ORDER_MARK, ""));
        } catch (error) {
            // One line: node's message may quote the file's text, newlines included.
            const detail = (error as Error).message.replace(/\s+/g, " ");
            throw new TicketConfigError(configPath, `is not valid JSON (${detail})`);
        }
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            throw new TicketConfigError(configPath, "must hold a JSON object");
        }
        return parsed as Record<string, unknown>;
    }
}
