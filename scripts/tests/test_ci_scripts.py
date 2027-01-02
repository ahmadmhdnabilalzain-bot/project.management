"""Unit tests for scripts/ci/ and for the workflow rules those scripts rely on."""

from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import yaml

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts" / "ci"))

import check_trivyignore  # noqa: E402
import smoke_images  # noqa: E402

TODAY = dt.date(2026, 1, 1)


def entry(**overrides):
    base = {
        "id": "CVE-0000-0001",
        "statement": "waiting for the base image",
        "expired_at": dt.date(2026, 1, 20),
        "paths": ["usr/local/bin/tool"],
    }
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

    def test_a_vulnerability_entry_must_name_the_files_it_covers(self):
        for paths in (None, [], "usr/local/bin/tool", [""], ["  "], [7]):
            with self.subTest(paths=paths):
                self.assertIn("'paths'", "\n".join(self.problems(entry(paths=paths))))

    def test_a_path_that_can_match_more_than_one_file_is_refused(self):
        for path in ("*", "**", "**/*", "usr/**", "usr/local/bin/*", "usr/lib/lib?.so", "usr/[ab]", "usr/{a,b}", "/", "."):
            with self.subTest(path=path):
                self.assertIn("'paths'", "\n".join(self.problems(entry(paths=["usr/bin/ok", path]))))

    def test_an_id_appears_once(self):
        document = {"vulnerabilities": [entry(), entry(paths=["usr/bin/other"])]}
        self.assertIn("duplicate", "\n".join(check_trivyignore.violations(document, TODAY)))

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


# A trivy that behaves by image name, and records how it was called.
TRIVY_STUB = """#!/usr/bin/env bash
echo "$*" >> "${STUB_CALLS}"
image="${@: -1}"
case "$*" in *"--exit-code 1"*) ;; *) echo "stub: --exit-code 1 is missing" >&2; exit 99 ;; esac
case "${image}" in
  *findings*) echo "Report Summary: CVE-0000-0001"; exit 1 ;;
  *broken*) echo "stub: cannot scan" >&2; exit 2 ;;
  *silent*) exit 0 ;;
  *) echo "Report Summary: clean"; exit 0 ;;
esac
"""


class ScanScriptTests(unittest.TestCase):
    def scan(self, *images: str) -> tuple[subprocess.CompletedProcess[str], list[str]]:
        with tempfile.TemporaryDirectory() as directory:
            stub = Path(directory) / "trivy"
            stub.write_text(TRIVY_STUB, encoding="utf-8")
            stub.chmod(0o755)
            calls = Path(directory) / "calls"
            calls.touch()
            result = subprocess.run(
                [str(ROOT / "scripts" / "ci" / "scan_images.sh"), *images],
                capture_output=True,
                text=True,
                env={**os.environ, "TRIVY_BIN": str(stub), "STUB_CALLS": str(calls)},
            )
            return result, calls.read_text(encoding="utf-8").splitlines()

    def test_clean_images_pass_and_findings_stay_in_the_log(self):
        result, calls = self.scan("pm-a:ci", "pm-b:ci")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Report Summary: clean", result.stdout)
        self.assertEqual(len(calls), 2)
        for call in calls:
            for flag in ("--exit-code 1", "--severity HIGH,CRITICAL", "--ignore-unfixed", "--scanners vuln"):
                self.assertIn(flag, call)

    def test_one_bad_image_fails_the_run_and_the_others_are_still_scanned(self):
        for bad in ("pm-findings:ci", "pm-broken:ci", "pm-silent:ci"):
            with self.subTest(image=bad):
                result, calls = self.scan(bad, "pm-b:ci")
                self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
                self.assertIn(f"FAILED (findings above, or the scan itself): {bad}", result.stderr)
                self.assertEqual(len(calls), 2)

    def test_no_image_is_an_error(self):
        result, calls = self.scan()
        self.assertEqual(result.returncode, 2)
        self.assertEqual(calls, [])


class FakeStack:
    def __init__(self) -> None:
        self.logs_dumped = False

    def dump_logs(self) -> None:
        self.logs_dumped = True

    def remove(self) -> None:
        pass


class SmokeRelayPublishTests(unittest.TestCase):
    """The smoke run must fail when the shipped relay gets no event out of the outbox."""

    def run_check(self, state: str) -> str:
        statements: list[str] = []

        def fake_psql(postgres, user, password, database, sql, env=None):
            statements.append(sql)
            return state if "SELECT CASE" in sql else ""

        clock = iter(range(0, 10_000, 30))
        with (
            mock.patch.object(smoke_images, "psql", fake_psql),
            mock.patch.object(smoke_images.time, "monotonic", lambda: next(clock)),
            mock.patch.object(smoke_images.time, "sleep", lambda seconds: None),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            smoke_images.check_relay_publishes("postgres", "pw", lambda: None)
        return "\n".join(statements)

    def test_a_published_event_passes(self):
        self.assertIn("INSERT INTO outbox_event", self.run_check("RELAY_PUBLISHED"))

    def test_an_event_that_stays_or_is_quarantined_fails_the_run(self):
        for state in ("RELAY_PENDING", "RELAY_QUARANTINED"):
            with self.subTest(state), self.assertRaises(smoke_images.SmokeError):
                self.run_check(state)


class SmokeWorkerConsumeTests(unittest.TestCase):
    """The smoke run must fail when a relayed event is not consumed by the worker."""

    def run_check(self, rows: str) -> str:
        statements: list[str] = []

        def fake_psql(postgres, user, password, database, sql, env=None):
            statements.append(sql)
            return rows if "FROM inbox_event" in sql else ""

        clock = iter(range(0, 10_000, 30))
        with (
            mock.patch.object(smoke_images, "psql", fake_psql),
            mock.patch.object(smoke_images.time, "monotonic", lambda: next(clock)),
            mock.patch.object(smoke_images.time, "sleep", lambda seconds: None),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            smoke_images.check_event_is_consumed("postgres", "pw", lambda: None)
        return "\n".join(statements)

    def test_a_consumed_event_passes(self):
        self.assertIn("INSERT INTO outbox_event", self.run_check("WORKER_CONSUMED"))

    def test_an_event_without_an_inbox_row_fails_the_run(self):
        with self.assertRaises(smoke_images.SmokeError):
            self.run_check("(0 rows)")

    def test_the_mounted_consumer_is_the_one_the_query_looks_for(self):
        source = smoke_images.SMOKE_CONSUMER.read_text(encoding="utf-8")
        self.assertIn("name: 'smoke.consumer'", source)
        self.assertIn("consumer = 'smoke.consumer'", smoke_images.CONSUMED_SQL)


class SmokeVerdictTests(unittest.TestCase):
    def run_main(self, ok: bool) -> int:
        def fake_smoke(stack, images):
            failures: list[str] = []
            smoke_images.check(failures, "a check", ok, "detail")
            return failures

        with (
            mock.patch.object(smoke_images, "Stack", FakeStack),
            mock.patch.object(smoke_images, "smoke", fake_smoke),
            contextlib.redirect_stdout(io.StringIO()),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            return smoke_images.main([])

    def test_a_failed_check_fails_the_run(self):
        self.assertEqual(self.run_main(ok=False), 1)
        self.assertEqual(self.run_main(ok=True), 0)

    def check_app(self, missing_status: int, session_status: int = 200) -> list[str]:
        shell = '<div id="root"></div><script src="/assets/a.js"></script>'
        answers = {
            "/api/health": (200, {}, '{"status":"ok"}'),
            "/api/ready": (200, {}, '{"status":"ready","checks":{"database":"up"}}'),
            "/api/auth/session": (session_status, {}, '{"authenticated":false}'),
            "/": (200, {"content-type": "text/html"}, shell),
            "/projects/deep-link": (200, {"content-type": "text/html"}, shell),
            "/assets/a.js": (200, {}, "js"),
            smoke_images.MISSING_ASSET: (missing_status, {}, ""),
        }
        failures: list[str] = []
        with mock.patch.object(smoke_images, "http_get", lambda url: answers[url]), contextlib.redirect_stdout(io.StringIO()):
            smoke_images.check_app("", failures)
        return failures

    def test_the_app_checks_record_what_is_wrong(self):
        self.assertEqual(self.check_app(missing_status=404), [])
        self.assertEqual(len(self.check_app(missing_status=200)), 1)
        # An image that serves no browser-session module is a failed run.
        self.assertEqual(len(self.check_app(missing_status=404, session_status=404)), 1)

    def check_login(self, status: int, location: str) -> list[str]:
        failures: list[str] = []
        with mock.patch.object(smoke_images, "redirect_of", lambda url: (status, location)), contextlib.redirect_stdout(io.StringIO()):
            smoke_images.check_login_redirect("", failures)
        return failures

    def test_login_must_redirect_to_the_issuer_with_state_nonce_and_pkce(self):
        endpoint = f"{smoke_images.ISSUER}/protocol/openid-connect/auth"
        query = "state=s&nonce=n&code_challenge=c&code_challenge_method=S256"
        self.assertEqual(self.check_login(302, f"{endpoint}?{query}"), [])
        for status, location in (
            (200, ""),
            (302, f"https://other.invalid/auth?{query}"),
            (302, f"{endpoint}?nonce=n&code_challenge=c&code_challenge_method=S256"),
            (302, f"{endpoint}?state=s&code_challenge=c&code_challenge_method=S256"),
            (302, f"{endpoint}?state=s&nonce=n&code_challenge=c&code_challenge_method=plain"),
        ):
            with self.subTest(location=location):
                self.assertEqual(len(self.check_login(status, location)), 1)

    def test_an_image_must_declare_a_non_root_user(self):
        for user in ("", "root", "0", "0:0", "root:root", "0:10001", "00"):
            with self.subTest(user=user):
                self.assertTrue(smoke_images.is_root_user(user))
        for user in ("1000", "10001", "app", "app:app", "1000:0"):
            with self.subTest(user=user):
                self.assertFalse(smoke_images.is_root_user(user))

    def test_every_image_has_its_declared_user_checked(self):
        images = argparse.Namespace(api_image="a", web_image="w", edge_image="e", keycloak_image="k")
        failures: list[str] = []
        with mock.patch.object(smoke_images, "docker", return_value="0:0\n") as docker, contextlib.redirect_stdout(io.StringIO()):
            smoke_images.check_image_users(images, failures)
        self.assertEqual(sorted(call.args[-1] for call in docker.call_args_list), ["a", "e", "k", "w"])
        self.assertEqual(len(failures), 4)

    def test_an_arabic_scan_that_is_not_read_fails_the_image(self):
        for said, expected in (("arabic scan read\n", 0), ("Error: the words did not come out\n", 1)):
            with self.subTest(said=said):
                failures: list[str] = []
                with mock.patch.object(smoke_images, "docker", return_value=said), contextlib.redirect_stdout(io.StringIO()):
                    smoke_images.check_arabic_scan("a", failures)
                self.assertEqual(len(failures), expected)

    def test_the_smoke_run_checks_the_image_users(self):
        class ReachedTheStack(Exception):
            pass

        images = argparse.Namespace(api_image="a")
        with (
            mock.patch.object(smoke_images, "check_image_users") as check_image_users,
            mock.patch.object(smoke_images, "check_arabic_scan"),
            mock.patch.object(smoke_images, "docker", side_effect=ReachedTheStack),
            self.assertRaises(ReachedTheStack),
        ):
            smoke_images.smoke(FakeStack(), images)
        check_image_users.assert_called_once_with(images, [])

    def test_the_smoke_run_checks_both_database_logins(self):
        images = argparse.Namespace(api_image="a", web_image="w", edge_image="e", keycloak_image="k")
        stubbed = ("check_image_users", "check_arabic_scan", "compose_images", "psql", "run_role_script", "wait_until", "check_app", "check_login_redirect", "check_auth", "check_identity")
        with (
            mock.patch.multiple(smoke_images, **{name: mock.DEFAULT for name in stubbed}) as stubs,
            mock.patch.object(smoke_images, "check_event_processes") as processes,
            mock.patch.object(smoke_images, "check_login_is_refused") as refused,
            mock.patch.object(smoke_images, "docker", return_value="0\n"),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            stubs["compose_images"].return_value = {"postgres": "p", "valkey": "v"}
            self.assertEqual(smoke_images.smoke(mock.Mock(), images), [])
        stubs["check_arabic_scan"].assert_called_once_with("a", [])
        processes.assert_called_once()
        stubs["check_login_redirect"].assert_called_once()
        tried = [(call.args[3]["DATABASE_URL"].split(":")[1], call.args[4]) for call in refused.call_args_list]
        self.assertEqual(
            tried,
            [
                ("//pm_migrator", smoke_images.OWNER_LOGIN_REFUSAL),
                ("//smoke_reporting", smoke_images.CATALOG_REFUSAL),
            ],
        )

    def identity_failures(self, image_env: list[str], logs: str) -> list[str]:
        failures: list[str] = []
        with (
            mock.patch.object(smoke_images, "docker", return_value=json.dumps(image_env)),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            smoke_images.check_identity("pm-api:ci", logs, "api", failures)
        return failures

    def test_the_smoke_run_requires_version_and_commit_on_every_api_log_line(self):
        env = ["NODE_ENV=production", "APP_VERSION=1.2.3", "APP_COMMIT=abcdef1"]
        line = {"service": "api", "client": "smoke", "version": "1.2.3", "commit": "abcdef1"}
        good = f"not json\n{json.dumps(line)}\n"

        self.assertEqual(self.identity_failures(env, good), [])
        for missing in ("client", "version", "commit"):
            with self.subTest(missing=missing):
                partial = {k: v for k, v in line.items() if k != missing}
                self.assertEqual(len(self.identity_failures(env, good + json.dumps(partial))), 1)
        with self.subTest("no log line at all"):
            self.assertEqual(len(self.identity_failures(env, "not json\n")), 1)

    def test_the_smoke_run_checks_the_relay_and_the_worker_by_their_own_names(self):
        env = ["APP_VERSION=1.2.3", "APP_COMMIT=abcdef1"]
        line = {"service": "api", "client": "smoke", "version": "1.2.3", "commit": "abcdef1"}
        for service in ("relay", "worker"):
            with self.subTest(service=service):
                failures: list[str] = []
                with (
                    mock.patch.object(smoke_images, "docker", return_value=json.dumps(env)),
                    contextlib.redirect_stdout(io.StringIO()),
                ):
                    own = json.dumps({**line, "service": service})
                    smoke_images.check_identity("pm-api:ci", own, service, failures)
                    self.assertEqual(failures, [])
                    smoke_images.check_identity("pm-api:ci", json.dumps(line), service, failures)
                    self.assertEqual(len(failures), 1)

    def test_the_smoke_run_fails_an_image_built_without_a_commit(self):
        env = ["APP_VERSION=1.2.3", "APP_COMMIT="]
        line = {"service": "api", "client": "smoke", "version": "1.2.3", "commit": ""}

        self.assertEqual(len(self.identity_failures(env, json.dumps(line))), 1)

    def refusal_failures(self, exit_code: str, output: str) -> list[str]:
        stack = mock.Mock()
        stack.state.side_effect = lambda _name, template: "false" if "Running" in template else exit_code
        failures: list[str] = []
        with mock.patch.object(smoke_images, "docker", return_value=output), contextlib.redirect_stdout(io.StringIO()):
            smoke_images.check_login_is_refused(stack, "api-x", "a", {}, smoke_images.CATALOG_REFUSAL, failures)
        return failures

    def test_only_a_named_refusal_counts_as_refusing_a_privileged_login(self):
        refusal = "Refusing to serve: the database login in DATABASE_URL owns application tables"
        self.assertEqual(self.refusal_failures("1", refusal), [])
        self.assertEqual(len(self.refusal_failures("0", refusal)), 1)
        self.assertEqual(len(self.refusal_failures("1", "Error: Cannot find module")), 1)


def workflow(name: str) -> dict:
    return yaml.safe_load((ROOT / ".github" / "workflows" / name).read_text(encoding="utf-8"))


RUN_UNLESS_DOCS_ONLY = "${{ !cancelled() && !github.event.pull_request.draft && (needs.changes.result != 'success' || needs.changes.outputs.code != 'false') }}"


class ImageJobTests(unittest.TestCase):
    AFTER_BUILD = "${{ !cancelled() && steps.build.outcome == 'success' }}"

    def steps(self) -> list[dict]:
        job = workflow("ci.yml")["jobs"]["images"]
        self.assertEqual(job["if"], RUN_UNLESS_DOCS_ONLY)
        self.assertNotIn("continue-on-error", job)
        return job["steps"]

    def test_one_failing_check_does_not_hide_the_others_and_none_can_be_switched_off(self):
        steps = self.steps()
        (build,) = [n for n, step in enumerate(steps) if step.get("id") == "build"]
        for number, step in enumerate(steps):
            with self.subTest(step=step.get("name", step.get("uses"))):
                self.assertNotIn("continue-on-error", step)
                expected = self.AFTER_BUILD if number > build else None
                if step.get("name", "").startswith(("Install Trivy", "Scan (")):
                    # Not run without the tool: the failed fetch is the error to read.
                    expected = self.AFTER_BUILD.replace(" }}", " && steps.fetch-trivy.outcome == 'success' }}")
                self.assertEqual(step.get("if"), expected)
        commands = "\n".join(step.get("run", "") for step in steps[build + 1 :])
        for command in ("smoke_images.py", "scan_images.sh", "check_trivyignore.py", "caddy validate"):
            self.assertIn(command, commands)

    def test_the_weekly_scan_runs_the_same_steps_as_the_pull_request_one(self):
        ci, weekly = workflow("ci.yml"), workflow("images-weekly.yml")
        # YAML 1.1 reads the key `on` as a boolean.
        triggers = weekly[True]
        self.assertEqual(sorted(triggers), ["schedule", "workflow_dispatch"])
        self.assertRegex(triggers["schedule"][0]["cron"], r"^\d+ \d+ \* \* [0-6]$")
        self.assertEqual(weekly["permissions"], {"contents": "read"})
        for name in ("TRIVY_VERSION", "TRIVY_SHA256"):
            self.assertEqual(weekly["env"][name], ci["env"][name])
        (job,) = weekly["jobs"].values()
        self.assertNotIn("if", job)
        self.assertNotIn("continue-on-error", job)
        start_up_only = ("smoke_images.py", "caddy validate", "check_demo_gate.py")
        expected = [s for s in self.steps() if not any(word in s.get("run", "") for word in start_up_only)]
        self.assertEqual(job["steps"], expected)


class DevStackScanTests(unittest.TestCase):
    def test_it_runs_when_the_images_or_the_scan_change_and_once_a_day(self):
        triggers = workflow("images-dev-stack.yml")[True]
        self.assertRegex(triggers["schedule"][0]["cron"], r"^\d+ \d+ \* \* \*$")
        inputs = [
            "infra/docker/docker-compose.yml",
            # The dev compose file extends it, so the renderer image is pinned there.
            "infra/renderer/compose.yaml",
            ".github/workflows/images-dev-stack.yml",
            ".github/actions/fetch-tool/**",
            "scripts/ci/fetch_tool.py",
        ]
        for event in ("pull_request", "push"):
            paths = triggers[event]["paths"]
            self.assertEqual(paths, inputs, event)
            for path in paths:
                with self.subTest(path=path):
                    self.assertTrue(list(ROOT.glob(path)), "the filter names a file that does not exist")

    def test_it_uses_the_same_scanner_as_ci(self):
        ci, dev = workflow("ci.yml"), workflow("images-dev-stack.yml")
        for name in ("TRIVY_VERSION", "TRIVY_SHA256"):
            self.assertEqual(dev["env"][name], ci["env"][name])


def all_steps() -> list[tuple[str, str, dict]]:
    """(workflow file, job id, step) for every step of every workflow."""
    return [
        (path.name, job_id, step)
        for path in sorted((ROOT / ".github" / "workflows").glob("*.yml"))
        for job_id, job in workflow(path.name)["jobs"].items()
        for step in job.get("steps", [])
    ]


class ToolDownloadTests(unittest.TestCase):
    """Release downloads go through one action: retried, cached and checksum-verified."""

    def test_no_workflow_downloads_a_release_by_itself(self):
        for file, job, step in all_steps():
            with self.subTest(workflow=file, job=job, step=step.get("name")):
                self.assertNotRegex(step.get("run", ""), r"\b(curl|wget)\b.*https://|releases/download|\bgh\s+release\s+download")

    def test_every_fetch_is_pinned_and_has_a_checkout_before_it(self):
        fetches = 0
        checked_out = set()
        for file, job, step in all_steps():
            if step.get("uses", "").startswith("actions/checkout@"):
                checked_out.add((file, job))
            if step.get("uses") != "./.github/actions/fetch-tool":
                continue
            fetches += 1
            with self.subTest(workflow=file, job=job, step=step.get("name")):
                self.assertIn((file, job), checked_out)
                values = step["with"]
                self.assertEqual(sorted(values), ["name", "sha256", "url", "version"])
                self.assertRegex(values["sha256"], r"^\$\{\{ env\.\w+_SHA256 \}\}$")
                self.assertRegex(values["version"], r"^\$\{\{ env\.\w+_VERSION \}\}$")
                self.assertRegex(values["url"], r"^\$\{\{ format\('https://")
        self.assertGreaterEqual(fetches, 8)

    def test_the_matrix_scans_find_trivy_already_cached(self):
        jobs = workflow("images-dev-stack.yml")["jobs"]
        self.assertIn("compose-images", [jobs["image-scan-dev-stack"]["needs"]])
        self.assertIn("./.github/actions/fetch-tool", [s.get("uses") for s in jobs["compose-images"]["steps"]])

    def test_a_cache_hit_is_verified_like_a_download(self):
        action = yaml.safe_load((ROOT / ".github" / "actions" / "fetch-tool" / "action.yml").read_text(encoding="utf-8"))
        steps = action["runs"]["steps"]
        (verify,) = [s for s in steps if "fetch_tool.py" in s.get("run", "")]
        self.assertNotIn("if", verify)
        self.assertNotIn("continue-on-error", verify)
        (restore,) = [s for s in steps if s.get("uses", "").startswith("actions/cache/restore@")]
        (save,) = [s for s in steps if s.get("uses", "").startswith("actions/cache/save@")]
        self.assertGreater(steps.index(save), steps.index(verify))
        key = "tool-${{ inputs.name }}-${{ inputs.version }}-${{ inputs.sha256 }}"
        for step in (restore, save):
            self.assertEqual(step["with"]["key"], key)


class RepositoryRuleTests(unittest.TestCase):
    def test_both_image_builds_pass_the_commit_into_the_api_image(self):
        bake = (ROOT / "scripts" / "ci" / "docker-bake.hcl").read_text(encoding="utf-8")
        self.assertIn("APP_COMMIT  = APP_COMMIT", bake)
        self.assertIn("APP_VERSION = APP_VERSION", bake)
        for name in ("ci.yml", "images-weekly.yml"):
            builds = [step for job in workflow(name)["jobs"].values() for step in job.get("steps", [])
                      if step.get("uses", "").startswith("docker/bake-action@")]
            self.assertEqual(len(builds), 1, name)
            self.assertEqual(builds[0]["env"]["APP_COMMIT"], "${{ github.sha }}", name)

    def test_a_stage_that_installs_packages_is_never_taken_from_the_cache(self):
        bake = (ROOT / "scripts" / "ci" / "docker-bake.hcl").read_text(encoding="utf-8")
        targets = dict(re.findall(r'^target "([\w-]+)" \{\n(.*?)^\}', bake, re.M | re.S))
        upgraded = []
        for name, body in targets.items():
            dockerfile = re.search(r'dockerfile\s*=\s*"([^"]+)"', body).group(1)
            stage = None
            source = (ROOT / dockerfile).read_text(encoding="utf-8").replace("\\\n", " ")
            for line in source.splitlines():
                if line.startswith("FROM "):
                    words = line.split()
                    stage = words[-1] if words[-2].upper() == "AS" else None
                elif re.match(r"RUN .*\b(apk\b[^&|;]* (upgrade|add)|apt-get\b[^&|;]* (dist-upgrade|upgrade|install)|dnf\b[^&|;]* (upgrade|install))\b", line):
                    upgraded.append(name)
                    with self.subTest(target=name):
                        self.assertIsNotNone(stage, f"{dockerfile}: name the stage that installs packages")
                        self.assertIn(f'no-cache-filter = ["{stage}"]', body)
        self.assertEqual(sorted(upgraded), ["api", "auth-edge", "demo-admin", "keycloak", "web"])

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
