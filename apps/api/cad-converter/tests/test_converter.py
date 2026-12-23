import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from shaping import JOINED_SPACE, has_arabic, visual_runs  # noqa: E402

HERE = Path(__file__).resolve().parents[1]


def shown(text: str) -> list[str]:
    return [run for run, _ in visual_runs(text)]


class Runs(unittest.TestCase):
    def test_latin_stays_one_run(self):
        self.assertEqual(shown("Plant room"), ["Plant room"])
        self.assertFalse(has_arabic("Plant room"))

    def test_arabic_is_one_run_for_the_font_to_shape(self):
        self.assertEqual(visual_runs("غرفة المعدات"), [("غرفة المعدات", True)])

    def test_digits_of_an_arabic_line_go_to_the_left_unreversed(self):
        self.assertEqual(shown("مخطط 24"), ["24", " ", "مخطط"])

    def test_a_joined_space_keeps_a_line_together(self):
        self.assertEqual(len(visual_runs(f"غرفة{JOINED_SPACE}المعدات")), 1)


if __name__ == "__main__":
    unittest.main()
