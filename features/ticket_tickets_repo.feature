Feature: One tickets repo for many folders
  As a teammate
  I want every ticket command, from any folder, to use one shared tickets repo
  So that everyone sees the same tickets

  Background:
    Given a clean tickets directory
    And a tickets repo at "clones/shared" with ticket "shared-001" titled "Shared ticket"

  # use-repo: the global config

  Scenario: use-repo makes a folder outside every git repo use the tickets repo
    Given the test root is not a git repository
    When I run "ticket use-repo clones/shared"
    And I am in subdirectory "anywhere"
    And I run "ticket ls"
    Then the command should succeed
    And the output should contain "shared-001"

  Scenario: use-repo wins over the git root
    Given a ticket exists with ID "own-001" and title "Own ticket"
    When I run "ticket use-repo clones/shared"
    And I run "ticket ls"
    Then the output should contain "shared-001"
    And the output should not contain "own-001"

  Scenario: use-repo says what it wrote
    When I run "ticket use-repo clones/shared"
    Then the command should succeed
    And the output should contain "/clones/shared (written to "
    And the global ticket config should name the repo "clones/shared"

  Scenario: use-repo keeps the other keys of the global config
    Given the global ticket config is
      """
      {"note": "mine", "tickets_repo": "/old"}
      """
    When I run "ticket use-repo clones/shared"
    Then the global ticket config should name the repo "clones/shared"
    And the global ticket config should have "note" set to "mine"

  Scenario: use-repo refuses a folder that is not a git repo
    Given I am in subdirectory "."
    And the test root is not a git repository
    When I run "ticket use-repo ."
    Then the command should fail
    And stderr should contain "is not a git repo"
    And there should be no global ticket config

  Scenario: use-repo refuses a folder inside a git repo and names the root
    When I run "ticket use-repo clones/shared/_tickets"
    Then the command should fail
    And stderr should contain "is not the root of a git repo; its root is"
    And there should be no global ticket config

  Scenario: use-repo without a folder prints its usage
    When I run "ticket use-repo"
    Then the command should fail
    And stderr should contain "Usage: "

  Scenario: A tickets repo that is gone is an error, never the git root
    Given a ticket exists with ID "own-001" and title "Own ticket"
    And the global ticket config is
      """
      {"tickets_repo": "~/gone"}
      """
    When I run "ticket ls"
    Then the command should fail
    And stderr should contain "/gone does not exist"
    And stderr should contain "ticket use-repo <dir>"
    And the output should not contain "own-001"

  Scenario: The store rules come from the tickets repo's own config
    Given a ticket config in "clones/shared" with content
      """
      {"fields": [{"name": "mechanic"}], "tags_required": true}
      """
    When I run "ticket use-repo clones/shared"
    And I run "ticket create 'No tags'"
    Then the command should fail
    And stderr should contain "requires tags"

  Scenario: With the global config, created_from_dir is the repo folder name and the path in it
    Given a nested git repository exists in subdirectory "app"
    When I run "ticket use-repo clones/shared"
    And I am in subdirectory "app/src/ui"
    And I run "ticket create 'From the app'"
    Then the created ticket should have field "created_from_dir" with value "app/src/ui"
    And the created ticket should live in the tickets directory of "clones/shared"

  Scenario: A folder config wins over the global config, also under HOME
    Given HOME is the test root
    And the global ticket config is
      """
      {"tickets_repo": "clones/shared"}
      """
    And a ticket config in "top" sets the shared-store flag to true
    And I am in subdirectory "top/sub"
    When I run "ticket create 'In the folder store'"
    Then the created ticket should live in the tickets directory of "top"

  # tickets_repo in a folder's config

  Scenario: A folder config sends the folder and everything below it to the tickets repo
    Given a ticket config in "top" with content
      """
      {"tickets_repo": "../clones/shared"}
      """
    And a nested git repository exists in subdirectory "top/app"
    And I am in subdirectory "top/app/src"
    When I run "ticket create 'From below'"
    Then the created ticket should live in the tickets directory of "clones/shared"
    And the created ticket should have field "created_from_dir" with value "app/src"

  Scenario: promote finds the code repos below the folder that redirects
    Given a ticket config in "top" with content
      """
      {"tickets_repo": "../clones/shared"}
      """
    And a code repo at "top/app" whose commit is recorded in ticket "shared-001" as "app"
    And I am in subdirectory "top"
    When I run "ticket promote --from open --to closed --commits-field merged_commits --into HEAD"
    Then the command should succeed
    And stderr should be empty
    And the output should contain "shared-001 [closed]"

  Scenario: A ticket change is committed in the repo that physically holds the file
    Given a ticket config in "clones/shared" with content
      """
      {"commit_ticket_changes": true}
      """
    And "_tickets" in "top" is a symlink to the tickets of "clones/shared"
    And a ticket config in "top" with content
      """
      {"use_this_repo_tickets_for_all_subdirectories": true, "commit_ticket_changes": true}
      """
    And I am in subdirectory "top"
    When I run "ticket start shared-001"
    Then the command should succeed
    And the last commit message of "clones/shared" should be "ticket: start shared-001"

  # help names the store and why

  Scenario: Help names the tickets repo and the global config that chose it
    When I run "ticket use-repo clones/shared"
    And I run "ticket help"
    Then the output should contain the tickets directory of "clones/shared"
    And the output should contain "in your global config"

  Scenario: Help names the folder config that chose the tickets repo
    Given a ticket config in "." with content
      """
      {"tickets_repo": "clones/shared"}
      """
    When I run "ticket help"
    Then the output should contain the tickets directory of "clones/shared"
    And the output should contain the ticket config path of "."

  Scenario: Help still prints when the tickets repo is gone
    Given a ticket config in "." with content
      """
      {"tickets_repo": "gone"}
      """
    When I run "ticket help"
    Then the command should succeed
    And the output should contain "/gone does not exist"
