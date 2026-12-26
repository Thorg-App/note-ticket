"""Steps for store rules from ticket_config.json: declared fields, required tags, ticket commits.

Git state is read with plain git commands in the scenario's repository (the test root).
"""

import re
import subprocess
from pathlib import Path

from behave import given, then, use_step_matcher

use_step_matcher("re")

CREATED_ID_PLACEHOLDER = '<created id>'


def _git(context, *args):
    """Run git in the scenario's repository and return its stdout (fails the step on error)."""
    result = subprocess.run(
        ['git', *args],
        cwd=context.test_dir,
        check=True,
        capture_output=True,
        text=True,
    )
    return result.stdout


def _ticket_file(context, ticket_id):
    """The file under the scenario's `_tickets` whose frontmatter carries `id: <ticket_id>`."""
    for path in (Path(context.test_dir) / '_tickets').rglob('*.md'):
        if re.search(rf'^id:\s*{re.escape(ticket_id)}\s*$', path.read_text(), re.MULTILINE):
            return path
    raise AssertionError(f"no ticket file with id [{ticket_id}]")


def _created_ticket_text(context):
    return _ticket_file(context, context.last_created_id).read_text()


def _ticket_path_in_repo(context, ticket_id):
    return str(_ticket_file(context, ticket_id).resolve().relative_to(Path(context.test_dir).resolve()))


@given(r'the scenario repository has a commit identity and an initial commit')
def step_repo_with_identity_and_commit(context):
    _git(context, 'config', 'user.name', 'Test User')
    _git(context, 'config', 'user.email', 'test@example.com')
    _git(context, 'commit', '-q', '--allow-empty', '-m', 'initial')


@given(r'a file "(?P<name>[^"]+)" is staged but not committed')
def step_file_staged(context, name):
    (Path(context.test_dir) / name).write_text('staged content\n')
    _git(context, 'add', '--', name)


@given(r'a committed file "(?P<name>[^"]+)" has an unstaged change')
def step_file_unstaged_change(context, name):
    path = Path(context.test_dir) / name
    path.write_text('committed content\n')
    _git(context, 'add', '--', name)
    _git(context, 'commit', '-q', '-m', f'add {name}')
    path.write_text('changed, not staged\n')


@given(r'a pre-commit hook that always fails')
def step_failing_pre_commit_hook(context):
    hook = Path(context.test_dir) / '.git' / 'hooks' / 'pre-commit'
    hook.parent.mkdir(parents=True, exist_ok=True)
    hook.write_text('#!/bin/sh\necho "hook says no" >&2\nexit 1\n')
    hook.chmod(0o755)


@then(r'the last commit message should be "(?P<expected>(?:[^"\\]|\\.)+)"')
def step_last_commit_message(context, expected):
    expected = expected.replace('\\"', '"').replace(CREATED_ID_PLACEHOLDER, context.last_created_id or '')
    actual = _git(context, 'log', '-1', '--format=%s').strip()
    assert actual == expected, f"last commit message [{actual}], expected [{expected}]"


@then(r'the last commit messages should be')
def step_last_commit_messages(context):
    """Oldest first, one line each: as many of the last commits as the text has lines."""
    expected = context.text.splitlines()
    actual = _git(context, 'log', '--reverse', '--format=%s', f'-{len(expected)}').splitlines()
    assert actual == expected, f"last commit messages {actual}, expected {expected}"


@then(r'the last commit should change only the file of ticket "(?P<ticket_id>[^"]+)"')
def step_last_commit_only_ticket(context, ticket_id):
    if ticket_id == CREATED_ID_PLACEHOLDER:
        ticket_id = context.last_created_id
    changed = _git(context, 'show', '--name-only', '--format=', 'HEAD').split()
    expected = [_ticket_path_in_repo(context, ticket_id)]
    assert changed == expected, f"last commit changed {changed}, expected {expected}"


@then(r'git should show "(?P<name>[^"]+)" as staged')
def step_git_shows_staged(context, name):
    staged = _git(context, 'diff', '--cached', '--name-only').split()
    assert name in staged, f"[{name}] not staged; staged: {staged}"


@then(r'git should show "(?P<name>[^"]+)" as modified and not staged')
def step_git_shows_unstaged(context, name):
    unstaged = _git(context, 'diff', '--name-only').split()
    staged = _git(context, 'diff', '--cached', '--name-only').split()
    assert name in unstaged and name not in staged, f"unstaged: {unstaged}, staged: {staged}"


@then(r'git status should not mention the file of ticket "(?P<ticket_id>[^"]+)"')
def step_git_status_clean_for_ticket(context, ticket_id):
    if ticket_id == CREATED_ID_PLACEHOLDER:
        ticket_id = context.last_created_id
    path = _ticket_path_in_repo(context, ticket_id)
    status = _git(context, 'status', '--porcelain', '--', path)
    assert status == '', f"git status shows the ticket file: [{status}]"


@then(r'the tickets directory should hold no ticket files')
def step_no_ticket_files(context):
    files = list((Path(context.test_dir) / '_tickets').rglob('*.md'))
    assert files == [], f"expected no ticket files, found {files}"


@then(r'the created ticket should not have field "(?P<field>[^"]+)"')
def step_created_ticket_lacks_field(context, field):
    text = _created_ticket_text(context)
    assert not re.search(rf'^{re.escape(field)}:', text, re.MULTILINE), f"field [{field}] found\n{text}"


@then(r'the created ticket frontmatter keys should end with "(?P<keys>[^"]+)"')
def step_created_ticket_key_order(context, keys):
    text = _created_ticket_text(context)
    frontmatter = text.split('---')[1]
    actual = [line.split(':', 1)[0] for line in frontmatter.strip().splitlines()]
    expected = [key.strip() for key in keys.split(',')]
    assert actual[-len(expected):] == expected, f"frontmatter keys {actual} do not end with {expected}"


@given(r'a pre-commit hook that takes a moment')
def step_slow_pre_commit_hook(context):
    """Holds the index lock long enough that parallel commits collide on it."""
    hook = Path(context.test_dir) / '.git' / 'hooks' / 'pre-commit'
    hook.parent.mkdir(parents=True, exist_ok=True)
    hook.write_text('#!/bin/sh\nsleep 0.3\n')
    hook.chmod(0o755)


@when(r'I create (?P<count>\d+) tickets in parallel')
def step_create_tickets_in_parallel(context, count):
    processes = [
        subprocess.Popen(
            [str(Path(context.project_dir) / 'ticket'), 'create', f'Parallel {index}'],
            cwd=context.test_dir,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        for index in range(int(count))
    ]
    context.parallel_results = [(process.wait(), process.stderr.read()) for process in processes]


@then(r'every parallel create should succeed')
def step_every_parallel_create_succeeded(context):
    failures = [(code, err) for code, err in context.parallel_results if code != 0]
    assert not failures, f"failed creates: {failures}"


@then(r'git log should hold (?P<count>\d+) ticket create commits')
def step_git_log_create_commits(context, count):
    subjects = _git(context, 'log', '--format=%s').splitlines()
    creates = [subject for subject in subjects if subject.startswith('ticket: create ')]
    assert len(creates) == int(count), f"expected {count} create commits, got {subjects}"


# --- Expected text with double quotes or line breaks comes as a doc string ---


@then(r'the output should be exactly')
def step_output_exactly(context):
    actual = context.stdout.rstrip('\n')
    assert actual == context.text, f"output:\n{actual}\nexpected:\n{context.text}"


@then(r'stderr should contain the text')
def step_stderr_contains_text(context):
    assert context.text in context.stderr, f"stderr:\n{context.stderr}\nexpected in it:\n{context.text}"


@then(r'the file of ticket "(?P<ticket_id>[^"]+)" should have the line')
def step_ticket_file_has_line(context, ticket_id):
    lines = _ticket_file(context, ticket_id).read_text().splitlines()
    assert context.text in lines, f"no line [{context.text}] in {lines}"
