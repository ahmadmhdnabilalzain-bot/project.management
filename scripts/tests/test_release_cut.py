"""`release`: what is tagged, what is refused, and what a dry run leaves alone."""

from __future__ import annotations

import json
import unittest

from release_world import World, no_gh, v

from release import github
from release.errors import ReleaseError
from release.record import read_record


class CutTests(World):
    def table(self, sql: str) -> dict[str, str]:
        return {
            "apps/api/drizzle/0001_a.sql": sql,
            "apps/api/drizzle/meta/_journal.json": self.journal("0000_start", "0001_a"),
        }

    def test_a_release_tags_the_head_of_main_and_opens_its_patch_branch(self) -> None:
        head = self.author.run("rev-parse", "HEAD")
        out = self.root / "release.json"
        self.release("v1.0.0", out=out)

        refs = self.refs(self.master)
        self.assertEqual(refs["refs/heads/release/1.0"], head)
        record = read_record(self.clone(self.master), v("v1.0.0"))
        self.assertEqual((record.commit, record.previous), (head, None))
        self.assertEqual(record.newMigrations, ["0000_start"])
        self.assertEqual(record.minUpgradeFrom, "v1.0.0")
        self.assertEqual(json.loads(out.read_text())["version"], "v1.0.0")

    def test_the_next_release_lists_only_its_own_migrations(self) -> None:
        self.release("v1.0.0")
        self.commit("feat: more", {"apps/api/drizzle/meta/_journal.json": self.journal("0000_start", "0001_more")})
        record = self.release("v1.1.0", new_settings=("NEW_SETTING",))
        self.assertEqual(record.newMigrations, ["0001_more"])
        self.assertEqual((record.firstMigration, record.lastMigration), ("0000_start", "0001_more"))
        self.assertEqual((record.previous, record.newSettings), ("v1.0.0", ["NEW_SETTING"]))

    def test_a_dry_run_publishes_nothing(self) -> None:
        before = self.refs(self.master)
        self.release("v1.0.0", dry_run=True)
        self.assertEqual(self.refs(self.master), before)
        self.assertIn("dry run, not done: tag v1.0.0", "\n".join(self.said))

    def test_versions_are_not_skipped_or_reused(self) -> None:
        self.release("v1.0.0")
        for wrong in ("v1.0.0", "v1.0.2", "v1.2.0", "v3.0.0", "v0.9.0"):
            with self.subTest(wrong), self.assertRaisesRegex(ReleaseError, "cannot follow"):
                self.release(wrong)

    def test_the_first_release_is_not_a_patch(self) -> None:
        with self.assertRaisesRegex(ReleaseError, "first release"):
            self.release("v1.0.1")

    def test_a_patch_is_cut_from_its_branch_and_holds_no_unreleased_work(self) -> None:
        self.release("v1.0.0")
        self.commit("feat: not released yet", {"app/new.txt": "x\n"})
        self.on_branch("release/1.0")
        fix = self.commit("fix: the bug", {"app/shared.txt": "fixed\n"}, branch="release/1.0")

        record = self.release("v1.0.1")

        self.assertEqual(record.commit, fix)
        self.assertIsNone(self.clone(self.master).read("v1.0.1", "app/new.txt"))

    def test_a_commit_of_another_branch_is_refused(self) -> None:
        self.release("v1.0.0")
        ahead = self.commit("feat: on main only", {"app/new.txt": "x\n"})
        with self.assertRaisesRegex(ReleaseError, "not on release/1.0"):
            self.release("v1.0.1", commit=ahead)

    def test_a_minor_release_waits_for_every_fix_to_reach_main(self) -> None:
        self.release("v1.0.0")
        self.on_branch("release/1.0")
        self.commit("fix: only on the branch", {"app/shared.txt": "fixed\n"}, branch="release/1.0")
        self.release("v1.0.1")
        with self.assertRaisesRegex(ReleaseError, "fix: only on the branch"):
            self.release("v1.1.0")

    def test_a_carried_fix_lets_the_minor_release_through_and_is_not_asked_again(self) -> None:
        self.release("v1.0.0")
        self.on_branch("release/1.0")
        fix = self.commit("fix: the bug", {"app/shared.txt": "fixed\n"}, branch="release/1.0")
        self.on_branch("main")
        # Carried by a different change, so git cannot tell by itself.
        self.commit("fix: the bug, on main", {"app/shared.txt": "fixed another way\n"})

        with self.assertRaisesRegex(ReleaseError, "--carried"):
            self.release("v1.1.0")
        self.release("v1.1.0", carried=(fix[:10],))
        self.commit("feat: more", {"app/new.txt": "x\n"})
        self.release("v1.2.0")

    def test_a_fix_cherry_picked_to_main_needs_no_word(self) -> None:
        self.release("v1.0.0")
        self.on_branch("release/1.0")
        fix = self.commit("fix: the bug", {"app/shared.txt": "fixed\n"}, branch="release/1.0")
        self.on_branch("main")
        self.author.run("cherry-pick", fix)
        self.author.run("push", "--quiet", "origin", "HEAD:main")
        self.release("v1.1.0")

    def test_a_major_release_says_from_where_it_can_be_taken(self) -> None:
        self.release("v1.0.0")
        with self.assertRaisesRegex(ReleaseError, "--min-upgrade-from"):
            self.release("v2.0.0")
        self.assertEqual(self.release("v2.0.0", min_upgrade_from=v("v1.0.0")).minUpgradeFrom, "v1.0.0")

    def test_migrations_without_a_number_stop_the_release(self) -> None:
        self.commit("feat: a slice", {"apps/api/drizzle/drafts/M1.sql": "select 1;\n"})
        with self.assertRaisesRegex(ReleaseError, "without a number"):
            self.release("v1.0.0")

    def test_a_migration_an_earlier_release_applied_is_never_edited_or_removed(self) -> None:
        # A database that ran the file does not run it again: the edit would reach fresh
        # installations only, and no upgraded one.
        self.commit("feat: a table", {"apps/api/drizzle/0001_a.sql": "CREATE TABLE a ();\n"})
        self.release("v0.1.0")
        self.commit("fix: the table", {"apps/api/drizzle/0001_a.sql": "CREATE TABLE a (id int);\n"})
        with self.assertRaisesRegex(ReleaseError, r"(?s)v0\.1\.0.*0001_a\.sql"):
            self.release("v0.2.0")
        self.author.run("rm", "--quiet", "apps/api/drizzle/0001_a.sql")
        self.author.run("commit", "--quiet", "-m", "fix: no table")
        self.author.run("push", "--quiet", "origin", "main")
        with self.assertRaisesRegex(ReleaseError, r"(?s)v0\.1\.0.*0001_a\.sql"):
            self.release("v0.2.0")

    def test_a_patch_never_gives_a_migration_of_a_newer_line_other_contents(self) -> None:
        # Neither file could ever change again, and no database could take both.
        self.release("v1.0.0")
        self.commit("feat: a table", self.table("CREATE TABLE a (id int);\n"))
        self.release("v1.1.0")
        self.on_branch("release/1.0")
        self.commit("fix: a table", self.table("CREATE TABLE a ();\n"), branch="release/1.0")
        with self.assertRaisesRegex(ReleaseError, r"(?s)v1\.1\.0.*0001_a\.sql"):
            self.release("v1.0.1")

    def test_a_patch_of_an_earlier_commit_does_not_claim_the_fixes_of_a_later_one(self) -> None:
        start = self.author.run("rev-parse", "HEAD")
        self.release("v1.0.0")
        self.release("v1.1.0")
        self.on_branch("release/1.0")
        fix = self.commit("fix: the bug", {"app/shared.txt": "fixed\n"}, branch="release/1.0")
        self.release("v1.0.1")
        self.on_branch("release/1.1")
        self.author.run("cherry-pick", fix)
        self.author.run("push", "--quiet", "origin", "HEAD:release/1.1")
        self.assertEqual(self.release("v1.1.1").carriedUpTo["release/1.0"], fix)

        self.assertEqual(self.release("v1.1.2", commit=start).carriedUpTo["release/1.0"], start)

    def test_an_open_release_gate_stops_the_release(self) -> None:
        self.commit("docs: a gate", {"docs/design/release-and-client-copies.md": "| a gate |\n"})
        with self.assertRaisesRegex(ReleaseError, "gate is open"):
            self.release("v1.0.0")


class GreenTests(unittest.TestCase):
    URL = "https://github.com/owner/name.git"

    @staticmethod
    def checks(**conclusions: str) -> str:
        names = dict.fromkeys(github.REQUIRED_CHECKS, "success")
        names.update({key.replace("_", "-"): value for key, value in conclusions.items()})
        return json.dumps(
            {"check_runs": [{"name": n, "conclusion": c} for n, c in names.items() if c != "absent"]}
        )

    def test_all_eight_checks_succeeded(self) -> None:
        github.require_green(self.URL, "a" * 40, lambda _: self.checks(), unchecked=False)

    def test_a_failed_skipped_or_missing_check_is_named(self) -> None:
        for conclusion in ("failure", "skipped", "absent"):
            with self.subTest(conclusion), self.assertRaisesRegex(ReleaseError, "not green: secret-scan"):
                github.require_green(
                    self.URL, "a" * 40, lambda _: self.checks(secret_scan=conclusion), unchecked=False
                )

    def test_the_checks_of_a_github_master_cannot_be_waved_through(self) -> None:
        with self.assertRaisesRegex(ReleaseError, "refused"):
            github.require_green(self.URL, "a" * 40, no_gh, unchecked=True)

    def test_a_master_elsewhere_needs_the_operators_word(self) -> None:
        with self.assertRaisesRegex(ReleaseError, "--unchecked-ci"):
            github.require_green("/tmp/master.git", "a" * 40, no_gh, unchecked=False)


if __name__ == "__main__":
    unittest.main()
