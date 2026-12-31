import { join } from "node:path";

import { FileLock } from "./file-lock.js";

/** WHY this long: the commit hooks of a store run under the lock. */
const EXPIRY_MS = 5 * 60_000;

/**
 * Held around every write of a git index by this tool. WHY: `git commit --only` reads the index
 * before it locks it, so two commits at once can write an old entry back over the other's: the
 * committed file then stays "changed", with nothing to commit.
 */
export class IndexWriteLock {
    /** @param gitDir the checkout's own git dir, which holds its index. */
    static of(gitDir: string): FileLock {
        return new FileLock(join(gitDir, "ticket-index-write"), EXPIRY_MS);
    }
}
