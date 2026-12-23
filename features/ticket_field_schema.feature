Feature: Field types declared in ticket_config.json
  A `fields` entry may say what values the field takes. `create` and `set` refuse a wrong value and
  name the right ones. Tickets written before the schema stay readable; `check` lists them.

  Background:
    Given a clean tickets directory
    And a ticket config in "." with content
      """
      {"fields": [
        {"name": "mechanic"},
        {"name": "walk", "type": "enum", "values": ["none", "short"], "help": "Heaviest run it needs."},
        {"name": "next_step", "type": "text", "max_length": 20},
        {"name": "check_after", "type": "date"},
        {"name": "tried", "type": "list"}
      ]}
      """
    And a ticket exists with ID "tid_1_e" and title "First"

  Scenario: Several fields are set in one call
    When I run "ticket set tid_1_e --walk short --check_after=2026-12-25"
    Then the command should succeed
    And ticket "tid_1_e" should have field "walk" with value "short"
    And ticket "tid_1_e" should have field "check_after" with value "2026-12-25"

  Scenario: An empty value removes a field in the several-fields form
    When I run "ticket set tid_1_e --walk short"
    And I run "ticket set tid_1_e --walk '' --mechanic m-7"
    Then the command should succeed
    And ticket "tid_1_e" should not have field "walk"

  Scenario: A value outside the enum names the right ones
    When I run "ticket set tid_1_e walk heavy"
    Then the command should fail
    And stderr should contain "Error: walk must be one of: none, short. Got 'heavy'. Nothing was changed."

  Scenario: One refused value keeps the other fields of the same set unwritten
    When I run "ticket set tid_1_e --mechanic m-7 --check_after tomorrow"
    Then the command should fail
    And stderr should contain "check_after must be a date YYYY-MM-DD"
    And ticket "tid_1_e" should not have field "mechanic"

  Scenario: A day that does not exist is refused
    When I run "ticket set tid_1_e check_after 2026-02-30"
    Then the command should fail

  Scenario: Too long a text names the limit and its own length
    When I run "ticket set tid_1_e next_step 'a text of more than twenty characters'"
    Then the command should fail
    And stderr should contain "next_step must be text, at most 20 characters (this one has 37)"

  Scenario: The length limit counts an emoji as one character
    When I run "ticket set tid_1_e next_step '🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉'"
    Then the command should succeed

  Scenario: A list item that YAML would misread is quoted in the file
    When I run "ticket set tid_1_e tried '[#12, a]'"
    Then the file of ticket "tid_1_e" should have the line
      """
      tried: ["#12", a]
      """

  Scenario: A list item that YAML would read as a number is quoted in the file
    When I run "ticket set tid_1_e tried '[1.10, a]'"
    Then the file of ticket "tid_1_e" should have the line
      """
      tried: ["1.10", a]
      """

  Scenario: A list item that ends in a quoted word is quoted as a whole
    When I run "ticket set tid_1_e tried '[#12 \"foo\", - a]'"
    Then the file of ticket "tid_1_e" should have the line
      """
      tried: ['#12 "foo"', "- a"]
      """

  Scenario: A quoted item that holds commas stays as typed
    When I run "ticket set tid_1_e tried '[\"a, #12, b\"]'"
    Then the file of ticket "tid_1_e" should have the line
      """
      tried: ["a, #12, b"]
      """

  Scenario: A number inside a quoted item that holds commas gets no quotes of its own
    When I run "ticket set tid_1_e tried '['\''a, 12, b'\'']'"
    Then the file of ticket "tid_1_e" should have the line
      """
      tried: ['a, 12, b']
      """

  Scenario: A filter finds a list by the text it was set with
    When I run "ticket set tid_1_e tried '[#12,a]'"
    And I run "ticket ls --tried='[#12,a]'"
    Then the output should contain "tid_1_e"

  Scenario: An enum value that YAML would read as a number is quoted in the file
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "release", "type": "enum", "values": ["1.10", "1.11"]}]}
      """
    When I run "ticket set tid_1_e release 1.10"
    Then the file of ticket "tid_1_e" should have the line
      """
      release: "1.10"
      """

  Scenario: A list needs its brackets
    When I run "ticket set tid_1_e tried slug"
    Then the command should fail
    And stderr should contain "tried must be a list [a, b]"

  Scenario: Text that YAML would misread is quoted in the file
    When I run "ticket set tid_1_e next_step 'human: say yes'"
    Then the command should succeed
    And the file of ticket "tid_1_e" should have the line
      """
      next_step: "human: say yes"
      """

  Scenario Outline: One word that YAML would read as another type is quoted in the file
    When I run "ticket set tid_1_e next_step <word>"
    Then the file of ticket "tid_1_e" should have the line
      """
      next_step: "<word>"
      """

    Examples:
      | word       |
      | true       |
      | 1.10       |
      | 2026-12-25 |

  Scenario: A text with double quotes is stored without escapes
    When I run "ticket set tid_1_e next_step 'say \"hi\"'"
    Then the file of ticket "tid_1_e" should have the line
      """
      next_step: 'say "hi"'
      """

  Scenario: A forgotten value does not take the next flag
    When I run "ticket set tid_1_e --mechanic --check_after=2026-12-25"
    Then the command should fail
    And stderr should contain "option '--mechanic' requires a value"
    And ticket "tid_1_e" should not have field "mechanic"

  Scenario: A forgotten value does not take a mistyped flag
    When I run "ticket set tid_1_e --mechanic --wlak=short"
    Then the command should fail
    And stderr should contain "option '--mechanic' requires a value"
    And ticket "tid_1_e" should not have field "mechanic"

  Scenario: An unquoted text is refused instead of cut at its first word
    When I run "ticket set tid_1_e next_step wait for it"
    Then the command should fail
    And stderr should contain "Put a value with spaces in quotes"

  Scenario: A field without a type still takes any value
    When I run "ticket set tid_1_e mechanic 'any: thing'"
    Then the command should succeed
    And the file of ticket "tid_1_e" should have the line
      """
      mechanic: any: thing
      """

  Scenario: create refuses a wrong value and writes no ticket
    When I run "ticket create 'Second' --walk heavy"
    Then the command should fail
    And stderr should contain "walk must be one of: none, short"

  Scenario: create checks a leader that the config declares with a type
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader", "type": "enum", "values": ["bob"]}]}
      """
    When I run "ticket create 'Second' --leader nobody"
    Then the command should fail
    And stderr should contain "leader must be one of: bob"

  Scenario: A filter finds a text whose file line holds escapes
    Given a raw ticket file "escaped.md" exists with content
      """
      ---
      id: tid_2_e
      title: "Escaped"
      status: open
      next_step: "say \"hi\""
      ---
      """
    When I run "ticket ls --next_step='say \"hi\"'"
    Then the output should contain "tid_2_e"

  Scenario: A filter finds a text that another YAML tool wrote in single quotes
    Given a raw ticket file "single.md" exists with content
      """
      ---
      id: tid_2_e
      title: "Single"
      status: open
      next_step: 'human: don''t go'
      ---
      """
    When I run "ticket ls --next_step=\"human: don't go\""
    Then the output should contain "tid_2_e"

  Scenario: check accepts a block list with a comment on its key line
    Given a raw ticket file "block.md" exists with content
      """
      ---
      id: tid_2_e
      title: "Block"
      status: open
      tried: # why
        - a
      ---
      """
    When I run "ticket check"
    Then the output should be empty

  Scenario: Several fields make one commit
    Given a ticket config in "." with content
      """
      {"commit_ticket_changes": true, "fields": [{"name": "walk"}, {"name": "mechanic"}]}
      """
    And the scenario repository has a commit identity and an initial commit
    When I run "ticket set tid_1_e --walk short --mechanic m-7"
    Then the command should succeed
    And the last commit message should be "ticket: set walk=short mechanic=m-7 tid_1_e \"First\""

  Scenario: check lists an old value the type refuses
    Given a raw ticket file "old.md" exists with content
      """
      ---
      id: tid_2_e
      title: "Old"
      status: closed
      walk: light
      ---
      """
    When I run "ticket check"
    Then the command should succeed
    And the output should be "tid_2_e [closed] walk 'light' must be one of: none, short"

  Scenario: Help shows each field's values and help line
    When I run "ticket help"
    Then the output should contain "walk: one of: none, short. Heaviest run it needs."

  Scenario: A type nobody knows fails with the config's path
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "walk", "type": "number"}]}
      """
    When I run "ticket ls"
    Then the command should fail
    And stderr should contain the text
      """
      has the field "walk" with "type": "number", which must be one of: text, enum, date, list
      """
