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
      {"fields": [{"name": "walk"}, {"name": "mechanic"}]}
      """
    When I run "ticket create 'Fields ticket' --mechanic m-7"
    Then the command should succeed
    And the created ticket should have field "mechanic" with value "m-7"

  Scenario: Declared fields are written in config order, right before tags
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "walk"}, {"name": "mechanic"}]}
      """
    When I run "ticket create 'Order ticket' --mechanic m-7 --walk w-1"
    Then the command should succeed
    And the created ticket frontmatter keys should end with "walk, mechanic, tags"

  Scenario: A declared field given an empty value writes no line
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "walk"}]}
      """
    When I run "ticket create 'Empty walk' --walk ''"
    Then the command should succeed
    And the created ticket should not have field "walk"

  Scenario: Without a config an undeclared field flag stays an unknown option
    When I run "ticket create 'No config' --mechanic bob"
    Then the command should fail
    And stderr should contain "Unknown option: --mechanic"

  Scenario: A config without fields keeps an undeclared field flag unknown
    Given a ticket config in "." with content
      """
      {"tags_required": false}
      """
    When I run "ticket create 'No fields' --mechanic bob"
    Then the command should fail
    And stderr should contain "Unknown option: --mechanic"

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
      {"fields": [{"name": "walk"}]}
      """
    And a ticket exists with ID "set-001" and title "Set me"
    When I run "ticket set set-001 walk bob"
    Then the command should succeed
    And the output should be "Updated set-001 walk -> bob"
    And ticket "set-001" should have field "walk" with value "bob"

  Scenario: set without a value removes a declared field
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "walk"}]}
      """
    And a ticket exists with ID "set-001" and title "Set me"
    When I run "ticket set set-001 walk bob"
    And I run "ticket set set-001 walk"
    Then the command should succeed
    And ticket "set-001" should not have field "walk"

  Scenario: set writes the assignee without any declaration
    Given a ticket exists with ID "set-001" and title "Set me"
    When I run "ticket set set-001 assignee carol"
    Then ticket "set-001" should have field "assignee" with value "carol"

  Scenario: set refuses a field that is not declared
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "mechanic"}]}
      """
    And a ticket exists with ID "set-001" and title "Set me"
    When I run "ticket set set-001 status closed"
    Then the command should fail
    And stderr should contain "field 'status' cannot be set. Settable fields: assignee, priority, leader, mechanic"

  # --- listing filters ---

  Scenario: ls filters by a declared field with an inline value
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "walk"}]}
      """
    And a ticket exists with ID "led-001" and title "Bob leads"
    And a ticket exists with ID "led-002" and title "Ann leads"
    When I run "ticket set led-001 walk bob"
    And I run "ticket set led-002 walk ann"
    And I run "ticket ls --walk=bob"
    Then the output should not contain "led-002"

  Scenario: ls filters by a declared field with a separate value
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "walk"}]}
      """
    And a ticket exists with ID "led-001" and title "Bob leads"
    And a ticket exists with ID "led-002" and title "Ann leads"
    When I run "ticket set led-001 walk bob"
    And I run "ticket set led-002 walk ann"
    And I run "ticket ls --walk bob"
    Then the output should contain "led-001"

  Scenario: ready filters by a declared field
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "walk"}]}
      """
    And a ticket exists with ID "led-001" and title "Bob leads"
    And a ticket exists with ID "led-002" and title "Nobody leads"
    When I run "ticket set led-001 walk bob"
    And I run "ticket ready --walk=bob"
    Then the output line count should be 1

  # --- leader: built in, no declaration needed ---

  Scenario: create writes the leader right before tags
    When I run "ticket create 'Led' --leader ann --tags ops"
    Then the command should succeed
    And the created ticket should have field "leader" with value "ann"
    And the created ticket frontmatter keys should end with "leader, tags"

  Scenario: create without a leader writes no leader line
    When I run "ticket create 'Nobody leads'"
    Then the created ticket should not have field "leader"

  Scenario: The leader comes before the declared fields
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "walk"}]}
      """
    When I run "ticket create 'Led' --walk w-1 --leader ann"
    Then the created ticket frontmatter keys should end with "leader, walk, tags"

  Scenario: set writes the leader
    Given a ticket exists with ID "led-001" and title "Lead me"
    When I run "ticket set led-001 leader ann"
    Then the output should be "Updated led-001 leader -> ann"
    And ticket "led-001" should have field "leader" with value "ann"

  Scenario: set without a value removes the leader
    Given a ticket exists with ID "led-001" and title "Lead me"
    And ticket "led-001" has frontmatter line "leader: ann"
    When I run "ticket set led-001 leader"
    Then ticket "led-001" should not have field "leader"

  Scenario Outline: Every list command filters by the leader
    Given a ticket exists with ID "led-001" and title "Ann leads"
    And a ticket exists with ID "led-002" and title "Bob leads"
    And a ticket exists with ID "led-003" and title "Not closed"
    And ticket "led-001" has frontmatter line "leader: ann"
    And ticket "led-002" has frontmatter line "leader: bob"
    And ticket "led-001" has status "<status>"
    And ticket "led-002" has status "<status>"
    And ticket "led-001" depends on "<dep>"
    And ticket "led-002" depends on "<dep>"
    When I run "ticket <command> <flag>"
    Then the output should contain "led-001"
    And the output should not contain "led-002"

    Examples:
      | command | status | dep     | flag         |
      | ls      | open   | led-003 | --leader=ann |
      | ls      | open   | led-003 | --leader ann |
      | blocked | open   | led-003 | --leader=ann |
      | queued  | queued | led-003 | --leader=ann |
      | closed  | closed | led-003 | --leader=ann |

  Scenario Outline: ready and next filter by the leader
    Given a ticket exists with ID "led-001" and title "Ann leads"
    And a ticket exists with ID "led-002" and title "Bob leads"
    And ticket "led-001" has frontmatter line "leader: ann"
    And ticket "led-002" has frontmatter line "leader: bob"
    And ticket "led-001" has status "<status>"
    And ticket "led-002" has status "<status>"
    When I run "ticket <command> --leader=ann"
    Then the output should contain "led-001"
    And the output should not contain "led-002"

    Examples:
      | command | status |
      | ready   | open   |
      | next    | queued |

  # --- leader: a config from before it was built in still declares it (the live honk config) ---

  Scenario: The honk config writes one leader line, where it was before
    Given a ticket config in "." with content
      """
      {
        "use_this_repo_tickets_for_all_subdirectories": true,
        "fields": [
          {"name": "leader"},
          {"name": "mechanic"},
          {"name": "workhorse"},
          {"name": "walk"},
          {"name": "advisor"},
          {"name": "merged_commits"}
        ],
        "default_assignee_from_git": false,
        "tags_required": true,
        "commit_ticket_changes": true,
        "done_statuses": ["closed__merged-master", "closed__dropped"],
        "plain_close_refused_for_tags": ["agent-task"],
        "plain_close_hint": "closed__merged-leader-master: merged onto a <focus>-master only (usually set by honk.agent.merge_branch.land). closed__merged-master: its commits are in master (prefer honk.agent.task.close_merged_master <id>, which checks it). closed__dropped: ended without a merge."
      }
      """
    When I run "ticket create 'Honk' --tags t --merged_commits c --mechanic m --leader ann"
    Then the created ticket frontmatter keys should end with "created_from_dir, leader, mechanic, merged_commits, tags"

  Scenario: The honk config lists leader once as settable
    Given a ticket config in "." with content
      """
      {
        "use_this_repo_tickets_for_all_subdirectories": true,
        "fields": [
          {"name": "leader"},
          {"name": "mechanic"},
          {"name": "workhorse"},
          {"name": "walk"},
          {"name": "advisor"},
          {"name": "merged_commits"}
        ],
        "default_assignee_from_git": false,
        "tags_required": true,
        "commit_ticket_changes": true,
        "done_statuses": ["closed__merged-master", "closed__dropped"],
        "plain_close_refused_for_tags": ["agent-task"],
        "plain_close_hint": "closed__merged-leader-master: merged onto a <focus>-master only (usually set by honk.agent.merge_branch.land). closed__merged-master: its commits are in master (prefer honk.agent.task.close_merged_master <id>, which checks it). closed__dropped: ended without a merge."
      }
      """
    And a ticket exists with ID "set-001" and title "Set me"
    When I run "ticket set set-001 status closed"
    Then stderr should contain "Settable fields: assignee, priority, leader, mechanic, workhorse, walk, advisor, merged_commits"

  Scenario: A declared leader that is required is still required
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader", "required": true}]}
      """
    When I run "ticket create 'Nobody leads'"
    Then the command should fail
    And stderr should contain "this ticket store requires leader: pass --leader <value>"

  Scenario: A declared required leader that is given is accepted
    Given a ticket config in "." with content
      """
      {"fields": [{"name": "leader", "required": true}]}
      """
    When I run "ticket create 'Led' --leader ann"
    Then the created ticket should have field "leader" with value "ann"

  Scenario Outline: Both helps name the leader
    When I run "ticket <help>"
    Then the output should contain "--leader"
    And the output should contain "Optional keys: assignee, leader,"

    Examples:
      | help            |
      | help            |
      | --help-full-cli |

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
