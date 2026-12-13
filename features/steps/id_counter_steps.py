"""Steps for the shared ticket-id counter, served by a local fake so no test reaches the network.

The harness turns the counter OFF by default (`environment.py` sets TICKET_ID_COUNTER_URL to
empty); a scenario that wants one starts this fake, which points the variable at itself.
"""

import json
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

from behave import given, then, use_step_matcher

use_step_matcher("re")

TICKET_ID_COUNTER_URL_ENV = 'TICKET_ID_COUNTER_URL'
RANDOM_TICKET_ID = re.compile(r'^tid_[a-z0-9]{14}_e$')


def _start_fake_counter(context, status, body):
    """Serve `status`/`body` to every POST on 127.0.0.1 and point the CLI at it."""

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            server.claims += 1
            self.rfile.read(int(self.headers.get('Content-Length', 0)))
            payload = body.encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *_args):
            pass

    server = HTTPServer(('127.0.0.1', 0), Handler)
    server.claims = 0
    threading.Thread(target=server.serve_forever, daemon=True).start()
    context.fake_id_counter = server
    os.environ[TICKET_ID_COUNTER_URL_ENV] = f'http://127.0.0.1:{server.server_address[1]}/'


@given(r'the ticket id counter hands out (?P<claimed>\d+)')
def step_counter_hands_out(context, claimed):
    _start_fake_counter(context, 200, json.dumps({'name': 'ticket', 'claimed': int(claimed)}))


@given(r'the ticket id counter answers HTTP (?P<status>\d+)')
def step_counter_fails(context, status):
    _start_fake_counter(context, int(status), json.dumps({'error': 'the counter store failed; retry later'}))


@then(r'the created ticket id should be "(?P<expected>[^"]+)"')
def step_created_id_is(context, expected):
    actual = json.loads(context.stdout)['id']
    assert actual == expected, f"created id [{actual}], expected [{expected}]"


@then(r'the created ticket id should be a random tid_ id')
def step_created_id_is_random(context):
    actual = json.loads(context.stdout)['id']
    assert RANDOM_TICKET_ID.match(actual), f"created id [{actual}] is not tid_<14 chars of [a-z0-9]>_e"


@then(r'the ticket id counter should have been asked (?P<count>\d+) times?')
def step_counter_asked(context, count):
    actual = context.fake_id_counter.claims
    assert actual == int(count), f"counter asked [{actual}] times, expected [{count}]"
