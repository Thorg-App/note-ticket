Feature: Stuck Tickets
  As an agent that looks after the work
  I want every ticket that will not move by itself, with the reason and how sure it is
  So that I can step in

  Background:
    Given a clean tickets directory
    And a ticket exists with ID "stk-001" and title "Waits"
    And a ticket exists with ID "stk-002" and title "Other"

  Scenario: Nothing is stuck
    Given ticket "stk-001" depends on "stk-002"
    When I run "ticket stuck"
    Then the command should succeed
    And the output should be "[]"

  Scenario: A dependency cycle
    Given ticket "stk-001" depends on "stk-002"
    And ticket "stk-002" depends on "stk-001"
    When I run "ticket stuck"
    Then the stuck tickets should be "stk-001 dep_cycle certain, stk-002 dep_cycle certain"

  Scenario: A dropped dependency
    Given ticket "stk-001" depends on "stk-002"
    And ticket "stk-002" has status "closed__dropped"
    When I run "ticket stuck"
    Then the stuck tickets should be "stk-001 dropped_dep certain"

  Scenario: A dependency in the legacy status done
    Given ticket "stk-001" depends on "stk-002"
    And ticket "stk-002" has status "done"
    When I run "ticket stuck"
    Then the stuck tickets should be "stk-001 done_dep certain"

  Scenario Outline: In progress for 20 hours, by limit
    Given ticket "stk-001" has been in progress for 20 hours
    When I run "ticket stuck <flag>"
    Then the stuck tickets should be "<stuck>"

    Examples:
      | flag       | stuck                           |
      | -a ''      | stk-001 long_in_progress likely |
      | --hours=24 |                                 |
      | --hours 19 | stk-001 long_in_progress likely |

  Scenario: A mistyped limit is refused
    When I run "ticket stuck --hours=soon"
    Then the command should fail
    And stderr should contain "--hours must be a whole number of hours, got 'soon'"

  Scenario: An unknown argument is refused
    When I run "ticket stuck --hour=5"
    Then the command should fail
    And stderr should contain "Unknown argument: --hour=5"
