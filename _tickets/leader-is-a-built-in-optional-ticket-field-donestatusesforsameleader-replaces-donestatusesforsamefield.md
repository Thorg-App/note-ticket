---
closed_iso: 2026-12-22T04:33:17Z
id: tid_1147_e
title: "Leader is a built-in optional ticket field; done_statuses_for_same_leader replaces done_statuses_for_same_field"
status: closed
deps: []
links: []
created_iso: 2026-12-22T04:26:42Z
status_updated_iso: 2026-12-22T04:33:17Z
type: feature
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [queue]
---

## Goal
`leader` (who leads the ticket) is a concept the tool knows, not a custom field each store declares. "Merged for the same leader" then reads as one plain rule. The human asked for it.

## Done criteria
- `leader` is an optional built-in field: `Ticket.leader`, `create --leader <name>`, `set <id> leader [<name>]`, `--leader=X` on every list command. No default. A ticket without one is unchanged on disk.
- Config `"done_statuses_for_same_leader": ["closed__merged-leader-master"]`: a dep in such a status counts as closed for a ticket with the same non-empty leader. The list above is the default, so no store has to set it; `[]` turns it off. It replaces the unreleased `done_statuses_for_same_field`, which is gone from code, tests and docs.
- A config that still declares `{"name": "leader"}` in `fields` works as before, `required` included: the live honk config does.
- Help (short and full), docs, CHANGELOG, AGENTS.md and `docs-internal/queueing-design.md` match.

## Non-goals
- Inheriting the leader from the parent. Showing it in list rows. Built-in "merged" statuses.

