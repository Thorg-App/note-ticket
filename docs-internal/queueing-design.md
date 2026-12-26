# Queueing as a first-class concept: design

**Queued = handed off: starts at its turn, once its deps are closed.** Waiting for another ticket's work is `deps`.
The order is computed at read time from three facts on disk: `status: queued`, `queued_behind: [ids]` (optional), and when it was queued. Most tickets need no `queued_behind`. No command ever writes more than one ticket file.

## Facts checked (live store, 2026-12-21)

- 17 tickets are `queued`, none has `queued_behind`. By the CLI's `done_statuses`, **12** have an unclosed dep, not 5.
- 7 of those 12 are legitimately queued: their deps are `closed__merged-leader-master` with the same leader. The honk spin-up guard counts that as done (`_honk.agent.task.dep_is_done_for_leader`), the CLI does not. The board says "only the walk slot holds them". 5 really wait on deps.
- The CLI ignores unknown config keys, and accepts any custom status today. Both make a safe rollout order possible (Decision 8).
- `ticket` is a shell function that runs `${MY_ENV}/submodules/note-ticket/ticket`: a merge there is live at once.
- 733 `open` tickets have no unclosed dep. `open` is backlog, so `next` MUST NOT offer it.
- The order algorithm below was prototyped: the sketch, the examples, 3000 random stores (same order for any input order, no queued ticket dropped, no deadlock) and the live store (27 entries).

## Decisions

### 1. Release: a ticket ahead holds you only while it is itself waiting in the queue
When it starts, its turn is over and yours comes. `next` lists what may start; the caller takes one per free slot.
- WHY: the sketch has 1 and 2 in progress together (capacity 2). The CLI does not know the capacity.
- Rejected: release on close. Every chain becomes serial. "After X is finished" is `dep`.

### 2. Leaving the queue
- **Read rule:** walk `queued_behind` from a ticket. A queued ticket on the way holds you (stop there). A ticket that is not queued holds nothing, but the walk goes on through ITS `queued_behind`. An unknown id holds nothing.
- **Write rule (only the ticket's own file):**

| Event on ticket B | `queued_behind` of B | Effect on C, queued behind B |
| --- | --- | --- |
| `queue B --behind A` (B queued or not) | replaced by `[A]` | none |
| `queue B` / `status B queued`, B not queued | removed: B joins by priority and time | C waits for B again |
| the same, B already queued | unchanged, no write | none |
| start, close, any done status | removed | C is released |
| `dep B Y`, Y not closed (B stays `queued`) | kept | C stays behind A, through B |
| `reopen`, `status B open`, `punted`, custom status | kept | C stays behind A, through B |
| B's file deleted, or hand edits | - | read rule; at worst C is released early |

- **No cycles from the CLI:** only `--behind` can make one. It is refused when the target already is behind the ticket (following `queued_behind` through every status).
- Two parallel writers or a hand edit can still make one. The reader breaks it: the first-ranked member of the cycle is released. Nothing hangs or disappears.
- Rejected: resplice the tickets behind B when it leaves. Multi-file writes, commits and races, and hand edits skip it.

### 3. Several queues: derived, not named
- **One line for the store.** Tickets without `queued_behind` form the common line, ordered by priority, then longest queued (`status_updated_iso`; missing = first), then id. `queued_behind` adds hard order inside it. A separate queue is a chain: its head and the common line are independent.
- **Join at the end:** `ticket queue <id>`. No scan and no race: the time stamp is the position (within its priority).
- **Queue per resource:** filter by a field that already exists: `ticket next --walk=heavy`, `ticket next --leader=X`.
- **`next` with several queues:** every ticket that may start, best first, one row each. One slot: take the first row.
- WHY priority first: `ready` sorts so, and raising a ticket then needs no "front of the queue" command.
- Rejected: a `queue: <name>` field. A second concept to keep in step; nobody has two resources in one store today.

### 4. A queued ticket MAY have an unclosed dependency

No write rule looks at deps; the reader does.

| Path | Behavior |
| --- | --- |
| `queue X`, `status X queued`, library `setStatus(X, "queued")` | Queued. The CLI adds `Waits on: <id> [<status>], ...` |
| `dep X Y` on a queued X | Dep written, X stays `queued` |
| `promote --to queued` | Refused: `promote` is for finished work |
| A dep of a queued X is reopened, `edit`, hand edits, library `save` | Same reader rule |

- **Reader rule:** `status: queued` with an unclosed dep = `blocked`: `next` never prints it, `queued` prints it with the dep after `<-`, and it does not hold the tickets behind it. When the last dep closes, X is at its place, with no write to X.
- **Board:** the `status` value `queued:blocked` selects these tickets. WHY not a new `board` key: a bad `board` makes every command of an older CLI fail; an unknown `status` value only finds no match.
- **Accepted:** X gains waiting time while it is blocked. `queue X` and then `dep X Y` leaves a moment in which X can start: set deps first.
- **Needed so that "closed" is right in the honk store:** config key `done_statuses_for_same_leader`, default `["closed__merged-leader-master"]`, so no store has to set it. A dep in such a status counts as closed for a ticket with the same non-empty `leader` (a built-in optional field). It applies to `ready`, `blocked`, `show`, `queue`, `queued`, `next`. NOT to `auto-close-epics`. The statuses follow the `done_statuses` rules and MUST NOT also be listed there.
- **`commit_ticket_changes`:** `queue` commits; `dep`/`undep` do not (existing gap; separate ticket).
- Rejected (was the first design): refuse to queue a ticket with an unclosed dep, and let `dep` set it back to `open`. "Handed off" then needed a second status, `waiting_on_deps`, and someone had to queue the ticket again when its deps closed.

### 5. CLI
Three commands: `queue` (write; a status wrapper like `start`), `next`, `queued` (lists, like `ready`/`blocked`). No `unqueue`: `start`, `reopen` or any other status leaves the queue.

```
$ ticket queue 7
Updated tid_7_e -> queued
$ ticket queue 7 --behind 5 6
Updated tid_7_e -> queued, behind [tid_5_e, tid_6_e]
Note: tid_6_e is in_progress, not queued, so it does not hold tid_7_e back
$ ticket queue 7                                       # exit 0, no write, no commit
Already queued: tid_7_e, behind [tid_5_e, tid_6_e]
$ ticket next                                          # the `ready` row
tid_5_e [P2][queued] - Title
$ ticket queued                                        # the `blocked` row; no `<-` = may start now
tid_5_e [P2][queued] - Title
tid_7_e [P2][queued] - Title <- [tid_5_e]
$ ticket dep 7 4                                       # tid_4_e is open; tid_7_e stays queued
Added dependency: tid_7_e -> tid_4_e
$ ticket queue 8                                       # tid_8_e depends on tid_4_e
Updated tid_8_e -> queued
Waits on: tid_4_e [open]
```
`status X queued` prints the same as `queue X`. `next` and `queued` print nothing and exit 0 when empty; they take `-a`, `-T`, `--<field>`, applied to the RESULT (as `ready`).

Errors (stderr, exit 1, nothing written):
```
Usage: ticket queue <id> [--behind <id> [<id>...]]
Usage: ticket queued [-a X] [-T X]   (to queue a ticket: ticket queue <id>)          # `queued` with a positional argument
Error: cannot queue tid_2_e behind tid_6_e: tid_6_e is already behind it (tid_6_e -> tid_4_e -> tid_2_e). Move tid_4_e first: ticket queue tid_4_e --behind <other id>, or ticket reopen tid_4_e, then ticket queue tid_4_e
Error: cannot queue tid_2_e behind itself
Error: promote cannot set queued: it moves finished work. Use: ticket queue <id>
```
Exit 3 as for `status` (saved, not committed). Check order: ids, self, cycle, "already queued".
Also `ticket set <id> priority <0-4>` (new settable field; other values are refused): how a queued ticket is raised.

Help texts: `src/cli/commands/help.ts`.

### 6. Library
New `src/core/ticket-queue.ts` (read) and `src/core/queue-update.ts` (write rules), both pure and exported.
```ts
export type QueueEntryState = "in_progress" | "queued" | "blocked";
export interface QueueEntry {
    readonly ticket: Ticket;
    readonly state: QueueEntryState;
    readonly unclosedDepIds: readonly string[];   // [] unless blocked
    readonly queuedAheadIds: readonly string[];   // nearest queued tickets ahead; always earlier in `entries`
}
export class TicketQueue {
    static build(tickets: readonly Ticket[], doneStatuses: DoneStatuses): TicketQueue;
    readonly entries: readonly QueueEntry[];      // processing order; index + 1 = position
    startable(): readonly Ticket[];               // state queued and queuedAheadIds empty
}
```
- `QueueUpdate.queued(...)` returns the changed ticket, or undefined for "already queued"; throws `QueueCycleError`. `main.ts` adopts the error, as it does `CorruptTicketFileError`.
- `StatusUpdate.applied` removes `queued_behind` for `queued`, `in_progress` and done statuses. A move of an already queued ticket (`--behind`) does not restamp: it keeps its waiting time.
- `DoneStatuses` gains the same-leader list and `countsAsClosedFor(dependent, dependency)`. `DepGraph.ready`/`blockerIdsOf` use it; `completedEpics` stays strict.
- `Ticket.queuedBehind`, `Ticket.statusUpdatedIso`, `TicketField.QUEUED_BEHIND` (also in `RESERVED_FIELD_NAMES`).
- The plugin passes the library's own `Ticket`: its parser already makes one; keep it as `TicketRecord.source`. Rejected: a second structural input type, because it would only repeat `Ticket`.
- No `queue()` on `TicketManager`: no consumer.

**Members of `entries`:** every `in_progress` ticket; every `queued` ticket; and every ticket whose unclosed deps are ALL members (repeat until nothing is added), unless it is an epic, `punted`, legacy `done`, or in a done or same-leader-done status.

**Order:** `in_progress` first (longest first, then id). Then repeat: take the best (priority, `status_updated_iso`, id) ticket whose holders are all placed. Holders = its unclosed deps + its queued tickets ahead.
- A ticket with a dep that is not a member comes only when no other can be placed.
- Nothing can be placed = a cycle: from the best remaining ticket follow its best unplaced holder until an id repeats; place the best member of that loop.
- Afterwards drop from `queuedAheadIds` every id placed later. Deps are never dropped.

### 7. Plugin: Queue mode
- **Third mode** `queue` in `GraphMode` and `ModeToggle` ("Queue", tooltip "Show running and queued tickets in processing order").
- **Shows** all `entries`: running, queued, and tickets that wait only on those (the sketch's ticket 5). Live: 6 + 17 + 4.
- **Layout, as in the sketch:** columns of 4 (`QUEUE_COLUMN_SIZE`). Position 1 is bottom right, a column fills upward, the next column is to the left and starts at the bottom again. Equal column widths; each row is as tall as its tallest card. New `src/core/graph/QueueLayout.ts`. Rejected: alternating direction, because it contradicts the sketch (5 is beside 1, not beside 4).
- **One snake for all queues.** Order is the message, and the 17 loose tickets are one line by rule 3. Chains show as edges. Rejected: one snake per chain (17 snakes today).
- **Card:** the normal ticket card plus its position (`#5`) in the top row. `queued` gets its own status color (cyan) in `TicketStatus`, between `open` and `in_progress`.
- **Edges:** `depends-on` for unclosed deps in the line, and the new kind `queued-behind` (dashed, muted, arrow to the ticket ahead) from `queuedAheadIds`. No parent or link edges. The legend shows these two in this mode. Both run from the waiting card down to the one ahead, so inside a column they are short and straight. Focus and Filter modes do not use `queued_behind`.
- **Header:** `6 in progress · 17 queued · 4 waiting on deps`. "queued" counts tickets with that status, also those that wait on deps; the third number counts the rest.
- **Empty:** "Nothing is running or queued. Queue a ticket: ticket queue <id>".
- **Cap:** the first 150 in order; notice "Showing 150 of N tickets - the first in processing order".
- **Settings:** no filter, no depth, no status filter in this mode. Heat map, full titles and zen mode work as usual. CTH notes do not show: they would break the grid (gap, by choice).
- **First view:** the first 8 cards (two columns). `initialFitIds` and `structureKey` need the mode: Filter and Queue both have no focus.
- **Done statuses:** the plugin does not read the store config today. Add `doneStatuses(folder)` to `TicketFileSource`: `TicketStoreRules.forStoreRoot(dirname(realPath(folder)))`. Read on every full load; a broken config = a diagnostic and `DoneStatuses.NONE`. A config edit needs "Reload tickets".

### 8. Agents' rules

They live with the agent team, not in this repo. The tool knows no role.

## Worked examples (tests)

Notation: `X q` queued, `ip` in progress, `<A` queued_behind A, `dep A`. Same priority; queued in the order written.

1. **Sketch:** 1 ip, 2 ip, 3 q, 4 q <3, 5 open <3 dep 4, 6 q, 7 q, 8 q -> order 1 2 3 4 5 6 7 8; next = 3, 6, 7, 8. Cells: 1 bottom right, 4 top right, 5 bottom left, 8 top left.
2. **Common line:** a q P2, b q P2, c q P1, no `queued_behind` -> next = c, a, b.
3. **Capacity over 1:** a q, b q <a. Start a -> next = b while a still runs.
4. **Blocked by dep:** a q, b q <a, c q <b. `dep b y` (y open) -> b stays `queued`, keeps `[a]`, is blocked; c is held by a; next = a. Exit 0, one file written.
5. **Comes back:** then y closes -> b's file unchanged; next = a; b is held by a, c by b.
6. **Cycle refused:** c q <b, b q. `queue b --behind c` -> exit 1, both files unchanged.
7. **Cycle on disk:** a q <b, b q <a, c q P0 <a, d q -> order d a c b; next = d, a.
8. **Dep reopened:** x closed, a q dep x, b q <a. `reopen x` -> a's file unchanged; next = b; `queued` prints b, then `a ... <- [x]`. Close x -> next = a; b is held by a again.
9. **Same leader:** d `closed__merged-leader-master` leader L; t dep d. t queued is in `next` with leader L; with another or no leader: blocked.
10. **Unknown ids:** c q <ghost -> next = c. e q dep ghost -> never in next, last in `queued`, `<- [ghost]`.

## Double-check by the human

1. **Release on start, not on close** (Decision 1).
2. **Priority beats queue time** among tickets without `--behind` (Decision 3). Alternative: pure first-in, first-out.
3. **New config key** for "done for the same leader" (Decision 4): beyond the ask, but 7 of 17 live tickets are blocked wrongly without the rule.
