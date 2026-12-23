"""STR-RF-501, the roof framing: beams, plant plinths and the parapet."""

from __future__ import annotations

import building as b
from cad import Sheet
from frame import Info, frame
from symbols import column

NOTES = (
    "1. Concrete grade C40/50. Reinforcement B500B.",
    "2. Roof slab 200 thick, falls in screed, not in concrete.",
    "3. Cover: 40 to external faces, 30 internal.",
    "4. Plinths cast on the slab with dowels, before the",
    "    waterproofing.",
    "5. Parapet 1200 above the finished roof.",
    "6. No plant other than shown without the engineer.",
    "7. Read with the architectural and MEP drawings.",
)
# mark: (width, depth, top bars, bottom bars, links)
BEAMS = {
    "RB1": (300, 600, "4T16", "4T20", "T10-200"),
    "RB2": (300, 700, "5T20", "5T25", "T10-150"),
    "RB3": (200, 600, "3T16", "3T16", "T10-200"),
}
PLINTHS = (("PL1", 2600, 2200, 6000, 2600), ("PL2", 8400, 2200, 6000, 2600), ("PL3", 27000, 2200, 9000, 2600))


def build(revision: str) -> tuple[Sheet, Info]:
    sheet = Sheet()
    _plan(sheet)
    _parapet(sheet)
    _schedules(sheet)
    info = Info(
        number="STR-RF-501",
        revision=revision,
        title=("ROOF LEVEL FRAMING",),
        originator="RIDGELINE STRUCTURAL ENGINEERS",
        discipline="STRUCTURE",
        scale="1:75 / 1:10",
        date="06 JUN 2026",
        status="ISSUED FOR CONSTRUCTION",
        revisions=(("A", "06 JUN 2026", "Issued for construction"),),
        notes=NOTES,
        references=("STR-SL-301  Podium slab reinforcement", "ARC-GA-101  General arrangement"),
        drawn="P.D.", checked="H.K.",
    )
    frame(sheet, info)
    return sheet, info


def build_shop(revision: str) -> tuple[Sheet, Info]:
    """STR-SD-101, the contractor's plinth and parapet reinforcement (submittal sub-010).

    It laps the parapet bars 300, which the structural notes do not allow: the comment of the
    seed, "lap lengths do not match the structural notes".
    """
    sheet = Sheet()
    _plan(sheet, "101")
    _parapet(sheet)
    _schedules(sheet)
    sheet.paper.table((28, 100), (20, 46, 30, 60), [
        ("MARK", "BAR", "LAP", "WHERE"),
        ("P1", "T12-200 U-bar", "300", "Parapet to slab"),
        ("P2", "T12-200 both ways", "300", "Plinths"),
    ], row_h=7, size=2.2, title="LAP SCHEDULE")
    info = Info(
        number="STR-SD-101",
        revision=revision,
        title=("ROOF PLANT PLINTH AND", "PARAPET REINFORCEMENT"),
        originator="IRONBARK CONTRACTING LLC",
        discipline="STRUCTURE",
        scale="1:75 / 1:10",
        date="23 NOV 2026",
        status="SHOP DRAWING",
        revisions=(
            ("A", "26 OCT 2026", "Issued for review"),
            ("B", "09 NOV 2026", "Plinth sizes revised"),
            ("C", "23 NOV 2026", "Pump set plinth lengthened"),
        ),
        notes=NOTES[:6] + ("6. Lap lengths: T12 600, unless shown.",),
        references=("STR-RF-501  Roof level framing",),
        drawn="R.K.", checked="M.S.",
    )
    frame(sheet, info)
    return sheet, info


def _plan(sheet: Sheet, ref: str = "501") -> None:
    v = sheet.view(75, (25, 240, 652, 342), (19700, 9100))
    b.grids(v)
    v.rect(-150, -300, b.WIDTH + 150, b.DEPTH + 300, "S-CONC")
    v.rect(50, -100, b.WIDTH - 50, b.DEPTH + 100, "S-CONC", 25)
    xs, ys = list(b.GX.values()), list(b.GY.values())
    for y in ys:  # beams along the letters
        for x0, x1 in zip(xs, xs[1:]):
            mark = "RB2" if x1 - x0 > 8000 else "RB1"
            for edge in (-150, 150):
                v.line((x0 + 150, y + edge), (x1 - 150, y + edge), "S-CONC-HIDN")
            v.text(((x0 + x1) / 2, y - 420 if y == b.DEPTH else y + 230), f"{mark} {BEAMS[mark][0]}x{BEAMS[mark][1]}", 1.9, "BC")
    for x in xs:
        for y0, y1 in zip(ys, ys[1:]):
            for edge in (-100, 100):
                v.line((x + edge, y0 + 300), (x + edge, y1 - 300), "S-CONC-HIDN")
            v.text((x - 190, (y0 + y1) / 2), "RB3 200x600", 1.7, "BC", 90)
    for x in xs:
        for y in ys:
            column(v, (x, y), 300, 600)
            v.text((x + 250, y - 520), "C1", 1.6, "ML")
    for mark, x, y, w, h in PLINTHS:
        v.rect(x, y, x + w, y + h, "S-CONC")
        v.area(x, y, x + w, y + h, "CONC", "A-DETL-PATT")
        v.text((x + w * 0.35, y + h + 250), f"{mark}  {w} x {h} x 300 HIGH", 2.0, "BC")
    v.text((10800, 1500), "CHILLED WATER PLANT AREA", 2.4, "BC", bold=True)
    for x in (3600, 10800, 28700, 35900):
        v.text((x, 9100), "200 SLAB", 2.4, "MC", bold=True)
        v.text((x, 8600), "SSL +39.600", 1.9, "MC")
    for x in (900, 38600):  # rainwater outlets with falls
        for y in (900, 16900):
            v.circle((x, y), 150, "A-ANNO-SYMB")
            v.text((x + (350 if x < 1000 else -350), y), "RWO", 1.6, "ML" if x < 1000 else "MR")
    v.section_mark((17500, 18200), (17500, 15800), "1", ref, (1, 0))
    sheet.paper.title((40, 230), 1, "ROOF FRAMING PLAN", "1:75", 90)


def _parapet(sheet: Sheet) -> None:
    v = sheet.view(10, (440, 20, 238, 215), (300, 600))
    v.area(0, 0, 1100, 200, "CONC", "A-DETL-PATT")
    v.area(0, -400, 300, 0, "CONC", "A-DETL-PATT")
    v.area(0, 200, 150, 1520, "CONC", "A-DETL-PATT")
    v.pline([(1100, 200), (150, 200), (150, 1520), (0, 1520), (0, -400), (300, -400), (300, 0), (1100, 0)], "S-CONC")
    v.pline([(50, -300), (50, 1470), (110, 1470), (110, 80), (700, 80)], "S-RBAR", weight=70)
    v.pline([(1050, 160), (60, 160), (60, -300)], "S-RBAR", weight=50)
    for y in range(350, 1470, 200):
        v.dot((68, y), 8, "S-RBAR")
    v.pline([(1100, 260), (210, 260), (150, 320), (150, 560)], "A-DETL", weight=70)
    v.line((200, 320), (1100, 320), "A-DETL-THIN")
    v.rect(-30, 1520, 180, 1560, "A-DETL", 35)
    for tip, elbow, text in (
        ((60, 1540), (300, 1600), ["ALUMINIUM COPING"]),
        ((110, 1100), (330, 1150), ["T12-200 U-BARS"]),
        ((68, 750), (330, 800), ["T10-200 HORIZONTAL"]),
        ((150, 480), (330, 560), ["WATERPROOFING TURNED UP 300"]),
        ((700, 290), (800, 500), ["INSULATION AND SCREED TO FALLS"]),
        ((600, 80), (650, -200), ["200 RC SLAB"]),
    ):
        v.leader(tip, elbow, text, 1.9)
    v.dims([0, 150], -460, "x", -410)
    v.dims([200, 320, 1520], -150, "y", 0)
    sheet.paper.title((320, 24), 1, "SECTION 1 - PARAPET", "1:10", 80)


def _schedules(sheet: Sheet) -> None:
    c = sheet.paper
    rows = [("MARK", "WIDTH", "DEPTH", "TOP", "BOTTOM", "LINKS")]
    rows += [(mark, str(w), str(d), top, bottom, links) for mark, (w, d, top, bottom, links) in BEAMS.items()]
    c.table((28, 205), (20, 22, 22, 24, 24, 28), rows, row_h=7, size=2.2, title="BEAM SCHEDULE")
    c.table((28, 150), (20, 40, 40, 40), [
        ("MARK", "SECTION", "VERTICAL", "LINKS"),
        ("C1", "300 x 600", "10T20", "T10-200"),
    ], row_h=7, size=2.2, title="COLUMN SCHEDULE")
    rows = [("MARK", "SIZE", "REINFORCEMENT", "CARRIES")]
    for (mark, _, _, w, h), load in zip(PLINTHS, ("Chiller 1", "Chiller 2", "Pump set")):
        rows.append((mark, f"{w} x {h} x 300", "T12-200 both ways, T12 dowels at 400", load))
    c.table((200, 205), (16, 40, 80, 30), rows, row_h=7, size=2.2, title="PLINTH SCHEDULE")
