"""ARC-LH-401, the window types and how a frame is set into the rendered blockwork."""

from __future__ import annotations

from cad import Sheet
from frame import Info, frame

NOTES = (
    "1. External walls: 200 insulated blockwork, rendered.",
    "2. Windows: thermally broken aluminium, powder coated.",
    "3. Glass: 6 heat strengthened low-e + 16 argon + 6.",
    "4. Head: precast reinforced lintel, 150 bearing.",
    "5. Sill: natural limestone, 20 fall, drip groove.",
    "6. Damp proof course under sill and over lintel.",
    "7. Frames fixed with galvanised straps at 450 centres.",
    "8. Sealant on backer rod outside, air seal tape inside.",
    "9. Water test of one installed window on each elevation.",
)
# mark: (width, height, mullions, operable light (x1, x2) or None, description, number per floor)
TYPES = (
    ("WL", 2400, 2100, (1200,), (1200, 2400), "Living room, top hung vent", 8),
    ("WB", 1800, 1500, (900,), (900, 1800), "Bedroom, top hung vent", 8),
    ("WS", 1500, 2100, (), None, "Stair, obscured, fixed", 2),
)
SILL = 900
FLOOR = 3600


def build(revision: str) -> tuple[Sheet, Info]:
    sheet = Sheet()
    _elevations(sheet)
    _head_and_sill(sheet)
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
        revisions=(("A", "17 JUL 2026", "Issued for tender of the windows"), ("B", "03 NOV 2026", "Sill and frame fixing details revised")),
        notes=NOTES,
        references=("ARC-GA-101  General arrangement", "ARC-EL-201  South elevation"),
        drawn="J.T.", checked="A.N.",
    )
    frame(sheet, info)
    return sheet, info


def _elevations(sheet: Sheet) -> None:
    v = sheet.view(25, (22, 270, 420, 310), (4600, 1750))
    x = 0
    for mark, width, height, mullions, vent, text, _ in TYPES:
        head = SILL + height
        v.rect(x, SILL, x + width, head, "A-GLAZ", 50)
        v.rect(x + 60, SILL + 60, x + width - 60, head - 60, "A-GLAZ", 13)
        v.rect(x - 150, head, x + width + 150, head + 200, "S-CONC")  # lintel, hidden in the render
        v.rect(x - 50, SILL - 60, x + width + 50, SILL, "A-WALL", 35)  # stone sill
        for mx in mullions:
            v.line((x + mx - 30, SILL), (x + mx - 30, head), "A-GLAZ")
            v.line((x + mx + 30, SILL), (x + mx + 30, head), "A-GLAZ")
        if vent:
            a, c = vent
            v.rect(x + a + 90, SILL + 90, x + c - 90, head - 90, "A-GLAZ")
            v.line((x + a + 90, SILL + 90), (x + (a + c) / 2, head - 90), "A-DOOR-SWING")
            v.line((x + (a + c) / 2, head - 90), (x + c - 90, SILL + 90), "A-DOOR-SWING")
        for dx in range(250, width - 200, 700):  # glass marks
            v.line((x + dx, SILL + 800), (x + dx + 250, SILL + 1150), "A-DETL-THIN")
            v.line((x + dx + 90, SILL + 750), (x + dx + 250, SILL + 970), "A-DETL-THIN")
        v.tag((x + width / 4, SILL + 450), mark, "box", 3.0)
        v.text((x + width / 2, -850), f"{mark}: {text}", 2.0, "MC", bold=True)
        points = [x] + [x + m for m in mullions] + [x + width]
        v.dims(points, -250, "x", 0)
        v.dims([x, x + width], -520, "x", 0)
        if mark == "WB":
            v.dims([0, SILL, head, FLOOR], x - 420, "y", x)
        x += width + 1200
    v.dims([0, SILL, SILL + 2100, FLOOR], -420, "y", 0)
    v.line((-700, 0), (x - 600, 0), "A-HIDDEN")
    v.line((-700, FLOOR), (x - 600, FLOOR), "A-HIDDEN")
    v.level((x - 800, 0), "", "SSL", 1.9)
    v.level((x - 800, FLOOR), "", "SSL + 3600", 1.9)
    v.section_mark((600, 3900), (600, 250), "D", "401", (-1, 0))
    sheet.paper.title((40, 278), 1, "WINDOW TYPES - ELEVATIONS FROM OUTSIDE", "1:25", 140)


def _head_and_sill(sheet: Sheet) -> None:
    """Vertical section through the wall at the head and at the sill, outside on the left."""
    v = sheet.view(5, (450, 270, 228, 310), (80, 0))
    for base, top in ((-560, -220), (220, 540)):  # blockwork below the sill and above the lintel
        v.area(0, base, 200, top, "BLOCK")
        v.rect(0, base, 200, top, "A-WALL")
        v.rect(-20, base, 0, top, "A-DETL-THIN")  # render
        v.rect(200, base, 213, top, "A-DETL-THIN")  # plaster
    v.area(0, 70, 200, 220, "CONC", "A-DETL-PATT")  # lintel
    v.rect(0, 70, 200, 220, "S-CONC")
    v.line((-20, 222), (200, 222), "A-HIDDEN", 50)  # damp proof course
    v.rect(70, 20, 140, 70, "A-DETL", 35)  # frame at the head
    v.rect(70, -150, 140, -100, "A-DETL", 35)  # frame at the sill
    for y0, y1 in ((-100, -60), (-20, 20)):
        for x in (88, 116):
            v.rect(x, y0, x + 6, y1, "A-GLAZ")
    v.line((88, -60), (88, -20), "A-HIDDEN")  # break in the glass
    v.pline([(-60, -188), (140, -168), (140, -150), (150, -150), (150, -205), (-45, -225), (-60, -215)], "A-WALL", True)
    v.line((-30, -215), (-30, -205), "A-WALL")  # drip groove
    v.line((-20, -228), (150, -208), "A-HIDDEN", 50)
    v.rect(140, -150, 213, -130, "A-DETL")  # internal sill board
    for tip, elbow, text in (
        ((100, 222), (250, 330), ["DAMP PROOF COURSE"]),
        ((170, 140), (250, 190), ["PRECAST LINTEL,", "150 BEARING"]),
        ((130, 45), (250, 60), ["ALUMINIUM FRAME"]),
        ((119, 0), (250, -20), ["6 + 16 + 6 LOW-E UNIT"]),
        ((180, -140), (250, -110), ["INTERNAL SILL BOARD"]),
        ((60, -185), (250, -230), ["LIMESTONE SILL,", "20 FALL, DRIP"]),
        ((100, -400), (250, -380), ["200 INSULATED", "BLOCKWORK"]),
        ((-10, -480), (250, -500), ["20 CEMENT RENDER,", "PAINTED"]),
    ):
        v.leader(tip, elbow, text, 1.9)
    v.dims([-20, 0, 200, 213], -600, "x", -560)
    v.dims([-150, 70], -130, "y", -60)
    sheet.paper.title((470, 278), "D", "HEAD AND SILL", "1:5", 120)


def _jamb_detail(sheet: Sheet) -> None:
    """Plan through the side of an opening, outside at the bottom."""
    v = sheet.view(2, (380, 40, 298, 200), (0, 100))
    v.area(-170, 0, 0, 200, "BLOCK")
    v.rect(-170, 0, 0, 200, "A-WALL")
    v.rect(-170, -20, 0, 0, "A-DETL-THIN")  # render, returned into the reveal
    v.rect(-170, 200, 0, 213, "A-DETL-THIN")  # plaster
    v.rect(10, 70, 60, 140, "A-DETL", 35)  # frame
    for y in (88, 116):
        v.rect(60, y, 130, y + 6, "A-GLAZ")
    v.pline([(10, 135), (-40, 135), (-40, 129), (10, 129)], "S-STEL", True)  # fixing strap
    v.circle((-25, 132), 3, "S-STEL")
    v.circle((5, 75), 5, "A-DETL")  # sealant and backer rod
    for tip, elbow, text in (
        ((110, 119), (150, 190), ["GLASS UNIT, GASKETS BOTH SIDES"]),
        ((-25, 132), (150, 160), ["GALVANISED FIXING STRAP"]),
        ((55, 105), (150, 75), ["THERMALLY BROKEN FRAME"]),
        ((5, 75), (150, 40), ["SEALANT ON BACKER ROD"]),
        ((-80, -10), (150, -5), ["RENDER RETURNED INTO REVEAL"]),
    ):
        v.leader(tip, elbow, text, 1.9)
    v.dims([0, 10, 60], -45, "x", -20)
    v.dims([-20, 70, 140, 213], -200, "y", -170)
    sheet.paper.title((400, 30), 2, "JAMB - PLAN", "1:2", 120)


def _schedules(sheet: Sheet) -> None:
    c = sheet.paper
    rows = [("MARK", "SIZE W x H", "SILL", "LOCATION", "PER FLOOR", "L1 TO L10")]
    for mark, width, height, _, _, text, count in TYPES:
        rows.append((mark, f"{width} x {height}", str(SILL), text, str(count), str(count * 10)))
    c.table((28, 215), (16, 30, 14, 66, 22, 22), rows, row_h=7, size=2.2, title="WINDOW SCHEDULE")
    c.table((28, 160), (46, 124), [
        ("ITEM", "REQUIREMENT"),
        ("Design wind pressure", "To the structural engineer's calculation for this site"),
        ("Thermal transmittance", "To the energy model of the building"),
        ("Guarding", "Laminated inner pane where the sill is below 1100"),
        ("Water tightness", "No leak at the site water test"),
    ], row_h=7, size=2.1, title="PERFORMANCE")
