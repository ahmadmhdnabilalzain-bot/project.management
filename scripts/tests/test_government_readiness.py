"""docs/security/government-readiness.md stays complete, and its proofs stay real."""

from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PAGE = ROOT / "docs/security/government-readiness.md"


class GovernmentReadinessTests(unittest.TestCase):
    def setUp(self) -> None:
        self.text = PAGE.read_text(encoding="utf-8")
        self.rows = dict(re.findall(r"^\| (GOV-\d\d)[^|]*(\|.*)\|$", self.text, re.MULTILINE))

    def test_every_requirement_has_a_row(self) -> None:
        source = (ROOT / "docs/security/government-compliance.md").read_text(encoding="utf-8")
        asked = set(re.findall(r"^\| (GOV-\d\d) \|", source, re.MULTILINE))
        self.assertEqual(set(self.rows), asked)
        self.assertEqual(len(asked), 25)

    def test_every_file_named_as_proof_exists(self) -> None:
        named = re.findall(r"`((?:apps|scripts|docs|infra|\.github)/[^`]+)`", self.text)
        self.assertGreater(len(named), 15)
        self.assertEqual([path for path in named if not (ROOT / path).is_file()], [])

    def test_a_row_that_claims_a_test_names_one(self) -> None:
        for item, row in self.rows.items():
            proof = row.split("|")[2]
            if proof.strip().startswith("Test"):
                with self.subTest(item):
                    self.assertRegex(proof, r"`[^`]*(test|e2e|check_)[^`]*`")


if __name__ == "__main__":
    unittest.main()
