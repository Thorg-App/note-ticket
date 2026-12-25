import { spawnSync } from "node:child_process";

import { Git, LOCK_RETRY_DEADLINE_MS } from "./git.js";

/** WHY a limit on every call: a dead connection or a hook that waits for input must not keep the sync lock. */
const GIT_TIMEOUT_MS = 120_000;
const SSH_CONNECT_TIMEOUT_SECONDS = 15;
/** All tickets of a store in one answer. */
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;

export interface SyncGitResult {
    readonly ok: boolean;
    readonly status: number | null;
    readonly stdout: string;
    /** What git complained about, on one line; its stdout when stderr is empty. */
    readonly detail: string;
}

/** Runs git for a sync in one repo: found by its directory, bounded in time, and mute when nobody can answer. */
export class SyncGit {
    private readonly environment: NodeJS.ProcessEnv;

    /**
     * @param interactive whether a person at a terminal can answer git's or ssh's questions. If not,
     *   whatever would ask fails at once instead.
     * @param onStep called before every git call, e.g. to show that the sync is alive.
     */
    constructor(
        readonly repoRoot: string,
        interactive: boolean,
        private readonly onStep: () => void,
    ) {
        // English, because `TicketSync` recognizes some answers. No optional locks: `status` must
        // not take the index lock away from a command that commits.
        this.environment = { ...Git.environmentByDirectory(), LC_ALL: "C", LANGUAGE: "", GIT_OPTIONAL_LOCKS: "0" };
        if (!interactive) {
            Object.assign(this.environment, this.neverAsking());
        }
    }

    run(args: readonly string[], input = ""): SyncGitResult {
        this.onStep();
        const result = spawnSync("git", ["--literal-pathspecs", ...args], {
            cwd: this.repoRoot,
            env: this.environment,
            input,
            encoding: "utf8",
            timeout: GIT_TIMEOUT_MS,
            maxBuffer: MAX_OUTPUT_BYTES,
        });
        const timedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
        const complaint = timedOut
            ? `git ${args[0]} gave no answer for ${GIT_TIMEOUT_MS / 1000} s`
            : [result.stderr, result.stdout, result.error?.message].find((text) => (text ?? "").trim() !== "");
        return {
            ok: result.status === 0 && result.error === undefined,
            status: result.status,
            stdout: result.stdout ?? "",
            detail: (complaint ?? "").trim().replace(/\s+/g, " "),
        };
    }

    /** `run` for a call that takes the index or a ref lock, which a command of an agent may hold for a moment. */
    runRetryingOnLock(args: readonly string[], input = ""): SyncGitResult {
        return Git.retryingOnLock(() => this.run(args, input), LOCK_RETRY_DEADLINE_MS);
    }

    /** One line of output; `undefined` when git failed or said nothing. */
    line(args: readonly string[]): string | undefined {
        const result = this.run(args);
        const text = result.stdout.trim();
        return result.ok && text !== "" ? text : undefined;
    }

    private neverAsking(): NodeJS.ProcessEnv {
        const ssh = process.env.GIT_SSH_COMMAND ?? this.line(["config", "core.sshCommand"]) ?? (process.env.GIT_SSH ? undefined : "ssh");
        return {
            GIT_TERMINAL_PROMPT: "0",
            // A program that fails: otherwise git opens the desktop's password window.
            GIT_ASKPASS: "false",
            GCM_INTERACTIVE: "never",
            // GIT_SSH names a program that may not know OpenSSH's options, so it stays as it is.
            ...(ssh === undefined
                ? {}
                : { GIT_SSH_COMMAND: `${ssh} -o BatchMode=yes -o ConnectTimeout=${SSH_CONNECT_TIMEOUT_SECONDS}` }),
        };
    }
}
