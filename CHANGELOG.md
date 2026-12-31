# Changelog

## [Unreleased]

### Fixed
- Two ticket changes at once no longer leave a stale git index entry (file equals the last commit, index holds an older one), which made every `ticket sync` fail with "nothing to commit" and push nothing. Commits and the sync's merge now take `<git dir>/ticket-index-write`, and `ticket sync` sets such an entry back.

### Changed
- `auto-close-epics` (library: `autoCloseEpics`, `DepGraph.completedEpics`) also waits for an epic's descendants by `parent`, at any depth. An epic with children and no deps now closes when all descendants are done.
- `create` (library: the default `newTicketId`) claims its counter id with `curl` instead of a node child process, so counter ids now need `curl` on PATH. Without it, `create` still succeeds with a random id and a warning that names curl. The request timeout is 8 s (was 3 s), so that a claim survives a dead first DNS server, also for `CounterTicketIdSource.nextAsync`. The claim follows no redirects and honors curl's proxy variables (e.g. `https_proxy`).

### Added
- `show` can print only a part of a ticket: `--brief` (set fields, blockers, section sizes, last note), `--section NAME`, `--notes [N|all]`, `--fields a,b`. What is left out is named. It takes several ids, and names these options on stderr for a ticket of 8,000 characters or more.
- `ticket find <regex>`: the tickets with a matching line, closed ones too, one row each. `ticket path <id>...`: a ticket's file path.
- Store rule `known_statuses_only_for_tags` (default none): a ticket with a listed tag takes only the built-in and configured statuses. `status` refuses another one and points to `queue`, `promote` skips the ticket, `ticket sync` warns about a ticket that already has one. Library: `UnknownStatusRefusedError`, `TicketStoreRules.knownStatuses`, `unknownStatusTag`.

## [0.3.0] - 2026-12-27

## [0.2.0] - 2026-12-27

### Changed
- A dropped ticket blocks the tickets that depend on it. New store rule `dropped_statuses` (default `["closed__dropped"]`): such a status closes the ticket (`closed`, `closed_iso`), but dependents stay blocked and an epic over it is not auto-closed. `status <id> closed__dropped` names the tickets it leaves blocked. A store that lists `closed__dropped` in `done_statuses` keeps the old behavior until it removes it there. Library: `DoneStatuses.dropped`, `isDropped`, `unlocksDependents`, `insteadOfPlainClosed`; `countsAsClosed` and `DepGraph.isClosed` include dropped tickets.
- `queued` now means handed off: the ticket starts at its turn, once its dependencies are closed. `queue` and `status <id> queued` accept a ticket with a dependency that is not closed and print `Waits on: <id> [<status>]`. `dep` on a queued ticket keeps it queued, and no longer commits. `next` offers the ticket when the last dependency closes.
- **Breaking (library):** `QueueEntryState` `"waiting_on_deps"` is now `"blocked"`. Removed: `UnclosedDepsError`, `UnclosedDep`, `DependencyAddition`, `QueueUpdate.dependencyAdded`, and the third parameter of `QueueCycleError`. `setStatus(id, "queued")` no longer throws for a dependency that is not closed.

- `replaces` and `replaced_by` are built-in keys: a config that declares one of them in `fields` now fails to load.
- `ticket help` says that the frontmatter is mainly for reading: change it with the commands.

### Added
- `ticket stuck [--hours=N]`: the tickets that will not move unless someone steps in, as a JSON array with type, confidence (`certain`, `likely`), reason, the tickets each holds up, and its metadata. Certain: a dependency cycle, a dropped or missing dependency, a dependency in the legacy status `done`. Likely: a punted dependency, `in_progress` for longer than N hours (default 12).
- A ticket can replace others (upgrade, redo, revert): `ticket replaces <id> <old-id> [<old-id>...]`, `ticket unreplaces <id> <old-id>` and `create --replaces <old-id>[,<old-id>...]`. Stored in both files, `replaces` in the new ticket and `replaced_by` in the old one. `show` prints `## Replaced by` (first) and `## Replaces`. The status of the old ticket never changes. New exit code 4 of `create`: the ticket is created, but an old one was not updated. Library: `Ticket.replaces`, `Ticket.replacedBy`, `TicketField.REPLACES`, `TicketField.REPLACED_BY`, `TicketRelation.REPLACES`, `TicketRelation.REPLACED_BY`.
- `ticket tags [N]`: the N (default 40) most used tags; `ticket tags <topic>...`: the tags that match each topic. So a new ticket reuses a tag. `--all` lists every tag. The `tags_required` error of `create` names it.
- `board`: a section MAY select `"status": ["queued:blocked"]`, the queued tickets with a dependency that is not closed.

## [0.1.7] - 2026-12-25

### Added
- One tickets repo for many folders: `ticket use-repo <dir>` writes `tickets_repo` to `~/.config/ticket/ticket_config.json`, and `ticket` then works from any folder. The same key in a folder's `ticket_config.json` sends that folder and all below it there. Order: folder config, global config, git root. A repo that is missing is an error. `created_from_dir` and `promote`'s `<repo dir>:<sha>` stay relative to the redirecting folder; with the global config `created_from_dir` is `<repo folder name>/<path in it>`. Library: `forRepository` resolves the same store; `TicketsDirectory.resolve()` reports `redirect`.
- `ticket sync`: commits changed ticket files, fetches, merges and pushes. `"sync_ticket_changes": true` in the store rules also runs it in the background after a change, and when the last sync is older than 2 minutes. A failure never affects the command; the next one warns with the reason and the fix. Needs git 2.38. In such a store a command never saves over an edit that arrived after it read the ticket: it fails (exit 1), run it again. Library: `TicketChangedMeanwhileError`.
- Library: `CounterTicketIdSource.nextAsync` claims a counter id over the caller's own asynchronous POST, and `TicketCommit.after` applies `commit_ticket_changes`. For a host such as an Obsidian plugin, which must not block and cannot run the child process of the default id source.
- Field types in `ticket_config.json`: a `fields` entry MAY carry `type` (`text`, `enum`, `date`, `list`), `values`, `max_length` and `help`. `create` and `set` refuse a wrong value and name the right ones; `ticket help` prints each field's rule. Entries without these keys take any value, as before.
- `check`: lists field values the types refuse, e.g. in tickets older than the types. Changes nothing.
- `set <id> --<field> <value> [--<field> <value>...]`: several fields in one change and one commit, all or nothing.
- `board`: prints the tickets under the sections the config's `board` names. Library: `BoardLayout`, `FieldSchema`.
- Queue: `queued` now means ready to start, waiting only for a free slot. New commands `queue <id> [--behind <id>...]`, `next` (queued tickets that may start now, best first) and `queued` (the whole line, with what each ticket still waits for). Order: priority, then longest queued; `--behind` (frontmatter `queued_behind`) adds a hard order that holds only while the ticket ahead is itself queued. `dep` on a queued ticket sets it back to `open` when a dependency is not closed. Library: `TicketQueue`, `QueueUpdate`, `UnclosedDepsError`, `QueueCycleError`, `Ticket.queuedBehind`, `Ticket.statusUpdatedIso`.
- `leader`: a built-in optional field that names who leads the ticket. `create --leader <name>`, `set <id> leader [<name>]`, and `--leader=X` on every list command, without a config. A config that declares `leader` in `fields` still works, `required` included; `create` now writes it before all other declared fields, wherever the config lists it. Library: `Ticket.leader`, `TicketField.LEADER`, `NewTicketInput.leader`.
- `done_statuses_for_same_leader` in `ticket_config.json`: custom statuses that count as closed only for a dependent with the same leader; default `["closed__merged-leader-master"]`, `[]` turns it off (`ready`, `blocked`, `show`, `queue`, `queued`, `next`). Library: `DoneStatuses.DEFAULT`, `DoneStatuses.forSameLeader`, `DoneStatuses.countsAsClosedFor`, `DepGraph.isClosedFor`.
- `set <id> priority <0-4>`.
- Built-in `queued` status (`TICKET_STATUS_QUEUED`): no one works on it yet (`in_progress`: someone does). `ready`/`blocked` skip it and it still blocks its dependents. `ticket help` and `--help-full-cli` name it. A custom status within 1 edit of a built-in one, ignoring case (`queud`, `Queued`, `inprogress`), is now refused as a typo by `status`, `promote` and `done_statuses`; library: `CustomTicketStatusParser.of` throws the new `TicketStatusLookalikeError`.
- Store rules in `ticket_config.json` (the config of the directory holding `_tickets`), all optional; without them nothing changes:
  - `fields`: declared frontmatter fields. `create --<field> <value>` writes them (config order, before `tags`), `required: true` makes `create` refuse a ticket without one, and `ls`/`ready`/`blocked`/`closed` filter with `--<field>=X` / `--<field> X`.
  - `tags_required`: `create` refuses a ticket without `--tags` (exit 1, nothing written, no id claimed).
  - `default_assignee_from_git: false`: `create` without `-a` writes no `assignee`.
  - `commit_ticket_changes`: `create`, `set` and the status commands commit the one ticket file, leaving the rest of the index alone. `TICKET_COMMIT_PREFIX` starts the message. Parallel writers that contend for git's lock retry for up to 60 s. A failed commit keeps the change, warns and exits 3.
  - `ticket help` / `--help-full-cli` list the rules of the current store.
  - `done_statuses`: custom statuses that count as closed: they unblock dependents (`ready`, `blocked`, `dep cycle`, `show`), count for `auto-close-epics`, are listed by `closed` and stamp `closed_iso`. Other custom statuses still block. Entries follow the custom-status rule; a built-in name is a config error.
  - `plain_close_refused_for_tags`: `close` and `status <id> closed` fail (exit 1, file unchanged) on a ticket carrying a listed tag, and name the `done_statuses` to close it with instead. `promote --to closed` skips such a ticket with a warning; `FileTicketManager.setStatus` throws the new `PlainCloseRefusedError`.
- New `promote --from <status> --to <status> --commits-field <field> --into <ref>` command: moves every `--from` ticket whose `<field>` entries (`<repo dir>:<sha>`, dir relative to the directory holding `_tickets`) are all ancestors of `<ref>` in their repo to `--to`, one `<id> [<status>] <title>` line each. Idempotent. An entry git cannot check (missing repo dir, unknown sha or ref, malformed) warns on stderr and leaves the ticket as it is. Honors `commit_ticket_changes`.
- New `set <id> <field> [<value>]` command: sets `assignee` or a declared field; no value removes it.
- `ticket --help-full-cli`: the complete reference of every command and flag (the former `ticket help` text), plus the same `query`, ticket-anatomy and tickets-directory sections as the new short `ticket help`.
- `TicketsDirectory.resolve()` now reports `sharedStoreConfig` (the config file that chose the store) on a `resolved` result; absent when the git root did.
- Shared-store config: `<dir>/.config/ticket/ticket_config.json` with `{"use_this_repo_tickets_for_all_subdirectories": true}` makes every command run anywhere below `<dir>` — nested repos, submodules and their worktrees included — use ONE store, `<dir>/_tickets`. The topmost such directory wins; no git repo is needed when a config applies. A config that cannot be read or understood fails every command with a message naming it, instead of being skipped. `FileTicketManager.forRepository` resolves the same way and throws the new `TicketConfigError` for a broken config.
- `create` writes `created_from_dir`: the directory it ran from, relative to the directory holding `_tickets` (`.` at that directory). `FileTicketManager.forRepository` managers record their `cwd` the same way; `forDirectory` managers write no such line.
- Custom statuses: `ticket status <id> p2` accepts any name made of letters, digits, `_` and `-` (starting with a letter or digit) besides the built-in `open`/`in_progress`/`closed`/`punted`. A ticket in a custom status is not open — `ready`/`blocked` never list it — and it keeps blocking its dependents. `ticket --help-full-cli` says so. Library consumers pass `CustomTicketStatusParser.of("p2")` to `setStatus`.
- New `auto-close-epics` command: closes every epic (`type: epic`) whose dependencies are ALL closed, printing one `Updated <id> -> closed` line per epic (or `No epics to auto-close`). Nothing closes an epic implicitly — closing its last dependency does not cascade. An epic with no dependencies is never auto-closed, a `punted` epic is left alone, and one run settles nested epics, so an immediate second run closes nothing. Available to library consumers as `TicketManager.autoCloseEpics()`.
- New `profile <id> <profile>` command: set an optional `profile` field to `standard` or `higher`. The field is never defaulted — a ticket has no profile until one is set explicitly — and an invalid value is rejected with the ticket left untouched, the same way an invalid `status` is.
- New `punted` status (`ticket status <id> punted`): the ticket is deferred to the future. A punted ticket is not listed by `ready`/`blocked`, still appears in status-unfiltered listings (`ls`, `query`), and — unlike `closed` — keeps blocking tickets that depend on it.

### Changed
- `set <id> <field> <value>` refuses extra words after the value instead of dropping them (an unquoted text kept only its first word).
- **BREAKING:** `status <id> queued` and `setStatus(id, "queued")` are refused while a dependency is not closed, and leave a ticket that is already queued unchanged (no new `status_updated_iso`). `promote --to queued` is refused. `queued_behind` is a built-in key, so a config MUST NOT declare it as a field.
- **Config, BREAKING:** a `ticket_config.json` that lists `queued` in `done_statuses`, or a name within 1 edit of a built-in status, ignoring case (`queud`, `Closed`), now fails to load (built-in names and their near misses are refused there). Remove or rename it.
- **BREAKING:** `status`/`promote` refuse a custom name within 1 edit of a built-in status, also one already on disk (`queue`, `close`, `Open`). `reopen` and `pinned` (2 edits away) still pass.
- **Library, BREAKING:** `DepGraph.build(tickets, doneStatuses)` and `EpicAutoClose.closedEpics(tickets, now, doneStatuses)` take the statuses that count as closed; pass `TicketStoreRules.forStoreRoot(root).doneStatuses`, or `DoneStatuses.NONE` for the old behavior. `DoneStatuses` and `TicketStoreRules` are now exported. `FileTicketManager.setStatus`/`autoCloseEpics` read the store root's config on each call.
- **New ticket ids are `tid_<N>_e`**, with `N` claimed from a shared counter service, instead of `nid_<25 random chars>_e`. When the counter is unreachable, slow (3 s timeout) or answers badly, `create` still succeeds with a random `tid_<14 chars>_e` id and prints one warning on stderr. `TICKET_ID_COUNTER_URL` overrides the counter URL; an empty value turns the counter off. Existing `nid_` tickets keep working. **Library behavior change:** `FileTicketManager` uses the same rule by default: `FileTicketManager.create` claims from the counter (blocking up to ~3 s) and raises a `process.emitWarning` of type `TICKET_ID_COUNTER_WARNING_TYPE` on fallback; pass `newTicketId` to override (`TicketId.generate()` now returns random `tid_` ids).
- **An id argument made only of digits names `tid_<digits>_e` exactly** (`ticket close 7`, `007` too), CLI and library alike. Digits never match a substring any more: `12` no longer finds `tid_123_e` or `abc-1234`.
- **`ticket help` (`--help`, `-h`) is now a short guide for agents.** It keeps the core commands (create, show, start/close/reopen/status, dep/undep, link/unlink, add-note, ls, ready, query), shows `query` jq-filter examples, describes the ticket file anatomy so it can be hand-edited, and prints the ACTUAL tickets directory for the current directory — naming the shared-store config when one applies. Outside a git repo or with a broken config it explains the situation instead of failing. Assignee/design flags and the narrower commands (`blocked`, `closed`, `dep tree`, `dep cycle`, `edit`, `profile`, `auto-close-epics`) moved to `--help-full-cli`. An unknown command prints this short help on stderr.
- **`ready` no longer lists epics.** A `type: epic` ticket tracks other tickets instead of being work, so it is never offered up as something to pick up. `blocked` still lists an epic whose dependencies are not all closed, so an epic in flight stays visible with the ids holding it up.
- Every new ticket now carries a `tags` line — `tags: []` when no `--tags` were given — so a fresh ticket is ready to hand-edit tags into, the same way `deps: []`/`links: []` already work. Previously the field was written only when tags were supplied.

### Removed
- **BREAKING: the `TICKETS_DIR` environment variable is gone.** The tickets directory is always `<git-repo-root>/_tickets`. An exported override silently redirected every command in that shell — including ones run against a different repo — and offered nothing that working from the intended checkout does not. Outside a git repo the error hint is now `Run inside a git repo`. Library consumers who need an arbitrary directory keep using `FileTicketManager.forDirectory(dir)`.
- **The `tk` shorthand is no longer installed.** `npm install note-ticket` creates one command, `ticket`. Scripts that call `tk` must call `ticket` (or keep their own alias).
- **Homebrew and AUR packaging is gone** — the formula, the `PKGBUILD`, their publish scripts and their release-workflow steps. This fork was never published to that tap or to the AUR, so the documented `brew tap wedow/tools && brew install ticket-core` and `yay -S ticket-core` never worked. **npm is the only registry this package is published to**; the other supported install is a symlink into a git checkout.
- `ORIGINAL_README.md` (the upstream project's README) is deleted: it documented installs that do not exist for this fork. Its unique content — the agent-setup snippet — moved into `docs/cli.md`.

### Added
- The CLI is installed under its long name `ticket`. The documentation uses `ticket` throughout.
- Documentation split by surface: `README.md` is now a landing page pointing at `docs/cli.md` (the full CLI reference) and `docs/npm-library.md` (the library-consumer guide: key interfaces, `NewTicketInput` defaults, `Ticket` accessors, `DepGraph`, the error types and the guarantees). `docs/` ships in the npm tarball.
- The library entry now exports every type named in a public signature — `Frontmatter`, `FrontmatterValue`, `TicketDocument`, `FrontmatterEntry`, `FrontmatterJsonValue`, `BlockedTicket`, `DepCycle`, `TreeRow`, `TreeOptions`, `FileOperation` — so a consumer can declare variables of the types the API hands back.
- npm library API: the package now publishes a typed `TicketManager` interface with a file-backed `FileTicketManager` implementation (`import { FileTicketManager } from "note-ticket"`), covering `list`/`get`/`create`/`setStatus`/`addNote`/`save` with the CLI's exact on-disk behavior. `npm install note-ticket` also installs the CLI (`ticket`). `package.json` gained `exports`/`types`/`bin`/`files`/`prepack`; `npm run build:lib` emits `dist-lib/` (JS + declarations).
- `status_updated_iso` field: ISO8601 timestamp set at creation and updated on every status change
- `closed_iso` field automatically set when ticket is closed, removed when reopened
- Ticket IDs now use `nid_` prefix and `_e` suffix (e.g. `nid_7f209dtd2styppry2w3uqlg8c_e`). Existing tickets are not affected.

- Nested subfolders under `_tickets/` are now supported for organizing tickets (e.g. `_tickets/backend/api/foo.md`). Move ticket files with `mv`; every command searches all nesting levels. New tickets are still created at the top level of `_tickets/`. Hidden directories (`.trash`, `.obsidian`, ...) are skipped; `ls` and `query` list tickets in byte-wise path order.

### Changed
- A `.md` file under `_tickets/` with no `id` frontmatter field is now a hard error naming the path (`Error: <path> has no 'id' frontmatter field`) instead of being silently omitted from every listing.
- A file whose frontmatter block cannot be read at all now says so (`Error: <path> has no YAML frontmatter block`) rather than blaming the `id` field. A CRLF file — still unsupported, since `---\r` is not the frontmatter fence — reports `Error: <path> frontmatter block is not parseable (CRLF line endings are not supported)` instead of claiming the `id` it visibly contains is missing.
- TypeScript port complete. **Every** command — `create`, `start`, `close`, `reopen`, `status`, `dep`, `undep`, `link`, `unlink`, `ls`/`list`, `ready`, `blocked`, `closed`, `show`, `edit`, `add-note`, `query`, `help` — now runs from a Node bundle (`dist/ticket.mjs`, built from `src/`). The bash implementation is deleted; `ticket` is a small launcher that builds the bundle on demand and `exec`s node. **`node` is now required**, along with `git`; `npm` and network are needed for the build (once from a checkout, at install time for a package). `jq` is still needed only for `query <jq-filter>`. Copying the `ticket` file alone to your PATH no longer works — symlink it into the checkout, or install the whole tree.
- **`tk <unknown-command>` now reports `Unknown command: <name>` plus the help, whether or not a tickets directory exists.** It used to resolve the tickets directory first and answer `Error: tickets directory '<path>' does not exist`, naming a resource the command was never going to read and never mentioning that the name is not a command. The exit code is unchanged (1).
- **A symlinked `tk` now works.** The launcher resolves symlinks to the script FILE, so `ln -s /path/to/checkout/ticket ~/.local/bin/tk` finds the bundle and sources in the checkout. The previous shim resolved only the containing directory, so it looked for `~/.local/bin/dist/ticket.mjs` and failed — this is what makes symlink installs viable.
- A missing `$EDITOR` binary now reports `Error: <editor>: command not found` (exit 127) instead of the shell's own message, matching what `query`'s `jq` and `show`'s pager already do. `$EDITOR` is still used UNSPLIT, so `EDITOR="code -w"` fails exactly as it did under bash.
- `undep` and `unlink` now match ids as whole array elements. A `deps: [t-1, t-111]` minus `t-1` used to become `[11]`, because removal was a substring `sed`.
- `dep`, `undep` and `link` now create a missing `deps:`/`links:` field instead of failing. `dep` on a ticket with no `deps:` line used to exit 1 printing nothing at all, and `link` counted 0 and could report the misleading `All links already exist`.
- `dep`, `undep`, `link` and `unlink` now edit only the frontmatter block. A `links:`-shaped line in the ticket BODY used to be rewritten too, making `tk link a b` report 3 added links.
- `tk link a a` is now refused (`Error: nothing to link: every id resolves to ticket <id>`, exit 1); it used to link a ticket to itself and report `Added 1 link(s) between 2 tickets`. A self-*dependency* is still recorded, because `dep cycle` reports it as a graph error.
- An empty ticket id no longer resolves on the write path either. In a one-ticket repo, `tk close ""` — in practice `tk close "$UNSET_VAR"` — used to close that ticket.
- Commands now reject a flag given without a value (`Error: option '--design' requires a value`) instead of aborting with an internal bash `unbound variable` message.
- An empty ticket id no longer resolves to a ticket. `tk show ""` — in practice `tk show "$UNSET_VAR"` — used to print an arbitrary ticket in a one-ticket repo, because awk's `index(s, "")` is 1; it now reports `Error: ticket '' not found` and exits 1.
- `dep tree <full-id>` now resolves where it used to report `ambiguous ID`. The root goes through the shared id resolver (an exact match beats a partial one, input is trimmed) instead of a substring scan, so a full id contained in another ticket's id is reachable. Partial ids still work.
- A missing pager binary now reports `Error: <pager>: command not found` (exit 127) instead of the shell's `./ticket: line NNN: ...`.
- `ls`, `ready` and `blocked` now reject a `-a`/`-T` given without a value (`Error: option '-a' requires a value`) instead of aborting with an internal bash `unbound variable` message. Output formats and filtering are unchanged.
- `query <filter>` with no `jq` installed now reports `Error: jq: command not found` plus `Install jq, or run 'query' without a filter`, instead of the shell's `./ticket: line NNN: jq: command not found`. The exit code is unchanged (127), and `query` without a filter still needs no jq.
- `closed` now rejects a `--limit=` that is not a plain count (`Error: --limit must be a whole number of rows, got 'abc'`). The value used to be handed to `head -n`, which silently accepted `--limit=2k` as 2048, `--limit=-1` as "all but the last one", and reported `head: invalid number of lines` for a typo. `--limit=0` now prints nothing and exits 0; it used to exit 141 or 0 depending on a race between `awk` and `head`.

### Fixed
- List fields saved as a YAML block list (`deps:` then `  - tid_2_e` lines, what Obsidian's Properties editor writes) are now read like `[a, b]`, for `deps`, `links`, `tags`, `queued_behind` and any other field (`query`, `promote --commits-field`). Before, such a ticket had no deps, tags or links: `ready`, `queue` and `next` offered blocked work, a block-form `queued_behind` held nothing, and `dep`/`link`/`set` lost the old items and left their lines behind as invalid YAML. A command that changes the list writes it inline, quoting an item that needs YAML quotes (`[[note]]`, `#x`). Quotes around list items are stripped in both forms, and single quotes around any value too (Obsidian writes `title: 'Say "hi"'`). Library: `Frontmatter.getArray`, `withField`, `withoutField` and `toJsonRecord` handle both forms.
- Removing a field that is a YAML block list (Obsidian rewrites lists so) removes its items too, so `start`/`close` on a ticket with a block-form `queued_behind` leaves no stray lines.
- `query` now escapes control characters, so its JSONL is always valid JSON. A tab in a title (`tk create $'a\tb'`) used to be emitted raw, which made `query` unparseable and `query <filter>` fail inside jq with `Invalid string: control characters ... must be escaped`
- `ready` and `blocked` no longer truncate a title at a `|` character (e.g. `tk create "Ship it | phase 2"` listed as `Ship it `); `blocked` also no longer prints the rest of such a title where the blocker list belongs
- Awk frontmatter parsers no longer re-enter frontmatter parsing when body contains `---` horizontal rules
- `ls`, `ready`, `blocked`, `closed`, `query`, `dep tree`, and `dep cycle` exited with code 2 and an awk error when no ticket files existed; they now exit 0 with no output
- `closed` no longer mangles paths containing spaces
- `closed` orders a symlinked ticket file by the link's own modification time, matching `ls -t` (a listing containing symlinks could come out in the wrong order)
- `dep cycle` now reports every cycle exactly once. It used to abort its search at the first cycle found, which both printed walks that were not cycles and missed real ones
- `show` lists a duplicate dependent once under `## Blocking`; a ticket naming the target twice in its `deps` used to be printed once per entry
- A ticket file (or tickets directory) the OS refuses to read, write, append to, list or create now fails like every other error — `Error: cannot write <path>: permission denied (EACCES)`, exit 1 — instead of dumping a node stack trace naming an internal temp file

### Removed
- Removed `migrate-beads` command
- Removed plugin system (`tk-<cmd>` / `ticket-<cmd>` dispatch, `super` command, plugin help listing)
- Removed multi-package distribution (`ticket-extras`, individual plugin packages); only `ticket-core` remains

### Changed
- **BREAKING**: Default tickets directory changed from `.tickets` to `_tickets` so tools like `fd` and `rg` do not ignore it by default. Use `TICKETS_DIR=.tickets` to keep the old behavior.
- Tickets are now anchored to the git repository root (`<repo-root>/_tickets`), resolved via `git rev-parse --show-toplevel`. Commands work from any subdirectory of the repo and no longer require submodule setup. Running outside a git repository errors unless `TICKETS_DIR` is set. `git` is now a required dependency.
- Renamed `created` frontmatter field to `created_iso` for clarity
- Ticket filenames are now derived from the title (e.g., `my-ticket-title.md`) instead of the ID
- Ticket IDs are now 25-character random lowercase alphanumeric strings stored in frontmatter
- Title is now stored in YAML frontmatter (`title: "..."`) instead of as a `# heading` in body
- `create` command outputs JSONL (with id, title, full_path, and all fields) instead of just the ID
- `query` command always includes `full_path` in output (removed `--include-full-path` flag)
- ID resolution now searches frontmatter `id:` fields instead of matching filenames

## [0.3.2] - 2026-02-03

### Fixed
- Ticket ID lookup now trims leading/trailing whitespace (fixes issue with AI agents passing extra spaces)

## [0.3.1] - 2026-01-28

### Added
- `list` command alias for `ls`
- `TICKET_PAGER` environment variable for `show` command (only when stdout is a TTY; falls back to `PAGER`)

### Changed
- Walk parent directories to find `.tickets/` directory, enabling commands from any subdirectory
- Ticket ID suffix now uses full alphanumeric (a-z0-9) instead of hex for increased entropy

### Fixed
- `dep` command now resolves partial IDs for the dependency argument
- `undep` command now resolves partial IDs and validates dependency exists
- `unlink` command now resolves partial IDs for both arguments
- `create --parent` now validates and resolves parent ticket ID
- `generate_id` now uses 3-char prefix for single-segment directory names (e.g., "plan" → "pla" instead of "p")

## [0.3.0] - 2026-01-18

### Added
- Support `TICKETS_DIR` environment variable for custom tickets directory location
- `dep cycle` command to detect dependency cycles in open tickets
- `add-note` command for appending timestamped notes to tickets
- `-a, --assignee` filter flag for `ls`, `ready`, `blocked`, and `closed` commands
- `--tags` flag for `create` command to add comma-separated tags
- `-T, --tag` filter flag for `ls`, `ready`, `blocked`, and `closed` commands

## [0.2.0] - 2026-01-04

### Added
- `--parent` flag for `create` command to set parent ticket
- `link`/`unlink` commands for symmetric ticket relationships
- `show` command displays parent title and linked tickets

## [0.1.1] - 2026-01-02

### Fixed
- `edit` command no longer hangs when run in non-TTY environments

## [0.1.0] - 2026-01-02

Initial release.
