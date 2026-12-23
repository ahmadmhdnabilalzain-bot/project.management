"""Foundations, columns, the typical floor slab, the core walls and the stair."""

from __future__ import annotations

import building as b
from kit import STRUCTURE, Head, finish, legend, plan, start
from sheets.slab import round25
from symbols import column

COLUMNS = [(x, y) for x in b.GX.values() for y in b.GY.values()]
EDGE = [(x, y) for x, y in COLUMNS if x in (0, b.WIDTH) or y in (0, b.DEPTH)]
INNER = [c for c in COLUMNS if c not in EDGE]
CORE = ((14400, 0, 25100, 5600),)


def _mass(dia, number, length):
    return dia * dia / 162.2 * number * length / 1000


def _cap(x, y) -> tuple[float, float]:
    """Half the size of the pile cap under a column, where a tie beam starts."""
    return (1450, 1300) if (x, y) in INNER else (1300, 550)


def foundations(revision: str):
    sheet = start()
    v = plan(sheet, "FOUNDATION AND PILE PLAN", grey=False)
    core = (14000, -400, 25500, 6400)
    v.area(*core, "CONC", "A-DETL-PATT")
    v.rect(*core, "S-CONC")
    piles = 0
    for x, y in COLUMNS:
        if x in (b.GX["3"], b.GX["4"]) and y <= b.GY["B"]:
            continue
        inner = (x, y) in INNER
        n, w, h = (3, 2900, 2600) if inner else (2, 2600, 1100)
        v.rect(x - w / 2, y - h / 2, x + w / 2, y + h / 2, "S-CONC")
        points = [(x - 850, y - 650), (x + 850, y - 650), (x, y + 700)] if inner else [(x - 750, y), (x + 750, y)]
        for p in points:
            v.circle(p, 300, "S-CONC", 35)
        piles += n
        column(v, (x, y), 300, 600)
        v.text((x + w / 2 + 100, y + h / 2 + 150), "PC2" if inner else "PC1", 1.7)
    for x in (15200, 17000, 18800, 20700, 22500, 24300):
        for y in (600, 3000, 5400):
            v.circle((x, y), 300, "S-CONC", 35)
            piles += 1
    v.text((19750, 4200), "CORE RAFT R1, 1200 THICK", 2.4, "MC", bold=True)
    for y in (b.GY["A"], b.GY["D"]):
        for x0, x1 in zip(list(b.GX.values()), list(b.GX.values())[1:]):
            if not (x0 == b.GX["3"] and y == 0):
                for side in (-200, 200):
                    v.line((x0 + _cap(x0, y)[0], y + side), (x1 - _cap(x1, y)[0], y + side), "S-CONC-HIDN")
                v.text(((x0 + x1) / 2, y + 200), "TB1 400x800", 1.6, "BC")
    # a pair of piles has no strength across its line: every column line is tied the other way too
    for x in b.GX.values():
        for y0, y1 in zip(list(b.GY.values()), list(b.GY.values())[1:]):
            if not (x in (b.GX["3"], b.GX["4"]) and y0 == 0):
                for side in (-200, 200):
                    v.line((x + side, y0 + _cap(x, y0)[1]), (x + side, y1 - _cap(x, y1)[1]), "S-CONC-HIDN")
    c = sheet.paper
    c.table((30, 190), (22, 66, 30, 26), [
        ("TYPE", "DESCRIPTION", "THICKNESS", "PILES"),
        ("PC1", "Two pile cap 2600 x 1100", "900", "2"),
        ("PC2", "Three pile cap 2900 x 2600", "1000", "3"),
        ("R1", "Core raft 11500 x 6800", "1200", "18"),
        ("TB1", "Tie beam 400 x 800", "-", "-"),
    ], row_h=7, size=2.1, title="FOUNDATION SCHEDULE")
    c.table((190, 190), (70, 80), [
        ("PILES", ""),
        ("Type", "Bored cast in place, 600 diameter"),
        ("Number on this plan", str(piles)),
        ("Safe working load", "1750 kN, to be proven by load test"),
        ("Founding level", "-19.000, 2000 into rock"),
        ("Cut off level", "-4.600"),
        ("Testing", "1 static, 10 % integrity"),
        ("Concrete", "C40/50, sulphate resisting"),
    ], row_h=7, size=2.1)
    legend(c, 360, 195, (("S-CONC", "Pile cap, raft and pile"), ("S-CONC-HIDN", "Tie beam"), (lambda cv, at: cv.circle(at, 2.5, "S-CONC"), "Bored pile 600")))
    head = Head("STR-FD-101", ("FOUNDATION AND", "PILE PLAN"), STRUCTURE, "STRUCTURE", "1:75", "15 JAN 2026", (
        "Read with the site investigation report.",
        "Pile positions within 75 mm, verticality 1 in 75.",
        "Cover to caps and raft 75 mm.",
        "Waterproofing membrane below and around all concrete in the ground.",
        "No excavation below founding level without the engineer.",
    ), ("STR-CO-201  Column schedule", "STR-CW-401  Core wall"))
    return finish(sheet, head, revision)


def column_schedule(revision: str):
    sheet = start()
    c = sheet.paper
    bands = (("B1 to L2", "400 x 800", "C50/60", "16T25", "T12-150", 400, 800, 16),
             ("L2 to L6", "300 x 700", "C40/50", "14T20", "T10-150", 300, 700, 14),
             ("L6 to RF", "300 x 600", "C40/50", "10T16", "T10-175", 300, 600, 10))
    for i, (band, size, grade, bars, links, w, h, n) in enumerate(bands):
        cx = 120 + i * 200
        v = sheet.view(10, (cx - 70, 340, 140, 200), (0, 0))
        v.rect(-w / 2, -h / 2, w / 2, h / 2, "S-CONC")
        v.rect(-w / 2 + 40, -h / 2 + 40, w / 2 - 40, h / 2 - 40, "S-RBAR")
        per_side = n // 2
        for k in range(per_side):
            y = -h / 2 + 60 + k * (h - 120) / (per_side - 1)
            for x in (-w / 2 + 60, w / 2 - 60):
                v.dot((x, y), 12, "S-RBAR")
        for k in range(1, per_side - 1, 2):
            y = -h / 2 + 60 + k * (h - 120) / (per_side - 1)
            v.line((-w / 2 + 40, y), (w / 2 - 40, y), "S-RBAR", 25)
        v.dims([-w / 2, w / 2], -h / 2 - 250, "x", -h / 2)
        v.dims([-h / 2, h / 2], -w / 2 - 250, "y", -w / 2)
        c.text((cx, 530), f"C1 - {band}", 3.2, "MC", bold=True)
        c.text((cx, 352), f"{bars}, links {links}", 2.6, "MC")
        sheet.paper.title((cx - 45, 336), i + 1, f"SECTION {band}", "1:10", 90)
    rows = [("LEVELS", "SIZE", "CONCRETE", "VERTICAL BARS", "LINKS", "STEEL %", "LAP mm")]
    for band, size, grade, bars, links, w, h, n in bands:
        dia = int(bars.split("T")[1])
        rows.append((band, size, grade, bars, links, f"{n * 3.1416 * dia * dia / 4 / (w * h):.1%}", str(50 * dia)))
    c.table((60, 290), (60, 50, 44, 56, 44, 36, 30), rows, row_h=11, size=2.8, title="COLUMN SCHEDULE - ALL GRID POSITIONS A1 TO D6")
    c.table((60, 220), (110, 150), [
        ("DETAILING", ""),
        ("Laps", "Above each floor, not at beam column joints"),
        ("Links at the ends", "Half spacing over 600 mm below and above each floor"),
        ("Starter bars", "Same number and size as the column above"),
        ("Cover", "40 mm to links"),
        ("Tolerance", "10 mm in plan, 1 in 500 vertical"),
    ], row_h=9, size=2.4)
    legend(c, 420, 215, (("S-CONC", "Concrete outline"), ("S-RBAR", "Links and ties"), (lambda cv, at: cv.dot(at, 1.5, "S-RBAR"), "Vertical bar")))
    head = Head("STR-CO-201", ("COLUMN SCHEDULE",), STRUCTURE, "STRUCTURE", "1:10", "01 DEC 2025", (
        "Reinforcement B500B to BS 4449, bent to BS 8666.",
        "Concrete grade steps down as shown; do not mix on one pour.",
        "Fire resistance 2 hours.",
        "Cube results to the engineer at 7 and 28 days.",
    ), ("STR-FD-101  Foundation and pile plan",))
    return finish(sheet, head, revision)


def typical_slab(revision: str):
    sheet = start()
    v = plan(sheet, "TYPICAL FLOOR SLAB REINFORCEMENT, L1 TO L10", grey=False)
    v.rect(-150, -300, b.WIDTH + 150, b.DEPTH + 300, "S-CONC")
    for x, y in COLUMNS:
        column(v, (x, y), 300, 600)
    for x0, x1, top in ((14600, 17200, 5600), (17350, 19650, 2800), (19850, 22150, 2800), (22300, 24900, 5600)):
        v.rect(x0, 200, x1, top, "S-CONC")
        v.line((x0, 200), (x1, top), "A-DETL-THIN")
        v.line((x0, top), (x1, 200), "A-DETL-THIN")
    lx, ly, cover = b.WIDTH + 300, b.DEPTH + 600, 30
    len1 = round25((lx - 60 + 3 * 500) / 4)
    len2 = round25((ly - 60 + 500) / 2)
    bars = (
        ("01", 12, ((ly - 60) // 200 + 1) * 4, len1, "Bottom, along grids A-D"),
        ("02", 10, ((lx - 60) // 200 + 1) * 2, len2, "Bottom, along grids 1-6"),
        ("03", 12, len(INNER) * 15, 3000, "Top over internal columns, along x"),
        ("04", 12, len(INNER) * 15, 2600, "Top over internal columns, along y"),
        ("05", 12, len(EDGE) * 11, 1650, "Top at edge columns"),
        ("06", 10, 2 * (lx // 200) + 2 * (ly // 200), 1300, "U-bars at slab edges"),
    )
    for i in range(4):
        x = -120 + i * (len1 - 500)
        y = 7300 + (i % 2) * 450
        v.line((x, y), (min(x + len1, b.WIDTH + 120), y), "S-RBAR")
        v.text((x + len1 / 2, y + 90), f"T12-01-200 B1 (L = {len1})", 1.9, "BC")
    for i in range(2):
        y = -270 + i * (len2 - 500)
        v.line((3200, y), (3200, min(y + len2, b.DEPTH + 270)), "S-RBAR")
        v.text((3100, y + len2 / 2), f"T10-02-200 B2 (L = {len2})", 1.9, "BC", 90)
    for x, y in INNER:
        v.line((x - 1500, y + 420), (x + 1500, y + 420), "S-RBAR-TOP")
        v.line((x + 340, y - 1300), (x + 340, y + 1300), "S-RBAR-TOP")
        v.text((x - 1400, y + 520), "15 T12-03-175 T1", 1.6, "BL")
        v.text((x + 600, y - 1200), "15 T12-04-175 T2", 1.6, "BL", 90)
    c = sheet.paper
    rows = [("MARK", "BAR", "No.", "LENGTH", "kg PER FLOOR", "LOCATION")]
    total = 0.0
    for mark, dia, number, length, where in bars:
        kg = _mass(dia, number, length)
        total += kg
        rows.append((mark, f"T{dia}", str(number), str(length), f"{kg:,.0f}", where))
    rows.append(("", "", "", "TOTAL", f"{total:,.0f}", f"{total / 1000:.1f} t a floor, {10 * total / 1000:.0f} t for ten floors"))
    c.table((30, 190), (16, 16, 20, 24, 36, 120), rows, row_h=7, size=2.1, title="BAR BENDING SCHEDULE - TYPICAL SLAB")
    c.table((300, 190), (50, 70), [
        ("SLAB DATA", ""),
        ("Type", "Flat slab, 220 thick"),
        ("Concrete", "C40/50"),
        ("Cover", "30 mm top and bottom"),
        ("Laps", "T12 500, T10 500"),
        ("Superimposed load", "2.5 kN/m2 + 2.0 live"),
    ], row_h=7, size=2.1)
    legend(c, 450, 195, (("S-RBAR", "Bottom bar, one shown for the range"), ("S-RBAR-TOP", "Top bar"), ("S-CONC", "Slab edge, opening and column")))
    head = Head("STR-SL-302", ("TYPICAL FLOOR SLAB", "REINFORCEMENT"), STRUCTURE, "STRUCTURE", "1:75", "12 JAN 2026", (
        "Slab 220 thick, top of concrete 100 below FFL.",
        "Chairs at 1000 centres support the top steel.",
        "Sleeves and openings only as on the builders' work drawings.",
        "Strike props at 75 % of strength; keep two floors back-propped.",
        "Inspection of steel before every pour.",
    ), ("STR-CO-201  Column schedule", "STR-SL-301  Podium slab"))
    return finish(sheet, head, revision)


def core_wall(revision: str):
    sheet = start()
    v = sheet.view(40, (30, 230, 450, 340), (5350, 2900))
    walls = ((0, 0, 10700, 250), (0, 250, 250, 5600), (10450, 250, 10700, 5600), (2800, 250, 3000, 5600), (7700, 250, 7900, 5600),
             (3000, 2850, 7700, 3050), (5250, 250, 5450, 2850))
    for wall in walls:
        v.area(*wall, "CONC", "A-DETL-PATT")
        v.rect(*wall, "S-CONC")
        x1, y1, x2, y2 = wall
        if x2 - x1 > y2 - y1:
            for y in (y1 + 50, y2 - 50):
                v.line((x1 + 50, y), (x2 - 50, y), "S-RBAR", 35)
        else:
            for x in (x1 + 50, x2 - 50):
                v.line((x, y1 + 50), (x, y2 - 50), "S-RBAR", 35)
    for x, label in ((1500, "STAIR 1"), (4100, "LIFT 1"), (6600, "LIFT 2"), (9200, "STAIR 2")):
        v.text((x, 1400), label, 2.6, "MC", bold=True)
    for at, tag in (((650, 4200), "W1"), ((10050, 4200), "W1"), ((3400, 4200), "W2"), ((7300, 4200), "W2"), ((5850, 2200), "W3"), ((1500, 650), "W4")):
        v.tag(at, tag, "box", 2.0)
    v.dims([0, 250, 2800, 3000, 5250, 5450, 7700, 7900, 10450, 10700], 6300, "x", 5700)
    v.dims([0, 10700], 6800, "x", 5700)
    v.dims([0, 250, 2850, 3050, 5600], -700, "y", -100)
    sheet.paper.title((45, 236), 1, "CORE WALL PLAN - TYPICAL LEVEL, GRIDS 3-4 / A", "1:40", 170)
    d = sheet.view(10, (500, 330, 175, 240), (500, 700))
    d.rect(0, 0, 1000, 250, "S-CONC")
    d.rect(0, 250, 250, 1400, "S-CONC")
    d.pline([(960, 50), (50, 50), (50, 1360)], "S-RBAR")
    d.pline([(960, 200), (200, 200), (200, 1360)], "S-RBAR")
    for x in range(300, 1000, 200):
        for y in (65, 185):
            d.dot((x, y), 8, "S-RBAR")
    for y in range(300, 1400, 200):
        for x in (65, 185):
            d.dot((x, y), 8, "S-RBAR")
    d.rect(50, 50, 200, 200, "S-RBAR", 25)
    for p in ((65, 65), (185, 65), (65, 185), (185, 185)):
        d.dot(p, 12, "S-RBAR")
    d.dims([0, 250], 1500, "x", 1400)
    d.leader((200, 800), (400, 900), ["T12-200 BOTH FACES", "BOTH WAYS"], 2.0)
    d.leader((185, 185), (400, 500), ["CORNER: 4T16", "LINKS T10-150"], 2.0)
    sheet.paper.title((505, 334), 2, "CORNER DETAIL", "1:10", 80)
    c = sheet.paper
    c.table((30, 190), (20, 40, 34, 40, 44, 44), [
        ("WALL", "THICKNESS", "CONCRETE", "VERTICAL", "HORIZONTAL", "BOUNDARY"),
        ("W1", "250", "C50/60", "T16-200 EF", "T12-200 EF", "8T20"),
        ("W2", "200", "C40/50", "T12-200 EF", "T10-200 EF", "6T16"),
        ("W3", "200", "C40/50", "T12-200 EF", "T10-200 EF", "4T16"),
        ("W4", "250", "C50/60", "T16-200 EF", "T12-200 EF", "8T20"),
    ], row_h=8, size=2.4, title="WALL SCHEDULE (EF: each face)")
    c.table((300, 190), (60, 90), [
        ("CONSTRUCTION", ""),
        ("Formwork", "Climbing forms, one floor per cycle"),
        ("Laps", "T16 800, T12 600, staggered"),
        ("Cover", "30 mm"),
        ("Door openings", "2T16 each face all round, 800 anchorage"),
        ("Lift shaft tolerance", "25 mm over the full height"),
    ], row_h=8, size=2.4)
    legend(c, 480, 195, (("S-CONC", "Concrete wall"), ("S-RBAR", "Reinforcement"), (lambda cv, at: cv.dot(at, 1.4, "S-RBAR"), "Bar in section")))
    head = Head("STR-CW-401", ("CORE WALL", "PLAN AND DETAILS"), STRUCTURE, "STRUCTURE", "1:40 / 1:10", "15 DEC 2025", (
        "The core gives the building its lateral stability.",
        "Lift guide inserts to the lift supplier's drawing.",
        "Construction joints roughened and cleaned before the next pour.",
        "Coupling beams over doors reinforced diagonally where noted.",
        "Survey verticality at every third floor.",
    ), ("STR-FD-101  Foundation and pile plan", "STR-ST-402  Staircase"), area=((14400, 0, 25100, 5600),))
    return finish(sheet, head, revision)


def staircase(revision: str):
    sheet = start()
    risers, rise, going, width = 24, 150, 300, 1200
    flight = (risers // 2 - 1) * going
    v = sheet.view(25, (30, 200, 180, 370), (1300, 2700))
    v.rect(-200, -200, 0, 5600, "S-CONC")
    v.rect(2600, -200, 2800, 5600, "S-CONC")
    v.rect(-200, -200, 2800, 0, "S-CONC")
    bottom = 1400
    for x0, x1 in ((0, width), (2600 - width, 2600)):
        for i in range(risers // 2):
            y = bottom + i * going
            v.line((x0, y), (x1, y), "A-DETL")
        v.line((x0, bottom), (x0, bottom + flight), "A-DETL")
        v.line((x1, bottom), (x1, bottom + flight), "A-DETL")
    v.line((600, bottom - 200), (600, bottom + flight - 200), "A-ANNO-SYMB")
    v.text((600, bottom - 450), "UP", 2.6, "MC", bold=True)
    v.text((1300, 600), "FLOOR LANDING", 2.2, "MC")
    v.text((1300, 5100), "HALF LANDING", 2.2, "MC")
    v.dims([0, width, 2600 - width, 2600], 5900, "x", 5600)
    v.dims([0, bottom, bottom + flight, 5600], -600, "y", -200)
    sheet.paper.title((45, 206), 1, "STAIR PLAN - TYPICAL FLOOR", "1:25", 110)
    s = sheet.view(25, (220, 200, 300, 370), (2750, 2000))

    def flight_profile(x0, z0, direction):
        points = [(x0, z0)]
        x, z = x0, z0
        for i in range(risers // 2):
            z += rise
            points.append((x, z))
            if i < risers // 2 - 1:
                x += direction * going
                points.append((x, z))
        s.pline(points, "S-CONC")
        s.line((x0, z0 - 200), (x, z - 200), "S-CONC")
        s.line((x0 + direction * 120, z0 - 100), (x, z - 130), "S-RBAR")
        return x, z

    s.rect(-200, -200, 1400, 0, "S-CONC")
    end_x, end_z = flight_profile(1400, 0, 1)
    s.rect(end_x, end_z - 200, end_x + 1300, end_z, "S-CONC")
    top_x, top_z = flight_profile(end_x, end_z, -1)
    s.rect(-200, top_z - 200, top_x, top_z, "S-CONC")
    for z in (0, end_z, top_z):
        s.line((-500, z), (6000, z), "A-DETL-THIN")
    s.level((200, 0), "+18.000", "", 2.0)
    s.level((end_x + 700, end_z), "+19.800", "", 2.0)
    s.level((200, top_z), "+21.600", "", 2.0)
    s.line((1400, 900), (end_x, end_z + 900), "S-CONC-HIDN")
    s.line((end_x, end_z + 900), (top_x, top_z + 900), "S-CONC-HIDN")
    s.text((3900, 3150), "HANDRAIL 900 ABOVE PITCH LINE", 2.0, "MC")
    s.dims([1400, end_x], -600, "x", -200)
    s.dims([0, end_z, top_z], 6300, "y", 5800)
    sheet.paper.title((235, 206), 2, "SECTION THROUGH THE FLIGHTS", "1:25", 130)
    c = sheet.paper
    c.table((535, 560), (60, 76), [
        ("STAIR DATA", ""),
        ("Floor to floor", "3600"),
        ("Risers", f"{risers} of {rise}"),
        ("Going", f"{going}"),
        ("Flight width", f"{width} clear"),
        ("2 x riser + going", f"{2 * rise + going} mm"),
        ("Waist", "200"),
        ("Concrete", "C40/50"),
    ], row_h=8, size=2.4)
    c.table((535, 480), (30, 106), [
        ("BAR", "USE"),
        ("T12-150", "Main bars in the waist, lapped into landings"),
        ("T10-200", "Distribution bars"),
        ("T12-150", "Landing bars, both ways"),
    ], row_h=8, size=2.4)
    legend(c, 30, 180, (("S-CONC", "Concrete"), ("S-RBAR", "Main reinforcement"), ("S-CONC-HIDN", "Handrail")))
    head = Head("STR-ST-402", ("STAIRCASE", "PLAN AND SECTION"), STRUCTURE, "STRUCTURE", "1:25", "22 DEC 2025", (
        "Two identical stairs, 1 and 2, in the core.",
        "Riser and going constant within 5 mm.",
        "Cover 25 mm, fire resistance 2 hours.",
        "Cast after the core walls, on starter bars from kickers.",
        "Nosings with a contrasting anti-slip strip.",
    ), ("STR-CW-401  Core wall", "ARC-SE-202  Building section"), area=((14600, 200, 17200, 5600), (22300, 200, 24900, 5600)))
    return finish(sheet, head, revision)
