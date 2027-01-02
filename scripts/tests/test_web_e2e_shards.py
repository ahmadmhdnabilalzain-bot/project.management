"""web-e2e.yml names the Playwright projects it runs: none may be left out."""

from __future__ import annotations

import re
import unittest
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover - CI installs it from requirements-dev.txt
    yaml = None

REPO_ROOT = Path(__file__).resolve().parents[2]
CONFIG = REPO_ROOT / "apps/web/playwright.config.ts"
WORKFLOW = REPO_ROOT / ".github/workflows/web-e2e.yml"

PROJECTS = re.compile(r"^  projects: \[\n(.*?)^  \],", re.DOTALL | re.MULTILINE)
PROJECT_NAME = re.compile(r"\bname: '([\w-]+)'")
# A quoted string is matched first and kept, so that `/*` in a glob or `//` in an address stays.
STRING_OR_COMMENT = re.compile(
    r"""('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*")|/\*.*?\*/|//[^\n]*""", re.DOTALL
)


def without_comments(source: str) -> str:
    return STRING_OR_COMMENT.sub(lambda found: found[1] or "", source)


@unittest.skipIf(yaml is None, "PyYAML is not installed")
class WebEndToEndShards(unittest.TestCase):
    def setUp(self) -> None:
        self.jobs = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))["jobs"]
        shards = self.jobs["web-e2e-shards"]
        self.parts = shards["strategy"]["matrix"]["include"]
        self.commands = "\n".join(step.get("run", "") for step in shards["steps"])

    def test_every_project_of_the_suite_is_run(self) -> None:
        (projects,) = PROJECTS.findall(CONFIG.read_text(encoding="utf-8"))
        declared = set(PROJECT_NAME.findall(without_comments(projects)))
        self.assertTrue(declared, "read no project from the Playwright config")
        self.assertEqual(set(re.findall(r"--project=([\w-]+)", self.commands)), declared)

    def test_comments_go_and_strings_stay(self) -> None:
        source = "name: 'a', // name: 'b'\nmatch: '**/*.ts', /* name: 'c' */ url: 'http://x'"
        self.assertEqual(
            without_comments(source), "name: 'a', \nmatch: '**/*.ts',  url: 'http://x'"
        )

    def test_the_parts_are_numbered_up_to_the_count_the_suite_is_cut_into(self) -> None:
        (count,) = re.findall(r'--shard="\$\{SHARD\}/(\d+)"', self.commands)
        self.assertEqual([part["shard"] for part in self.parts], list(range(1, int(count) + 1)))
        self.assertEqual(sum(bool(part.get("others")) for part in self.parts), 1)

    def test_the_summary_waits_for_every_part(self) -> None:
        self.assertEqual(self.jobs["web-e2e"]["needs"], ["web-e2e-shards"])
        self.assertIn('test "${RESULT}" = success', self.jobs["web-e2e"]["steps"][0]["run"])


if __name__ == "__main__":
    unittest.main()
