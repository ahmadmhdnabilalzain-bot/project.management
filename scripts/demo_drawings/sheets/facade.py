"""ARC-LH-401, the facade unit types and how a unit is fixed to the slab."""

from __future__ import annotations

from cad import Sheet
from frame import Info, frame

NOTES = (
    "1. Unitised aluminium curtain wall, thermally broken.",
    "2. Glass: 6 heat strengthened low-e + 16 argon + 6.",
    "3. Spandrel: shadow box with 100 mineral wool.",
    "4. Brackets: aluminium 6005A-T6 on a cast-in channel.",
    "    Isolate from steel with nylon pads.",
    "5. Three-way adjustment: +/- 25 in plan, +/- 20 level.",
    "6. Fire stop at every slab edge, 120 minutes.",
    "7. Fixings to be proven by calculation and pull-out test.",
    "8. Performance mock-up before production: air, water",
    "    and structure.",
    "9. Civil defence approved cladding materials only.",
)
# type: (width, mullion positions, operable light (x1, x2) or None, description, number per floor)
TYPES = (
    ("FT-A", 2400, (1200,), (1200, 2400), "Living room, top hung vent", 8),
    ("FT-B", 1800, (900,), None, "Bedroom, fixed", 8),
    ("FT-C", 1500, (), None, "Stair and lobby, obscured", 2),
)
FLOOR = 3600


def build(revision: str) -> tuple[Sheet, Info]:
    sheet = Sheet()
    _elevations(sheet)
    _slab_detail(sheet)
    _jamb_detail(sheet)
    _schedules(sheet)
    info = Info(
        number="ARC-LH-401",
        revision=revision,
        title=("FACADE UNIT TYPES", "AND FIXINGS"),
        originator="ALDER AND FINCH ARCHITECTS",
        discipline="ARCHITECTURE",
        scale="1:25 / 1:5 / 1:2",
        date="03 NOV 2026",
        status="DETAILED DESIGN",
        revisions=(("A", "17 JUL 2026", "Issued for tender of the facade"), ("B", "03 NOV 2026", "Bracket and fire stop detail revised")),
        notes=NOTES,
        references=("ARC-GA-101  General arrangement",),
        drawn="J.T.", checked="A.N.",
    )
    frame(sheet, info)
    return sheet, info


def _elevations(sheet: Sheet) -> None:
    v = sheet.view(25, (22, 270, 420, 310), (4600, 1750))
    x = 0
    for name, width, mullions, vent, text, _ in TYPES:
        v.rect(x, 0, x + width, FLOOR, "A-GLAZ", 50)
        for y in (900, 2400 if name == "FT-B" else 3000):  # sill and head of the glass
            v.line((x, y), (x + width, y), "A-GLAZ", 35)
            v.line((x, y + 60), (x + width, y + 60), "A-GLAZ", 13)
        for mx in mullions:
            v.line((x + mx - 30, 0), (x + mx - 30, FLOOR), "A-GLAZ")
            v.line((x + mx + 30, 0), (x + mx + 30, FLOOR), "A-GLAZ")
        if vent:
            a, c = vent
            v.rect(x + a + 90, 1020, x + c - 90, 2940, "A-GLAZ")
            v.line((x + a + 90, 1020), (x + (a + c) / 2, 2940), "A-DOOR-SWING")
            v.line((x + (a + c) / 2, 2940), (x + c - 90, 1020), "A-DOOR-SWING")
        for dx in range(250, width - 200, 700):  # glass marks
            v.line((x + dx, 2250), (x + dx + 250, 2600), "A-DETL-THIN")
            v.line((x + dx + 90, 2200), (x + dx + 250, 2420), "A-DETL-THIN")
        v.area(x, 60, x + width, 250, "INSUL", "A-DETL-PATT")
        v.line((x, 250), (x + width, 250), "A-HIDDEN")
        v.text((x + width / 4, 560), "SPANDREL", 1.9, "MC")
        v.tag((x + width / 4, 1600), name, "box", 3.0)
        v.text((x + width / 2, -850), f"{name}: {text}", 2.0, "MC", bold=True)
        if name == "FT-B":
            v.dims([0, 900, 2400, 3600], x - 420, "y", x)
        points = [x] + [x + m for m in mullions] + [x + width]
        v.dims(points, -250, "x", 0)
        v.dims([x, x + width], -520, "x", 0)
        x += width + 1200
    v.dims([0, 900, 3000, 3600], -420, "y", 0)
    v.line((-700, 0), (x - 600, 0), "A-HIDDEN")
    v.line((-700, FLOOR), (x - 600, FLOOR), "A-HIDDEN")
    v.level((x - 800, 0), "", "SSL", 1.9)
    v.level((x - 800, FLOOR), "", "SSL + 3600", 1.9)
    v.section_mark((2320, 3900), (2320, -800), "D", "401", (-1, 0))
    sheet.paper.title((40, 278), 1, "UNIT TYPES - ELEVATIONS FROM OUTSIDE", "1:25", 140)


def _slab_detail(sheet: Sheet) -> None:
    """The bracket at the slab edge, with the fire stop."""
    v = sheet.view(5, (450, 270, 228, 310), (-40, 0))
    v.area(0, -250, 520, 0, "CONC", "A-DETL-PATT")
    v.pline([(520, 0), (0, 0), (0, -250), (520, -250)], "S-CONC")
    v.rect(120, -38, 300, 0, "S-STEL", 35)  # cast-in channel
    v.rect(200, -38, 225, 22, "S-STEL", 25)  # T-bolt
    v.pline([(300, 0), (300, 12), (-95, 12), (-95, -150), (-83, -150), (-83, 0), (300, 0)], "S-STEL", True)
    v.rect(120, -250 - 0, 120, -250, "S-STEL")
    # mullion, glass, transom
    v.rect(-245, -420, -95, 620, "A-DETL", 35)
    v.rect(-245, -420, -225, 620, "A-DETL-THIN")
    for x in (-300, -272):
        v.rect(x, 40, x + 6, 620, "A-GLAZ")
        v.rect(x, -420, x + 6, -30, "A-GLAZ")
    v.rect(-300, -30, -245, 40, "A-DETL", 35)
    v.area(-245, -400, -180, -40, "INSUL", "A-DETL-PATT")
    v.area(-83, -250, 0, -100, "INSUL", "A-DETL-PATT")
    v.rect(-83, -250, 0, -100, "A-DETL")
    v.line((-83, -100), (0, -100), "A-HIDDEN", 50)
    v.rect(0, 0, 520, 75, "A-DETL-THIN")  # floor build-up
    v.area(0, 0, 520, 75, "SCREED", "A-DETL-PATT")
    for tip, elbow, text in (
        ((-297, 380), (-60, 520), ["6 + 16 + 6 LOW-E UNIT"]),
        ((-170, 260), (-40, 330), ["ALUMINIUM MULLION", "150 x 65"]),
        ((212, 22), (250, 180), ["M16 T-BOLT, TORQUE 120 Nm"]),
        ((270, 8), (340, 120), ["12 BRACKET, SLOTTED"]),
        ((260, -30), (300, -420), ["CAST-IN CHANNEL", "AT 120 FROM EDGE"]),
        ((-40, -175), (30, -470), ["FIRE STOP 120 MIN,", "MINERAL WOOL AND SEALANT"]),
    ):
        v.leader(tip, elbow, text, 1.9)
    v.dims([-95, 0, 120, 300], -330, "x", -260)
    v.dims([-250, 0], 560, "y", 520)
    v.level((400, 75), "", "FFL", 1.9)
    sheet.paper.title((470, 278), "D", "BRACKET AT THE SLAB EDGE", "1:5", 120)


def _jamb_detail(sheet: Sheet) -> None:
    """Plan through the joint between two units."""
    v = sheet.view(2, (380, 40, 298, 200), (0, 10))
    for side in (-1, 1):
        a = side * 4
        outer = side * 34
        v.pline([(a, -90), (outer, -90), (outer, 60), (a, 60), (a, -90)], "A-DETL", True, 35)
        v.rect(min(a + side * 3, outer - side * 3), -87, max(a + side * 3, outer - side * 3), 57, "A-DETL-THIN")
        for y in (60, 82):
            v.rect(min(side * 34, side * 135), y, max(side * 34, side * 135), y + 6, "A-GLAZ")
        v.area(min(side * 34, side * 46), 66, max(side * 34, side * 46), 82, "SCREED", "A-DETL-PATT")
        v.rect(min(side * 34, side * 60), 46, max(side * 34, side * 60), 60, "A-DETL")
    for y in (-60, -10, 45):
        v.circle((0, y), 5, "A-DETL")
    for tip, elbow, text in (
        ((70, 85), (95, 112), ["GLASS UNIT, STRUCTURALLY BONDED"]),
        ((40, 74), (95, 40), ["WARM EDGE SPACER"]),
        ((0, 45), (95, 15), ["EPDM GASKETS, 3 LINES"]),
        ((22, -40), (95, -40), ["SPLIT MULLION, ONE HALF", "ON EACH UNIT"]),
    ):
        v.leader(tip, elbow, text, 1.9)
    v.dims([-34, -4, 4, 34], -105, "x", -92)
    v.dims([-90, 60, 88], -160, "y", -135)
    sheet.paper.title((400, 30), 2, "JOINT BETWEEN UNITS - PLAN", "1:2", 120)


def _schedules(sheet: Sheet) -> None:
    c = sheet.paper
    rows = [("TYPE", "SIZE W x H", "LOCATION", "PER FLOOR", "L1 TO L10")]
    for name, width, _, _, text, count in TYPES:
        rows.append((name, f"{width} x {FLOOR}", text, str(count), str(count * 10)))
    c.table((28, 215), (18, 34, 70, 24, 24), rows, row_h=7, size=2.2, title="UNIT SCHEDULE")
    c.table((28, 160), (46, 124), [
        ("ITEM", "REQUIREMENT"),
        ("Design wind pressure", "To the structural engineer's calculation for this site"),
        ("Thermal transmittance", "To the energy model of the building"),
        ("Deflection of mullion", "Span / 175, not more than 19"),
        ("Water tightness", "No leak at the test pressure of the mock-up"),
    ], row_h=7, size=2.1, title="PERFORMANCE")
