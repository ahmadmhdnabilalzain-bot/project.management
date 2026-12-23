"""The demo's data program, seed and sign-ins name the same people, companies and sheets."""

from __future__ import annotations

import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("demo_data", ROOT / "scripts" / "demo" / "data.py")
data = importlib.util.module_from_spec(spec)
spec.loader.exec_module(data)

SEED = (ROOT / "infra" / "render" / "demo" / "seed.sql").read_text(encoding="utf-8")


class DemoDataTest(unittest.TestCase):
    def test_every_person_of_the_program_is_in_the_realm(self) -> None:
        realm = json.loads(
            (ROOT / "infra/docker/keycloak/demo/pm-demo-realm.json").read_text(encoding="utf-8")
        )
        users = {user["username"]: user["id"] for user in realm["users"]}
        self.assertEqual(set(users), set(data.PEOPLE.values()))
        for login, subject in users.items():
            with self.subTest(login=login):
                self.assertIn(f"'{subject}'", SEED)

    def test_every_id_it_names_is_seeded(self) -> None:
        for name in ("IRONBARK", "ALDER", "MEADOWLARK", "AMBERFIELD", "QUILLON",
                     "STRUCTURE_PACKAGE", "CEILING_PACKAGE", "TOILET_PACKAGE"):  # fmt: skip
            with self.subTest(name=name):
                self.assertIn(f"'{getattr(data, name)}'", SEED)
        self.assertIn(f"'{data.PROJECT_NAME}'", SEED)

    def test_every_sheet_it_uploads_is_in_the_repository(self) -> None:
        sheets = [sheet for row in data.DRAWINGS for sheet in row[0]]
        sheets += [row[5] for row in data.SUBMITTALS if row[5] is not None]
        sheets.append("ARC-SD-501-B")  # the presenter's file
        for sheet in sheets:
            with self.subTest(sheet=sheet):
                self.assertTrue((data.SHEETS / f"{sheet}.pdf").is_file())

    def test_the_text_document_it_makes_is_a_pdf_with_a_true_index(self) -> None:
        made = data.simple_pdf(["A (test) line", "سطر"])
        self.assertTrue(made.startswith(b"%PDF-"))
        start = int(made.rsplit(b"startxref\n", 1)[1].split(b"\n", 1)[0])
        self.assertTrue(made[start:].startswith(b"xref\n"))


if __name__ == "__main__":
    unittest.main()
