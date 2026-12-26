---
closed_iso: 2026-12-26T16:09:43Z
id: tid_2316_e
title: "replaces / replaced_by: first-class relation, stored in both tickets, with CLI commands"
status: closed
deps: []
links: []
created_iso: 2026-12-26T15:45:44Z
status_updated_iso: 2026-12-26T16:09:43Z
type: feature
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [cli, core]
---


## Goal

A first-class, optional relation "this ticket replaces those tickets" (upgrade, redo, revert). It is stored in BOTH files, so a reader of the old file sees at once, without tooling or a scan, that another ticket replaced it. Agents use the CLI to record it.

The Obsidian plugin ticket builds on it: `ticket show tid_2317_e` in the `vintrin_obsidian-ticket-plugin` repo.

## Data format

- New ticket: `replaces: [<old ids>]`. Old ticket: `replaced_by: [<new ids>]`. Both optional lists of full ids. An empty list is never written: the key is removed.
- Both names are reserved (`RESERVED_FIELD_NAMES` in `src/core/ticket-store-rules.ts`).

## Done criteria

- `ticket replaces <id> <old-id> [<old-id>...]`: `<id>` replaces each old ticket; writes both sides. It reads as a sentence. WHY-NOT `replace A B`: English reads it as either direction.
  - All ids are resolved before the first write. Partial ids work; full ids are stored.
  - Idempotent: a second run changes nothing and says so. When one side is missing (hand edit, failed save), it completes that side.
  - Refused, nothing written: a ticket that replaces itself; a loop (an old ticket already replaces `<id>`, directly or through others). The loop check reads the relation from both files, ends on a loop that is already on disk, and passes through ids without a file. Old ids that resolve to the same ticket count once.
  - Prints one line per pair. For each old ticket whose work is not over (`DoneStatuses.meansWorkIsOver`; NOT `countsAsClosed`, which is false for merged-to-leader and legacy `done`) it also prints that ticket's status and that it stays as it is: close it if its work is over. For a `queued` one it says that it is still in the queue and will be started. The status of the old ticket is NEVER changed.
- `ticket unreplaces <id> <old-id>`: removes both sides, also when only one side has it; when neither has it: a "not found" line on stdout and exit 1, as `unlink`.
- `ticket create ... --replaces <old-id>[,<old-id>...]`: the main flow. Old ids are resolved BEFORE an id is claimed from the counter. `create` saves the new file, prints its JSON and commits it BEFORE it touches an old ticket. It reads each old ticket again right before it writes it. When an old side cannot be saved it MUST NOT say to run the command again (that makes a duplicate ticket): it warns `<new> is created; run: ticket replaces <new> <old>`, still tries the other old tickets, and exits non-zero.
- `ticket show <id>`: sections `## Replaced by` and `## Replaces`, rows as in `## Linked`. `Replaced by` is the FIRST section. Both read the relation from either file, so a half-written relation still shows.
- With `commit_ticket_changes`: save, then commit, one file at a time, as `promote.ts` does (it keeps the worst exit code). So a failed second save leaves no uncommitted first file. `link`/`unlink` do not commit: do not copy that part.
- `ticket query`: both keys are arrays. `Frontmatter.toJsonRecord` does this already: test only.
- Library: `Ticket.replaces`, `Ticket.replacedBy`, `TicketField.REPLACES`, `TicketField.REPLACED_BY` exported. The pure rule class (both sides, loop check) stays internal: no consumer needs it. `NewTicketInput` MUST NOT offer an option that the library ignores.
- `ticket --help` (short agent help) has the new commands and flag, both keys, and says: the frontmatter is mainly for READING; change it with the commands, because they check ids, write both sides of a relation and stamp times. Hand-editing stays allowed. Keep the help short.
- `--help-full-cli`, `docs/cli.md`, `docs/npm-library.md`, `README.md` where it lists commands, `AGENTS.md` module list and `CHANGELOG.md` match.
- BDD scenarios and unit tests; `make test` passes.

## Context

`link` / `unlink` (`src/cli/commands/link.ts`, `unlink.ts`) is the closest pattern; id-list rules are in `src/core/ticket-relations.ts`. `src/cli/commands/create.ts` resolves `--parent` before it claims an id. A store with `sync_ticket_changes` can throw `TicketChangedMeanwhileError` on a save: a rerun of `replaces` completes the pair. A rerun of `create` does not.

## Non-goals

- No automatic close of the old ticket; no effect on `ready`, `next`, `queued`, `blocked`.
- No backfill of old tickets that say "superseded by" in their text.
- No npm publish.
