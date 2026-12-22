---
closed_iso: 2026-12-22T15:37:36Z
id: tid_1091_e
title: "Read and safely update deps/links/tags saved as a YAML block list (Obsidian Properties edits)"
status: closed
deps: []
links: []
created_iso: 2026-12-22T00:47:15Z
status_updated_iso: 2026-12-22T15:37:36Z
type: bug
priority: 1
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: []
---


## Goal
Obsidian's Properties editor rewrites a list field as a YAML block list (`deps:` then `  - tid_2_e`). `ticket` reads only
the inline `[a, b]` form, so such a ticket looks as if it has no deps, links or tags, and an update corrupts the file.

Reproduced on 78cab5c, on a ticket with `deps:` / `  - tid_2_e` and `tags:` / `  - pinned`:
- `ticket ls -T pinned` prints nothing; `ticket query` gives `"deps":""` and `"tags":""`. By the same read, a dependency
  does not block, so `ready` can offer blocked work.
- `ticket dep tid_1_e tid_3_e` writes `deps: [tid_3_e]` and leaves the orphan line `  - tid_2_e` below it: invalid YAML,
  and the old dependency is lost.

## Done criteria
- `deps`, `links`, `tags` and `queued_behind` in block form are read as arrays by the library, `ls -T`, `ready`/`blocked` and `query`.
- An update of a block-form field keeps the old items and leaves no orphan lines; removing the field removes its items.
- A file that is not changed still round-trips byte for byte.

## Context
- `Frontmatter` in `src/core/frontmatter.ts` (`getArray`, `withField`, `withoutField`, `toJsonRecord`).
- The Ticket Explorer Obsidian plugin has its own reader for this, `src/core/ticketIndex/FrontmatterList.ts`. It can be
  dropped there once a `note-ticket` release has this fix.

- `withoutField` already removes the items of a block list; reading, `withField` and `query` are open. Until then a
  block-form `queued_behind` holds nothing, and a block-form dep does not keep a ticket out of the queue.

## Non-goals
- A full YAML parser (see the WHY-NOT at the top of `src/core/frontmatter.ts`).
