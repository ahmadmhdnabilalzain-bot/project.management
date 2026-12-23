"""The demo sheets agree with themselves, and two runs of their script give the same bytes.

Skipped where ezdxf, reportlab or the Liberation fonts are not installed: they are not part of
requirements-dev.txt, because the sheets are drawn by hand and committed.
"""

from __future__ import annotations

import importlib.util
import re
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from datetime import datetime
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "demo_drawings" / "generate.py"
FONTS = Path("/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf")
# One sheet with every kind of thing on it: hatches, dimensions, blocks, viewports.
SHEET = "ARC-SD-501-B"
AVAILABLE = all(importlib.util.find_spec(name) for name in ("ezdxf", "reportlab")) and FONTS.exists()


@unittest.skipUnless(AVAILABLE, "ezdxf, reportlab or the fonts are not installed")
class Reproducible(unittest.TestCase):
    def test_two_runs_give_the_same_bytes(self) -> None:
        with tempfile.TemporaryDirectory() as first, tempfile.TemporaryDirectory() as second:
            for out in (first, second):
                subprocess.run(
                    [sys.executable, "-B", str(SCRIPT), SHEET, "--out", out],
                    check=True,
                    capture_output=True,
                )
            for name in (f"{SHEET}.pdf", f"{SHEET}.dxf", "manifest.json"):
                self.assertEqual(
                    (Path(first) / name).read_bytes(), (Path(second) / name).read_bytes(), name
                )


# schedule title -> {row reference: the blocks on the plan that the row counts}
COUNTED = {
    "MEP-EL-101-A": ("LUMINAIRE SCHEDULE", 0, 3, {"EM": ["LAMP-EM"], "EX": ["EXIT"]}),
    "ELV-DA-301-A": ("DEVICE SCHEDULE", 0, 2, {"I": ["INTERCOM"], "R": ["READER"]}),
}


@unittest.skipUnless(AVAILABLE, "ezdxf, reportlab or the fonts are not installed")
class Consistent(unittest.TestCase):
    """What an engineer would check by leafing through the set."""

    @classmethod
    def setUpClass(cls) -> None:
        sys.path.insert(0, str(SCRIPT.parent))
        cls.addClassCleanup(sys.path.remove, str(SCRIPT.parent))
        import kit
        from sheets import SHEETS

        cls.levels = tuple(name for name, _ in kit.LEVELS)
        cls.built = {name: (revision, *build(revision)) for name, build, revision, _ in SHEETS}

    def _inserts(self, name: str) -> Counter:
        model = self.built[name][1].doc.modelspace()
        return Counter(entity.dxf.name for entity in model.query("INSERT"))

    def test_the_revision_table_ends_with_the_revision_of_the_file(self) -> None:
        for name, (revision, _, info) in self.built.items():
            with self.subTest(name):
                self.assertEqual(name, f"{info.number}-{revision}")
                self.assertEqual(info.revisions[-1][0], revision)
                days = [datetime.strptime(day, "%d %b %Y") for _, day, _ in info.revisions]
                self.assertEqual(days, sorted(set(days)))

    def test_the_title_block_names_the_scales_of_the_views(self) -> None:
        for name, (_, sheet, info) in self.built.items():
            under = {scale for scale in sheet.view_scales if scale.startswith("1:")}
            if under:
                with self.subTest(name):
                    self.assertEqual(under, set(re.findall(r"1:\d+", info.scale)))

    def test_a_sheet_with_a_scale_is_not_called_not_to_scale(self) -> None:
        for name, (_, sheet, info) in self.built.items():
            if not info.key_plan:
                with self.subTest(name):
                    # without a key plan the title block says "Not to scale"
                    self.assertTrue("NTS" in info.scale or not sheet.view_scales, info.scale)

    def test_every_riser_diagram_shows_every_floor(self) -> None:
        for name, (_, sheet, _) in self.built.items():
            for floors in sheet.floors:
                with self.subTest(name):
                    # a diagram of what serves rooms stops below the roof
                    self.assertIn(floors, (self.levels, self.levels[:-1]))

    def test_schedules_count_what_is_drawn(self) -> None:
        for name, (title, ref, quantity, blocks) in COUNTED.items():
            rows = {row[ref]: row[quantity] for row in self.built[name][1].tables[title][1:]}
            drawn = self._inserts(name)
            for key, names in blocks.items():
                with self.subTest(sheet=name, row=key):
                    self.assertEqual(int(rows[key]), sum(drawn[block] for block in names))
        lighting = self.built["MEP-EL-101-A"][1].tables["LUMINAIRE SCHEDULE"]
        self.assertEqual(int(lighting[1][3]) + int(lighting[2][3]), self._inserts("MEP-EL-101-A")["LAMP"])

    def test_the_fire_pump_and_tank_do_their_duty(self) -> None:
        import loads

        # hydraulic power at 70 % pump efficiency, and one hour of water at the duty flow
        head_m = loads.FIRE_HEAD_BAR * 1e5 / 9810
        shaft_kw = 9.81 * loads.FIRE_FLOW_LS * head_m / 1000 / 0.7
        self.assertGreaterEqual(loads.FIRE_PUMP_KW, shaft_kw)
        self.assertGreaterEqual(loads.fire_tank_m3(), loads.FIRE_FLOW_LS * 3.6)

    def test_the_supplies_carry_their_loads(self) -> None:
        import loads

        amps = loads.amps
        floor_boards = loads.FLOORS * loads.floor_kw() * 0.9
        self.assertLessEqual(amps(floor_boards), 1000, "the rising busbar")
        _, demand, essential = loads.totals()
        self.assertLessEqual(demand / loads.PF, 0.85 * loads.TRANSFORMER_KVA)
        self.assertLessEqual(essential, 0.8 * loads.GENERATOR_KVA)
        self.assertLessEqual(amps(essential), 630, "the transfer switch")

    def test_the_fresh_air_adds_up(self) -> None:
        import loads

        tables = self.built["MEP-AC-101-A"][1].tables
        per_floor = int(dict(tables["AIR RATES"][1:])["Fresh air to the corridor, each floor"])
        unit = next(row for row in tables["FANS"] if row[0].startswith("FAHU"))
        self.assertEqual(int(unit[1].split()[0]), per_floor * loads.FLOORS)
        labels = [
            entity.dxf.text
            for entity in self.built["MEP-AC-101-A"][1].doc.modelspace().query("TEXT")
            if entity.dxf.text.startswith("SAG ")
        ]
        self.assertEqual(sum(int(label.split()[1]) for label in labels), per_floor)

    def test_no_fire_alarm_loop_is_full(self) -> None:
        sheet = self.built["ELV-FA-301-B"][1]
        self.assertTrue(sheet.loops)
        self.assertLessEqual(max(sheet.loops), 250)

    def test_a_riser_fed_from_the_roof_never_grows_downwards(self) -> None:
        import loads
        from sheets import mechanical, plumbing

        for size in (mechanical.chw_riser_dn, plumbing.water_riser_dn):
            sizes = [size(index) for index in range(loads.FLOORS)]
            self.assertEqual(sizes, sorted(sizes))

    def _texts(self, name: str) -> list[str]:
        document = self.built[name][1].doc
        return [entity.dxf.text for layout in document.layouts for entity in layout.query("TEXT")]

    def test_a_number_on_two_sheets_is_the_same_number(self) -> None:
        import loads

        # fan duties: the duct layout and the equipment schedule
        fans = {row[0].split()[0]: row[1] for row in self.built["MEP-AC-101-A"][1].tables["FANS"][1:]}
        schedule = " ".join(self._texts("MEP-AC-601-A"))
        for tag in ("EF-1", "EF-3"):
            self.assertIn(fans[tag], schedule, tag)
        # fresh air of one floor on the coordination plan
        floor = [t for t in self._texts("MEP-HV-220-A") if t.startswith("FRESH AIR")]
        self.assertEqual(sum(int(t.split(",")[1].split()[0]) for t in floor), 80)
        # the room holds the board of the elevation, with space at both ends
        self.assertGreaterEqual(self.built["MEP-EL-002-B"][1].board_room_mm, loads.BOARD_MM + 600)

    def test_the_sprinkler_riser_is_with_the_water(self) -> None:
        import building

        x = self.built["MEP-FF-101-B"][1].sprinkler_riser_x
        left, _, right, _ = building.SERVICES_RISER
        self.assertTrue(left < x < right, x)

    def test_every_pump_has_its_standby_beside_it(self) -> None:
        for name in ("MEP-AC-001-B", "MEP-FF-001-A", "MEP-PL-001-B"):
            with self.subTest(name):
                sets = self.built[name][1].pump_sets
                self.assertTrue(sets)
                self.assertTrue(all(len(pumps) >= 2 for pumps in sets))


if __name__ == "__main__":
    unittest.main()
