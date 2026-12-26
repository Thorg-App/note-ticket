import { TagTopic, type TagUsage, TagUsages } from "../../core/tag-usage.js";
import { LINE_SEPARATOR } from "../../core/text.js";
import type { Ticket } from "../../core/ticket.js";
import { UsageError } from "../cli-error.js";

const ALL_FLAG = "--all";

const DEFAULT_TAGS_SHOWN = 40;
/** A lone argument like this is how many tags to show, not a topic. */
const TAG_COUNT_PATTERN = /^\d+$/;
const TITLE_MATCH_TAGS_SHOWN = 15;

const ISO_DATE_LENGTH = "YYYY-MM-DD".length;

/**
 * `tags [N | --all | topic...]`: the tags to choose from for a new ticket, counted over all tickets.
 *
 * - `N` (default 40): the N most used tags
 * - `--all`: every tag of the store
 * - topics: for each, the tags named like it and the tags on tickets with it in the title
 */
export class TagsCommand {
    /** @throws UsageError for an unknown flag, a blank topic, a count of 0, or `--all` with another argument. */
    static render(tickets: readonly Ticket[], args: readonly string[], programName: string): string {
        const showAll = args.includes(ALL_FLAG);
        const words = args.filter((arg) => arg !== ALL_FLAG);
        if (words.some((word) => word.startsWith("-")) || (showAll && words.length > 0)) {
            throw TagsCommand.usage(programName);
        }
        const usages = TagUsages.of(tickets);
        const [first] = words;
        const isCount = words.length === 1 && first !== undefined && TAG_COUNT_PATTERN.test(first);
        const lines = words.length > 0 && !isCount
            ? words.flatMap((word) => TagsCommand.topicLines(word, usages, programName))
            : TagsCommand.mostUsedLines(usages, showAll ? Infinity : Number(first ?? DEFAULT_TAGS_SHOWN), programName);
        return lines.map((line) => `${line}${LINE_SEPARATOR}`).join("");
    }

    private static mostUsedLines(usages: TagUsages, count: number, programName: string): readonly string[] {
        if (count === 0) {
            throw TagsCommand.usage(programName);
        }
        const all = usages.mostUsedFirst();
        if (all.length === 0) {
            return ["No tags in this ticket store yet."];
        }
        const shown = all.slice(0, count);
        const lines = [`Most used tags (tickets that carry each): ${TagsCommand.counts(shown)}`];
        const hiddenCount = all.length - shown.length;
        if (hiddenCount > 0) {
            lines.push(
                `${hiddenCount} rarer tags not shown. By topic: ${programName} tags <topic>. ` +
                    `Every tag: ${programName} tags ${ALL_FLAG}`,
            );
        }
        return lines;
    }

    private static topicLines(word: string, usages: TagUsages, programName: string): readonly string[] {
        const topic = TagTopic.parse(word);
        if (topic === undefined) {
            throw TagsCommand.usage(programName);
        }
        const named = usages.mostUsedFirst().filter(({ tag }) => topic.isIn(tag));
        const onTitles = usages.titled(topic).mostUsedFirst().slice(0, TITLE_MATCH_TAGS_SHOWN);
        return [
            word,
            `  tags named like it (tickets, last used): ${TagsCommand.countsAndDates(named)}`,
            `  tags on tickets with it in the title (top ${TITLE_MATCH_TAGS_SHOWN}): ${TagsCommand.counts(onTitles)}`,
        ];
    }

    private static counts(usages: readonly TagUsage[]): string {
        return TagsCommand.list(usages.map(({ tag, ticketCount }) => `${tag} (${ticketCount})`));
    }

    private static countsAndDates(usages: readonly TagUsage[]): string {
        return TagsCommand.list(
            usages.map(({ tag, ticketCount, lastUsedIso }) => {
                const date = lastUsedIso === "" ? "unknown" : lastUsedIso.slice(0, ISO_DATE_LENGTH);
                return `${tag} (${ticketCount}, ${date})`;
            }),
        );
    }

    private static list(items: readonly string[]): string {
        return items.length === 0 ? "none" : items.join(", ");
    }

    private static usage(programName: string): UsageError {
        return new UsageError([`Usage: ${programName} tags [N | <topic>...] | ${programName} tags ${ALL_FLAG}`]);
    }
}
