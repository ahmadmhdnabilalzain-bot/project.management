"""scripts/ci/test_as_client_copy.sh: a client's copy runs the same API tests as the master."""

from __future__ import annotations

import json
import os
import re
import shutil
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

try:
    import yaml
except ImportError:
    yaml = None

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = "scripts/ci/test_as_client_copy.sh"
# Stands in for pnpm: records what the client folder held while the tests ran.
PNPM = """#!/usr/bin/env bash
printf '%s\\n' "$*" > "$ROOT_DIR/called"
cp -r "$ROOT_DIR/client" "$ROOT_DIR/seen"
exit "${PNPM_STATUS:-0}"
"""


class ClientCopyCheckTests(unittest.TestCase):
    def setUp(self) -> None:
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        (self.root / "scripts/ci").mkdir(parents=True)
        shutil.copy(ROOT / SCRIPT, self.root / SCRIPT)
        (self.root / "client").mkdir()
        (self.root / "client/README.md").write_text("guide\n")
        pnpm = self.root / "bin/pnpm"
        pnpm.parent.mkdir()
        pnpm.write_text(PNPM)
        pnpm.chmod(pnpm.stat().st_mode | stat.S_IXUSR)

    def run_script(self, status: int = 0) -> subprocess.CompletedProcess[str]:
        environment = {
            **os.environ,
            "PATH": f"{self.root / 'bin'}{os.pathsep}{os.environ['PATH']}",
            "ROOT_DIR": str(self.root),
            "PNPM_STATUS": str(status),
        }
        return subprocess.run(
            ["bash", str(self.root / SCRIPT)],
            env=environment, capture_output=True, text=True, check=False,
        )  # fmt: skip

    def folder(self) -> list[str]:
        return sorted(path.name for path in (self.root / "client").iterdir())

    def test_the_tests_run_on_a_copy_and_the_folder_is_left_as_it_was(self) -> None:
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        seen = self.root / "seen"
        self.assertEqual(json.loads((seen / "settings.json").read_text())["client"]["slug"], "alpha")
        self.assertEqual(json.loads((seen / "modules.json").read_text())["disabled"], ["tendering"])
        self.assertIn("src/config", (self.root / "called").read_text())
        self.assertEqual(self.folder(), ["README.md"])

    def test_a_failing_test_fails_the_check_and_still_cleans_up(self) -> None:
        self.assertEqual(self.run_script(status=1).returncode, 1)
        self.assertEqual(self.folder(), ["README.md"])

    def test_a_real_copy_is_never_written_over(self) -> None:
        (self.root / "client/settings.json").write_text("the client's own\n")
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("already a copy", result.stdout)
        self.assertFalse((self.root / "called").exists())
        self.assertEqual((self.root / "client/settings.json").read_text(), "the client's own\n")

    @unittest.skipIf(yaml is None, "PyYAML is not installed")
    def test_exactly_one_ci_part_runs_it_however_many_api_shards_there_are(self) -> None:
        job = yaml.safe_load((ROOT / ".github/workflows/ci.yml").read_text())["jobs"]["test-parts"]
        (step,) = [step for step in job["steps"] if step.get("run") == SCRIPT]
        # Only this form is understood here; any other condition has to teach this test first.
        condition = re.fullmatch(r"startsWith\(matrix\.part, '([^']+)'\)", step["if"])
        self.assertIsNotNone(condition, step["if"])
        parts = [entry["part"] for entry in job["strategy"]["matrix"]["include"]]
        chosen = [part for part in parts if part.startswith(condition[1])]
        self.assertEqual(len(chosen), 1, f"{step['if']} picks {chosen} of {parts}")
        self.assertTrue(chosen[0].startswith("api "), chosen[0])


if __name__ == "__main__":
    unittest.main()
