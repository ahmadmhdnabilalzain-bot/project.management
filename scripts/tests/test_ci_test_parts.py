"""The parts of the `test` check: nothing is left out, and a part that fails fails the check."""

from __future__ import annotations

import re
import unittest
from pathlib import Path

try:
    import yaml
except ImportError:
    yaml = None

ROOT = Path(__file__).resolve().parents[2]
CLIENT_COPY = "scripts/ci/test_as_client_copy.sh"


@unittest.skipIf(yaml is None, "PyYAML is not installed")
class TestPartsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.jobs = yaml.safe_load((ROOT / ".github/workflows/ci.yml").read_text())["jobs"]
        self.job = self.jobs["test-parts"]
        self.parts = self.job["strategy"]["matrix"]["include"]

    def test_every_api_shard_is_there_once_and_is_named_as_it_runs(self) -> None:
        shards = [
            (int(shard[1]), int(shard[2]), part["part"])
            for part in self.parts
            if (shard := re.search(r"--shard=(\d+)/(\d+)$", part["command"]))
        ]
        count = len(shards)
        self.assertGreater(count, 0, "no part runs the API tests")
        self.assertEqual(
            shards, [(n, count, f"api {n} of {count}") for n in range(1, count + 1)]
        )

    def test_the_client_copy_check_is_a_part_of_its_own(self) -> None:
        # Beside a shard it took that shard over its time.
        self.assertEqual([p["part"] for p in self.parts if CLIENT_COPY in p["command"]], ["client copy"])
        self.assertNotIn(CLIENT_COPY, [step.get("run") for step in self.job["steps"]])

    def test_every_part_that_runs_api_tests_is_set_up_for_them(self) -> None:
        for part in self.parts:
            runs_api = "@pm/api run test" in part["command"] or part["command"] == CLIENT_COPY
            self.assertEqual(part.get("api", False), runs_api, part["part"])
        prepared = [step for step in self.job["steps"] if step.get("if") == "matrix.api"]
        self.assertEqual(
            [step["name"] for step in prepared],
            [
                "Build the packages the API imports",
                "Install the drawing converter",
                "Check the converter libraries install on the image's Python",
            ],
        )

    def test_the_command_of_each_part_is_what_it_runs(self) -> None:
        self.assertIn("${{ matrix.command }}", [step.get("run") for step in self.job["steps"]])

    def test_a_part_that_did_not_succeed_fails_the_required_check(self) -> None:
        self.assertFalse(self.job["strategy"]["fail-fast"])
        check = self.jobs["test"]
        self.assertIn("test-parts", check["needs"])
        # It runs after a failed or cancelled part too, and skips only where no code changed.
        self.assertEqual(check["if"], "${{ !cancelled() && !github.event.pull_request.draft }}")
        self.assertEqual(
            check["env"]["SKIP"],
            "${{ needs.changes.result == 'success' && needs.changes.outputs.code == 'false' }}",
        )
        self.assertNotIn("continue-on-error", check)
        (step,) = check["steps"]
        self.assertEqual(step["if"], "env.SKIP != 'true'")
        self.assertNotIn("continue-on-error", step)
        self.assertEqual(step["env"]["RESULT"], "${{ needs.test-parts.result }}")
        self.assertIn('test "${RESULT}" = success', step["run"])


if __name__ == "__main__":
    unittest.main()
