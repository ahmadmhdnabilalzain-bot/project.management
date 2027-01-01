"""The proof runner keeps every password and key away from other users of the machine."""

import importlib.util
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]


def load_runner():
    spec = importlib.util.spec_from_file_location("proof_run", ROOT / "scripts/proof/run.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


VALUES = {
    "PROOF_OIDC_ADMIN_KEY": "admin-value",
    "PROOF_USER_PASSWORD": "user-value",
    "PROOF_DB_MIGRATOR_KEY": "migrator-value",
    "PROOF_DB_APP_KEY": "app-value",
    "PROOF_DB_RELAY_KEY": "relay-value",
    "PROOF_DB_SWEEPER_KEY": "sweeper-value",
    "PROOF_DB_TIMER_KEY": "timer-value",
    "PROOF_DB_AUDITOR_KEY": "auditor-value",
}


class ProofRunnerTest(unittest.TestCase):
    def setUp(self) -> None:
        self.runner = load_runner()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.runner.STATE = Path(folder.name) / "state"
        self.runner.ENV_FILE = self.runner.STATE / "env"

    def commands_of(self, action) -> list[str]:
        done = subprocess.CompletedProcess([], 0, stdout="")
        with mock.patch.object(self.runner.subprocess, "run", return_value=done) as run:
            action()
        return [" ".join(call.args[0]) for call in run.call_args_list]

    def assert_no_value_in(self, commands: list[str]) -> None:
        self.assertTrue(commands)
        for value in VALUES.values():
            self.assertFalse([command for command in commands if value in command], value)

    def test_the_state_folder_is_private(self) -> None:
        self.runner.write_environment(VALUES)
        self.assertEqual(stat.S_IMODE(self.runner.STATE.stat().st_mode), 0o700)

    def test_no_password_is_a_process_argument(self) -> None:
        self.runner.write_environment(VALUES)
        self.assert_no_value_in(self.commands_of(self.runner.create_database))
        self.assert_no_value_in(self.commands_of(lambda: self.runner.add_user("a@example.com", "A", "B")))
        self.assert_no_value_in(self.commands_of(lambda: self.runner.node("x.js", as_owner=True)))

    def test_local_state_stays_out_of_image_builds(self) -> None:
        ignored = (ROOT / ".dockerignore").read_text(encoding="utf-8").splitlines()
        self.assertLessEqual({".proof", ".story"}, set(ignored))


if __name__ == "__main__":
    unittest.main()
