/**
 * A BLOCKING JSON POST, for the one network call the otherwise synchronous CLI makes
 * (claiming a ticket id from the shared counter).
 *
 * WHY blocking: the CLI entrypoint must stay synchronous (see the broken-pipe note at the end
 * of `src/cli/main.ts`) and `TicketManager.create` returns a `Ticket`, not a `Promise`. Node has
 * no synchronous HTTP client, so the request runs in a child node process that `spawnSync`
 * waits for.
 */

import { spawnSync } from "node:child_process";

/** What came back: an HTTP response of any status, or why there was none. */
export type HttpPostResult =
    | { readonly kind: "response"; readonly status: number; readonly body: string }
    | { readonly kind: "failed"; readonly reason: string };

/** The network seam: the real implementation plus a fake in the unit tests. */
export interface HttpPost {
    post(url: string, jsonBody: string, timeoutMs: number): HttpPostResult;
}

/** Child startup and teardown on top of the request's own timeout, before the child is killed. */
const CHILD_PROCESS_MARGIN_MS = 1000;

/**
 * Runs in the child. Prints ONE JSON document: `{"status","body"}` or `{"error"}`.
 * argv after `-e <script>`: url, body, timeout in ms.
 */
const CHILD_SCRIPT = `
const [url, body, timeoutMs] = process.argv.slice(1);
let output;
try {
    const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(Number(timeoutMs)),
    });
    output = { status: response.status, body: await response.text() };
} catch (error) {
    output = { error: String(error?.cause?.code ?? error?.cause?.message ?? error?.message ?? error) };
}
// WHY exit explicitly: an aborted connect can keep a socket, and so the process, alive past
// the timeout, and spawnSync waits for the EXIT. WHY in the callback: on macOS a pipe write is
// asynchronous, so exiting right after write() could cut the output short.
process.stdout.write(JSON.stringify(output), () => process.exit(0));
`;

export class ChildProcessHttpPost implements HttpPost {
    post(url: string, jsonBody: string, timeoutMs: number): HttpPostResult {
        const child = spawnSync(
            process.execPath,
            ["--input-type=module", "-e", CHILD_SCRIPT, url, jsonBody, String(timeoutMs)],
            {
                encoding: "utf8",
                timeout: timeoutMs + CHILD_PROCESS_MARGIN_MS,
                stdio: ["ignore", "pipe", "pipe"],
                // WHY: inside an Electron host (e.g. an editor extension using the library)
                // `process.execPath` is the Electron binary, which runs as plain node only with this.
                env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
            },
        );
        if (child.error !== undefined) {
            return { kind: "failed", reason: child.error.message };
        }
        return ChildProcessHttpPost.parsedChildOutput(child.stdout);
    }

    private static parsedChildOutput(stdout: string): HttpPostResult {
        try {
            const output = JSON.parse(stdout) as { status?: unknown; body?: unknown; error?: unknown };
            if (typeof output.status === "number" && typeof output.body === "string") {
                return { kind: "response", status: output.status, body: output.body };
            }
            return { kind: "failed", reason: String(output.error) };
        } catch {
            return { kind: "failed", reason: "request process gave no result" };
        }
    }
}
