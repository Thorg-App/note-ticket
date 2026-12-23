/**
 * Line-based reader/writer for the YAML *subset* used by ticket frontmatter:
 * `key: value` lines, quoted scalars, and arrays in two forms: inline `[a, b]` (what `ticket`
 * writes) and a block list of `  - a` lines (what Obsidian's Properties editor writes).
 *
 * WHY-NOT js-yaml: a real YAML parser disagrees with the bash implementation on
 * edge cases (quoting, escapes, type coercion) and would silently change the
 * on-disk contract the BDD suite pins. Values are therefore kept RAW — exactly
 * the bytes that follow the colon — and interpreted only on demand.
 */

import { LINE_SEPARATOR } from "./text.js";

const FRONTMATTER_MARKER = "---";

/** `  - x`: one item of a YAML block list; group 1 is its raw text. */
const BLOCK_LIST_ITEM = /^\s*-(?:\s+(.*))?$/;
/** YAML allows these between the items of a block list. */
const BLANK_OR_COMMENT = /^\s*(?:#.*)?$/;
/** `a # why` or `"a" # why`: group 1 is the block list item without its comment; a quoted `#` stays. */
const ITEM_WITH_COMMENT = /^(".*?"|'.*?'|[^"'].*?)\s+#.*$/;
/** Text that an inline YAML list does not read as that one string unless it is quoted. */
const NEEDS_QUOTES = /^[&*!|>%@`]|[[\]{},]|(^|\s)#|:(\s|$)/;

/** Text that is the same string in YAML without quotes; anything doubtful is left out. */
const PLAIN_TEXT = /^[A-Za-z0-9][^:#"'\\]*$/;
/** One word that YAML may read as a number, date, boolean or null: `1.10`, `2026-12-25`, `true`. */
const TYPED_WORD = /^(?:\d\S*|true|false|yes|no|on|off|y|n|null)$/i;
/** Leaves out `- a`, `-1`, `.5` and `~`, which an inline YAML list refuses or reads as another type. */
const PLAIN_LIST_ITEM_START = /^[A-Za-z0-9/_]/;

/**
 * A `key: value` frontmatter line. `rawValue` is the on-disk text of that line, untouched: `""`
 * for a YAML block list, whose items are on the lines below (`Frontmatter.getArray` reads them).
 */
export interface FrontmatterEntry {
    readonly key: string;
    readonly rawValue: string;
}

const QUOTES = ['"', "'"] as const;

/** A frontmatter value is either a scalar string or an array. */
export type FrontmatterJsonValue = string | readonly string[];

/**
 * Interpretation of raw frontmatter values. Stateless: the rules are a property
 * of the format, not of any document.
 */
export class FrontmatterValue {
    /**
     * `"My Title"` -> `My Title`, and the same for single quotes, which Obsidian writes around a
     * value that holds a double quote. Inner escapes are left as-is (bash parity).
     */
    static unquote(rawValue: string): string {
        const isQuoted =
            rawValue.length >= 2 &&
            QUOTES.some((quote) => rawValue.startsWith(quote) && rawValue.endsWith(quote));
        return isQuoted ? rawValue.slice(1, -1) : rawValue;
    }

    static isArray(rawValue: string): boolean {
        return rawValue.startsWith("[") && rawValue.endsWith("]") && rawValue.length >= 2;
    }

    /**
     * `[a, "b"]` -> `["a", "b"]`. Empty items are dropped, so `[]`, `[ ]` and
     * `[a, , b]` all yield clean arrays. A comma always separates, also inside quotes.
     */
    static parseArray(rawValue: string): readonly string[] {
        const inner = FrontmatterValue.isArray(rawValue) ? rawValue.slice(1, -1) : rawValue;
        return FrontmatterValue.arrayItems(inner.split(","));
    }

    /** The items of an array from their raw texts, whichever form the array has on disk. */
    static arrayItems(rawItems: readonly string[]): readonly string[] {
        return rawItems.map((item) => FrontmatterValue.unquote(item.trim())).filter((item) => item !== "");
    }

    /**
     * `["a", "b"]` -> `[a, b]` — the on-disk inline form written by `create`. An item that needs YAML
     * quotes (`[[note]]`, `#x`) gets them, so a rewrite keeps the quotes that reading stripped.
     */
    static serializeArray(items: readonly string[]): string {
        return `[${items.map((item) => FrontmatterValue.quotedIfNeeded(item)).join(", ")}]`;
    }

    /** An inline array as typed, with quotes added to the items that need them: `[#12, 1.10, a]` -> `["#12", "1.10", a]`. */
    static quotedArray(rawValue: string): string {
        const pieces = rawValue.slice(1, -1).split(",");
        // WHY tracked: in `["a, #12, b"]` the `#12` is inside someone's quotes; more quotes would end them early.
        let openQuote: string | undefined;
        const items = pieces.map((piece) => {
            const item = piece.trim();
            if (openQuote !== undefined) {
                openQuote = item.endsWith(openQuote) ? undefined : openQuote;
                return item;
            }
            const quote = QUOTES.find((each) => item.startsWith(each));
            if (quote === undefined) {
                return FrontmatterValue.quotedListItem(item);
            }
            openQuote = item.length > 1 && item.endsWith(quote) ? undefined : quote;
            return item;
        });
        return `[${items.filter((item) => item !== "").join(", ")}]`;
    }

    /** An item without quotes around it, in quotes when YAML would not read it as that one string. */
    private static quotedListItem(item: string): string {
        const isPlain = PLAIN_LIST_ITEM_START.test(item) && !NEEDS_QUOTES.test(item) && !TYPED_WORD.test(item);
        // WHY no double quotes around a backslash: YAML would read an escape there.
        const quote = QUOTES.find((each) => !item.includes(each) && !(each === '"' && item.includes("\\")));
        return item === "" || isPlain || quote === undefined ? item : `${quote}${item}${quote}`;
    }

    private static quotedIfNeeded(item: string): string {
        // A quote at one end only: a piece of a quoted item that holds a comma, written back as it was.
        const isQuotedPiece = QUOTES.some((quote) => item.startsWith(quote) || item.endsWith(quote));
        if (isQuotedPiece || !NEEDS_QUOTES.test(item)) {
            return item;
        }
        const quote = QUOTES.find((each) => !item.includes(each));
        return quote === undefined ? item : `${quote}${item}${quote}`;
    }

    /**
     * Free text as one YAML scalar: plain when that is safe, else in quotes. `readText` reverses it.
     *
     * WHY single quotes for text with `"` or `\\`: they need no escapes, which `query` would print.
     * Only text that also holds a `'` is written in double quotes with escapes.
     */
    static serializeText(text: string): string {
        if (PLAIN_TEXT.test(text) && !TYPED_WORD.test(text)) {
            return text;
        }
        const needsEscapes = /["\\]/.test(text);
        return needsEscapes && !text.includes("'") ? `'${text}'` : `"${text.replace(/["\\]/g, "\\$&")}"`;
    }

    /** Free text from its raw form: quotes stripped, `\"` and `\\` in double quotes and `''` in single quotes unescaped. */
    static readText(rawValue: string): string {
        const text = FrontmatterValue.unquote(rawValue);
        if (text === rawValue) {
            return text;
        }
        return rawValue.startsWith('"') ? text.replace(/\\(["\\])/g, "$1") : text.replace(/''/g, "'");
    }

    /** Scalar or array, decided by the raw text — the shape `query` emits as JSON. */
    static toJson(rawValue: string): FrontmatterJsonValue {
        return FrontmatterValue.isArray(rawValue)
            ? FrontmatterValue.parseArray(rawValue)
            : FrontmatterValue.unquote(rawValue);
    }
}

/** A YAML block list found below its key line. */
interface BlockList {
    readonly items: readonly string[];
    /** Index of the line after the last item. */
    readonly end: number;
}

/**
 * The frontmatter block: an ordered, immutable sequence of lines.
 *
 * Lines are kept verbatim so that untouched fields, comments and blank lines
 * survive a read/write round trip byte-for-byte. Key order is part of the
 * contract (`query` emits JSON keys in file order).
 *
 * Duplicate keys are NOT set semantics: every lookup and mutation addresses the
 * FIRST occurrence only, and `toJsonRecord` collapses duplicates to the last value
 * at the first key's position. Bash instead rewrites/deletes EVERY matching line and
 * emits duplicate JSON keys, so a hand-edited file with a repeated key is one of the
 * documented divergences rather than a promise this class keeps.
 */
export class Frontmatter {
    private constructor(private readonly lines: readonly string[]) {}

    static readonly EMPTY = new Frontmatter([]);

    static fromLines(lines: readonly string[]): Frontmatter {
        return new Frontmatter([...lines]);
    }

    /** Build a block from field pairs, in the given order. */
    static fromEntries(entries: readonly FrontmatterEntry[]): Frontmatter {
        return new Frontmatter(entries.map((entry) => `${entry.key}: ${entry.rawValue}`));
    }

    toLines(): readonly string[] {
        return this.lines;
    }

    /**
     * Field lines in file order. A field line starts with an ASCII letter and
     * contains a colon; everything else (comments, blanks, indented
     * continuations) is not a field.
     */
    entries(): readonly FrontmatterEntry[] {
        const entries: FrontmatterEntry[] = [];
        for (const line of this.lines) {
            const entry = Frontmatter.parseLine(line);
            if (entry) {
                entries.push(entry);
            }
        }
        return entries;
    }

    has(key: string): boolean {
        return this.indexOfKey(key) >= 0;
    }

    /** Raw on-disk value (quotes and brackets intact, `""` for a block list), or undefined. */
    get(key: string): string | undefined {
        const index = this.indexOfKey(key);
        if (index < 0) {
            return undefined;
        }
        return Frontmatter.parseLine(this.lines[index] as string)?.rawValue;
    }

    /** Scalar value with surrounding quotes stripped. */
    getString(key: string): string | undefined {
        const rawValue = this.get(key);
        return rawValue === undefined ? undefined : FrontmatterValue.unquote(rawValue);
    }

    /** Free text, unescaped; a block list reads as its inline form `[a, b]`. */
    getText(key: string): string | undefined {
        const index = this.indexOfKey(key);
        if (index < 0) {
            return undefined;
        }
        const blockList = this.blockListAt(index);
        return blockList === undefined
            ? FrontmatterValue.readText(this.get(key) as string)
            : FrontmatterValue.serializeArray(blockList.items);
    }

    /** Items of an inline array or a block list, without quotes; an absent key yields an empty array. */
    getArray(key: string): readonly string[] {
        const index = this.indexOfKey(key);
        if (index < 0) {
            return [];
        }
        return this.blockListAt(index)?.items ?? FrontmatterValue.parseArray(this.get(key) as string);
    }

    /**
     * Set a field, preserving key order for an existing key. The items of a block list go with
     * the old value: left behind, they would be invalid YAML below the new one.
     *
     * WHY prepend for a new key: bash `update_yaml_field` inserts after the
     * opening `---`, so a newly added field becomes the FIRST entry. Verified
     * against ./ticket; JSONL key order depends on it.
     */
    withField(key: string, rawValue: string): Frontmatter {
        const line = `${key}: ${rawValue}`;
        const index = this.indexOfKey(key);
        if (index < 0) {
            return new Frontmatter([line, ...this.lines]);
        }
        return this.withLinesReplaced(index, [line]);
    }

    /** Drop a field, with its items when it is a block list. Idempotent — absent keys are a no-op. */
    withoutField(key: string): Frontmatter {
        const index = this.indexOfKey(key);
        return index < 0 ? this : this.withLinesReplaced(index, []);
    }

    /** Field values keyed and ordered as on disk — the payload `query` serializes. */
    toJsonRecord(): Record<string, FrontmatterJsonValue> {
        const record: Record<string, FrontmatterJsonValue> = {};
        this.lines.forEach((line, index) => {
            const entry = Frontmatter.parseLine(line);
            if (entry) {
                record[entry.key] = this.blockListAt(index)?.items ?? FrontmatterValue.toJson(entry.rawValue);
            }
        });
        return record;
    }

    /** The field whose key line is at `index`, block list items included, replaced by `replacement`. */
    private withLinesReplaced(index: number, replacement: readonly string[]): Frontmatter {
        const end = this.blockListAt(index)?.end ?? index + 1;
        return new Frontmatter([...this.lines.slice(0, index), ...replacement, ...this.lines.slice(end)]);
    }

    /** The block list below the key line at `keyIndex`; undefined when the field is not one. */
    private blockListAt(keyIndex: number): BlockList | undefined {
        const keyLineValue = Frontmatter.parseLine(this.lines[keyIndex] as string)?.rawValue;
        if (keyLineValue === undefined || !BLANK_OR_COMMENT.test(keyLineValue)) {
            return undefined;
        }
        const rawItems: string[] = [];
        let end = keyIndex + 1;
        for (let index = end; index < this.lines.length; index++) {
            const line = this.lines[index] as string;
            const item = BLOCK_LIST_ITEM.exec(line);
            if (item !== null) {
                rawItems.push((item[1] ?? "").replace(ITEM_WITH_COMMENT, "$1"));
                end = index + 1;
            } else if (!BLANK_OR_COMMENT.test(line)) {
                break;
            }
        }
        return rawItems.length === 0 ? undefined : { items: FrontmatterValue.arrayItems(rawItems), end };
    }

    private indexOfKey(key: string): number {
        return this.lines.findIndex((line) => Frontmatter.parseLine(line)?.key === key);
    }

    /**
     * Split a field line at its FIRST colon. Keys are ASCII-letter-initial, which
     * excludes list items (`- x`) and indented continuations.
     *
     * Two shapes where bash's `_file_to_jsonl` differs, both hand-edit-only because `create`
     * and `update_yaml_field` always write `": "` (measured against ./ticket):
     *   - a letter-initial line with NO colon (`nocolon`) is not a field here; bash emits the
     *     whole line as a key with an empty value (`"nocolon":""`);
     *   - a colon with no following space (`title:` or `title:Hi`) splits here into key
     *     `title`; bash's `FS=": "` never splits, so its key is `"title:"` / `"title:Hi"`.
     * See the divergence list.
     */
    private static parseLine(line: string): FrontmatterEntry | undefined {
        if (!/^[a-zA-Z]/.test(line)) {
            return undefined;
        }
        const colon = line.indexOf(":");
        if (colon < 0) {
            return undefined;
        }
        return { key: line.slice(0, colon), rawValue: line.slice(colon + 1).trim() };
    }
}

/**
 * How a file delimits its frontmatter. Preserved so that serialization never
 * restructures a file it was only asked to edit a field in.
 *
 * - `none`: no `---` line at all; the whole file is body.
 * - `unterminated`: an opening `---` with no closing one; everything after it is
 *   block and there is no body.
 * - `terminated`: the normal shape written by `create`.
 */
type BlockShape = "none" | "unterminated" | "terminated";

/**
 * A ticket file's text split into its frontmatter block and its body.
 *
 * `text()` reproduces the original bytes exactly when nothing was changed, for ALL
 * three block shapes — a malformed file is edited, never silently repaired, which is
 * what bash's line-oriented `sed` does too.
 */
export class TicketDocument {
    private constructor(
        readonly frontmatter: Frontmatter,
        /** Text before the opening marker. Empty for every ticket the tool writes. */
        private readonly prologue: readonly string[],
        private readonly bodyLines: readonly string[],
        private readonly shape: BlockShape,
    ) {}

    /**
     * Parse file text. The block spans from the first line that is exactly `---`
     * to the next such line (or EOF), mirroring the bash `front_count` logic.
     */
    static parse(text: string): TicketDocument {
        const lines = text.split(LINE_SEPARATOR);
        const openIndex = lines.indexOf(FRONTMATTER_MARKER);
        if (openIndex < 0) {
            return new TicketDocument(Frontmatter.EMPTY, [], lines, "none");
        }
        const closeIndex = lines.indexOf(FRONTMATTER_MARKER, openIndex + 1);
        const prologue = lines.slice(0, openIndex);
        if (closeIndex < 0) {
            const block = Frontmatter.fromLines(lines.slice(openIndex + 1));
            return new TicketDocument(block, prologue, [], "unterminated");
        }
        return new TicketDocument(
            Frontmatter.fromLines(lines.slice(openIndex + 1, closeIndex)),
            prologue,
            lines.slice(closeIndex + 1),
            "terminated",
        );
    }

    static of(frontmatter: Frontmatter, body: string): TicketDocument {
        return new TicketDocument(frontmatter, [], body.split(LINE_SEPARATOR), "terminated");
    }

    /**
     * Whether an opening `---` fence was found at all.
     *
     * False for a file that has none — and for a CRLF file, whose `---\r` is not the
     * fence: the distinction between "no block" and "no `id` in the block" is what keeps
     * the load error from naming a field the file visibly contains.
     */
    hasFrontmatterBlock(): boolean {
        return this.shape !== "none";
    }

    /** Body text after the closing marker, verbatim. Empty when there is no closing marker. */
    body(): string {
        return this.bodyLines.join(LINE_SEPARATOR);
    }

    /**
     * Replace the frontmatter, keeping the file's existing shape. A file that had no
     * block at all gains a properly terminated one — there is no way to add fields
     * without delimiting them.
     */
    withFrontmatter(frontmatter: Frontmatter): TicketDocument {
        const shape: BlockShape = this.shape === "none" ? "terminated" : this.shape;
        return new TicketDocument(frontmatter, this.prologue, this.bodyLines, shape);
    }

    /** Full file text; byte-identical to the parsed input when nothing was changed. */
    text(): string {
        if (this.shape === "none") {
            return this.bodyLines.join(LINE_SEPARATOR);
        }
        if (this.shape === "unterminated") {
            return [...this.prologue, FRONTMATTER_MARKER, ...this.frontmatter.toLines()].join(LINE_SEPARATOR);
        }
        return [
            ...this.prologue,
            FRONTMATTER_MARKER,
            ...this.frontmatter.toLines(),
            FRONTMATTER_MARKER,
            ...this.bodyLines,
        ].join(LINE_SEPARATOR);
    }
}
