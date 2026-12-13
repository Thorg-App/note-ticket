import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { TicketsDirDescription } from "../src/cli/tickets-dir-description.js";
import { SHARED_STORE_FLAG, TICKET_CONFIG_RELATIVE_PATH } from "../src/core/ticket-config.js";

/** A throwaway tree, `realpath`ed so macOS's `/var` -> `/private/var` cannot leak into assertions. */
class Tree {
    readonly root = realpathSync(mkdtempSync(join(tmpdir(), "tickets-dir-description-test-")));

    dir(relativePath: string): string {
        const path = join(this.root, relativePath);
        mkdirSync(path, { recursive: true });
        return path;
    }

    config(relativeDir: string, text: string): string {
        const path = join(this.root, relativeDir, TICKET_CONFIG_RELATIVE_PATH);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, text);
        return path;
    }

    gitInit(relativeDir: string): void {
        execFileSync("git", ["init", "-q"], { cwd: this.dir(relativeDir), stdio: "ignore" });
    }

    remove(): void {
        rmSync(this.root, { recursive: true, force: true });
    }
}

const FLAG_TRUE = JSON.stringify({ [SHARED_STORE_FLAG]: true });

describe("TicketsDirDescription.of", () => {
    let tree: Tree;

    beforeEach(() => {
        tree = new Tree();
    });

    afterEach(() => {
        tree.remove();
    });

    it("GIVEN a git repo THEN names its _tickets as from the git root", () => {
        tree.gitInit("repo");
        tree.dir("repo/_tickets");
        assert.equal(
            TicketsDirDescription.of(() => tree.dir("repo/src")),
            `Tickets dir for this cwd: ${join(tree.root, "repo", "_tickets")} (<git-repo-root>/_tickets)`,
        );
    });

    it("GIVEN a shared-store config above a nested repo THEN names the config that chose the store", () => {
        const configPath = tree.config("top", FLAG_TRUE);
        tree.gitInit("top/sub");
        assert.ok(TicketsDirDescription.of(() => tree.dir("top/sub")).includes(`shared-store config ${configPath}:`));
    });

    it("GIVEN the resolved directory is missing THEN says create makes it", () => {
        tree.gitInit("repo");
        assert.match(TicketsDirDescription.of(() => tree.dir("repo")), /does not exist yet: `create` makes it/);
    });

    it("GIVEN no git repo and no config THEN explains instead of throwing", () => {
        assert.match(TicketsDirDescription.of(() => tree.dir("plain")), /none\. This directory is not inside a git repo/);
    });

    it("GIVEN a broken config THEN reports it instead of throwing", () => {
        tree.config("top", "{");
        assert.match(TicketsDirDescription.of(() => tree.dir("top")), /unknown\. ticket config .* is not valid JSON/);
    });

    it("GIVEN the working directory cannot be read THEN explains instead of throwing", () => {
        const deletedCwd = (): string => {
            throw new Error("ENOENT: process.cwd failed");
        };
        assert.match(TicketsDirDescription.of(deletedCwd), /unknown\. The current directory cannot be read/);
    });
});
