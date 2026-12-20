Feature: Done statuses and plain-close refusal from ticket_config.json
  A store's config may list custom statuses that count as closed ("done_statuses"), and tags
  whose tickets MUST NOT be set to plain `closed` ("plain_close_refused_for_tags"). Without
  these keys every command behaves as before.

  Background:
    Given a clean tickets directory
    And a ticket config in "." with content
      """
      {"done_statuses": ["closed__merged", "closed__dropped"], "plain_close_refused_for_tags": ["agent-task"]}
      """
    And a ticket exists with ID "dep-001" and title "Waits"
    And a ticket exists with ID "dep-002" and title "Merged work"
    And ticket "dep-001" depends on "dep-002"

  # --- done_statuses ---

  Scenario: A dependency in a done status does not block: the dependent is ready
    Given ticket "dep-002" has status "closed__merged"
    When I run "ticket ready"
    Then the output should contain "dep-001"

  Scenario: A dependency in a done status is not listed as blocking
    Given ticket "dep-002" has status "closed__merged"
    When I run "ticket blocked"
    Then the output should not contain "dep-001"

  Scenario: A custom status the config does not list still blocks
    Given ticket "dep-002" has status "p2"
    When I run "ticket blocked"
    Then the output should contain "dep-001"

  Scenario: The closed listing shows a ticket in a done status
    Given ticket "dep-002" has status "closed__dropped"
    When I run "ticket closed"
    Then the output should contain "dep-002  [closed__dropped] - Merged work"

  Scenario: An epic whose dependencies are in done statuses is auto-closed
    Given ticket "dep-001" has type "epic"
    And ticket "dep-002" has status "closed__merged"
    When I run "ticket auto-close-epics"
    Then the output should contain "Updated dep-001 -> closed"

  Scenario: Moving a ticket to a done status stamps closed_iso
    When I run "ticket status dep-002 closed__merged"
    Then the command should succeed
    And ticket "dep-002" should have a "closed_iso" timestamp stamped during this scenario

  Scenario: A built-in status in done_statuses is a config error
    Given a ticket config in "." with content
      """
      {"done_statuses": ["open"]}
      """
    When I run "ticket ready"
    Then the command should fail
    And stderr should contain "which takes custom statuses only"

  Scenario: A done status breaking the custom-status rule is a config error
    Given a ticket config in "." with content
      """
      {"done_statuses": ["closed merged"]}
      """
    When I run "ticket ready"
    Then the command should fail
    And stderr should contain "a custom status may contain only letters, digits"

  # --- plain_close_refused_for_tags ---

  Scenario: close on a ticket with a refused tag fails and names the allowed statuses
    Given ticket "dep-002" has frontmatter line "tags: [agent-task]"
    When I run "ticket close dep-002"
    Then the exit code should be 1
    And stderr should contain "Error: ticket dep-002 is tagged 'agent-task'; plain 'closed' is refused for it. Close it with one of: closed__merged, closed__dropped (ticket status dep-002 <status>)"

  Scenario: the refusal appends the config's plain_close_hint
    Given a ticket config in "." with content
      """
      {"done_statuses": ["closed__merged", "closed__dropped"], "plain_close_refused_for_tags": ["agent-task"], "plain_close_hint": "closed__merged-leader-master: only on a leader branch"}
      """
    And ticket "dep-002" has frontmatter line "tags: [agent-task]"
    When I run "ticket close dep-002"
    Then stderr should contain "closed__merged-leader-master: only on a leader branch"

  Scenario: status closed on a ticket with a refused tag leaves the file unchanged
    Given ticket "dep-002" has frontmatter line "tags: [ui, agent-task]"
    And I remember the file of ticket "dep-002"
    When I run "ticket status dep-002 closed"
    Then the command should fail
    And the file of ticket "dep-002" should be unchanged

  Scenario: A ticket with a refused tag closes with a done status
    Given ticket "dep-002" has frontmatter line "tags: [agent-task]"
    When I run "ticket status dep-002 closed__merged"
    Then the command should succeed
    And ticket "dep-002" should have status "closed__merged"

  Scenario: A ticket without a refused tag still closes plainly
    When I run "ticket close dep-002"
    Then the command should succeed
    And ticket "dep-002" should have status "closed"

  Scenario: With no done_statuses the refusal says there is nothing to close with
    Given a ticket config in "." with content
      """
      {"plain_close_refused_for_tags": ["agent-task"]}
      """
    And ticket "dep-002" has frontmatter line "tags: [agent-task]"
    When I run "ticket close dep-002"
    Then the command should fail
    And stderr should contain "to close it with. Add them to that config, or remove the tag from the ticket"

  Scenario: Without the config key plain close is allowed for any tag
    Given a ticket config in "." with content
      """
      {}
      """
    And ticket "dep-002" has frontmatter line "tags: [agent-task]"
    When I run "ticket close dep-002"
    Then the command should succeed

  Scenario: Help lists the done statuses and the refused tags of the store
    When I run "ticket help"
    Then the output should contain "Done statuses (count as closed: unblock dependents, listed by `closed`): closed__merged, closed__dropped."
    And the output should contain "Plain `closed` is refused for tickets tagged: agent-task."
