"""The demo's progress agrees with the previews, with seed.sql and with the run that moves the clock."""

from __future__ import annotations

import contextlib
import datetime
import importlib.util
import io
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("demo_progress", ROOT / "scripts" / "demo" / "progress.py")
progress = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = progress
spec.loader.exec_module(progress)

SEED = (ROOT / "infra" / "render" / "demo" / "seed.sql").read_text(encoding="utf-8")
ROWS = progress.activities()
PACKAGES = progress.read("01-project.yaml")["work_packages"]


PUBLISHED = [
    {"id": "structural", "ref": "A-1", "disciplineCode": "STR", "currentRevision": {"id": "r1"}},
    {"id": "unpublished", "ref": "A-2", "disciplineCode": "ARC", "currentRevision": None},
    {"id": "architectural", "ref": "A-3", "disciplineCode": "ARC", "currentRevision": {"id": "r2"}},
]


class PinningManager:
    """Answers what pin_blockers asks, and keeps what it sends."""

    def __init__(self, pinned: set[str], drawings: list[dict] = PUBLISHED) -> None:
        self.pinned, self.drawings, self.sent = pinned, drawings, []

    def pages(self, path: str) -> list[dict]:
        if path == "/drawings":
            return self.drawings
        return [{"id": f"b-{row['id']}", "titleEn": row["title"]} for row in progress.blockers()]

    def api(self, path: str) -> str:
        return path

    def get(self, path: str) -> dict:
        return {"data": [{}] if path.rsplit("=", 1)[1] in self.pinned else []}

    def call(self, _method: str, path: str, body: dict) -> None:
        self.sent.append((path, body))


class DemoProgressTest(unittest.TestCase):
    def test_seed_sql_holds_the_planned_progress_as_the_program_writes_it(self) -> None:
        held = SEED.split("-- progress: begin", 1)[1].split("\n", 1)[1].split("-- progress: end")[0]
        self.assertEqual(held.strip(), progress.sql().strip())

    def test_certified_today_is_what_the_project_file_says(self) -> None:
        certified = {}
        for event in progress.claims(ROWS):
            if event["verify"] is not None:
                certified[event["package"]] = event["bp"]
        for package in PACKAGES:
            with self.subTest(package=package["id"]):
                self.assertAlmostEqual(certified.get(package["id"], 0) / 100, package["actual_pct"], delta=0.05)

    def test_planned_today_is_what_the_project_file_says(self) -> None:
        for package in PACKAGES:
            with self.subTest(package=package["id"]):
                planned = progress.planned_pct(ROWS, package["id"], 0)
                self.assertAlmostEqual(planned, package["planned_pct"], delta=0.1)

    def test_every_claim_lies_within_the_moved_clock_and_only_rises(self) -> None:
        held: dict[str, int] = {}
        for event in progress.claims(ROWS):
            with self.subTest(event=event):
                self.assertTrue(-80 <= event["day"] <= 0)
                if event["verify"] is not None:
                    self.assertTrue(event["day"] < event["verify"] <= 0)
                self.assertGreater(event["bp"], held.get(event["package"], 0))
                self.assertLessEqual(event["bp"], 10_000)
                held[event["package"]] = event["bp"]

    def test_the_open_blockers_of_the_seed_file_are_raised(self) -> None:
        rows = progress.blockers()
        self.assertEqual([row["id"] for row in rows], ["blk-001", "blk-002", "blk-003", "blk-004"])
        for row in rows:
            with self.subTest(row=row["id"]):
                self.assertIn(f"'50000000-0000-4000-8000-{row['floor']:012d}'", SEED)
                progress.data.organisation(row["blocked"])
                progress.data.organisation(row["blocking"])
                self.assertGreaterEqual(row["wait"], 0)

    def entered(self, day: int | None) -> list[str]:
        done: list[str] = []
        with (
            mock.patch.object(progress, "claim", lambda _, event, __: done.append(f"claim {event['day']}")),
            mock.patch.object(progress, "certify", lambda _, event: done.append(f"certify {event['verify']}")),
            mock.patch.object(progress, "raise_blocker", lambda _, row, __: done.append(f"blocker {row['day']}")),
            mock.patch.object(progress, "hold_due_meetings", lambda *_: 0),
            mock.patch.object(progress, "minute_todays_meeting", lambda *_: done.append("minutes 0") or ""),
            mock.patch.object(progress, "pin_blockers", lambda _: 0),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(progress.run({}, day), [])
        return done

    def test_each_blocker_has_a_place_of_its_own_on_the_sheet(self) -> None:
        places = [progress.PIN_PLACES[row["id"]] for row in progress.blockers()]
        self.assertEqual(len(set(places)), len(places))
        self.assertTrue(all(0 <= part <= 1 for place in places for part in place))

    def test_blockers_are_pinned_once_on_one_published_drawing(self) -> None:
        manager = PinningManager(pinned={"b-blk-002"})

        added = progress.pin_blockers({"manager": manager})

        self.assertEqual(added, 3)
        self.assertEqual({path for path, _ in manager.sent}, {"/drawings/architectural/pins"})
        self.assertNotIn("b-blk-002", [body["recordId"] for _, body in manager.sent])

    def test_pinning_says_when_no_drawing_is_published(self) -> None:
        manager = PinningManager(pinned=set(), drawings=[{"id": "x", "ref": "A", "disciplineCode": "ARC"}])

        with self.assertRaisesRegex(progress.data.DataError, "No published drawing"):
            progress.pin_blockers({"manager": manager})

    def test_a_day_of_the_moved_clock_enters_only_its_own(self) -> None:
        self.assertEqual({line.split()[0] for line in self.entered(-43)}, {"claim"})
        self.assertEqual({line for line in self.entered(-36)}, {"certify -36"})
        self.assertEqual(self.entered(-20), [])

    def test_a_single_run_enters_everything_in_the_order_of_the_story(self) -> None:
        days = [int(line.split()[1]) for line in self.entered(None)]
        self.assertEqual(days, sorted(days))
        total = len(progress.claims(ROWS)) + len(progress.blockers())
        total += sum(event["verify"] is not None for event in progress.claims(ROWS))
        # The minutes of today's meeting come last, and only in a run that enters everything.
        self.assertEqual(days.pop(), 0)
        self.assertEqual(len(days), total)

    def test_a_blocker_that_is_there_is_left_alone_on_a_later_day(self) -> None:
        row = progress.blockers()[0]
        manager = mock.Mock()
        manager.pages.return_value = [{"titleEn": row["title"]}]

        progress.raise_blocker({"manager": manager}, row, datetime.date(2030, 1, 5))

        manager.call.assert_not_called()

    def test_only_meetings_before_today_are_held(self) -> None:
        chair = mock.Mock()
        chair.api.side_effect = lambda path: path
        chair.get.return_value = {"items": []}

        self.assertEqual(progress.hold_due_meetings({"consultant": chair}, datetime.date(2030, 1, 5)), 0)

        chair.get.assert_called_once_with("/meetings?to=2030-01-04&limit=200")

    def test_todays_progress_meeting_is_held_and_its_minutes_issued_once(self) -> None:
        today = datetime.date(2030, 1, 5)
        chair, manager = mock.Mock(), mock.Mock()
        chair.api.side_effect = manager.api.side_effect = lambda path: path
        meeting = {"id": "m", "ref": "MOM-LH-ADF-PRG-0001", "status": "held"}
        issued = {"items": [{"action": {"id": str(n)}} for n in range(3)] + [{"action": None}]}
        answers = {
            "/meetings?from=2030-01-05&to=2030-01-05&limit=200": {"items": [meeting]},
            "/meetings/m/minutes": {"draft": None, "issued": issued},
            "/meeting-actions/0": {"status": "open", "flagged": True, "rowVersion": 2},
            "/meeting-actions/1": {"status": "reported_done", "flagged": False, "rowVersion": 2},
        }
        chair.get.side_effect = manager.get.side_effect = answers.__getitem__

        progress.minute_todays_meeting({"consultant": chair, "manager": manager}, today)

        chair.call.assert_not_called()
        manager.call.assert_not_called()

    def test_an_action_is_only_asked_of_a_company_with_a_login(self) -> None:
        asked = {row[3] for row in progress.MINUTE_ITEMS if row[3] is not None}
        self.assertLessEqual(asked, {"gc-ironbark", "lead-alder-finch"})

    def test_no_progress_meeting_today_writes_nothing(self) -> None:
        chair = mock.Mock()
        chair.api.side_effect = lambda path: path
        chair.get.return_value = {"items": []}

        said = progress.minute_todays_meeting({"consultant": chair}, datetime.date(2030, 1, 5))

        self.assertIn("no progress meeting today", said)
        chair.call.assert_not_called()

    def test_a_claim_that_is_not_the_events_own_is_never_certified(self) -> None:
        consultant = mock.Mock()
        event = {"package": "wp-facade", "bp": 4500}
        newer = {"certifiedBp": 4180, "claimedBp": 4700, "claimedEntryId": "x", "rowVersion": 7}
        with mock.patch.object(progress, "node_of", lambda *_: newer):
            with self.assertRaises(progress.data.DataError):
                progress.certify({"consultant": consultant}, event)
        consultant.call.assert_not_called()


if __name__ == "__main__":
    unittest.main()
