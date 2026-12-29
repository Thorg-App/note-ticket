Feature: Ticket Creation
  As a user
  I want to create tickets with various options
  So that I can track tasks in my project

  Background:
    Given a clean tickets directory

  Scenario: Create a basic ticket with title
    When I run "ticket create 'My first ticket'"
    Then the command should succeed
    And the output should be valid JSON with an id field
    And a ticket file should exist with title "My first ticket"

  Scenario: Create a ticket with default title
    When I run "ticket create"
    Then the command should succeed
    And the output should be valid JSON with an id field
    And a ticket file should exist with title "Untitled"

  Scenario: Create a ticket with description
    When I run "ticket create 'Test ticket' -d 'This is the description'"
    Then the command should succeed
    And the created ticket should contain "This is the description"

  Scenario: Create a ticket with type
    When I run "ticket create 'Bug ticket' -t bug"
    Then the command should succeed
    And the created ticket should have field "type" with value "bug"

  Scenario: Create a ticket with priority
    When I run "ticket create 'High priority' -p 0"
    Then the command should succeed
    And the created ticket should have field "priority" with value "0"

  Scenario: Create a ticket with assignee
    When I run "ticket create 'Assigned ticket' -a 'John Doe'"
    Then the command should succeed
    And the created ticket should have field "assignee" with value "John Doe"

  Scenario: Create a ticket with external reference
    When I run "ticket create 'External ticket' --external-ref 'JIRA-123'"
    Then the command should succeed
    And the created ticket should have field "external-ref" with value "JIRA-123"

  # The PARTIAL id is what pins this: `--parent` is stored EXPANDED, so passing the exact id
  # would make "what the user typed" and "the full id" the same string and assert nothing.
  Scenario: Create a ticket with parent given as a partial id
    Given a ticket exists with ID "parent-001" and title "Parent ticket"
    When I run "ticket create 'Child ticket' --parent t-001"
    Then the command should succeed
    And the created ticket should have field "parent" with value "parent-001"

  Scenario: Create a ticket with an unresolvable parent
    Given a ticket exists with ID "parent-001" and title "Parent ticket"
    When I run "ticket create 'Child ticket' --parent zzz"
    Then the command should fail
    And the output should contain "Error: ticket 'zzz' not found"
    And no ticket file should exist with title "Child ticket"

  # The assignee falls back to `git config user.name`. Repository-local config makes this
  # deterministic; without the step the value would be the developer's or CI's global name.
  Scenario: The assignee defaults to the configured git user name
    Given the git user.name is "Golden Tester"
    When I run "ticket create 'Unassigned ticket'"
    Then the command should succeed
    And the created ticket should have field "assignee" with value "Golden Tester"

  Scenario: An explicit assignee overrides the configured git user name
    Given the git user.name is "Golden Tester"
    When I run "ticket create 'Assigned ticket' -a 'John Doe'"
    Then the command should succeed
    And the created ticket should have field "assignee" with value "John Doe"

  Scenario: Create a ticket with design notes
    When I run "ticket create 'Design ticket' --design 'Use microservices'"
    Then the command should succeed
    And the created ticket should contain "## Design"
    And the created ticket should contain "Use microservices"

  Scenario: Create a ticket with acceptance criteria
    When I run "ticket create 'Story ticket' --acceptance 'Should pass all tests'"
    Then the command should succeed
    And the created ticket should contain "## Acceptance Criteria"
    And the created ticket should contain "Should pass all tests"

  Scenario: Tags are stored as an inline array
    When I run "ticket create 'Tagged ticket' --tags 'x,y'"
    Then the command should succeed
    And the created ticket should have field "tags" with value "[x, y]"

  Scenario: Unknown option is rejected
    When I run "ticket create 'Some ticket' --bogus"
    Then the command should fail
    And stderr should contain "Unknown option: --bogus"

  # DIVERGENCE from bash: bash dereferenced "$2" under `set -u` and died with the shell's own
  # `./ticket: line 308: $2: unbound variable`, which names a line of the script and tells the
  # user nothing. Same exit code, actionable message.
  Scenario: A flag given no value is rejected
    When I run "ticket create 'Some ticket' --design"
    Then the command should fail
    And stderr should contain "Error: option '--design' requires a value"

  # The TITLE is what pins this: the FILENAME would be `untitled.md` either way, because the
  # slug of an empty string falls back on its own.
  Scenario: An empty title falls back to Untitled
    When I run "ticket create ''"
    Then the command should succeed
    And the created ticket should have field "title" with value "Untitled"
    And a file named "untitled.md" should exist in tickets directory

  Scenario: Ticket has default status open
    When I run "ticket create 'New ticket'"
    Then the command should succeed
    And the created ticket should have field "status" with value "open"

  Scenario: Ticket has default priority 2
    When I run "ticket create 'Normal priority'"
    Then the command should succeed
    And the created ticket should have field "priority" with value "2"

  Scenario: Ticket has default type task
    When I run "ticket create 'Default type'"
    Then the command should succeed
    And the created ticket should have field "type" with value "task"

  Scenario: Ticket has empty deps by default
    When I run "ticket create 'No deps'"
    Then the command should succeed
    And the created ticket should have field "deps" with value "[]"

  Scenario: Ticket has empty links by default
    When I run "ticket create 'No links'"
    Then the command should succeed
    And the created ticket should have field "links" with value "[]"

  Scenario: Ticket has empty tags by default
    When I run "ticket create 'No tags'"
    Then the command should succeed
    And the created ticket should have field "tags" with value "[]"

  Scenario: Ticket has created_iso timestamp
    When I run "ticket create 'Timestamped'"
    Then the command should succeed
    And the created ticket should have a valid created timestamp

  Scenario: Ticket has status_updated_iso timestamp at creation
    When I run "ticket create 'Status tracked'"
    Then the command should succeed
    And the created ticket should have a valid "status_updated_iso" timestamp

  Scenario: Tickets directory created on demand
    Given the tickets directory does not exist
    When I run "ticket create 'First ticket'"
    Then the command should succeed
    And the tickets directory should exist

  Scenario: Title-based filename generation
    When I run "ticket create 'My Test Ticket'"
    Then the command should succeed
    And a file named "my-test-ticket.md" should exist in tickets directory

  Scenario Outline: Filesystem-problematic characters are stripped from filename
    When I run "ticket create '<title>'"
    Then the command should succeed
    And a file named "<filename>" should exist in tickets directory

    Examples: problematic characters
      | title                   | filename                |
      | Fix [urgent] bug        | fix-urgent-bug.md       |
      | Wildcards * and ? here  | wildcards-and-here.md   |
      | Path a/b sep            | path-ab-sep.md          |
      | Colon x:y and amp a&b   | colon-xy-and-amp-ab.md  |
      | Angle <a> and semi c;d  | angle-a-and-semi-cd.md  |
      | Dollar $HOME expansion  | dollar-home-expansion.md |

  Scenario: Title made only of problematic characters falls back to untitled
    When I run "ticket create '[[]]'"
    Then the command should succeed
    And a file named "untitled.md" should exist in tickets directory

  Scenario: Stripped characters are still preserved in the title frontmatter
    When I run "ticket create 'Fix [urgent] bug'"
    Then the command should succeed
    And the created ticket should have field "title" with value "Fix [urgent] bug"

  Scenario: Duplicate title creates suffixed filename
    When I run "ticket create 'Duplicate'"
    And I run "ticket create 'Duplicate'"
    Then the command should succeed
    And a file named "duplicate.md" should exist in tickets directory
    And a file named "duplicate-1.md" should exist in tickets directory

  Scenario: Create outputs JSON with expected fields
    When I run "ticket create 'JSON output test'"
    Then the command should succeed
    And the output should be valid JSONL
    And the JSONL output should have field "id"
    And the JSONL output should have field "title"
    And the JSONL output should have field "status"
    And the JSONL output should have field "full_path"

  Scenario: Title is stored in frontmatter
    When I run "ticket create 'Frontmatter Title'"
    Then the command should succeed
    And the created ticket should have field "title" with value "Frontmatter Title"

  Scenario: Generated ticket ID has tid_ prefix and _e suffix
    When I run "ticket create 'ID format test'"
    Then the command should succeed
    And the output should match a ticket ID pattern

  Scenario: New ticket id comes from the shared id counter
    Given the ticket id counter hands out 42
    When I run "ticket create 'Counted'"
    Then the command should succeed
    And the created ticket id should be "tid_42_e"

  Scenario: Counter failure falls back to a random id with a warning
    Given the ticket id counter answers HTTP 500
    When I run "ticket create 'Fallback'"
    Then the command should succeed
    And the created ticket id should be a random tid_ id
    And stderr should contain "ticket id counter unavailable [HTTP 500]"

  Scenario: Missing curl falls back to a random id with a warning that names curl
    Given the ticket id counter hands out 42
    When I run "ticket create 'No curl'" with curl missing from PATH
    Then the command should succeed
    And the created ticket id should be a random tid_ id
    And stderr should contain "ticket id counter unavailable [curl not found on PATH"
    And the ticket id counter should have been asked 0 times

  Scenario: created_from_dir is . when created at the repo root
    When I run "ticket create 'At root'"
    Then the command should succeed
    And the created ticket should have field "created_from_dir" with value "."

  Scenario: created_from_dir is the subdirectory create ran from
    Given I am in subdirectory "src/components"
    When I run "ticket create 'In components'"
    Then the command should succeed
    And the created ticket should have field "created_from_dir" with value "src/components"

  Scenario: created_from_dir is relative to the shared-store config's directory
    Given a ticket config in "." sets the shared-store flag to true
    And a nested git repository exists in subdirectory "inner-repo"
    And I am in subdirectory "inner-repo/src"
    When I run "ticket create 'In nested repo'"
    Then the command should succeed
    And the created ticket should have field "created_from_dir" with value "inner-repo/src"

  Scenario: Create prints created_from_dir in its JSON output
    When I run "ticket create 'JSON from dir'"
    Then the command should succeed
    And the JSONL output should have field "created_from_dir"
