import { LINE_SEPARATOR } from "../../core/text.js";

/** The flag that prints the complete reference; the short help names it. */
export const HELP_FULL_CLI_FLAG = "--help-full-cli";

/** Scope rule at `create`, in both help depths. */
const ONE_TICKET_ONE_WORK =
    "One ticket = one focused piece of work. Different work, even on the same topic: create + link";
/** The same rule at `add-note`, where scope creeps in: names only what a note MUST NOT do. */
const NOTE_KEEPS_SCOPE = "MUST NOT add different work or repurpose the ticket: create a new one";

/**
 * Help text. Two depths, composed from shared sections so no fact is written twice:
 *
 * - `short` (`help`, `--help`, `-h`): what an agent needs on every call — the core commands,
 *   `query` with examples, the ticket file anatomy, and where THIS directory's tickets live.
 * - `full` (`--help-full-cli`): every command and flag, plus the same shared sections.
 *
 * WHY the tickets dir is passed in, not resolved here: resolution touches the file system and
 * must never make help fail; `TicketsDirDescription` owns that and hands over finished text.
 */
export class HelpCommand {
    static short(cmd: string, ticketsDirDescription: string): string {
        return [
            HelpCommand.header(cmd),
            ticketsDirDescription,
            "",
            HelpCommand.coreCommands(),
            HelpCommand.query(cmd),
            HelpCommand.anatomy(),
            `All commands and flags (assignee, blocked, closed, dep tree, edit, ...): ${cmd} ${HELP_FULL_CLI_FLAG}`,
            "",
        ].join(LINE_SEPARATOR);
    }

    static full(cmd: string, ticketsDirDescription: string): string {
        return [
            HelpCommand.header(cmd),
            HelpCommand.allCommands(),
            HelpCommand.query(cmd),
            HelpCommand.anatomy(),
            HelpCommand.storageRules(),
            ticketsDirDescription,
            "",
        ].join(LINE_SEPARATOR);
    }

    private static header(cmd: string): string {
        return `${cmd} - minimal ticket system with dependency tracking: one markdown file per ticket

Usage: ${cmd} <command> [args]
`;
    }

    private static coreCommands(): string {
        return `Commands (<id>: full id, unique substring, or N alone for tid_N_e):
  create [title] [options]  Create a ticket. Prints JSON with id and full_path.
                            ${ONE_TICKET_ONE_WORK}
    -d, --description TEXT  Markdown body. MUST be self-contained: name files by repo-relative path.
                            Newlines: -d $'First line.\\n\\n- bullet'
    -t, --type TYPE         bug|feature|task|epic|chore [default: task]
    -p, --priority N        0-4, 0=highest [default: 2]
    --tags a,b              Comma-separated tags. Reuse existing ones: see tags
    --parent <id>           Parent ticket
    --replaces <id>[,<id>...]
                            Old tickets the new one replaces (upgrade, redo, revert)
    --leader NAME           Who leads the ticket. set <id> leader [NAME] changes it (no NAME removes it)
  show <id>...              Print the file, then its Replaced by/Blockers/Blocking/Children/Linked/Replaces.
                            Only a part, and the names of the rest (parts combine):
    --brief                 How it stands: set fields, blockers, section sizes, last note
    --section NAME          One section (repeatable)
    --notes [N|all]         The last N notes [default: 3]
    --fields a,b            Only these fields, one line per ticket
  find <regex>              Tickets with a matching line, closed too, one row each. Filters as ls, --limit=N [20]
  path <id>...              The ticket's file path
  start|close|reopen <id>   Set status to in_progress | closed | open
  status <id> <status>      Set status: open|in_progress|closed|punted|queued, or a custom name (p2).
                            queued: see queue; in_progress: worked on now
  dep <id> <dep-id>         <id> depends on <dep-id>. undep <id> <dep-id> removes it
  queue <id> [--behind <id>...]
                            Set status to queued: handed off, starts at its turn once its deps are closed (they
                            may still be open now). --behind: its turn comes once those tickets have STARTED
                            (dep: once they are CLOSED). Without it: by priority, longest queued first
  next                      Queued tickets that may start now, best first. A slot is free: start the first
  queued                    All queued tickets in processing order; \` <- [ids]\`: what each still waits for
  link <id> <id> [id...]    Link tickets both ways. unlink <id> <id> removes it
  replaces <id> <old-id> [<old-id>...]
                            <id> replaces the old tickets; their status stays. unreplaces <id> <old-id> removes it
  add-note <id> [text]      Append a timestamped note (text, or stdin when absent).
                            ${NOTE_KEEPS_SCOPE}
  ls [--status=X] [-T tag] [--leader=X]
                            List: <id> [<status>] - <title>[ <- [<dep ids>]]
  set <id> --<field> <value> [--<field> <value>...]
                            Set several fields in one change: assignee, leader, priority or a field the
                            store declares. "" removes one. A refused value changes nothing
  tags [N]                  The N most used tags [default: 40], to pick from for a new ticket. --all: every tag
  tags <topic>...           Tags named like each topic, and tags on tickets with it in the title
  ready                     Open/in_progress non-epic tickets whose deps are all closed
  stuck [--hours=N]         JSON array of tickets that will not move by themselves: why, how sure, whom they hold up.
                            --hours: in_progress longer than this is likely stuck [default: 12]
  query [jq-filter]         Print tickets as JSONL, filtered by jq when a filter is given
`;
    }

    private static query(cmd: string): string {
        return `query: one JSON object per ticket: every frontmatter key plus full_path. Values are
strings (priority too: "1"), except lists (deps, links, tags), which are arrays:
  ${cmd} query 'select(.status == "in_progress")'                  # tickets in progress
  ${cmd} query 'select(.type == "bug" and .priority == "0") | .id'  # ids of P0 bugs
  ${cmd} query 'select(any(.tags[]?; . == "auth")) | .full_path'    # files tagged auth
`;
    }

    private static anatomy(): string {
        return `Ticket file: <tickets dir>/<title-slug>.md. The frontmatter is mainly for READING. Change it with the
commands: they check ids, write both sides of a relation and stamp times. Hand-editing stays allowed. Example:
  ---
  id: nid_k3v9q2m7x1c8b4n6z0w5r2t8y_e
  title: "Fix login bug"
  status: open
  deps: [nid_r0ra2p9sdeagx12a49zhws9tn_e]
  links: []
  created_iso: 2026-12-13T19:05:33Z
  status_updated_iso: 2026-12-13T19:05:33Z
  type: bug
  priority: 1
  tags: [auth, ui]
  ---

  Login fails on an empty password.
Body: markdown. add-note appends under '## Notes': a '**<UTC time>**' line, then the text.
id: opaque unique string that create makes (tid_<number>_e; older or offline: tid_/nid_<random>_e).
MUST NOT change; never invent one. As an <id> argument, digits alone name tid_<digits>_e exactly
(7 and 007 are tid_7_e; never a substring match).
deps: ids this ticket waits on; each blocks it until closed.
queued_behind: ids this queued ticket comes after; each holds it only while itself queued.
links: related ids; a link MUST be listed in both files.
replaces / replaced_by (optional): ids of the old / the new tickets; MUST be listed in both files.
Status commands also set status_updated_iso (closed_iso on close).
Optional keys: assignee, leader, parent (an id), external-ref, created_from_dir, closed_iso, profile.
Keep one 'key: value' per line, arrays as [a, b] (a YAML block list is read too).
The filename is cosmetic: rename it (keep .md), or move it into any non-hidden subfolder.
`;
    }

    private static allCommands(): string {
        return `Commands:
  create [title] [options] Create ticket, prints JSON with id and full_path.
                           ${ONE_TICKET_ONE_WORK}.
                           When creating tickets SPLIT them up so that processing each ticket
                           will fit into 200K context window. IF common planning is required for tickets
                           create a ticket for plan creation and make it a dependency of implementation tickets.
    -d, --description      Description text. Goes into markdown body of the ticket.
                           MUST be self contained, if referencing files make sure they are referenced
                           with full relative path from git repo. And NOT just the file names.
                           This should give GOOD context for new agent picking this up.
                           For newlines use bash $'...\\n...' quoting, e.g.:
                             -d $'First line.\\n\\nSecond paragraph.\\n- bullet'
    --design               Design notes
    --acceptance           Acceptance criteria
    -t, --type             Type (bug|feature|task|epic|chore) [default: task]
    -p, --priority         Priority 0-4, 0=highest [default: 2]
    -a, --assignee         Assignee
    --leader               Who leads the ticket
    --external-ref         External reference (e.g., gh-123, JIRA-456)
    --parent               Parent ticket ID
    --replaces <id>[,<id>...]
                           Old tickets that the new one replaces (see replaces). Exit 4: the ticket IS
                           created, but an old one was not updated; run the command on stderr, not create
    --tags                 Comma-separated tags (e.g., --tags ui,backend,urgent)
  start <id>               Set status to in_progress
  close <id>               Set status to closed (refused for a ticket carrying a tag the
                           store lists in "plain_close_refused_for_tags")
  reopen <id>              Set status to open
  status <id> <status>     Update status (open|in_progress|closed|punted|queued), or a custom
                           name like p2 that ready/blocked never pick up. A custom name the
                           store's ticket_config.json lists in "done_statuses" counts as closed;
                           one in "done_statuses_for_same_leader" (default:
                           closed__merged-leader-master) counts as closed only for tickets
                           with the same leader; one in "dropped_statuses" (default:
                           closed__dropped) is closed, but blocks the tickets that depend on it.
                           queued: handed off, not started (see queue). ready/blocked never pick it up.
                           A custom name within 1 edit of a built-in (queud) is refused
  profile <id> <profile>   Set processing profile (standard|higher)
  set <id> <field> [value] Set assignee, leader or a field the store's ticket_config.json
                           declares ("fields"); no value removes it. Declared fields also take
                           create --<field> <value>. leader and declared fields filter
                           ls|ready|blocked|closed|next|queued with --<field>=X
  set <id> --<field> <value> [--<field> <value>...]
                           The same for several fields in one change (one commit); "" removes a field.
                           All or nothing: a refused value changes no field
  set <id> priority <0-4>  Set priority, 0=highest; raises a queued ticket
  auto-close-epics         Close every epic whose deps and descendants (by parent) are all done
  promote --from <status> --to <status> --commits-field <field> --into <ref>
                           Set --to on every --from ticket whose <field> entries
                           (<repo dir>:<sha>, dir relative to the directory holding
                           _tickets; a list or one value) are ALL ancestors of <ref> in
                           their repo. Prints <id> [<status>] <title> per promoted ticket;
                           an entry git cannot check warns and leaves the ticket as it is
  dep <id> <dep-id>        Add dependency (id depends on dep-id)
  dep tree [--full] <id>   Show dependency tree (--full disables dedup)
  dep cycle                Find dependency cycles in open tickets
  undep <id> <dep-id>      Remove dependency
  queue <id> [--behind <id> [id...]]  Set status to queued: handed off. It starts at its turn, once its
                           deps are closed; \`dep\` on a queued ticket keeps it queued.
                           --behind replaces queued_behind: <id> may start once those tickets have started
                           (or left the queue; a ticket they were behind then holds it). Not a dependency
  next [-a X] [-T X]       List queued tickets that may start now: deps closed, nothing queued ahead. By
                           priority, then longest queued. The CLI does not know how many slots are free
  queued [-a X] [-T X]     List all queued tickets in processing order, <- [what each still waits for]
  link <id> <id> [id...]   Link tickets together (symmetric)
  unlink <id> <target-id>  Remove link between tickets
  replaces <id> <old-id> [<old-id>...]
                           Record that <id> replaces each old ticket (upgrade, redo, revert): "replaces"
                           in <id>, "replaced_by" in each old one. Refuses a loop. A rerun completes a
                           missing side. Never changes a status: close an old ticket if its work is over
  unreplaces <id> <old-id> Remove that from both tickets
  ls|list [--status=X] [-a X] [-T X]   List tickets
  ready [-a X] [-T X]      List open/in-progress tickets with deps resolved (never epics)
  blocked [-a X] [-T X]    List open/in-progress tickets with unresolved deps
  stuck [--hours=N] [--leader=X] [-a X] [-T X]
                           Tickets that will not move unless someone steps in. JSON array, [] when none:
                           {"stuck": [{"type", "confidence", "why"}], "holds_up": [<ids that wait on it,
                           also through others>], "ticket": <its query object>}. Certain ones first
                             certain: dep_cycle | dropped_dep | missing_dep (no ticket has that id)
                                      | done_dep (status done does not unblock: close it)
                             likely:  punted_dep | long_in_progress (longer than N hours [default: 12]; no epics)
  board [--all] [--leader=X] [-a X] [-T X]
                           Tickets under the sections the store's ticket_config.json names ("board"),
                           each once, in the first section it fits. (3h): time since the file changed.
                           --all: no section is cut
  check [-a X] [-T X]      List field values that the store's field types refuse. Changes nothing
  closed [--limit=N] [-a X] [-T X] List recently closed tickets (default 20, by mtime)
  show <id>...             Display tickets. Only a part: [--brief] [--section NAME]... [--notes [N|all]]
                           or --fields a,b
  find <regex> [--status=X] [-a X] [-T X] [--limit=N]
                           Tickets with a line that matches (case ignored), closed ones too
  path <id>...             Path of each ticket's file
  edit <id>                Open ticket in $EDITOR
  add-note <id> [text]     Append timestamped note (or pipe via stdin).
                           ${NOTE_KEEPS_SCOPE}
  tags [N]                 The N most used tags [default: 40]: pick from these for a new ticket
  tags <topic>...          For each topic: the tags named like it (count, last used) and the most used
                           tags on tickets with it in the title
  tags --all               Every tag, most used first
  query [jq-filter]        Output tickets as JSONL (includes full_path)
  sync                     Share tickets through git now: commit changed ticket files, fetch, merge,
                           push. Leaves a broken ticket file out and names it (exit 1). With
                           "sync_ticket_changes": true in the store's config it also runs by itself
  use-repo <dir>           Use the git repo at <dir> as the ticket store of every folder without its
                           own ticket config (writes "tickets_repo" to ~/.config/ticket/ticket_config.json)
  help, --help, -h         Short help
  ${HELP_FULL_CLI_FLAG}          This reference
`;
    }

    private static storageRules(): string {
        return `Tickets live at <git-repo-root>/_tickets. To share ONE store across nested repos and
their worktrees, put {"use_this_repo_tickets_for_all_subdirectories": true} in
<dir>/.config/ticket/ticket_config.json: the topmost such <dir> at or above you wins, and its
<dir>/_tickets is used (no git repo needed).
To keep them in a separate git repo, put {"tickets_repo": "<path>"} in that file instead: absolute,
~/..., or relative to <dir>. Without any such config, "tickets_repo" in ~/.config/ticket/ticket_config.json
applies (see use-repo). A tickets repo that is missing is an error.
create records created_from_dir: where it ran, relative to the directory holding _tickets (with
"tickets_repo": to <dir>, or for the global config <repo folder name>/<path in it>).
Tickets may be organized into nested subfolders (e.g. _tickets/backend/api/foo.md)
by simply moving the files; all commands search every nesting level.
Every .md file at any depth is a ticket, except those inside a hidden
directory (.trash, .obsidian, ...) - such folders are skipped whole.
Hidden files are NOT skipped (_tickets/.draft.md is a ticket).
ls/query list in path order.
New tickets are always created at the top level of _tickets/.
`;
    }
}
