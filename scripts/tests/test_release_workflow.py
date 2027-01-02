"""What the release workflow may do: by hand only, a dry run unless asked, least rights."""

from __future__ import annotations

import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from release.github import REQUIRED_CHECKS  # noqa: E402

try:
    import yaml
except ImportError:  # requirements-dev.txt has it; CI installs it before the script tests
    yaml = None

WORKFLOWS = Path(__file__).resolve().parents[2] / ".github" / "workflows"


@unittest.skipIf(yaml is None, "PyYAML is not installed")
class ReleaseWorkflowTests(unittest.TestCase):
    def setUp(self) -> None:
        self.text = (WORKFLOWS / "release.yml").read_text(encoding="utf-8")
        self.flow = yaml.safe_load(self.text)
        self.build, self.publish = self.flow["jobs"]["build"], self.flow["jobs"]["publish"]

    def commands(self, job: dict) -> str:
        return "\n".join(step.get("run", "") for step in job["steps"])

    def test_it_runs_by_hand_only_and_publishes_only_when_asked(self) -> None:
        triggers = self.flow[True]  # YAML reads the key `on` as true
        self.assertEqual(list(triggers), ["workflow_dispatch"])
        self.assertIs(triggers["workflow_dispatch"]["inputs"]["publish"]["default"], False)
        self.assertEqual(self.publish["if"], "${{ inputs.publish }}")
        self.assertEqual(self.publish["needs"], "build")

    def test_only_the_publishing_job_may_write(self) -> None:
        self.assertEqual(self.flow["permissions"], {})
        self.assertEqual(self.build["permissions"], {"contents": "read", "checks": "read"})
        self.assertEqual(self.publish["permissions"], {"contents": "write", "checks": "read"})

    def test_the_build_job_cannot_publish(self) -> None:
        release = [line for line in self.commands(self.build).split("\n") if "run.py release" in line]
        self.assertEqual(len(release), 1)
        self.assertIn("--dry-run", release[0])
        self.assertNotIn("--dry-run", self.commands(self.publish))

    def test_no_job_takes_the_name_of_a_required_check(self) -> None:
        # A job's name is a check on the commit: its own unfinished run would refuse the release.
        names = {job.get("name", key) for key, job in self.flow["jobs"].items()}
        self.assertFalse(names & set(REQUIRED_CHECKS), names)

    def test_both_jobs_release_the_commit_that_was_dispatched(self) -> None:
        for job in (self.build, self.publish):
            self.assertIn('--commit "${GITHUB_SHA}"', self.commands(job))

    def test_no_input_is_written_into_a_script(self) -> None:
        self.assertNotIn("${{", self.commands(self.build) + self.commands(self.publish))

    def test_nothing_is_pushed_to_a_registry_or_deployed(self) -> None:
        self.assertNotRegex(self.text, r"docker (login|push)|--push|packages: write")

    def test_publishing_goes_through_the_release_environment(self) -> None:
        self.assertEqual(self.publish["environment"], "release")
        self.assertNotIn("environment", self.build)

    def test_new_settings_reach_the_record(self) -> None:
        self.assertIn("new-settings", self.flow[True]["workflow_dispatch"]["inputs"])
        for job in (self.build, self.publish):
            self.assertIn('--new-setting "${NEW_SETTINGS}"', self.commands(job))

    def test_the_build_sees_every_tag_and_builds_a_commit_before_its_tag(self) -> None:
        checkout = self.build["steps"][0]
        self.assertEqual(checkout["with"]["fetch-depth"], 0)
        self.assertIn("--candidate", self.commands(self.build))

    def test_every_step_that_reads_the_master_has_the_token_for_git(self) -> None:
        # The release command clones the master, which may be private: `gh` needs the token
        # to set git up, and again when git asks it for the login.
        for job in (self.build, self.publish):
            steps = job["steps"]
            runs = [step.get("run", "") for step in steps]
            setup = runs.index("gh auth setup-git")
            release = next(at for at, run in enumerate(runs) if "run.py release" in run)
            self.assertLess(setup, release)
            for at in (setup, release):
                self.assertIn("GH_TOKEN", {**job["env"], **steps[at].get("env", {})})

    def test_actions_are_pinned_and_the_scanner_is_the_one_ci_uses(self) -> None:
        for use in re.findall(r"uses: (\S+)", self.text):
            self.assertRegex(use, r"^(\./|[\w./-]+@[0-9a-f]{40}$)")
        ci = yaml.safe_load((WORKFLOWS / "ci.yml").read_text(encoding="utf-8"))
        for name in ("TRIVY_VERSION", "TRIVY_SHA256"):
            self.assertEqual(self.flow["env"][name], ci["env"][name])


if __name__ == "__main__":
    unittest.main()
