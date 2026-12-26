import { TagTopic, type TagUsage, TagUsages } from "../../core/tag-usage.js";
import { LINE_SEPARATOR } from "../../core/text.js";
import type { Ticket } from "../../core/ticket.js";
import { UsageError } from "../cli-error.js";

const ALL_FLAG = "--all";

/** "Current" is a number of tickets, not of days: it fits a busy store and a quiet one. */
const RECENT_TICKETS = 200;
const RECENT_TAGS_SHOWN = 40;
const TITLE_MATCH_TICKETS = 50;
const TITLE_MATCH_TAGS_SHOWN = 15;

const ISO_DATE_LENGTH = "YYYY-MM-DD".length;

/**
 * `tags [--all] [topic...]`: the tags to choose from for a new ticket.
 *
 * - no arguments: the tags the newest tickets use, so tags of finished work drop out by themselves
 * - topics: for each, the tags named like it and the tags on the newest tickets with it in the title
 * - `--all`: every tag of the store
 */
export class TagsCommand {
    /** @throws UsageError for an unknown flag, a blank topic, or `--all` together with topics. */
    static render(tickets: readonly Ticket[], args: readonly string[], programName: string): string {
        const showAll = args.includes(ALL_FLAG);
        const words = args.filter((arg) => arg !== ALL_FLAG);
        if (words.some((word) => word.startsWith("-")) || (showAll && words.length > 0)) {
            throw TagsCommand.usage(programName);
        }
        const usages = TagUsages.of(tickets);
        const lines = words.length > 0
            ? words.flatMap((word) => TagsCommand.topicLines(word, usages, programName))
            : TagsCommand.overviewLines(usages, showAll, programName);
        return lines.map((line) => `${line}${LINE_SEPARATOR}`).join("");
    }

    private static overviewLines(usages: TagUsages, showAll: boolean, programName: string): readonly string[] {
        const all = usages.mostUsedFirst();
        if (all.length === 0) {
            return ["No tags in this ticket store yet."];
        }
        if (showAll) {
            return [`All tags (tickets that carry each): ${TagsCommand.counts(all)}`];
        }
        const shown = usages.newest(RECENT_TICKETS).mostUsedFirst().slice(0, RECENT_TAGS_SHOWN);
        const lines = [`Tags on the newest ${RECENT_TICKETS} tickets (how many carry each): ${TagsCommand.counts(shown)}`];
        const hiddenCount = all.length - shown.length;
        if (hiddenCount > 0) {
            lines.push(
                `${hiddenCount} older or rarer tags not shown. By topic: ${programName} tags <topic>. ` +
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
        const onTitles = usages.titled(topic).newest(TITLE_MATCH_TICKETS).mostUsedFirst().slice(0, TITLE_MATCH_TAGS_SHOWN);
        return [
            word,
            `  tags named like it (tickets, last used): ${TagsCommand.countsAndDates(named)}`,
            `  tags on the newest ${TITLE_MATCH_TICKETS} tickets with it in the title: ${TagsCommand.counts(onTitles)}`,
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
        return new UsageError([`Usage: ${programName} tags [<topic>...] | ${programName} tags ${ALL_FLAG}`]);
    }
}
