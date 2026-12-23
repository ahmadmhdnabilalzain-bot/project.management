"""Every lockfile and requirements file has a Dependabot entry (ENGINEERING_STANDARDS)."""

from __future__ import annotations

import fnmatch
import re
import subprocess
import unittest
from pathlib import Path, PurePosixPath

try:
    import yaml
except ImportError:  # pragma: no cover - CI installs it from requirements-dev.txt
    yaml = None

REPO_ROOT = Path(__file__).resolve().parents[2]

# File name pattern -> the Dependabot ecosystem that updates it.
LOCK_FILES = (
    (r"(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)", "npm"),
    (r"(requirements[\w.-]*\.(txt|in)|Pipfile\.lock|poetry\.lock)", "pip"),
    (r"uv\.lock", "uv"),
    (r"Cargo\.lock", "cargo"),
    (r"go\.sum", "gomod"),
    (r"Gemfile\.lock", "bundler"),
    (r"composer\.lock", "composer"),
)


def lock_files(paths: list[str]) -> list[tuple[str, str]]:
    """(path, ecosystem) of every lockfile among the paths."""
    return [
        (path, ecosystem)
        for path in paths
        for pattern, ecosystem in LOCK_FILES
        if re.fullmatch(pattern, PurePosixPath(path).name)
    ]


def uncovered(paths: list[str], config: dict) -> list[str]:
    missing = []
    for path, ecosystem in lock_files(paths):
        parent = PurePosixPath("/", path).parent.as_posix()
        covered = any(
            fnmatch.fnmatchcase(parent, directory)
            for update in config["updates"]
            if update["package-ecosystem"] == ecosystem
            for directory in update.get("directories", [update.get("directory")])
        )
        if not covered:
            missing.append(f"{path} ({ecosystem})")
    return missing


def tracked_files() -> list[str]:
    listed = subprocess.run(
        ["git", "ls-files", "-z"], cwd=REPO_ROOT, capture_output=True, text=True, check=True
    )
    return [path for path in listed.stdout.split("\0") if path]


@unittest.skipIf(yaml is None, "PyYAML is not installed")
class DependabotCoverage(unittest.TestCase):
    def setUp(self) -> None:
        text = (REPO_ROOT / ".github" / "dependabot.yml").read_text(encoding="utf-8")
        self.config = yaml.safe_load(text)

    def test_every_lockfile_has_an_entry(self) -> None:
        paths = tracked_files()
        self.assertTrue(lock_files(paths), "found no lockfile at all")
        self.assertEqual(uncovered(paths, self.config), [])

    def test_a_lockfile_without_an_entry_is_reported(self) -> None:
        paths = ["tools/requirements.txt", "uv.lock", "README.md"]
        self.assertEqual(
            uncovered(paths, self.config), ["tools/requirements.txt (pip)", "uv.lock (uv)"]
        )

    def test_every_entry_waits_a_week(self) -> None:
        for update in self.config["updates"]:
            self.assertEqual(update["schedule"]["interval"], "weekly", update)
            self.assertEqual(update["cooldown"]["default-days"], 7, update)


if __name__ == "__main__":
    unittest.main()
