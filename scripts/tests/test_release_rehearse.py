"""What the upgrade rehearsal calls a loss and a change. The rehearsal itself needs Docker."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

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


if __name__ == "__main__":
    unittest.main()
