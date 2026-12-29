# `note-ticket` — using it as an npm library

The package ships a typed library API alongside the CLI, so a Node/TypeScript tool can manage
tickets programmatically instead of shelling out. The implementation reuses the exact code the
CLI runs, so both write **byte-identical files** — a repo can be driven by both at once.

```bash
npm install note-ticket
```

```typescript
import { FileTicketManager, TicketNotFoundError } from "note-ticket";

// The store the CLI would use from cwd: `<git-repo-root>/_tickets`, or the shared-store config's.
const manager = FileTicketManager.forRepository();

const ticket = manager.create({ title: "My ticket", tags: "backend,api" });
manager.setStatus(ticket.id, "in_progress");
manager.addNote(ticket.id, "progress so far …");
manager.get("partial-id");   // throws TicketNotFoundError / AmbiguousTicketIdError
manager.list();              // every ticket, in the order `ticket ls` lists them
```

Everything below is exported from the package root (`note-ticket`); the CLI internals
deliberately are not. Every exported symbol carries a doc comment that your editor will show
on hover — this page is the map, the types themselves are the reference.

Installing the package also puts the `ticket` CLI on your bin path. Its usage is documented in
[cli.md](cli.md).

---

## The key interfaces

| Symbol | What it is |
|---|---|
| **`TicketManager`** | The contract to depend on: list / get / create / setStatus / addNote / save. |
| **`FileTicketManager`** | The file-backed implementation of `TicketManager`. |
| **`Ticket`** | One ticket file in memory. Immutable — `with…` returns a new one. |
| **`NewTicketInput`** | What `create` takes (`Partial<CreateOptions>`). |
| **`TicketStatus`** | `"open" \| "in_progress" \| "closed" \| "punted" \| "queued"`, or a `CustomTicketStatus` (e.g. `p2`) — the statuses this tool WRITES. |
| **`TicketField`** | The on-disk frontmatter key names, in one place. |
| **`TicketNotFoundError` / `AmbiguousTicketIdError`** | Id resolution failures. |
| **`CorruptTicketFileError` / `FileSystemError`** | A `.md` file that is not a ticket / an OS-level failure. |
| **`DepGraph`** | Dependency graph over a set of tickets: ready, blocked, completed epics, cycles, tree. |
| **`TicketQueue`** | The processing order: running tickets, queued tickets, and tickets that wait only on those. |
| **`QueueUpdate`** | The rules for putting a ticket in the queue. |
| **`DoneStatuses`** | Which statuses count as closed: `closed` plus the store config's `done_statuses` (and, for one dependent, `done_statuses_for_same_leader`) and `dropped_statuses`, which close a ticket but keep its dependents blocked (`unlocksDependents`, `isDropped`). `DepGraph.build`, `TicketQueue.build` and `EpicAutoClose.closedEpics` take one. |
| **`TicketStoreRules`** | The store root's config rules (`TicketStoreRules.forStoreRoot(root)`): declared fields, `doneStatuses`, `plainCloseRefusedForTags`, ... |
| **`TicketRelation`** | The add/remove rules for the id arrays: `deps`, `links`, `replaces`, `replaced_by`. |

Lower-level pieces (`TicketStore`, `TicketsDirectory`, `IdResolver`, `TicketId`, `Frontmatter`,
`TicketDocument`, `Clock`) are exported too, and are covered at the end.

---

## Getting a manager

```typescript
FileTicketManager.forRepository(cwd?, options?)   // the CLI's store for cwd
FileTicketManager.forDirectory(ticketsDir, options?)  // an explicit directory
```

`forRepository` resolves the directory exactly as the CLI does: `<dir>/_tickets` for the topmost
ancestor with a shared-store config (see [cli.md](cli.md#one-store-for-nested-repos-shared-store-config)),
or the repo that `tickets_repo` names (see [cli.md](cli.md#one-tickets-repo-for-many-folders-tickets_repo)),
else `<git-repo-root>/_tickets`. The library never syncs; with `sync_ticket_changes` its changes go out with the next CLI command's sync. It throws a plain `Error` when neither applies, and a
`TicketConfigError` for a config it cannot understand — `forDirectory` is the way to point the
library somewhere else. A `forRepository` manager's `create` records `cwd` as `created_from_dir`,
as the CLI does; a `forDirectory` manager has no such directory and writes no `created_from_dir`. Neither factory requires the directory to exist yet — `create` makes it.
`manager.ticketsDir` reports the directory in use.

`options` is a `FileTicketManagerOptions`, and exists so a test can hold the non-deterministic
inputs still. Every omitted field is the real thing:

| Field | Default |
|---|---|
| `clock?: Clock` | `SystemClock` — the source of `created_iso` / `status_updated_iso` / `closed_iso`. |
| `newTicketId?: () => string` | The CLI's rule ([cli.md](cli.md#how-create-makes-a-new-id)): claim `tid_<N>_e` from the shared id counter (`TICKET_ID_COUNTER_URL`, read when the manager is built; empty turns it off). On any counter failure `create` still succeeds with a random `tid_` id and raises `process.emitWarning(message, TICKET_ID_COUNTER_WARNING_TYPE)` (stderr by default; route it with `process.on("warning")`). **`create` BLOCKS the event loop while it claims: up to 8 s (the request timeout), 9 s at most.** The claim runs the `curl` on PATH; without `curl`, every id is random, with that warning. Pass `() => TicketId.generate()` for random ids with no network, or set `TICKET_ID_COUNTER_URL=` in tests. |
| `defaultAssignee?: () => string` | `git config user.name`, or `""` (which omits the line). |

```typescript
import { FileTicketManager, FixedClock } from "note-ticket";

const manager = FileTicketManager.forDirectory(tmpDir, {
    clock: new FixedClock("2026-01-01T00:00:00Z"),
    newTicketId: () => "tid_test_e",
});
```

## `TicketManager`

| Method | Returns | Notes |
|---|---|---|
| `ticketsDir` | `string` | The directory this manager operates on. |
| `list()` | `readonly Ticket[]` | Every ticket, byte-wise path order — the order `ticket ls` / `query` use. |
| `get(id)` | `Ticket` | Partial ids allowed; see **Id resolution**. |
| `create(input)` | `Ticket` | Writes a new file at the TOP level of the tickets dir. |
| `setStatus(id, status)` | `Ticket` | Restamps `status_updated_iso` (even when the status is unchanged), and `closed_iso` (which exists exactly while the ticket is closed: `closed` or one of the store config's `done_statuses` or `dropped_statuses`). Throws `PlainCloseRefusedError` for `closed` on a ticket with a refused tag, `UnknownStatusRefusedError` for an unconfigured status on a ticket with a tag in `known_statuses_only_for_tags`. `queued`: a ticket that is already queued is returned unchanged and not written (its stamp is its place in the queue). |
| `autoCloseEpics()` | `readonly Ticket[]` | Closes every epic whose deps and descendants are all done; see **Epics**. |
| `addNote(id, note)` | `void` | APPENDS a timestamped note under `## Notes`; touches nothing else. |
| `save(ticket)` | `void` | Persists a ticket you edited through the `with…` accessors. |

`FileTicketManager` implements it. Depend on `TicketManager` in your own signatures so a test
double is substitutable.

### Id resolution

Every `id` parameter accepts a **partial** id, with the CLI's rules ([cli.md](cli.md#ids)):
digits alone (`"7"`, `"007"`) name `tid_<digits>_e` EXACTLY, never a substring. Any other text:
an exact match wins, otherwise the id must contain the text as a substring; more than one match
at the winning tier is an error. Surrounding whitespace is trimmed. An empty string matches nothing.
An error's `search` is the normalized search (trimmed; `tid_12_e` for `"12"`), not the raw input.

```typescript
try {
    manager.get(userInput);
} catch (error) {
    if (error instanceof AmbiguousTicketIdError) {
        console.error(`did you mean one of ${error.matchingIds.join(", ")}?`);
    } else if (error instanceof TicketNotFoundError) {
        console.error(`no ticket matches '${error.search}'`);
    }
}
```

### Creating

`NewTicketInput` is `Partial<CreateOptions>` — every field is optional and every omitted one
takes the same default the CLI's `create` uses. **Values are written RAW**, exactly as the CLI
writes its flags: nothing is validated or normalized.

| Field | Default | Notes |
|---|---|---|
| `title` | `"Untitled"` | Also decides the filename (a slug of it, with a numeric suffix on collision). |
| `description` | `""` | Markdown body. Omitted from the file when empty. |
| `design` | `""` | Body section under `## Design`. |
| `acceptance` | `""` | Body section under `## Acceptance Criteria`. |
| `type` | `"task"` | Not validated — `bug`/`feature`/`task`/`epic`/`chore` by convention. |
| `priority` | `"2"` | A STRING, 0 highest … 4 lowest. Not validated. |
| `assignee` | `git config user.name` | `""` omits the line entirely. |
| `leader` | `""` | Who leads the ticket. `""` omits the line. |
| `externalRef` | `""` | Written as the hyphenated `external-ref:` key. |
| `parent` | `""` | May be a PARTIAL id; the full id is stored. Resolved BEFORE anything is written, so an unresolvable parent creates no file. |
| `tags` | `""` | Comma-separated, exactly as typed: `"a,b"` → `tags: [a, b]`. Always written — `""` yields `tags: []`. |

```typescript
const ticket = manager.create({
    title: "Rework the importer",
    description: "Full context for whoever picks this up …",
    type: "feature",
    priority: "1",
    tags: "backend,importer",
    parent: someEpic.id,
});
console.log(ticket.id, ticket.path);
```

`create` applies no store rules. A tool that wants the CLI's behavior does it itself:

```typescript
const rules = TicketStoreRules.forStoreRoot(storeRoot);
const missing = rules.missingOnCreate(tags, new Map([["leader", leader]]));   // refuse when not undefined
const id = await CounterTicketIdSource.nextAsync(process.env, post, warn);    // no blocking, no curl
const manager = FileTicketManager.forDirectory(ticketsDir, { newTicketId: () => id });
TicketCommit.after(rules, manager.create(input), "create", { lockRetryMs: 2000 }); // commit_ticket_changes
```

`post` is an `AsyncHttpPost`; use `nextAsync` in a host that must not block, such as an Obsidian
plugin, or that has no `curl`. `TicketCommit.after` blocks while git runs and never throws git's
failure: read its `kind`.

### Status

```typescript
import { TICKET_STATUS_CLOSED, VALID_TICKET_STATUSES } from "note-ticket";

manager.setStatus(id, TICKET_STATUS_CLOSED);   // or the literal "closed"
```

`TicketStatus` is the compile-time union of the built-in statuses this tool writes plus a
branded `CustomTicketStatus`, so a typo is a type error. A custom status name (`p2`, `backlog`) is
built with `CustomTicketStatusParser.of("p2")`, which throws `InvalidTicketStatusError` unless the
text is letters, digits, `_` and `-`, starting with a letter or digit, and `TicketStatusLookalikeError`
when it is within 1 edit of a built-in status, ignoring case (`queud`). `queued` means handed off: it starts at its turn, once its deps are closed. A custom status is never
`ready`/`blocked`, and — like `punted` — still blocks tickets that depend on it. It deliberately does NOT describe what is on disk: frontmatter is hand-editable, so
`Ticket.status` is plain `string` (it may hold the legacy `done`, or a typo). `VALID_TICKET_STATUSES`
is the runtime list, for validating text you got from a user.

### Epics

A ticket with `type: "epic"` tracks other tickets instead of being work itself.
`autoCloseEpics()` closes every epic whose dependencies and descendants (by `parent`, at any
depth) are **all** done and returns them in their closed form; nothing else in the API ever closes an epic, so the statement "this
body of work is finished" is only made when your app asks for it.

```typescript
for (const epic of manager.autoCloseEpics()) {
    console.log(`closed ${epic.id} — ${epic.title}`);
}
```

- An epic with **no** dependencies and **no** children is left alone: it tracks nothing.
- A `punted` epic is left alone; only `open`/`in_progress` epics are candidates.
- The run settles to a **fixed point** — an epic waiting only on other epics the same run
  closes is closed by that run — so an immediate second call returns an empty list.
- Every ticket a run closes carries the same `closed_iso`: one call is one event.
- `DepGraph.ready()` **excludes epics**, so an epic never shows up as actionable work.
  `DepGraph.completedEpics()` is the preview — exactly what a single round would close —
  and `EpicAutoClose.closedEpics(tickets, nowIso, doneStatuses)` is the whole pure computation, for
  previewing a full run without writing anything.
- A dependency counts as closed when its status is `closed` or one of the store config's
  `done_statuses` (see below). A dropped dependency (`dropped_statuses`) does not count: the epic stays open. The same
  statuses apply to descendants.

## `Ticket`

Immutable. Every `with…` method returns a NEW `Ticket` and changes nothing on disk; persist with
`manager.save(...)`.

**Reads** (interpreted values — quotes stripped, arrays split; an array may be inline `[a, b]` or a YAML
block list, as Obsidian's Properties editor writes it):

| Accessor | Type | Notes |
|---|---|---|
| `path` | `string` | The file this ticket was read from, and the file `save` writes back to. |
| `id` | `string` | The stable identity. |
| `title` | `string` | Quotes stripped. |
| `status` | `string` | Raw text; NOT narrowed to `TicketStatus` — see above. |
| `isClosed` / `isFinished` | `boolean` | `closed` / `closed`-or-legacy-`done`. Dependencies block until `isClosed`. |
| `deps` / `links` / `tags` | `readonly string[]` | File order. `deps` is NOT deduplicated — a hand-edited file may repeat an id. |
| `queuedBehind` | `readonly string[]` | Ids this ticket comes after in the queue; see **`TicketQueue`**. |
| `replaces` / `replacedBy` | `readonly string[]` | Ids of the old tickets this one replaces / of the new ones that replace it. Empty when absent. What THIS file says: a hand edit can miss a side. |
| `statusUpdatedIso` | `string` | When the status was last set; `""` when absent. |
| `priority` | `string` | Defaults to `"2"` when the field is absent. |
| `type` / `isEpic` | `string` / `boolean` | Raw text (`""` when absent); `isEpic` is `type === "epic"`. |
| `assignee` / `leader` / `parent` | `string` | `""` when absent. |
| `body` | `string` | Markdown after the closing `---`. |
| `frontmatter` | `Frontmatter` | The whole block, for fields with no named accessor. |
| `toJsonRecord()` / `toJsonText()` | record / string | Exactly what `ticket query` emits per ticket (fields in file order, then `full_path`). |

**Writes** — the escape hatch for field-level edits the `TicketManager` interface has no
dedicated method for. They take **RAW** frontmatter text (what goes after `key: `), so a value
that needs quoting or brackets must arrive that way; `withArrayField` does the bracketing for you
and quotes an item that needs YAML quotes (an item that holds a comma is not supported).
Use `TicketField` for the key rather than spelling it out.

```typescript
import { TicketField } from "note-ticket";

const retagged = manager.get(id)
    .withArrayField(TicketField.TAGS, ["backend", "urgent"])   // tags: [backend, urgent]
    .withField(TicketField.PRIORITY, "0")
    .withoutField(TicketField.EXTERNAL_REF);
manager.save(retagged);
```

A key that is NEW to the file is inserted FIRST in the block (this matches what the CLI's
`sed`-era behavior did, and `query`'s JSON key order depends on it). An existing key keeps its
position.

### `deps`, `links`, `replaces`, `replaced_by`

`TicketRelation` holds the rules these fields share, so you do not reimplement them:

```typescript
import { TicketRelation } from "note-ticket";

const ticket = manager.get(id);
const blocked = TicketRelation.DEPENDENCY.withAdded(ticket, otherId);  // undefined if already there
if (blocked !== undefined) {
    manager.save(blocked);
}

const { ticket: linked, addedCount } = TicketRelation.LINK.withAllAdded(ticket, [a, b]);
TicketRelation.DEPENDENCY.withRemoved(ticket, otherId);   // undefined if it was not there
TicketRelation.LINK.idsOf(ticket);                        // readonly string[]
```

Membership and removal are exact ARRAY-ELEMENT matches, so an id that merely occurs as a
substring of a sibling id is never touched. `links` are symmetric by convention — the CLI writes
both sides; if you use `TicketRelation.LINK` directly, so must you. The same holds for
`TicketRelation.REPLACES` (new ticket) and `.REPLACED_BY` (old ticket): `withRemoved` drops the key with its
last id, and the library does not check for loops. `create` has no `replaces` input; the CLI does all of it.

## `DepGraph`

Build one over any set of tickets and ask graph questions. Ids that no ticket carries are
treated as **not closed**, so a dangling dependency keeps blocking. "Closed" means a status
the `DoneStatuses` you pass counts as closed: `closed`, plus the store config's
`done_statuses`. Pass `DoneStatuses.DEFAULT` for a store without a config, `DoneStatuses.NONE` for `closed` alone. A status in the config's
`done_statuses_for_same_leader` counts as closed for `ready`, `blocked` and `blockerIdsOf` only when
both tickets have the same non-empty `leader`; `isClosed` and `completedEpics` ignore it.
A status in `dropped_statuses` (default `closed__dropped`) is closed for `isClosed`, but still blocks: `ready`, `blocked`,
`blockerIdsOf`, `isClosedFor` and `completedEpics` treat such a dependency as not closed.

```typescript
import { DepGraph, TicketStoreRules } from "note-ticket";

const { doneStatuses } = TicketStoreRules.forStoreRoot(storeRoot);  // the dir holding _tickets
const graph = DepGraph.build(manager.list(), doneStatuses);

graph.ready();                  // readonly Ticket[]      open/in_progress NON-EPIC, every dep closed
graph.completedEpics();         // readonly Ticket[]      open/in_progress epics, >=1 dep or child, all deps and descendants done
graph.blocked();                // readonly BlockedTicket[]  { ticket, blockerIds }
graph.blockerIdsOf(id);         // readonly string[]      deps that are not closed
graph.activeDependents(id);     // readonly Ticket[]      what closing `id` would unblock
graph.children(id);             // readonly Ticket[]      tickets whose `parent` is `id`
graph.excludingClosed().cycles();  // readonly DepCycle[]  { pathIds, memberIds }
graph.tree(rootId, { full: false });  // readonly TreeRow[]  { id, depth, prefix, connector }
```

`ready`/`blocked`/`completedEpics` are ordered by priority then id, as the CLI lists them. `tree` returns rows,
not text: render one line as `prefix + connector + <whatever you want to show>`. With
`full: false` each ticket appears once, at its deepest position; `full: true` draws every path.
`tree` returns an empty list for an unknown root.

## `TicketQueue`

The order in which work is processed (rules: [cli.md](cli.md#queue)). Pure and read-only; pass the
whole store, because deps and `queued_behind` are looked up in it.

```typescript
import { TicketQueue } from "note-ticket";

const queue = TicketQueue.build(manager.list(), doneStatuses);
queue.startable();   // readonly Ticket[]      what `ticket next` prints
queue.entries;       // readonly QueueEntry[]  processing order; index + 1 = position
```

`entries` holds every `in_progress` ticket, every `queued` ticket, and every other ticket whose
unclosed deps are all in `entries` (at least one; never an epic, a `punted` or a finished ticket).

| `QueueEntry` field | Value |
|---|---|
| `ticket` | The `Ticket` you passed in. |
| `state` | `"in_progress"`, `"queued"`, or `"blocked"` (also a `queued` ticket with an unclosed dep). |
| `unclosedDepIds` | Deps that are not closed, unknown ids included. `[]` unless `blocked`. |
| `queuedAheadIds` | The nearest queued tickets ahead. Always earlier in `entries`. |

`QueueUpdate` holds the write rule. It is pure; `tickets` is the whole store:

```typescript
// undefined = already queued as asked. behindIds: FULL ids, [] = by priority and queue time.
// Throws QueueCycleError.
const queued = QueueUpdate.queued(ticket, tickets, behindIds, nowIso, doneStatuses);
```

## Errors

| Error | Thrown when | Carries |
|---|---|---|
| `TicketNotFoundError` | No id matched. | `search` |
| `AmbiguousTicketIdError` | Several matched at the winning tier. | `search`, `matchingIds` |
| `MissingTicketIdError` | A `.md` file parsed but has no `id`. | `path` |
| `MissingFrontmatterBlockError` | A `.md` file has no readable frontmatter block (CRLF files land here, and the message says so). | `path` |
| `FileSystemError` | The OS refused a read/write/list (EACCES, EROFS, ENOSPC, …). | `path`, `code` |
| `TicketChangedMeanwhileError` | In a store with `sync_ticket_changes`: the file changed, moved or was deleted since this manager read it. That ticket is not written; `get` it again and redo the change. `autoCloseEpics` keeps the epics it had already closed. | `ticketId`, `path` |
| `PlainCloseRefusedError` | `setStatus(id, "closed")` on a ticket carrying a tag the store config lists in `plain_close_refused_for_tags`. Nothing is written. | `ticketId`, `tag`, `allowedStatuses` (the config's `done_statuses`, then `dropped_statuses`; empty without `done_statuses`) |
| `UnknownStatusRefusedError` | `setStatus` to a status that is neither built in nor configured, on a ticket carrying a tag in `known_statuses_only_for_tags`. Nothing is written. | `ticketId`, `tag`, `status`, `allowedStatuses` |
| `QueueCycleError` | `QueueUpdate.queued` would put a ticket behind itself. | `ticketId`, `pathIds` |
| `TicketConfigError` | A config is not a JSON object, holds a key of the wrong type, or names a `tickets_repo` that is missing (`forRepository`, `TicketsDirectory.resolve`). | `configPath` |

`MissingTicketIdError` and `MissingFrontmatterBlockError` share the abstract base
`CorruptTicketFileError` — catch that to handle "this repo has a broken ticket file" as one case.
They are thrown by anything that READS tickets, `list()` included: every `.md` file under the
tickets directory is expected to be a ticket, so one that is not is a corrupt repo rather than a
file to skip silently.

`FileSystemError` names the path the USER knows (the ticket, not the scratch file writes go
through). A failure with no errno is rethrown untouched, so a defect keeps its stack trace.

## Lower-level exports

Reach for these when `TicketManager` is not enough:

| Symbol | Use |
|---|---|
| `TicketsDirectory.resolve(cwd?)` | The CLI's directory resolution as data: `{ kind: "resolved", path, sharedStoreConfig?, redirect? }` (`sharedStoreConfig`: the config file that chose `path`, absent when the git root did; `redirect`: the config whose `tickets_repo` chose it) or `{ kind: "no-git-repo" }` (no shared-store config and no git repo). |
| `TicketStore` | Discovery/load/save over one directory: `collectFiles`, `load`, `loadAll`, `loadRecent`, `save`, `appendTo`. `collectFiles` is the single source of truth for "what is a ticket file". |
| `IdResolver` / `IdCandidate` / `IdResolution` | Id resolution as DATA (`resolved` / `not-found` / `ambiguous`) instead of thrown errors — useful for building your own message. |
| `TicketId.generate()` | A fresh random `tid_<14 chars of [a-z0-9], at least one letter>_e` (no network). |
| `TicketId.ofCounter(n)` | `tid_<n>_e`, the id for a claimed counter number. |
| `EpicAutoClose.closedEpics(tickets, nowIso)` | The whole auto-close run as a PURE function: the epics it would close, already stamped. Save them yourself, or just show them. |
| `TICKET_TYPE_EPIC` | The `type` value that makes a ticket an epic — the one type that changes behavior. |
| `Frontmatter`, `FrontmatterValue`, `TicketDocument`, `FrontmatterEntry`, `FrontmatterJsonValue` | The frontmatter layer `Ticket.frontmatter` / `Ticket.document` hand back. `get`/`entries` values are RAW (`""` for a YAML block list; read it with `getArray`); `FrontmatterValue` interprets them. |
| `Clock`, `SystemClock`, `FixedClock` | The timestamp source, injectable through `FileTicketManagerOptions`. |

## Guarantees and gotchas

- **Byte-identical to the CLI.** Same core code, same file layout, same key order.
- **Raw values.** `priority`, `type` and `tags` are not validated or normalized — what you pass
  is what lands in the file.
- **Writes are atomic per file** (write-then-rename), but there is **no cross-file locking**:
  last write wins, exactly as with the CLI. In a store with `sync_ticket_changes`, `save` compares the
  file with what this manager last read or wrote and throws `TicketChangedMeanwhileError` when it differs.
  WARNING: it cannot tell that YOUR `Ticket` is older than the manager's last read (e.g. a `list()` since),
  so `get` a ticket right before you change and `save` it. `addNote` appends in place instead, so a symlinked
  ticket file stays a symlink.
- **LF only.** CRLF ticket files are unsupported and fail to load; see the error table.
- **Ordering is contractual.** `list()` is byte-wise path order.
- **New tickets always land at the top level** of the tickets directory. Move files afterwards
  if you want subfolders — identity is the `id`, not the path.
