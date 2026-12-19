"""Steps for `promote` and the done-status rules: a commit repo inside the scenario's store,
and frontmatter lines that name its commits.

`<sha of NAME>` in a step's text stands for the full sha of the commit the scenario named NAME.
"""

import re
import subprocess
from pathlib import Path

from behave import given, then, use_step_matcher

use_step_matcher("re")

SHA_PLACEHOLDER = re.compile(r'<sha of (?P<name>[^>]+)>')


def _git(cwd, *args):
    result = subprocess.run(['git', *args], cwd=cwd, check=True, capture_output=True, text=True)
    return result.stdout.strip()


def _commit(repo, message):
    _git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', message)
    return _git(repo, 'rev-parse', 'HEAD')


def find_ticket_file(context, ticket_id):
    """The file under the scenario's `_tickets` whose frontmatter carries `id: <ticket_id>`.

    WHY not imported from ticket_steps: importing a steps module registers its steps twice.
    """
    for path in (Path(context.test_dir) / '_tickets').rglob('*.md'):
        if re.search(rf'^id:\s*{re.escape(ticket_id)}\s*$', path.read_text(), re.MULTILINE):
            return path
    raise AssertionError(f"no ticket file with id [{ticket_id}]")


def _with_shas(context, text):
    return SHA_PLACEHOLDER.sub(lambda match: context.commit_shas[match.group('name')], text)


@given(r'a git repository "(?P<directory>[^"]+)" with commit "(?P<merged>[^"]+)" on main and commit "(?P<ahead>[^"]+)" only on branch "(?P<branch>[^"]+)"')
def step_commit_repo(context, directory, merged, ahead, branch):
    """A nested repo in the store root: `merged` is in `main`, `ahead` is not."""
    repo = Path(context.test_dir) / directory
    repo.mkdir(parents=True)
    _git(repo, 'init', '-q', '--initial-branch=main')
    shas = getattr(context, 'commit_shas', {})
    shas[merged] = _commit(repo, merged)
    _git(repo, 'checkout', '-q', '-b', branch)
    shas[ahead] = _commit(repo, ahead)
    _git(repo, 'checkout', '-q', 'main')
    context.commit_shas = shas


@given(r'ticket "(?P<ticket_id>[^"]+)" has frontmatter line "(?P<line>[^"]+)"')
def step_ticket_frontmatter_line(context, ticket_id, line):
    """Adds the line right before the closing `---`, as a hand edit would."""
    path = find_ticket_file(context, ticket_id)
    head, separator, body = path.read_text().partition('\n---\n')
    path.write_text(f'{head}\n{_with_shas(context, line)}{separator}{body}')


@then(r'ticket "(?P<ticket_id>[^"]+)" should have status "(?P<status>[^"]+)"')
def step_ticket_status(context, ticket_id, status):
    text = find_ticket_file(context, ticket_id).read_text()
    match = re.search(r'^status: (\S+)$', text, re.MULTILINE)
    actual = match.group(1) if match else None
    assert actual == status, f"ticket [{ticket_id}] status [{actual}], expected [{status}]"


@then(r'the file of ticket "(?P<ticket_id>[^"]+)" should be unchanged')
def step_ticket_file_unchanged(context, ticket_id):
    """Compares with the text recorded by `I remember the file of ticket ...`."""
    actual = find_ticket_file(context, ticket_id).read_text()
    assert actual == context.remembered_files[ticket_id], f"ticket [{ticket_id}] changed:\n{actual}"


@given(r'I remember the file of ticket "(?P<ticket_id>[^"]+)"')
def step_remember_ticket_file(context, ticket_id):
    remembered = getattr(context, 'remembered_files', {})
    remembered[ticket_id] = find_ticket_file(context, ticket_id).read_text()
    context.remembered_files = remembered
