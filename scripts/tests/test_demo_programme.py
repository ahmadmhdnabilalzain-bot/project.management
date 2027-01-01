"""The programme of the demo: what it holds must be something the product accepts."""

import datetime
import importlib.util
import sys
import unittest
from pathlib import Path

PATH = Path(__file__).resolve().parents[1] / "demo" / "programme.py"
SPEC = importlib.util.spec_from_file_location("demo_programme", PATH)
programme = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = programme
SPEC.loader.exec_module(programme)

TODAY = datetime.date(2027, 3, 17)
NODES = {code: f"node-{code}" for code in ("SUB", "STR", "FAC", "BLK", "MEP")}
CHANGE = programme.change(NODES, "calendar-1", TODAY)


class DemoProgrammeTest(unittest.TestCase):
    def test_codes_and_ids_are_not_repeated(self):
        for field in ("id", "code"):
            values = [activity[field] for activity in CHANGE["upsertActivities"]]
            self.assertEqual(len(values), len(set(values)), field)

    def test_every_link_joins_two_activities_of_the_programme(self):
        ids = {activity["id"] for activity in CHANGE["upsertActivities"]}
        for link in CHANGE["upsertLinks"]:
            self.assertIn(link["predecessorId"], ids)
            self.assertIn(link["successorId"], ids)
            self.assertNotEqual(link["predecessorId"], link["successorId"])

    def test_no_actual_date_is_after_the_data_date(self):
        self.assertEqual(CHANGE["settings"]["dataDate"], TODAY.isoformat())
        actuals = [
            activity[field]
            for activity in CHANGE["upsertActivities"]
            for field in ("actualStart", "actualFinish")
            if activity[field]
        ]
        self.assertTrue(actuals)
        self.assertTrue(all(value <= TODAY.isoformat() for value in actuals))

    def test_the_project_starts_on_a_monday_before_today(self):
        start = datetime.date.fromisoformat(CHANGE["settings"]["projectStart"])
        self.assertEqual(start.weekday(), 0)
        self.assertLess(start, TODAY)

    def test_a_milestone_has_no_duration(self):
        for activity in CHANGE["upsertActivities"]:
            self.assertEqual(activity["durationDays"] == 0, activity["kind"] != "task")

    def test_a_missing_node_is_named(self):
        with self.assertRaisesRegex(KeyError, "MEP"):
            programme.change({k: v for k, v in NODES.items() if k != "MEP"}, "calendar-1", TODAY)


if __name__ == "__main__":
    unittest.main()
