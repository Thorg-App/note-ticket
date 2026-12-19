---
id: tid_776_e
title: "auto-close-epics writes plain 'closed' on an epic tagged with a plain_close_refused_for_tags tag"
status: open
deps: []
links: []
created_iso: 2026-12-19T20:31:10Z
status_updated_iso: 2026-12-19T20:31:10Z
type: task
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: []
---

src/core/epic-auto-close.ts:34 has no refused-tag check, unlike close/status (tid_771_e in the honk top repo, commit 0dff29f). Skip or warn on such epics.

