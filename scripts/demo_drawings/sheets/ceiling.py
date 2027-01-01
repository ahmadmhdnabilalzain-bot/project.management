"""ARC-RCP-210, the reflected ceiling plan with the lighting layout of levels 7 to 9.

Revision C has the corridor ceiling at 2600; revision D lowers it to 2500 for the services.
"""

from __future__ import annotations

import building as b
from cad import Sheet
from frame import Info, frame

NOTES = (
    "1. Levels are above finished floor level of the storey.",
    "2. Corridor: 600 x 600 mineral fibre tile in exposed grid.",
    "3. Apartments: 12.5 gypsum board, painted. Bathrooms:",
    "    moisture resistant board.",
    "4. Set the grid out from the corridor centre line.",
    "5. Lights, diffusers, sprinklers and cameras are placed",
    "    on tile centres.",
    "6. Emergency lighting on the central battery circuit,",
    "    3 hours.",
    "7. Access panels 600 x 600 under FCUs and valves.",
)


def build(revision: str) -> tuple[Sheet, Info]:
    revised = revision == "D"
    height = "2500" if revised else "2600"
    sheet = Sheet()
    _plan(sheet, revised, height)
    _edge_detail(sheet, height)
    _schedules(sheet, height)
    revisions = (
        ("A", "20 MAR 2026", "Issued for tender"),
        ("B", "29 MAY 2026", "Issued for construction"),
        ("C", "09 OCT 2026", "Light fittings changed to LED"),
    )
    if revised:
        revisions += (("D", "02 DEC 2026", "Corridor ceiling lowered from 2600 to 2500"),)
    info = Info(
        number="ARC-RCP-210",
        revision=revision,
        title=("REFLECTED CEILING PLAN", "AND LIGHTING, L7 TO L9"),
        originator="ALDER AND FINCH ARCHITECTS",
        discipline="ARCHITECTURE",
        scale="1:75 / 1:10",
        date=revisions[-1][1],
        status="ISSUED FOR CONSTRUCTION",
        revisions=revisions,
        notes=NOTES,
        references=("ARC-GA-101  General arrangement", "MEP-HV-220  HVAC ceiling void", "ELV-CC-301  CCTV layout"),
        drawn="J.T.", checked="A.N.",
    )
    frame(sheet, info)
    return sheet, info


def build_shop(revision: str) -> tuple[Sheet, Info]:
    """ARC-SD-502, the contractor's ceiling grid for levels 5 and 6 (submittal sub-003)."""
    sheet = Sheet()
    _plan(sheet, False, "2500", "CEILING GRID LAYOUT - LEVELS 5 AND 6")
    _edge_detail(sheet, "2500")
    _schedules(sheet, "2500")
    info = Info(
        number="ARC-SD-502",
        revision=revision,
        title=("CEILING GRID LAYOUT", "LEVELS 5 AND 6"),
        originator="MEADOWLARK CEILINGS AND PARTITIONS LLC",
        discipline="ARCHITECTURE",
        scale="1:75 / 1:10",
        date="21 DEC 2026",
        status="SHOP DRAWING",
        revisions=(("A", "21 DEC 2026", "Issued for review"),),
        notes=NOTES,
        references=("ARC-RCP-210 Reflected ceiling plan", "MEP-HV-220  HVAC ceiling void"),
        drawn="L.F.", checked="R.K.",
    )
    frame(sheet, info)
    return sheet, info


def _downlight(block) -> None:
    block.add_circle((0, 0), 110)
    block.add_line((-160, 0), (160, 0))
    block.add_line((0, -160), (0, 160))


def _emergency(block) -> None:
    block.add_circle((0, 0), 150)
    block.add_lwpolyline([(-106, -106), (106, 106)])
    block.add_lwpolyline([(-106, 106), (106, -106)])


def _sprinkler(block) -> None:
    block.add_circle((0, 0), 80)
    block.add_circle((0, 0), 25)


def _height(v, at, text):
    v.tag(at, text, "box", 1.7)


def _plan(sheet: Sheet, revised: bool, height: str, title: str = "REFLECTED CEILING PLAN - LEVELS 7 TO 9") -> None:
    v = sheet.view(75, (25, 240, 652, 342), (19700, 9100))
    b.grids(v)
    b.plate(v, layer="X-ARCH", furniture=False, labels=False, toilets=height == "2500" and "5 AND 6" in title)
    y0, y1 = b.CORRIDOR
    for x in range(700, b.WIDTH - 100, 600):
        v.line((x, y0), (x, y1), "A-CLNG-GRID", 13)
    for y in (y0 + 300, y0 + 900, y0 + 1500):
        v.line((100, y), (b.WIDTH - 100, y), "A-CLNG-GRID", 13)
    light = v.sheet.block("LIGHT-DOWN", _downlight)
    emergency = v.sheet.block("LIGHT-EMERG", _emergency)
    sprinkler = v.sheet.block("SPRINKLER", _sprinkler)
    for index, x in enumerate(range(1600, b.WIDTH - 900, 2400)):
        v.insert(emergency if index % 4 == 1 else light, (x, y0 + 900), layer="E-LITE")
    for x in range(2800, b.WIDTH - 900, 3600):
        v.insert(sprinkler, (x, y0 + 1500), layer="E-LITE")
    for x in (900, 19750, 38600):  # exit signs
        v.rect(x - 250, y0 + 350, x + 250, y0 + 600, "E-LITE")
        v.text((x, y0 + 475), "EXIT", 1.4, "MC", bold=True)
    _height(v, (10000, y0 + 900), f"CLG +{height}")
    _height(v, (29200, y0 + 900), f"CLG +{height}")
    for x0, face, side, depth, number in b.units():
        m = lambda x, y: (x0 + x, face + side * y)  # noqa: E731
        for x, y in ((1900, 3900), (1900, depth - 1700), (5400, depth - 2200), (1500, 1400)):
            v.insert(light, m(x, y), layer="E-LITE")
            v.insert(sprinkler, m(x + 700, y), layer="E-LITE")
        v.insert(light, m(6000, 1300), layer="E-LITE")
        _height(v, m(2900, 2900), "CLG +2700")
        _height(v, m(5900, 1900), "+2400 MR")
        (ax, ay), (bx, by) = m(2900, 1600), m(3500, 2200)
        v.rect(ax, min(ay, by), bx, max(ay, by), "A-CLNG")
        v.text(((ax + bx) / 2, (ay + by) / 2), "AP", 1.5, "MC")
    for x, y in ((15900, 3000), (23600, 3000), (19750, 6200), (16200, 15100), (19700, 15100), (22600, 15100), (19750, 11000)):
        v.insert(light, (x, y), layer="E-LITE")
    _height(v, (19750, 4300), "CLG +2500")
    if revised:
        v.cloud(200, y0 - 200, 39300, y1 + 200, "D")
    sheet.paper.title((40, 230), 1, title, "1:75", 140)


def _edge_detail(sheet: Sheet, height: str) -> None:
    ceiling = int(height)
    v = sheet.view(10, (25, 30, 220, 190), (500, ceiling + 150))
    v.area(-200, ceiling - 500, 0, 3350, "BLOCK", "A-DETL-PATT")
    v.rect(-200, ceiling - 500, 0, 3350, "A-WALL")
    v.pline([(0, ceiling + 40), (30, ceiling + 40), (30, ceiling)], "A-DETL", weight=50)
    v.rect(30, ceiling, 625, ceiling + 15, "A-CLNG")
    v.rect(635, ceiling, 1200, ceiling + 15, "A-CLNG")
    v.pline([(605, ceiling), (630, ceiling), (630, ceiling + 40), (630, 3350)], "A-DETL")
    v.line((30, ceiling), (1200, ceiling), "A-CLNG", 50)
    v.leader((15, ceiling + 30), (180, ceiling + 250), ["WALL ANGLE, FIXED AT 600"], 2.0)
    v.leader((630, ceiling + 450), (750, ceiling + 500), ["HANGER AT 1200"], 2.0)
    v.leader((900, ceiling + 8), (850, ceiling - 200), ["600 x 600 x 15 TILE"], 2.0)
    v.area(-200, 3350, 1200, 3550, "CONC", "A-DETL-PATT")
    v.rect(-200, 3350, 1200, 3550, "S-CONC")
    v.dims([ceiling, 3350], 1350, "y", 1200)
    v.level((820, ceiling), f"+{ceiling / 1000:.3f}", "CLG", 1.9)
    sheet.paper.title((40, 22), 2, "CORRIDOR CEILING AT THE WALL", "1:10", 100)


def _schedules(sheet: Sheet, height: str) -> None:
    c = sheet.paper
    c.table((260, 205), (14, 92, 22, 22), [
        ("TYPE", "LUMINAIRE", "POWER", "IP"),
        ("L1", "Recessed LED downlight, 3000 K", "12 W", "20"),
        ("L2", "Same, bathroom", "12 W", "44"),
        ("EM", "Self-test emergency downlight", "5 W", "20"),
        ("EX", "Maintained exit sign, LED", "3 W", "20"),
    ], row_h=6, size=2.0, title="LUMINAIRE SCHEDULE")
    c.table((260, 160), (60, 40, 50), [
        ("SPACE", "CEILING", "FINISH"),
        ("Corridor", f"+{height}", "Mineral fibre tile"),
        ("Lift lobby", "+2500", "Gypsum board"),
        ("Living and bedroom", "+2700", "Gypsum board"),
        ("Bathroom", "+2400", "MR gypsum board"),
    ], row_h=6, size=2.0, title="CEILING SCHEDULE")
    c.text((430, 208), "LEGEND", 2.8, bold=True)
    for index, label in enumerate(("Downlight L1 / L2", "Emergency downlight EM", "Sprinkler head", "Exit sign EX", "Access panel AP", "Ceiling height above FFL")):
        y = 198 - index * 9
        if index == 0:
            c.circle((436, y), 1.8, "E-LITE")
            c.line((433.5, y), (438.5, y), "E-LITE")
            c.line((436, y - 2.5), (436, y + 2.5), "E-LITE")
        elif index == 1:
            c.circle((436, y), 2.2, "E-LITE")
            c.line((434.5, y - 1.5), (437.5, y + 1.5), "E-LITE")
            c.line((434.5, y + 1.5), (437.5, y - 1.5), "E-LITE")
        elif index == 2:
            c.circle((436, y), 1.2, "E-LITE")
            c.circle((436, y), 0.4, "E-LITE")
        elif index == 3:
            c.rect(432, y - 2, 440, y + 2, "E-LITE")
            c.text((436, y), "EXIT", 1.4, "MC", bold=True)
        elif index == 4:
            c.rect(433, y - 3, 439, y + 3, "A-CLNG")
            c.text((436, y), "AP", 1.5, "MC")
        else:
            c.tag((436, y), "+2700", "box", 1.4)
        c.text((447, y), label, 2.1)
