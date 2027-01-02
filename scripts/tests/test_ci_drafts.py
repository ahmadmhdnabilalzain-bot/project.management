"""What ci.yml runs for a draft, and what it may report for one.

Machines are few, so a draft gets the cheap checks on one of them. GitHub counts a skipped job as
a passed required check, so no job skipped on a draft may bear the name of a required check: a
pull request marked ready would show it passed before it had run.
"""

from __future__ import annotations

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
        self.assertEqual(triggers["push"], {"branches": ["main"]})

    def test_a_newer_push_cancels_the_run_of_a_pull_request_and_never_one_of_main(self) -> None:
        self.assertEqual(
            self.flow["concurrency"]["cancel-in-progress"], "${{ github.event_name == 'pull_request' }}"
        )
        self.assertIn("github.sha", self.flow["concurrency"]["group"])

    def test_no_job_skipped_on_a_draft_bears_the_name_of_a_required_check(self) -> None:
        for job in REQUIRED:
            with self.subTest(job):
                self.assertEqual(self.jobs[job]["name"], name_of(job))
        named = [body.get("name", key) for key, body in self.jobs.items() if key not in REQUIRED]
        self.assertEqual([name for name in named if name in REQUIRED], [])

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


if __name__ == "__main__":
    unittest.main()
