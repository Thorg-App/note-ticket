/** A pause that blocks the thread: the CLI entrypoint is synchronous. */
export class BlockingPause {
    static for(milliseconds: number): void {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
    }
}
