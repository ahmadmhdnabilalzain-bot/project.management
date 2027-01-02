"""What the upgrade rehearsal calls a loss and a change. The rehearsal itself needs Docker."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from release import rehearse  # noqa: E402
from release.rehearse import Table  # noqa: E402

BEFORE = {"public.a": Table("id", 2, "x"), "public.b": Table("id", 1, "y")}


class ComparisonTests(unittest.TestCase):
    def test_the_same_data_is_neither_lost_nor_changed(self) -> None:
        self.assertEqual(rehearse.lost(BEFORE, dict(BEFORE)), [])
        self.assertEqual(rehearse.changed(BEFORE, dict(BEFORE)), [])

    def test_fewer_rows_or_a_missing_table_is_a_loss(self) -> None:
        after = {"public.a": Table("id", 1, "z")}
        self.assertEqual(
            rehearse.lost(BEFORE, after),
            ["public.a: 2 rows before, 1 after", "public.b: 1 rows before, no table after"],
        )

    def test_rows_a_migration_adds_are_a_change_and_no_loss(self) -> None:
        after = {**BEFORE, "public.a": Table("id", 3, "z"), "public.c": Table("id", 0, "")}
        self.assertEqual(rehearse.lost(BEFORE, after), [])
        self.assertEqual(rehearse.changed(BEFORE, after), ["public.a", "public.c"])

    def test_the_same_number_of_different_rows_is_a_change(self) -> None:
        after = {**BEFORE, "public.b": Table("id", 1, "other")}
        self.assertEqual(rehearse.changed(BEFORE, after), ["public.b"])

    def test_the_restored_instance_gets_an_empty_volume_of_its_own(self) -> None:
        with tempfile.TemporaryDirectory() as work:
            text = rehearse.restored_instance(Path("/copy"), Path(work)).read_text()
        self.assertIn("restored_data:/var/lib/postgresql", text)
        self.assertNotIn("postgres_data", text)

    def test_the_stack_runs_under_the_name_of_the_copy(self) -> None:
        # The product refuses to start when CLIENT_NAME is not the slug built into the copy.
        with tempfile.TemporaryDirectory() as checkout:
            self.assertEqual(rehearse.client_name(Path(checkout)), "story")
            folder = Path(checkout) / "client"
            folder.mkdir()
            (folder / "manifest.yaml").write_text('schemaVersion: 1\nclient: "acme-1"\n')
            self.assertEqual(rehearse.client_name(Path(checkout)), "acme-1")
            (folder / "manifest.yaml").write_text("schemaVersion: 1\n")
            with self.assertRaisesRegex(SystemExit, "names no client"):
                rehearse.client_name(Path(checkout))

    def test_the_stack_takes_the_name_it_is_given(self) -> None:
        compose = Path(__file__).resolve().parents[2] / "infra/story/compose.yaml"
        self.assertIn("CLIENT_NAME: ${STORY_CLIENT_NAME:-story}", compose.read_text())


class UpgradeEnvironmentTests(unittest.TestCase):
    class NewStory:
        """The set-up of the new checkout: one setting more than the old one had."""

        def make_environment(self) -> dict[str, str]:
            return {"STORY_DB_APP_KEY": "fresh", "STORY_NEW_KEY": "made", "STORY_COMMIT": "new"}

    OLD = {"STORY_DB_APP_KEY": "kept", "STORY_COMMIT": "old"}

    def test_it_keeps_what_the_installation_has_and_adds_what_the_release_asks_for(self) -> None:
        self.assertEqual(
            rehearse.upgrade_values(self.NewStory(), self.OLD),
            {"STORY_DB_APP_KEY": "kept", "STORY_NEW_KEY": "made", "STORY_COMMIT": "new"},
        )

    def test_the_file_is_for_its_owner_only_and_the_old_one_is_left(self) -> None:
        with tempfile.TemporaryDirectory() as work:
            written = rehearse.write_values(Path(work) / "upgrade.env", {"A": "1", "B": "2"})
            self.assertEqual(written.read_text(), "A=1\nB=2\n")
            self.assertEqual(written.stat().st_mode & 0o777, 0o600)


class FakeStack:
    """Records what is asked of docker compose and answers like the republish command."""

    def __init__(self, outcome: str = '{"message":"republish finished","sent":1}', code: int = 0):
        self.calls: list[tuple[tuple[str, ...], dict]] = []
        self.outcome, self.code = outcome, code

    def compose(self, *arguments: str, **options: object) -> subprocess.CompletedProcess:
        self.calls.append((arguments, options))
        if "nobody" in arguments:
            usage = 'no consumer is named "nobody" (registered: a.one, b.two). Usage: republish'
            return subprocess.CompletedProcess(arguments, 2, json.dumps({"message": usage}), "")
        return subprocess.CompletedProcess(arguments, self.code, "noise\n" + self.outcome, "")


class QueueAfterARestoreTests(unittest.TestCase):
    # ADR-0019: after a database restore the queue starts empty and is filled from the outbox.
    SINCE = "2027-01-01T00:00:00Z"
    VALUES = {"STORY_DB_APP_KEY": "k3y"}

    def test_every_registered_consumer_is_sent_the_events_again(self) -> None:
        stack = FakeStack()
        rehearse.republish(stack, self.VALUES, self.SINCE)
        sent = [call for call in stack.calls if "--execute" in call[0]]
        self.assertEqual([c[0][c[0].index("--consumer") + 1] for c in sent], ["a.one", "b.two"])
        for arguments, options in sent:
            self.assertIn("rollback", arguments)
            self.assertIn(self.SINCE, arguments)
            # The password travels in the environment, never on the command line.
            self.assertNotIn("k3y", " ".join(arguments))
            self.assertIn("k3y", options["env"]["DATABASE_URL"])

    def test_a_consumer_that_cannot_be_sent_to_stops_the_rehearsal(self) -> None:
        with self.assertRaisesRegex(SystemExit, "a.one"):
            rehearse.republish(FakeStack('{"code":"REPUBLISH_NO_ROOM"}', code=1), self.VALUES, self.SINCE)

    def test_no_list_of_consumers_stops_the_rehearsal(self) -> None:
        stack = FakeStack()
        stack.compose = lambda *a, **o: subprocess.CompletedProcess(a, 1, "boom", "")
        with self.assertRaisesRegex(SystemExit, "consumers"):
            rehearse.republish(stack, self.VALUES, self.SINCE)

    def test_the_queue_is_emptied(self) -> None:
        stack = FakeStack()
        with mock.patch.object(rehearse.subprocess, "run") as run:
            rehearse.empty_queue(stack)
        self.assertEqual(stack.calls[0][0], ("rm", "--stop", "--force", "valkey"))
        self.assertIn("pm-story_valkey_data", run.call_args.args[0])


if __name__ == "__main__":
    unittest.main()
