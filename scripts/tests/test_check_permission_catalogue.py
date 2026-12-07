"""Unit tests for scripts/check_permission_catalogue.py (fixture trees in temp dirs)."""

from __future__ import annotations

import contextlib
import io
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import check_permission_catalogue as cpc  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parent.parent.parent

CATALOGUE_DOC = """# 01. Platform core

### 3.3 Permission catalogue

Intro prose that mentions `resource:action` as a format example.

| Resource | Actions | Owner | Release | Notes |
| --- | --- | --- | --- | --- |
| `rfi` | `view`, `create`, `respond` | 02 | R1 | |
| `boq`, `contract` | `view` | 05 | R2 | two resources share one action |
| `ipc` | `view`, `certify` (T) | 05 | R2 | annotation after the backticks is ignored |

#### 3.3.1 Baseline permissions

Baseline text sits outside the table.

### 3.4 Role templates
"""


def make_tree(files: dict[str, str]) -> Path:
    root = Path(tempfile.mkdtemp())
    modules = root / "docs" / "product" / "modules"
    modules.mkdir(parents=True)
    for name, content in files.items():
        (modules / name).write_text(content, encoding="utf-8")
    return root


class ParseCatalogueTests(unittest.TestCase):
    def test_reads_every_resource_action_pair(self) -> None:
        pairs = cpc.parse_catalogue(CATALOGUE_DOC)
        self.assertEqual(
            pairs,
            {
                "rfi:view",
                "rfi:create",
                "rfi:respond",
                "boq:view",
                "contract:view",
                "ipc:view",
                "ipc:certify",
            },
        )

    def test_stops_at_baseline_subsection(self) -> None:
        doc = CATALOGUE_DOC.replace("Baseline text sits", "The baseline `search:query` sits")
        self.assertNotIn("search:query", cpc.parse_catalogue(doc))

    def test_missing_heading_raises(self) -> None:
        with self.assertRaises(cpc.CatalogueError):
            cpc.parse_catalogue("# no catalogue here\n")

    def test_empty_table_raises(self) -> None:
        doc = "### 3.3 Permission catalogue\n\n| Resource | Actions |\n| --- | --- |\n"
        with self.assertRaises(cpc.CatalogueError):
            cpc.parse_catalogue(doc)


class ExtractTokensTests(unittest.TestCase):
    def test_finds_inline_tokens_with_line_numbers(self) -> None:
        text = "first\nsee `rfi:view` and `ipc:certify`\n"
        self.assertEqual(cpc.extract_tokens(text), [(2, "rfi:view"), (2, "ipc:certify")])

    def test_skips_fenced_code_blocks(self) -> None:
        text = "```\n`rfi:view`\n```\nafter `rfi:create`\n"
        self.assertEqual(cpc.extract_tokens(text), [(4, "rfi:create")])

    def test_reports_hyphenated_and_wildcard_actions(self) -> None:
        text = "`wir:release-hold` and `forecast:*`\n"
        self.assertEqual(cpc.extract_tokens(text), [(1, "wir:release-hold"), (1, "forecast:*")])

    def test_ignores_plain_text_and_non_permission_shapes(self) -> None:
        text = "rfi:view plain, `Rfi:View`, `12:30`, `a b:c`\n"
        self.assertEqual(cpc.extract_tokens(text), [])


class CheckTests(unittest.TestCase):
    def test_passes_when_every_token_is_defined(self) -> None:
        root = make_tree({"01-platform-core.md": CATALOGUE_DOC, "02-x.md": "uses `rfi:respond`\n"})
        self.assertEqual(cpc.check(root), [])

    def test_reports_file_line_and_token_for_undefined_token(self) -> None:
        root = make_tree({"01-platform-core.md": CATALOGUE_DOC, "02-x.md": "ok\nbad `rfi:delete`\n"})
        problems = cpc.check(root)
        self.assertEqual(len(problems), 1)
        self.assertIn("02-x.md:2", problems[0])
        self.assertIn("`rfi:delete`", problems[0])

    def test_deleting_a_catalogue_row_makes_it_fail(self) -> None:
        spec = "uses `ipc:certify`\n"
        root = make_tree({"01-platform-core.md": CATALOGUE_DOC, "05-x.md": spec})
        self.assertEqual(cpc.check(root), [])
        without_row = "\n".join(
            line for line in CATALOGUE_DOC.splitlines() if not line.startswith("| `ipc` |")
        )
        root = make_tree({"01-platform-core.md": without_row, "05-x.md": spec})
        self.assertEqual(len(cpc.check(root)), 1)

    def test_template_file_is_excluded(self) -> None:
        root = make_tree({"01-platform-core.md": CATALOGUE_DOC, "TEMPLATE.md": "`foo:bar`\n"})
        self.assertEqual(cpc.check(root), [])

    def test_allowlisted_token_passes(self) -> None:
        root = make_tree({"01-platform-core.md": CATALOGUE_DOC, "02-x.md": "format `resource:action`\n"})
        self.assertEqual(cpc.check(root), [])

    def test_every_allowlist_entry_has_a_reason(self) -> None:
        for token, reason in cpc.ALLOWLIST.items():
            self.assertTrue(reason.strip(), f"allowlist entry {token!r} needs a reason")

    def test_missing_catalogue_file_raises(self) -> None:
        root = make_tree({"02-x.md": "`rfi:view`\n"})
        with self.assertRaises(cpc.CatalogueError):
            cpc.check(root)


class MainTests(unittest.TestCase):
    def run_main(self, root: Path) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = cpc.main([str(root)])
        return code, out.getvalue(), err.getvalue()

    def test_exit_zero_on_success(self) -> None:
        root = make_tree({"01-platform-core.md": CATALOGUE_DOC})
        code, out, _ = self.run_main(root)
        self.assertEqual(code, 0)
        self.assertIn("OK", out)

    def test_exit_one_and_lists_offenders(self) -> None:
        root = make_tree({"01-platform-core.md": CATALOGUE_DOC, "03-x.md": "`foo:bar`\n"})
        code, _, err = self.run_main(root)
        self.assertEqual(code, 1)
        self.assertIn("03-x.md:1", err)

    def test_exit_two_when_catalogue_unreadable(self) -> None:
        root = make_tree({"02-x.md": "text\n"})
        code, _, err = self.run_main(root)
        self.assertEqual(code, 2)
        self.assertIn("cannot read catalogue", err)


class RepositoryTests(unittest.TestCase):
    def test_current_module_specs_pass(self) -> None:
        self.assertEqual(cpc.check(REPO_ROOT), [])


if __name__ == "__main__":
    unittest.main()
