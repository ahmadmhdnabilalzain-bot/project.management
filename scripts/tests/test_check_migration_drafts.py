"""Tests for scripts/check_migration_drafts.py: names, one lane per branch, empty on main."""

from __future__ import annotations

import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import check_migration_drafts as guard  # noqa: E402

DRAFTS = Path("apps/api/drizzle/drafts")
DRIZZLE = Path("apps/api/drizzle")


def git(root: Path, *args: str) -> None:
    subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args],
        cwd=root,
        check=True,
        capture_output=True,
    )


class RepoCase(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        git(self.root, "init", "-q", "-b", "main")
        self.write(DRIZZLE / "0000_init.sql", "select 0;")
        self.write(DRAFTS / "README.md", "# drafts")
        git(self.root, "add", ".")
        git(self.root, "commit", "-q", "-m", "main")
        git(self.root, "checkout", "-q", "-b", "feature")

    def write(self, relative: Path, text: str = "x") -> None:
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def commit(self) -> None:
        git(self.root, "add", ".")
        git(self.root, "commit", "-q", "-m", "change")

    def run_guard(self, *extra: str) -> int:
        return guard.main(["--root", str(self.root), "--base", "main", *extra])


class SliceIdParity(unittest.TestCase):
    def test_python_and_typescript_slice_id_patterns_are_equal(self) -> None:
        source = (REPO / "apps/api/src/platform/database/migrations/drafts.ts").read_text()
        match = re.search(r"SLICE_ID_PATTERN = /(.+)/;", source)
        self.assertIsNotNone(match, "SLICE_ID_PATTERN not found in drafts.ts")
        self.assertEqual(match.group(1), guard.SLICE_ID)


class NameRule(RepoCase):
    def test_slice_id_names_pass(self) -> None:
        for name in ("P-MIG.sql", "M02-4a.sql", "M10-12.sql"):
            self.write(DRAFTS / name)
        self.assertEqual(guard.draft_name_problems(self.root), [])

    def test_bad_names_fail(self) -> None:
        for name in ("notes.sql", "m02-4a.sql", "M02-4c.sql", "M02-4a.txt", "P-mig.sql"):
            with self.subTest(name=name):
                self.write(DRAFTS / name)
                problems = guard.draft_name_problems(self.root)
                self.assertTrue(any(name in problem for problem in problems), problems)
                (self.root / DRAFTS / name).unlink()

    def test_a_folder_in_drafts_fails(self) -> None:
        (self.root / DRAFTS / "M02-4a.sql").mkdir()
        self.assertEqual(len(guard.draft_name_problems(self.root)), 1)

    def test_missing_drafts_folder_is_fine(self) -> None:
        (self.root / DRAFTS / "README.md").unlink()
        (self.root / DRAFTS).rmdir()
        self.assertEqual(guard.draft_name_problems(self.root), [])
        self.assertEqual(self.run_guard(), 0)

    def test_main_entry_point_fails_on_a_bad_name(self) -> None:
        self.write(DRAFTS / "notes.sql")
        self.commit()
        self.assertEqual(self.run_guard(), 1)


class OneLaneRule(RepoCase):
    def test_draft_only_passes(self) -> None:
        self.write(DRAFTS / "M02-4a.sql")
        self.commit()
        self.assertEqual(self.run_guard(), 0)

    def test_numbered_only_passes(self) -> None:
        self.write(DRIZZLE / "0001_thing.sql")
        self.commit()
        self.assertEqual(self.run_guard(), 0)

    def test_both_fail(self) -> None:
        self.write(DRAFTS / "M02-4a.sql")
        self.write(DRIZZLE / "0001_thing.sql")
        self.commit()
        self.assertEqual(self.run_guard(), 1)

    def test_both_across_two_commits_still_fail(self) -> None:
        self.write(DRAFTS / "M02-4a.sql")
        self.commit()
        self.write(DRIZZLE / "0001_thing.sql")
        self.commit()
        self.assertEqual(self.run_guard(), 1)

    def test_a_draft_renumbered_on_the_branch_passes(self) -> None:
        self.write(DRAFTS / "M02-4a.sql")
        self.commit()
        (self.root / DRAFTS / "M02-4a.sql").rename(self.root / DRIZZLE / "0001_m02_4a.sql")
        self.commit()
        self.assertEqual(self.run_guard(), 0)

    def test_a_migration_added_on_main_after_branching_does_not_count(self) -> None:
        self.write(DRAFTS / "M02-4a.sql")
        self.commit()
        git(self.root, "checkout", "-q", "main")
        self.write(DRIZZLE / "0001_other.sql")
        self.commit()
        git(self.root, "checkout", "-q", "feature")
        self.assertEqual(self.run_guard(), 0)

    def test_missing_base_is_skipped_and_says_so(self) -> None:
        self.write(DRAFTS / "M02-4a.sql")
        self.write(DRIZZLE / "0001_thing.sql")
        self.commit()
        self.assertIsNone(guard.added_files(self.root, "origin/main"))
        self.assertEqual(guard.main(["--root", str(self.root), "--base", "origin/main"]), 0)

    def test_mixed_lane_problems_ignores_the_readme(self) -> None:
        self.assertEqual(
            guard.mixed_lane_problems([f"{DRAFTS}/README.md", f"{DRIZZLE}/0001_a.sql"]), []
        )


class EmptyOnMainRule(RepoCase):
    def test_readme_only_passes(self) -> None:
        self.assertEqual(self.run_guard("--require-empty"), 0)

    def test_a_draft_fails(self) -> None:
        self.write(DRAFTS / "M02-4a.sql")
        self.assertEqual(self.run_guard("--require-empty"), 1)

    def test_a_branch_run_allows_a_draft(self) -> None:
        self.write(DRAFTS / "M02-4a.sql")
        self.commit()
        self.assertEqual(self.run_guard(), 0)


class RealRepository(unittest.TestCase):
    def test_this_repository_passes_the_name_rule(self) -> None:
        self.assertEqual(guard.draft_name_problems(REPO), [])


if __name__ == "__main__":
    unittest.main()
