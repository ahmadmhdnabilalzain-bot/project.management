"""Unit tests for scripts/run_script_tests.py."""

from __future__ import annotations

import io
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import run_script_tests as runner  # noqa: E402

SAMPLE = """
import unittest

class Sample(unittest.TestCase):
    def test_passes(self): pass
    def test_fails(self): self.fail("on purpose")
"""


def outcome(ids: list[str], parts: int = 2) -> tuple[int, str]:
    with tempfile.TemporaryDirectory() as folder:
        Path(folder, "test_sample.py").write_text(SAMPLE, encoding="utf-8")
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(out):
            code = runner.run(ids, parts, Path(folder))
        return code, out.getvalue()


class RunScriptTestsTests(unittest.TestCase):
    def test_every_test_is_in_exactly_one_part(self) -> None:
        ids = [f"t{n}" for n in range(11)]
        parts = runner.split(ids, 4)
        self.assertEqual(4, len(parts))
        self.assertEqual(sorted(ids), sorted(name for part in parts for name in part))

    def test_there_are_no_empty_parts(self) -> None:
        self.assertEqual([["a"], ["b"]], runner.split(["a", "b"], 8))

    def test_passes_when_every_part_passes(self) -> None:
        self.assertEqual(0, outcome(["test_sample.Sample.test_passes"])[0])

    def test_one_failing_part_fails_the_run_and_is_printed(self) -> None:
        code, text = outcome(["test_sample.Sample.test_passes", "test_sample.Sample.test_fails"])
        self.assertEqual(1, code)
        self.assertIn("on purpose", text)

    def test_a_module_that_cannot_be_imported_fails_the_run(self) -> None:
        self.assertEqual(1, outcome(["test_missing"])[0])

    def test_no_tests_is_a_failure(self) -> None:
        self.assertEqual(1, outcome([])[0])


if __name__ == "__main__":
    unittest.main()
