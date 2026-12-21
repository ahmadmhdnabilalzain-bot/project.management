"""Unit tests for scripts/ci/ and for the workflow rules those scripts rely on."""

from __future__ import annotations

import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts" / "ci"))

import check_trivyignore  # noqa: E402
import smoke_images  # noqa: E402

TODAY = dt.date(2026, 1, 1)


def entry(**overrides):
    base = {"id": "CVE-0000-0001", "statement": "waiting for the base image", "expired_at": dt.date(2026, 1, 20)}
    return {key: value for key, value in {**base, **overrides}.items() if value is not None}


class TrivyIgnoreTests(unittest.TestCase):
    def problems(self, item) -> list[str]:
        return check_trivyignore.violations({"vulnerabilities": [item]}, TODAY)

    def test_a_complete_entry_passes(self):
        self.assertEqual(self.problems(entry()), [])

    def test_thirty_days_is_the_limit(self):
        self.assertEqual(self.problems(entry(expired_at=dt.date(2026, 1, 31))), [])
        self.assertIn("more than 30 days", self.problems(entry(expired_at=dt.date(2026, 2, 1)))[0])

    def test_each_missing_or_wrong_field_is_reported(self):
        cases = {
            "'id'": entry(id=""),
            "'statement'": entry(statement="  "),
            "'expired_at' is required": entry(expired_at="2026-01-20"),
            "expired on": entry(expired_at=TODAY),
        }
        for expected, item in cases.items():
            with self.subTest(expected=expected):
                self.assertIn(expected, "\n".join(self.problems(item)))
        self.assertTrue(self.problems(entry(statement=None)))
        self.assertTrue(self.problems("CVE-0000-0001"))

    def test_unknown_section_and_wrong_shapes_are_reported(self):
        self.assertTrue(check_trivyignore.violations({"vulns": []}, TODAY))
        self.assertTrue(check_trivyignore.violations(["CVE-0000-0001"], TODAY))
        self.assertTrue(check_trivyignore.violations({"vulnerabilities": "CVE-0000-0001"}, TODAY))
        self.assertEqual(check_trivyignore.violations(None, TODAY), [])

    def test_the_bare_ignore_list_is_refused(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assertEqual(check_trivyignore.check(Path(directory), TODAY), [])
            (Path(directory) / ".trivyignore").write_text("CVE-0000-0001\n", encoding="utf-8")
            self.assertIn("not allowed", check_trivyignore.check(Path(directory), TODAY)[0])


class SmokeHelperTests(unittest.TestCase):
    def test_compose_images(self):
        config = json.dumps({"services": {"postgres": {"image": "postgres:1"}, "valkey": {}}})
        self.assertEqual(smoke_images.compose_images(config, ("postgres",)), {"postgres": "postgres:1"})
        with self.assertRaises(smoke_images.SmokeError):
            smoke_images.compose_images(config, ("postgres", "valkey"))

    def test_first_asset(self):
        shell = '<link href="/favicon.svg"><script type="module" src="/assets/index-a1.js"></script>'
        self.assertEqual(smoke_images.first_asset(shell), "/assets/index-a1.js")
        with self.assertRaises(smoke_images.SmokeError):
            smoke_images.first_asset("<html></html>")

    def test_values_are_passed_by_name_only(self):
        self.assertEqual(smoke_images.env_flags({"PASSWORD": "value"}), ["-e", "PASSWORD"])


class RepositoryRuleTests(unittest.TestCase):
    def test_every_dockerfile_is_built_and_scanned(self):
        bake = (ROOT / "scripts" / "ci" / "docker-bake.hcl").read_text(encoding="utf-8")
        dockerfiles = [p.relative_to(ROOT).as_posix() for top in ("apps", "infra") for p in (ROOT / top).rglob("Dockerfile")
                       if "node_modules" not in p.parts]
        self.assertTrue(dockerfiles)
        for dockerfile in dockerfiles:
            with self.subTest(dockerfile=dockerfile):
                self.assertIn(f'"{dockerfile}"', bake)
        workflow = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
        for tag in ("pm-api:ci", "pm-web:ci", "pm-auth-edge:ci", "pm-keycloak:ci"):
            with self.subTest(tag=tag):
                self.assertIn(f'"{tag}"', bake)
                self.assertRegex(workflow, rf"scan_images\.sh .*{tag}")

    def test_runs_outside_pull_requests_never_share_a_concurrency_group(self):
        expected = "group: ${{ github.workflow }}-${{ github.event_name == 'pull_request' && github.ref || github.sha }}"
        for workflow in sorted((ROOT / ".github" / "workflows").glob("*.yml")):
            text = workflow.read_text(encoding="utf-8")
            with self.subTest(workflow=workflow.name):
                self.assertIn(expected, text)
                self.assertNotIn("pull_request_target", text)


if __name__ == "__main__":
    unittest.main()
