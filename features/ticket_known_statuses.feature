Feature: Only known statuses for listed tags ("known_statuses_only_for_tags")
  A custom status nobody configured (e.g. a guessed "waiting_on_deps") is read by no queue, so
  the ticket is never started. Tickets with a listed tag refuse it; other tickets keep custom statuses.

  Background:
    Given a clean tickets directory
    And a ticket config in "." with content
      """
      {"done_statuses": ["closed__merged"], "plain_close_refused_for_tags": ["agent-task"], "known_statuses_only_for_tags": ["agent-task"]}
      """
    And a ticket exists with ID "task-001" and title "Agent work"
    And ticket "task-001" has frontmatter line "tags: [agent-task]"

  Scenario: An unknown status is refused and the file is unchanged
    Given I remember the file of ticket "task-001"
    When I run "ticket status task-001 waiting_on_deps"
    Then the command should fail
    And stderr should contain "tagged 'agent-task'; status 'waiting_on_deps' is refused for it. Use one of: open, in_progress, punted, queued, closed__merged, closed__merged-leader-master, closed__dropped"
    And stderr should contain "Waits on deps? Use `ticket queue task-001`: it starts once they are closed."
    And the file of ticket "task-001" should be unchanged

  Scenario Outline: A built-in or configured status is allowed
    When I run "ticket status task-001 <status>"
    Then the command should succeed

    Examples:
      | status                       |
      | in_progress                  |
      | punted                       |
      | queued                       |
      | closed__merged               |
      | closed__merged-leader-master |
      | closed__dropped              |

  Scenario: A ticket without a listed tag keeps custom statuses
    Given a ticket exists with ID "other-001" and title "Other"
    When I run "ticket status other-001 waiting_on_deps"
    Then the command should succeed

  Scenario: promote skips a ticket it may not give that status
    Given a git repository "app" with commit "landed" on main and commit "pending" only on branch "side"
    And ticket "task-001" has frontmatter line "merged_commits: [app:<sha of landed>]"
    When I run "ticket promote --from open --to p2 --commits-field merged_commits --into main"
    Then ticket "task-001" should have status "open"
    And stderr should contain "status 'p2' is refused for it"
