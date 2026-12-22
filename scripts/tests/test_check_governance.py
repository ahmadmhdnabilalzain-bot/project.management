"""Unit tests for scripts/check_governance.py (fixture trees in temp dirs)."""

from __future__ import annotations

import io
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import date
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import check_governance as cg  # noqa: E402

TODAY = date(2026, 12, 7)

VALID_FILES: dict[str, str] = {
    "README.md": "# Project\n",
    "CLAUDE.md": "# Claude\n\n@docs/HANDOVER.md\n",
    "SECURITY.md": "# Security\n",
    "docs/ENGINEERING_STANDARDS.md": "# Standards\n",
    "docs/AGENT_PLAYBOOK.md": "# Playbook\n",
    "docs/HANDOVER.md": (
        "# Handover\n\n**Last updated:** 2026-12-07\n\n"
        "## Situation\nx\n## Background\nx\n## Assessment\nx\n"
        "## Recommendation\nx\n## Active work\nx\n## How to resume\nx\n"
    ),
    "docs/LEDGER.md": (
        "# Ledger\n\n## Entries\n\n"
        "### L-001 — 2026-12-01 — First\n"
        '- **Verbatim:** "do it"\n- **Status:** superseded by L-002\n\n'
        "### L-002 — 2026-12-01 — Second\n"
        '- **Verbatim:** "do more"\n- **Status:** active\n'
    ),
    "docs/ROADMAP.md": (
        "# Roadmap\n\n## Phase 0 — Foundation\n**Status:** in progress\n\n"
        "## Phase 1 — Build\n**Status:** planned\n"
    ),
    "docs/decisions/README.md": (
        "# Decisions\n\n- [0001](0001-record-architecture-decisions.md)\n"
    ),
    "docs/decisions/TEMPLATE.md": "# NNNN. Title\n",
    "docs/decisions/0001-record-architecture-decisions.md": (
        "# 0001. Record architecture decisions\n\n"
        "- **Status:** Accepted\n- **Date:** 2026-12-01\n"
    ),
}


def build_tree(root: Path, overrides: dict[str, str | None] | None = None) -> None:
    files = dict(VALID_FILES)
    for rel, content in (overrides or {}).items():
        if content is None:
            files.pop(rel, None)
        else:
            files[rel] = content
    for rel, content in files.items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")


class TreeTestCase(unittest.TestCase):
    def check(self, overrides: dict[str, str | None] | None = None):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            build_tree(root, overrides)
            return cg.run_all_checks(root, today=TODAY)

    def assertViolation(self, violations, path: str, fragment: str) -> None:
        matches = [v for v in violations if v.path == path and fragment in v.message]
        self.assertTrue(
            matches,
            f"expected a violation on {path} containing {fragment!r}; got "
            f"{[str(v) for v in violations]}",
        )


class ValidTreeTests(TreeTestCase):
    def test_valid_tree_passes(self) -> None:
        self.assertEqual(self.check(), [])

    def test_cli_ok_and_failure_exit_codes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            build_tree(root)
            out = io.StringIO()
            with redirect_stdout(out):
                code = cg.main(["--root", str(root)])
            self.assertEqual(code, 0)
            self.assertIn("governance: OK", out.getvalue())
            (root / "SECURITY.md").unlink()
            out = io.StringIO()
            with redirect_stdout(out):
                code = cg.main(["--root", str(root)])
            self.assertEqual(code, 1)
            self.assertIn("SECURITY.md:0:", out.getvalue())
            self.assertIn("1 violation", out.getvalue())

    def test_collects_all_violations(self) -> None:
        v = self.check({"SECURITY.md": None, "CLAUDE.md": "# no import\n"})
        self.assertViolation(v, "SECURITY.md", "missing")
        self.assertViolation(v, "CLAUDE.md", "@docs/HANDOVER.md")


class ClientFolderTests(unittest.TestCase):
    MASTER = cg.MASTER_REPOSITORY

    def violations(self, names: list[str], repository: str | None) -> list[str]:
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "client"
            folder.mkdir()
            for name in names:
                (folder / name).write_text("x", encoding="utf-8")
            return [v.path for v in cg.check_client_folder(Path(tmp), repository)]

    def test_the_master_holds_only_the_guide(self) -> None:
        self.assertEqual(self.violations(["README.md", ".DS_Store"], self.MASTER), [])

    def test_a_manifest_does_not_let_client_files_into_the_master(self) -> None:
        self.assertEqual(
            self.violations(["README.md", "manifest.yaml", "settings.json"], self.MASTER),
            ["client/manifest.yaml", "client/settings.json"],
        )

    def test_the_repository_name_is_compared_without_case(self) -> None:
        self.assertEqual(
            self.violations(["settings.json"], self.MASTER.upper()), ["client/settings.json"]
        )

    def test_a_client_copy_owns_its_folder(self) -> None:
        self.assertEqual(self.violations(["settings.json"], "someone/acme"), [])
        self.assertEqual(self.violations(["settings.json"], None), [])

    def test_the_command_reads_the_repository_from_the_environment(self) -> None:
        with mock.patch.dict(os.environ, {"GITHUB_REPOSITORY": self.MASTER}):
            with mock.patch.object(cg, "run_all_checks", return_value=[]) as checks:
                with redirect_stdout(io.StringIO()):
                    cg.main([])
        self.assertEqual(checks.call_args.kwargs["repository"], self.MASTER)


class RequiredFilesTests(TreeTestCase):
    def test_missing_file(self) -> None:
        v = self.check({"docs/AGENT_PLAYBOOK.md": None})
        self.assertViolation(v, "docs/AGENT_PLAYBOOK.md", "required file is missing")


class ClaudeImportTests(TreeTestCase):
    def test_missing_import(self) -> None:
        v = self.check({"CLAUDE.md": "# Claude\nsee docs/HANDOVER.md\n"})
        self.assertViolation(v, "CLAUDE.md", "@docs/HANDOVER.md")

    def test_import_must_be_exact_line(self) -> None:
        v = self.check({"CLAUDE.md": "- @docs/HANDOVER.md\n"})
        self.assertViolation(v, "CLAUDE.md", "@docs/HANDOVER.md")


def ledger(*entries: str) -> str:
    return "# Ledger\n\n" + "\n".join(entries)


def entry(num: int, day: str = "2026-12-01", status: str = "active") -> str:
    return (
        f"### L-{num:03d} — {day} — Title\n"
        f'- **Verbatim:** "x"\n- **Status:** {status}\n'
    )


class LedgerTests(TreeTestCase):
    def test_no_entries(self) -> None:
        v = self.check({"docs/LEDGER.md": "# Ledger\n"})
        self.assertViolation(v, "docs/LEDGER.md", "no ledger entries")

    def test_gap(self) -> None:
        v = self.check({"docs/LEDGER.md": ledger(entry(1), entry(3))})
        self.assertViolation(
            v, "docs/LEDGER.md", "L-003 out of sequence (expected L-002)"
        )

    def test_must_start_at_one(self) -> None:
        v = self.check({"docs/LEDGER.md": ledger(entry(2))})
        self.assertViolation(v, "docs/LEDGER.md", "expected L-001")

    def test_duplicate(self) -> None:
        v = self.check({"docs/LEDGER.md": ledger(entry(1), entry(1))})
        self.assertViolation(v, "docs/LEDGER.md", "duplicate ledger ID L-001")

    def test_decreasing_date(self) -> None:
        v = self.check(
            {"docs/LEDGER.md": ledger(entry(1, "2026-12-05"), entry(2, "2026-12-01"))}
        )
        self.assertViolation(v, "docs/LEDGER.md", "earlier than the previous entry")

    def test_invalid_date(self) -> None:
        v = self.check({"docs/LEDGER.md": ledger(entry(1, "2026-13-45"))})
        self.assertViolation(v, "docs/LEDGER.md", "invalid date")

    def test_bad_status(self) -> None:
        v = self.check({"docs/LEDGER.md": ledger(entry(1, status="done"))})
        self.assertViolation(v, "docs/LEDGER.md", "no valid status line")

    def test_missing_verbatim(self) -> None:
        text = "### L-001 — 2026-12-01 — T\n- **Status:** active\n"
        v = self.check({"docs/LEDGER.md": ledger(text)})
        self.assertViolation(v, "docs/LEDGER.md", "lacks a '- **Verbatim:**'")

    def test_supersede_backwards(self) -> None:
        v = self.check(
            {"docs/LEDGER.md": ledger(entry(1), entry(2, status="superseded by L-001"))}
        )
        self.assertViolation(v, "docs/LEDGER.md", "not a higher number")

    def test_supersede_missing_target(self) -> None:
        v = self.check(
            {"docs/LEDGER.md": ledger(entry(1, status="superseded by L-009"))}
        )
        self.assertViolation(v, "docs/LEDGER.md", "does not exist")

    def test_malformed_heading(self) -> None:
        bad = "### L-002 - 2026-12-01 - hyphen not em dash\n- **Verbatim:** x\n"
        v = self.check({"docs/LEDGER.md": ledger(entry(1), bad)})
        self.assertViolation(v, "docs/LEDGER.md", "malformed ledger heading")

    def test_status_only_read_within_own_entry(self) -> None:
        # Entry 1 has no status of its own; entry 2's must not leak back.
        e1 = "### L-001 — 2026-12-01 — T\n- **Verbatim:** x\n\n"
        v = self.check({"docs/LEDGER.md": ledger(e1, entry(2))})
        self.assertViolation(v, "docs/LEDGER.md", "L-001 has no valid status line")


class HandoverTests(TreeTestCase):
    def test_missing_section(self) -> None:
        text = VALID_FILES["docs/HANDOVER.md"].replace("## Assessment\nx\n", "")
        v = self.check({"docs/HANDOVER.md": text})
        self.assertViolation(v, "docs/HANDOVER.md", "missing section '## Assessment'")

    def test_future_date(self) -> None:
        text = VALID_FILES["docs/HANDOVER.md"].replace("2026-12-07", "2026-12-09")
        v = self.check({"docs/HANDOVER.md": text})
        self.assertViolation(v, "docs/HANDOVER.md", "in the future")

    def test_tomorrow_allowed(self) -> None:
        text = VALID_FILES["docs/HANDOVER.md"].replace("2026-12-07", "2026-12-08")
        self.assertEqual(self.check({"docs/HANDOVER.md": text}), [])

    def test_missing_stamp(self) -> None:
        text = VALID_FILES["docs/HANDOVER.md"].replace(
            "**Last updated:** 2026-12-07", ""
        )
        v = self.check({"docs/HANDOVER.md": text})
        self.assertViolation(v, "docs/HANDOVER.md", "Last updated")

    def test_invalid_date(self) -> None:
        text = VALID_FILES["docs/HANDOVER.md"].replace("2026-12-07", "2026-02-31")
        v = self.check({"docs/HANDOVER.md": text})
        self.assertViolation(v, "docs/HANDOVER.md", "not a valid date")


class RoadmapTests(TreeTestCase):
    def test_gap(self) -> None:
        text = (
            "## Phase 0 — A\n**Status:** done\n\n## Phase 2 — C\n**Status:** planned\n"
        )
        v = self.check({"docs/ROADMAP.md": text})
        self.assertViolation(v, "docs/ROADMAP.md", "Phase 2 is out of sequence")

    def test_must_start_at_zero(self) -> None:
        v = self.check({"docs/ROADMAP.md": "## Phase 1 — A\n**Status:** done\n"})
        self.assertViolation(v, "docs/ROADMAP.md", "expected Phase 0")

    def test_bad_status(self) -> None:
        v = self.check({"docs/ROADMAP.md": "## Phase 0 — A\n**Status:** wip\n"})
        self.assertViolation(v, "docs/ROADMAP.md", "Phase 0 lacks a valid status")

    def test_status_does_not_leak_between_phases(self) -> None:
        text = "## Phase 0 — A\n\n## Phase 1 — B\n**Status:** planned\n"
        v = self.check({"docs/ROADMAP.md": text})
        self.assertViolation(v, "docs/ROADMAP.md", "Phase 0 lacks")


ADR_OK = "# {n}. Title\n\n- **Status:** Accepted\n- **Date:** 2026-12-01\n"


class DecisionTests(TreeTestCase):
    def test_bad_filename(self) -> None:
        v = self.check({"docs/decisions/Bad_Name.md": "x"})
        self.assertViolation(v, "docs/decisions/Bad_Name.md", "filename must match")

    def test_number_mismatch(self) -> None:
        v = self.check(
            {
                "docs/decisions/0001-record-architecture-decisions.md": ADR_OK.format(
                    n="0002"
                )
            }
        )
        self.assertViolation(
            v,
            "docs/decisions/0001-record-architecture-decisions.md",
            "does not match filename number",
        )

    def test_not_indexed(self) -> None:
        v = self.check(
            {
                "docs/decisions/0002-second.md": ADR_OK.format(n="0002"),
            }
        )
        self.assertViolation(
            v, "docs/decisions/README.md", "0002-second.md is not indexed"
        )

    def test_gap(self) -> None:
        v = self.check(
            {
                "docs/decisions/0003-third.md": ADR_OK.format(n="0003"),
                "docs/decisions/README.md": VALID_FILES["docs/decisions/README.md"]
                + "- [3](0003-third.md)\n",
            }
        )
        self.assertViolation(v, "docs/decisions/0003-third.md", "out of sequence")

    def test_duplicate_number(self) -> None:
        v = self.check(
            {
                "docs/decisions/0001-other.md": ADR_OK.format(n="0001"),
                "docs/decisions/README.md": VALID_FILES["docs/decisions/README.md"]
                + "- [x](0001-other.md)\n",
            }
        )
        self.assertTrue(any("duplicate ADR number 0001" in x.message for x in v))

    def test_missing_status_and_date(self) -> None:
        v = self.check(
            {"docs/decisions/0001-record-architecture-decisions.md": "# 0001. T\n"}
        )
        p = "docs/decisions/0001-record-architecture-decisions.md"
        self.assertViolation(v, p, "missing status line")
        self.assertViolation(v, p, "missing date line")

    def test_bad_status_value(self) -> None:
        text = ADR_OK.format(n="0001").replace("Accepted", "Maybe")
        v = self.check({"docs/decisions/0001-record-architecture-decisions.md": text})
        self.assertViolation(
            v, "docs/decisions/0001-record-architecture-decisions.md", "status line"
        )

    def test_template_and_readme_ignored(self) -> None:
        self.assertEqual(self.check(), [])


CONSUMERS = "apps/api/src/platform/events/registered-consumers.ts"
RELEASE_DOC = "docs/design/release-and-client-copies.md"
NO_CONSUMER = "export function registeredConsumers() {\n  return [];\n}\n"
ONE_CONSUMER = (
    "export function registeredConsumers(logger) {\n"
    "  return [...notificationConsumers(logger)];\n}\n"
)
GATE = "| Gate | Why |\n| --- | --- |\n| The command that republishes events is shipped | x |\n"


class ReplayGateTest(unittest.TestCase):
    """A consumer may not exist with neither the replay command nor the gate that asks for it."""

    def violations(self, files: dict[str, str]) -> list[str]:
        with tempfile.TemporaryDirectory() as tmp:
            build_tree(Path(tmp), files)
            return [str(v) for v in cg.check_replay_gate(Path(tmp))]

    def test_no_consumer_needs_nothing(self) -> None:
        self.assertEqual(self.violations({CONSUMERS: NO_CONSUMER}), [])

    def test_consumer_with_neither_fails(self) -> None:
        found = self.violations({CONSUMERS: ONE_CONSUMER, RELEASE_DOC: "# Release\n"})
        self.assertEqual(len(found), 1)
        self.assertIn("republish", found[0])

    def test_gate_row_is_enough(self) -> None:
        self.assertEqual(self.violations({CONSUMERS: ONE_CONSUMER, RELEASE_DOC: GATE}), [])

    def test_shipped_command_is_enough(self) -> None:
        command = {"apps/api/src/processes/republish.ts": "export {};\n"}
        self.assertEqual(self.violations({CONSUMERS: ONE_CONSUMER, **command}), [])

    def test_unreadable_registry_fails_closed(self) -> None:
        self.assertEqual(len(self.violations({CONSUMERS: "export const x = 1;\n"})), 1)

    def test_prose_mention_is_not_a_gate_row(self) -> None:
        prose = "The command that republishes events will come.\n"
        files = {CONSUMERS: ONE_CONSUMER, RELEASE_DOC: prose}
        self.assertEqual(len(self.violations(files)), 1)


if __name__ == "__main__":
    unittest.main()
