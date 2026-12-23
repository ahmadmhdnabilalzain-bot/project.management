"""What the DWG check says was lost between the DWG and the DXF made from it."""
import sys
import unittest
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

from check_dwg import lost_objects  # noqa: E402


class LostObjects(unittest.TestCase):
    def test_names_what_is_in_the_dwg_and_not_in_the_dxf(self):
        dwg = Counter({"LINE": 5, "HELIX": 1, "UNKNOWN_ENT": 25})
        self.assertEqual(lost_objects(dwg, Counter({"LINE": 4})), {"LINE": 1, "HELIX": 1, "UNKNOWN_ENT": 25})

    def test_nothing_is_lost_where_the_two_formats_only_name_things_differently(self):
        dwg = Counter({"DIMENSION_LINEAR": 2, "DIMENSION_ANG2LN": 1, "POLYLINE_2D": 1, "POLYLINE_MESH": 1, "TABLE": 1})
        dxf = Counter({"DIMENSION": 3, "POLYLINE": 2, "ACAD_TABLE": 1})
        self.assertEqual(lost_objects(dwg, dxf), {})

    def test_the_parts_a_container_is_written_with_are_not_counted(self):
        dwg = Counter({"BLOCK": 3, "ENDBLK": 3, "SEQEND": 2, "VERTEX_2D": 40, "ATTRIB": 4})
        self.assertEqual(lost_objects(dwg, Counter()), {})


if __name__ == "__main__":
    unittest.main()
