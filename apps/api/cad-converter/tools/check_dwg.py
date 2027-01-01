"""Says how well real DWG drawings survive LibreDWG and our converter, before anything is built on it.

    .venv/bin/python tools/check_dwg.py LIBREDWG_PROGRAMS DRAWINGS OUTPUT

`LIBREDWG_PROGRAMS` holds `dwg2dxf` and `dwgread`. Each `.dwg` under `DRAWINGS` is made into a PDF
in `OUTPUT`, to be compared by eye with the drawing in the program it was drawn in. For each, it
says what the DWG holds that the DXF does not, which nothing else would tell.

This is not part of the product. LibreDWG has had memory faults and reads the file with your
rights: run it on drawings you trust, on a machine that holds nothing else of value.
"""
import json
import re
import resource
import subprocess
import sys
from collections import Counter
from pathlib import Path

import ezdxf

HERE = Path(__file__).resolve().parents[1]
FONTS = HERE.parents[2] / "packages" / "doc-templates" / "fonts"
TIMEOUT = 120
MEMORY = 2 * 1024**3
REFUSALS = {2: "the DXF cannot be read", 3: "nothing to draw", 4: "too large"}
# Written as part of what holds them, and counted with it.
PARTS = ("BLOCK", "ENDBLK", "SEQEND", "ATTRIB", "LAYOUTPRINTCONFIG")


def _name_in_dxf(name: str) -> str:
    """DXF has one name for every kind of dimension but the arc one, and for every polyline."""
    for family in ("DIMENSION", "POLYLINE"):
        if name.startswith(family + "_"):
            return family
    return "ACAD_TABLE" if name == "TABLE" else name


def lost_objects(dwg: Counter, dxf: Counter) -> dict[str, int]:
    wanted: Counter = Counter()
    for name, count in dwg.items():
        if name not in PARTS and not name.startswith("VERTEX_"):
            wanted[_name_in_dxf(name)] += count
    return dict(wanted - dxf)


def _limit() -> None:
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY, MEMORY))


def _run(command: list, folder: Path) -> subprocess.CompletedProcess | None:
    """`None`: it did not end in time."""
    try:
        return subprocess.run(
            [str(part) for part in command],
            capture_output=True,
            timeout=TIMEOUT,
            preexec_fn=_limit,
            cwd=folder,
            env={"PATH": "/usr/bin:/bin", "HOME": str(folder), "MPLCONFIGDIR": str(folder)},
        )
    except subprocess.TimeoutExpired:
        return None


def check(programs: Path, drawing: Path, folder: Path) -> str:
    """One line about one drawing; it starts with `ok` when nothing was lost."""
    folder.mkdir(parents=True, exist_ok=True)
    dxf, pdf, report = folder / "out.dxf", folder / "out.pdf", folder / "report.json"
    made = _run([programs / "dwg2dxf", "-y", "-o", dxf, drawing], folder)
    if made is None or made.returncode < 0 or not dxf.exists():
        return "FAILED: LibreDWG could not make a DXF"
    converted = _run(
        [sys.executable, "-E", "-s", "-B", HERE / "convert_dxf.py", dxf, pdf, report, FONTS], folder
    )
    if converted is None or converted.returncode != 0:
        reason = "it did not end" if converted is None else REFUSALS.get(converted.returncode, "a fault")
        return f"FAILED: no PDF, {reason}"
    listed = _run([programs / "dwgread", "-O", "JSON", drawing], folder)
    try:
        # LibreDWG writes numbers that JSON does not have.
        text = re.sub(r"\b-?(nan|inf)\b", "0", listed.stdout.decode("utf-8", "replace"))
        held = Counter(item["entity"] for item in json.loads(text)["OBJECTS"] if "entity" in item)
        found = Counter(entity.dxftype() for entity in ezdxf.readfile(dxf).entitydb.values())
    except Exception as error:  # whatever an unreadable listing raises
        return f"UNKNOWN: a PDF, but what it lacks could not be listed ({type(error).__name__})"
    lost = lost_objects(held, found)
    problems = json.loads(report.read_text(encoding="utf-8"))["problems"]
    said = ", ".join(f"{p['kind']} {p['name']} x{p['count']}" for p in problems)
    missing = ", ".join(f"{name} x{count}" for name, count in sorted(lost.items()))
    start = f"LOST: {missing}" if lost else "ok"
    return f"{start} | {said}" if said else start


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(__doc__)
        return 2
    programs, drawings, output = (Path(part).resolve() for part in argv)
    files = sorted(path for path in drawings.rglob("*") if path.suffix.lower() == ".dwg")
    results: Counter = Counter()
    for number, drawing in enumerate(files, start=1):
        line = check(programs, drawing, output / f"{number:04d}")
        results[line.split(" ")[0].rstrip(":")] += 1
        print(f"{number:04d} {drawing.relative_to(drawings)}: {line}")
    print(f"{len(files)} drawings: {dict(results)}")
    return 0 if files and set(results) == {"ok"} else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
