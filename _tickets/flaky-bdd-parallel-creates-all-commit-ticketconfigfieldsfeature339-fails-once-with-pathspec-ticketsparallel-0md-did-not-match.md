---
id: tid_777_e
title: "Flaky BDD: 'Parallel creates all commit' (ticket_config_fields.feature:339) fails once with pathspec _tickets/parallel-0.md did not match"
status: open
deps: []
links: []
created_iso: 2026-12-19T20:31:11Z
status_updated_iso: 2026-12-19T20:31:11Z
type: task
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: []
---

Seen once in make test on 0dff29f; passed 6x alone. Likely race in Git.commitOnlyFile (add --intent-to-add + commit --only from parallel processes).

