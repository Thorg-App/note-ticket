---
closed_iso: 2026-12-29T04:37:57Z
id: tid_sdsgrpgfshqrav_e
title: "auto-close-epics considers an epic's children and descendants"
status: closed
deps: []
links: []
created_iso: 2026-12-29T04:32:03Z
status_updated_iso: 2026-12-29T04:37:57Z
type: feature
priority: 2
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: []
---

An epic closes when it has at least one dep or child, and all deps and all descendants (by `parent`, recursive) are done. See `DepGraph.completedEpics` in src/core/dep-graph.ts.

