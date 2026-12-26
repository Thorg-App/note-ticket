Feature: List fields saved as YAML block lists
  Obsidian's Properties editor rewrites every list field of a ticket from `[a, b]` to a block
  list, one `  - item` line each, with quotes where YAML needs them. Both forms mean the same.

  Background:
    Given a clean tickets directory
    And a ticket exists with ID "blk-002" and title "Dependency"
    And a ticket exists with ID "blk-003" and title "Other"
    And a raw ticket file "edited-in-obsidian.md" exists with content
      """
      ---
      id: blk-001
      title: 'Say "hi"'
      status: open
      deps:
        - blk-002
      links:
        - blk-003
      type: task
      priority: 2
      merged_commits:
        - app:1a2b3c4
        - docs:5d6e7f8
      tags:
        - pinned
        - "2024"
      ---
      Body
      """

  # --- Reading ---

  Scenario: A block-form dep keeps a ticket out of ready
    When I run "ticket ready"
    Then the output should not contain "blk-001"

  Scenario: A block-form dep makes a ticket blocked
    When I run "ticket blocked"
    Then the output should contain "blk-001"
    And the output should contain "<- [blk-002]"

  Scenario: queue names a block-form dep that is not closed
    When I run "ticket queue blk-001"
    Then the command should succeed
    And the output should contain "Waits on: blk-002 [open]"

  Scenario: A block-form dep on a queued ticket keeps it out of next
    Given ticket "blk-001" has status "queued"
    When I run "ticket next"
    Then the output should not contain "blk-001"

  Scenario: A block-form queued_behind holds the ticket
    Given ticket "blk-002" has status "queued"
    And ticket "blk-003" has status "queued"
    And ticket "blk-002" has frontmatter line "queued_behind:"
    And ticket "blk-002" has frontmatter line "  - blk-003"
    When I run "ticket next"
    Then the output should contain "blk-003"
    And the output should not contain "blk-002"

  Scenario Outline: ls -T finds a block-form tag, quoted or not
    When I run "ticket ls -T <tag>"
    Then the output should contain "blk-001"

    Examples:
      | tag    |
      | pinned |
      | 2024   |

  Scenario: show lists block-form links
    When I run "ticket show blk-001"
    Then the output should contain "- blk-003 [open] Other"

  Scenario Outline: query emits a block list as an array, undeclared fields too
    When I run "ticket query '<filter>'"
    Then the output should contain "blk-001"

    Examples:
      | filter                                                   |
      | .deps == [\"blk-002\"]                                   |
      | .tags == [\"pinned\", \"2024\"]                          |
      | .merged_commits == [\"app:1a2b3c4\", \"docs:5d6e7f8\"]   |

  # --- Updating ---

  Scenario: dep keeps the block-form deps and leaves no item lines behind
    When I run "ticket dep blk-001 blk-003"
    Then the command should succeed
    And ticket "blk-001" should have field "deps" with value "[blk-002, blk-003]"
    And ticket "blk-001" should contain "blk-002" exactly 1 time

  Scenario: undep removes a block-form dep
    When I run "ticket undep blk-001 blk-002"
    Then the command should succeed
    And ticket "blk-001" should have field "deps" with value "[]"
    And ticket "blk-001" should contain "blk-002" exactly 0 times

  Scenario: link keeps the block-form links
    When I run "ticket link blk-001 blk-002"
    Then the command should succeed
    And ticket "blk-001" should have field "links" with value "[blk-003, blk-002]"
    And ticket "blk-001" should contain "blk-003" exactly 1 time

  Scenario: link keeps the quotes a hand-added item needs
    Given a raw ticket file "with-note-link.md" exists with content
      """
      ---
      id: blk-004
      title: "Note link"
      status: open
      links:
        - "[[My note]]"
      ---
      """
    When I run "ticket link blk-004 blk-003"
    Then the command should succeed
    And ticket "blk-004" should contain "[[My note]]"
    And ticket "blk-004" should contain "blk-003]"

  Scenario: Setting and removing a declared block-form field takes its items along
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "merged_commits"}]}
      """
    When I run "ticket set blk-001 merged_commits app:9f9f9f9"
    Then ticket "blk-001" should have field "merged_commits" with value "app:9f9f9f9"
    And ticket "blk-001" should contain "1a2b3c4" exactly 0 times

  Scenario: A command that changes another field leaves the block lists as they are
    When I run "ticket start blk-001"
    Then the command should succeed
    And ticket "blk-001" should contain "  - pinned"
    And ticket "blk-001" should contain "  - blk-002"
