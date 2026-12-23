"""Makes the example sheets again: `python3 scripts/demo_drawings/generate.py [name ...]`.

Needs ezdxf and reportlab (requirements.txt here) and the Liberation fonts. The output is the same
byte for byte on every run, so a change to a sheet shows as a change to its files.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from plot import FONT_DIR, plot
from sheets import SHEETS

OUT = Path(__file__).resolve().parents[2] / "apps/api/demo-files/drawings"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("names", nargs="*", help="file names to make, all by default")
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--fonts", type=Path, default=FONT_DIR)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    manifest = []
    for name, build, revision, seed in SHEETS:
        sheet, info = build(revision)
        manifest.append({
            "file": f"{name}.pdf", "cad": f"{name}.dxf", "number": info.number,
            "revision": info.revision, "title": seed["title"], **{k: v for k, v in seed.items() if k != "title"},
        })
        if args.names and name not in args.names:
            continue
        sheet.save(args.out / f"{name}.dxf")
        plot(args.out / f"{name}.dxf", args.out / f"{name}.pdf",
             f"{info.number} rev {info.revision} - {seed['title']}", args.fonts)
        print(name)
    (args.out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
