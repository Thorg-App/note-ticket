"""Steps for `ticket stuck`."""

import json
import re
from datetime import datetime, timedelta, timezone

from behave import given, then, use_step_matcher

from ticket_steps import find_ticket_file

use_step_matcher("re")


@given(r'ticket "(?P<ticket_id>[^"]+)" has been in progress for (?P<hours>\d+) hours')
def step_in_progress_for(context, ticket_id, hours):
    path = find_ticket_file(context, ticket_id)
    since = (datetime.now(timezone.utc) - timedelta(hours=int(hours))).strftime('%Y-%m-%dT%H:%M:%SZ')
    content = re.sub(r'^status_updated_iso: .*\n', '', path.read_text(), flags=re.MULTILINE)
    path.write_text(re.sub(
        r'^status: .*$', f'status: in_progress\nstatus_updated_iso: {since}', content, count=1, flags=re.MULTILINE))


@then(r'the stuck tickets should be "(?P<expected>[^"]*)"')
def step_stuck_tickets(context, expected):
    """`<id> <type> <confidence>` per reason, in output order."""
    assert context.returncode == 0, context.stderr
    actual = ', '.join(
        f"{entry['ticket']['id']} {reason['type']} {reason['confidence']}"
        for entry in json.loads(context.stdout) for reason in entry['stuck'])
    assert actual == expected, f"expected [{expected}], got [{actual}]"
