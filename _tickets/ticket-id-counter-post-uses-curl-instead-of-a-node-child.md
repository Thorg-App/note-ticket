---
closed_iso: 2026-12-29T05:28:33Z
id: tid_zar69txu2lp3i8_e
title: "Ticket-id counter POST uses curl instead of a node child"
status: closed
deps: []
links: []
created_iso: 2026-12-29T05:25:29Z
status_updated_iso: 2026-12-29T05:28:33Z
type: task
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [ticket-id-counter]
---

`create` often falls back to a random id because `spawnSync node` hits ETIMEDOUT on a busy machine (38 of 41 observed failures; the other 3 were the 3 s request timeout). The cause of the stalls is not proven. Locally curl takes ~12 ms, the node child ~72 ms.

Requirements (approved by the human):
- `src/core/sync-http-post.ts` runs one `curl` process: no shell, `-q` first, no node fallback, no retry.
- Request timeout 5 s; the process is killed at 6 s.
- Missing curl, timeout, connection error, non-200: random id plus one readable warning.
- `nextAsync` changes only its timeout.
- Docs name curl as a requirement.

