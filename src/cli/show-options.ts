import { CliError, UsageError } from "./cli-error.js";

const USAGE = [
    "Usage: ticket show <id>",
    "       ticket show <id>... [--brief] [--section NAME]... [--notes [N|all]]",
    "       ticket show <id>... --fields a,b",
];

const DEFAULT_NOTE_COUNT = 3;
const NOTE_COUNT = /^([1-9][0-9]*|all)$/;

/** What `show` was asked to print. No part asked for means the whole file. */
export class ShowOptions {
    private constructor(
        readonly ids: readonly string[],
        readonly brief: boolean,
        readonly sections: readonly string[],
        /** How many of the newest notes; 0 when `--notes` was not given. */
        readonly noteCount: number,
        readonly fields: readonly string[],
    ) {}

    get isWholeFile(): boolean {
        return !this.brief && this.sections.length === 0 && this.noteCount === 0 && this.fields.length === 0;
    }

    /** @throws UsageError for no id, an unknown flag, or `--fields` with another part. */
    static parse(args: readonly string[]): ShowOptions {
        const ids: string[] = [];
        const sections: string[] = [];
        const fields: string[] = [];
        let brief = false;
        let noteCount = 0;
        const rest = [...args];
        while (rest.length > 0) {
            const arg = rest.shift() as string;
            const [flag, inline] = ShowOptions.split(arg);
            if (flag === "--brief" && inline === undefined) {
                brief = true;
            } else if (flag === "--section") {
                sections.push(ShowOptions.required(flag, inline ?? rest.shift()));
            } else if (flag === "--fields") {
                fields.push(...ShowOptions.fieldNamesOf(flag, inline ?? rest.shift()));
            } else if (flag === "--notes") {
                const isNumberNext = inline === undefined && NOTE_COUNT.test(rest[0] ?? "");
                // Digits alone are also an id: taken as a count, that ticket would silently not be shown.
                if (isNumberNext && ids.length === 0) {
                    throw new CliError(`is '${rest[0]}' an id or a count? Put the ids first, or write --notes=N`);
                }
                const next = isNumberNext ? rest.shift() : inline;
                noteCount = ShowOptions.noteCountOf(next);
            } else if (arg.startsWith("-")) {
                throw new UsageError([`Error: unknown option '${arg}'`, ...USAGE]);
            } else {
                ids.push(arg);
            }
        }
        if (ids.length === 0) {
            throw new UsageError(USAGE);
        }
        const options = new ShowOptions(ids, brief, sections, noteCount, fields);
        if (fields.length > 0 && (brief || sections.length > 0 || noteCount > 0)) {
            throw new UsageError(["Error: --fields cannot be combined with --brief, --section or --notes", ...USAGE]);
        }
        return options;
    }

    private static split(arg: string): readonly [string, string | undefined] {
        const equals = arg.startsWith("--") ? arg.indexOf("=") : -1;
        return equals < 0 ? [arg, undefined] : [arg.slice(0, equals), arg.slice(equals + 1)];
    }

    private static required(flag: string, value: string | undefined): string {
        if (value === undefined || value.trim() === "" || value.startsWith("--")) {
            throw new CliError(`option '${flag}' requires a value`);
        }
        return value;
    }

    /** At least one name: `--fields ,` left empty would read as "no part asked for" and print the whole file. */
    private static fieldNamesOf(flag: string, text: string | undefined): readonly string[] {
        const names = ShowOptions.required(flag, text)
            .split(",")
            .map((name) => name.trim())
            .filter((name) => name !== "");
        if (names.length === 0) {
            throw new CliError(`option '${flag}' requires a field name, got '${text}'`);
        }
        return names;
    }

    private static noteCountOf(text: string | undefined): number {
        if (text === undefined) {
            return DEFAULT_NOTE_COUNT;
        }
        if (!NOTE_COUNT.test(text)) {
            throw new CliError(`--notes takes a whole number from 1, or all, got '${text}'`);
        }
        return text === "all" ? Number.POSITIVE_INFINITY : Number(text);
    }
}
