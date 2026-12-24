/**
 * Ticket ids from the shared counter (`tid_<N>_e`), with a random `tid_` id when it cannot answer.
 *
 * Counter contract: `POST <url>` body `{"name":"ticket"}` → 200 `{"name":"ticket","claimed":<N>}`,
 * N a positive integer that no other caller ever receives.
 */

import { TicketId } from "./id.js";
import { ChildProcessHttpPost, type HttpPost, type HttpPostResult } from "./sync-http-post.js";

export const DEFAULT_TICKET_ID_COUNTER_URL = "https://ttnocora2hjxkfr3kce7m4bisq0cjgzm.lambda-url.us-east-1.on.aws/";
/** Overrides the counter URL; set to the empty string to turn the counter off (random ids, no warning). */
export const TICKET_ID_COUNTER_URL_ENV = "TICKET_ID_COUNTER_URL";
const TICKET_ID_COUNTER_NAME = "ticket";
const CLAIM_REQUEST_BODY = JSON.stringify({ name: TICKET_ID_COUNTER_NAME });
/**
 * Short, so `create` never hangs on a slow or unreachable counter. The whole claim can take
 * slightly longer: `ChildProcessHttpPost` adds its child-process margin before killing.
 */
const TICKET_ID_COUNTER_TIMEOUT_MS = 3000;
const HTTP_OK = 200;

/** Receives the one-line notice (no `Warning:` prefix) that a random id replaced a counter id. */
export type TicketIdWarning = (message: string) => void;

/** An asynchronous `HttpPost.post`. */
export type AsyncHttpPost = (url: string, jsonBody: string, timeoutMs: number) => Promise<HttpPostResult>;

type CounterClaim = { readonly kind: "claimed"; readonly claimed: number } | { readonly kind: "failed"; readonly reason: string };

export class CounterTicketIdSource {
    constructor(
        private readonly url: string,
        private readonly http: HttpPost,
        private readonly warn: TicketIdWarning,
    ) {}

    /**
     * The source the environment asks for: the counter at `$TICKET_ID_COUNTER_URL` (default
     * `DEFAULT_TICKET_ID_COUNTER_URL`), or plain random ids when that variable is set but empty.
     */
    static forEnvironment(env: NodeJS.ProcessEnv, warn: TicketIdWarning): () => string {
        const url = env[TICKET_ID_COUNTER_URL_ENV] ?? DEFAULT_TICKET_ID_COUNTER_URL;
        if (url === "") {
            return () => TicketId.generate();
        }
        const source = new CounterTicketIdSource(url, new ChildProcessHttpPost(), warn);
        return () => source.next();
    }

    /**
     * `forEnvironment(...)()` over a caller's own asynchronous POST. For a host that must not block,
     * or that cannot run the child process: Obsidian's binary ignores `ELECTRON_RUN_AS_NODE`, so
     * `ChildProcessHttpPost` would start a second Obsidian there.
     *
     * @param post MUST settle within its `timeoutMs`; a rejection counts as a failed claim.
     */
    static async nextAsync(env: NodeJS.ProcessEnv, post: AsyncHttpPost, warn: TicketIdWarning): Promise<string> {
        const url = env[TICKET_ID_COUNTER_URL_ENV] ?? DEFAULT_TICKET_ID_COUNTER_URL;
        if (url === "") {
            return TicketId.generate();
        }
        let result: HttpPostResult;
        try {
            result = await post(url, CLAIM_REQUEST_BODY, TICKET_ID_COUNTER_TIMEOUT_MS);
        } catch (error) {
            result = { kind: "failed", reason: error instanceof Error ? error.message : String(error) };
        }
        return CounterTicketIdSource.idOf(CounterTicketIdSource.claimOf(result), warn);
    }

    /** A counter id, or — on ANY failure — a random `tid_` id plus one warning. */
    next(): string {
        const result = this.http.post(this.url, CLAIM_REQUEST_BODY, TICKET_ID_COUNTER_TIMEOUT_MS);
        return CounterTicketIdSource.idOf(CounterTicketIdSource.claimOf(result), this.warn);
    }

    private static idOf(claim: CounterClaim, warn: TicketIdWarning): string {
        if (claim.kind === "claimed") {
            return TicketId.ofCounter(claim.claimed);
        }
        const id = TicketId.generate();
        warn(
            `ticket id counter unavailable [${claim.reason}]; used random id [${id}]. ` +
                `Set ${TICKET_ID_COUNTER_URL_ENV}= (empty) to skip the counter.`,
        );
        return id;
    }

    private static claimOf(result: HttpPostResult): CounterClaim {
        if (result.kind === "failed") {
            return result;
        }
        if (result.status !== HTTP_OK) {
            return { kind: "failed", reason: `HTTP ${result.status}` };
        }
        return CounterTicketIdSource.parsedClaim(result.body);
    }

    private static parsedClaim(body: string): CounterClaim {
        let parsed: unknown;
        try {
            parsed = JSON.parse(body);
        } catch {
            return { kind: "failed", reason: "response is not JSON" };
        }
        const claimed = (parsed as { claimed?: unknown } | null)?.claimed;
        if (typeof claimed !== "number" || !Number.isSafeInteger(claimed) || claimed < 1) {
            return { kind: "failed", reason: `claimed is not a positive integer: ${JSON.stringify(claimed)}` };
        }
        return { kind: "claimed", claimed };
    }
}
