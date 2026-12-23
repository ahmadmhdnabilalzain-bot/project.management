"""Two runs of the demo sheet script give the same bytes.

Skipped where ezdxf, reportlab or the Liberation fonts are not installed: they are not part of
requirements-dev.txt, because the sheets are drawn by hand and committed.
"""

from __future__ import annotations

import importlib.util
import subprocess
import sys
import tempfile
import unittest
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


if __name__ == "__main__":
    unittest.main()
