import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { CreatedFromDir } from "../src/core/created-from-dir.js";
import { FileSystemError } from "../src/core/file-system-error.js";
import {
    SHARED_STORE_FLAG,
    TICKET_CONFIG_RELATIVE_PATH,
    TicketConfig,
    TicketConfigError,
} from "../src/core/ticket-config.js";
import { TicketsDirectory } from "../src/core/ticket-store.js";

const CONFIG_PATH = "/top/.config/ticket/ticket_config.json";
const FLAG_TRUE = JSON.stringify({ [SHARED_STORE_FLAG]: true });
const FLAG_FALSE = JSON.stringify({ [SHARED_STORE_FLAG]: false });

function sharedStoreFlagIn(configPath: string, text: string): boolean {
    return TicketConfig.parsed(configPath, text).sharedStore;
}

function sharedStoreRoot(cwd: string): string | undefined {
    const choice = TicketConfig.storeChoice(cwd);
    return choice?.kind === "shared-store" ? choice.folder : undefined;
}

/** A throwaway directory tree; `realpath`ed so macOS's `/var` -> `/private/var` cannot leak into assertions. */
class ConfigTree {
    readonly root: string;

    constructor() {
        this.root = realpathSync(mkdtempSync(join(tmpdir(), "ticket-config-test-")));
    }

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

describe("the shared-store flag", () => {
    it("GIVEN the flag true THEN answers true", () => {
        assert.equal(sharedStoreFlagIn(CONFIG_PATH, FLAG_TRUE), true);
    });

    it("GIVEN the flag false THEN answers false", () => {
        assert.equal(sharedStoreFlagIn(CONFIG_PATH, FLAG_FALSE), false);
    });

    it("GIVEN an object without the flag THEN answers false", () => {
        assert.equal(sharedStoreFlagIn(CONFIG_PATH, '{"other": 1}'), false);
    });

    it("GIVEN the flag true after a UTF-8 byte order mark THEN answers true", () => {
        assert.equal(sharedStoreFlagIn(CONFIG_PATH, `\uFEFF${FLAG_TRUE}`), true);
    });

    it("GIVEN invalid JSON THEN throws naming the config path", () => {
        assert.throws(
            () => sharedStoreFlagIn(CONFIG_PATH, "{nope"),
            (error: unknown) => error instanceof TicketConfigError && error.message.includes(CONFIG_PATH),
        );
    });

    it("GIVEN invalid JSON THEN the message is one line", () => {
        assert.throws(
            () => sharedStoreFlagIn(CONFIG_PATH, "{\n\nnope\n"),
            (error: unknown) => error instanceof TicketConfigError && !error.message.includes("\n"),
        );
    });

    it("GIVEN a JSON array THEN throws", () => {
        assert.throws(() => sharedStoreFlagIn(CONFIG_PATH, "[true]"), TicketConfigError);
    });

    it("GIVEN JSON null THEN throws", () => {
        assert.throws(() => sharedStoreFlagIn(CONFIG_PATH, "null"), TicketConfigError);
    });

    it("GIVEN a string flag THEN throws naming the flag", () => {
        assert.throws(
            () => sharedStoreFlagIn(CONFIG_PATH, JSON.stringify({ [SHARED_STORE_FLAG]: "true" })),
            (error: unknown) => error instanceof TicketConfigError && error.message.includes(SHARED_STORE_FLAG),
        );
    });
});

describe("the shared-store root", () => {
    let tree: ConfigTree;

    beforeEach(() => {
        tree = new ConfigTree();
    });

    afterEach(() => {
        tree.remove();
    });

    it("GIVEN no config anywhere THEN answers undefined", () => {
        assert.equal(sharedStoreRoot(tree.dir("a/b")), undefined);
    });

    it("GIVEN a config with the flag in an ancestor THEN answers that ancestor", () => {
        tree.config("top", FLAG_TRUE);
        assert.equal(sharedStoreRoot(tree.dir("top/sub/.worktree/x/src")), join(tree.root, "top"));
    });

    it("GIVEN a config with the flag in cwd itself THEN answers cwd", () => {
        tree.config("top", FLAG_TRUE);
        assert.equal(sharedStoreRoot(tree.dir("top")), join(tree.root, "top"));
    });

    it("GIVEN two configs with the flag THEN the topmost wins", () => {
        tree.config("top", FLAG_TRUE);
        tree.config("top/sub", FLAG_TRUE);
        assert.equal(sharedStoreRoot(tree.dir("top/sub/src")), join(tree.root, "top"));
    });

    it("GIVEN a higher config with the flag false THEN the lower one still wins", () => {
        tree.config("top", FLAG_FALSE);
        tree.config("top/sub", FLAG_TRUE);
        assert.equal(sharedStoreRoot(tree.dir("top/sub/src")), join(tree.root, "top/sub"));
    });

    it("GIVEN a broken config ABOVE the winning one THEN still throws", () => {
        tree.config("top", "{broken");
        tree.config("top/sub", FLAG_TRUE);
        assert.throws(() => sharedStoreRoot(tree.dir("top/sub/src")), TicketConfigError);
    });

    it("GIVEN a broken config BELOW the winning one THEN still throws", () => {
        tree.config("top", FLAG_TRUE);
        tree.config("top/sub", "{broken");
        assert.throws(() => sharedStoreRoot(tree.dir("top/sub/src")), TicketConfigError);
    });

    // The CLI walks `process.cwd()`, which is always physical; a library caller may pass a link.
    it("GIVEN a symlinked cwd THEN the walk follows the physical ancestors", () => {
        tree.config("top", FLAG_TRUE);
        const link = join(tree.root, "link");
        symlinkSync(tree.dir("top/src"), link);
        assert.equal(sharedStoreRoot(link), join(tree.root, "top"));
    });

    it("GIVEN `.config` is a regular file THEN it is not a config", () => {
        writeFileSync(join(tree.dir("top"), ".config"), "");
        assert.equal(sharedStoreRoot(tree.dir("top/src")), undefined);
    });

    it("GIVEN the config path is a directory THEN throws a FileSystemError", () => {
        mkdirSync(join(tree.root, "top", TICKET_CONFIG_RELATIVE_PATH), { recursive: true });
        assert.throws(() => sharedStoreRoot(tree.dir("top")), FileSystemError);
    });

    // root ignores file modes, so the unreadable case only means something for other users.
    it("GIVEN an unreadable config THEN throws a FileSystemError", { skip: process.getuid?.() === 0 }, () => {
        const path = tree.config("top", FLAG_TRUE);
        chmodSync(path, 0o000);
        assert.throws(() => sharedStoreRoot(tree.dir("top")), FileSystemError);
    });
});

describe("TicketsDirectory.resolve with a shared-store config", () => {
    let tree: ConfigTree;

    beforeEach(() => {
        tree = new ConfigTree();
    });

    afterEach(() => {
        tree.remove();
    });

    it("GIVEN a config above a nested git repo THEN resolves to the config's _tickets", () => {
        tree.config("top", FLAG_TRUE);
        tree.gitInit("top/sub");
        assert.deepEqual(TicketsDirectory.resolve(tree.dir("top/sub/src")), {
            kind: "resolved",
            path: join(tree.root, "top", "_tickets"),
            sharedStoreConfig: join(tree.root, "top", TICKET_CONFIG_RELATIVE_PATH),
        });
    });

    it("GIVEN a config and no git repo THEN still resolves", () => {
        tree.config("top", FLAG_TRUE);
        assert.equal(TicketsDirectory.resolve(tree.dir("top/src")).kind, "resolved");
    });

    it("GIVEN a config with the flag false THEN the git root wins", () => {
        tree.config("top", FLAG_FALSE);
        tree.gitInit("top/sub");
        assert.deepEqual(TicketsDirectory.resolve(tree.dir("top/sub/src")), {
            kind: "resolved",
            path: join(tree.root, "top", "sub", "_tickets"),
        });
    });
});

describe("CreatedFromDir.of", () => {
    let tree: ConfigTree;

    beforeEach(() => {
        tree = new ConfigTree();
    });

    afterEach(() => {
        tree.remove();
    });

    it("GIVEN cwd is the store root THEN answers .", () => {
        assert.equal(CreatedFromDir.of(tree.root, tree.root), ".");
    });

    it("GIVEN cwd below the store root THEN answers the POSIX relative path", () => {
        assert.equal(CreatedFromDir.of(tree.root, tree.dir("src/components")), "src/components");
    });

    it("GIVEN cwd outside the store root THEN answers the absolute cwd", () => {
        const outside = tree.dir("elsewhere");
        assert.equal(CreatedFromDir.of(tree.dir("top"), outside), outside);
    });

    it("GIVEN a sibling whose name starts with the root's name THEN it is outside", () => {
        const sibling = tree.dir("top-other");
        assert.equal(CreatedFromDir.of(tree.dir("top"), sibling), sibling);
    });

    it("GIVEN a symlinked cwd into the store root THEN answers the physical relative path", () => {
        const target = tree.dir("top/src");
        const link = join(tree.root, "link");
        symlinkSync(target, link);
        assert.equal(CreatedFromDir.of(join(tree.root, "top"), link), "src");
    });
});
