"""What ci.yml runs for a draft, and what it may report for one.

Machines are few, so a draft gets the cheap checks on one of them. GitHub counts a skipped job as
a passed required check, so no job skipped on a draft may bear the name of a required check: a
pull request marked ready would show it passed before it had run.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import yaml

WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "ci.yml"
# The checks `main` requires (CLAUDE.md).
REQUIRED = (
    "markdown-lint", "governance", "secret-scan", "workflow-lint",
    "lint", "typecheck", "test", "build",
)  # fmt: skip
CHEAP = REQUIRED[:4]
DRAFT_JOB = "draft-checks"
NOT_DRAFT = "!github.event.pull_request.draft"
# Every workflow that skips drafts, and so has runs of both kinds for one pull request.
SKIPS_DRAFTS = ("ci.yml", "codeql.yml", "proof.yml", "story.yml", "web-e2e.yml")
# The required checks that a change without code may pass by.
CODE = REQUIRED[4:]
SKIP = "${{ needs.changes.result == 'success' && needs.changes.outputs.code == 'false' }}"


def name_of(job: str) -> str:
    """The required name everywhere but on a draft, where the skipped job must not bear it."""
    return f"${{{{ github.event.pull_request.draft && '{job} (not run on a draft)' || '{job}' }}}}"


class DraftTests(unittest.TestCase):
    def setUp(self) -> None:
        self.flow = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))
        self.jobs = self.flow["jobs"]

    def test_marking_a_pull_request_ready_starts_a_run(self) -> None:
        triggers = self.flow[True]  # YAML reads the key `on` as true
        self.assertEqual(
            triggers["pull_request"]["types"], ["opened", "synchronize", "reopened", "ready_for_review"]
        )
        self.assertEqual(triggers["push"], {"branches": ["main", "release/**"]})

    def test_a_newer_push_cancels_the_run_of_a_pull_request_and_never_one_of_main(self) -> None:
        self.assertEqual(
            self.flow["concurrency"]["cancel-in-progress"], "${{ github.event_name == 'pull_request' }}"
        )
        self.assertIn("github.sha", self.flow["concurrency"]["group"])

    def test_a_late_event_of_a_draft_push_cannot_cancel_the_run_of_the_ready_pull_request(self) -> None:
        # A push and "ready for review" right after it arrive in either order, and the push still
        # says "draft". In one group it then cancelled the only full run (seen on #683).
        skipping = [
            path.name
            for path in sorted(WORKFLOW.parent.glob("*.yml"))
            if "pull_request.draft" in path.read_text(encoding="utf-8")
        ]
        self.assertEqual(skipping, list(SKIPS_DRAFTS))  # a new one joins the rule
        for name in SKIPS_DRAFTS:
            with self.subTest(name):
                flow = yaml.safe_load((WORKFLOW.parent / name).read_text(encoding="utf-8"))
                self.assertTrue(
                    flow["concurrency"]["group"].endswith(
                        "${{ github.event.pull_request.draft && '-draft' || '' }}"
                    )
                )

    def test_no_job_skipped_on_a_draft_bears_the_name_of_a_required_check(self) -> None:
        for job in REQUIRED:
            with self.subTest(job):
                self.assertEqual(self.jobs[job]["name"], name_of(job))
        named = [body.get("name", key) for key, body in self.jobs.items() if key not in REQUIRED]
        self.assertEqual([name for name in named if name in REQUIRED], [])

    def test_a_required_job_is_skipped_on_a_draft_and_at_no_other_time(self) -> None:
        # GitHub does not evaluate the name of a job it skips. Skipped for any other reason, the
        # check would never report under its name, and the pull request could not be merged.
        for job in CHEAP:
            with self.subTest(job):
                self.assertEqual(self.jobs[job]["if"], f"${{{{ {NOT_DRAFT} }}}}")
        for job in CODE:
            with self.subTest(job):
                self.assertEqual(self.jobs[job]["if"], f"${{{{ !cancelled() && {NOT_DRAFT} }}}}")

    def test_a_change_without_code_passes_by_the_steps_and_anything_unknown_runs_them(self) -> None:
        for job in CODE:
            with self.subTest(job):
                self.assertIn("changes", self.jobs[job]["needs"])
                self.assertEqual(self.jobs[job]["env"]["SKIP"], SKIP)
                for step in self.jobs[job]["steps"]:
                    self.assertEqual(step["if"], "env.SKIP != 'true'")

    def test_every_job_but_the_draft_one_stays_away_from_a_draft(self) -> None:
        for key, job in self.jobs.items():
            condition = job.get("if", "")
            with self.subTest(key):
                if key == DRAFT_JOB:
                    self.assertEqual(condition, "github.event.pull_request.draft")
                elif key != "sbom":  # pushes to main only
                    self.assertIn(NOT_DRAFT, condition)
                    # Joined with `and`: nothing after it may let a draft back in.
                    outside = condition.removeprefix("${{ ").removesuffix(" }}").split("(")[0]
                    self.assertNotIn("||", outside)
        self.assertEqual(self.jobs["sbom"]["if"], "github.event_name == 'push'")

    def test_the_draft_job_runs_every_step_of_the_cheap_checks(self) -> None:
        draft = self.jobs[DRAFT_JOB]["steps"]
        self.assertEqual(self.jobs[DRAFT_JOB].get("needs"), None)  # one machine, at once
        self.assertEqual(draft[0]["with"]["fetch-depth"], 0)  # the scan reads the commits
        for job in CHEAP:
            for step in self.jobs[job]["steps"]:
                if not step.get("uses", "").startswith("actions/checkout@"):
                    with self.subTest(job=job, step=step.get("name", step.get("uses"))):
                        self.assertIn(step, draft)

    def test_fetching_main_leaves_a_full_clone_whole(self) -> None:
        # The draft job clones everything for the secret scan. A fetch with a depth cuts the
        # history below main's tip, and the scan of base..head then reads far more than the PR.
        (step,) = [
            s for s in self.jobs["governance"]["steps"] if s.get("name") == "Fetch main for the migration draft check"
        ]
        self.assert_after_step(step, {"false": [], "true": ["--depth=1"]}, shallow_after=lambda before: before)

    def test_the_drift_step_fetches_the_history_in_both_jobs(self) -> None:
        # `draft-checks` already has all of it, and git refuses to unshallow a complete clone.
        (step,) = [s for s in self.jobs["governance"]["steps"] if s.get("name") == "Check a client copy changed only client/"]
        command = "python3 scripts/release/run.py drift"
        self.assertTrue(step["run"].rstrip().endswith(command))
        fetch_only = {**step, "run": step["run"].rstrip().removesuffix(command)}
        self.assert_after_step(fetch_only, {"false": [], "true": ["--depth=1"]}, shallow_after=lambda _: "false")

    def assert_after_step(self, step: dict, clones: dict, shallow_after) -> None:
        """Runs a step's script in a full and in a shallow clone of a repository of two commits."""
        with tempfile.TemporaryDirectory() as folder:
            origin, clone = Path(folder) / "origin", Path(folder) / "clone"
            git = ["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"]

            def run(*args: str, cwd: Path = origin) -> str:
                return subprocess.run([*git, *args], cwd=cwd, check=True, capture_output=True, text=True).stdout

            origin.mkdir()
            run("init", "--initial-branch=main")
            for message in ("one", "two"):
                run("commit", "--allow-empty", "-m", message)
            for shallow, depth in clones.items():
                with self.subTest(shallow=shallow):
                    run("clone", *depth, origin.as_uri(), str(clone), cwd=Path(folder))
                    subprocess.run(
                        ["bash", "-e", "-c", step["run"]],
                        cwd=clone, check=True, capture_output=True, env={**os.environ, **step["env"], "GH_TOKEN": "x"},
                    )  # fmt: skip
                    self.assertEqual(
                        run("rev-parse", "--is-shallow-repository", cwd=clone).strip(), shallow_after(shallow)
                    )
                    shutil.rmtree(clone)

if __name__ == "__main__":
    unittest.main()
