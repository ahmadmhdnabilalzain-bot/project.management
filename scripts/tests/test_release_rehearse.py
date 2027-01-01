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


if __name__ == "__main__":
    unittest.main()
