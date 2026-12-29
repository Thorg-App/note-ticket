/**
 * A BLOCKING JSON POST, for the one network call the otherwise synchronous CLI makes
 * (claiming a ticket id from the shared counter).
 *
 * WHY blocking: the CLI entrypoint must stay synchronous (see the broken-pipe note at the end
 * of `src/cli/main.ts`) and `TicketManager.create` returns a `Ticket`, not a `Promise`. Node has
 * no synchronous HTTP client, so `spawnSync` waits for a `curl` process. WHY curl and not a node
 * child: it starts several times faster, and `process.execPath` is not node inside an Electron host.
 */

import { spawnSync, type SpawnSyncReturns } from "node:child_process";

import { LINE_SEPARATOR } from "./text.js";

/** What came back: an HTTP response of any status, or why there was none. */
export type HttpPostResult =
    | { readonly kind: "response"; readonly status: number; readonly body: string }
    | { readonly kind: "failed"; readonly reason: string };

/** The network seam: the real implementation plus a fake in the unit tests. */
export interface HttpPost {
    post(url: string, jsonBody: string, timeoutMs: number): HttpPostResult;
}

/** curl's startup and teardown on top of the request's own timeout, before it is killed. */
const PROCESS_MARGIN_MS = 1000;
const MS_PER_SECOND = 1000;

/** Runs the `curl` on PATH once. Follows no redirect. */
export class CurlHttpPost implements HttpPost {
    post(url: string, jsonBody: string, timeoutMs: number): HttpPostResult {
        const processTimeoutMs = timeoutMs + PROCESS_MARGIN_MS;
        const curl = spawnSync("curl", CurlHttpPost.argumentsFor(url, jsonBody, timeoutMs), {
            encoding: "utf8",
            timeout: processTimeoutMs,
            killSignal: "SIGKILL",
            stdio: ["ignore", "pipe", "pipe"],
        });
        if (curl.error !== undefined) {
            return { kind: "failed", reason: CurlHttpPost.spawnFailureReason(curl.error, processTimeoutMs) };
        }
        if (curl.status !== 0) {
            return { kind: "failed", reason: CurlHttpPost.exitFailureReason(curl) };
        }
        return CurlHttpPost.parsedResponse(curl.stdout);
    }

    private static argumentsFor(url: string, jsonBody: string, timeoutMs: number): string[] {
        return [
            // Ignores the user's ~/.curlrc. curl honors it only as the FIRST argument.
            "-q",
            "--silent",
            "--show-error",
            // Takes the URL literally: no `[1-3]` or `{a,b}` expansion.
            "--globoff",
            "--max-time",
            String(timeoutMs / MS_PER_SECOND),
            "--header",
            "content-type: application/json",
            "--data-raw",
            jsonBody,
            // The status goes on a last line of its own, after the body.
            "--write-out",
            "\\n%{http_code}",
            "--url",
            url,
        ];
    }

    private static parsedResponse(stdout: string): HttpPostResult {
        const statusLineStart = stdout.lastIndexOf(LINE_SEPARATOR);
        return {
            kind: "response",
            status: Number(stdout.slice(statusLineStart + LINE_SEPARATOR.length)),
            body: stdout.slice(0, statusLineStart),
        };
    }

    private static spawnFailureReason(error: NodeJS.ErrnoException, processTimeoutMs: number): string {
        switch (error.code) {
            case "ENOENT":
                return "curl not found on PATH; install curl";
            case "ETIMEDOUT":
                return `curl did not finish within ${processTimeoutMs} ms and was killed`;
            default:
                return error.message;
        }
    }

    /** The first line only: a TLS failure adds lines of generic advice, and the warning is one line. */
    private static exitFailureReason(curl: SpawnSyncReturns<string>): string {
        const [message = ""] = curl.stderr.trim().split(LINE_SEPARATOR);
        if (message !== "") {
            return message;
        }
        return curl.signal === null ? `curl failed with exit code ${curl.status}` : `curl was killed by ${curl.signal}`;
    }
}
