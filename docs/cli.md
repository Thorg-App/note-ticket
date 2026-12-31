# `ticket` — CLI usage

Install `ticket` on your PATH and run it inside any git repository. Tickets are stored at the
repository root under `<git-repo-root>/_tickets`, resolved via `git rev-parse --show-toplevel`.
A [shared-store config](#one-store-for-nested-repos-shared-store-config) in the directory tree
can point every directory below it at one store instead; there is no environment override.

For the library API, see [npm-library.md](npm-library.md).

## Requirements

The CLI is TypeScript running on **Node.js**; `ticket` itself is a small bash launcher for it.
You need **node**, **git** and a POSIX shell environment (`bash`, `readlink`, `find`). **jq** is
needed only for `ticket query <jq-filter>`. `ticket create` uses **curl** to get
[a short id](#how-create-makes-a-new-id); without it, the ticket gets a random id and a warning.

From a git checkout, the launcher builds its own bundle (`dist/ticket.mjs`) on the first run and
again whenever `src/` changes — so a `git pull` needs no build step. That first build needs
**npm** and network access; everything the launcher prints while building goes to stderr, so
`ticket query | jq` stays clean even then. An `npm install` needs neither: it ships a prebuilt
bundle and runs node directly, no launcher involved.

## Install

```bash
# npm — puts `ticket` on your bin path (and ships the library API)
npm install note-ticket

# or from a git checkout, which rebuilds itself on `git pull`
git clone <repo> && cd note-ticket && ln -s "$PWD/ticket" ~/.local/bin/ticket
```

npm is the only place this package is published — there is no Homebrew, AUR or other distro
package.

Copying the `ticket` file alone out of a checkout is **not** enough — it is a launcher that
needs the `src/` tree next to it. Symlink it, or copy the whole checkout.

## Commands

Two help depths, both printed on stdout with exit 0:

- `ticket help` (also `--help`, `-h`) — the short guide for agents: the core commands, `query`
  with jq filter examples, the ticket file anatomy (frontmatter fields, body, what is safe to
  hand-edit), and the ACTUAL tickets directory for the current directory, naming the
  shared-store config when one applies. It never fails: outside a git repo, or with a broken
  config, it says so in plain words instead. An unknown command prints it on stderr (exit 1).
- `ticket --help-full-cli` — the complete reference: every command and flag (`--assignee`,
  `--design`, `blocked`, `closed`, `dep tree`, `edit`, `profile`, `auto-close-epics`, ...),
  plus the same `query`, anatomy and storage sections.

The help text is the one source for command syntax; run it rather than copying it here.

## Agent setup

Add this line to the repository's `CLAUDE.md` or `AGENTS.md`:

```
This project uses a CLI ticket system for task management. Run `ticket help` when you need to use it.
```

Capable models pick it up from there; smaller ones may need more guidance.

## Where tickets live

Tickets may be organized into nested subfolders (e.g. `_tickets/backend/api/foo.md`)
by simply moving the files. Every command searches all nesting levels; identity is
the `id` in the frontmatter, not the path. New tickets are always created at the top
level of `_tickets/`.

Every `.md` file at any depth under `_tickets/` is a ticket, except those inside a
hidden directory. Hidden directories (`.trash`, `.obsidian`, ...) are skipped along
with their entire subtree, including non-hidden folders nested under them. Hidden
*files* are not skipped: `_tickets/.draft.md` is listed like any other ticket.
Symlinked ticket files and a symlinked `_tickets/` are followed, and `ls`/`query`
list tickets in path order.

## One store for nested repos (shared-store config)

A top repo with submodules — and worktrees nested inside those submodules — would otherwise get
one `_tickets` per repo and per worktree. To make every command run anywhere below a directory
use ONE store, `<dir>/_tickets`, create `<dir>/.config/ticket/ticket_config.json`:

```json
{"use_this_repo_tickets_for_all_subdirectories": true}
```

- Every command walks from the current directory up to the filesystem root. Each directory
  whose config has the flag `true` is a candidate; the **topmost** one wins.
- Directories, not git: from a submodule's worktree (`top/sub/.worktree/x/`) git cannot see the
  superproject, but the directory nesting always holds. No git repo is needed when a config applies.
- Flag `false` or absent: that file is ignored. No config applies: `<git-repo-root>/_tickets`, as before.
- A config that is not valid JSON, is not a JSON object, holds a non-boolean flag, or cannot be
  read fails every command with `Error: ticket config <path> …` naming the file. It is never
  skipped, because skipping it would silently scatter tickets back into each repo.
- `create` is still the only command that creates `<dir>/_tickets`.

Many worktrees may write to the shared store at once. Each write is atomic per file, but there
is no locking across processes, exactly as within one repo: of two commands that change the same ticket
at the same moment, the last write wins and the other change is lost. A store with
`sync_ticket_changes` refuses the second write instead, see [Sync](#sync).

## One tickets repo for many folders (`tickets_repo`)

Tickets can live in a git repo of their own, which a team clones and shares.

```bash
git clone <url of the tickets repo> ~/tickets
ticket use-repo ~/tickets      # once per machine; now `ticket` works from any folder
```

`use-repo <dir>` writes `"tickets_repo": "<absolute path>"` to your global config,
`~/.config/ticket/ticket_config.json`, and keeps its other keys. `<dir>` MUST be the root of a git
repo; else it fails (exit 1) and writes nothing.

The same key in a folder's `<dir>/.config/ticket/ticket_config.json` sends `<dir>` and everything
below it to that repo. The value is absolute, `~/...`, or relative to `<dir>`:

```json
{"tickets_repo": "../tickets"}
```

Which store a command uses, first match wins:

1. The topmost folder config, from the current directory up, with `tickets_repo` or the shared-store
   flag. With both in one file, `tickets_repo` wins.
2. `tickets_repo` in the global config. It never beats a folder config, although your folders are
   under `$HOME`. A global file WITHOUT `tickets_repo` is an ordinary folder config of `$HOME`.
3. `<git-repo-root>/_tickets`.

- A `tickets_repo` that is missing or is not the root of a git repo fails every command and names the
  fix. It never falls back to another store.
- Store rules (next section) come from the tickets repo's own config, not from the one that points to it.
- `ticket help` names the store in use and the config that chose it.

## Sync

```bash
ticket sync
```

Shares the store through the git repo that holds it: commits the changed ticket files (new, edited by
hand, `add-note`, moved, deleted), fetches, merges, pushes. Needs git 2.38 or newer, a branch, and a
remote that has that branch.

In a repo that `tickets_repo` names, it also works before the first ticket: it makes the missing `_tickets`.

With `"sync_ticket_changes": true` in the store rules it also starts by itself, as a background
process that ends when it is done: after a command that changed a ticket, and on any command when the
last sync is older than 2 minutes. A burst of changes becomes one push. The command never waits for it.

- Meant for a repo that holds tickets only. It never publishes anything else: with an unpushed commit that
  changes another file (except the ticket config), even if a later commit undoes it, it pushes nothing
  and names the file.
- It merges, never rebases or stashes, and builds the merge outside the checkout. Files you are
  editing are safe, and no half-done merge is left.
- With `sync_ticket_changes`, a command never saves over an edit that arrived after it read the ticket, from
  a sync or another command: `Error: ticket <id> was changed, moved or deleted after it was read ...`, exit 1, and
  that ticket is not saved. Run the command again. A command that changes several tickets (`link`, `unlink`,
  `replaces`, `unreplaces`,
  `promote`, `auto-close-epics`) keeps those it had already saved; running it again does the rest. Known
  gap: an edit that arrives in the microseconds between the check and the write is still lost. `ticket edit`
  has no such check: your editor writes the file itself.
- Conflict (you and someone else changed the same lines): your version stays, committed, nothing is
  pushed, and the message gives the `git pull` to merge by hand. The same when git would write an edit of a
  deleted ticket into a new one that looks like it. When you both created a ticket with the same file name,
  the message says to rename yours.
- A ticket file with git conflict markers, or without a readable frontmatter block or `id`, is left out and
  named; the other tickets sync, and `ticket sync` exits 1.
- `ticket sync` fails with the reason and the fix (exit 1). A failed background sync changes nothing
  about the command that started it; the next command prints `Warning: ticket sync: <reason>. <fix>`
  on stderr until a sync succeeds.
- In the background git cannot ask for a password or passphrase, so it fails instead. Use an ssh agent
  or a git credential helper.
- Two commands at once never leave a stale git index entry: each write of the index takes
  `<git dir>/ticket-index-write`. A sync sets such an entry back to HEAD (only for a ticket file that equals HEAD on
  disk, so no change is lost).
- One sync at a time per checkout. Its lock and state are in `<git dir>/ticket-sync/`; a lock whose
  process is dead is taken over.

## Store rules: declared fields, required tags, ticket commits

The config of the directory that holds `_tickets` — the tickets repo's, the shared-store config that won, else
`<git-repo-root>/.config/ticket/ticket_config.json` — may also set these keys (all optional).
Without them every command behaves as described elsewhere on this page.

```json
{
  "use_this_repo_tickets_for_all_subdirectories": true,
  "fields": [{"name": "walk"}, {"name": "mechanic", "required": true}],
  "default_assignee_from_git": false,
  "tags_required": true,
  "commit_ticket_changes": true,
  "sync_ticket_changes": true,
  "done_statuses": ["closed__merged-master"],
  "plain_close_refused_for_tags": ["agent-task"]
}
```

- `fields`: extra frontmatter keys. `name` MUST match `[a-z][a-z0-9_]*` and MUST NOT be a
  built-in key or flag word (`id`, `title`, `status`, `deps`, `queued_behind`, `links`, `replaces`, `replaced_by`, `created_iso`,
  `status_updated_iso`, `closed_iso`, `type`, `priority`, `assignee`, `external-ref`, `parent`,
  `created_from_dir`, `tags`, `profile`, `full_path`, `description`, `design`, `acceptance`,
  `tag`, `limit`). `leader` is built in too, but MAY be declared, e.g. to make it `required`.
  `required` defaults to `false`. Values are free one-line strings, unless the entry has a type (next section).
  - `create --<name> <value>` writes the line, in config order right before `tags`. An empty value writes no line.
    Without a declaration `--<name>` stays `Unknown option: --<name>`.
  - `set <id> <name> [<value>]` sets the field; no value (or `""`) removes the line. `set` also
    accepts `assignee`, `leader` and `priority` (`0`-`4` only, never removed). Any other field fails and lists the settable ones.
  - `set <id> --<name> <value> [--<name> <value> ...]` (or `--<name>=<value>`) sets several in one write and one
    commit; `""` removes a field. All or nothing: one refused value changes no field. A value that looks
    like a flag (`--<word>`, `--<word>=...`) is refused as a forgotten value, unless written `--<name>=<value>`.
  - `ls`, `ready`, `blocked`, `closed`, `next`, `queued` take `--<name>=X` or `--<name> X`: exact match (a list `[a, b]`
    by its items, whatever its spaces and quotes), ANDed with `-a`/`-T`, like those flags.
  - A required field missing on `create` fails (exit 1, nothing written, no id claimed):
    `Error: this ticket store requires mechanic: pass --mechanic <value> (set in <config>)`.
- `tags_required` (default `false`): `create` without non-empty `--tags` fails the same way:
  `Error: this ticket store requires tags: pass --tags a,b (set in <config>). Tags in use: ticket tags [topic...]`.
- `default_assignee_from_git` (default `true`): `false` makes `create` without `-a` write no `assignee` line.
- `commit_ticket_changes` (default `false`): after `create`, `set`, `queue`, `start`, `close`, `reopen`
  and `status` succeed, the ONE ticket file is committed in the git repo that holds it. Your
  index is left alone: other staged files stay staged and uncommitted, unstaged changes stay
  unstaged. Hooks run. The message is `$TICKET_COMMIT_PREFIX` (optional env var, e.g.
  `[mechanic-7] `) followed by `ticket: <action> <id> "<title>"`, where `<action>` is `create`,
  `set <field>=<value>`, `queue`, `start`, `close`, `reopen` or `status <status>`. No change, no commit. While another git process holds the index or HEAD lock (parallel
  writers), the commit retries for up to 60 s.
  - The commit fails (a hook refuses, the file is git-ignored, ...): the ticket change stays
    written, a `Warning: ...` with git's output goes to stderr, and the exit code is **3**.
  - The ticket is not in a git repo: a warning, no commit, exit 0.
  - `replaces`, `unreplaces` and `create --replaces` change several files: each is saved, then committed, before
    the next (`<action>` is `set replaces=<ids>` or `set replaced_by=<ids>`).
  - `add-note`, `edit`, `dep`, `undep`, `link` and `unlink` do not commit.
- `sync_ticket_changes` (default `false`): share ticket changes in the background, see [Sync](#sync). Works
  with or without `commit_ticket_changes`, which adds one commit per change with its own message.
- `done_statuses` (default none): custom statuses that count as closed. Each entry MUST follow
  the custom-status rule (see "Custom statuses") and MUST NOT be a built-in status. A ticket in
  one of them no longer blocks its dependents (`ready`, `blocked`, `dep cycle`, `show`), counts
  for `auto-close-epics`, is listed by `closed`, and gets `closed_iso` when set. Any other
  custom status still blocks.
- `done_statuses_for_same_leader` (default `["closed__merged-leader-master"]`, also without a config): custom statuses that count as closed ONLY for a
  ticket with the same `leader` as the dependency, e.g. work merged to one leader's branch is done
  for that leader's tickets, not yet for the others. Spaces around the name are ignored; an empty
  leader never matches. It applies to `ready`, `blocked`, `show`, `queue`, `queued` and `next`, not
  to `auto-close-epics`, `closed` or `closed_iso`. The statuses follow the `done_statuses` rules and
  MUST NOT be listed there too. A list replaces the default; `[]` turns it off. The default status
  listed in `done_statuses` counts as closed for every ticket.
- `dropped_statuses` (default `["closed__dropped"]`, also without a config): custom statuses for a ticket that ended
  WITHOUT its work being done. The ticket is closed (listed by `closed`, gets `closed_iso`, left out of `dep cycle`), but
  every ticket that depends on it is blocked (`ready`, `blocked`, `show`, `queue`, `queued`, `next`), and an
  epic that depends on it is not auto-closed. `status <id> <dropped status>` names the tickets it leaves blocked. To
  unlock one: `ticket undep <id> <dropped-id>`. The statuses follow the `done_statuses` rules and MUST NOT be in
  another list too. A list replaces the default; `[]` turns it off. The default status listed in
  `done_statuses` (or `done_statuses_for_same_leader`) has the meaning of that list.
- `plain_close_refused_for_tags` (default none): `close <id>` and `status <id> closed` fail
  (exit 1, file unchanged) on a ticket carrying any listed tag, and `promote --to closed` skips
  it with a warning. The error names the way out:
  `Error: ticket tid_1_e is tagged 'agent-task'; plain 'closed' is refused for it. Close it with one of: closed__merged-master, closed__dropped (ticket status tid_1_e <status>)`.
  `plain_close_hint` (default none): text appended on a new line to that error.
  With no `done_statuses` it says so instead. Tickets that are already closed are left as they are.
- `known_statuses_only_for_tags` (default none): a ticket carrying any listed tag takes only the built-in
  statuses and those in `done_statuses`, `done_statuses_for_same_leader` and `dropped_statuses`; other tickets
  keep custom statuses. `status <id> <other>` fails (exit 1, file unchanged), `promote` skips the ticket with
  a warning, and `ticket sync` warns (exit 0) about a ticket that already has another status, e.g. by hand edit.
- A bad rule (wrong type, bad or reserved field name, a field declared twice, a bad done status
  or tag) fails every
  command with `Error: ticket config <path> …`, like a broken shared-store flag. Help still prints.

`ticket help` and `ticket --help-full-cli` list the store's rules under the tickets directory.

## Field types

A `fields` entry MAY say what values it takes. Without `type` a value is a free one-line string.

```json
"fields": [
  {"name": "walk", "type": "enum", "values": ["none", "short", "heavy"], "help": "Heaviest run it needs."},
  {"name": "next_step", "type": "text", "max_length": 250},
  {"name": "check_after", "type": "date"},
  {"name": "tried", "type": "list"}
]
```

- `type`: `enum` (needs `values`, single words), `date` (`YYYY-MM-DD`, a real day), `list` (`[a, b]`) or `text`
  (MAY have `max_length`, in characters). A value that YAML would misread is stored in quotes.
- `help`: one line, printed by `ticket help` with the rule.
- `create` and `set` refuse any other value (exit 1, nothing written):
  `Error: walk must be one of: none, short, heavy. Got 'light'. Nothing was changed.`
- Values already in the files are never refused on reading or rewritten. `ticket check` lists them, one
  `<id> [<status>] <field> '<value>' must be ...` per line, and exits 0. It takes the filters of `ls`.

## Board

`ticket board [--all] [--leader=X] [--<field>=X] [-a X] [-T tag]` prints the tickets under the sections the
store's config names. Without a `board` key it fails and says so. An unknown argument is refused.

```json
"board": {"sections": [
  {"title": "Checks due", "where": {"check_after": "due"}, "show": ["check_after", "next_step"]},
  {"title": "Running", "where": {"status": ["in_progress"]}, "show": ["mechanic", "next_step"], "expect": ["next_step"]},
  {"title": "Open", "where": {"status": ["open"]}, "limit": 10}
]}
```

- A ticket shows once, in the FIRST section whose `where` entries ALL hold. An entry is a list of values, or for a
  field of type `date` `"due"` (today or before, UTC) or `"later"`. A value an `enum` field never holds is refused.
  For a `list` field one matching item is enough. A date that is not a real `YYYY-MM-DD` day counts as due. A section that does not name `status` also takes done
  tickets, e.g. one merged but still to be checked.
- `"status": ["queued:blocked"]` takes the queued tickets that wait on a dependency that is not closed. Put it above a
  section with `"status": ["queued"]`, which takes every queued ticket. A CLI without this value finds no match.
- `show`: fields to print; a `text` field gets its own line. `expect`: fields to report as `NOT SET` when missing.
  `limit`: most tickets to print; `--all` ignores it.
- Order: the section's date, then the queue's order for queued tickets, then priority and id.
- A row is `<id> P<priority> [<status>] <short fields> <title> <- [<open deps>] (<age>)`. The age is the time since the
  file last changed, so a fresh clone shows `0h` everywhere.
- Tickets that fit no section and are not done are counted by status below the sections.
- With `--leader=X`, the last line counts the not-done tickets of the whole store that have no leader, if any.
- `where`, `show` and `expect` MAY name declared fields, `status`, `priority`, `type`, `assignee` and `leader`.

## Leader

`leader` is an optional field that names who leads the ticket. There is no default, and a ticket
without one has no `leader` line.

- `create --leader <name>` writes it, before the declared fields. An empty name writes no line.
- `set <id> leader [<name>]` changes it; no name removes the line.
- `ls`, `ready`, `blocked`, `closed`, `next`, `queued` take `--leader=X` or `--leader X` (exact match).
- See `done_statuses_for_same_leader` above for what it changes about dependencies.

## Where a ticket was created

`create` records `created_from_dir`: the directory it ran from, relative to the directory that
holds `_tickets` (the top repo with a shared-store config, else the git root), with `/`
separators. It is `.` at that directory itself, and the absolute path if `create` ran outside it.

With `tickets_repo` in a folder's config it is relative to that folder. With `tickets_repo` in the
global config it is `<git repo folder name>/<path in the repo>` (in a linked worktree, the main
checkout's name), and is left out outside a git repo.

## File requirements and errors

Every ticket MUST carry an `id` frontmatter field. A `.md` file under `_tickets/`
without one is a corrupt repo: commands fail with
`Error: <path> has no 'id' frontmatter field` instead of silently omitting that
ticket from every listing. Restore the `id`, or move the file out of `_tickets/`.
A file whose frontmatter block cannot be read at all is reported separately, as
`Error: <path> has no YAML frontmatter block` — the `id` field is never blamed for
a file that has no block to hold it.

A ticket file the operating system refuses to touch is reported the same way: a write into a
read-only checkout, or onto a `chmod 444` ticket, fails with
`Error: cannot write <path>: permission denied (EACCES)` and exit 1, naming the file to fix.

Ticket files must use **LF** line endings. CRLF is not supported: `---\r` is not the
frontmatter fence, so such a file fails with
`Error: <path> frontmatter block is not parseable (CRLF line endings are not supported)`
however complete its frontmatter looks. Convert the file (`dos2unix`), and keep
`git config core.autocrlf` from rewriting `_tickets/` on checkout.

## Ids

Every command that takes an `<id>` accepts:

- **Digits alone** (`ticket show 7`): the counter id `tid_<digits>_e`, EXACTLY (unless a
  ticket's id is literally those digits). Leading zeros
  are dropped (`007` is `tid_7_e`). Digits never match a substring: `ticket close 12` fails
  with `ticket 'tid_12_e' not found` even when `tid_123_e` exists.
- **Anything else**: a full or partial id. An exact match wins, otherwise the id must contain
  the text you typed as a substring, and more than one match at the winning tier is an error.

Surrounding whitespace is trimmed. An **empty** id matches nothing, so
`ticket show "$UNSET_VAR"` fails instead of picking an arbitrary ticket.

### How `create` makes a new id

- **`tid_<N>_e`** (default): `create` claims the next number `N` from a shared counter
  service, so ids are short and unique across every repo that uses it.
- **`tid_<14 random [a-z0-9]>_e`** when the counter is off or fails (`curl` not installed, network error,
  an 8-second timeout, a non-200 answer, a malformed answer). The random part always holds at least one
  letter, so it never equals a counter id. On failure `create` prints one `Warning: ticket id
  counter unavailable [...]` line on stderr; stdout is the usual JSON line, and the ticket is
  created either way.
- `TICKET_ID_COUNTER_URL` overrides the counter URL. Set it to the empty string
  (`export TICKET_ID_COUNTER_URL=`) to turn the counter off: random ids, no warning.
- Older tickets keep their `nid_<25 chars>_e` ids; every command still finds them.

## Status timestamps

Every command that writes a status — `status`, `start`, `close`, `reopen` and
`auto-close-epics` — sets `status_updated_iso` to the current UTC time, even when the ticket
already had that status. The one exception: queueing a ticket that is already queued writes
nothing, because the stamp is its place in the queue. `closed_iso` exists exactly while a ticket is closed: closing sets
it, and any other status removes it.

## Queue

`queued` means handed off: the ticket starts at its turn, once its dependencies are closed. No one
works on it yet (`in_progress` means someone does). Waiting for another ticket's work is `dep`; a
ticket can be queued before that work is done.
Like `punted`, `ready` and `blocked` never list a queued ticket, and it keeps blocking the tickets
that depend on it.

```bash
ticket queue 7                 # join the line
ticket queue 7 --behind 5 6    # its turn comes once 5 and 6 have started
ticket next                    # what may start now, best first: take one per free slot
ticket queued                  # the whole line, with what each ticket still waits for
```

**Order.** By priority, then longest queued (`status_updated_iso`), then id. `--behind` adds a hard
order inside that. `set <id> priority <0-4>` raises or lowers a queued ticket.

**`queue <id> [--behind <id> [<id>...]]`** (`status <id> queued` is the same without `--behind`):

- `--behind` REPLACES the optional frontmatter field `queued_behind: [ids]`. On a ticket that is
  already queued it only moves the ticket; its waiting time stays.
- Without `--behind`: a ticket that is not queued joins by priority and time, and an old
  `queued_behind` is removed. A ticket that is already queued is left as it is (exit 0, no write).
- With a dependency that is not closed the ticket is queued too, and a second line names each one:
  `Waits on: tid_4_e [open], tid_9_e [not found]`.
- Refused (exit 1, nothing written) behind itself, or behind a ticket that is already behind it:

```
Error: cannot queue tid_2_e behind itself
Error: cannot queue tid_2_e behind tid_6_e: tid_6_e is already behind it (tid_6_e -> tid_4_e -> tid_2_e). Move tid_4_e first: ticket queue tid_4_e --behind <other id>, or ticket reopen tid_4_e, then ticket queue tid_4_e
```

**What holds a ticket back.** A ticket ahead holds it only while that one is itself queued and may
start. Once it has started, the next one's turn comes, even while it still runs ("after it is
FINISHED" is `dep`). A ticket that left the queue holds nothing, but what IT was behind still
counts, so putting a ticket back to `open` does not release the ones behind it early. Starting or
finishing a ticket removes its own `queued_behind`. An unknown id holds nothing. A cycle, possible
only through hand edits or two writers at once, is broken at its best ticket: nothing hangs.

**A queued ticket with a dependency that is not closed** stays queued, also after `dep` or when a
dependency is REOPENED. `next` skips it, and it holds no one back. When the last dependency closes,
`next` offers it at its turn: no command and no write to its file. Its waiting time counts from when
it was queued. To set the dependencies of a new ticket before it can start, run `dep` before `queue`.

**`next`** prints the `ready` row, **`queued`** the `blocked` row: after `<-`, the unclosed
dependencies, then the queued tickets ahead; no `<-` means it may start now. Both print nothing and
exit 0 when empty, and take `-a`, `-T` and `--<field>` (applied to the result: a hidden ticket still
holds its place). The CLI does not know how many slots are free.

## Custom statuses

Besides `open`, `in_progress`, `closed`, `punted` and `queued`, `status <id> <status>` accepts a custom
name such as `p2` or `backlog` — letters, digits, `_` and `-`, starting with a letter or digit.
A ticket in a custom status is **not open**: `ready` and `blocked` never list it, and (like
`punted`) it keeps blocking the tickets that depend on it. `ls --status=p2` and `query` find it.
A name within 1 edit of a built-in status, ignoring case (`queud`, `Queued`, `inprogress`),
is refused as a typo: the error names the built-in status it looks like.
A custom status the store config lists in `done_statuses` is the exception: it counts as closed.
A dropped status (`closed__dropped` by default) is closed too, but blocks its dependents
(see "Store rules").

## Promote tickets whose commits are merged

```bash
ticket promote --from closed__merged-leader --to closed__merged-master \
  --commits-field merged_commits --into origin/master
```

All four flags are required (`--flag value` or `--flag=value`); a missing one is a usage error.
`--from` and `--to` follow the `status` rules and MUST differ. The command looks at every ticket whose status is
`--from` and reads its `--commits-field` frontmatter key (any key, declared in `fields` or not):

- Entries are `<repo dir>:<sha>`, the dir relative to the directory holding `_tickets` (`.` for
  that directory's own repo; with `tickets_repo` in a folder's config, relative to that folder), e.g. `merged_commits: [app:1a2b3c4, docs:5d6e7f8]` or one scalar
  `merged_commits: app:1a2b3c4`. The sha is hex, abbreviated or full.
- The ticket moves to `--to` (never `queued`: this moves finished work) when EVERY entry is an ancestor of `--into` in its repo
  (`git -C <dir> merge-base --is-ancestor <sha> <ref>`), stamped like `status` does
  (`status_updated_iso`, `closed_iso` for a closed or done status) and committed when
  `commit_ticket_changes` is on (message `ticket: promote <to> <id> "<title>"`).
- stdout gets one `<id> [<status>] <title>` line per promoted ticket, nothing else. A second
  run promotes nothing.
- A ticket with no entries, or with an entry not yet in the ref, stays as it is, silently.
- A missing repo dir, a dir outside any git repo, an unknown sha, an unknown ref, or a
  malformed entry (no `:`, or not a hex sha) prints
  `Warning: ticket <id> <field> entry '<entry>': <what is wrong>. It stays <from>.` on stderr;
  the ticket stays as it is and the other tickets are still processed. Exit 0.
- `--to closed` on a ticket with a tag in `plain_close_refused_for_tags`: a warning, the ticket
  stays.
- Exit 3 when `commit_ticket_changes` could not commit a promoted ticket (as for `status`).

## Profile

`profile <id> <profile>` sets the optional `profile` field to `standard` or `higher`. The
field is absent until you set it — it is never given a default — and any other value is
rejected (`Error: invalid profile '<x>'`) with the ticket left untouched, exactly as an
invalid `status` is.

## Epics

A ticket created with `-t epic` TRACKS other tickets instead of being work itself, and the
tool treats it differently in two places:

- **`ready` never lists an epic.** It lists work you can pick up, and an epic is not that.
  `blocked` still lists one whose dependencies are not all closed, so an epic in flight
  stays visible with the ids that are still holding it up.
- **`auto-close-epics` closes every epic whose tracked work is done**: all its dependencies
  and all its descendants (tickets with it as `parent`, their children, and so on). It prints one
  `Updated <id> -> closed` line per epic (or `No epics to auto-close`). Nothing closes an
  epic implicitly — `close <id>` on the last dependency or child does NOT cascade — so the
  statement "this body of work is finished" is only ever made when you ask for it.

"Done" is `closed` or one of `done_statuses`: a `punted` or dropped dependency or descendant keeps
the epic open. An epic with **no** dependencies and **no** children is never auto-closed: it tracks
nothing. One run settles nested epics too — an epic that waits only on other epics the same run
closes is closed by that run — so running the command twice in a row closes nothing the second
time. Undo one with `reopen <id>`.

`type` is otherwise free text (`bug`/`feature`/`task`/`epic`/`chore` by convention) and is
not validated; `epic` is the only value that changes behavior.

## Dependencies and links

`dep tree [--full] <id>` draws the dependency graph below one ticket. By default every
ticket appears once, at its DEEPEST position in the tree, and siblings are ordered by
subtree depth then id, so the longest chain reads down the left; `--full` draws every path
to every ticket instead. Cycles are cut, not followed.

`dep cycle` lists every dependency cycle among tickets that are not closed, each reported
once (`Cycle 1: a -> b -> a` plus one row per member), and prints
`No dependency cycles found` when there is none. A ticket that merely points INTO a cycle
is not part of one and is not listed.

`dep <id> <dependency-id>`, `undep`, `link <id> <id> [id...]` and `unlink` treat `deps` and
`links` as arrays of whole ids: `undep`/`unlink` remove exactly the id you name and never a
similar-looking neighbour, and a ticket that has no `deps:`/`links:` field yet gains one.
Every command reads a list field in both YAML forms: inline `[a, b]`, and one `- a` line per item,
which Obsidian's Properties editor writes. A command that changes the list writes it inline.
`link` is symmetric — every named ticket gains every other one — so it counts one link per
side (2 tickets = 2 links, 3 tickets = 6), appends new ids in the order you named them, and
counts a repeated id once, and refuses an argument list in which every id turns out to be the
same ticket, because a link to itself is data nothing can act on. A self-*dependency* is
recorded, by contrast: `ticket dep a a` is a graph error `dep cycle` reports. `undep` prints
`Dependency not found` and `unlink` prints `Link not found` on stdout, with exit 1, when there
was nothing to remove; `unlink` decides that from the FIRST ticket's links and then clears both
sides.

## Stuck tickets

`stuck` prints the tickets that will not move unless someone steps in, as one JSON array (`[]` when there are none),
certain ones first. It changes nothing.

```json
[{
  "stuck": [{"type": "dropped_dep", "confidence": "certain", "why": "Depends on tid_5_e [closed__dropped]: its work was dropped"}],
  "holds_up": ["tid_9_e"],
  "ticket": {"id": "tid_7_e", "title": "...", "status": "queued", "full_path": "..."}
}]
```

| type | confidence | the ticket | way out |
|---|---|---|---|
| `dep_cycle` | certain | waits on itself through its dependencies | `undep` one step of the cycle |
| `dropped_dep` | certain | depends on a ticket in one of the store's `dropped_statuses` | `undep`, or drop it too |
| `missing_dep` | certain | depends on an id that no ticket has | `undep` |
| `done_dep` | certain | depends on a ticket with the legacy status `done`, which does not unblock | `close` that ticket |
| `punted_dep` | likely | depends on a `punted` ticket | reopen that ticket, or `undep` |
| `long_in_progress` | likely | is `in_progress` for longer than `--hours=N` (default 12), by `status_updated_iso`; never an epic | look whether someone still works on it |

- `ticket` is the object `query` prints. `holds_up`: the unfinished tickets that wait on it, also through others. They
  are not listed as stuck themselves: they move again once this one does.
- A ticket that waits for a person is not `in_progress`: set it to `open` or to a custom status such as `waiting`.
- A store that lists a dropped status in `done_statuses` says it unblocks, so `stuck` does not report it.
- It takes the filters of `ls` (`--leader=X`, `-T tag`, ...) and refuses any other argument.

```bash
ticket stuck | jq '.[] | select(any(.stuck[]; .confidence == "certain")) | .ticket.id'
```

## Replacing a ticket

A new ticket can replace old ones: an upgrade, a redo, a revert. Both files say so, `replaces: [<old ids>]` in
the new ticket and `replaced_by: [<new ids>]` in each old one. A ticket without such a relation has neither key.

```bash
ticket create "Rework the importer" --replaces tid_12_e,tid_15_e   # the usual way
ticket replaces tid_20_e tid_12_e tid_15_e                         # tid_20_e replaces the other two
ticket unreplaces tid_20_e tid_12_e                                # remove it from both files
```

`replaces <id> <old-id> [<old-id>...]`:

- All ids are resolved before the first write. An old id given twice counts once.
- Prints `<id> replaces <old-id>` per pair, or `<id> already replaces <old-id>` when both files said so. A
  second run changes nothing. When only one file has the relation, it writes the other one.
- The status of an old ticket NEVER changes. For one whose work is not over it prints
  `<old-id> stays [<status>]. Close it if its work is over.` A `queued` one is still started at its turn.
- Refused (exit 1, nothing written): a ticket that replaces itself, and a loop, also through other tickets.

`unreplaces <id> <old-id>` also works when only one file has the relation. When neither has it, it prints
`Replacement not found` on stdout, exit 1.

`create --replaces <old-id>[,<old-id>...]` (the flag may repeat) resolves the old ids before it claims an id.
It saves, prints and commits the new ticket first; stdout is only its JSON, all else goes to stderr. When an old
ticket cannot be updated, it warns `<new-id> is created; run: ticket replaces <new-id> <old-id>`, still does the
others, and exits **4**. MUST NOT run `create` again then: that makes a second ticket.

## Reading and editing

`show <id>` prints the ticket file as it is on disk — with the parent's title appended to
the `parent:` line — followed by the sections `## Replaced by`, `## Blockers` (dependencies that are not
closed), `## Blocking` (non-closed tickets that depend on this one), `## Children`
(tickets whose `parent` is this one), `## Linked` and `## Replaces`, each omitted when empty. The two
replacement sections also list a relation that only the other file has. Output goes
through `$TICKET_PAGER` (else `$PAGER`) only when stdout is a terminal. Several ids print one after the other.
From 8,000 characters on, one line on stderr names the options below.

To print only a part of each ticket:

| Option | Prints |
|---|---|
| `--brief` | The frontmatter fields that are set, `Replaced by`, `Blockers`, the last note |
| `--section NAME` | The section(s) `## NAME`; case is ignored, the start of the heading is enough. Repeatable. `(top)`: the text above the first heading |
| `--notes [N\|all]` | The last N notes, default 3 |
| `--fields a,b` | One line: `<id> a=[<value>] b=[]`. Not together with the others |

The first three combine. A last line, `Not shown`, names each section left out with its size in characters, and counts
the notes (and, with `--brief`, the relations) left out. A section the ticket does not have, or a field no ticket has,
is an error that lists those there are; nothing is printed then. A `## ` heading below `## Notes` is a section, not
part of a note.

`find <regex>` prints one row per ticket, closed ones too, with a line (frontmatter included) that matches the
JavaScript regex, case ignored: `<id> [<status>] - <title>  | <matching lines>x: <first of them, shortened>`. Tickets
with a match in the title come first, then those with the most matching lines. It takes the filters of `ls` and
`--limit=N` (default 20); a last line says how many more there are. No match: a line that says so, exit 0.

`path <id>...` prints the absolute path of each ticket's file, one per line.

`add-note <id> [note text]` appends a timestamped note to the end of the ticket file, under a
`## Notes` heading it adds only if the file has none. With no note text it reads the note from
stdin (so `... | ticket add-note <id>` works); it asks for one only when stdin is a terminal, and
piping in nothing records an empty note. Nothing but the appended lines changes — the
frontmatter is untouched, and a symlinked ticket file stays a symlink.

`edit <id>` opens the ticket in `$EDITOR` (default `vi`) when stdin AND stdout are terminals,
and otherwise just prints `Edit ticket file: <path>`, so it is safe in a script. The editor's
exit code becomes the command's. `$EDITOR` is used as a single command name, not split into
words: `EDITOR="code -w"` is looked up verbatim and reported as not found (exit 127).

`closed` lists tickets whose status is `closed` (or the legacy `done`), most recently
modified first. It looks only at the 100 most recently modified ticket files, so a
ticket closed long ago is not listed however large `--limit` is. `--limit=N` takes a
plain count of rows and defaults to 20; anything else is rejected. A symlinked ticket
file is ordered by the link's own modification time, as `ls -t` orders it.

## Tags in use

Pick the tags of a new ticket from the ones the store uses:

```bash
ticket tags              # the 40 most used tags
ticket tags 10           # the 10 most used tags
ticket tags ramp "trust gate"   # per topic: the tags that match it
ticket tags --all        # every tag, most used first
```

Counts cover all tickets, closed ones too. For each topic there are two lines: the tags named like it,
with ticket count and the date (`created_iso`) of the newest ticket that carries it, and the 15 most used tags on
tickets with the topic in the title. A topic matches in any case from the start of a word (`ui` is not in `build`);
space, `-` and `_` are the same. A lone number is a count, not a topic. Another flag, a count of 0,
or `--all` with another argument is an error.

## Scripting

`query` prints one JSON object per line — the frontmatter fields in file order, lists as arrays, with
`full_path` appended last — and the output is always valid JSON, control characters
included. `query <jq-filter>` pipes that JSONL through `jq -c "select(<filter>)"`, so
`jq` must be installed for filtering (only then) and its exit code is passed through;
without `jq` on PATH, filtering exits 127 with `Error: jq: command not found`.

Piping a listing into a short reader (`ticket ls | head -1`, `ticket query ... | head -1`) exits
141, the usual code for SIGPIPE, only once the output is large enough that the write
actually fails. A listing that fits in the pipe buffer is written before the reader goes
away and exits 0, so the exit code depends on how many tickets were listed.

To manage tickets from Node/TypeScript instead of shelling out to this CLI, use the library
API — [npm-library.md](npm-library.md).
