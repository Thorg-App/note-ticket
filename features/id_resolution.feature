Feature: Ticket ID Resolution
  As a user
  I want to use partial ticket IDs
  So that I can work faster without typing full IDs

  Background:
    Given a clean tickets directory

  Scenario: Exact ID match
    Given a ticket exists with ID "abc-1234" and title "Test ticket"
    When I run "ticket show abc-1234"
    Then the command should succeed
    And the output should contain "id: abc-1234"

  Scenario: Partial ID match by suffix
    Given a ticket exists with ID "abc-1234" and title "Test ticket"
    When I run "ticket show c-1234"
    Then the command should succeed
    And the output should contain "id: abc-1234"

  Scenario: Partial ID match by prefix
    Given a ticket exists with ID "abc-1234" and title "Test ticket"
    When I run "ticket show abc"
    Then the command should succeed
    And the output should contain "id: abc-1234"

  Scenario: Partial ID match by substring
    Given a ticket exists with ID "abc-1234" and title "Test ticket"
    When I run "ticket show c-12"
    Then the command should succeed
    And the output should contain "id: abc-1234"

  Scenario: Ambiguous ID error
    Given a ticket exists with ID "abc-1234" and title "First ticket"
    And a ticket exists with ID "abc-5678" and title "Second ticket"
    When I run "ticket show abc"
    Then the command should fail
    And the output should contain "Error: ambiguous ID 'abc' matches multiple tickets"

  Scenario: Non-existent ID error
    When I run "ticket show nonexistent"
    Then the command should fail
    And the output should contain "Error: ticket 'nonexistent' not found"

  Scenario: Exact match takes precedence
    Given a ticket exists with ID "abc" and title "Short ID ticket"
    And a ticket exists with ID "abc-1234" and title "Long ID ticket"
    When I run "ticket show abc"
    Then the command should succeed
    And the output should contain "id: abc"
    And the output should contain "Short ID ticket"

  # DIVERGENCE from bash, confirmed by the owner (ticket nid_5g3eta9cf7yi6iukmscxma6wc_e):
  # `dep tree` used to match its root by SUBSTRING only, so a full id contained in another
  # ticket's id was "ambiguous" and that tree was unreachable. It now resolves through the
  # same resolver as every other command, where an exact match beats a partial one.
  Scenario: Dep tree resolves a full ID that is a substring of another ID
    Given a ticket exists with ID "abc" and title "Short ID ticket"
    And a ticket exists with ID "abc-1234" and title "Long ID ticket"
    When I run "ticket dep tree abc"
    Then the command should succeed
    And the output should contain "abc [open] Short ID ticket"

  # DIVERGENCE from bash, same decision: awk's `index(s, "")` is 1, so an EMPTY id matched
  # every ticket and bash resolved it to the only one in a single-ticket repo. That made
  # `tk show "$UNSET_VAR"` (and, once ported, `tk close "$UNSET_VAR"`) act on an arbitrary
  # ticket. An empty id now matches nothing.
  Scenario: An empty ID matches no ticket
    Given a ticket exists with ID "abc-1234" and title "Only ticket"
    When I run "ticket show \"\""
    Then the command should fail
    And stderr should contain "Error: ticket '' not found"

  # The same rule on a WRITE, which is where it actually costs something: bash resolved the
  # empty id to the only ticket in the repo and CLOSED it, so `tk close "$UNSET_VAR"` silently
  # finished someone's work. Nothing may be mutated when the id matches nothing.
  Scenario: An empty ID closes no ticket
    Given a ticket exists with ID "abc-1234" and title "Only ticket"
    When I run "ticket close \"\""
    Then the command should fail
    And stderr should contain "Error: ticket '' not found"
    And ticket "abc-1234" should have field "status" with value "open"
    And ticket "abc-1234" should not have field "closed_iso"

  Scenario: ID resolution works with status command
    Given a ticket exists with ID "test-9999" and title "Test ticket"
    When I run "ticket status t-9999 in_progress"
    Then the command should succeed
    And ticket "test-9999" should have field "status" with value "in_progress"

  Scenario: ID resolution works with dep command
    Given a ticket exists with ID "dep-aaaa" and title "Main"
    And a ticket exists with ID "dep-bbbb" and title "Dependency"
    When I run "ticket dep aaaa bbbb"
    Then the command should succeed
    And ticket "dep-aaaa" should have "bbbb" in deps

  Scenario: ID resolution works with link command
    Given a ticket exists with ID "link-cccc" and title "First"
    And a ticket exists with ID "link-dddd" and title "Second"
    When I run "ticket link cccc dddd"
    Then the command should succeed
    And ticket "link-cccc" should have "link-dddd" in links

  # DIVERGENCE #24 (owner decision, ticket tid_96_e): an id made only of digits names the
  # counter id `tid_<digits>_e` EXACTLY. Substring matching on digits was ambiguous by design
  # (`12` is inside `tid_123_e`), so it is never used for them.
  Scenario: A digit-only id resolves to the counter id tid_<digits>_e
    Given a ticket exists with ID "tid_7_e" and title "Seventh"
    And a ticket exists with ID "tid_17_e" and title "Seventeenth"
    When I run "ticket show 7"
    Then the command should succeed
    And the output should contain "id: tid_7_e"

  Scenario: A digit-only id ignores leading zeros
    Given a ticket exists with ID "tid_7_e" and title "Seventh"
    When I run "ticket close 007"
    Then the command should succeed
    And ticket "tid_7_e" should have field "status" with value "closed"

  Scenario: A digit-only id never falls back to a substring match
    Given a ticket exists with ID "tid_123_e" and title "Only ticket"
    When I run "ticket close 12"
    Then the command should fail
    And stderr should contain "Error: ticket 'tid_12_e' not found"
    And ticket "tid_123_e" should have field "status" with value "open"
