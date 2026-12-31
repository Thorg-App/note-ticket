Feature: Sync tickets through git
  As a teammate
  I want ticket changes to reach the others without anyone running git
  So that we all work from the same tickets

  Background:
    Given a clean tickets directory
    And Ann and Bob have clones of one tickets repo with ticket "shared-001"

  # `ticket sync`

  Scenario: sync brings Ann's change to Bob
    When Ann runs "ticket create 'From Ann'"
    And Ann runs "ticket sync"
    Then the command should succeed
    And the output should contain "1 commits sent"
    When Bob runs "ticket sync"
    And Bob runs "ticket ls"
    Then the output should contain "From Ann"

  # Git keeps no empty directory, so such a clone has no _tickets.
  Scenario: sync brings the first ticket into a clone that has none
    Given the tickets repo has no ticket any more
    When Bob runs "ticket use-repo ."
    And Bob runs "ticket ls"
    Then the command should fail
    And stderr should contain "`ticket sync` brings in the others'"
    When Ann runs "ticket create 'The first'"
    And Ann runs "ticket sync"
    And Bob runs "ticket sync"
    Then the command should succeed
    When Bob runs "ticket ls"
    Then the output should contain "The first"

  Scenario: sync picks up notes and hand edits
    When Ann runs "ticket add-note shared-001 'note by Ann'"
    And Ann runs "ticket sync"
    Then the remote ticket "shared-001" should contain "note by Ann"

  Scenario: sync warns about a hand-edited unknown status and still shares it
    Given Ann's repo takes only known statuses for tag "agent-task"
    And Ann hand-edits ticket "shared-001" to status "waiting_on_deps" with tag "agent-task"
    When Ann runs "ticket sync"
    Then the command should succeed
    And stderr should contain "ticket shared-001 is tagged 'agent-task' but has the unknown status 'waiting_on_deps'"
    And the remote ticket "shared-001" should contain "status: waiting_on_deps"

  Scenario: sync sets back a stale git index entry and sends the commit
    When Ann runs "ticket start shared-001"
    And Ann runs "git commit -q -m start -- _tickets/shared-001.md"
    And Ann runs "git reset -q HEAD~1 -- _tickets/shared-001.md"
    And Ann runs "ticket sync"
    Then the command should succeed
    And the output should contain "1 commits sent"

  Scenario: sync with nothing to do says so
    When Ann runs "ticket sync"
    Then the output should be "Tickets are in sync"

  Scenario: sync names a conflict and leaves no merge open
    When Bob runs "ticket start shared-001"
    And Bob runs "ticket sync"
    And Ann runs "ticket status shared-001 punted"
    And Ann runs "ticket sync"
    Then the command should fail
    And stderr should contain "changed the same lines of _tickets/shared-001.md"
    And stderr should contain "pull --no-rebase"
    And Ann's clone should have no open merge
    When Ann runs "ticket show shared-001"
    Then the output should contain "status: punted"

  Scenario: Two new tickets with the same title: sync says to rename one, and that is enough
    When Bob runs "ticket create 'Fix login'"
    And Bob runs "ticket sync"
    And Ann runs "ticket create 'Fix login'"
    And Ann runs "ticket sync"
    Then the command should fail
    And stderr should contain "each created a ticket with the file name _tickets/fix-login.md"
    When Ann runs "git mv _tickets/fix-login.md _tickets/fix-login-ann.md"
    And Ann runs "ticket sync"
    Then the command should succeed
    And the remote should have the ticket "fix-login"
    And the remote should have the ticket "fix-login-ann"

  Scenario: sync does not publish another file, also not one that a later commit removed
    Given Ann has committed the file "secret.txt" and then its removal
    When Ann runs "ticket sync"
    Then the command should fail
    And stderr should contain "change files that are not tickets: secret.txt"

  Scenario: sync leaves a file with conflict markers out, names it and fails
    Given Ann's ticket "shared-001" has conflict markers
    When Ann runs "ticket create 'Sound'"
    And Ann runs "ticket sync"
    Then the exit code should be 1
    And stderr should contain "shared-001.md has git conflict markers"
    And the remote should have the ticket "sound"
    And the remote ticket "shared-001" should not contain "<<<<<<<"

  Scenario: sync outside a git repo names the problem
    Given the test root is not a git repository
    And a ticket config in "." sets the shared-store flag to true
    When I run "ticket sync"
    Then the command should fail
    And stderr should contain "is not in a git repo"

  Scenario: sync refuses an argument
    When Ann runs "ticket sync now"
    Then the command should fail
    And stderr should contain "Usage: "

  Scenario: Without the rule nothing syncs by itself
    When Ann runs "ticket create 'Stays here'"
    Then Ann's clone should have no sync state

  # "sync_ticket_changes": true

  Scenario: A change is shared by itself
    Given the tickets repo syncs by itself
    When Ann runs "ticket create 'By itself'"
    Then the command should succeed
    And stderr should be empty
    And the remote should soon have the ticket "by-itself"

  Scenario: A burst of changes becomes one push
    Given the tickets repo syncs by itself
    When Ann creates 5 tickets at once
    Then the remote should soon have the ticket "burst-1"
    And the remote should have all 5 burst tickets after 1 push

  Scenario: A read brings in the others' changes when the last sync is old
    Given the tickets repo syncs by itself
    And Bob has shared the ticket "From Bob"
    When Ann runs "ticket ls"
    Then Ann's clone should soon have the ticket "from-bob"

  Scenario: A read soon after a sync starts no other one
    Given the tickets repo syncs by itself
    When Ann runs "ticket sync"
    And Ann runs "ticket ls"
    Then Ann's clone should have no sync requested

  Scenario: A caller that reads the output does not wait for the sync
    Given the tickets repo syncs by itself
    And the remote takes 20 seconds to answer
    When Ann captures the output of "ticket ls | cat"
    Then the capture should end while the sync still runs
    And the output should contain "shared-001"

  Scenario: The sync outlives the command and its terminal
    Given the tickets repo syncs by itself
    When Ann runs "ticket create 'Closed the window'" in a terminal that closes
    Then the remote should soon have the ticket "closed-the-window"

  Scenario: A failed sync does not fail the command, and the next one warns with reason and fix
    Given the tickets repo syncs by itself
    And the remote is unreachable
    When Ann runs "ticket create 'Offline'"
    Then the command should succeed
    And Ann's clone should soon have a sync problem
    When Ann runs "ticket ls"
    Then the command should succeed
    And stderr should contain "Warning: ticket sync: could not fetch from the git remote 'origin'"
    And stderr should contain "Check your network"
    And the output should contain "Offline"

  Scenario: The warning stops after a sync that worked
    Given the tickets repo syncs by itself
    And the remote is unreachable
    When Ann runs "ticket sync"
    Then the command should fail
    Given the remote is reachable again
    When Ann runs "ticket sync"
    And Ann runs "ticket ls"
    Then stderr should be empty

  Scenario: A command never undoes an edit that a sync brings in while it runs
    Given the tickets repo syncs by itself
    And the ticket "shared-001" records a merged commit
    And Bob has shared the note "note by Bob" on "shared-001"
    When Ann runs promote, and a sync brings in Bob's note after it read the tickets
    Then the exit code should be 1
    And stderr should contain "shared-001 was changed"
    And stderr should contain "Run the command again"
    When Ann runs "ticket promote --from open --to punted --commits-field merged_commits --into HEAD"
    Then the command should succeed
    When Ann runs "ticket sync"
    Then the remote ticket "shared-001" should contain "note by Bob"
    And the remote ticket "shared-001" should contain "status: punted"

  Scenario: Help says that tickets are shared by themselves
    Given the tickets repo syncs by itself
    When Ann runs "ticket help"
    Then the output should contain "Ticket changes are shared"
