Feature: promote tickets whose recorded commits are merged
  `ticket promote --from <status> --to <status> --commits-field <field> --into <ref>` moves
  every `--from` ticket whose `<field>` entries (`<repo dir>:<sha>`, the dir relative to the
  directory holding `_tickets`) are ALL ancestors of `<ref>` in their repo to `--to`.

  Background:
    Given a clean tickets directory
    And a ticket config in "." with content
      """
      {"done_statuses": ["closed__leader", "closed__master"], "plain_close_refused_for_tags": ["agent-task"]}
      """
    And a git repository "app" with commit "landed" on main and commit "pending" only on branch "side"
    And a ticket exists with ID "pro-001" and title "Landed work"
    And ticket "pro-001" has status "closed__leader"

  Scenario: A ticket whose every commit is in the ref is promoted
    Given ticket "pro-001" has frontmatter line "merged_commits: [app:<sha of landed>]"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then the command should succeed
    And ticket "pro-001" should have status "closed__master"

  Scenario: A promoted ticket is printed as one row
    Given ticket "pro-001" has frontmatter line "merged_commits: [app:<sha of landed>]"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then the output should be "pro-001 [closed__master] Landed work"

  Scenario: The promotion restamps status_updated_iso
    Given ticket "pro-001" has frontmatter line "merged_commits: [app:<sha of landed>]"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then ticket "pro-001" should have a "status_updated_iso" timestamp stamped during this scenario

  Scenario: A second run promotes nothing
    Given ticket "pro-001" has frontmatter line "merged_commits: [app:<sha of landed>]"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    And I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then the command should succeed
    And the output should be empty

  Scenario: A single scalar entry is accepted
    Given ticket "pro-001" has frontmatter line "merged_commits: app:<sha of landed>"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then ticket "pro-001" should have status "closed__master"

  Scenario: Entries saved as a YAML block list are all checked
    Given ticket "pro-001" has frontmatter line "merged_commits:"
    And ticket "pro-001" has frontmatter line "  - app:<sha of landed>"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then ticket "pro-001" should have status "closed__master"

  Scenario: A ticket with one commit not yet in the ref stays
    Given ticket "pro-001" has frontmatter line "merged_commits: [app:<sha of landed>, app:<sha of pending>]"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then the command should succeed
    And ticket "pro-001" should have status "closed__leader"

  Scenario: A ticket in another status is not promoted
    Given ticket "pro-001" has status "in_progress"
    And ticket "pro-001" has frontmatter line "merged_commits: [app:<sha of landed>]"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then ticket "pro-001" should have status "in_progress"

  Scenario: A ticket with no entries never promotes
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then the command should succeed
    And ticket "pro-001" should have status "closed__leader"

  Scenario: A missing repo dir warns naming the ticket and entry, and the ticket stays
    Given ticket "pro-001" has frontmatter line "merged_commits: [gone:<sha of landed>]"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then the command should succeed
    And stderr should contain "Warning: ticket pro-001 merged_commits entry 'gone:"
    And stderr should contain "its repo dir does not exist. It stays closed__leader."
    And ticket "pro-001" should have status "closed__leader"

  Scenario: An unknown sha warns and the ticket stays
    Given ticket "pro-001" has frontmatter line "merged_commits: [app:deadbeef]"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then stderr should contain "entry 'app:deadbeef': the commit is not known in its repo"
    And ticket "pro-001" should have status "closed__leader"

  Scenario: An unknown ref warns and the ticket stays
    Given ticket "pro-001" has frontmatter line "merged_commits: [app:<sha of landed>]"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into no-such-ref"
    Then the command should succeed
    And stderr should contain "the ref 'no-such-ref' is not known in its repo"
    And ticket "pro-001" should have status "closed__leader"

  Scenario: An entry without a colon warns and the ticket stays
    Given ticket "pro-001" has frontmatter line "merged_commits: [deadbeef]"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then stderr should contain "entry 'deadbeef': not <repo dir>:<sha>"
    And ticket "pro-001" should have status "closed__leader"

  Scenario: A problem on one ticket does not stop the others
    Given a ticket exists with ID "pro-002" and title "Broken entry"
    And ticket "pro-002" has status "closed__leader"
    And ticket "pro-002" has frontmatter line "merged_commits: [gone:deadbeef]"
    And ticket "pro-001" has frontmatter line "merged_commits: [app:<sha of landed>]"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then ticket "pro-001" should have status "closed__master"

  Scenario: Promoting to plain closed is refused for a ticket with a refused tag
    Given ticket "pro-001" has frontmatter line "merged_commits: [app:<sha of landed>]"
    And ticket "pro-001" has frontmatter line "tags: [agent-task]"
    When I run "ticket promote --from closed__leader --to closed --commits-field merged_commits --into main"
    Then the command should succeed
    And stderr should contain "Warning: ticket pro-001 is tagged 'agent-task'; plain 'closed' is refused for it."
    And ticket "pro-001" should have status "closed__leader"

  Scenario: A missing flag is a usage error
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits"
    Then the command should fail
    And stderr should contain "Usage: ticket promote --from <status> --to <status> --commits-field <field> --into <ref>"

  Scenario: A --to that status would refuse is an error
    When I run "ticket promote --from closed__leader --to 'bad status' --commits-field merged_commits --into main"
    Then the command should fail
    And stderr should contain "invalid status 'bad status'"

  Scenario: With commit_ticket_changes the promoted ticket is committed
    Given a ticket config in "." with content
      """
      {"done_statuses": ["closed__leader", "closed__master"], "commit_ticket_changes": true}
      """
    And the scenario repository has a commit identity and an initial commit
    And ticket "pro-001" has frontmatter line "merged_commits: [app:<sha of landed>]"
    When I run "ticket promote --from closed__leader --to closed__master --commits-field merged_commits --into main"
    Then the last commit message should be "ticket: promote closed__master pro-001 \"Landed work\""
