Feature: Queue of tickets that are handed off
  `queued` = handed off: starts at its turn, once its deps are closed. The order is computed at read time from
  the status, `queued_behind` and the time the ticket was queued. A ticket ahead holds the ones
  behind it only while it is itself queued; waiting for another ticket's work is `dep`.

  # Ids are in queueing order, because tickets queued in the same second are ordered by id.
  Background:
    Given a clean tickets directory
    And a ticket exists with ID "que-001" and title "First"
    And a ticket exists with ID "que-002" and title "Second"
    And a ticket exists with ID "que-003" and title "Third"
    And a ticket exists with ID "que-004" and title "Fourth"

  # --- queue ---

  Scenario: queue sets the status and stamps it
    When I run "ticket queue que-001"
    Then the command should succeed
    And the output should be "Updated que-001 -> queued"
    And ticket "que-001" should have status "queued"
    And ticket "que-001" should have a "status_updated_iso" timestamp stamped during this scenario

  Scenario: queue --behind writes queued_behind with full ids
    Given ticket "que-001" has status "queued"
    And ticket "que-002" has status "queued"
    When I run "ticket queue que-003 --behind e-001 e-002"
    Then the output should be "Updated que-003 -> queued, behind [que-001, que-002]"
    And ticket "que-003" should have field "queued_behind" with value "[que-001, que-002]"

  Scenario: queue --behind a ticket that is not queued says that it does not hold
    Given ticket "que-001" has status "in_progress"
    When I run "ticket queue que-002 --behind que-001"
    Then the command should succeed
    And the output line 2 should contain "Note: que-001 is in_progress, not queued, so it does not hold que-002 back"

  Scenario: queueing a queued ticket again writes nothing
    Given ticket "que-002" has status "queued"
    And ticket "que-002" has frontmatter line "queued_behind: [que-001]"
    And I remember the file of ticket "que-002"
    When I run "ticket queue que-002"
    Then the command should succeed
    And the output should be "Already queued: que-002, behind [que-001]"
    And the file of ticket "que-002" should be unchanged

  Scenario: status queued on a queued ticket does the same as queue
    Given ticket "que-001" has status "queued"
    And I remember the file of ticket "que-001"
    When I run "ticket status que-001 queued"
    Then the output should be "Already queued: que-001"
    And the file of ticket "que-001" should be unchanged

  Scenario: queue --behind on a queued ticket moves it and keeps its waiting time
    Given ticket "que-001" has status "queued"
    And ticket "que-002" has status "queued"
    When I run "ticket queue que-002 --behind que-001"
    Then ticket "que-002" should have field "queued_behind" with value "[que-001]"
    And ticket "que-002" should have field "status_updated_iso" with value "2024-01-01T00:00:00Z"

  Scenario Outline: Starting or closing a ticket removes its queued_behind
    When I run "ticket queue que-001"
    And I run "ticket queue que-002 --behind que-001"
    And I run "ticket <command> que-002"
    Then ticket "que-002" should not have field "queued_behind"

    Examples:
      | command |
      | start   |
      | close   |

  Scenario: Reopening a queued ticket keeps its queued_behind
    When I run "ticket queue que-001"
    And I run "ticket queue que-002 --behind que-001"
    And I run "ticket reopen que-002"
    Then ticket "que-002" should have field "queued_behind" with value "[que-001]"

  Scenario Outline: <command> on a ticket with an unclosed dep queues it and names each dep
    Given ticket "que-001" depends on "que-002"
    And ticket "que-001" depends on "ghost"
    When I run "ticket <command>"
    Then the command should succeed
    And the output line 1 should contain "Updated que-001 -> queued"
    And the output line 2 should contain "Waits on: que-002 [open], ghost [not found]"
    And ticket "que-001" should have status "queued"

    Examples:
      | command               |
      | queue que-001         |
      | status que-001 queued |

  Scenario: queue on an already queued ticket still names its unclosed dep
    Given ticket "que-001" has status "queued"
    And ticket "que-001" depends on "que-002"
    When I run "ticket queue que-001"
    Then the output line 1 should contain "Already queued: que-001"
    And the output line 2 should contain "Waits on: que-002 [open]"

  Scenario: next does not offer a ticket queued with an unclosed dep
    Given ticket "que-001" depends on "que-002"
    When I run "ticket queue que-001"
    And I run "ticket next"
    Then the output should be empty

  Scenario: Closing the last dep makes a queued ticket start next, without a write to its file
    Given ticket "que-001" has status "queued"
    And ticket "que-001" depends on "que-002"
    And I remember the file of ticket "que-001"
    When I run "ticket close que-002"
    And I run "ticket next"
    Then the output should be "que-001  [P2][queued] - First"
    And the file of ticket "que-001" should be unchanged

  # --- queue: refusals (nothing written) ---

  Scenario: queue behind a ticket that is already behind it is refused with the path
    Given ticket "que-002" has frontmatter line "queued_behind: [que-001]"
    And ticket "que-003" has status "queued"
    And ticket "que-003" has frontmatter line "queued_behind: [que-002]"
    And I remember the file of ticket "que-001"
    When I run "ticket queue que-001 --behind que-003"
    Then the exit code should be 1
    And stderr should contain "Error: cannot queue que-001 behind que-003: que-003 is already behind it (que-003 -> que-002 -> que-001). Move que-002 first: ticket queue que-002 --behind <other id>, or ticket reopen que-002, then ticket queue que-002"
    And the file of ticket "que-001" should be unchanged

  Scenario: queue behind itself is refused
    When I run "ticket queue que-001 --behind que-001"
    Then the exit code should be 1
    And stderr should contain "Error: cannot queue que-001 behind itself"

  Scenario: queue behind an unknown ticket is refused
    When I run "ticket queue que-001 --behind ghost"
    Then the command should fail
    And stderr should contain "Error: ticket 'ghost' not found"
    And ticket "que-001" should have status "open"

  Scenario Outline: queue with wrong arguments prints its usage
    When I run "ticket <command>"
    Then the exit code should be 1
    And stderr should contain "Usage: ticket queue <id> [--behind <id> [<id>...]]"

    Examples:
      | command                |
      | queue                  |
      | queue que-001 --behind |
      | queue que-001 que-002  |
      | queue --behind que-001 |

  Scenario: promote cannot queue tickets
    When I run "ticket promote --from open --to queued --commits-field commits --into main"
    Then the exit code should be 1
    And stderr should contain "Error: promote cannot set queued: it moves finished work. Use: ticket queue <id>"

  # --- next ---

  Scenario: next lists what may start, by priority, then longest queued
    Given a ticket exists with ID "que-009" and title "Urgent" with priority 1
    When I run "ticket queue que-001"
    And I run "ticket queue que-002"
    And I run "ticket queue que-009"
    And I run "ticket next"
    Then the output line count should be 3
    And the output line 1 should contain "que-009  [P1][queued] - Urgent"
    And the output line 2 should contain "que-001  [P2][queued] - First"
    And the output line 3 should contain "que-002  [P2][queued] - Second"

  Scenario: next hides a ticket behind a queued one
    When I run "ticket queue que-001"
    And I run "ticket queue que-002 --behind que-001"
    And I run "ticket next"
    Then the output should be "que-001  [P2][queued] - First"

  Scenario: Starting the ticket ahead releases the one behind it
    When I run "ticket queue que-001"
    And I run "ticket queue que-002 --behind que-001"
    And I run "ticket start que-001"
    And I run "ticket next"
    Then the output should be "que-002  [P2][queued] - Second"

  Scenario: Raising the priority moves a queued ticket to the front
    When I run "ticket queue que-001"
    And I run "ticket queue que-002"
    And I run "ticket set que-002 priority 0"
    And I run "ticket next"
    Then the output line 1 should contain "que-002  [P0][queued] - Second"

  Scenario: next never offers open tickets
    When I run "ticket next"
    Then the command should succeed
    And the output should be empty

  Scenario: next filters the result, so a ticket ahead still holds when the filter hides it
    Given ticket "que-002" has frontmatter line "assignee: ann"
    And ticket "que-003" has frontmatter line "assignee: ann"
    When I run "ticket queue que-001"
    And I run "ticket queue que-002 --behind que-001"
    And I run "ticket queue que-003"
    And I run "ticket next -a ann"
    Then the output should be "que-003  [P2][queued] - Third"

  Scenario: next filters by a declared field
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "walk"}]}
      """
    And ticket "que-002" has frontmatter line "walk: heavy"
    When I run "ticket queue que-001"
    And I run "ticket queue que-002"
    And I run "ticket next --walk=heavy"
    Then the output should be "que-002  [P2][queued] - Second"

  # --- queued ---

  Scenario: queued lists every queued ticket in processing order with what holds it
    When I run "ticket queue que-001"
    And I run "ticket queue que-002 --behind que-001"
    And I run "ticket queue que-003"
    And I run "ticket queued"
    Then the output line count should be 3
    And the output line 2 should contain "que-002  [P2][queued] - Second <- [que-001]"
    And the output line 3 should contain "que-003  [P2][queued] - Third"

  Scenario: queued is empty when nothing is queued
    When I run "ticket queued"
    Then the command should succeed
    And the output should be empty

  Scenario: queued filters the result
    Given ticket "que-002" has frontmatter line "tags: [ui]"
    When I run "ticket queue que-001"
    And I run "ticket queue que-002 --behind que-001"
    And I run "ticket queued -T ui"
    Then the output should be "que-002  [P2][queued] - Second <- [que-001]"

  Scenario: queued with an id points to queue
    When I run "ticket queued que-001"
    Then the exit code should be 1
    And stderr should contain "Usage: ticket queued [-a X] [-T X]   (to queue a ticket: ticket queue <id>)"
    And ticket "que-001" should have status "open"

  Scenario: A queued ticket whose dep was reopened waits on it and holds no one
    Given ticket "que-004" has status "closed"
    And ticket "que-001" depends on "que-004"
    And ticket "que-001" has status "queued"
    And I remember the file of ticket "que-001"
    When I run "ticket queue que-002 --behind que-001"
    And I run "ticket reopen que-004"
    And I run "ticket queued"
    Then the output line 1 should contain "que-002  [P2][queued] - Second"
    And the output line 2 should contain "que-001  [P2][queued] - First <- [que-004]"
    And the file of ticket "que-001" should be unchanged

  Scenario: A queued ticket with an unknown dep is never offered
    Given ticket "que-001" has status "queued"
    And ticket "que-001" depends on "ghost"
    When I run "ticket next"
    Then the output should be empty

  # --- dep on a queued ticket ---

  Scenario: A queued ticket that gets an unclosed dep stays queued, in its place
    When I run "ticket queue que-001"
    And I run "ticket queue que-002 --behind que-001"
    And I run "ticket dep que-002 que-004"
    Then the output should be "Added dependency: que-002 -> que-004"
    And ticket "que-002" should have status "queued"
    And ticket "que-002" should have field "queued_behind" with value "[que-001]"
    And ticket "que-002" should have "que-004" in deps

  Scenario: next stops offering a queued ticket that gets an unclosed dep
    When I run "ticket queue que-001"
    And I run "ticket dep que-001 que-004"
    And I run "ticket next"
    Then the output should be empty

  Scenario: The ticket behind one that waits on a dep is held by the one ahead of it
    When I run "ticket queue que-001"
    And I run "ticket queue que-002 --behind que-001"
    And I run "ticket queue que-003 --behind que-002"
    And I run "ticket dep que-002 que-004"
    And I run "ticket queued"
    Then the output line count should be 3
    And the output line 2 should contain "que-003  [P2][queued] - Third <- [que-001]"
    And the output line 3 should contain "que-002  [P2][queued] - Second <- [que-004, que-001]"

  Scenario: A closed dep leaves a queued ticket queued
    Given ticket "que-004" has status "closed"
    When I run "ticket queue que-001"
    And I run "ticket dep que-001 que-004"
    Then the output should be "Added dependency: que-001 -> que-004"
    And ticket "que-001" should have status "queued"

  # --- set priority ---

  Scenario Outline: set refuses a priority outside 0-4
    When I run "ticket set que-001 priority <value>"
    Then the command should fail
    And stderr should contain "Must be one of: 0 1 2 3 4"
    And ticket "que-001" should have field "priority" with value "2"

    Examples:
      | value |
      | 5     |
      | high  |
      | ''    |

  # --- commit_ticket_changes ---

  Scenario Outline: A change of the queue is committed
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    When I run "ticket queue que-001"
    And I run "ticket <command>"
    Then the command should succeed
    And the last commit message should be "ticket: <message>"

    Examples:
      | command                         | message                         |
      | queue que-002 --behind que-001  | queue que-002 \"Second\"        |
      | status que-002 queued           | status queued que-002 \"Second\" |
      | queue que-001                   | queue que-001 \"First\"         |

  Scenario: A dep is not committed
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    When I run "ticket dep que-001 que-004"
    Then the last commit message should be "initial"

  Scenario: A failed commit keeps the ticket queued and exits 3
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    And a pre-commit hook that always fails
    When I run "ticket queue que-001"
    Then the exit code should be 3
    And ticket "que-001" should have status "queued"

  # --- done_statuses_for_same_leader ---

  Scenario Outline: Without a config, work merged for a leader is done for that leader only
    Given ticket "que-002" has status "closed__merged-leader-master"
    And ticket "que-002" has frontmatter line "leader: ann"
    And ticket "que-001" has frontmatter line "leader: <leader>"
    And ticket "que-001" depends on "que-002"
    When I run "ticket ready"
    Then the output should <expectation>

    Examples:
      | leader | expectation           |
      | ann    | contain "que-001"     |
      | bob    | not contain "que-001" |

  Scenario: Help says that a store turned the same-leader done statuses off
    Given a ticket config in "." with content
      """
      {"done_statuses_for_same_leader": []}
      """
    When I run "ticket help"
    Then the output should contain "Done statuses only for tickets with the same leader: none."

  Scenario: A dep done for the same leader does not hold a queued ticket
    Given a ticket config in "." with content
      """
      {"done_statuses_for_same_leader": ["closed__leader"]}
      """
    And ticket "que-002" has status "closed__leader"
    And ticket "que-002" has frontmatter line "leader: ann"
    And ticket "que-001" has frontmatter line "leader: ann"
    And ticket "que-001" depends on "que-002"
    When I run "ticket queue que-001"
    And I run "ticket next"
    Then the output should be "que-001  [P2][queued] - First"

  Scenario: A dep done for another leader still blocks
    Given a ticket config in "." with content
      """
      {"done_statuses_for_same_leader": ["closed__leader"]}
      """
    And ticket "que-002" has status "closed__leader"
    And ticket "que-002" has frontmatter line "leader: ann"
    And ticket "que-001" has frontmatter line "leader: bob"
    And ticket "que-001" depends on "que-002"
    When I run "ticket queue que-001"
    And I run "ticket next"
    Then the output should be empty

  Scenario Outline: ready, blocked and show follow the same-leader rule
    Given a ticket config in "." with content
      """
      {"done_statuses_for_same_leader": ["closed__leader"]}
      """
    And ticket "que-002" has status "closed__leader"
    And ticket "que-002" has frontmatter line "leader: ann"
    And ticket "que-001" has frontmatter line "leader: <leader>"
    And ticket "que-001" depends on "que-002"
    When I run "ticket <command>"
    Then the output should <expectation>

    Examples:
      | leader | command      | expectation                             |
      | ann    | ready        | contain "que-001"                       |
      | bob    | ready        | not contain "que-001"                   |
      | bob    | blocked      | contain "que-001"                       |
      | ann    | show que-001 | not contain "## Blockers"               |
      | bob    | show que-001 | contain "## Blockers"                   |

  Scenario: auto-close-epics ignores the same-leader rule
    Given a ticket config in "." with content
      """
      {"done_statuses_for_same_leader": ["closed__leader"]}
      """
    And ticket "que-002" has status "closed__leader"
    And ticket "que-002" has frontmatter line "leader: ann"
    And ticket "que-001" has type "epic"
    And ticket "que-001" has frontmatter line "leader: ann"
    And ticket "que-001" depends on "que-002"
    When I run "ticket auto-close-epics"
    Then the output should be "No epics to auto-close"

  Scenario: A status in both done status lists is a config error
    Given a ticket config in "." with content
      """
      {"done_statuses": ["closed__leader"], "done_statuses_for_same_leader": ["closed__leader"]}
      """
    When I run "ticket next"
    Then the command should fail
    And stderr should contain "in both"

  # --- help ---

  Scenario Outline: Both helps name the queue commands
    When I run "ticket <help>"
    Then the output should contain "queue <id> [--behind <id>"
    And the output should contain "queued_behind: ids this queued ticket comes after"

    Examples:
      | help            |
      | help            |
      | --help-full-cli |

  Scenario: Help lists the same-leader done statuses of the store
    Given a ticket config in "." with content
      """
      {"done_statuses_for_same_leader": ["closed__leader"]}
      """
    When I run "ticket help"
    Then the output should contain "Done statuses only for tickets with the same leader: closed__leader."
