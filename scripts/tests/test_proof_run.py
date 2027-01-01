"""The proof runner keeps passwords away from other users of the machine, and sets up a sound client."""

import importlib.util
import json
import re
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


class FirstAdministratorRunbookTest(unittest.TestCase):
    """The runbook a client's operator follows says what the proof runner does."""

    def setUp(self) -> None:
        self.runbook = (ROOT / "docs/runbooks/first-administrator.md").read_text(encoding="utf-8")
        self.runner = (ROOT / "scripts/proof/run.py").read_text(encoding="utf-8")

    def test_every_command_of_a_new_installation_is_in_the_runbook(self) -> None:
        seed = self.runner.split("def seed()")[1].split("def test()")[0]
        commands = re.findall(r'"(dist/[\w./-]+\.js)"', seed)
        self.assertTrue(commands)
        self.assertEqual([c for c in commands if c not in self.runbook], [])

    def test_the_request_to_move_the_stage_is_one_the_api_takes(self) -> None:
        client = (ROOT / "apps/web/src/api/client.ts").read_text(encoding="utf-8")
        header = re.search(r"CSRF_HEADER = '([^']+)'", client)
        assert header is not None
        for needed in (header.group(1), "Idempotency-Key", "/stage/open", "tender_employer_representative"):
            self.assertIn(needed, self.runbook)
        # The API takes a quoted string only.
        self.assertIn("""'Idempotency-Key': `"${crypto.randomUUID()}"`""", self.runbook)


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

    def test_takes_the_printed_invitation_link(self) -> None:
        printed = 'made {"link":"https://127.0.0.1:10443/api/auth/invitation?token=abc"}\n'
        self.assertEqual(
            self.runner.invitation_link(printed),
            "https://127.0.0.1:10443/api/auth/invitation?token=abc",
        )

    def test_stops_when_no_invitation_was_printed(self) -> None:
        with self.assertRaises(SystemExit):
            self.runner.invitation_link("nothing to accept")

    def test_stories_are_not_run_before_the_set_up(self) -> None:
        self.runner.STORY_ENV = self.runner.STATE / "story.env"
        with self.assertRaises(SystemExit):
            self.runner.test()


class ProofClientTest(unittest.TestCase):
    """The set-up follows the order of `client.json`, so the file has to hold together."""

    def setUp(self) -> None:
        self.client = json.loads(load_runner().CLIENT.read_text(encoding="utf-8"))

    def test_each_person_is_invited_by_someone_who_came_before_and_belongs_to_a_company(self) -> None:
        companies = {"client", *(company["key"] for company in self.client["companies"])}
        signed_in = {"administrator"}
        # The set-up invites the administrator's own invitations first, then the others.
        for person in sorted(self.client["people"], key=lambda one: one["invitedBy"] != "administrator"):
            self.assertIn(person["invitedBy"], signed_in, person["id"])
            self.assertIn(person["company"], companies, person["id"])
            signed_in.add(person["id"])

    def test_the_people_of_the_stories_have_a_role(self) -> None:
        seated = {person["id"] for person in self.client["people"] if "role" in person}
        self.assertLessEqual(set(self.client["story"].values()), seated)


if __name__ == "__main__":
    unittest.main()
