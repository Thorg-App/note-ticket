Feature: Ticket Directory Resolution
  As a user
  I want tk to anchor _tickets at the git repository root
  So that I can run commands from any subdirectory of my project

  Background:
    Given a clean tickets directory

  Scenario: Find tickets from repo root
    Given a ticket exists with ID "test-0001" and title "Test ticket"
    When I run "ticket ls"
    Then the command should succeed
    And the output should contain "test-0001"

  Scenario: Find tickets from a subdirectory
    Given a ticket exists with ID "test-0001" and title "Test ticket"
    And I am in subdirectory "src/components"
    When I run "ticket ls"
    Then the command should succeed
    And the output should contain "test-0001"

  Scenario: Find tickets from a deeply nested subdirectory
    Given a ticket exists with ID "test-0001" and title "Test ticket"
    And I am in subdirectory "src/components/ui"
    When I run "ticket ls"
    Then the command should succeed
    And the output should contain "test-0001"

  Scenario: Create initializes _tickets at the repo root from a subdirectory
    Given the tickets directory does not exist
    And I am in subdirectory "src/components"
    When I run "ticket create 'Repo root ticket'"
    Then the command should succeed
    And the output should be valid JSON with an id field
    And tickets directory should exist in test root

  Scenario: Error when no tickets directory for read command
    Given the tickets directory does not exist
    When I run "ticket ls"
    Then the command should fail
    And the output should contain "does not exist"

  # `create` is the ONLY command allowed to bring _tickets into being (bash WRITE_COMMANDS),
  # besides `sync` in a tickets repo (ticket_sync.feature).
  # A mutation that let every write command mkdir it would turn a typo'd repo into a new,
  # empty ticket store instead of an error.
  Scenario: Error when no tickets directory for a write command
    Given the tickets directory does not exist
    When I run "ticket close some-id"
    Then the command should fail
    And the output should contain "does not exist"

  Scenario: Error when not inside a git repository
    Given the tickets directory does not exist
    And the test root is not a git repository
    When I run "ticket ls"
    Then the command should fail
    And the output should contain "not inside a git repository"

  # Divergence #21: the env override bash had is gone — the git root always wins, even for a
  # shell that still exports the old variable.
  Scenario: TICKETS_DIR env var is ignored
    Given a ticket exists with ID "root-0001" and title "Root ticket"
    And a separate tickets directory exists at "other-tickets" with ticket "other-0001" titled "Other ticket"
    And I am in subdirectory "src"
    When I run "ticket ls" with TICKETS_DIR set to "other-tickets"
    Then the command should succeed
    And the output should contain "root-0001"
    And the output should not contain "other-0001"

  Scenario: Show command works from subdirectory
    Given a ticket exists with ID "test-0001" and title "Test ticket"
    And I am in subdirectory "src"
    When I run "ticket show test-0001"
    Then the command should succeed
    And the output should contain "id: test-0001"

  Scenario: Dep command works from subdirectory
    Given a ticket exists with ID "task-0001" and title "Main task"
    And a ticket exists with ID "task-0002" and title "Dependency"
    And I am in subdirectory "lib"
    When I run "ticket dep task-0001 task-0002"
    Then the command should succeed
    And the output should contain "Added dependency"

  Scenario: Help command works without a git repository
    Given the tickets directory does not exist
    And the test root is not a git repository
    When I run "ticket help"
    Then the command should succeed
    And the output should contain "minimal ticket system"

  # An unrecognized name is a USAGE problem, not a repository problem, so it is answered
  # without ever resolving the tickets directory.
  # BEHAVIOR CHANGE from the bash script (T6): bash's dispatch resolved the directory first,
  # so `tk bogus` outside a repo answered "tickets directory ... does not exist" and never
  # mentioned the unknown command. That ordering was an accident of the dispatch, not a
  # decision. See the PHASE_A notes for the ts-port-6 ticket.
  Scenario: An unknown command is reported without needing a tickets directory
    Given the tickets directory does not exist
    And the test root is not a git repository
    When I run "ticket bogus"
    Then the command should fail
    And stderr should contain "Unknown command: bogus"
    And the output should not contain "does not exist"

  Scenario: Help usage line names the invoked script
    When I run "ticket help"
    Then the command should succeed
    And the output should contain "Usage: ticket <command> [args]"

  # Nested repository (submodule) boundary scenarios

  Scenario: Nested repository does not use parent repo tickets
    Given a ticket exists with ID "outer-001" and title "Outer ticket"
    And a nested git repository exists in subdirectory "inner-repo"
    And I am in subdirectory "inner-repo/deep/path"
    When I run "ticket ls"
    Then the command should fail
    And the output should contain "does not exist"

  Scenario: Create in nested repository initializes there, not in the parent
    Given a ticket exists with ID "parent-001" and title "Parent ticket"
    And a nested git repository exists in subdirectory "my-submodule"
    And I am in subdirectory "my-submodule"
    When I run "ticket create 'Submodule ticket'"
    Then the command should succeed
    And the output should be valid JSON with an id field
    And tickets directory should exist in subdirectory "my-submodule"

  # Shared-store config: `<dir>/.config/ticket/ticket_config.json` with
  # "use_this_repo_tickets_for_all_subdirectories": true makes `<dir>/_tickets` the ONE store for
  # every directory below it, across nested repos (submodules) and their worktrees.

  Scenario: Shared-store config lets a nested repo list the outer tickets
    Given a ticket exists with ID "outer-001" and title "Outer ticket"
    And a ticket config in "." sets the shared-store flag to true
    And a nested git repository exists in subdirectory "honk-router"
    And I am in subdirectory "honk-router/src"
    When I run "ticket ls"
    Then the command should succeed
    And the output should contain "outer-001"

  Scenario: Shared-store config makes create in a nested repo write the outer store
    Given a ticket config in "." sets the shared-store flag to true
    And a nested git repository exists in subdirectory "honk-router"
    And I am in subdirectory "honk-router/src"
    When I run "ticket create 'Shared ticket'"
    Then the command should succeed
    And the created ticket should live in the tickets directory of "."

  Scenario: Shared-store config reaches a worktree nested inside a submodule
    Given a ticket config in "." sets the shared-store flag to true
    And a nested git repository exists in subdirectory "honk-router"
    And a nested git repository exists in subdirectory "honk-router/.worktree/feature"
    And I am in subdirectory "honk-router/.worktree/feature/src"
    When I run "ticket create 'Worktree ticket'"
    Then the command should succeed
    And the created ticket should live in the tickets directory of "."

  Scenario: The topmost shared-store config wins
    Given a ticket exists with ID "outer-001" and title "Outer ticket"
    And a ticket config in "." sets the shared-store flag to true
    And a nested git repository exists in subdirectory "inner-repo"
    And a ticket config in "inner-repo" sets the shared-store flag to true
    And a separate tickets directory exists at "inner-repo/_tickets" with ticket "inner-001" titled "Inner ticket"
    And I am in subdirectory "inner-repo/src"
    When I run "ticket ls"
    Then the command should succeed
    And the output should contain "outer-001"
    And the output should not contain "inner-001"

  Scenario: Shared-store flag false keeps the nested repo's own store
    Given a ticket exists with ID "outer-001" and title "Outer ticket"
    And a ticket config in "." sets the shared-store flag to false
    And a nested git repository exists in subdirectory "inner-repo"
    And I am in subdirectory "inner-repo/deep/path"
    When I run "ticket ls"
    Then the command should fail
    And the output should contain "does not exist"

  # A skipped broken config would silently scatter tickets back into each repo.
  Scenario: Invalid JSON in a ticket config fails and names the config
    Given a ticket exists with ID "outer-001" and title "Outer ticket"
    And a ticket config in "." with content
      """
      {"use_this_repo_tickets_for_all_subdirectories": true,
      """
    When I run "ticket ls"
    Then the command should fail
    And stderr should contain ".config/ticket/ticket_config.json is not valid JSON"

  Scenario: A non-boolean shared-store flag fails and names the config
    Given a ticket exists with ID "outer-001" and title "Outer ticket"
    And a ticket config in "." with content
      """
      {"use_this_repo_tickets_for_all_subdirectories": "yes"}
      """
    When I run "ticket ls"
    Then the command should fail
    And stderr should contain ".config/ticket/ticket_config.json has"

  Scenario: Shared-store config works without a git repository
    Given a ticket exists with ID "outer-001" and title "Outer ticket"
    And the test root is not a git repository
    And a ticket config in "." sets the shared-store flag to true
    And I am in subdirectory "src"
    When I run "ticket ls"
    Then the command should succeed
    And the output should contain "outer-001"
