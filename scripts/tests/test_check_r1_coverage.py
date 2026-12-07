"""Unit tests for scripts/check_r1_coverage.py (fixture trees in temp dirs)."""

from __future__ import annotations

import contextlib
import io
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import check_r1_coverage as cov  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parent.parent.parent

SIGNOFF = """# R1 scope sign-off list

## 1. Items

| ID | What it is | Why | Size | Demo only |
| --- | --- | --- | --- | --- |
| U-01 | First thing | Reason | S | No |
| Tender stage (L-049, no U-id yet) | A tender | Reason | L | No |

## 6. If R1 has to shrink

1. **U-99.** Not a table row, so not an id.
"""

SIGNOFF_WITH_36 = SIGNOFF + """
## 4a. Late addition

| ID | What it is | Why | Size | Demo only |
| --- | --- | --- | --- | --- |
| Item 36 (L-053) | Attendance | Reason | L | Simulator only |
"""

HEADER = "| ID | Item | Spec or design | Acceptance criteria | Demo story | Code status | Gap |\n| --- | --- | --- | --- | --- | --- | --- |\n"
ROW_OK = "| U-01 | First thing | `docs/design/a.md` §2 | AC-1 | persona u-a, `docs/design/demo-seed/01-project.yaml` | none | - |\n"
ROW_TENDER = (
    "| Tender stage | A tender | `docs/design/a.md` §3 | §10 | story | in PR #5 | "
    "`NO_DEMO`: the seed has no tender with a second round. |\n"
)
COUNTS = "| Gap type | Count |\n| --- | --- |\n| `NO_SPEC` | 0 |\n| `NO_AC` | 0 |\n| `NO_DEMO` | {demo} |\n| `CONFLICT` | 0 |\n"


def matrix_text(rows: str = ROW_OK + ROW_TENDER, demo: int = 1, pending: str = "") -> str:
    parts = [
        "# R1 coverage matrix\n\n",
        "## Gap counts\n\n",
        COUNTS.format(demo=demo),
        "\n## Matrix\n\n",
        HEADER,
        rows,
    ]
    if pending:
        parts += ["\n## Rows pending a sign-off list update\n\n", HEADER, pending]
    return "".join(parts)


def build_tree(root: Path, signoff: str = SIGNOFF, matrix: str | None = None) -> None:
    (root / "docs/product").mkdir(parents=True)
    (root / "docs/design/demo-seed").mkdir(parents=True)
    (root / "docs/design/a.md").write_text("# A\n", encoding="utf-8")
    (root / "docs/design/demo-seed/01-project.yaml").write_text("x: 1\n", encoding="utf-8")
    (root / cov.SIGNOFF_FILE).write_text(signoff, encoding="utf-8")
    (root / cov.MATRIX_FILE).write_text(matrix if matrix is not None else matrix_text(), encoding="utf-8")


def run_main(root: Path) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = cov.main([str(root)])
    return code, out.getvalue(), err.getvalue()


class CoverageCheckTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def rules(self) -> list[str]:
        return [f.rule for f in cov.check(self.root)]

    def test_passing_case(self) -> None:
        build_tree(self.root)
        code, out, err = run_main(self.root)
        self.assertEqual(code, 0, err)
        self.assertIn("OK", out)

    def test_signoff_id_missing_from_matrix(self) -> None:
        build_tree(self.root, matrix=matrix_text(rows=ROW_OK, demo=0))
        findings = cov.check(self.root)
        self.assertEqual([f.rule for f in findings], ["IDS"])
        self.assertIn("Tender stage", str(findings[0]))
        self.assertIn("no matrix row", str(findings[0]))

    def test_matrix_id_missing_from_signoff(self) -> None:
        extra = ROW_OK.replace("U-01", "U-77")
        build_tree(self.root, matrix=matrix_text(rows=ROW_OK + ROW_TENDER + extra))
        findings = cov.check(self.root)
        self.assertEqual([f.rule for f in findings], ["IDS"])
        self.assertIn("U-77", str(findings[0]))
        self.assertIn("not in the sign-off list", str(findings[0]))

    def test_duplicate_matrix_row(self) -> None:
        build_tree(self.root, matrix=matrix_text(rows=ROW_OK + ROW_OK + ROW_TENDER))
        self.assertIn("IDS", self.rules())

    def test_cited_path_missing(self) -> None:
        bad = ROW_OK.replace("docs/design/a.md", "docs/design/missing.md")
        build_tree(self.root, matrix=matrix_text(rows=bad + ROW_TENDER))
        findings = cov.check(self.root)
        self.assertEqual([f.rule for f in findings], ["PATHS"])
        self.assertIn("docs/design/missing.md", str(findings[0]))

    def test_path_with_anchor_and_section_sign_is_accepted(self) -> None:
        anchored = ROW_OK.replace("`docs/design/a.md` §2", "`docs/design/a.md#heading` §2.4")
        build_tree(self.root, matrix=matrix_text(rows=anchored + ROW_TENDER))
        self.assertEqual(self.rules(), [])

    def test_open_pr_path_is_not_checked_on_disk(self) -> None:
        pr_row = ROW_OK.replace("`docs/design/a.md`", "`pr121:docs/design/06-site-attendance.md`")
        build_tree(self.root, matrix=matrix_text(rows=pr_row + ROW_TENDER))
        self.assertEqual(self.rules(), [])

    def test_open_pr_prefix_fails_once_path_is_on_disk(self) -> None:
        pr_row = ROW_OK.replace("`docs/design/a.md`", "`pr121:docs/design/a.md`")
        build_tree(self.root, matrix=matrix_text(rows=pr_row + ROW_TENDER))
        findings = cov.check(self.root)
        self.assertEqual([f.rule for f in findings], ["PATHS"])
        self.assertIn("drop the `pr121:` prefix", str(findings[0]))

    def test_wrong_column_count(self) -> None:
        short = "| U-01 | First thing | `docs/design/a.md` | AC-1 | story | none |\n"
        build_tree(self.root, matrix=matrix_text(rows=short + ROW_TENDER))
        self.assertIn("COLUMNS", self.rules())

    def test_wrong_header(self) -> None:
        text = matrix_text().replace("| Acceptance criteria |", "| Criteria |")
        build_tree(self.root, matrix=text)
        self.assertIn("COLUMNS", self.rules())

    def test_bad_code_status(self) -> None:
        bad = ROW_OK.replace("| none |", "| soon |")
        build_tree(self.root, matrix=matrix_text(rows=bad + ROW_TENDER))
        self.assertEqual(self.rules(), ["CODE"])

    def test_unknown_gap_type(self) -> None:
        bad = ROW_OK.replace("| - |", "| `NO_IDEA`: something is missing here. |")
        build_tree(self.root, matrix=matrix_text(rows=bad + ROW_TENDER))
        self.assertEqual(self.rules(), ["GAPS"])

    def test_gap_without_type_marker(self) -> None:
        bad = ROW_OK.replace("| - |", "| nothing in the seed |")
        build_tree(self.root, matrix=matrix_text(rows=bad + ROW_TENDER))
        self.assertEqual(self.rules(), ["GAPS"])

    def test_gap_without_sentence(self) -> None:
        bad = ROW_TENDER.replace("`NO_DEMO`: the seed has no tender with a second round.", "`NO_DEMO`: none")
        build_tree(self.root, matrix=matrix_text(rows=ROW_OK + bad))
        self.assertEqual(self.rules(), ["GAPS"])

    def test_empty_gap_cell(self) -> None:
        bad = ROW_OK.replace("| - |", "|  |")
        build_tree(self.root, matrix=matrix_text(rows=bad + ROW_TENDER))
        self.assertEqual(self.rules(), ["GAPS"])

    def test_summary_count_must_match_rows(self) -> None:
        build_tree(self.root, matrix=matrix_text(demo=3))
        findings = cov.check(self.root)
        self.assertEqual([f.rule for f in findings], ["COUNTS"])
        self.assertIn("NO_DEMO", str(findings[0]))

    def test_summary_row_missing(self) -> None:
        text = matrix_text().replace("| `CONFLICT` | 0 |\n", "")
        build_tree(self.root, matrix=text)
        self.assertEqual(self.rules(), ["COUNTS"])

    def test_two_gaps_in_one_cell_are_both_counted(self) -> None:
        two = ROW_OK.replace(
            "| - |",
            "| `NO_AC`: no acceptance criteria exist yet. `CONFLICT`: the list says R1, the design says R3. |",
        )
        text = matrix_text(rows=two + ROW_TENDER).replace("| `NO_AC` | 0 |", "| `NO_AC` | 1 |").replace(
            "| `CONFLICT` | 0 |", "| `CONFLICT` | 1 |"
        )
        build_tree(self.root, matrix=text)
        self.assertEqual(self.rules(), [])

    def test_pending_row_is_allowed_while_the_list_lacks_it(self) -> None:
        pending = "| Item 36 | Attendance | `pr121:docs/design/06-site-attendance.md` §0 | §11.4 | story | in PR #121 | - |\n"
        build_tree(self.root, matrix=matrix_text(pending=pending))
        self.assertEqual(self.rules(), [])

    def test_pending_row_must_move_once_the_list_has_it(self) -> None:
        pending = "| Item 36 | Attendance | `pr121:docs/design/06-site-attendance.md` §0 | §11.4 | story | in PR #121 | - |\n"
        build_tree(self.root, signoff=SIGNOFF_WITH_36, matrix=matrix_text(pending=pending))
        rules = self.rules()
        self.assertIn("PENDING", rules)
        self.assertIn("IDS", rules)

    def test_new_list_row_without_matrix_row_fails(self) -> None:
        build_tree(self.root, signoff=SIGNOFF_WITH_36)
        findings = cov.check(self.root)
        self.assertEqual([f.rule for f in findings], ["IDS"])
        self.assertIn("Item 36", str(findings[0]))

    def test_missing_file_exits_2(self) -> None:
        build_tree(self.root)
        (self.root / cov.MATRIX_FILE).unlink()
        code, _out, err = run_main(self.root)
        self.assertEqual(code, 2)
        self.assertIn("cannot read", err)

    def test_failure_exits_1_and_names_the_rule(self) -> None:
        build_tree(self.root, matrix=matrix_text(rows=ROW_OK, demo=0))
        code, _out, err = run_main(self.root)
        self.assertEqual(code, 1)
        self.assertIn("FAIL IDS", err)

    def test_id_normalisation(self) -> None:
        self.assertEqual(cov.normalise_id("Tender stage (L-049, no U-id yet)"), "Tender stage")
        self.assertEqual(cov.normalise_id("**U-48a**"), "U-48a")
        self.assertEqual(cov.normalise_id("Item 36 (L-053)"), "Item 36")


class RealRepositoryTest(unittest.TestCase):
    def test_the_repository_matrix_passes(self) -> None:
        findings = cov.check(REPO_ROOT)
        self.assertEqual([str(f) for f in findings], [])


if __name__ == "__main__":
    unittest.main()
