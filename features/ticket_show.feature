Feature: Ticket Show
  As a user
  I want to view ticket details
  So that I can see full information about a ticket

  Background:
    Given a clean tickets directory

  Scenario: Show displays ticket content
    Given a ticket exists with ID "show-001" and title "Test ticket"
    When I run "ticket show show-001"
    Then the command should succeed
    And the output should contain "id: show-001"
    And the output should contain "title:"
    And the output should contain "Test ticket"

  Scenario: Show displays all frontmatter fields
    Given a ticket exists with ID "show-001" and title "Full ticket"
    When I run "ticket show show-001"
    Then the command should succeed
    And the output should contain "status: open"
    And the output should contain "deps: []"
    And the output should contain "links: []"
    And the output should contain "type: task"
    And the output should contain "priority: 2"

  Scenario: Show displays blockers section
    Given a ticket exists with ID "show-001" and title "Blocked ticket"
    And a ticket exists with ID "show-002" and title "Blocker ticket"
    And ticket "show-001" depends on "show-002"
    When I run "ticket show show-001"
    Then the command should succeed
    And the output should contain "## Blockers"
    And the output should contain "show-002 [open] Blocker ticket"

  Scenario: Show hides blockers section when all deps closed
    Given a ticket exists with ID "show-001" and title "Unblocked ticket"
    And a ticket exists with ID "show-002" and title "Closed blocker"
    And ticket "show-001" depends on "show-002"
    And ticket "show-002" has status "closed"
    When I run "ticket show show-001"
    Then the command should succeed
    And the output should not contain "## Blockers"

  Scenario: Show displays blocking section
    Given a ticket exists with ID "show-001" and title "Blocker"
    And a ticket exists with ID "show-002" and title "Blocked"
    And ticket "show-002" depends on "show-001"
    When I run "ticket show show-001"
    Then the command should succeed
    And the output should contain "## Blocking"
    And the output should contain "show-002 [open] Blocked"

  Scenario: Show displays children section
    Given a ticket exists with ID "show-001" and title "Parent"
    And a ticket exists with ID "show-002" and title "Child" with parent "show-001"
    When I run "ticket show show-001"
    Then the command should succeed
    And the output should contain "## Children"
    And the output should contain "show-002 [open] Child"

  Scenario: Show displays linked section
    Given a ticket exists with ID "show-001" and title "First"
    And a ticket exists with ID "show-002" and title "Second"
    And ticket "show-001" is linked to "show-002"
    When I run "ticket show show-001"
    Then the command should succeed
    And the output should contain "## Linked"
    And the output should contain "show-002 [open] Second"

  Scenario: Show enhances parent field with title
    Given a ticket exists with ID "show-001" and title "Parent ticket"
    And a ticket exists with ID "show-002" and title "Child ticket" with parent "show-001"
    When I run "ticket show show-002"
    Then the command should succeed
    And the output should contain "parent: show-001"
    And the output should contain "Parent ticket"

  Scenario: Show non-existent ticket
    When I run "ticket show nonexistent"
    Then the command should fail
    And the output should contain "Error: ticket 'nonexistent' not found"

  Scenario: Show with partial ID
    Given a ticket exists with ID "show-001" and title "Test ticket"
    When I run "ticket show w-001"
    Then the command should succeed
    And the output should contain "id: show-001"

  Scenario: Show prints only the fields asked for, one line per ticket
    Given a ticket exists with ID "show-001" and title "First"
    And a ticket exists with ID "show-002" and title "Second"
    When I run "ticket show show-001 show-002 --fields status,assignee"
    Then the command should succeed
    And the output line count should be 2
    And the output line 1 should contain "show-001 status=[open] assignee=["

  Scenario: Show refuses a field that no ticket has
    Given a ticket exists with ID "show-001" and title "First"
    When I run "ticket show show-001 --fields statsu"
    Then the command should fail
    And the output should contain "no ticket has the field 'statsu'"

  Scenario: Show prints the brief form of a ticket
    Given a ticket exists with ID "show-001" and title "First"
    When I run "ticket show show-001 --brief"
    Then the command should succeed
    And the output should contain "status: open"
    And the output should not contain "links: []"

  Scenario: Find lists the tickets with a matching line
    Given a ticket exists with ID "show-001" and title "Low bridge"
    And a ticket exists with ID "show-002" and title "Other"
    When I run "ticket find 'low.*BRIDGE'"
    Then the command should succeed
    And the output should contain "show-001 [open] - Low bridge"
    And the output should not contain "show-002"

  Scenario: Path prints the ticket's file
    Given a ticket exists with ID "show-001" and title "Low bridge"
    When I run "ticket path show-001"
    Then the command should succeed
    And the output should contain "_tickets/"
