import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { Worker } from "node:worker_threads";

import { CurlHttpPost, type HttpPostResult } from "../src/core/sync-http-post.js";

const JSON_BODY = '{"name":"ticket"}';
const AMPLE_TIMEOUT_MS = 5000;
const SHORT_TIMEOUT_MS = 200;
/** Port 1 refuses connections at once. */
const REFUSING_URL = "http://127.0.0.1:1/";

/**
 * WHY a worker thread: `post` blocks this thread's event loop, so a server on it could not answer.
 * `/echo` answers what it received, `/error` a 500, `/multiline` a body with newlines, `/silent` never.
 */
const SERVER_SCRIPT = `
const { createServer } = require("node:http");
const { parentPort } = require("node:worker_threads");
createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
        if (request.url === "/silent") return;
        if (request.url === "/error") return response.writeHead(500).end("broken");
        if (request.url === "/multiline") return response.end("a\\nb\\n");
        response.end(JSON.stringify({ method: request.method, type: request.headers["content-type"], body }));
    });
}).listen(0, "127.0.0.1", function () { parentPort.postMessage(this.address().port); });
`;

function withEnv<T>(name: string, value: string, body: () => T): T {
    const previous = process.env[name];
    process.env[name] = value;
    try {
        return body();
    } finally {
        if (previous === undefined) {
            delete process.env[name];
        } else {
            process.env[name] = previous;
        }
    }
}

function post(url: string, timeoutMs = AMPLE_TIMEOUT_MS): HttpPostResult {
    return new CurlHttpPost().post(url, JSON_BODY, timeoutMs);
}

function failureReasonOf(result: HttpPostResult): string {
    assert.equal(result.kind, "failed");
    return result.kind === "failed" ? result.reason : "";
}

describe("CurlHttpPost", () => {
    let server: Worker;
    let origin: string;
    let scratch: string;

    before(async () => {
        // WHY not the system temp dir: a fake curl must be executable, and TMPDIR can be a noexec mount.
        mkdirSync(resolve(".tmp"), { recursive: true });
        scratch = mkdtempSync(resolve(".tmp", "curl-http-post-"));
        server = new Worker(SERVER_SCRIPT, { eval: true });
        const port = await new Promise<number>((done, fail) => {
            server.once("message", done);
            server.once("error", fail);
        });
        origin = `http://127.0.0.1:${port}`;
    });

    after(async () => {
        await server.terminate();
        rmSync(scratch, { recursive: true, force: true });
    });

    /** A directory holding only a `curl` that runs `script`, to stand in for PATH. */
    function pathWithFakeCurl(script: string): string {
        const directory = mkdtempSync(join(scratch, "bin-"));
        const curl = join(directory, "curl");
        writeFileSync(curl, `#!/bin/sh\n${script}\n`);
        chmodSync(curl, 0o755);
        return directory;
    }

    it("sends the body as a JSON POST and returns the answer", () => {
        const result = post(`${origin}/echo`);
        assert.deepEqual(result, {
            kind: "response",
            status: 200,
            body: JSON.stringify({ method: "POST", type: "application/json", body: JSON_BODY }),
        });
    });

    it("returns a non-200 answer as a response", () => {
        assert.deepEqual(post(`${origin}/error`), { kind: "response", status: 500, body: "broken" });
    });

    it("keeps the newlines of the answer's body", () => {
        assert.deepEqual(post(`${origin}/multiline`), { kind: "response", status: 200, body: "a\nb\n" });
    });

    it("ignores the user's .curlrc", () => {
        writeFileSync(join(scratch, ".curlrc"), `proxy = "${REFUSING_URL}"\n`);
        assert.equal(withEnv("CURL_HOME", scratch, () => post(`${origin}/echo`)).kind, "response");
    });

    it("names the timeout when the server does not answer in time", () => {
        assert.match(failureReasonOf(post(`${origin}/silent`, SHORT_TIMEOUT_MS)), /timed out/);
    });

    it("gives curl's one-line message when the connection is refused", () => {
        assert.match(failureReasonOf(post(REFUSING_URL)), /^curl: \(7\) .+$/);
    });

    it("says that curl is missing when it is not on PATH", () => {
        const reason = withEnv("PATH", scratch, () => failureReasonOf(post(`${origin}/echo`)));
        assert.match(reason, /curl not found on PATH/);
    });

    it("kills a curl that outlives its own timeout, and says so", () => {
        const path = pathWithFakeCurl("exec /bin/sleep 30");
        const reason = withEnv("PATH", path, () => failureReasonOf(post(`${origin}/echo`, SHORT_TIMEOUT_MS)));
        assert.equal(reason, "curl did not finish within 1200 ms and was killed");
    });

    it("names the exit code when curl fails without a message", () => {
        const reason = withEnv("PATH", pathWithFakeCurl("exit 9"), () => failureReasonOf(post(`${origin}/echo`)));
        assert.equal(reason, "curl failed with exit code 9");
    });
});
