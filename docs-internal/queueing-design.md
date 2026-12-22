# Queueing as a first-class concept: design

**Queued = ready to start, waits only for a free slot (agent, machine).** Waiting for another ticket's work is `deps`.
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
| `dep B Y`, Y not closed (B becomes `open`) | kept | C stays behind A, through B |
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

### 4. The invariant: a queued ticket has no unclosed dependency

| Path | Behavior |
| --- | --- |
| `queue X`, `status X queued`, library `setStatus(X, "queued")` | Refused, nothing written, exit 1 (library: throws `UnclosedDepsError`) |
| `dep X Y` on a queued X | Dep written. If X then has any unclosed dep: status `open`, same write, a line says so |
| `create` | Cannot break it (always `open`, no deps). No change |
| `promote --to queued` | Refused: `promote` is for finished work |
| A dep of a queued X is reopened | No write to X. The reader treats X as waiting on deps. X is back at its place when the dep closes |
| `edit`, hand edits, library `save`, today's 5 tickets | Same reader rule. No migration needed |

- **Reader rule:** `status: queued` with an unclosed dep = waiting on deps: `next` never prints it, `queued` prints it with the dep after `<-`, and it does not hold the tickets behind it.
- **Needed so that the invariant is right in the honk store:** config key `done_statuses_for_same_leader`, default `["closed__merged-leader-master"]`, so no store has to set it. A dep in such a status counts as closed for a ticket with the same non-empty `leader` (a built-in optional field). It applies to `ready`, `blocked`, `show`, `queue`, `queued`, `next`. NOT to `auto-close-epics`. The statuses follow the `done_statuses` rules and MUST NOT also be listed there. Without this rule 7 of 17 live tickets would be refused wrongly.
- **`commit_ticket_changes`:** `queue` commits. `dep` commits only when it changed the status (action `dep`), because status changes are always committed. A plain `dep`/`undep` still does not commit (existing gap; separate ticket).
- Rejected: queue X again automatically when its last dep closes. Closing would write other files, and X would need a hidden "wants back" mark. The `dep` output prints the command instead.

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
$ ticket dep 7 4                                       # tid_4_e is open
Added dependency: tid_7_e -> tid_4_e
Updated tid_7_e -> open: a queued ticket cannot wait on a dependency. When tid_4_e closes: ticket queue tid_7_e --behind tid_5_e tid_6_e
```
The last hint has `--behind ...` only when `queued_behind` is not empty, and names every unclosed dep. `status X queued` prints the same as `queue X`. `next` and `queued` print nothing and exit 0 when empty; they take `-a`, `-T`, `--<field>`, applied to the RESULT (as `ready`).

Errors (stderr, exit 1, nothing written):
```
Usage: ticket queue <id> [--behind <id> [<id>...]]
Usage: ticket queued [-a X] [-T X]   (to queue a ticket: ticket queue <id>)          # `queued` with a positional argument
Error: cannot queue tid_7_e: it waits on tickets that are not closed: tid_4_e [open], tid_9_e [not found]. Queue it when they close, or drop a dependency: ticket undep tid_7_e tid_4_e
Error: cannot queue tid_2_e behind tid_6_e: tid_6_e is already behind it (tid_6_e -> tid_4_e -> tid_2_e). Move tid_4_e first: ticket queue tid_4_e --behind <other id>, or ticket reopen tid_4_e, then ticket queue tid_4_e
Error: cannot queue tid_2_e behind itself
Error: promote cannot set queued: it moves finished work. Use: ticket queue <id>
```
When the ticket to move in the cycle error itself has an unclosed dep, the advice is to remove its `queued_behind` line (`queue` would refuse it).
Exit 3 as for `status` (saved, not committed). Check order: ids, self, deps, cycle, "already queued".
Also `ticket set <id> priority <0-4>` (new settable field; other values are refused): how a queued ticket is raised.

**Short help.** Change the `status` text to `queued: see queue; in_progress: worked on now`. After `dep` add:
```
  queue <id> [--behind <id>...]
                            Set status to queued: ready to start, waits only for a free slot (agent, machine).
                            Refused while a dep is not closed. --behind: its turn comes once those tickets
                            have STARTED (dep: once they are CLOSED). Without it: by priority, longest queued first
  next                      Queued tickets that may start now, best first. A slot is free: start the first
  queued                    All queued tickets in processing order; ` <- [ids]`: what each still waits for
```
Anatomy, after the `deps:` line: `queued_behind: ids this queued ticket comes after; each holds it only while itself queued.`

**Full help.** Change the `status` text to `queued: waits only for a free slot (see queue). ready/blocked never pick it up.` After `undep` add:
```
  queue <id> [--behind <id> [id...]]  Set status to queued: ready to start, waits only for a free slot. Refused
                           while a dep is not closed; `dep` on a queued ticket sets it back to open.
                           --behind replaces queued_behind: <id> may start once those tickets have started
                           (or left the queue; a ticket they were behind then holds it). Not a dependency
  next [-a X] [-T X]       List queued tickets that may start now: deps closed, nothing queued ahead. By
                           priority, then longest queued. The CLI does not know how many slots are free
  queued [-a X] [-T X]     List all queued tickets in processing order, <- [what each still waits for]
```
Also in the full help: `set <id> priority <0-4>`, `next|queued` in the `--<field>` filter list, and the new config key. `docs/cli.md`, `docs/npm-library.md` and CHANGELOG follow.

### 6. Library
New `src/core/ticket-queue.ts` (read) and `src/core/queue-update.ts` (write rules), both pure and exported.
```ts
export type QueueEntryState = "in_progress" | "queued" | "waiting_on_deps";
export interface QueueEntry {
    readonly ticket: Ticket;
    readonly state: QueueEntryState;
    readonly unclosedDepIds: readonly string[];   // [] unless waiting_on_deps
    readonly queuedAheadIds: readonly string[];   // nearest queued tickets ahead; always earlier in `entries`
}
export class TicketQueue {
    static build(tickets: readonly Ticket[], doneStatuses: DoneStatuses): TicketQueue;
    readonly entries: readonly QueueEntry[];      // processing order; index + 1 = position
    startable(): readonly Ticket[];               // state queued and queuedAheadIds empty
}
```
- `QueueUpdate.queued(...)` returns the changed ticket, or undefined for "already queued"; throws `UnclosedDepsError` / `QueueCycleError`. `QueueUpdate.dependencyAdded(...)`. `main.ts` adopts the errors, as it does `CorruptTicketFileError`.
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

### 8. Agents' rules: two steps, neither inside the library or plugin change

**Step A, BEFORE the library merge (works with today's CLI too):**
1. Store config: nothing to add, `closed__merged-leader-master` is the CLI's default for `done_statuses_for_same_leader`.
2. New custom status `waiting_on_deps` = handed off, waits on deps. It keeps the "handed off" signal that `open` would lose; that signal catches stalls like the one of 2026-12-20/21.
   - `leader.md`, `WORK_QUEUED`: with `deps=` -> `ticket status <id> waiting_on_deps`; with `walk=` -> `ticket status <id> queued`. After `ticket dep` on a queued task: `waiting_on_deps` again.
   - `coordinator.md`: deps done but the walk hold applies -> `ticket status <id> queued`. `overall.md`: add it to the status list.
3. Scripts, with tests and `help.md`: treat `waiting_on_deps` like `queued` in `_honk.agent.task.stuck_lines_of` (the dependents filter and the `queued_deps_done` case), in `_honk.agent.watchdog.idle_leader_lines`, and in the guard's "stays queued" text. Without this, both checks miss every task that waits on deps.
4. Running agents have the old rules in context: one message to `coordinator` and the leaders at the library merge.

**Risk of the refusal:** a leader with old rules gets an error that says what to do, and the ticket keeps its old status. The board still holds the task. Low.

**Step B, follow-up ticket after the merge:** the order of tasks held for a walk slot moves to tickets.
- Coordinator: hold -> `ticket queue <id>`; slot free -> the first row of `ticket next`; `position=[N]` = its line in `ticket queued`; raise -> `ticket set <id> priority <N>`. Leaders give their own order with `--behind`.
- The board drops "Held for a walk slot, in order". It **keeps** what is not a ticket fact: waits on an event ("until router release"), "Never start", waiting merge mechanics, the merge slot, reasons. `runner_queue.md` (runs, not tickets) stays.
- **Watchdog, in the same commit:** today `idle_leader_with_open_work` flags a `queued` task that the board does not name, so it would flag every one. Stop counting `queued` there; add `queue_startable=[ids]` when `ticket next` is not empty and `walk_capacity.hold` says no.
- WHY not now: it changes the coordinator's core loop and a watchdog check. It should come after the CLI has run live.

## Worked examples (tests)

Notation: `X q` queued, `ip` in progress, `<A` queued_behind A, `dep A`. Same priority; queued in the order written.

1. **Sketch:** 1 ip, 2 ip, 3 q, 4 q <3, 5 open <3 dep 4, 6 q, 7 q, 8 q -> order 1 2 3 4 5 6 7 8; next = 3, 6, 7, 8. Cells: 1 bottom right, 4 top right, 5 bottom left, 8 top left.
2. **Common line:** a q P2, b q P2, c q P1, no `queued_behind` -> next = c, a, b.
3. **Capacity over 1:** a q, b q <a. Start a -> next = b while a still runs.
4. **Leaves by dep:** a q, b q <a, c q <b. `dep b y` (y open) -> b is `open`, keeps `[a]`; c is held by a; next = a. Exit 0, one file written.
5. **Comes back:** then y closes, `queue b` -> `queued_behind` removed; next = a, b; c is held by b. No cycle.
6. **Cycle refused:** c q <b, b q. `queue b --behind c` -> exit 1, both files unchanged.
7. **Cycle on disk:** a q <b, b q <a, c q P0 <a, d q -> order d a c b; next = d, a.
8. **Dep reopened:** x closed, a q dep x, b q <a. `reopen x` -> a's file unchanged; next = b; `queued` prints b, then `a ... <- [x]`. Close x -> next = a; b is held by a again.
9. **Same leader:** d `closed__merged-leader-master` leader L; t dep d. `queue t` works with leader L; with another or no leader: refused.
10. **Unknown ids:** c q <ghost -> next = c. e q dep ghost -> never in next, last in `queued`, `<- [ghost]`.

## Double-check by the human

1. **Release on start, not on close** (Decision 1).
2. **Priority beats queue time** among tickets without `--behind` (Decision 3). Alternative: pure first-in, first-out.
3. **A ticket put back to `open` by a new dep is not queued again automatically** when the dep closes (Decision 4).
4. **New config key** for "done for the same leader" (Decision 4): beyond the ask, but the invariant is wrong for 7 of 17 live tickets without the rule.
5. **New honk status `waiting_on_deps`**, and moving the order off the board as a follow-up (Decision 8).
