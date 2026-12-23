"""MEP-HV-220, the services above the corridor ceiling of level 7."""

from __future__ import annotations

from dataclasses import replace

import building as b
from cad import Sheet
from frame import Info, frame

NOTES = (
    "1. Chilled water 6/12 °C. Pipes black steel to DN50,",
    "    insulated with closed cell foam and vapour sealed.",
    "2. Condensate uPVC, fall 1:100 minimum to the riser.",
    "3. Ducts galvanised steel to DW/144, insulated 25 mm.",
    "4. Ceiling heights: corridor 2500, apartments 2700,",
    "    bathrooms 2400 above FFL.",
    "5. Install order: duct first, then CHW, then drain,",
    "    then cable containment, then sprinklers.",
    "6. Fire dampers where ducts cross rated walls, with",
    "    600 x 600 access panel.",
    "7. 600 x 600 access panel under every FCU and valve set.",
    "8. Coordinate with ARC-RCP-210 and ELV-CC-301.",
)
RISER_X = 22600  # in the services riser of ARC-SD-501
MAIN_S, MAIN_R, DRAIN = 9500, 9220, 8850  # y of the corridor mains
SIZES = ("DN65", "DN50", "DN40", "DN32")


def build(revision: str) -> tuple[Sheet, Info]:
    sheet = Sheet()
    _plan(sheet)
    _corridor_section(sheet)
    _schedules(sheet)
    info = Info(
        number="MEP-HV-220",
        revision=revision,
        title=("HVAC CEILING VOID", "COORDINATION, LEVEL 7"),
        originator="PALMCOOL BUILDING SERVICES LLC",
        discipline="MEP",
        scale="1:75 / 1:10",
        date="09 DEC 2026",
        status="SHOP DRAWING",
        revisions=(("A", "09 DEC 2026", "Issued for coordination"),),
        notes=NOTES,
        references=("ARC-GA-101  General arrangement", "ARC-RCP-210 Reflected ceiling plan", "ELV-CC-301  CCTV layout"),
        drawn="S.A.", checked="M.R.",
    )
    info = replace(info, area=((100, 8100, 39400, 9900),))
    frame(sheet, info)
    return sheet, info


def _fcu(v, x, y, tag, up):
    v.rect(x - 450, y - 300, x + 450, y + 300, "M-EQPM")
    v.line((x - 450, y - 300), (x + 450, y + 300), "A-DETL-THIN")
    v.circle((x, y), 170, "M-EQPM")
    v.tag((x + 1150, y + (-260 if up else 260)), tag, "box", 1.6)


def _diffuser(v, x, y):
    v.rect(x - 225, y - 225, x + 225, y + 225, "M-DUCT")
    v.line((x - 225, y - 225), (x + 225, y + 225), "M-DUCT")
    v.line((x - 225, y + 225), (x + 225, y - 225), "M-DUCT")


def _duct(v, points, width):
    """A duct of `width` along right-angled points: two faces and a centre line."""
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        dx, dy = (width / 2, 0) if ax == bx else (0, width / 2)
        v.line((ax - dx, ay - dy), (bx - dx, by - dy), "M-DUCT")
        v.line((ax + dx, ay + dy), (bx + dx, by + dy), "M-DUCT")
        v.line((ax, ay), (bx, by), "M-DUCT-CNTR")


def _plan(sheet: Sheet) -> None:
    v = sheet.view(75, (25, 240, 652, 342), (19700, 9100))
    b.grids(v)
    b.plate(v, layer="X-ARCH", furniture=False, labels=False)
    # corridor mains, stepping down away from the riser
    for side, stops in ((-1, (RISER_X, 14000, 9800, 6200)), (1, (RISER_X, 27000, 34200))):
        ends = list(stops[1:]) + [2800 if side < 0 else 36600]
        for index, (a, z) in enumerate(zip(stops, ends)):
            v.line((a, MAIN_S), (z, MAIN_S), "M-PIPE-CHWS")
            v.line((a, MAIN_R), (z, MAIN_R), "M-PIPE-CHWR")
            v.line((a, DRAIN), (z, DRAIN), "M-PIPE-CDRN")
            size = SIZES[min(index + (1 if side > 0 else 0), 3)]
            v.text(((a + z) / 2 + (450 if z > 35000 else -800 if z == 27000 else 0), MAIN_S + 110), f"CHWS/CHWR {size}", 1.7, "BC")
            v.text(((a + z) / 2 - (800 if z == 27000 else 0), DRAIN - 270), "CD Ø32" if index else "CD Ø40", 1.6, "BC")
            v.line((z, MAIN_R - 120), (z, MAIN_S + 120), "M-EQPM")
    for offset, layer in ((0, "M-PIPE-CHWS"), (300, "M-PIPE-CHWR")):
        v.line((RISER_X + offset, MAIN_S if offset == 0 else MAIN_R), (RISER_X + offset, 16750), layer)
    v.rect(22000, 16750, 23200, 17550, "M-EQPM")
    v.leader((22000, 17100), (21600, 11100), ["CHW RISER DN100", "WITH ISOLATION VALVES", "AND BTU METER"], 1.9, "left")
    # fresh air
    _duct(v, [(23300, 16750), (23300, 8380), (3300, 8380)], 300)
    _duct(v, [(23450, 8380), (36200, 8380)], 300)
    v.leader((16000, 8230), (18200, 6900), ["FRESH AIR 300 x 200, 320 l/s"], 1.9)
    v.leader((27000, 8230), (24200, 6200), ["FRESH AIR 300 x 150, 160 l/s"], 1.9, "left")
    for x0, face, side, depth, number in b.units():
        m = lambda x, y: (x0 + x, face + side * y)  # noqa: E731
        fx, fy = m(3300, 1900)
        tag = f"FCU-7{number}"
        _fcu(v, fx, fy, tag, side > 0)
        for dx, layer, main in ((-700, "M-PIPE-CHWS", MAIN_S), (-850, "M-PIPE-CHWR", MAIN_R)):
            v.pline([(fx + dx, main), (fx + dx, fy + (80 if dx == -700 else -80)), (fx - 450, fy + (80 if dx == -700 else -80))], layer)
            v.dot((fx + dx, main), 55, layer)
        v.pline([(fx + 600, DRAIN), (fx + 600, fy), (fx + 450, fy)], "M-PIPE-CDRN")
        v.text((fx - 930, face + side * 700), "DN25", 1.5, "BC", 90)
        bx, by = m(5300, depth - 2300)
        lx, ly = m(1900, depth - 2300)
        _duct(v, [(fx, fy + side * 300), (fx, m(0, 3300)[1])], 300)
        _duct(v, [(fx, m(0, 3300)[1]), (bx, m(0, 3300)[1]), (bx, by)], 250)
        _duct(v, [(fx, m(0, 3300)[1]), (lx, m(0, 3300)[1]), (lx, ly)], 250)
        _diffuser(v, bx, by)
        _diffuser(v, lx, ly)
        v.text((bx + 300, by), "SAD 120 l/s", 1.6)
        v.text((lx + 300, ly), "SAD 180 l/s", 1.6)
        v.text((fx + 560, m(0, 2900)[1]), "300x200", 1.5)
        v.text((bx + 300, m(0, 3300)[1]), "250x200", 1.5)
    v.section_mark((12500, 10700), (12500, 7300), "1", "220", (1, 0))
    sheet.paper.title((40, 230), 1, "LEVEL 7 - CHILLED WATER, DRAINAGE AND DUCT LAYOUT", "1:75", 170)


def _corridor_section(sheet: Sheet) -> None:
    """Across the corridor at section 1: who sits where in the ceiling void."""
    v = sheet.view(10, (25, 30, 300, 190), (880, 2740))
    v.area(-250, 3350, 2050, 3600, "CONC", "A-DETL-PATT")
    v.rect(-250, 3350, 2050, 3600, "S-CONC")
    for x1, x2 in ((-200, 0), (1800, 2000)):
        v.area(x1, 1900, x2, 3350, "BLOCK", "A-DETL-PATT")
        v.rect(x1, 1900, x2, 3350, "A-WALL")
    v.line((0, 2500), (1800, 2500), "A-CLNG", 50)
    v.line((0, 2515), (1800, 2515), "A-CLNG")
    v.rect(80, 2600, 380, 2800, "M-DUCT")
    v.rect(55, 2575, 405, 2825, "A-HIDDEN")
    v.text((230, 2700), "FA 300x200", 1.8, "MC")
    for x, r, name, y in ((720, 63, "CHWS", 2900), (960, 63, "CHWR", 2900), (1180, 20, "CD", 2620)):
        v.circle((x, y), r, "M-PIPE-CHWS")
        if name != "CD":
            v.circle((x, y), r + 30, "A-HIDDEN")
        v.text((x, y - 150), name, 1.8, "MC")
    v.line((650, 2805), (1040, 2805), "A-DETL", 50)
    for x in (680, 1010):
        v.line((x, 2805), (x, 3350), "A-DETL-THIN")
    v.rect(1350, 2950, 1700, 3000, "E-ELV-DEVC")
    v.text((1525, 3060), "CABLE TRAY", 1.8, "MC")
    for x in (1370, 1680):
        v.line((x, 3000), (x, 3350), "A-DETL-THIN")
    v.circle((900, 3200), 25, "M-EQPM")
    v.line((900, 3175), (900, 2500), "A-DETL-THIN")
    v.text((900, 3285), "SPRINKLER DN32", 1.8, "MC")
    v.dims([0, 80, 380, 720, 960, 1350, 1700, 1800], 2250, "x", 2480)
    v.dims([0, 1800], 2100, "x", 2480)
    v.dims([2500, 2600, 2800, 3350], -420, "y", -220)
    v.level((2080, 2500), "+2.500", "CLG", 1.8)
    v.level((2080, 3350), "+3.350", "SOFFIT", 1.8)
    sheet.paper.title((45, 22), 1, "SECTION THROUGH THE CORRIDOR CEILING", "1:10", 110)


def _schedules(sheet: Sheet) -> None:
    c = sheet.paper
    rows = [("TAG", "SERVES", "COOLING kW", "AIR l/s", "CHW l/s", "CONN.")]
    for unit in range(1, 9):
        rows.append((f"FCU-70{unit}", f"Apartment 70{unit}", "5.3", "300", "0.21", "DN25"))
    c.table((332, 205), (22, 44, 26, 18, 18, 18), rows, row_h=6, size=2.0, title="FAN COIL UNIT SCHEDULE - LEVEL 7")
    c.text((492, 208), "LEGEND", 2.8, bold=True)
    for index, (layer, label) in enumerate((
        ("M-PIPE-CHWS", "Chilled water supply"), ("M-PIPE-CHWR", "Chilled water return"),
        ("M-PIPE-CDRN", "Condensate drain"), ("M-DUCT", "Supply or fresh air duct"),
        ("X-ARCH", "Architectural background"),
    )):
        y = 200 - index * 8
        c.line((492, y), (510, y), layer)
        c.text((515, y), label, 2.1)
    c.table((492, 150), (12, 110, 44), [
        ("No.", "OPEN COORDINATION POINT", "BY"),
        ("1", "Sleeve through the wall of the riser at grid 4", "Structure"),
        ("2", "Cable tray to stay 250 clear of chilled water", "ELV"),
        ("3", "Access panel positions on the ceiling plan", "Architecture"),
    ], row_h=6, size=1.9, title="COORDINATION")
