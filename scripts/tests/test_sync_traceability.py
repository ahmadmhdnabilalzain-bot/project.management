"""Unit tests for scripts/sync_traceability.py. Standard library only."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_DIR))

import sync_traceability as st  # noqa: E402

# The header deliberately contains an ID and a release range, so a parser that
# failed to skip it would register BP-1.1.1 with R1 and R5.
SPEC_HEADER = "| Capability | Blueprint ref (BP-1.1.1) / Upgrade | Release (R1–R5) | Notes |\n| --- | --- | --- | --- |\n"


def spec_section_2(*rows: str) -> str:
    """Return a minimal spec document with one section-2 table holding the given rows."""
    return "# Spec\n\n## 1. Purpose\n\nNot a scope table: BP-9.9.9 | R1\n\n## 2. Scope by release\n\n" + SPEC_HEADER + "\n".join(rows) + "\n\n## 3. Users\n\n| BP-8.8.8 | R2 |\n"


def trace_matrix(*rows: tuple[str, str]) -> str:
    """Return a minimal traceability matrix. Each row is (BP ID, module link number)."""
    lines = [
        "# Blueprint traceability",
        "",
        "Intro paragraph.",
        "",
        "## §1 Test",
        "",
        "| BP ID | Item | Module spec | Release | Status |",
        "| --- | --- | --- | --- | --- |",
    ]
    for bp, module in rows:
        lines.append(f"| {bp} | Item for {bp} | [{module}](modules/{module}-x.md) | TBD | pending |")
    lines += ["", "## Summary", "", "| Section | Title | BP items |", "| --- | --- | --- |", f"| **Total** | | **{len(rows)}** |", ""]
    return "\n".join(lines)


def sync(matrix: str, *spec_texts: tuple[str, str]):
    """Build the index from (module number, spec text) pairs and sync the matrix."""
    index = st.build_index(dict(spec_texts))
    return st.sync_trace(matrix, index)


def row_for(text: str, bp: str) -> list[str]:
    """Return the cells of the matrix row for bp, stripped."""
    for line in text.split("\n"):
        cells = [c.strip() for c in st.split_row(line)] if line.startswith("|") else []
        if cells and cells[0] == bp:
            return cells
    raise AssertionError(f"no row for {bp}")


class ParseScopeRowsTests(unittest.TestCase):
    def test_row_with_one_id_and_one_release(self) -> None:
        text = spec_section_2("| Dubai catalogue | BP-3.1.1 | R1 | notes |")
        self.assertEqual(st.parse_scope_rows(text), [("BP-3.1.1", frozenset({"R1"}))])

    def test_row_with_two_ids(self) -> None:
        text = spec_section_2("| Revision and drawings | BP-4.1.2, BP-4.2.4 | R1 | notes |")
        self.assertEqual(
            st.parse_scope_rows(text),
            [("BP-4.1.2", frozenset({"R1"})), ("BP-4.2.4", frozenset({"R1"}))],
        )

    def test_bold_release_is_read(self) -> None:
        text = spec_section_2("| Feature | BP-5.2.2 | **R2** | notes |")
        self.assertEqual(st.parse_scope_rows(text), [("BP-5.2.2", frozenset({"R2"}))])

    def test_letter_suffix_is_kept_and_distinct(self) -> None:
        text = spec_section_2(
            "| Daily log | BP-5.3.1 | R1 | notes |",
            "| Weather | BP-5.3.1a | R1 | notes |",
        )
        self.assertEqual(
            [bp for bp, _ in st.parse_scope_rows(text)],
            ["BP-5.3.1", "BP-5.3.1a"],
        )

    def test_header_and_separator_rows_are_skipped(self) -> None:
        # The header mentions an example ID and "R1–R5"; neither may be read as data.
        text = spec_section_2()
        self.assertEqual(st.parse_scope_rows(text), [])

    def test_escaped_pipe_inside_a_cell_is_not_a_column(self) -> None:
        text = spec_section_2(r"| A \| B | BP-6.2.1 | R1 | notes |")
        self.assertEqual(st.parse_scope_rows(text), [("BP-6.2.1", frozenset({"R1"}))])

    def test_only_section_2_is_read(self) -> None:
        text = "## 1. Purpose\n\n" + SPEC_HEADER + "| x | BP-1.0.1 | R1 | n |\n\n## 2. Scope\n\n" + SPEC_HEADER + "| x | BP-2.0.1 | R2 | n |\n"
        self.assertEqual(st.parse_scope_rows(text), [("BP-2.0.1", frozenset({"R2"}))])


class SyncTests(unittest.TestCase):
    def test_one_id_one_release_is_specified(self) -> None:
        matrix = trace_matrix(("BP-3.1.1", "02"))
        new, result = sync(matrix, ("02", spec_section_2("| Dubai | BP-3.1.1 | R1 | n |")))
        self.assertEqual(row_for(new, "BP-3.1.1")[3:5], ["R1", "specified"])
        self.assertEqual(result.specified, ["BP-3.1.1"])
        self.assertEqual(result.not_found, [])

    def test_two_ids_in_one_row_both_get_the_release(self) -> None:
        matrix = trace_matrix(("BP-4.1.2", "02"), ("BP-4.2.4", "02"))
        new, _ = sync(matrix, ("02", spec_section_2("| Revision | BP-4.1.2, BP-4.2.4 | R1 | n |")))
        self.assertEqual(row_for(new, "BP-4.1.2")[3:5], ["R1", "specified"])
        self.assertEqual(row_for(new, "BP-4.2.4")[3:5], ["R1", "specified"])

    def test_same_id_in_two_rows_with_different_releases_gives_both(self) -> None:
        matrix = trace_matrix(("BP-5.2.1", "03"))
        spec = spec_section_2(
            "| Physical S-curve | BP-5.2.1 | R1 | n |",
            "| Financial S-curve | BP-5.2.1 | R2 | n |",
        )
        new, _ = sync(matrix, ("03", spec))
        self.assertEqual(row_for(new, "BP-5.2.1")[3:5], ["R1, R2", "specified"])

    def test_bold_release_is_applied(self) -> None:
        matrix = trace_matrix(("BP-5.2.2", "03"))
        new, _ = sync(matrix, ("03", spec_section_2("| EVM | BP-5.2.2 | **R2** | n |")))
        self.assertEqual(row_for(new, "BP-5.2.2")[3:5], ["R2", "specified"])

    def test_letter_suffix_id_is_matched_exactly(self) -> None:
        matrix = trace_matrix(("BP-5.3.1", "03"), ("BP-5.3.1a", "03"))
        spec = spec_section_2("| Weather | BP-5.3.1a | R1 | n |")
        new, result = sync(matrix, ("03", spec))
        self.assertEqual(row_for(new, "BP-5.3.1a")[3:5], ["R1", "specified"])
        self.assertEqual(row_for(new, "BP-5.3.1")[3:5], ["TBD", "pending"])
        self.assertEqual(result.not_found, ["BP-5.3.1"])

    def test_id_missing_everywhere_stays_pending(self) -> None:
        matrix = trace_matrix(("BP-9.9.9", "07"))
        new, result = sync(matrix, ("02", spec_section_2("| Dubai | BP-3.1.1 | R1 | n |")))
        self.assertEqual(row_for(new, "BP-9.9.9")[3:5], ["TBD", "pending"])
        self.assertEqual(result.not_found, ["BP-9.9.9"])

    def test_item_and_module_spec_columns_are_never_changed(self) -> None:
        matrix = trace_matrix(("BP-3.1.1", "02"))
        new, _ = sync(matrix, ("02", spec_section_2("| Dubai | BP-3.1.1 | R1 | n |")))
        cells = row_for(new, "BP-3.1.1")
        self.assertEqual(cells[1], "Item for BP-3.1.1")
        self.assertEqual(cells[2], "[02](modules/02-x.md)")

    def test_spec_mention_outside_the_linked_spec_is_reported_not_changed(self) -> None:
        matrix = trace_matrix(("BP-3.1.1", "05"))
        new, result = sync(matrix, ("02", spec_section_2("| Dubai | BP-3.1.1 | R1 | n |")))
        self.assertEqual(result.mismatched, [("BP-3.1.1", "05", ["02"])])
        self.assertEqual(row_for(new, "BP-3.1.1")[2], "[05](modules/05-x.md)")

    def test_manual_built_status_is_preserved(self) -> None:
        matrix = trace_matrix(("BP-3.1.1", "02")).replace("| TBD | pending |", "| TBD | built |")
        new, _ = sync(matrix, ("02", spec_section_2("| Dubai | BP-3.1.1 | R1 | n |")))
        self.assertEqual(row_for(new, "BP-3.1.1")[3:5], ["R1", "built"])

    def test_header_row_with_example_id_is_not_treated_as_a_row(self) -> None:
        matrix = trace_matrix(("BP-1.1.1", "01"))
        new, result = sync(matrix, ("01", spec_section_2()))
        self.assertEqual(result.not_found, ["BP-1.1.1"])
        self.assertEqual(row_for(new, "BP-1.1.1")[3:5], ["TBD", "pending"])


class RunCheckModeTests(unittest.TestCase):
    """--check must return 1 on an out-of-date matrix and 0 after a sync."""

    def _repo(self, root: Path, matrix: str, spec: str) -> None:
        (root / "docs/product/modules").mkdir(parents=True)
        (root / "docs/product").mkdir(parents=True, exist_ok=True)
        (root / "docs/product/TRACEABILITY.md").write_text(matrix, encoding="utf-8")
        (root / "docs/product/modules/02-document-control-and-approvals.md").write_text(spec, encoding="utf-8")

    def test_check_returns_1_then_0_after_a_sync(self) -> None:
        matrix = trace_matrix(("BP-3.1.1", "02"))
        spec = spec_section_2("| Dubai | BP-3.1.1 | R1 | n |")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._repo(root, matrix, spec)
            before = (root / "docs/product/TRACEABILITY.md").read_text(encoding="utf-8")

            check = st.run(root, check=True)
            self.assertEqual(check.code, 1)
            self.assertIn("out of date", check.report)
            self.assertEqual((root / "docs/product/TRACEABILITY.md").read_text(encoding="utf-8"), before)

            sync_run = st.run(root, check=False)
            self.assertEqual(sync_run.code, 0)
            self.assertIn("Updated", sync_run.report)

            check_again = st.run(root, check=True)
            self.assertEqual(check_again.code, 0)
            self.assertIn("up to date", check_again.report)

    def test_missing_matrix_is_an_input_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(st.run(Path(tmp), check=True).code, 2)


if __name__ == "__main__":
    unittest.main()
