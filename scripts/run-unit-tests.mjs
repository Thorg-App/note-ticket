/**
 * Runs the built unit tests (dist-test/) with a scratch HOME.
 *
 * WHY: a developer's real `~/.config/ticket/ticket_config.json` may name a live shared tickets
 * repo, which every test that resolves a store would then read, or worse, write.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TEST_DIR = "dist-test";
const GIT_CONFIG = "[user]\n\tname = Ticket Tests\n\temail = tests@example.com\n[init]\n\tdefaultBranch = main\n";

const home = mkdtempSync(join(tmpdir(), "ticket-test-home-"));
try {
    writeFileSync(join(home, ".gitconfig"), GIT_CONFIG);
    const files = readdirSync(TEST_DIR)
        .filter((name) => name.endsWith(".test.js"))
        .map((name) => join(TEST_DIR, name));
    const result = spawnSync(process.execPath, ["--test", ...files], {
        stdio: "inherit",
        // An empty counter URL: tests MUST NOT claim real ticket ids.
        env: { ...process.env, HOME: home, TICKET_ID_COUNTER_URL: "" },
    });
    process.exitCode = result.status ?? 1;
} finally {
    rmSync(home, { recursive: true, force: true });
}
