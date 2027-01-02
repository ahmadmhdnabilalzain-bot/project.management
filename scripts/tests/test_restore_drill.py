"""scripts/ops/restore_drill.py: what it compares, and how it tells that a restore is not whole."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from ops import restore_drill as drill  # noqa: E402


def stat(name: str, etag: str = "a", status: str = "success") -> str:
    return json.dumps({"status": status, "name": name, "size": 3, "etag": etag,
                       "metadata": {"Content-Type": "application/pdf"}})  # fmt: skip


class ListingTests(unittest.TestCase):
    def test_objects_are_named_by_bucket_and_key(self) -> None:
        listing = drill.parse_listing("pm-files", stat("store/pm-files/t/1") + "\n")
        self.assertEqual(listing, {"pm-files/t/1": drill.Stored(3, "a", "application/pdf")})

    def test_a_store_that_cannot_answer_is_not_an_empty_one(self) -> None:
        with self.assertRaises(SystemExit):
            drill.parse_listing("pm-files", stat("x", status="error"))

    def test_every_kind_of_difference_is_named(self) -> None:
        before = {"gone": 1, "same": 2, "other": 3}
        after = {"same": 2, "other": 4, "new": 5}
        self.assertEqual(
            drill.differences(before, after), ["appeared: new", "changed: other", "missing: gone"]
        )
        self.assertEqual(drill.differences(before, dict(before)), [])


class FailedDrillTests(unittest.TestCase):
    def test_a_step_that_fails_still_leaves_the_report(self) -> None:
        failure = drill.subprocess.CalledProcessError(1, ["story", "test"])
        with tempfile.TemporaryDirectory() as scratch, mock.patch.dict(os.environ):
            work = Path(scratch) / "work"
            with mock.patch.object(drill.subprocess, "run", side_effect=failure):
                with self.assertRaises(drill.subprocess.CalledProcessError):
                    drill.drill(work)
            report = json.loads((work / "drill.json").read_text())
        self.assertEqual(report["failedStep"], "set up: install from empty and walk the story")
        self.assertIn("CalledProcessError", report["error"])


class RoleTests(unittest.TestCase):
    def test_only_a_role_that_exists_already_may_fail(self) -> None:
        errors = 'psql: ERROR:  role "pm_app" already exists\nERROR:  permission denied\nNOTICE: x'
        self.assertEqual(drill.unexpected_role_errors(errors), ["ERROR:  permission denied"])


class AnchorLockTests(unittest.TestCase):
    def test_an_anchor_without_its_lock_is_named(self) -> None:
        objects = drill.Objects("image", "root")
        answers = {"store/pm-audit-anchors/a": "COMPLIANCE 13y", "store/pm-audit-anchors/b": "none"}
        listing = dict.fromkeys(["pm-audit-anchors/a", "pm-audit-anchors/b", "pm-files/c"])
        with mock.patch.object(objects, "mc", lambda *a: answers[a[-1]]):
            self.assertEqual(objects.unlocked(listing), ["pm-audit-anchors/b"])

    def test_the_root_key_is_never_an_argument(self) -> None:
        objects = drill.Objects("image", "the-root-key")
        with mock.patch("subprocess.run") as run:
            objects.mc("ls", "store")
        self.assertNotIn("the-root-key", " ".join(run.call_args.args[0]))


class ComposeFileTests(unittest.TestCase):
    def test_every_extra_compose_file_is_read_in_order(self) -> None:
        files = os.pathsep.join(["/x/proxy.yaml", str(drill.OVERRIDE)])
        with mock.patch.dict(os.environ, {"STORY_COMPOSE_EXTRA": files}):
            stack = drill.rehearse.Stack(None, ROOT, ROOT / ".story/env")
        named = [b for a, b in zip(stack.command, stack.command[1:]) if a == "-f"]
        self.assertEqual(
            named, [str(ROOT / "infra/story/compose.yaml"), "/x/proxy.yaml", str(drill.OVERRIDE)]
        )


class DatabaseSetUpTests(unittest.TestCase):
    def test_the_drill_runs_every_set_up_script_of_the_database(self) -> None:
        override = drill.OVERRIDE.read_text(encoding="utf-8")
        scripts = sorted(path.name for path in (ROOT / "infra/docker/postgres/init").iterdir())
        self.assertTrue(scripts)
        for name in scripts:
            self.assertIn(f"../docker/postgres/init/{name}:/docker-entrypoint-initdb.d/{name}:ro", override)


def job_line(**fields) -> str:
    summary = {"verified": 1, "anchorConfigured": 1, "anchorsCompared": 2, "outcome": "succeeded"}
    return json.dumps({"job": drill.ANCHOR_JOB, "msg": "job run finished", **summary, **fields})


class AuditVerdictTests(unittest.TestCase):
    def test_a_chain_checked_against_its_anchors_passes(self) -> None:
        self.assertEqual(drill.audit_problems(job_line(), restored=True), [])

    def test_a_job_that_succeeded_without_checking_anything_does_not(self) -> None:
        for wrong, named in (
            ({"outcome": "failed"}, "outcome"),
            ({"verified": 0}, "verified"),
            ({"anchorConfigured": 0}, "anchorConfigured"),
            ({"anchorsCompared": 0}, "anchorsCompared"),
        ):
            with self.subTest(named):
                (problem,) = drill.audit_problems(job_line(**wrong), restored=True)
                self.assertIn(named, problem)

    def test_a_new_installation_has_no_anchor_to_compare_yet(self) -> None:
        self.assertEqual(drill.audit_problems(job_line(anchorsCompared=0), restored=False), [])

    def test_a_field_that_is_missing_is_a_problem(self) -> None:
        line = json.dumps({"job": drill.ANCHOR_JOB, "outcome": "succeeded"})
        self.assertEqual(len(drill.audit_problems(line, restored=True)), 3)

    def test_the_wait_takes_the_line_of_the_job_and_stops_the_drill_on_a_problem(self) -> None:
        installation = drill.Installation.__new__(drill.Installation)
        for line, refused in ((job_line(), False), (job_line(anchorsCompared=0), True)):
            installation.stack = mock.Mock()
            installation.stack.compose.return_value.stdout = f"noise\n{line}\n"
            with self.subTest(refused=refused):
                if refused:
                    with self.assertRaisesRegex(SystemExit, "anchorsCompared"):
                        installation.verify_audit_chain(restored=True)
                else:
                    installation.verify_audit_chain(restored=True)


def fingerprint(**changes) -> dict:
    return {
        "tables": {"public.a": {"rows": 1}},
        "objects": {"pm-files/a": 1, "pm-audit-anchors/b": 1},
        "identity": {"users": 2, "digest": "x"},
        **changes,
    }


class VerdictTests(unittest.TestCase):
    def test_a_difference_in_any_part_of_the_fingerprint_is_found(self) -> None:
        self.assertEqual(drill.compare(fingerprint(), fingerprint()), [])
        for part, value in (
            ("tables", {"public.a": {"rows": 2}}),
            ("objects", {"pm-files/a": 1}),
            ("identity", {"users": 2, "digest": "y"}),
        ):
            with self.subTest(part):
                self.assertTrue(drill.compare(fingerprint(), fingerprint(**{part: value})))

    def test_the_exit_code_says_what_went_wrong(self) -> None:
        for differences, unlocked, code in (([], [], 0), (["changed: x"], [], 1), ([], ["a"], 2),
                                            (["changed: x"], ["a"], 1)):  # fmt: skip
            with self.subTest(code=code), tempfile.TemporaryDirectory() as folder:
                report = {"differences": differences, "anchorsUnlocked": unlocked}
                self.assertEqual(drill.conclude(Path(folder), report), code)
                written = json.loads((Path(folder) / "drill.json").read_text(encoding="utf-8"))
                self.assertEqual(written, report)


class WorthRestoringTests(unittest.TestCase):
    def fingerprint(self, names: list[str], users: int, rows: int = 1) -> dict:
        tables = {"public.a": {"rows": rows}}
        return {"tables": tables, "objects": dict.fromkeys(names), "identity": {"users": users}}

    def test_rows_files_anchors_and_users_must_all_be_there(self) -> None:
        with self.assertRaisesRegex(SystemExit, "no row"):
            drill.require_something_to_lose(self.fingerprint(["pm-files/a", "pm-audit-anchors/b"], 1, 0))
        both = ["pm-files/a", "pm-audit-anchors/b"]
        drill.require_something_to_lose(self.fingerprint(both, 1))
        for names, users, missing in (
            (both[1:], 1, "pm-files"),
            (both[:1], 1, "pm-audit-anchors"),
            (both, 0, "no user"),
        ):
            with self.subTest(missing), self.assertRaisesRegex(SystemExit, missing):
                drill.require_something_to_lose(self.fingerprint(names, users))


class ClockTests(unittest.TestCase):
    def test_the_time_to_restore_is_the_sum_of_its_steps(self) -> None:
        ticks = iter([0, 5, 10, 22, 30, 31])
        clock = drill.Clock(lambda: next(ticks))
        for name in ("backup: a", "restore 1: b", "restore 2: c"):
            with clock.step(name):
                pass
        self.assertEqual(clock.total("restore"), 13)
        self.assertEqual(clock.total("backup"), 5)


class SafetyTests(unittest.TestCase):
    def test_backups_and_keys_never_go_into_the_repository(self) -> None:
        # Patched: a guard that breaks must fail this test, not start a drill.
        with mock.patch("subprocess.run", side_effect=AssertionError("a drill started")):
            with self.assertRaisesRegex(SystemExit, "outside the repository"):
                drill.drill(ROOT / "drill-work")
        self.assertFalse((ROOT / "drill-work").exists())

    def test_a_folder_that_holds_something_is_refused(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / "old").touch()
            with mock.patch("subprocess.run", side_effect=AssertionError("a drill started")):
                with self.assertRaisesRegex(SystemExit, "is not empty"):
                    drill.drill(Path(folder))


if __name__ == "__main__":
    unittest.main()
