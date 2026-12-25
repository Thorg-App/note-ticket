/**
 * The `created_from_dir` value a new ticket records: where `create` was run from.
 */

import { realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import { Git } from "./git.js";

const STORE_ROOT_ITSELF = ".";
/** `create` writes no `created_from_dir` line for it. */
const NOT_RECORDED = "";
const PARENT_SEGMENT = "..";
const POSIX_SEPARATOR = "/";

export class CreatedFromDir {
    /**
     * `cwd` relative to `storeRoot` (the directory holding `_tickets`), with POSIX separators;
     * `.` at the root itself; the absolute `cwd` when it is not inside `storeRoot`.
     *
     * WHY both paths go through `realpath`: git reports a physical repo root while a caller may
     * pass a symlinked `cwd`, and comparing the two spellings would land outside the root.
     */
    static of(storeRoot: string, cwd: string): string {
        const physicalRoot = CreatedFromDir.physical(storeRoot);
        const physicalCwd = CreatedFromDir.physical(cwd);
        const relativePath = relative(physicalRoot, physicalCwd);
        if (relativePath === "") {
            return STORE_ROOT_ITSELF;
        }
        if (CreatedFromDir.isOutside(relativePath)) {
            return CreatedFromDir.posix(physicalCwd);
        }
        return CreatedFromDir.posix(relativePath);
    }

    /**
     * For a store that serves the whole machine: `<git repo folder name>/<path in it>`; nothing
     * when `cwd` is in no git repo. WHY never an absolute path: other people read the ticket, and
     * the path of someone's home directory says nothing to them.
     */
    static inGitRepo(cwd: string): string {
        const checkout = Git.checkout(cwd);
        if (checkout === undefined) {
            return NOT_RECORDED;
        }
        return CreatedFromDir.posix(join(checkout.repoName, relative(checkout.root, CreatedFromDir.physical(cwd))));
    }

    private static isOutside(relativePath: string): boolean {
        return (
            isAbsolute(relativePath) ||
            relativePath === PARENT_SEGMENT ||
            relativePath.startsWith(`${PARENT_SEGMENT}${sep}`)
        );
    }

    /** A path that does not exist (yet) keeps its lexical spelling rather than failing `create`. */
    private static physical(path: string): string {
        try {
            return realpathSync(path);
        } catch {
            return resolve(path);
        }
    }

    private static posix(path: string): string {
        return path.split(sep).join(POSIX_SEPARATOR);
    }
}
