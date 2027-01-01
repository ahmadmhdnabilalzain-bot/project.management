"""The demo's data program, seed and sign-ins name the same people, companies and sheets."""

from __future__ import annotations

import datetime
import importlib.util
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("demo_data", ROOT / "scripts" / "demo" / "data.py")
data = importlib.util.module_from_spec(spec)
spec.loader.exec_module(data)

SEED = (ROOT / "infra" / "render" / "demo" / "seed.sql").read_text(encoding="utf-8")


class DemoDataTest(unittest.TestCase):
    def test_every_person_is_in_the_realm_and_seeded(self) -> None:
        realm = json.loads(
            (ROOT / "infra/docker/keycloak/demo/pm-demo-realm.json").read_text(encoding="utf-8")
        )
        users = {user["username"]: user["id"] for user in realm["users"]}
        self.assertLessEqual(set(data.PEOPLE.values()), set(users))
        for login, subject in users.items():
            with self.subTest(login=login):
                self.assertIn(f"'{subject}'", SEED)

    def test_every_company_and_package_it_names_is_seeded(self) -> None:
        for reference in data.COMPANIES:
            with self.subTest(company=reference):
                self.assertIn(f"'{data.organisation(reference)}'", SEED)
        for code, node in data.PACKAGES.items():
            with self.subTest(package=code):
                self.assertIn(f"'{node}'", SEED)
        self.assertIn(f"'{data.PROJECT_NAME}'", SEED)

    def test_the_plan_is_what_the_seed_file_and_the_sheets_hold(self) -> None:
        drawings, submittals, skipped = data.read_plan()
        seed = data.seed_reader().parse_yaml(data.SEED_FILE.read_text(encoding="utf-8"))
        self.assertEqual(
            len(submittals) + sum(line.startswith("SUB-") for line in skipped),
            len(seed["submittals"]),
        )
        answered = [row["ends"] for row in submittals if row["ends"] in data.ANSWERS]
        # The spread, and those the preview areas name beside it.
        self.assertGreaterEqual(len(answered), data.ANSWERED)
        self.assertLessEqual(len(answered), data.ANSWERED + len(data.NAMED_BY_THE_AREAS))
        self.assertEqual(set(answered), set(data.ANSWERS))  # every answer is there
        for row in drawings:
            for sheet in row["sheets"]:
                self.assertTrue((data.SHEETS / f"{sheet}.pdf").is_file(), sheet)
        for row in submittals:
            with self.subTest(number=row["number"]):
                self.assertIn(row["ends"], {"draft", "check", "returned", "review", *data.ANSWERS})
                if row["ends"] in ("returned", "B", "C", "D"):
                    self.assertTrue(row["comment"])
                if row["sheet"]:
                    self.assertTrue((data.SHEETS / f"{row['sheet']}.pdf").is_file())

    def test_the_record_seed_of_the_api_names_the_same_companies(self) -> None:
        ids = (ROOT / "apps/api/src/demo-host/demo-ids.ts").read_text(encoding="utf-8")
        listed = ids.split("const COMPANIES = [", 1)[1].split("]", 1)[0]
        self.assertEqual(tuple(re.findall(r"'([a-z-]+)'", listed)), data.COMPANIES)

    def test_the_contractor_side_enters_shop_drawings_only_and_publishes_none(self) -> None:
        drawings, _, _ = data.read_plan()
        for row in drawings:
            if row["who"] == "contractor":
                self.assertEqual((row["type"], row["publish"]), ("shop_drawing", False), row["number"])

    def test_each_answer_is_signed_with_the_intent_the_product_asks_for(self) -> None:
        product = (
            ROOT / "apps/api/src/modules/document-control/submittals/submittal-signable.ts"
        ).read_text(encoding="utf-8")
        for outcome, intent in data.INTENTS.items():
            self.assertRegex(product, rf"{outcome}: \['{intent}'", outcome)

    def test_a_second_record_of_the_same_title_is_not_taken_for_the_first(self) -> None:
        records = [
            {"titleEn": "A", "ref": "DR-0002"},
            {"titleEn": "A", "ref": "DR-0001"},
        ]
        self.assertEqual(data.nth(records, "A", 0)["ref"], "DR-0001")
        self.assertEqual(data.nth(records, "A", 1)["ref"], "DR-0002")
        self.assertIsNone(data.nth(records, "A", 2))

    def test_correspondence_is_answered_only_where_there_is_an_answer(self) -> None:
        for row in data.CORRESPONDENCE:
            kind, subject, _body, trade, days, ends, answer = row
            with self.subTest(subject=subject):
                self.assertIn(kind, {"engineer_instruction", "letter"})
                self.assertIn(ends, {"sent", "confirmed", "answered"})
                self.assertEqual(ends == "answered", answer is not None)
                self.assertGreater(days, 0)
                # An instruction names its trade.
                self.assertTrue(trade or kind == "letter")

    def test_meetings_invite_companies_of_the_project(self) -> None:
        for row in data.MEETINGS:
            for reference in row[9]:
                self.assertIn(reference, data.COMPANIES)

    def test_a_sent_back_record_comes_again_ten_days_on_and_never_at_a_weekend(self) -> None:
        for day in range(14):
            now = datetime.datetime(2026, 12, 1, 22, tzinfo=datetime.timezone.utc)
            now += datetime.timedelta(days=day)
            due = datetime.date.fromisoformat(data.send_again_by(now))
            # 22:00 UTC is already tomorrow in the UAE.
            today = now.date() + datetime.timedelta(days=1)
            with self.subTest(today=today):
                self.assertLess(due.weekday(), 5)
                self.assertIn((due - today).days, (10, 11, 12))

    def test_every_submittal_the_preview_areas_name_is_loaded(self) -> None:
        showcase = ROOT / "apps/web/src/features/showcase"
        files = [
            path for path in showcase.rglob("*")
            if path.suffix in (".ts", ".tsx", ".json", ".yaml") and ".test." not in path.name
            and "_example" not in path.parts
        ]  # fmt: skip
        source = "\n".join(path.read_text(encoding="utf-8") for path in files)
        seeds = set(re.findall(r"demo-seed:([0-9a-z-]+\.yaml)", source))
        source += "".join(
            (ROOT / "docs/design/demo-seed" / name).read_text(encoding="utf-8")
            for name in seeds
            if not name.startswith("03-")
        )
        seed = data.seed_reader().parse_yaml(data.SEED_FILE.read_text(encoding="utf-8"), "seed")
        named = {
            entry["number"]
            for entry in seed["submittals"]
            if re.search(rf"(submittals:|['\"]){re.escape(entry['id'])}(?![\w-])", source)
            or re.search(rf"\b{re.escape(entry['number'])}\b", source)
        }
        loaded = {row["number"] for row in data.read_plan()[1]}
        self.assertGreater(len(named), 20)
        self.assertEqual(sorted(named - loaded), [])

    def test_a_drawing_is_found_in_the_register_by_the_number_on_its_sheet(self) -> None:
        for drawing in data.read_plan()[0]:
            self.assertTrue(drawing["title"].startswith(f"{drawing['number']} "))

    def test_the_newest_updates_stay_unread_and_the_older_ones_are_read(self) -> None:
        class Bell:
            def __init__(self, count: int) -> None:
                self.seqs = list(range(count, 0, -1))
                self.posted: list[tuple] = []

            def get(self, path: str):
                if path.endswith("/session"):
                    return {"user": {"organisationId": "company"}}
                return {"data": [{"seq": seq} for seq in self.seqs[: data.LEFT_UNREAD + 1]]}

            def call(self, method: str, path: str, body: dict) -> None:
                self.posted.append((method, path, body))

        full, quiet = Bell(40), Bell(data.LEFT_UNREAD)
        data.tidy_bell(full)
        data.tidy_bell(quiet)
        self.assertEqual(quiet.posted, [])
        body = {"upToSeq": 40 - data.LEFT_UNREAD, "organisationId": "company"}
        self.assertEqual(full.posted, [("POST", "/api/v1/me/notifications/read-all", body)])

    def test_the_text_document_it_makes_is_a_pdf_with_a_true_index(self) -> None:
        made = data.simple_pdf(["A (test) line", "سطر"])
        self.assertTrue(made.startswith(b"%PDF-"))
        start = int(made.rsplit(b"startxref\n", 1)[1].split(b"\n", 1)[0])
        self.assertTrue(made[start:].startswith(b"xref\n"))


if __name__ == "__main__":
    unittest.main()
