---
closed_iso: 2026-12-22T04:06:56Z
id: tid_1139_e
title: "Queueing: queued_behind, `ticket queue|next|queued`, and one processing order for CLI and library"
status: closed
deps: []
links: []
created_iso: 2026-12-22T03:24:03Z
status_updated_iso: 2026-12-22T04:06:56Z
type: feature
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [queue]
---

## Goal
Queued = ready to start, waits only for a free slot. Agents stop keeping their own queue order: the CLI answers "which ticket is next", from queue order and dependencies together.

## Done criteria
- The CLI, help, library surface and errors match sections 1-6 of `docs-internal/queueing-design.md`.
- Its 10 worked examples are tests, plus BDD scenarios for `queue`, `next`, `queued`, `dep` on a queued ticket.
- `make test` passes. `docs/cli.md`, `docs/npm-library.md`, `CHANGELOG.md` and `AGENTS.md` are up to date.

## Constraints
- `ticket` on PATH runs this checkout: a merge to master is live for running agents. Merge only after the honk rules ticket "waiting_on_deps" is merged.

## Non-goals
- Slot capacity in the CLI, named queues, an `unqueue` command, commits for a plain `dep`/`undep`.


