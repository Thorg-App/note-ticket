# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

User docs are split by surface: `README.md` is the landing page, `docs/cli.md` is the CLI reference, `docs/npm-library.md` is the library-consumer guide. `ticket help` is the short agent guide; `ticket --help-full-cli` is the complete command reference. Always update `docs/cli.md` when adding/changing commands and flags, and `docs/npm-library.md` when the exported library surface changes. Docs say `ticket` — the only installed name.

## Architecture

**The CLI is TypeScript on Node.** `src/cli/` (dispatch + one module per command) and `src/core/` (data model), bundled by esbuild into `dist/ticket.mjs` — one file, zero runtime npm deps. `dist/` is gitignored and never committed.

**`./ticket` is a ~90-line bash launcher with zero ticket logic.** It resolves its own directory **through symlinks** (`ticket` on PATH is typically a symlink into a checkout, and the bundle and sources sit next to the real file), rebuilds `dist/ticket.mjs` when it is missing or older than any file under `src/`, then `TICKET_INVOKED_AS="$0" exec node "$BUNDLE" "$@"`. **Everything it prints goes to stderr**, so `ticket query | jq` stays byte-clean even on the invocation that builds. `src/` is required: a tree without sources fails loudly rather than serving a stale bundle forever. An npm install never involves the launcher at all — see "Releases & Packaging".

`src/core/` is the shared data-model layer (CLI **and** the planned graph visualization import it) and has **zero CLI knowledge** — no argv, no output formatting, no console:

- `frontmatter.ts` — `Frontmatter` (key-order-preserving block, raw values) + `TicketDocument` (block + body, byte-exact round trip)
- `ticket.ts` — `Ticket` entity: typed field accessors, immutable `withField`/`withoutField`, `toJsonRecord()` (the `query` payload), `TicketField` (the on-disk key names, one place), `TicketStatus` (the union of statuses this CLI WRITES — `Ticket.status` stays `string` because disk text is arbitrary; text becomes a `TicketStatus` only via `TicketStatusArgument.parsed`; `TicketStatus` = built-ins | branded `CustomTicketStatus`)
- `ticket-store.ts` — `TicketsDirectory.resolve()` (folder config, then global config, then git root) and `TicketStore` (discovery/load/save); `collectFiles()` is the single source of truth for "what is a ticket file"
- `ticket-config.ts` — `TicketConfig.storeChoice()`: which config chooses the store. Walks cwd up to `/`, the TOPMOST config with `use_this_repo_tickets_for_all_subdirectories` or `tickets_repo` wins; the global config's `tickets_repo` only when none does. Directories, not git, because git cannot see the superproject from a submodule's worktree. A broken config or missing repo throws `TicketConfigError` (adopted into `CliError` by `main.ts`), never skipped
- `global-ticket-config.ts` — `GlobalTicketConfig.useRepo()`: writes `tickets_repo` to the user's global config
- `ticket-sync.ts` — `TicketSync.run()`: commit, fetch, merge, push. Merges OUTSIDE the checkout (`git merge-tree`), because agents edit the files meanwhile. NEVER rebase, stash or leave a merge open in it
- `sync-git.ts` / `sync-workspace.ts` / `sync-session.ts` — a sync's git calls (time limit, no prompts), its lock, request and state files in `<git dir>/ticket-sync/`, and one process's turn (`runNow`, `runInBackground`)
- `ticket-store-rules.ts` — `TicketStoreRules.forStoreRoot()`: the store root's config rules (`fields`, `tags_required`, `default_assignee_from_git`, `commit_ticket_changes`, `sync_ticket_changes`, `done_statuses`, `done_statuses_for_same_leader`, `dropped_statuses`, `plain_close_refused_for_tags`); absent keys = `NONE` = the defaults
- `field-schema.ts` — `FieldSchema`: a declared field's type, limits and help line; the ONE check for `create`, `set` and `check`
- `board.ts` — `BoardLayout` (the config's `board`) and `filledWith()`: each ticket in the first section it fits. Knows no role: sections are config. `status` value `queued:blocked` = queued with an unclosed dep
- `done-statuses.ts` — `DoneStatuses`: `closed` + the config's `done_statuses` count as closed. `DepGraph.build`, `EpicAutoClose` and `StatusUpdate` REQUIRE one (a forgotten config is a compile error); `Ticket.isClosed` stays literal `closed`. `countsAsClosedFor(dependent, dependency)` adds the same-leader statuses; `isClosed`/`completedEpics` stay strict. Dropped statuses (`dropped_statuses`, default `closed__dropped`) are closed but BLOCK: ask `unlocksDependents`/`countsAsClosedFor` about a dependency, never `countsAsClosed`
- `commit-promotion.ts` — `CommitPromotion.verdictFor()`: are a ticket's `<repo dir>:<sha>` entries all in a ref (merged / not-merged / no-entries / problems). Git behind the `CommitAncestryProbe` seam (`Git.commitAncestry`)
- `created-from-dir.ts` — `CreatedFromDir.of()`: `create`'s `created_from_dir` (cwd relative to the store root or redirecting folder, POSIX, `.` at root, absolute when outside); `inGitRepo()` for the global config; both paths realpath'd
- `id.ts` — `TicketId.generate()`, `IdResolver` (digits alone = exactly `tid_<digits>_e`; else exact beats partial; ambiguity is an error)
- `ticket-id-counter.ts` — `CounterTicketIdSource`: `create`'s id rule (counter `tid_<N>_e`, else random `TicketId.generate()` + a warning callback; `TICKET_ID_COUNTER_URL`). CLI and library default. Tests MUST NOT reach the real counter: the Makefile, `npm test` and the BDD harness set the variable empty
- `ticket-commit.ts` — `TicketCommit.after()`: `commit_ticket_changes` as a result value; shared by the CLI (`ticket-change-commit.ts` adds warnings and exit code) and library hosts
- `sync-http-post.ts` — `HttpPost` seam + `CurlHttpPost`: a blocking POST via one `spawnSync`'d `curl` (no fallback, no retry), because the CLI entrypoint and `TicketManager.create` are synchronous
- `ticket-file-error.ts` — `CorruptTicketFileError` and its two cases: `MissingTicketIdError` (a block that parsed, no `id`) and `MissingFrontmatterBlockError` (no block at all — and CRLF, which is unsupported and named as the cause instead of the `id`)
- `file-system-error.ts` — `FileSystemError.guarding(operation, path, body)`: the ONE place an OS-level failure (EACCES, EROFS, ENOSPC, …) becomes a one-line message naming the path the USER knows, not `save`'s scratch file. Anything without an errno is rethrown so a defect keeps its stack trace. Every `node:fs` call in `ticket-store.ts` goes through it
- `custom-ticket-status.ts` — `CustomTicketStatus` (user-named status like `p2`) + `CustomTicketStatusParser` (the ONE validation rule). No behavior of its own: `DepGraph` treats only `open`/`in_progress` as active, and a custom status blocks unless `done_statuses` (or, same leader, `done_statuses_for_same_leader`) lists it
- `clock.ts` — `Clock`/`SystemClock`/`FixedClock`: bash `_iso_date`'s `%Y-%m-%dT%H:%M:%SZ`, injected so written bytes are testable
- `git.ts` — the only place git is invoked: repo root, `user.name` (probes answer `undefined`, never throw), `commitAncestry` (`promote`'s merge-base check), and `commitOnlyFile` (one file via `git commit --only`, every other index entry untouched)
- `index-write-lock.ts` (a `file-lock.ts` `FileLock`) — every write of a git index takes it: two commits at once leave a stale entry
- `tag-usage.ts` — `TagUsages`/`TagTopic`: tag counts, last use (by `created_iso`) and topic matching for `tags`
- `slug.ts` — title → filename, collision suffixes
- `text.ts` — `LINE_SEPARATOR`; import it rather than re-declaring `"\n"` in a seventh module
- `dep-graph.ts` — `DepGraph`: ready/blocked, completed epics, cycles, dependency-tree layout rows. `ready` excludes `type: epic` (divergence #23); `completedEpics()` is one round of "epic with >=1 dep or child, all deps and descendants done"
- `stuck-tickets.ts` — `StuckTickets`: tickets that will not move by themselves; type, confidence, reason. Only the root ticket is stuck, the ones behind it are `holdsUpIds`
- `ticket-queue.ts` — `TicketQueue`: the processing order, computed at READ time. A command MUST NOT rewrite the tickets behind the one it changes
- `queue-update.ts` — `QueueUpdate`: the ONE way into `queued` (refuses only a cycle; throws, `main.ts` adopts). Open deps are no refusal: `TicketQueue` holds such a ticket
- `epic-auto-close.ts` — `EpicAutoClose.closedEpics()`: the pure auto-close run, iterated to a FIXED POINT so the command is idempotent. Shared by CLI `auto-close-epics` and `TicketManager.autoCloseEpics`
- `ticket-relations.ts` — `TicketRelation.DEPENDENCY`/`.LINK`/`.REPLACES`/`.REPLACED_BY`: the add/remove/membership rules for ONE side of an id-array relation, shared by the relation commands
- `ticket-replacements.ts` — `TicketReplacements`: `replaces`/`replaced_by` read from BOTH files, and the loop check. Not exported by the library
- `new-ticket.ts` — `CreateOptions` (raw new-ticket values) + `CreateOptionsDefaults` (the one place the defaults live) + `NewTicketFacts` + `NewTicketDocument` (the file a new ticket starts life as, key order = contract). Pure; shared by CLI `create` and `TicketManager.create`
- `status-update.ts` — `StatusUpdate.applied()`: the pure status/timestamp frontmatter change (a new field lands FIRST, as bash's `sed` insert did). Shared by the `status` family and `TicketManager.setStatus`
- `ticket-parts.ts` — `TicketParts.of()`: a body as `## ` sections and timestamped notes, every line in exactly one part; for `show --brief|--section|--notes` (`src/cli/ticket-parts-view.ts`)
- `ticket-note.ts` — `TicketNote.appendedTo()`: the pure note layout `add-note` and `TicketManager.addNote` append

**`src/lib/` is the npm library facade** (see "Library API" below; consumer-facing guide: `docs/npm-library.md`): `ticket-manager.ts` (the documented `TicketManager` interface + `NewTicketInput`), `file-ticket-manager.ts` (`FileTicketManager`, the file-backed implementation reusing the same core pieces the CLI uses, so both write byte-identical files), `ticket-manager-error.ts` (`TicketNotFoundError`/`AmbiguousTicketIdError` — the lib-side rendering of `IdResolution`, parallel to the CLI's `ticket-lookup.ts`). `src/index.ts` is the package entry and deliberately exports nothing from `src/cli/`.

`src/cli/` pieces shared by the ported commands:

- `list-options.ts` / `ticket-filter.ts` — the `--status`/`-a`/`--assignee`/`-T`/`--tag`/`--limit` union. Only `ls` honors `--status`; the others use `filterIgnoringStatus`
- `ticket-row.ts` — the four bash `printf` row formats plus `identified()` (`<id> [<status>] <title>`, the shape the graph commands share), one place
- `ticket-lookup.ts` — the ONE place an `IdResolution` becomes a user-facing failure; carries bash's two different wordings (`ticket_path`'s vs `dep tree`'s)
- `pager.ts` / `child-exit.ts` / `spawned-child.ts` — `show`'s `$TICKET_PAGER` handoff (TTY only) and the shared "adopt the child's exit code, 127 when the binary is missing" rule; `SpawnedChild` is the ONE place that policy lives, for `jq`, `$PAGER` and `$EDITOR` alike
- `terminal.ts` — `Terminal` (`[ -t 0 ]`, `[ -t 1 ]`, read stdin), injected via `CommandEnvironment`. WHY an interface: the terminal arms of `edit` and `add-note` are unreachable from BDD, so only a unit test can say "both streams are terminals"
- `store-resolver.ts` — bash `init_tickets_dir` semantics: `forReadCommand()`/`forWriteCommand()` require an existing dir, `forCreateCommand()` mkdir -p's it, BEFORE parsing args as bash did; `forSyncCommand()` does so only in a tickets repo. No other command may
- `tickets-dir-description.ts` — help's setup-aware "where do this directory's tickets live" text; NEVER throws for a setup problem (no repo, broken config), so help cannot fail
- `command-environment.ts` / `program-name.ts` — the ambient process a command runs in: invoked program name (usage text interpolates it — `TICKET_INVOKED_AS`, never a hardcoded `ticket`), clock, new-id and default-assignee sources, working directory (`created_from_dir`). `CommandEnvironment.forProcess()` is the one place the real environment is bound; tests pass their own
- `choice-argument.ts` — `ChoiceArgument`: the ONE rule for an argument that must be one of fixed literals (`invalid <noun> '<x>'. Must be one of: …` + the `Valid <nouns>:` usage tail). `TicketProfileArgument` (`commands/profile.ts`) is an instance; `TicketStatusArgument` (`commands/status.ts`) wraps one for the built-ins and also admits custom statuses
- `commands/status.ts` — `TicketStatusArgument.parsed` (the ONE place text becomes a `TicketStatus`); `STATUS_WRAPPERS` carries `start`/`close`/`reopen`; the pure change itself is core's `status-update.ts`
- `commands/queue.ts` — `QueueCommand.apply` also serves `status <id> queued`; `commands/next.ts`, `commands/queued.ts` render `TicketQueue`
- `commands/add-note.ts` — the ONLY write that APPENDS bytes (`TicketStore.appendTo`) instead of rewriting through `save`, because bash used `>>` and a rename would replace a symlinked ticket with a regular file. The note layout is core's `ticket-note.ts`; `NoteText` is the argument/stdin/TTY choice
- `row-limit.ts` — `closed`'s `--limit=`; a plain count only (bash forwarded it to `head -n`)
- `jq.ts` — spawns the external `jq` for `query <filter>`; jq stays a real dependency, never reimplemented
- `ticket-change-commit.ts` — `commit_ticket_changes` after `create`/`set`/`queue`/status commands/`promote`/`replaces`/`unreplaces`; a failed commit warns and exits `ExitCode.TICKET_COMMIT_FAILED`
- `relation-side-writer.ts` — `RelationSideWriter`: re-read, save, commit ONE side; for `replaces`, `unreplaces`, `create --replaces`. `link`/`dep` do not commit and do not use it
- `plain-close-refusal.ts` — `plain_close_refused_for_tags`' user-facing text, shared by `status`/`close` (error) and `promote` (warning)
- `declared-field-flag.ts` — `--<field>` spelling of declared fields and the one-line value rule (create, `set`, list filters)
- `background-sync.ts` — `sync_ticket_changes` after any command: warns about the last failure, starts the detached one-shot sync process
- `cli-error.ts` — `CliError`; `main.ts` renders it (and core's `CorruptTicketFileError`) as `Error: <message>`, exit 1 (or the error's own `exitCode`). `UsageError` is the subclass for bash's un-prefixed `Usage: …` lines
- `exit-codes.ts` — every exit code in one place, including `128 + signal` for a signalled child
- `broken-pipe.ts` — node ignores SIGPIPE, so a closed stdout is turned into exit 141 here

**Deliberate divergences from the historical bash implementation** — the numbered entries in `docs-internal/migration-to-ts-high-level.md` ("Deliberate divergences from bash"). ~14 comments in `src/`, `test/` and `features/steps/` cite them BY NUMBER, so the numbering is stable: never renumber, only append. Behavior changes there carry an owner approval id.

Data model: Filenames are title-based (e.g., `my-note.md`). The `id` field in frontmatter is the stable identifier. `title` is stored in frontmatter (double-quoted). No `# heading` for title in body.

Dependencies at runtime: **node**, **git** (repo-root resolution, unless a config chooses the store; 2.38 for `sync`), plus bash/coreutils/`find` for the launcher. **npm** only when the launcher has to build. **jq** only for `query <jq-filter>`. **curl** only for counter ids in `create` (missing: random id + warning).

## Library API (npm)

The package publishes a library entry alongside the CLI bin (installed as `ticket`): `package.json` `exports` points at `dist-lib/index.js` (+ `.d.ts`), emitted by `npm run build:lib` (`tsc -p tsconfig.lib.json`, gitignored like every build output). `prepack` builds both the CLI bundle and `dist-lib/`, so `npm pack`/`npm publish` is self-contained; `npm` `files` ships only `dist-lib/`, `dist/ticket.mjs` and the docs — no sources, no launcher. `make build-lib` is a `make test` prerequisite so declaration-emit breakage surfaces in CI. Library behavior changes need unit tests in `test/ticket-manager.test.ts` (the BDD suite covers only the CLI surface).

## Testing

BDD tests using [Behave](https://behave.readthedocs.io/). Run with `make test` (requires `uv`, `node`/`npm`; builds the TS bundle and runs the unit tests first). `make bdd BDD_JOBS=N` runs the feature files alone, N at a time.

`make unit-test` (= `npm test`) runs the `src/core/` + `src/cli/` unit tests: `node:test`, sources in `test/*.test.ts`, transpiled by esbuild into `dist-test/` (WHY-NOT running `.ts` through node directly: node's TS support does not cover parameter properties and its flags vary by version). No test framework dependency — do NOT add vitest.

- Feature files: `features/*.feature` - Gherkin scenarios covering all commands
- Step definitions: `features/steps/`
- Tests MUST NOT see the real HOME (its config may name a live tickets repo): start unit tests with `npm test`, not `node --test`
- CI runs tests on push to master and all PRs

Every new feature or behavior change MUST include BDD scenarios in the appropriate feature file.

## Changelog

Update CHANGELOG.md when committing notable changes:

### Core Script Changes
- New commands, flags, bug fixes, behavior changes
- Add under appropriate heading (Added, Fixed, Changed, Removed)

Example:
```markdown
## [Unreleased]

### Added
- New `foo` command
```

### What Doesn't Need Logging
- Documentation-only changes
- CI/workflow changes (unless they affect user-facing behavior)

## Releases & Packaging

### Distribution

**npm (`note-ticket`) is the ONLY place this package is published.** No Homebrew tap, no AUR, no other distro package — do not add references to any. The other supported install is a symlink into a git checkout, which builds on demand. The CLI is installed under ONE name: `ticket` (the `tk` shorthand is gone; it survives only in historical comments and CHANGELOG entries).

**`pkg/install-manifest.txt` is the single source of truth for what a complete install needs on disk.** `scripts/package-smoke.sh` and the launcher BDD's isolated tool copy (`features/steps/ticket_steps.py`) read it. Add a new top-level file the tool needs at runtime → add it there, nowhere else.

**`make package-smoke` (`scripts/package-smoke.sh`, also a CI step) is the guard on the COPIED-install shape**: it replays a copy into a read-only scratch prefix (prebuilt bundle, no `node_modules/`) and drives the tool through the installed symlink. WHY it exists separately from `make test`: every other gate drives a WRITABLE checkout, so none of them could catch an install that copies an incomplete tree — a launcher without its `src/` is dead on arrival, and that shipped once already. WHY a read-only prefix is the interesting case: the launcher cannot rebuild there (esbuild fails with `mkdir dist: permission denied`), so the bundle must be installed already built and `touch`ed last.

**npm publishing is a local step, one command: `./release-public-to-npm.sh`** (forwards to `scripts/publish-npm.sh`; `--dry-run` rehearses). It is deliberately NOT part of the tag-triggered release workflow — see `docs-internal/how-to-publish-to-npm.md`. It runs from `master`, uses `$NPM_PUBLISH_TOKEN` or else the `npm login` of the user, bumps the version (**patch by default**, `minor`/`major`/`<x.y.z>`/`--no-bump`), dates the changelog section, commits BEFORE uploading, then tags and pushes. A dry run and any failure before the commit revert the bump.

### Release Flow

`./release-public-to-npm.sh` does all of it: changelog heading, commit, npm publish, tag, push.

### CI Publishing

The release workflow (`.github/workflows/release.yml`) creates the GitHub release with the changelog body — and nothing else. Publishing to npm stays local (above).
