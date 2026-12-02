/**
 * The `created_from_dir` value a new ticket records: where `create` was run from.
 */

import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

const STORE_ROOT_ITSELF = ".";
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
