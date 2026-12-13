# `ticket` — CLI usage

Install `ticket` on your PATH and run it inside any git repository. Tickets are stored at the
repository root under `<git-repo-root>/_tickets`, resolved via `git rev-parse --show-toplevel`.
A [shared-store config](#one-store-for-nested-repos-shared-store-config) in the directory tree
can point every directory below it at one store instead; there is no environment override.

For the library API, see [npm-library.md](npm-library.md).

## Requirements

The CLI is TypeScript running on **Node.js**; `ticket` itself is a small bash launcher for it.
You need **node**, **git** and a POSIX shell environment (`bash`, `readlink`, `find`). **jq** is
needed only for `ticket query <jq-filter>`.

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

```
ticket - minimal ticket system with dependency tracking

Usage: ticket <command> [args]

Commands:
  create [title] [options] Create ticket, prints JSON with id and full_path.
                           When creating tickets SPLIT them up so that processing each ticket
                           will fit into 200K context window. IF common planning is required for tickets
                           create a ticket for plan creation and make it a dependency of implementation tickets.
    -d, --description      Description text. Goes into markdown body of the ticket.
                           MUST be self contained, if referencing files make sure they are referenced
                           with full relative path from git repo. And NOT just the file names.
                           This should give GOOD context for new agent picking this up.
                           For newlines use bash $'...\n...' quoting, e.g.:
                             -d $'First line.\n\nSecond paragraph.\n- bullet'
    --design               Design notes
    --acceptance           Acceptance criteria
    -t, --type             Type (bug|feature|task|epic|chore) [default: task]
    -p, --priority         Priority 0-4, 0=highest [default: 2]
    -a, --assignee         Assignee
    --external-ref         External reference (e.g., gh-123, JIRA-456)
    --parent               Parent ticket ID
    --tags                 Comma-separated tags (e.g., --tags ui,backend,urgent)
  start <id>               Set status to in_progress
  close <id>               Set status to closed
  reopen <id>              Set status to open
  status <id> <status>     Update status (open|in_progress|closed|punted), or a custom
                           name like p2 that ready/blocked never pick up
  profile <id> <profile>   Set processing profile (standard|higher)
  auto-close-epics         Close every epic whose dependencies are all closed
  dep <id> <dep-id>        Add dependency (id depends on dep-id)
  dep tree [--full] <id>   Show dependency tree (--full disables dedup)
  dep cycle                Find dependency cycles in open tickets
  undep <id> <dep-id>      Remove dependency
  link <id> <id> [id...]   Link tickets together (symmetric)
  unlink <id> <target-id>  Remove link between tickets
  ls|list [--status=X] [-a X] [-T X]   List tickets
  ready [-a X] [-T X]      List open/in-progress tickets with deps resolved (never epics)
  blocked [-a X] [-T X]    List open/in-progress tickets with unresolved deps
  closed [--limit=N] [-a X] [-T X] List recently closed tickets (default 20, by mtime)
  show <id>                Display ticket
  edit <id>                Open ticket in $EDITOR
  add-note <id> [text]     Append timestamped note (or pipe via stdin)
  query [jq-filter]        Output tickets as JSONL (includes full_path)
```

`ticket help` prints the same text.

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
is no locking across processes, exactly as within one repo: two edits of the same ticket at the
same moment keep the last one.

## Where a ticket was created

`create` records `created_from_dir`: the directory it ran from, relative to the directory that
holds `_tickets` (the top repo with a shared-store config, else the git root), with `/`
separators. It is `.` at that directory itself, and the absolute path if `create` ran outside it.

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

Every command that takes an `<id>` accepts a partial one: an exact match wins, otherwise
the id must contain the text you typed as a substring, and more than one match at the
winning tier is an error. Surrounding whitespace is trimmed. An **empty** id matches
nothing, so `ticket show "$UNSET_VAR"` fails instead of picking an arbitrary ticket.

Partial matching on short counter ids can be ambiguous: `12` matches both `tid_12_e` and
`tid_123_e`. Type the full id (`tid_12_e`) — an exact match always wins.

### How `create` makes a new id

- **`tid_<N>_e`** (default): `create` claims the next number `N` from a shared counter
  service, so ids are short and unique across every repo that uses it.
- **`tid_<14 random [a-z0-9]>_e`** when the counter is off or fails (network error, a 2-second
  timeout, a non-200 answer, a malformed answer). The random part always holds at least one
  letter, so it never equals a counter id. On failure `create` prints one `Warning: ticket id
  counter unavailable [...]` line on stderr; stdout is the usual JSON line, and the ticket is
  created either way.
- `TICKET_ID_COUNTER_URL` overrides the counter URL. Set it to the empty string
  (`export TICKET_ID_COUNTER_URL=`) to turn the counter off: random ids, no warning.
- Older tickets keep their `nid_<25 chars>_e` ids; every command still finds them.

## Status timestamps

Every command that writes a status — `status`, `start`, `close`, `reopen` and
`auto-close-epics` — sets `status_updated_iso` to the current UTC time, even when the ticket
already had that status. `closed_iso` exists exactly while a ticket is closed: closing sets
it, and any other status removes it.

## Custom statuses

Besides `open`, `in_progress`, `closed` and `punted`, `status <id> <status>` accepts a custom
name such as `p2` or `backlog` — letters, digits, `_` and `-`, starting with a letter or digit.
A ticket in a custom status is **not open**: `ready` and `blocked` never list it, and (like
`punted`) it keeps blocking the tickets that depend on it. `ls --status=p2` and `query` find it.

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
- **`auto-close-epics` closes every epic whose dependencies are ALL closed**, printing one
  `Updated <id> -> closed` line per epic (or `No epics to auto-close`). Nothing closes an
  epic implicitly — `close <id>` on the last dependency does NOT cascade — so the statement
  "this body of work is finished" is only ever made when you ask for it.

An epic with **no** dependencies is never auto-closed: it tracks nothing, so nothing about
it is finished. One run settles nested epics too — an epic that depends only on other epics
the same run closes is closed by that run — so running the command twice in a row closes
nothing the second time. Undo one with `reopen <id>`.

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
`link` is symmetric — every named ticket gains every other one — so it counts one link per
side (2 tickets = 2 links, 3 tickets = 6), appends new ids in the order you named them, and
counts a repeated id once, and refuses an argument list in which every id turns out to be the
same ticket, because a link to itself is data nothing can act on. A self-*dependency* is
recorded, by contrast: `ticket dep a a` is a graph error `dep cycle` reports. `undep` prints
`Dependency not found` and `unlink` prints `Link not found` on stdout, with exit 1, when there
was nothing to remove; `unlink` decides that from the FIRST ticket's links and then clears both
sides.

## Reading and editing

`show <id>` prints the ticket file as it is on disk — with the parent's title appended to
the `parent:` line — followed by the sections `## Blockers` (dependencies that are not
closed), `## Blocking` (non-closed tickets that depend on this one), `## Children`
(tickets whose `parent` is this one) and `## Linked`, each omitted when empty. Output goes
through `$TICKET_PAGER` (else `$PAGER`) only when stdout is a terminal.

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

## Scripting

`query` prints one JSON object per line — the frontmatter fields in file order, with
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
