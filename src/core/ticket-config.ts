/**
 * The shared-store config: a file in the directory tree that makes every directory below it
 * use ONE tickets store.
 */

import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { FileSystemError } from "./file-system-error.js";

/** Where the config sits, relative to the directory it applies to. */
export const TICKET_CONFIG_RELATIVE_PATH = join(".config", "ticket", "ticket_config.json");

/** `true` makes the config's directory the store root for every directory below it. */
export const SHARED_STORE_FLAG = "use_this_repo_tickets_for_all_subdirectories";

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

/**
 * Finds the shared-store root for a directory.
 *
 * WHY walk directories, not git: from a submodule's own worktree (`top/sub/.worktree/x/`) git
 * cannot see the superproject, but directory nesting always holds.
 */
export class TicketConfig {
    /**
     * The TOPMOST directory, from `cwd` up to the filesystem root, whose config sets
     * `SHARED_STORE_FLAG` to `true`; `undefined` when none does.
     *
     * Every config on the way up is read, so a broken one fails even when a higher one wins.
     * The walk follows PHYSICAL ancestors (symlinks resolved), as the CLI's `process.cwd()` and
     * git's repo root do, so a library caller passing a symlinked `cwd` gets the CLI's store.
     *
     * @throws TicketConfigError for a config that is not a JSON object or holds a non-boolean flag.
     * @throws FileSystemError for a config (or a directory on its path) the OS refuses to read.
     */
    static sharedStoreRoot(cwd: string): string | undefined {
        let topmost: string | undefined;
        let directory = TicketConfig.physical(cwd);
        for (;;) {
            if (TicketConfig.declaresSharedStore(directory)) {
                topmost = directory;
            }
            const parent = dirname(directory);
            if (parent === directory) {
                return topmost;
            }
            directory = parent;
        }
    }

    /**
     * The flag in one config file's text: `false` when absent.
     *
     * @throws TicketConfigError when the text is not a JSON object or the flag is not a boolean.
     */
    static parsedFlag(configPath: string, text: string): boolean {
        const config = TicketConfig.parsedObject(configPath, text);
        const flag = config[SHARED_STORE_FLAG];
        if (flag === undefined) {
            return false;
        }
        if (typeof flag !== "boolean") {
            throw new TicketConfigError(
                configPath,
                `has "${SHARED_STORE_FLAG}": ${JSON.stringify(flag)}, which must be true or false`,
            );
        }
        return flag;
    }

    /** A `cwd` that does not exist keeps its lexical spelling; git then reports no repo either. */
    private static physical(path: string): string {
        try {
            return realpathSync(path);
        } catch {
            return resolve(path);
        }
    }

    private static declaresSharedStore(directory: string): boolean {
        const configPath = join(directory, TICKET_CONFIG_RELATIVE_PATH);
        const text = TicketConfig.readIfPresent(configPath);
        return text !== undefined && TicketConfig.parsedFlag(configPath, text);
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
