Feature: Store rules from ticket_config.json
  The config of the directory that holds `_tickets` (`.config/ticket/ticket_config.json`) may
  declare extra frontmatter fields and rules for create and the write commands. Without such a
  config every command behaves as before.

  Background:
    Given a clean tickets directory

  # --- Declared fields on create ---

  Scenario: A declared field is written by its create flag
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader"}, {"name": "mechanic"}]}
      """
    When I run "ticket create 'Fields ticket' --mechanic m-7"
    Then the command should succeed
    And the created ticket should have field "mechanic" with value "m-7"

  Scenario: Declared fields are written in config order, right before tags
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader"}, {"name": "mechanic"}]}
      """
    When I run "ticket create 'Order ticket' --mechanic m-7 --leader bob"
    Then the command should succeed
    And the created ticket frontmatter keys should end with "leader, mechanic, tags"

  Scenario: A declared field given an empty value writes no line
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader"}]}
      """
    When I run "ticket create 'Empty leader' --leader ''"
    Then the command should succeed
    And the created ticket should not have field "leader"

  Scenario: Without a config an undeclared field flag stays an unknown option
    When I run "ticket create 'No config' --leader bob"
    Then the command should fail
    And stderr should contain "Unknown option: --leader"

  Scenario: A config without fields keeps an undeclared field flag unknown
    Given a ticket config in "." with content
      """
      {"tags_required": false}
      """
    When I run "ticket create 'No fields' --leader bob"
    Then the command should fail
    And stderr should contain "Unknown option: --leader"

  Scenario: A required declared field missing on create is refused
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "mechanic", "required": true}]}
      """
    When I run "ticket create 'Needs mechanic'"
    Then the command should fail
    And stderr should contain "Error: this ticket store requires mechanic: pass --mechanic <value> (set in "

  Scenario: A refused ticket writes no file
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "mechanic", "required": true}]}
      """
    When I run "ticket create 'Needs mechanic'"
    Then the tickets directory should hold no ticket files

  # --- tags_required ---

  Scenario: Tags required refuses create without tags
    Given a ticket config in "." with content
      """
      {"tags_required": true}
      """
    When I run "ticket create 'No tags'"
    Then the command should fail
    And stderr should contain "Error: this ticket store requires tags: pass --tags a,b (set in "

  Scenario: Tags required refuses empty tags and writes nothing
    Given a ticket config in "." with content
      """
      {"tags_required": true}
      """
    When I run "ticket create 'Empty tags' --tags ''"
    Then the tickets directory should hold no ticket files

  Scenario: Tags required refuses before an id is claimed from the counter
    Given a ticket config in "." with content
      """
      {"tags_required": true}
      """
    And the ticket id counter hands out 42
    When I run "ticket create 'No tags'"
    Then the ticket id counter should have been asked 0 times

  Scenario: Tags required accepts a ticket with tags
    Given a ticket config in "." with content
      """
      {"tags_required": true}
      """
    When I run "ticket create 'Tagged' --tags ops"
    Then the command should succeed

  # --- default_assignee_from_git ---

  Scenario: No default assignee writes no assignee line
    Given a ticket config in "." with content
      """
      {"default_assignee_from_git": false}
      """
    And the git user.name is "Git Person"
    When I run "ticket create 'Unassigned'"
    Then the command should succeed
    And the created ticket should not have field "assignee"

  Scenario: No default assignee still writes an explicit assignee
    Given a ticket config in "." with content
      """
      {"default_assignee_from_git": false}
      """
    When I run "ticket create 'Assigned' -a alice"
    Then the created ticket should have field "assignee" with value "alice"

  # --- set ---

  Scenario: set writes a declared field
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader"}]}
      """
    And a ticket exists with ID "set-001" and title "Set me"
    When I run "ticket set set-001 leader bob"
    Then the command should succeed
    And the output should be "Updated set-001 leader -> bob"
    And ticket "set-001" should have field "leader" with value "bob"

  Scenario: set without a value removes a declared field
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader"}]}
      """
    And a ticket exists with ID "set-001" and title "Set me"
    When I run "ticket set set-001 leader bob"
    And I run "ticket set set-001 leader"
    Then the command should succeed
    And ticket "set-001" should not have field "leader"

  Scenario: set writes the assignee without any declaration
    Given a ticket exists with ID "set-001" and title "Set me"
    When I run "ticket set set-001 assignee carol"
    Then ticket "set-001" should have field "assignee" with value "carol"

  Scenario: set refuses a field that is not declared
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader"}]}
      """
    And a ticket exists with ID "set-001" and title "Set me"
    When I run "ticket set set-001 status closed"
    Then the command should fail
    And stderr should contain "field 'status' cannot be set. Settable fields: assignee, priority, leader"

  # --- listing filters ---

  Scenario: ls filters by a declared field with an inline value
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader"}]}
      """
    And a ticket exists with ID "led-001" and title "Bob leads"
    And a ticket exists with ID "led-002" and title "Ann leads"
    When I run "ticket set led-001 leader bob"
    And I run "ticket set led-002 leader ann"
    And I run "ticket ls --leader=bob"
    Then the output should not contain "led-002"

  Scenario: ls filters by a declared field with a separate value
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader"}]}
      """
    And a ticket exists with ID "led-001" and title "Bob leads"
    And a ticket exists with ID "led-002" and title "Ann leads"
    When I run "ticket set led-001 leader bob"
    And I run "ticket set led-002 leader ann"
    And I run "ticket ls --leader bob"
    Then the output should contain "led-001"

  Scenario: ready filters by a declared field
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader"}]}
      """
    And a ticket exists with ID "led-001" and title "Bob leads"
    And a ticket exists with ID "led-002" and title "Nobody leads"
    When I run "ticket set led-001 leader bob"
    And I run "ticket ready --leader=bob"
    Then the output line count should be 1

  # --- broken declarations ---

  Scenario: A declared field that collides with a built-in key fails loudly
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "status"}]}
      """
    When I run "ticket ls"
    Then the command should fail
    And stderr should contain "which is a built-in ticket key or flag"

  # --- help ---

  Scenario: Help shows the declared fields of the store
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader"}, {"name": "mechanic", "required": true}]}
      """
    When I run "ticket help"
    Then the output should contain "Declared fields: leader, mechanic (required)"

  Scenario: The full reference shows the declared fields of the store
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader"}]}
      """
    When I run "ticket --help-full-cli"
    Then the output should contain "Declared fields: leader."

  Scenario: Help with a broken field declaration still succeeds and names the problem
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "Leader"}]}
      """
    When I run "ticket help"
    Then the command should succeed
    And the output should contain "which must be lowercase"

  # --- commit_ticket_changes ---

  Scenario: create commits the new ticket with a create message
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    When I run "ticket create 'Commit me'"
    Then the command should succeed
    And the last commit message should be "ticket: create <created id> \"Commit me\""

  Scenario: The commit holds only the ticket file
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    And a file "staged.txt" is staged but not committed
    When I run "ticket create 'Commit me'"
    Then the last commit should change only the file of ticket "<created id>"

  Scenario: A file staged before the commit stays staged
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    And a file "staged.txt" is staged but not committed
    When I run "ticket create 'Commit me'"
    Then git should show "staged.txt" as staged

  Scenario: An unstaged change stays unstaged
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    And a committed file "draft.txt" has an unstaged change
    When I run "ticket create 'Commit me'"
    Then git should show "draft.txt" as modified and not staged

  Scenario: The committed ticket file is clean in git status
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    When I run "ticket create 'Commit me'"
    Then git status should not mention the file of ticket "<created id>"

  Scenario: TICKET_COMMIT_PREFIX starts the commit message
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    And a ticket exists with ID "cm-001" and title "Close me"
    When I run "TICKET_COMMIT_PREFIX='[mechanic-7] ' ticket close cm-001"
    Then the command should succeed
    And the last commit message should be "[mechanic-7] ticket: close cm-001 \"Close me\""

  Scenario: set commits with the field and value in the message
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true, "fields": [{"name": "leader"}]}
      """
    And the scenario repository has a commit identity and an initial commit
    And a ticket exists with ID "cm-001" and title "Lead me"
    When I run "ticket set cm-001 leader bob"
    Then the last commit message should be "ticket: set leader=bob cm-001 \"Lead me\""

  Scenario: status commits with the new status in the message
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    And a ticket exists with ID "cm-001" and title "Park me"
    When I run "ticket status cm-001 p2"
    Then the last commit message should be "ticket: status p2 cm-001 \"Park me\""

  Scenario: Without the rule nothing is committed
    Given the scenario repository has a commit identity and an initial commit
    When I run "ticket create 'No commit'"
    Then the last commit message should be "initial"

  Scenario: A failed commit keeps the change, warns and exits 3
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true, "fields": [{"name": "leader"}]}
      """
    And the scenario repository has a commit identity and an initial commit
    And a pre-commit hook that always fails
    And a ticket exists with ID "cm-001" and title "Hooked"
    When I run "ticket set cm-001 leader bob"
    Then the exit code should be 3
    And stderr should contain "Warning: the ticket change was saved but not committed"
    And ticket "cm-001" should have field "leader" with value "bob"

  Scenario: Parallel creates all commit although they contend for the index lock
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    And a pre-commit hook that takes a moment
    When I create 5 tickets in parallel
    Then every parallel create should succeed
    And git log should hold 5 ticket create commits
