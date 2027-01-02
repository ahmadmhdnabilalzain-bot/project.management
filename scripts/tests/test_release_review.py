"""Ways a release or an upgrade could lose a fix, fork the database or leak a client, each refused."""

from __future__ import annotations

import json
import os
import re
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from release_world import World, no_gh, v

from release import client, github
from release.drift import require_no_drift
from release.errors import ReleaseError
from release.git import Repository
from release.record import read_record
from release.upgrade import Client, Outcome, upgrade, upgrade_all

try:
    import yaml
except ImportError:  # pragma: no cover - CI installs the dev requirements
    yaml = None

JOURNAL = "apps/api/drizzle/meta/_journal.json"
ROOT = Path(__file__).resolve().parents[2]


def journal(*names: str, when: int = 0) -> str:
    entries = [{"tag": name, "when": when + number} for number, name in enumerate(names)]
    return json.dumps({"entries": entries})


class Lines(World):
    """v1.0.0 and a newer line v1.1.0."""

    def setUp(self) -> None:
        super().setUp()
        self.release("v1.0.0")

    def newer_line(self) -> None:
        self.commit("feat: more", {"app/new.txt": "x\n"})
        self.release("v1.1.0")

    def fix_on(self, branch: str, files: dict[str, str] | None = None) -> str:
        self.on_branch(branch)
        return self.commit("fix: the bug", files or {"app/shared.txt": "fixed\n"}, branch=branch)

    def outcome(self, copy: str, version: str) -> tuple[Outcome, str]:
        (result,) = self.upgrade(version, copy)
        return result.outcome, result.detail


class NoFixIsLostTests(Lines):
    def copy_on_the_old_patch(self) -> str:
        copy = self.new_client("v1.0.0")
        self.newer_line()
        self.fix_on("release/1.0")
        self.release("v1.0.1")
        self.upgrade("v1.0.1", copy)
        self.merge(copy, "v1.0.1")
        return copy

    def merge(self, copy_url: str, version: str) -> None:
        copy = self.clone(copy_url)
        copy.run("merge", "--quiet", "--no-ff", "-m", "merge", f"origin/upgrade/{version}")
        copy.run("push", "--quiet", "origin", "HEAD:main")

    def test_a_release_without_the_fix_a_copy_has_is_refused(self) -> None:
        copy = self.copy_on_the_old_patch()
        outcome, detail = self.outcome(copy, "v1.1.0")
        self.assertEqual(outcome, Outcome.FAILED, detail)
        self.assertIn("does not hold the fixes of v1.0.1", detail)

    def test_a_patch_of_the_newer_line_that_holds_the_fix_is_taken(self) -> None:
        copy = self.copy_on_the_old_patch()
        self.fix_on("release/1.1")
        record = self.release("v1.1.1")
        self.assertIn("release/1.0", record.carriedUpTo)
        outcome, detail = self.outcome(copy, "v1.1.1")
        self.assertEqual(outcome, Outcome.OPENED, detail)

    def test_a_patch_of_the_newer_line_records_nothing_it_does_not_hold(self) -> None:
        copy = self.copy_on_the_old_patch()
        self.fix_on("release/1.1", {"app/other.txt": "another\n"})
        self.release("v1.1.1")
        outcome, detail = self.outcome(copy, "v1.1.1")
        self.assertEqual(outcome, Outcome.FAILED, detail)


class MigrationsNeverForkTests(Lines):
    FIX = {JOURNAL: journal("0000_start", "0001_fix"), "apps/api/drizzle/0001_fix.sql": "select 1;\n"}
    FEATURE = {JOURNAL: journal("0000_start", "0001_feature"), "apps/api/drizzle/0001_feature.sql": "select 2;\n"}

    def setUp(self) -> None:
        World.setUp(self)
        self.commit("chore: journal", {JOURNAL: journal("0000_start")})
        self.release("v1.0.0")

    def test_a_minor_release_keeps_the_order_of_a_patch_before_it(self) -> None:
        fix = self.fix_on("release/1.0", self.FIX)
        self.release("v1.0.1")
        self.on_branch("main")
        self.commit("feat: a table", self.FEATURE)
        with self.assertRaisesRegex(ReleaseError, "(?s)migrations.*v1.0.1"):
            self.release("v1.1.0", carried=(fix,))

    def test_a_patch_adds_no_migration_beside_those_of_a_newer_line(self) -> None:
        self.commit("feat: a table", self.FEATURE)
        self.release("v1.1.0")
        self.fix_on("release/1.0", self.FIX)
        with self.assertRaisesRegex(ReleaseError, "(?s)migrations.*v1.1.0"):
            self.release("v1.0.1")

    def test_a_patch_may_add_one_while_the_newer_line_added_none(self) -> None:
        self.commit("feat: more", {"app/new.txt": "x\n"})
        self.release("v1.1.0")
        self.fix_on("release/1.0", self.FIX)
        self.release("v1.0.1")

    def test_an_old_line_is_still_patched_after_a_newer_one_added_a_migration(self) -> None:
        self.commit("feat: a table", self.FEATURE)
        self.release("v1.1.0")
        self.fix_on("release/1.0")
        self.release("v1.0.1")

    def test_a_released_migration_stays_in_the_journal(self) -> None:
        self.commit("feat: a table", self.FEATURE)
        self.release("v1.1.0")
        self.commit("chore: dropped", {JOURNAL: journal("0000_start")})
        with self.assertRaisesRegex(ReleaseError, "(?s)migrations.*v1.1.0"):
            self.release("v1.2.0")

    def test_a_released_migration_keeps_its_time(self) -> None:
        # The migrator runs what is newer than the last it ran, by this time.
        self.commit("chore: retime", {JOURNAL: journal("0000_start", when=5)})
        with self.assertRaisesRegex(ReleaseError, "(?s)migrations.*v1.0.0"):
            self.release("v1.1.0")

    def test_a_patch_migration_carried_to_main_in_the_same_place_is_taken(self) -> None:
        self.fix_on("release/1.0", self.FIX)
        self.release("v1.0.1")
        self.on_branch("main")
        self.author.run("cherry-pick", "origin/release/1.0")
        self.author.run("push", "--quiet", "origin", "HEAD:main")
        self.release("v1.1.0")


class TheMasterOnlyTests(Lines):
    def test_a_commit_that_holds_a_client_is_never_released(self) -> None:
        self.commit("chore: a client", {"client/settings.json": "{}\n"})
        with self.assertRaisesRegex(ReleaseError, "client/settings.json"):
            self.release("v1.1.0")

    def test_a_copy_is_not_a_master_even_for_an_older_commit(self) -> None:
        older = self.commit("feat: more", {"app/new.txt": "x\n"})
        self.commit("chore: set up", {"client/manifest.yaml": "client: x\n"})
        with self.assertRaisesRegex(ReleaseError, "client's copy"):
            self.release("v1.1.0", commit=older)


class RecordTests(Lines):
    def test_a_record_that_does_not_match_its_tag_is_refused(self) -> None:
        master = self.clone(self.master)
        message = master.run("for-each-ref", "--format=%(contents)", "refs/tags/v1.0.0")
        self.commit("feat: more", {"app/new.txt": "x\n"})
        master.run("fetch", "--quiet", "origin")
        for tag in ("v1.0.0", "v1.0.5"):  # moved, and copied to another name
            with self.subTest(tag):
                target = "origin/main" if tag == "v1.0.0" else "v1.0.0^{commit}"
                master.run("tag", "--force", "--annotate", "--cleanup=verbatim", "-m", message, tag, target)
                with self.assertRaisesRegex(ReleaseError, "does not match"):
                    read_record(master, v(tag))

    def test_a_carried_commit_is_named_by_at_least_seven_characters(self) -> None:
        self.fix_on("release/1.0")
        self.release("v1.0.1")
        self.on_branch("main")
        for short in ("", "a", "abc123", "not-a-commit"):
            with self.subTest(short), self.assertRaisesRegex(ReleaseError, "7"):
                self.release("v1.1.0", carried=(short,))

    def test_a_dry_run_writes_no_file(self) -> None:
        out = self.root / "release.json"
        self.commit("feat: more", {"app/new.txt": "x\n"})
        self.release("v1.1.0", dry_run=True, out=out)
        self.assertFalse(out.exists())


class UncommittedTests(Lines):
    def test_drift_sees_what_is_not_committed(self) -> None:
        copy = self.clone(self.new_client("v1.0.0"))
        for name in ("app/shared.txt", "app/untracked.txt"):
            with self.subTest(name):
                (copy.path / name).write_text("ours\n", encoding="utf-8")
                with self.assertRaisesRegex(ReleaseError, name):
                    require_no_drift(copy, "v1.0.0", "HEAD")

    def test_the_check_of_a_client_folder_runs_only_from_a_clean_checkout(self) -> None:
        checkout = self.clone(self.master)
        for name in ("client/extra.json", "packages/client-config/src/index.ts"):
            with self.subTest(name):
                path = checkout.path / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("x\n", encoding="utf-8")
                validate = client.api_validator(checkout, "HEAD", checkout)
                with self.assertRaisesRegex(ReleaseError, "not committed"):
                    validate(self.root / "folder")
                path.unlink()


class MissingPullRequestTests(Lines):
    URL = "https://github.com/owner/acme.git"

    def setUp(self) -> None:
        super().setUp()
        copy = self.new_client("v1.0.0")
        # git reaches the GitHub address at the throwaway repository.
        environment = mock.patch.dict(
            os.environ,
            {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": f"url.{copy}.insteadOf", "GIT_CONFIG_VALUE_0": self.URL},
        )
        environment.start()
        self.addCleanup(environment.stop)
        self.fix_on("release/1.0")
        self.release("v1.0.1")
        self.open: list[str] = []
        self.refused = True

    def gh(self, arguments: list[str]) -> str:
        path = arguments[1]
        if ".private" in arguments:
            return "true\n"
        if "head=owner:upgrade/v1.0.1" in path:
            return "".join(f"{url}\n" for url in self.open)
        if self.refused:
            raise ReleaseError("gh api failed: refused")
        self.open.append("https://github.com/owner/acme/pull/1")
        return self.open[-1] + "\n"

    def run_upgrade(self, dry_run: bool = False) -> object:
        return upgrade(
            Client("acme", self.URL), self.master, v("v1.0.1"), self.work(), self.publisher(dry_run), self.gh
        )

    def test_a_pushed_branch_without_a_pull_request_gets_one(self) -> None:
        with self.assertRaisesRegex(ReleaseError, "refused"):
            self.run_upgrade()  # the branch is pushed, the pull request is not opened
        with self.assertRaisesRegex(ReleaseError, "refused"):
            self.run_upgrade()  # and saying WAITING now would leave it like that
        self.assertEqual(self.run_upgrade(dry_run=True).outcome, Outcome.WAITING)
        self.assertEqual(self.open, [])
        self.refused = False
        self.assertEqual(self.run_upgrade().outcome, Outcome.OPENED)
        result = self.run_upgrade()
        self.assertEqual(result.outcome, Outcome.WAITING)
        self.assertIn("/pull/1", result.detail)
        self.assertEqual(len(self.open), 1)


class WaitingBranchTests(Lines):
    """An upgrade branch anyone with push access may have made or changed is never vouched for."""

    def pushed(self) -> str:
        copy = self.new_client("v1.0.0")
        self.fix_on("release/1.0")
        self.release("v1.0.1")
        self.upgrade("v1.0.1", copy)
        return copy

    def assert_refused(self, copy: str) -> None:
        outcome, detail = self.outcome(copy, "v1.0.1")
        self.assertEqual(outcome, Outcome.FAILED, detail)
        self.assertIn("is not the upgrade", detail)

    def test_a_branch_with_a_further_change_is_refused(self) -> None:
        for slug_file in ("app/shared.txt", "client/settings.json"):
            with self.subTest(slug_file):
                self.setUp()
                copy = self.pushed()
                clone = self.clone(copy)
                clone.run("checkout", "--quiet", "-B", "upgrade/v1.0.1", "origin/upgrade/v1.0.1")
                self.commit("edit", {slug_file: "slipped in\n"}, repository=clone, branch="upgrade/v1.0.1")
                self.assert_refused(copy)

    def test_a_branch_of_the_same_name_made_by_hand_is_refused(self) -> None:
        copy = self.new_client("v1.0.0")
        self.fix_on("release/1.0")
        self.release("v1.0.1")
        clone = self.clone(copy)
        self.commit("edit", {"app/shared.txt": "ours\n"}, repository=clone, branch="upgrade/v1.0.1")
        self.assert_refused(copy)

    def test_a_branch_still_waits_after_main_has_moved(self) -> None:
        copy = self.pushed()
        self.commit("chore: a label", {"client/labels.json": "{}\n"}, repository=self.clone(copy))
        outcome, detail = self.outcome(copy, "v1.0.1")
        self.assertEqual(outcome, Outcome.WAITING, detail)


class OnlyAClientsOwnRepositoryTests(Lines):
    def test_a_public_repository_is_never_upgraded(self) -> None:
        # The upgrade would push the copy's files to it. It is refused before anything is read.
        with mock.patch.object(Repository, "clone", side_effect=AssertionError("cloned")):
            with self.assertRaisesRegex(ReleaseError, "not private"):
                upgrade(
                    Client("acme", "https://github.com/owner/acme.git"), self.master, v("v1.0.0"),
                    self.work(), self.publisher(), lambda arguments: "false\n",
                )  # fmt: skip

    def test_a_merge_of_the_right_commits_with_other_files_is_refused(self) -> None:
        copy = self.new_client("v1.0.0")
        self.fix_on("release/1.0")
        self.release("v1.0.1")
        self.upgrade("v1.0.1", copy)
        clone = self.clone(copy)
        clone.run("checkout", "--quiet", "-B", "upgrade/v1.0.1", "origin/upgrade/v1.0.1")
        parents = clone.run("log", "-1", "--format=%P").split()
        (clone.path / "app/shared.txt").write_text("slipped into the merge\n", encoding="utf-8")
        clone.run("add", "--all")
        amended = clone.run("commit-tree", clone.run("write-tree"), "-p", parents[0], "-p", parents[1],
                            "-m", "chore: upgrade to v1.0.1")  # fmt: skip
        clone.run("push", "--quiet", "origin", f"+{amended}:refs/heads/upgrade/v1.0.1")
        outcome, detail = self.outcome(copy, "v1.0.1")
        self.assertEqual(outcome, Outcome.FAILED, detail)
        self.assertIn("is not the upgrade", detail)

    def test_a_copy_is_made_only_in_a_repository_of_its_client_s_name(self) -> None:
        target = self.bare("other")
        with self.assertRaisesRegex(ReleaseError, "is not named 'acme'"):
            self.new_client("v1.0.0", slug="acme", target=target)
        self.assertEqual(self.refs(target), {})

    def test_the_list_of_clients_must_agree_with_the_copy(self) -> None:
        copy = self.new_client("v1.0.0")
        self.fix_on("release/1.0")
        self.release("v1.0.1")
        results = upgrade_all(
            [Client("someone-else", copy)], self.master, v("v1.0.1"), self.work(), self.publisher(), no_gh
        )
        self.assertEqual(results[0].outcome, Outcome.FAILED)
        self.assertIn("is the copy of 'acme'", results[0].detail)
        self.assertNotIn("refs/heads/upgrade/v1.0.1", self.refs(copy))

    def test_a_repository_without_a_manifest_is_not_a_copy(self) -> None:
        bare = self.bare("acme")
        self.author.run("push", "--quiet", bare, "refs/remotes/origin/main:refs/heads/main")
        self.fix_on("release/1.0")
        self.release("v1.0.1")
        outcome, detail = self.outcome(bare, "v1.0.1")
        self.assertEqual(outcome, Outcome.FAILED, detail)
        self.assertIn("is not a copy", detail)


# The only two conditions a job with the drift check may carry: one run is a draft's or it is not.
DRAFT_SPLIT = ("${{ !github.event.pull_request.draft }}", "github.event.pull_request.draft")


def conditions_on_the_drift_check(workflow: str) -> list[str]:
    """What lets a run pass without the drift check: an `if` on the step or on its job.

    A condition such as "only where the manifest is" is passed by removing the manifest. The one
    allowed split is drafts and the rest, and then a job must run the check for each.
    """
    runs = [
        (job, step)
        for job in yaml.safe_load(workflow)["jobs"].values()
        for step in job.get("steps", ())
        if "scripts/release/run.py drift" in step.get("run", "")
    ]
    if not runs:
        return ["missing"]
    found = ["step" for _, step in runs if "if" in step]
    conditions = [job.get("if") for job, _ in runs]
    found += ["job" for condition in conditions if condition not in (None, *DRAFT_SPLIT)]
    if None not in conditions and not set(DRAFT_SPLIT) <= set(conditions):
        found.append("drafts or the rest")
    return found


class CiTests(unittest.TestCase):
    def test_a_patch_branch_gets_the_required_checks(self) -> None:
        workflow = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        branches = re.search(r"^  push:\n    branches: \[(.*)\]$", workflow, re.MULTILINE)
        self.assertIsNotNone(branches)
        self.assertIn('"release/**"', branches[1])

    @unittest.skipUnless(yaml, "PyYAML is not installed")
    def test_the_drift_check_of_a_client_copy_has_no_condition(self) -> None:
        workflow = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        self.assertEqual(conditions_on_the_drift_check(workflow), [])

    @unittest.skipUnless(yaml, "PyYAML is not installed")
    def test_a_condition_on_the_step_or_on_its_job_is_seen(self) -> None:
        run = "run: python3 scripts/release/run.py drift"
        cases = {
            "first in the step": (f"  a:\n    steps:\n      - if: x\n        {run}\n", ["step"]),
            "after the name": (f"  a:\n    steps:\n      - name: n\n        if: x\n        {run}\n", ["step"]),
            "on the job": (f"  a:\n    if: x\n    steps:\n      - {run}\n", ["job", "drafts or the rest"]),
            "nowhere": (f"  a:\n    steps:\n      - {run}\n  b:\n    if: x\n    steps: []\n", []),
            "gone": ("  a:\n    steps: []\n", ["missing"]),
            "in a job for drafts and one for the rest": (
                f"  a:\n    if: {DRAFT_SPLIT[0]}\n    steps:\n      - {run}\n"
                f"  b:\n    if: {DRAFT_SPLIT[1]}\n    steps:\n      - {run}\n",
                [],
            ),
            "not run on a draft": (
                f"  a:\n    if: {DRAFT_SPLIT[0]}\n    steps:\n      - {run}\n",
                ["drafts or the rest"],
            ),
        }
        for name, (jobs, expected) in cases.items():
            with self.subTest(name):
                self.assertEqual(conditions_on_the_drift_check("jobs:\n" + jobs), expected)

    def test_a_commit_checked_by_two_runs_is_green_when_both_are(self) -> None:
        def answer(*conclusions: str):
            runs = [{"name": n, "conclusion": c} for n in github.REQUIRED_CHECKS for c in conclusions]
            return lambda _: json.dumps({"check_runs": runs})

        url = "https://github.com/owner/name.git"
        github.require_green(url, "a" * 40, answer("success", "success"), unchecked=False)
        with self.assertRaisesRegex(ReleaseError, "not green"):
            github.require_green(url, "a" * 40, answer("success", "failure"), unchecked=False)


if __name__ == "__main__":
    unittest.main()
