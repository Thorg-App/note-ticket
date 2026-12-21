Feature: Ticket Status Management
  As a user
  I want to change ticket statuses
  So that I can track progress on tasks

  Background:
    Given a clean tickets directory
    And a ticket exists with ID "test-0001" and title "Test ticket"

  Scenario: Set status to in_progress
    When I run "ticket status test-0001 in_progress"
    Then the command should succeed
    And the output should be "Updated test-0001 -> in_progress"
    And ticket "test-0001" should have field "status" with value "in_progress"

  Scenario: Set status to closed
    When I run "ticket status test-0001 closed"
    Then the command should succeed
    And the output should be "Updated test-0001 -> closed"
    And ticket "test-0001" should have field "status" with value "closed"

  Scenario: Set status to open
    Given ticket "test-0001" has status "closed"
    When I run "ticket status test-0001 open"
    Then the command should succeed
    And the output should be "Updated test-0001 -> open"
    And ticket "test-0001" should have field "status" with value "open"

  Scenario: Set status to punted
    When I run "ticket status test-0001 punted"
    Then the command should succeed
    And the output should be "Updated test-0001 -> punted"
    And ticket "test-0001" should have field "status" with value "punted"

  # queued: handed off, waiting for a free agent, a slot or its deps; no agent works on it yet
  # (in_progress means one does). Built in so help names it.
  Scenario: Set status to queued
    When I run "ticket status test-0001 queued"
    Then the command should succeed
    And the output should be "Updated test-0001 -> queued"
    And ticket "test-0001" should have field "status" with value "queued"

  Scenario: A typo of a built-in status is refused, not written as a custom status
    When I run "ticket status test-0001 queud"
    Then the command should fail
    And the output should contain "'queud' looks like the built-in status 'queued'"
    And ticket "test-0001" should have field "status" with value "open"

  Scenario: Punting a closed ticket removes closed_iso
    When I run "ticket close test-0001"
    Then the command should succeed
    And ticket "test-0001" should have a valid "closed_iso" timestamp
    When I run "ticket status test-0001 punted"
    Then the command should succeed
    And ticket "test-0001" should have field "status" with value "punted"
    And ticket "test-0001" should not have field "closed_iso"

  Scenario: Start command sets status to in_progress
    When I run "ticket start test-0001"
    Then the command should succeed
    And the output should be "Updated test-0001 -> in_progress"
    And ticket "test-0001" should have field "status" with value "in_progress"

  Scenario: Close command sets status to closed
    When I run "ticket close test-0001"
    Then the command should succeed
    And the output should be "Updated test-0001 -> closed"
    And ticket "test-0001" should have field "status" with value "closed"

  Scenario: Reopen command sets status to open
    Given ticket "test-0001" has status "closed"
    When I run "ticket reopen test-0001"
    Then the command should succeed
    And the output should be "Updated test-0001 -> open"
    And ticket "test-0001" should have field "status" with value "open"

  Scenario: Invalid status value
    When I run "ticket status test-0001 in:valid"
    Then the command should fail
    And the output should contain "Error: invalid status 'in:valid'"
    And the output should contain "open in_progress closed punted queued"

  Scenario: Invalid status value names the custom status rule
    When I run "ticket status test-0001 in:valid"
    Then the command should fail
    And the output should contain "or a custom status of letters, digits, '_' and '-'"

  Scenario: Set status to a custom name
    When I run "ticket status test-0001 p2"
    Then the command should succeed
    And the output should be "Updated test-0001 -> p2"
    And ticket "test-0001" should have field "status" with value "p2"

  Scenario: A custom status with whitespace is rejected and leaves the ticket untouched
    When I run "ticket status test-0001 'p 2'"
    Then the command should fail
    And ticket "test-0001" should have field "status" with value "open"

  Scenario: A custom status starting with a dash is rejected
    When I run "ticket status test-0001 -p2"
    Then the command should fail
    And the output should contain "Error: invalid status '-p2'"

  Scenario: Help states that a status can be a custom name
    When I run "ticket help"
    Then the command should succeed
    And the output should contain "or a custom"

  Scenario: Status command with no arguments prints usage and the valid statuses
    When I run "ticket status"
    Then the command should fail
    And stderr should contain "status <id> <status>"
    And stderr should contain "Valid statuses: open in_progress closed punted queued, or a custom status (e.g. p2)"

  Scenario: Status command with an id but no status prints usage
    When I run "ticket status test-0001"
    Then the command should fail
    And stderr should contain "status <id> <status>"
    And ticket "test-0001" should have field "status" with value "open"

  Scenario: Close command with no id prints usage
    When I run "ticket close"
    Then the command should fail
    And stderr should contain "close <id>"

  Scenario: An invalid status leaves the ticket untouched
    When I run "ticket status test-0001 in:valid"
    Then the command should fail
    And ticket "test-0001" should have field "status" with value "open"

  Scenario: Status of non-existent ticket
    When I run "ticket status nonexistent open"
    Then the command should fail
    And the output should contain "Error: ticket 'nonexistent' not found"

  # The status is validated BEFORE the id is resolved, so the message names the mistake the
  # user can actually see in their command line.
  Scenario: An invalid status is reported even when the ticket does not exist
    When I run "ticket status nonexistent in:valid"
    Then the command should fail
    And the output should contain "Error: invalid status 'in:valid'"

  # The confirmation names the RESOLVED id, not the abbreviation typed: with an exact id the
  # two strings coincide, so only a partial id can pin it.
  Scenario: Status command with partial ID reports the full id
    When I run "ticket status st-0001 in_progress"
    Then the command should succeed
    And the output should be "Updated test-0001 -> in_progress"
    And ticket "test-0001" should have field "status" with value "in_progress"

  Scenario: Closing a ticket sets closed_iso timestamp
    When I run "ticket close test-0001"
    Then the command should succeed
    And ticket "test-0001" should have field "status" with value "closed"
    And ticket "test-0001" should have a valid "closed_iso" timestamp

  Scenario: Reopening a closed ticket removes closed_iso
    When I run "ticket close test-0001"
    Then the command should succeed
    And ticket "test-0001" should have a valid "closed_iso" timestamp
    When I run "ticket reopen test-0001"
    Then the command should succeed
    And ticket "test-0001" should have field "status" with value "open"
    And ticket "test-0001" should not have field "closed_iso"

  Scenario: Setting status to in_progress removes closed_iso
    When I run "ticket close test-0001"
    Then the command should succeed
    And ticket "test-0001" should have a valid "closed_iso" timestamp
    When I run "ticket status test-0001 in_progress"
    Then the command should succeed
    And ticket "test-0001" should have field "status" with value "in_progress"
    And ticket "test-0001" should not have field "closed_iso"

  Scenario: Ticket that was never closed has no closed_iso
    When I run "ticket start test-0001"
    Then the command should succeed
    And ticket "test-0001" should not have field "closed_iso"

  Scenario: Closing via status command sets closed_iso
    When I run "ticket status test-0001 closed"
    Then the command should succeed
    And ticket "test-0001" should have a valid "closed_iso" timestamp

  Scenario: Close-reopen-close cycle updates closed_iso
    When I run "ticket close test-0001"
    Then the command should succeed
    And ticket "test-0001" should have a valid "closed_iso" timestamp
    When I run "ticket reopen test-0001"
    Then the command should succeed
    And ticket "test-0001" should not have field "closed_iso"
    When I run "ticket close test-0001"
    Then the command should succeed
    And ticket "test-0001" should have a valid "closed_iso" timestamp

  Scenario: Status change updates status_updated_iso
    When I run "ticket status test-0001 in_progress"
    Then the command should succeed
    And ticket "test-0001" should have a valid "status_updated_iso" timestamp

  # Every CLI path that writes `status` must restamp `status_updated_iso` (ticket
  # nid_qhsvp59aqj1j9rgau319w89tw_e). The fixture's stamp is 2024-01-01, so "stamped during
  # this scenario" proves the field was rewritten, not merely present.
  Scenario Outline: <command> restamps status_updated_iso
    When I run "ticket <command>"
    Then the command should succeed
    And ticket "test-0001" should have a "status_updated_iso" timestamp stamped during this scenario

    Examples:
      | command                      |
      | status test-0001 in_progress |
      | status test-0001 closed      |
      | status test-0001 punted      |
      | status test-0001 p2          |
      | start test-0001              |
      | close test-0001              |

  Scenario: reopen restamps status_updated_iso
    Given ticket "test-0001" has status "closed"
    When I run "ticket reopen test-0001"
    Then the command should succeed
    And ticket "test-0001" should have a "status_updated_iso" timestamp stamped during this scenario

  # Setting the status a ticket already has is still a status write: the stamp records when
  # the status was last SET, as `closed_iso` is refreshed by closing a closed ticket.
  Scenario: Setting the status a ticket already has still restamps status_updated_iso
    Given ticket "test-0001" has status "in_progress"
    When I run "ticket start test-0001"
    Then the command should succeed
    And ticket "test-0001" should have a "status_updated_iso" timestamp stamped during this scenario

  # An unwritable ticket is the user's environment, not a crash: it must read like every
  # other failure, naming the file to fix (ticket nid_xioefs6t2rcs1gyl2mpcb1oyf_e).
  Scenario: A ticket file that cannot be rewritten fails with a message, not a stack trace
    Given the tickets directory is not writable
    When I run "ticket close test-0001"
    Then the exit code should be 1
    And stderr should contain "Error: cannot write"
    And stderr should contain "_tickets/"
    And stderr should contain "permission denied (EACCES)"
    And the output should not contain "node:fs"

  Scenario: Close then reopen keeps a valid status_updated_iso
    When I run "ticket close test-0001"
    Then the command should succeed
    And ticket "test-0001" should have a valid "status_updated_iso" timestamp
    When I run "ticket reopen test-0001"
    Then the command should succeed
    And ticket "test-0001" should have a valid "status_updated_iso" timestamp
