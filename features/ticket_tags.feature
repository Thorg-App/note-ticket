Feature: Ticket Tags
  As an agent creating a ticket
  I want to see the tags the store uses now
  So that I reuse a tag instead of inventing a near-duplicate

  Background:
    Given a clean tickets directory

  Scenario: The tags in use are listed
    When I run "ticket create 'Slow login' --tags auth,speed"
    And I run "ticket create 'Login fails' --tags auth"
    When I run "ticket tags"
    Then the command should succeed
    And the output should contain "auth (2), speed (1)"

  Scenario: A topic finds tags by name
    When I run "ticket create 'First' --tags trust-gate"
    When I run "ticket tags 'trust gate'"
    Then the command should succeed
    And the output should contain "trust-gate (1, "

  Scenario: An unknown flag is refused
    When I run "ticket tags --bogus"
    Then the command should fail
    And the output should contain "Usage: ticket tags"

  Scenario: A create without required tags points to the command
    Given a ticket config in "." with content
      """
      {"tags_required": true}
      """
    When I run "ticket create 'No tags'"
    Then the command should fail
    And the output should contain "ticket tags"
