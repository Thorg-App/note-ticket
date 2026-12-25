"""Behave environment setup for ticket CLI tests."""

import json
import os
import signal
import shutil
import subprocess
import tempfile
import time
from pathlib import Path


def _git_init(path):
    """Initialize a git repository at path (tickets are anchored to the repo root)."""
    subprocess.run(
        ['git', 'init', '-q'],
        cwd=str(path),
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def before_all(context):
    """Set up test environment before all tests."""
    # Store the project directory (where the ticket script lives)
    context.project_dir = Path(__file__).parent.parent.resolve()


def _use_scratch_home(context):
    """Point HOME at a fresh directory for one scenario.

    WHY: the CLI reads ~/.config/ticket/ticket_config.json. A developer's real one may name a
    live shared tickets repo, which the scenarios would then write to.
    """
    context.home_dir = tempfile.mkdtemp(prefix='ticket_home_')
    (Path(context.home_dir) / '.gitconfig').write_text(
        '[user]\n\tname = Ticket Tests\n\temail = tests@example.com\n[init]\n\tdefaultBranch = main\n')
    os.environ['HOME'] = context.home_dir


def before_scenario(context, scenario):
    """Create a fresh temporary directory for each scenario."""
    _use_scratch_home(context)

    # Create a temporary directory for this scenario, initialized as a git repo
    # so that `git rev-parse --show-toplevel` resolves it as the tickets root.
    context.test_dir = tempfile.mkdtemp(prefix='ticket_test_')
    _git_init(context.test_dir)

    # Whole seconds, because the CLI stamps `*_iso` fields at second precision: a stamp
    # written during this scenario is never earlier than this.
    context.scenario_started_epoch_seconds = int(time.time())

    # No isolated copy of the tool unless the scenario asks for one: every other scenario
    # drives the checkout's own ./ticket.
    context.tool_dir = None
    context.ticket_script_override = None

    # The shared ticket-id counter is OFF unless a scenario starts the local fake
    # (features/steps/id_counter_steps.py): tests MUST NOT claim real ids over the network.
    os.environ['TICKET_ID_COUNTER_URL'] = ''
    context.fake_id_counter = None

    # Initialize tracking
    context.tickets = {}
    context.last_created_id = None
    context.stdout = ''
    context.stderr = ''
    context.returncode = None


def after_scenario(context, scenario):
    """Clean up temporary directories after each scenario."""
    fake_id_counter = getattr(context, 'fake_id_counter', None)
    if fake_id_counter is not None:
        fake_id_counter.shutdown()
        fake_id_counter.server_close()
    if hasattr(context, 'test_dir') and os.path.exists(context.test_dir):
        _restore_directory_permissions(context.test_dir)
        _stop_background_syncs(context.test_dir)
        # A sync that was only just starting may still write.
        shutil.rmtree(context.test_dir, ignore_errors=True)
    shutil.rmtree(context.home_dir, ignore_errors=True)
    # rmtree unlinks the node_modules SYMLINK without descending into the real one.
    tool_dir = getattr(context, 'tool_dir', None)
    if tool_dir and os.path.exists(tool_dir):
        shutil.rmtree(tool_dir)


def _stop_background_syncs(test_dir):
    """Kill the syncs a scenario left running, so none works in a directory that is being deleted."""
    for lock in Path(test_dir).glob('*/.git/ticket-sync/lock'):
        try:
            os.kill(json.loads(lock.read_text())['pid'], signal.SIGKILL)
        except (OSError, ValueError):
            pass  # It has just ended by itself.


def _restore_directory_permissions(root):
    """Make every directory writable again.

    A scenario may drop write permission to exercise an unwritable tickets directory,
    and rmtree cannot unlink out of one.
    """
    for directory, _subdirs, _files in os.walk(root):
        os.chmod(directory, 0o755)


def before_feature(context, feature):
    """Called before each feature file is processed."""
    pass


def after_feature(context, feature):
    """Called after each feature file is processed."""
    pass
