"""ARC-GA-101, the general arrangement of the typical floor."""

from __future__ import annotations

import building as b
from cad import Sheet
from frame import Info, frame
from symbols import door

NOTES = (
    "1. All dimensions are in millimetres, levels in metres DMD.",
    "2. Do not scale from this drawing.",
    "3. External walls: 200 insulated blockwork with render.",
    "4. Party and corridor walls: 200 / 150 solid blockwork.",
    "5. Internal partitions: 100 solid blockwork, plastered.",
    "6. Corridor clear width 1800. Entrance doors 1000 leaf.",
    "7. Door clear widths to Dubai Building Code table B.7.",
    "8. Level 5 only: the core toilets serve the residents'",
    "    amenity rooms. See ARC-SD-501.",
    "9. Read with the structural and MEP drawings.",
)


def build(revision: str) -> tuple[Sheet, Info]:
    sheet = Sheet()
    v = sheet.view(75, (25, 266, 652, 316), (19700, 9100))
    b.grids(v)
    b.plate(v)
    b.unit_labels(v, "5")
    v.room((10000, 9050), "CORRIDOR", "C-01", 70.7, 2.2)
    v.spot_level((15600, 8950), "FFL +18.000")
    v.section_mark((27900, 19300), (27900, -1100), "B", "101", (1, 0))
    for y in (-900, b.DEPTH + 700):
        v.tag((b.BAYS[0] + 1900, y), "WL", "box", 1.7)
        v.tag((b.BAYS[0] + 5400, y), "WB", "box", 1.7)
    v.tag((15950, -900), "WS", "box", 1.7)
    v.line((24000, 9900), (24000, 9450), "A-ANNO-SYMB", 13)
    v.tag((24000, 9450), "W2", "hex", 1.6)
    sheet.paper.title((40, 258), 1, "TYPICAL FLOOR PLAN - LEVELS 2 TO 9 (L1 AND L10 ALIKE)", "1:75", 120)
    _unit(sheet)
    _schedules(sheet)
    _levels(sheet)
    info = Info(
        number="ARC-GA-101",
        revision=revision,
        title=("GENERAL ARRANGEMENT", "TYPICAL FLOOR, L2 TO L9"),
        originator="ALDER AND FINCH ARCHITECTS",
        discipline="ARCHITECTURE",
        scale="1:75 / 1:50 / 1:300",
        date="24 OCT 2026",
        status="ISSUED FOR CONSTRUCTION",
        revisions=(
            ("A", "12 NOV 2025", "Issued for tender"),
            ("B", "03 FEB 2026", "Issued for construction"),
            ("C", "24 OCT 2026", "Corridor doors and core toilets coordinated"),
        ),
        notes=NOTES,
        references=("ARC-SD-501  Level 5 toilet core", "ARC-RCP-210 Reflected ceiling plan", "ARC-LH-401  Facade unit types"),
        drawn="J.T.", checked="A.N.",
    )
    frame(sheet, info)
    return sheet, info


def _unit(sheet: Sheet) -> None:
    """One apartment at 1:50 with its setting-out dimensions."""
    depth = b.DEPTH - b.CORRIDOR[1]
    v = sheet.view(50, (22, 22, 196, 214), (3600, 4200))
    for a, c in ((-100, 0), (7200, 7300)):
        v.area(a, -150, c, depth + 100, "BLOCK")
        v.rect(a, -150, c, depth + 100, "A-WALL")
    for x1, x2 in ((0, 2900), (3900, 7200)):
        v.area(x1, -150, x2, 0, "BLOCK")
        v.rect(x1, -150, x2, 0, "A-WALL")
    start = 0
    for a, c in ((700, 3100), (4500, 6300)):
        v.area(start, depth - 100, a, depth + 100, "BLOCK")
        v.rect(start, depth - 100, a, depth + 100, "A-WALL")
        for y in (depth - 40, depth, depth + 40):
            v.line((a, y), (c, y), "A-GLAZ")
        start = c
    v.area(start, depth - 100, 7200, depth + 100, "BLOCK")
    v.rect(start, depth - 100, 7200, depth + 100, "A-WALL")
    door(v, (2900, 0), 1000, 0, 90)
    b.apartment_fitout(v, 0, 0, 1, depth)
    v.room((1900, 5100), "LIVING / DINING", "1B (NORTH)", 17.0, 2.4)
    v.room((5500, 4700), "BEDROOM", "", 13.6, 2.4)
    v.text((5900, 1550), "BATH", 2.0, "MC", bold=True)
    v.text((1700, 1500), "KITCHEN", 2.0, "MC", bold=True)
    v.dims([0, 3600, 3700, 7200], depth + 700, "x", depth + 450)
    v.dims([0, 700, 3100, 4500, 6300, 7200], depth + 350, "x", depth + 100)
    v.dims([0, 2500, depth - 4300, depth - 4200, depth], 7750, "y", 7350)
    sheet.paper.title((34, 16), 2, "TYPICAL APARTMENT", "1:50", 70)


def _levels(sheet: Sheet) -> None:
    """A diagrammatic section through the tower: every floor with its level."""
    v = sheet.view(300, (588, 24, 88, 186), (11500, 18600))
    names = ["GF"] + [f"L{i}" for i in range(1, 11)] + ["ROOF"]
    v.rect(0, -3600, b.DEPTH, 0, "A-HIDDEN")
    v.line((-2500, 0), (b.DEPTH + 800, 0), "A-WALL")
    for index, name in enumerate(names):
        level = index * 3600
        v.rect(0, level - 250, b.DEPTH, level, "S-CONC", 25)
        v.line((b.DEPTH, level), (b.DEPTH + 1500, level), "A-ANNO-SYMB")
        v.text((b.DEPTH + 1800, level), f"{name} +{level / 1000:.3f}", 1.7, bold=name == "L5")
    for x in (0, b.DEPTH):
        v.line((x, -3600), (x, 39600), "A-WALL")
    v.text((b.DEPTH / 2, -1900), "BASEMENT -3.600", 1.7, "MC")
    v.text((b.DEPTH / 2, 19600), "TYPICAL", 2.0, "MC", bold=True)
    v.rect(0, 39600, b.DEPTH, 40700, "A-DETL")
    sheet.paper.title((500, 34), "B", "SECTION B-B, LEVELS", "1:300", 80)


def _schedules(sheet: Sheet) -> None:
    c = sheet.paper
    c.table((235, 228), (12, 58, 26, 22, 68), [
        ("TAG", "DOOR", "LEAF", "QTY", "FIRE RATING"),
        ("DE", "Apartment entrance", "1000 x 2100", "8", "60 min, self closing"),
        ("DB", "Bedroom", "900 x 2100", "8", "-"),
        ("DT", "Bathroom", "800 x 2100", "8", "-"),
        ("DS", "Stair", "1100 x 2100", "2", "90 min, self closing"),
    ], title="DOOR SCHEDULE, PER FLOOR")
    c.table((235, 182), (12, 58, 26, 22, 68), [
        ("TAG", "WINDOW", "SIZE", "QTY", "GLAZING"),
        ("WL", "Living room", "2400 x 2100", "8", "Double glazed, low-e"),
        ("WB", "Bedroom", "1800 x 1500", "8", "Double glazed, low-e"),
        ("WS", "Stair", "1500 x 2100", "2", "Obscured, low-e"),
    ], title="WINDOW SCHEDULE, PER FLOOR")
    c.table((450, 228), (20, 62, 30, 30), [
        ("UNIT", "TYPE", "NET m²", "BALCONY"),
        ("01-04", "Type 1A, one bedroom, south", "54.9", "-"),
        ("05-08", "Type 1B, one bedroom, north", "53.2", "-"),
        ("LB-01", "Lift lobby", "26.0", "-"),
        ("C-01", "Corridor", "70.7", "-"),
    ], title="AREA SCHEDULE")
    c.table((235, 130), (12, 130, 44), [
        ("TYPE", "WALL BUILD-UP", "FIRE / SOUND"),
        ("W1", "Render, 200 insulated blockwork, plaster", "120 min / -"),
        ("W2", "Plaster, 200 solid blockwork, plaster", "90 min / 50 dB"),
        ("W3", "Plaster, 100 solid blockwork, plaster", "- / 40 dB"),
    ], title="WALL TYPES")
    c.text((450, 172), "LEGEND", 2.8, bold=True)
    for index, (kind, label) in enumerate((("BLOCK", "Blockwork, cut"), ("CONC", "Reinforced concrete column"), ("glaz", "Window"))):
        top = 166 - index * 8
        if kind == "glaz":
            for dy in (-1, -2.5, -4):
                c.line((450, top + dy), (462, top + dy), "A-GLAZ")
        else:
            c.area(450, top - 5, 462, top + 1, kind)
            c.rect(450, top - 5, 462, top + 1, "A-DETL-THIN")
        c.text((466, top - 2), label, 2.0)
