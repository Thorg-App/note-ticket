Feature: Board
  `board` prints the tickets under the sections the store's config names. A ticket shows once, in
  the first section it fits.

  Background:
    Given a clean tickets directory
    And a ticket config in "." with content
      """
      {"done_statuses": ["merged"],
       "fields": [
        {"name": "waits_on", "type": "enum", "values": ["human", "deploy"]},
        {"name": "next_step", "type": "text"},
        {"name": "check_after", "type": "date"}],
       "board": {"sections": [
        {"title": "Checks due", "where": {"check_after": "due"}, "show": ["check_after"]},
        {"title": "Waits on a deploy", "where": {"waits_on": ["deploy"]}},
        {"title": "Running", "where": {"status": ["in_progress"]}, "show": ["next_step"], "expect": ["next_step"]},
        {"title": "Checks later", "where": {"check_after": "later"}},
        {"title": "Open", "where": {"status": ["open"]}, "limit": 1}]}}
      """
    And a ticket exists with ID "tid_1_e" and title "First"

  Scenario: A ticket is listed under its section
    When I run "ticket board"
    Then the command should succeed
    And the output should be exactly
      """
      ## Open (1)
      tid_1_e P2 [open] First (0h)
      """

  Scenario: A ticket that fits two sections shows only in the first
    Given ticket "tid_1_e" has status "in_progress"
    When I run "ticket set tid_1_e check_after 2020-01-01"
    And I run "ticket board"
    Then the output should contain "## Checks due (1)"
    And the output should not contain "Running"

  Scenario: A date ahead is not due
    When I run "ticket set tid_1_e check_after 2999-01-01"
    And I run "ticket board"
    Then the output should contain "## Checks later (1)"

  Scenario: A done ticket stays while a field puts it in a section
    Given ticket "tid_1_e" has status "merged"
    When I run "ticket set tid_1_e waits_on deploy"
    And I run "ticket board"
    Then the output should contain "tid_1_e P2 [merged] First"

  Scenario: A done ticket that fits no section is not mentioned
    Given ticket "tid_1_e" has status "merged"
    When I run "ticket board"
    Then the output should be "No tickets to show."

  Scenario: A long text has its own line
    Given ticket "tid_1_e" has status "in_progress"
    When I run "ticket set tid_1_e next_step 'bob: run it'"
    And I run "ticket board"
    Then the output should contain "    next_step: bob: run it"

  Scenario: A missing expected field is said
    Given ticket "tid_1_e" has status "in_progress"
    When I run "ticket board"
    Then the output should contain "    next_step: NOT SET"

  Scenario: A section over its limit says how many are hidden
    Given a ticket exists with ID "tid_2_e" and title "Second"
    When I run "ticket board"
    Then the output should contain "... 1 more: `ticket board --all`"

  Scenario: --all prints what a limit hides
    Given a ticket exists with ID "tid_2_e" and title "Second"
    When I run "ticket board --all"
    Then the output should contain "tid_2_e"

  Scenario: Open tickets outside every section are counted
    Given ticket "tid_1_e" has status "punted"
    When I run "ticket board"
    Then the output should be "Not on the board: 1 punted"

  Scenario: An open dependency is shown
    Given a ticket exists with ID "tid_2_e" and title "Second"
    And ticket "tid_1_e" depends on "tid_2_e"
    When I run "ticket board"
    Then the output should contain "First <- [tid_2_e]"

  Scenario: One leader's board says how many tickets have no leader
    Given a ticket exists with ID "tid_2_e" and title "Second"
    And a ticket exists with ID "tid_3_e" and title "Done one"
    And ticket "tid_3_e" has status "merged"
    When I run "ticket set tid_2_e leader bob"
    And I run "ticket board --leader=bob"
    Then the output should contain "On no leader's board, for they have no leader: 1 not-done tickets"

  Scenario: The board of all leaders says nothing about tickets without one
    When I run "ticket board"
    Then the output should not contain "no leader"

  Scenario: Open tickets come by priority, a queued ticket they wait on changes nothing
    Given a ticket exists with ID "tid_2_e" and title "Queued one"
    And ticket "tid_2_e" has status "queued"
    And ticket "tid_1_e" depends on "tid_2_e"
    And a ticket exists with ID "tid_3_e" and title "Urgent" with priority 0
    When I run "ticket board --all"
    Then the output should have "tid_3_e" before "tid_1_e"

  Scenario Outline: A queued ticket with a dep that is <dep status> is listed under "<section>"
    Given a ticket config in "." with content
      """
      {"board": {"sections": [
        {"title": "Waits on tickets", "where": {"status": ["queued:blocked"]}},
        {"title": "Queued", "where": {"status": ["queued"]}}]}}
      """
    And a ticket exists with ID "tid_2_e" and title "Handed off"
    And ticket "tid_2_e" has status "queued"
    And ticket "tid_2_e" depends on "tid_1_e"
    And ticket "tid_1_e" has status "<dep status>"
    When I run "ticket board"
    Then the output should contain "## <section> (1)"

    Examples:
      | dep status | section          |
      | open       | Waits on tickets |
      | closed     | Queued           |

  Scenario: A filter flag with a typo is refused
    When I run "ticket board --laeder=bob"
    Then the command should fail
    And stderr should contain "Unknown argument: --laeder=bob"

  Scenario: A bare word is refused
    When I run "ticket board bob"
    Then the command should fail
    And stderr should contain "Unknown argument: bob"

  Scenario: A short flag glued to its value is refused
    When I run "ticket board -Tbackend"
    Then the command should fail
    And stderr should contain "Unknown argument: -Tbackend"

  Scenario: A filter flag without its value is refused
    When I run "ticket board --status"
    Then the command should fail
    And stderr should contain "Unknown argument: --status"

  Scenario: --all is the board's flag, also when a field has that name
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "all"}], "board": {"sections": [{"title": "Open", "where": {"status": ["open"]}}]}}
      """
    When I run "ticket board --all"
    Then the output should contain "## Open (1)"

  Scenario: An expected list written as a YAML block list is not missing
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "tried", "type": "list"}],
       "board": {"sections": [{"title": "Open", "where": {"status": ["open"]}, "show": ["tried"], "expect": ["tried"]}]}}
      """
    And a raw ticket file "block.md" exists with content
      """
      ---
      id: tid_2_e
      title: "Block"
      status: open
      tried:
        - a
        - b
      ---
      """
    When I run "ticket board"
    Then the output should contain "tid_2_e P2 [open] [a, b] Block"

  Scenario: A list field fits a section by one of its items
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "tried", "type": "list"}],
       "board": {"sections": [{"title": "Slugs", "where": {"tried": ["slug"]}}]}}
      """
    When I run "ticket set tid_1_e tried '[other, slug]'"
    And I run "ticket board"
    Then the output should contain "## Slugs (1)"

  Scenario: A malformed date is due, not later
    Given a raw ticket file "bad-date.md" exists with content
      """
      ---
      id: tid_2_e
      title: "Bad date"
      status: closed
      check_after: 2026-9-1
      ---
      """
    When I run "ticket board"
    Then the output should contain "## Checks due (1)"

  Scenario: "due" needs a date field
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "walk"}], "board": {"sections": [{"title": "Due", "where": {"walk": "due"}}]}}
      """
    When I run "ticket board"
    Then the command should fail
    And stderr should contain the text
      """
      "walk" is not a field of type "date"
      """

  Scenario: A section value that the enum field never holds fails
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "walk", "type": "enum", "values": ["none", "short"]}],
       "board": {"sections": [{"title": "Walks", "where": {"walk": ["shrot"]}}]}}
      """
    When I run "ticket board"
    Then the command should fail
    And stderr should contain "It takes one of: none, short"

  Scenario: A section that names an unknown field fails
    Given a ticket config in "." with content
      """
      {"board": {"sections": [{"title": "Due", "where": {"check_after": "due"}}]}}
      """
    When I run "ticket board"
    Then the command should fail
    And stderr should contain the text
      """
      names the field "check_after" in section "Due"
      """

  Scenario: Without a board in the config the command says how to add one
    Given a ticket config in "." with content
      """
      {}
      """
    When I run "ticket board"
    Then the command should fail
    And stderr should contain "this ticket store has no board"
