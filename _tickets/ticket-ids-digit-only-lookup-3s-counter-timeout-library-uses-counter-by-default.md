---
closed_iso: 2026-12-14T12:19:00Z
id: tid_96_e
title: "Ticket ids: digit-only lookup, 3s counter timeout, library uses counter by default"
status: closed
deps: []
links: []
created_iso: 2026-12-14T12:11:06Z
status_updated_iso: 2026-12-14T12:19:00Z
type: task
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: []
---

Follow-up to d6039f0 (tid_ counter ids). Owner decisions 2026-12-14:
1. A search made only of digits (e.g. `ticket close 7`) resolves EXACTLY to `tid_7_e`, never a substring match. Must be self-evident: `--help` and `--help-full-cli` id wording and docs/cli.md say so.
2. Counter timeout: 3 s (named constant in src/core/ticket-id-counter.ts).
3. Library `FileTicketManager` defaults to the counter (same rule as CLI, TICKET_ID_COUNTER_URL honored, warning on fallback); tests never hit the network.

