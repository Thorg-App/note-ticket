"""Steps for a separate tickets repo (`tickets_repo`, `use-repo`) and for `sync`.

Every remote is a bare repo inside the scenario's own temp directory.
"""

import json
import os
import pty
import shlex
import shutil
import subprocess
import time
from pathlib import Path

from behave import given, then, when, use_step_matcher

from ticket_steps import (
    TICKET_CONFIG_RELATIVE_PATH,
    get_ticket_script,
    step_in_subdirectory,
    step_run_command,
)

use_step_matcher("re")

# Generous: the machine may be busy, and a background sync first waits for quiet.
DEADLINE_SECONDS = 60
POLL_SECONDS = 0.1

BRANCH = 'main'


def _git(cwd, *args):
    result = subprocess.run(['git', *args], cwd=str(cwd), capture_output=True, text=True)
    assert result.returncode == 0, f"git {' '.join(args)} failed in {cwd}: {result.stderr}"
    return result.stdout.strip()


def _write_ticket(repo, ticket_id, title, slug):
    tickets_dir = Path(repo) / '_tickets'
    tickets_dir.mkdir(parents=True, exist_ok=True)
    path = tickets_dir / f'{slug}.md'
    path.write_text(f'---\nid: {ticket_id}\ntitle: "{title}"\nstatus: open\ndeps: []\nlinks: []\n---\n\nDescription\n')
    return path


def _wait_until(condition, what):
    deadline = time.monotonic() + DEADLINE_SECONDS
    while not condition():
        assert time.monotonic() < deadline, f'timed out waiting until {what}'
        time.sleep(POLL_SECONDS)


# --- a separate tickets repo -------------------------------------------------------------


@given(r'a tickets repo at "(?P<directory>[^"]+)" with ticket "(?P<ticket_id>[^"]+)" titled "(?P<title>[^"]+)"')
def step_tickets_repo(context, directory, ticket_id, title):
    repo = Path(context.test_dir) / directory
    repo.mkdir(parents=True)
    _git(repo, 'init', '-q')
    context.tickets[ticket_id] = _write_ticket(repo, ticket_id, title, ticket_id)
    _git(repo, 'add', '-A')
    _git(repo, 'commit', '-q', '-m', 'first ticket')


@when(r'I am in subdirectory "(?P<subdir>[^"]+)"')
def step_go_to_subdirectory(context, subdir):
    step_in_subdirectory(context, subdir)


def _global_config_path(context):
    return Path(os.environ['HOME']) / TICKET_CONFIG_RELATIVE_PATH


@given(r'HOME is the test root')
def step_home_is_test_root(context):
    shutil.copy(Path(context.home_dir) / '.gitconfig', context.test_dir)
    os.environ['HOME'] = context.test_dir


@given(r'the global ticket config is')
def step_global_config(context):
    path = _global_config_path(context)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(context.text)


@then(r'the global ticket config should name the repo "(?P<directory>[^"]+)"')
def step_global_config_names(context, directory):
    config = json.loads(_global_config_path(context).read_text())
    expected = str((Path(context.test_dir) / directory).resolve())
    assert config['tickets_repo'] == expected, config


@then(r'the global ticket config should have "(?P<key>[^"]+)" set to "(?P<value>[^"]+)"')
def step_global_config_key(context, key, value):
    assert json.loads(_global_config_path(context).read_text())[key] == value


@then(r'there should be no global ticket config')
def step_no_global_config(context):
    assert not _global_config_path(context).exists()


@given(r'a code repo at "(?P<directory>[^"]+)" whose commit is recorded in ticket "(?P<ticket_id>[^"]+)" as "(?P<name>[^"]+)"')
def step_code_repo_with_recorded_commit(context, directory, ticket_id, name):
    repo = Path(context.test_dir) / directory
    repo.mkdir(parents=True)
    _git(repo, 'init', '-q')
    _git(repo, 'commit', '-q', '--allow-empty', '-m', 'work')
    path = context.tickets[ticket_id]
    entry = f"merged_commits: [{name}:{_git(repo, 'rev-parse', 'HEAD')}]"
    path.write_text(path.read_text().replace('links: []\n', f'links: []\n{entry}\n'))


@given(r'"_tickets" in "(?P<directory>[^"]+)" is a symlink to the tickets of "(?P<repo>[^"]+)"')
def step_tickets_symlink(context, directory, repo):
    folder = Path(context.test_dir) / directory
    folder.mkdir(parents=True, exist_ok=True)
    (folder / '_tickets').symlink_to(Path(context.test_dir) / repo / '_tickets')


@then(r'the last commit message of "(?P<directory>[^"]+)" should be "(?P<start>[^"]+)"')
def step_last_commit(context, directory, start):
    subject = _git(Path(context.test_dir) / directory, 'log', '-1', '--format=%s')
    assert subject.startswith(start), subject


@then(r'stderr should be empty')
def step_stderr_empty(context):
    assert context.stderr == '', f'Expected no stderr but got: {context.stderr}'


# --- Ann and Bob -------------------------------------------------------------------------


def _clone(context, name):
    return Path(context.test_dir) / name.lower()


def _remote(context):
    return Path(context.test_dir) / 'remote.git'


def _remote_ticket(context, slug):
    """The ticket's text on the remote, None when it is not there."""
    result = subprocess.run(
        ['git', 'show', f'{BRANCH}:_tickets/{slug}.md'], cwd=str(_remote(context)), capture_output=True, text=True)
    return result.stdout if result.returncode == 0 else None


def _sync_dir(context, name):
    return _clone(context, name) / '.git' / 'ticket-sync'


@given(r'Ann and Bob have clones of one tickets repo with ticket "(?P<ticket_id>[^"]+)"')
def step_ann_and_bob(context, ticket_id):
    remote = _remote(context)
    _git(context.test_dir, 'init', '-q', '--bare', '-b', BRANCH, str(remote))
    # One line per push, to count them.
    hook = remote / 'hooks' / 'post-receive'
    hook.parent.mkdir(exist_ok=True)
    hook.write_text('#!/bin/sh\necho push >> pushes\n')
    hook.chmod(0o755)
    ann = _clone(context, 'Ann')
    _git(context.test_dir, 'clone', '-q', str(remote), str(ann))
    _write_ticket(ann, ticket_id, ticket_id, ticket_id)
    _git(ann, 'add', '-A')
    _git(ann, 'commit', '-q', '-m', 'first ticket')
    _git(ann, 'push', '-q', '-u', 'origin', f'HEAD:{BRANCH}')
    _git(context.test_dir, 'clone', '-q', str(remote), str(_clone(context, 'Bob')))
    (remote / 'pushes').unlink()


@given(r"Ann's repo takes only known statuses for tag \"(?P<tag>[^\"]+)\"")
def step_known_statuses_rule(context, tag):
    config = _clone(context, 'Ann') / TICKET_CONFIG_RELATIVE_PATH
    config.parent.mkdir(parents=True)
    config.write_text(json.dumps({'known_statuses_only_for_tags': [tag]}))


@given(r'Ann hand-edits ticket "(?P<ticket_id>[^"]+)" to status "(?P<status>[^"]+)" with tag "(?P<tag>[^"]+)"')
def step_hand_edit_status(context, ticket_id, status, tag):
    path = _clone(context, 'Ann') / '_tickets' / f'{ticket_id}.md'
    text = path.read_text()
    assert 'status: open' in text, text
    path.write_text(text.replace('status: open', f'status: {status}\ntags: [{tag}]'))


@given(r'the tickets repo syncs by itself')
def step_sync_rule(context):
    ann = _clone(context, 'Ann')
    config = ann / TICKET_CONFIG_RELATIVE_PATH
    config.parent.mkdir(parents=True)
    config.write_text(json.dumps({'sync_ticket_changes': True}))
    _git(ann, 'add', '-A')
    _git(ann, 'commit', '-q', '-m', 'sync by itself')
    _git(ann, 'push', '-q')
    _git(_clone(context, 'Bob'), 'pull', '-q')
    (_remote(context) / 'pushes').unlink()


@given(r'the tickets repo has no ticket any more')
def step_no_ticket_any_more(context):
    ann = _clone(context, 'Ann')
    _git(ann, 'rm', '-q', '-r', '_tickets')
    _git(ann, 'commit', '-q', '-m', 'remove all tickets')
    _git(ann, 'push', '-q')
    bob = _clone(context, 'Bob')
    _git(bob, 'pull', '-q')
    assert not (bob / '_tickets').exists()


@when(r'(?P<name>Ann|Bob) runs "(?P<command>[^"]+)"')
def step_person_runs(context, name, command):
    context.working_dir = str(_clone(context, name))
    step_run_command(context, command)


@when(r'Ann creates (?P<count>\d+) tickets at once')
def step_burst(context, count):
    script = shlex.quote(get_ticket_script(context))
    creates = ' & '.join(f"{script} create 'Burst {number}'" for number in range(1, int(count) + 1))
    subprocess.run(['bash', '-c', f'{creates} & wait'], cwd=str(_clone(context, 'Ann')), check=True, capture_output=True)


@then(r'the remote should have all (?P<count>\d+) burst tickets after 1 push')
def step_burst_is_one_push(context, count):
    missing = [n for n in range(1, int(count) + 1) if _remote_ticket(context, f'burst-{n}') is None]
    assert missing == [], f'not on the remote: {missing}'
    _wait_until(lambda: (_remote(context) / 'pushes').exists(), 'the push is recorded')
    pushes = (_remote(context) / 'pushes').read_text().splitlines()
    assert len(pushes) == 1, f'{len(pushes)} pushes'


@given(r'Bob has shared the ticket "(?P<title>[^"]+)"')
def step_bob_shared(context, title):
    bob = _clone(context, 'Bob')
    for command in (['create', title], ['sync']):
        subprocess.run([get_ticket_script(context), *command], cwd=str(bob), check=True, capture_output=True)


@given(r'the ticket "(?P<ticket_id>[^"]+)" records a merged commit')
def step_records_merged_commit(context, ticket_id):
    ann = _clone(context, 'Ann')
    path = ann / '_tickets' / f'{ticket_id}.md'
    entry = f"merged_commits: [.:{_git(ann, 'rev-parse', 'HEAD')}]"
    path.write_text(path.read_text().replace('links: []\n', f'links: []\n{entry}\n'))
    _git(ann, 'commit', '-q', '-a', '-m', 'record the merge')
    _git(ann, 'push', '-q')
    _git(_clone(context, 'Bob'), 'pull', '-q')


@given(r'Bob has shared the note "(?P<note>[^"]+)" on "(?P<ticket_id>[^"]+)"')
def step_bob_shared_note(context, note, ticket_id):
    for command in (['add-note', ticket_id, note], ['sync']):
        subprocess.run([get_ticket_script(context), *command], cwd=str(_clone(context, 'Bob')),
                       check=True, capture_output=True)


@when(r"Ann runs promote, and a sync brings in Bob's note after it read the tickets")
def step_sync_during_promote(context):
    # `promote` asks git about the recorded commits between reading the tickets and saving them.
    # A `git` in front of the real one syncs at exactly that moment, so nothing here is a race.
    shim = Path(context.test_dir) / 'shim' / 'git'
    shim.parent.mkdir()
    real_path = os.environ['PATH']
    shim.write_text(
        '#!/bin/sh\n'
        f'PATH={shlex.quote(real_path)}\n'
        f'[ "$1" != merge-base ] || {shlex.quote(get_ticket_script(context))} sync >&2 || exit 1\n'
        'exec git "$@"\n')
    shim.chmod(0o755)
    os.environ['PATH'] = f'{shim.parent}{os.pathsep}{real_path}'
    try:
        step_person_runs(
            context, 'Ann', 'ticket promote --from open --to punted --commits-field merged_commits --into HEAD')
    finally:
        os.environ['PATH'] = real_path


@given(r"Ann's ticket \"(?P<ticket_id>[^\"]+)\" has conflict markers")
def step_conflict_markers(context, ticket_id):
    path = _clone(context, 'Ann') / '_tickets' / f'{ticket_id}.md'
    path.write_text(path.read_text() + '<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> origin/main\n')


@given(r'Ann has committed the file "(?P<name>[^"]+)" and then its removal')
def step_file_committed_and_removed(context, name):
    clone = _clone(context, 'Ann')
    (clone / name).write_text('private\n')
    _git(clone, 'add', name)
    _git(clone, 'commit', '-q', '-m', f'add {name}')
    _git(clone, 'rm', '-q', name)
    _git(clone, 'commit', '-q', '-m', f'remove {name}')


@given(r'the remote is unreachable')
def step_remote_unreachable(context):
    _remote(context).rename(Path(context.test_dir) / 'offline.git')


@given(r'the remote is reachable again')
def step_remote_reachable(context):
    (Path(context.test_dir) / 'offline.git').rename(_remote(context))


@given(r'the remote takes (?P<seconds>\d+) seconds to answer')
def step_slow_remote(context, seconds):
    slow = Path(context.test_dir) / 'slow-upload-pack'
    slow.write_text(f'#!/bin/sh\nsleep {seconds}\nexec git-upload-pack "$@"\n')
    slow.chmod(0o755)
    _git(_clone(context, 'Ann'), 'config', 'remote.origin.uploadpack', str(slow))


@when(r'Ann captures the output of "(?P<command>[^"]+)"')
def step_capture(context, command):
    # subprocess reads stdout and stderr to the end, as `$(...)` does: any process that still
    # holds one of them keeps this call waiting.
    step_person_runs(context, 'Ann', command)


@then(r'the capture should end while the sync still runs')
def step_capture_ended_early(context):
    # The background process needs a moment to start; it then holds the lock until the remote answers.
    _wait_until(lambda: (_sync_dir(context, 'Ann') / 'lock').exists(), 'the sync runs')
    assert not (_sync_dir(context, 'Ann') / 'state.json').exists(), 'the sync had already ended'


@when(r'Ann runs "(?P<command>[^"]+)" in a terminal that closes')
def step_in_closing_terminal(context, command):
    script = command.replace('ticket ', f'{shlex.quote(get_ticket_script(context))} ', 1)
    pid, terminal = pty.fork()
    if pid == 0:
        os.chdir(_clone(context, 'Ann'))
        os.execvp('bash', ['bash', '-c', script])
    try:
        while os.read(terminal, 4096):
            pass
    except OSError:
        pass  # Linux reports the end of a terminal's output as an error.
    os.close(terminal)  # Hangs up: everything that is still in the terminal's session gets SIGHUP.
    os.waitpid(pid, 0)


@then(r'the remote should soon have the ticket "(?P<slug>[^"]+)"')
def step_remote_soon_has(context, slug):
    _wait_until(lambda: _remote_ticket(context, slug) is not None, f'{slug} is on the remote')


@then(r'the remote should have the ticket "(?P<slug>[^"]+)"')
def step_remote_has(context, slug):
    assert _remote_ticket(context, slug) is not None


@then(r'the remote ticket "(?P<slug>[^"]+)" should contain "(?P<text>[^"]+)"')
def step_remote_contains(context, slug, text):
    assert text in _remote_ticket(context, slug)


@then(r'the remote ticket "(?P<slug>[^"]+)" should not contain "(?P<text>[^"]+)"')
def step_remote_not_contains(context, slug, text):
    assert text not in _remote_ticket(context, slug)


@then(r"Ann's clone should soon have the ticket \"(?P<slug>[^\"]+)\"")
def step_ann_soon_has(context, slug):
    _wait_until(lambda: (_clone(context, 'Ann') / '_tickets' / f'{slug}.md').exists(), f'Ann has {slug}')


@then(r"Ann's clone should soon have a sync problem")
def step_ann_soon_has_problem(context):
    state = _sync_dir(context, 'Ann') / 'state.json'
    _wait_until(lambda: state.exists() and 'problem' in json.loads(state.read_text()), 'a sync failed')


@then(r"Ann's clone should have no open merge")
def step_no_open_merge(context):
    ann = _clone(context, 'Ann')
    assert not (ann / '.git' / 'MERGE_HEAD').exists()
    assert _git(ann, 'status', '--porcelain') == ''


@then(r"Ann's clone should have no sync state")
def step_no_sync_state(context):
    assert not _sync_dir(context, 'Ann').exists()


@then(r"Ann's clone should have no sync requested")
def step_no_sync_requested(context):
    assert not (_sync_dir(context, 'Ann') / 'requested').exists()
