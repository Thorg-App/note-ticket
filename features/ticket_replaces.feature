Feature: A ticket replaces other tickets
  `replaces: [<old ids>]` in the new ticket and `replaced_by: [<new ids>]` in each old one, so a
  reader of either file sees the relation. The commands write both sides.

  Background:
    Given a clean tickets directory
    And a ticket exists with ID "rep-new" and title "New way"
    And a ticket exists with ID "rep-old1" and title "Old way"
    And a ticket exists with ID "rep-old2" and title "Older way"

  # --- replaces ---

  Scenario: replaces writes the new side
    When I run "ticket replaces rep-new rep-old1 rep-old2"
    Then the command should succeed
    And ticket "rep-new" should have field "replaces" with value "[rep-old1, rep-old2]"

  Scenario: replaces writes the old side of every old ticket
    When I run "ticket replaces rep-new rep-old1 rep-old2"
    Then ticket "rep-old1" should have field "replaced_by" with value "[rep-new]"
    And ticket "rep-old2" should have field "replaced_by" with value "[rep-new]"

  Scenario: Partial ids are stored as full ids
    When I run "ticket replaces new old1"
    Then ticket "rep-new" should have field "replaces" with value "[rep-old1]"
    And ticket "rep-old1" should have field "replaced_by" with value "[rep-new]"

  Scenario: Old ids that name the same ticket count once
    When I run "ticket replaces rep-new rep-old1 old1"
    Then ticket "rep-new" should have field "replaces" with value "[rep-old1]"

  Scenario: It prints one line per pair, and that an open old ticket keeps its status
    Given ticket "rep-old2" has status "closed"
    When I run "ticket replaces rep-new rep-old1 rep-old2"
    Then the output should be exactly
      """
      rep-new replaces rep-old1
      rep-old1 stays [open]. Close it if its work is over.
      rep-new replaces rep-old2
      """
    And ticket "rep-old1" should have status "open"

  Scenario: It warns that a queued old ticket will still be started
    Given ticket "rep-old1" has status "queued"
    When I run "ticket replaces rep-new rep-old1"
    Then the output should contain "rep-old1 stays [queued]. It is still in the queue and will be started. Close it if its work is over."
    And ticket "rep-old1" should have status "queued"

  Scenario Outline: It does not ask to close a ticket whose work is over
    Given ticket "rep-old1" has status "<status>"
    When I run "ticket replaces rep-new rep-old1"
    Then the output should be "rep-new replaces rep-old1"

    Examples:
      | status                       |
      | done                         |
      | closed__merged-leader-master |

  Scenario: A second run changes nothing and says so
    Given ticket "rep-old1" has status "closed"
    And ticket "rep-new" is recorded in both files as replacing "rep-old1"
    And I remember the file of ticket "rep-old1"
    When I run "ticket replaces rep-new rep-old1"
    Then the command should succeed
    And the output should be "rep-new already replaces rep-old1"
    And the file of ticket "rep-old1" should be unchanged

  Scenario: It completes a relation that only the new ticket has
    Given ticket "rep-new" has frontmatter line "replaces: [rep-old1]"
    When I run "ticket replaces rep-new rep-old1"
    Then the output should contain "rep-new replaces rep-old1"
    And ticket "rep-old1" should have field "replaced_by" with value "[rep-new]"

  Scenario: It completes a relation that only the old ticket has
    Given ticket "rep-old1" has frontmatter line "replaced_by: [rep-new]"
    When I run "ticket replaces rep-new rep-old1"
    Then ticket "rep-new" should have field "replaces" with value "[rep-old1]"

  Scenario: An unknown old id changes nothing
    When I run "ticket replaces rep-new rep-old1 nonexistent"
    Then the command should fail
    And stderr should contain "Error: ticket 'nonexistent' not found"
    And ticket "rep-new" should not have field "replaces"
    And ticket "rep-old1" should not have field "replaced_by"

  Scenario: A ticket cannot replace itself
    When I run "ticket replaces rep-new rep-old1 rep-new"
    Then the command should fail
    And stderr should contain "Error: ticket rep-new cannot replace itself"
    And ticket "rep-new" should not have field "replaces"

  Scenario: Two tickets cannot replace each other
    Given ticket "rep-new" is recorded in both files as replacing "rep-old1"
    When I run "ticket replaces rep-old1 rep-new"
    Then the command should fail
    And stderr should contain "rep-old1 cannot replace rep-new: rep-new already replaces rep-old1"
    And ticket "rep-old1" should not have field "replaces"

  # Each step of the loop is stored in another file, and only on one side.
  Scenario: A loop through a third ticket is refused
    Given ticket "rep-new" has frontmatter line "replaces: [rep-old1]"
    And ticket "rep-old2" has frontmatter line "replaced_by: [rep-old1]"
    When I run "ticket replaces rep-old2 rep-new"
    Then the command should fail
    And stderr should contain "rep-old2 cannot replace rep-new"
    And ticket "rep-old2" should not have field "replaces"
    And ticket "rep-new" should not have field "replaced_by"

  Scenario: One id alone is a usage error
    When I run "ticket replaces rep-new"
    Then the command should fail
    And stderr should contain "replaces <id> <old-id> [<old-id>...]"

  # --- unreplaces ---

  Scenario: unreplaces removes both sides, and the keys with their last id
    Given ticket "rep-new" is recorded in both files as replacing "rep-old1"
    When I run "ticket unreplaces rep-new rep-old1"
    Then the command should succeed
    And the output should be "Removed: rep-new replaces rep-old1"
    And ticket "rep-new" should not have field "replaces"
    And ticket "rep-old1" should not have field "replaced_by"

  Scenario: unreplaces keeps the other old tickets
    Given ticket "rep-new" is recorded in both files as replacing "rep-old1, rep-old2"
    When I run "ticket unreplaces rep-new rep-old1"
    Then ticket "rep-new" should have field "replaces" with value "[rep-old2]"
    And ticket "rep-old2" should have field "replaced_by" with value "[rep-new]"

  Scenario: unreplaces removes a relation that only the old ticket has
    Given ticket "rep-old1" has frontmatter line "replaced_by: [rep-new]"
    When I run "ticket unreplaces rep-new rep-old1"
    Then the command should succeed
    And ticket "rep-old1" should not have field "replaced_by"

  Scenario: unreplaces without a relation
    When I run "ticket unreplaces rep-new rep-old1"
    Then the exit code should be 1
    And the output should be "Replacement not found"

  Scenario: unreplaces takes one old id
    Given ticket "rep-new" is recorded in both files as replacing "rep-old1, rep-old2"
    When I run "ticket unreplaces rep-new rep-old1 rep-old2"
    Then the command should fail
    And ticket "rep-new" should have field "replaces" with value "[rep-old1, rep-old2]"

  # --- create --replaces ---

  Scenario: create --replaces writes the new side
    When I run "ticket create 'Redo' --replaces old1,rep-old2"
    Then the command should succeed
    And the created ticket should have field "replaces" with value "[rep-old1, rep-old2]"

  Scenario: create --replaces writes the old side
    Given the ticket id counter hands out 7
    When I run "ticket create 'Redo' --replaces rep-old1"
    Then ticket "rep-old1" should have field "replaced_by" with value "[tid_7_e]"

  Scenario: create --replaces given twice keeps both
    When I run "ticket create 'Redo' --replaces rep-old1 --replaces rep-old2"
    Then the created ticket should have field "replaces" with value "[rep-old1, rep-old2]"

  Scenario: create --replaces prints only the JSON line on stdout
    When I run "ticket create 'Redo' --replaces rep-old1"
    Then the output line count should be 1
    And the output should be valid JSON with an id field
    And stderr should contain "rep-old1 stays [open]. Close it if its work is over."

  Scenario: create without --replaces writes no such key
    When I run "ticket create 'Plain'"
    Then the created ticket should not have field "replaces"

  Scenario: An unknown old id creates nothing and claims no id
    Given the ticket id counter hands out 7
    When I run "ticket create 'Redo' --replaces rep-old1,nonexistent"
    Then the command should fail
    And stderr should contain "Error: ticket 'nonexistent' not found"
    And no ticket file should exist with title "Redo"
    And the ticket id counter should have been asked 0 times

  Scenario: An old ticket that cannot be saved does not hide that the new one exists
    Given the ticket id counter hands out 7
    And I move ticket "rep-old1" to subfolder "locked"
    And the tickets subfolder "locked" is not writable
    When I run "ticket create 'Redo' --replaces rep-old1,rep-old2"
    Then the exit code should be 4
    And the output should be valid JSON with an id field
    And stderr should contain "tid_7_e is created; run: "
    And stderr should contain "replaces tid_7_e rep-old1"
    And ticket "rep-old2" should have field "replaced_by" with value "[tid_7_e]"

  # --- commit_ticket_changes ---

  Scenario: replaces commits each file on its own
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    When I run "ticket replaces rep-new rep-old1 rep-old2"
    Then the last commit messages should be
      """
      ticket: set replaces=rep-old1,rep-old2 rep-new "New way"
      ticket: set replaced_by=rep-new rep-old1 "Old way"
      ticket: set replaced_by=rep-new rep-old2 "Older way"
      """
    And the last commit should change only the file of ticket "rep-old2"

  Scenario: A second save that fails leaves the first file committed
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    And I move ticket "rep-old1" to subfolder "locked"
    And the tickets subfolder "locked" is not writable
    When I run "ticket replaces rep-new rep-old1"
    Then the exit code should be 1
    And the last commit should change only the file of ticket "rep-new"
    And git status should not mention the file of ticket "rep-new"

  Scenario: create --replaces commits the new ticket, then the old one
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    And the ticket id counter hands out 7
    When I run "ticket create 'Redo' --replaces rep-old1"
    Then the last commit messages should be
      """
      ticket: create tid_7_e "Redo"
      ticket: set replaced_by=tid_7_e rep-old1 "Old way"
      """

  Scenario Outline: A failed commit keeps the change and exits 3
    Given ticket "rep-new" is recorded in both files as replacing "rep-old2"
    And a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    And a pre-commit hook that always fails
    When I run "ticket <command>"
    Then the exit code should be 3
    And stderr should contain "saved but not committed"

    Examples:
      | command                             |
      | replaces rep-new rep-old1           |
      | unreplaces rep-new rep-old2         |
      | create 'Redo' --replaces rep-old1   |

  # --- show, query ---

  Scenario: show starts its sections with the replacers
    Given ticket "rep-old1" is linked to "rep-old2"
    And ticket "rep-new" is recorded in both files as replacing "rep-old1"
    When I run "ticket show rep-old1"
    Then the output should contain "- rep-new [open] New way"
    And the output should have "## Replaced by" before "## Linked"

  Scenario: show lists the replaced tickets
    Given ticket "rep-new" is recorded in both files as replacing "rep-old1"
    When I run "ticket show rep-new"
    Then the output should have "## Replaces" before "- rep-old1 [open] Old way"

  Scenario Outline: show lists a relation that only the other file has
    Given ticket "<other>" has frontmatter line "<line>"
    When I run "ticket show <shown>"
    Then the output should have "<heading>" before "- <other> [open]"

    Examples:
      | other    | line                   | shown    | heading        |
      | rep-new  | replaces: [rep-old1]   | rep-old1 | ## Replaced by |
      | rep-old1 | replaced_by: [rep-new] | rep-new  | ## Replaces    |

  Scenario: query prints both keys as arrays
    Given ticket "rep-new" is recorded in both files as replacing "rep-old1"
    When I run "ticket query 'select(.replaces == [\"rep-old1\"] or .replaced_by == [\"rep-new\"]) | .id'"
    Then the output line count should be 2
