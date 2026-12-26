Feature: Help for agents
  `help` is the short, setup-aware guide an agent reads once: core commands, `query`, the ticket
  file anatomy, and where THIS directory's tickets live. `--help-full-cli` is the complete
  reference.

  Background:
    Given a clean tickets directory

  Scenario: Help prints the tickets directory of the git repo
    Given I am in subdirectory "src"
    When I run "ticket help"
    Then the command should succeed
    And the output should contain the tickets directory of "."

  Scenario: Help prints the shared store for a nested repo under a shared-store config
    Given a ticket config in "." sets the shared-store flag to true
    And a nested git repository exists in subdirectory "inner-repo"
    And I am in subdirectory "inner-repo"
    When I run "ticket --help"
    Then the command should succeed
    And the output should contain the tickets directory of "."

  Scenario: Help names the shared-store config that applies
    Given a ticket config in "." sets the shared-store flag to true
    And a nested git repository exists in subdirectory "inner-repo"
    And I am in subdirectory "inner-repo"
    When I run "ticket --help"
    Then the command should succeed
    And the output should contain the ticket config path of "."

  Scenario: Help outside a git repo explains that there is no tickets directory
    Given the tickets directory does not exist
    And the test root is not a git repository
    When I run "ticket help"
    Then the command should succeed
    And the output should contain "not inside a git repo"

  Scenario: Help with a broken ticket config still succeeds and names the problem
    Given a ticket config in "." with content
      """
      {"use_this_repo_tickets_for_all_subdirectories": true,
      """
    When I run "ticket help"
    Then the command should succeed
    And the output should contain ".config/ticket/ticket_config.json is not valid JSON"

  Scenario: Help says when the tickets directory does not exist yet
    Given the tickets directory does not exist
    When I run "ticket help"
    Then the command should succeed
    And the output should contain "does not exist yet"

  Scenario: Help describes the ticket file anatomy
    When I run "ticket help"
    Then the command should succeed
    And the output should contain "Ticket file: <tickets dir>/<title-slug>.md"

  Scenario: Help steers frontmatter changes to the commands
    When I run "ticket help"
    Then the output should contain "The frontmatter is mainly for READING."

  Scenario Outline: Help names the replacement commands, flag and keys
    When I run "ticket help"
    Then the output should contain "<item>"

    Examples:
      | item                      |
      | --replaces <id>           |
      | replaces <id> <old-id>    |
      | unreplaces <id> <old-id>  |
      | replaces / replaced_by    |

  Scenario: Help shows query with jq filter examples
    When I run "ticket help"
    Then the command should succeed
    And the output should contain "ticket query 'select("

  Scenario: Help names the full reference flag
    When I run "ticket help"
    Then the command should succeed
    And the output should contain "ticket --help-full-cli"

  Scenario Outline: Help leaves narrow commands and flags to the full reference
    When I run "ticket help"
    Then the command should succeed
    And the output should not contain "<item>"

    Examples:
      | item             |
      | --assignee       |
      | --design         |
      | --acceptance     |
      | --external-ref   |
      | blocked [-a X]   |
      | closed [--limit  |
      | auto-close-epics |

  Scenario Outline: The full reference lists every command and flag
    When I run "ticket --help-full-cli"
    Then the command should succeed
    And the output should contain "<item>"

    Examples:
      | item                   |
      | --assignee             |
      | --design               |
      | blocked [-a X]         |
      | closed [--limit=N]     |
      | auto-close-epics       |
      | dep tree [--full] <id> |
      | edit <id>              |
      | profile <id>           |

  Scenario: The full reference prints the tickets directory too
    When I run "ticket --help-full-cli"
    Then the command should succeed
    And the output should contain the tickets directory of "."
