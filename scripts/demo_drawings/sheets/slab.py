"""STR-SL-301, the podium slab reinforcement with its bar bending schedule.

Counts, cut lengths and weights in the schedule are worked out here from the slab size, the bar
spacing and the lap, so the drawing and the schedule agree.
"""

from __future__ import annotations

import math

import building as b
from cad import Sheet
from frame import Info, frame
from symbols import column

COVER = 40
SLAB = 250
EDGE_X, EDGE_Y = 150, 300  # slab edge beyond the outer grids
LX, LY = b.WIDTH + 2 * EDGE_X, b.DEPTH + 2 * EDGE_Y
INTERIOR = [(b.GX[g], b.GY[r]) for g in "2345" for r in "BC"]


def round25(value: float) -> int:
    return math.ceil(value / 25) * 25


def lapped(run: int, pieces: int, lap: int) -> int:
    return round25((run + (pieces - 1) * lap) / pieces)


ROWS_01 = (LY - 2 * COVER) // 200 + 1
ROWS_02 = (LX - 2 * COVER) // 200 + 1
LEN_01 = lapped(LX - 2 * COVER, 4, 800)
LEN_02 = lapped(LY - 2 * COVER, 2, 600)
# mark, diameter, number, cut length, shape code, A, B, C, where
BARS = (
    ("01", 16, ROWS_01 * 4, LEN_01, "00", LEN_01, 0, 0, "Bottom, outer (B1), along grids A-D"),
    ("02", 12, ROWS_02 * 2, LEN_02, "00", LEN_02, 0, 0, "Bottom, inner (B2), along grids 1-6"),
    ("03", 16, b.DEPTH // 200 + 1, 8000, "00", 8000, 0, 0, "Additional bottom, bay 3-4"),
    ("04", 16, len(INTERIOR) * 17, 3600, "00", 3600, 0, 0, "Top (T1) at internal columns"),
    ("05", 12, len(INTERIOR) * 17, 3000, "00", 3000, 0, 0, "Top (T2) at internal columns"),
    ("06", 16, 16 * 13, 2075, "11", 1800, 300, 0, "Top at edge columns, into the slab"),
    ("07", 12, 2 * (LX // 200) + 2 * (LY // 200), 1725, "21", 800, SLAB - 2 * COVER, 800, "U-bars at all slab edges"),
)


def mass(dia: int, number: int, length: int) -> float:
    return dia * dia / 162.2 * number * length / 1000


NOTES = (
    "1. Concrete grade C40/50. Reinforcement B500B.",
    f"2. Slab thickness {SLAB}. Cover: top, bottom and edges {COVER}.",
    "3. Lap lengths: T16 800, T12 600, unless shown.",
    "4. Stagger laps; no more than half the bars lapped",
    "    at one section.",
    "5. Bar shapes and bending to BS 8666.",
    "6. B1 = bottom outer layer, B2 = bottom inner layer,",
    "    T1 = top outer layer, T2 = top inner layer.",
    "7. Chairs to support top steel, by the contractor,",
    "    at 1000 centres both ways.",
    "8. No opening or core drilling without the engineer.",
    "9. Read with the architectural and MEP drawings.",
)


def build(revision: str) -> tuple[Sheet, Info]:
    sheet = Sheet()
    _plan(sheet)
    _column_detail(sheet)
    _edge_detail(sheet)
    _schedule(sheet)
    info = Info(
        number="STR-SL-301",
        revision=revision,
        title=("PODIUM SLAB", "REINFORCEMENT AND BAR SCHEDULE"),
        originator="RIDGELINE STRUCTURAL ENGINEERS",
        discipline="STRUCTURE",
        scale="1:75 / 1:20 / 1:10",
        date="26 FEB 2026",
        status="ISSUED FOR CONSTRUCTION",
        revisions=(("A", "15 JAN 2026", "Issued for coordination"), ("B", "26 FEB 2026", "Issued for construction")),
        notes=NOTES,
        references=("ARC-GA-101  General arrangement", "STR-RF-501  Roof level framing"),
        drawn="P.D.", checked="H.K.",
    )
    frame(sheet, info)
    return sheet, info


def _range(v, start, end, label_at, label, rotation=0.0):
    """The dimension line across the bars that one representative bar stands for."""
    v.line(start, end, "A-ANNO-DIMS")
    for tip, other in ((start, end), (end, start)):
        dx, dy = other[0] - tip[0], other[1] - tip[1]
        length = math.hypot(dx, dy)
        ux, uy = dx / length, dy / length
        head, half = v.mm(2), v.mm(0.55)
        v.solid([tip, (tip[0] + ux * head - uy * half, tip[1] + uy * head + ux * half),
                 (tip[0] + ux * head + uy * half, tip[1] + uy * head - ux * half)], "A-ANNO-SYMB")
    v.text(label_at, label, 2.0, "BC", rotation)


def _bar(v, a, c, layer="S-RBAR"):
    v.line(a, c, layer)
    for end, other in ((a, c), (c, a)):
        ux = 1 if other[0] > end[0] else (-1 if other[0] < end[0] else 0)
        uy = 1 if other[1] > end[1] else (-1 if other[1] < end[1] else 0)
        v.line(end, (end[0] + (ux - uy) * v.mm(1.2), end[1] + (uy + ux) * v.mm(1.2)), layer)


def _plan(sheet: Sheet) -> None:
    v = sheet.view(75, (25, 240, 652, 342), (19700, 9100))
    b.grids(v)
    v.rect(-EDGE_X, -EDGE_Y, b.WIDTH + EDGE_X, b.DEPTH + EDGE_Y, "S-CONC")
    for x in b.GX.values():
        for y in b.GY.values():
            column(v, (x, y), 300, 600)
    for x0, x1, name in ((14600, 17200, "STAIR 1 VOID"), (17350, 19650, "LIFT 1"), (19850, 22150, "LIFT 2"), (22300, 24900, "STAIR 2 VOID")):
        v.rect(x0, 200, x1, 2900 if name.startswith("LIFT") else 5000, "S-CONC")
        top = 2900 if name.startswith("LIFT") else 5000
        v.line((x0, 200), (x1, top), "A-DETL-THIN")
        v.line((x0, top), (x1, 200), "A-DETL-THIN")
        v.text(((x0 + x1) / 2, 750), name, 1.9, "MC", bold=True)
    # B1: four lapped bars along x, one row standing for all of them
    step = LEN_01 - 800
    for i in range(4):
        x = -EDGE_X + COVER + i * step
        y = 7500 + (i % 2) * 450
        _bar(v, (x, y), (min(x + LEN_01, b.WIDTH + EDGE_X - COVER), y))
        v.text((x + LEN_01 / 2, y + 90), f"T16-01-200 B1  (L = {LEN_01})", 2.0, "BC")
    _range(v, (1500, -EDGE_Y + COVER), (1500, b.DEPTH + EDGE_Y - COVER), (1380, 4000), f"{ROWS_01} No. T16-01 @ 200", 90)
    # B2: two lapped bars along y
    for i, x in enumerate((2950, 3400)):
        y = -EDGE_Y + COVER + i * (LEN_02 - 600)
        _bar(v, (x, y), (x, min(y + LEN_02, b.DEPTH + EDGE_Y - COVER)))
        v.text((x - 90, y + LEN_02 / 2), f"T12-02-200 B2  (L = {LEN_02})", 2.0, "BC", 90)
    _range(v, (-EDGE_X + COVER, 2500), (b.WIDTH + EDGE_X - COVER, 2500), (10500, 2600), f"{ROWS_02} No. T12-02 @ 200")
    # additional bottom steel in the long bay
    _bar(v, (15750, 14800), (23750, 14800))
    v.text((19750, 14900), "T16-03-200 B1 ADDITIONAL (L = 8000)", 2.0, "BC")
    _range(v, (16400, 0), (16400, b.DEPTH), (16280, 10500), f"{b.DEPTH // 200 + 1} No. T16-03 @ 200", 90)
    # top steel over the internal columns
    for x, y in INTERIOR:
        _bar(v, (x - 1800, y + 420), (x + 1800, y + 420), "S-RBAR-TOP")
        _bar(v, (x + 330, y - 1500), (x + 330, y + 1500), "S-RBAR-TOP")
        v.rect(x - 1200, y - 1200, x + 1200, y + 1200, "A-HIDDEN")
        v.text((x - 1150, y + 520), "17 T16-04-150 T1", 1.7, "BL")
        v.text((x + 560, y - 1250), "17 T12-05-150 T2", 1.7, "BL", 90)
    # edge columns and edges
    for x in b.GX.values():
        for y, sign in ((0, 1), (b.DEPTH, -1)):
            _bar(v, (x - 330, y - sign * (EDGE_Y - COVER)), (x - 330, y - sign * (EDGE_Y - COVER) + sign * 1800), "S-RBAR-TOP")
            v.text((x - 420, y + sign * 900), "13 T16-06-150 T", 1.6, "BC", 90)
    for y in (b.GY["B"], b.GY["C"]):
        for x, sign in ((0, 1), (b.WIDTH, -1)):
            _bar(v, (x - sign * (EDGE_X - COVER), y - 420), (x - sign * (EDGE_X - COVER) + sign * 1800, y - 420), "S-RBAR-TOP")
            v.text((x + sign * 900, y - 650), "13 T16-06-150 T", 1.6, "BC")
    v.leader((10800, b.DEPTH + EDGE_Y - COVER), (11600, 16300), ["T12-07-200 U-BARS", "ALL ROUND THE EDGE"], 2.0)
    v.text((28700, 10900), f"SLAB {SLAB} THK", 3.0, "MC", bold=True)
    v.text((28700, 10350), "T.O.C. +3.600", 2.2, "MC")
    v.section_mark((24000, 12000), (26300, 12000), "1", "301", (0, -1))
    sheet.paper.title((40, 230), 1, "PODIUM SLAB REINFORCEMENT PLAN", "1:75", 130)


def _column_detail(sheet: Sheet) -> None:
    v = sheet.view(20, (448, 24, 230, 196), (0, 120))
    for x1, x2 in ((-1900, -150), (150, 1900)):
        v.area(x1, 0, x2, SLAB, "CONC", "A-DETL-PATT")
    v.pline([(-1900, 0), (-150, 0), (-150, -900)], "S-CONC")
    v.pline([(150, -900), (150, 0), (1900, 0)], "S-CONC")
    v.line((-1900, SLAB), (1900, SLAB), "S-CONC")
    v.line((-1800, SLAB - COVER - 8), (1800, SLAB - COVER - 8), "S-RBAR", 70)
    v.line((-1900, COVER + 8), (1900, COVER + 8), "S-RBAR", 70)
    for x in range(-1700, 1800, 150):
        v.dot((x, SLAB - COVER - 22), 7, "S-RBAR")
    for x in range(-1800, 1900, 200):
        v.dot((x, COVER + 22), 6, "S-RBAR")
    for x in (-100, 100):
        v.line((x, -900), (x, SLAB - COVER - 40), "S-RBAR", 70)
        v.line((x, SLAB - COVER - 40), (x + (250 if x > 0 else -250), SLAB - COVER - 40), "S-RBAR", 70)
    for y in (-750, -550, -350, -150):
        v.line((-110, y), (110, y), "S-RBAR", 35)
    v.leader((-900, SLAB - COVER - 8), (-1100, 650), ["T16-04-150 T1"], 2.0, "left")
    v.leader((600, SLAB - COVER - 22), (850, 650), ["T12-05-150 T2"], 2.0)
    v.leader((-600, COVER + 8), (-800, -330), ["T16-01-200 B1"], 2.0, "left")
    v.leader((800, COVER + 22), (950, -330), ["T12-02-200 B2"], 2.0)
    v.leader((100, -550), (500, -650), ["COLUMN 300 x 600", "LINKS T10-200"], 2.0)
    v.dims([0, SLAB], 2150, "y", 1950)
    v.dims([-1800, -150, 150, 1800], 900, "x", 450)
    v.level((1350, SLAB), "+3.600", "", 1.8)
    sheet.paper.title((470, 26), 2, "SECTION 1 AT AN INTERNAL COLUMN", "1:20", 100)


def _edge_detail(sheet: Sheet) -> None:
    v = sheet.view(10, (260, 20, 175, 98), (500, 120))
    v.area(0, 0, 1100, SLAB, "CONC", "A-DETL-PATT")
    v.pline([(1100, 0), (0, 0), (0, SLAB), (1100, SLAB)], "S-CONC")
    v.pline([(850, SLAB - COVER), (COVER, SLAB - COVER), (COVER, COVER), (850, COVER)], "S-RBAR", weight=70)
    for x in range(80, 1100, 200):
        v.dot((x, COVER + 22), 8, "S-RBAR")
        v.dot((x, SLAB - COVER - 18), 8, "S-RBAR")
    v.leader((500, SLAB - COVER), (650, 370), ["T12-07-200 U-BAR"], 2.0)
    v.dims([0, COVER, 850], -90, "x", 0)
    v.dims([0, SLAB], -130, "y", 0)
    sheet.paper.title((275, 24), 3, "SLAB EDGE", "1:10", 60)


def _shape(c, code, x, y):
    if code == "00":
        c.line((x, y), (x + 20, y), "S-RBAR")
    elif code == "11":
        c.pline([(x, y - 1.6), (x, y + 1.6), (x + 20, y + 1.6)], "S-RBAR")
    else:
        c.pline([(x + 20, y + 1.6), (x, y + 1.6), (x, y - 1.6), (x + 20, y - 1.6)], "S-RBAR")


def _schedule(sheet: Sheet) -> None:
    c = sheet.paper
    rows = [("MARK", "BAR", "No.", "LENGTH", "CODE", "A", "B", "C", "SHAPE", "kg", "LOCATION")]
    total = 0.0
    for mark, dia, number, length, code, a, bb, cc, where in BARS:
        kg = mass(dia, number, length)
        total += kg
        rows.append((mark, f"T{dia}", str(number), str(length), code, str(a), str(bb or "-"), str(cc or "-"), "", f"{kg:,.0f}", where))
    rows.append(("", "", "", "", "", "", "", "", "TOTAL", f"{total:,.0f}", ""))
    widths = (12, 11, 14, 17, 12, 15, 12, 12, 26, 18, 66)
    c.table((28, 205), widths, rows, row_h=8, size=2.1, title="BAR BENDING SCHEDULE - PODIUM SLAB, LEVEL 1")
    x = 28 + sum(widths[:8]) + 3
    for index, bar in enumerate(BARS, start=1):
        _shape(c, bar[4], x, 205 - index * 8 - 4)
    c.text((28, 122), f"Weights at d²/162.2 kg per metre. Total {total / 1000:.1f} t. Contractor to verify before cutting.", 2.0)
