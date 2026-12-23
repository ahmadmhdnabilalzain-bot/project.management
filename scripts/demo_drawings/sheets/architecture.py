"""Elevation, section, floor finishes, doors and windows, and the lift shaft."""

from __future__ import annotations

import building as b
from kit import CONSULTANT, Head, finish, legend, plan, start
from symbols import tiles

FLOOR = 3600
FLOORS = [(f"L{i}", i * FLOOR) for i in range(1, 11)]
LEVELS = [("B1", -FLOOR), ("GF", 0), *FLOORS, ("ROOF", 11 * FLOOR)]
TOP = 11 * FLOOR
PARAPET = TOP + 1200


def _levels(v, x0, x1, levels=LEVELS):
    for name, z in levels:
        v.line((x0, z), (x1, z), "A-GRID")
        v.level((x1 + 200, z), f"{z / 1000:+.3f}", name, 2.0)


def elevation(revision: str):
    sheet = start()
    v = sheet.view(100, (40, 80, 470, 490), (21000, 19500))
    v.line((-2500, 0), (42500, 0), "A-WALL", 100)
    v.rect(0, 0, b.WIDTH, PARAPET, "A-WALL")
    for _, z in FLOORS + [("ROOF", TOP)]:
        v.line((0, z - 220), (b.WIDTH, z - 220), "A-DETL-THIN")
        v.line((0, z), (b.WIDTH, z), "A-DETL-THIN")
    for _, z in FLOORS:
        for x0 in b.BAYS:
            for x, width, split, head in ((x0 + 700, 2400, 1200, 3000), (x0 + 4500, 1800, 900, 2400)):
                v.rect(x, z + 900, x + width, z + head, "A-GLAZ")
                v.line((x + split, z + 900), (x + split, z + head), "A-GLAZ", 13)
                v.rect(x - 60, z + 820, x + width + 60, z + 900, "A-DETL")  # stone sill
        for x in (15200, 22800):
            v.rect(x, z + 900, x + 1500, z + 3000, "A-GLAZ")
            v.rect(x - 60, z + 820, x + 1560, z + 900, "A-DETL")
    for x in (14400, 17300, 22200, 25100):
        v.line((x, 0), (x, PARAPET), "A-DETL")
    for x0, x1 in ((0, 500), (6700, 7700), (13900, 17500), (22000, 25600), (31800, 32800), (39000, b.WIDTH)):
        for z in range(600, 3000, 600):  # coursing of the stone piers
            v.line((x0, z), (x1, z), "A-DETL-THIN")
    for x0 in b.BAYS:
        v.rect(x0 + 500, 100, x0 + 6700, 3000, "A-GLAZ")
        for k in range(1, 5):
            v.line((x0 + 500 + k * 1240, 100), (x0 + 500 + k * 1240, 3000), "A-GLAZ", 13)
    v.rect(17500, 0, 22000, 3000, "A-GLAZ", 50)
    v.line((19750, 0), (19750, 3000), "A-GLAZ", 35)
    v.rect(16800, 3050, 22700, 3300, "A-DETL")
    v.text((19750, 3650), "MAIN ENTRANCE", 2.0, "MC", bold=True)
    v.rect(27000, PARAPET, 36000, PARAPET + 1800, "A-HIDDEN")
    v.text((31500, PARAPET + 900), "PLANT SCREEN", 1.8, "MC")
    for label, x in b.GX.items():
        v.grid(label, (x, PARAPET + 300), (x, PARAPET + 2200), (False, True))
    for name, z in LEVELS[1:]:
        v.line((b.WIDTH, z), (b.WIDTH + 600, z), "A-GRID")
        v.level((b.WIDTH + 800, z), f"{z / 1000:+.3f}", name, 2.0)
    v.dims([0, PARAPET], -2600, "y", -1200)
    v.dims([0, b.WIDTH], -3000, "x", -200)
    v.tag((b.BAYS[0] + 1300, 10 * FLOOR + 1700), "WL", "box", 1.6)
    v.tag((b.BAYS[0] + 4900, 10 * FLOOR + 1700), "WB", "box", 1.6)
    v.tag((15950, 10 * FLOOR + 1700), "WS", "box", 1.6)
    for n, (at, text) in enumerate((((3000, TOP + 600), "1"), ((2000, 25000), "2"), ((19750, 27000), "3"), ((3000, 1500), "4"))):
        v.tag(at, text, "circle", 1.8)
    sheet.paper.title((60, 70), 1, "SOUTH ELEVATION (GRID A)", "1:100", 170)
    c = sheet.paper
    c.table((522, 560), (14, 122), [
        ("No.", "FINISH"),
        ("1", "Parapet: painted render, aluminium coping"),
        ("2", "Windows WL, WB and WS: aluminium, see ARC-LH-401"),
        ("3", "Walls: painted render on blockwork, warm white"),
        ("4", "Ground floor: limestone cladding, glazed bays"),
    ], row_h=8, size=2.2, title="EXTERNAL FINISHES")
    c.table((522, 490), (50, 86), [
        ("BUILDING DATA", ""),
        ("Floors", "B1, GF, L1 to L10, roof"),
        ("Floor to floor", "3600"),
        ("Roof slab", f"+{TOP / 1000:.3f}"),
        ("Top of parapet", f"+{PARAPET / 1000:.3f}"),
        ("Datum", "GF finished floor = 0.000"),
    ], row_h=8, size=2.3)
    legend(c, 522, 410, (("A-GLAZ", "Glazing and frames"), ("A-DETL-THIN", "Slab edge band"), ("A-GRID", "Level and grid")))
    head = Head("ARC-EL-201", ("SOUTH ELEVATION",), CONSULTANT, "ARCHITECTURE", "1:100", "18 MAY 2026", (
        "Colours are confirmed by samples on site.",
        "A full size mock-up of one bay before production.",
        "External cladding approved by the civil defence only.",
        "Window cleaning from the roof cradle.",
    ), ("ARC-LH-401  Facade unit types", "ARC-SE-202  Building section"))
    return finish(sheet, head, revision)


def section(revision: str):
    sheet = start()
    v = sheet.view(100, (40, 80, 260, 490), (8900, 18500))
    d = b.DEPTH
    v.line((-3000, 0), (-100, 0), "A-WALL", 100)
    v.line((d + 100, 0), (d + 3000, 0), "A-WALL", 100)
    # raft, slabs and roof
    v.area(-600, -5200, d + 600, -4000, "CONC", "A-DETL-PATT")
    v.rect(-600, -5200, d + 600, -4000, "S-CONC")
    for x in (600, 6000, 12000, 17150):
        v.rect(x - 300, -9000, x + 300, -5200, "S-CONC")
    for name, z in LEVELS[1:]:
        thick = 300 if name in ("GF", "ROOF") else 220
        top = z - 100 if name != "GF" else z
        v.area(-100, top - thick, d + 100, top, "CONC", "A-DETL-PATT")
        v.rect(-100, top - thick, d + 100, top, "S-CONC")
    for x0, x1 in ((-100, 100), (d - 100, d + 100)):
        v.rect(x0, -4000, x1, -300, "S-CONC")
        for name, z in FLOORS:
            v.rect(x0, z - 100, x1, z + 900, "A-WALL")
            v.line(((x0 + x1) / 2, z + 900), ((x0 + x1) / 2, z + 3000), "A-GLAZ", 35)
            v.rect(x0, z + 3000, x1, z + 3280, "A-WALL")
        v.line(((x0 + x1) / 2, 0), ((x0 + x1) / 2, 3280), "A-GLAZ", 35)
        v.rect(x0, TOP, x1, PARAPET, "A-WALL")
    for name, z in FLOORS[:9] + [("L10", 10 * FLOOR)]:
        for y0 in (7950, 9900):
            v.rect(y0, z, y0 + 150, z + 2000 + 100, "A-DETL-THIN")
            v.rect(y0, z + 2100, y0 + 150, z + FLOOR - 320, "A-WALL")
        for a, c, h in ((100, 7950, 2700), (8100, 9900, 2500), (10050, d - 100, 2700)):
            v.line((a, z + h), (c, z + h), "A-DETL")
        if name in ("L1", "L5", "L10"):
            v.text((3900, z + 1400), "APARTMENT", 2.0, "MC", bold=True)
            v.text((9000, z + 1400), "CORR.", 1.6, "MC")
            v.text((14000, z + 1400), "APARTMENT", 2.0, "MC", bold=True)
    v.text((8900, 1700), "ENTRANCE LOBBY AND RETAIL", 2.0, "MC", bold=True)
    v.text((8900, -2000), "PARKING AND PLANT", 2.0, "MC", bold=True)
    for label, y in b.GY.items():
        v.grid(label, (y, -10200), (y, PARAPET + 1600), (False, True))
    _levels(v, -1500, d + 900)
    v.dims(list(b.GY.values()), -10400, "x", -9200)
    sheet.paper.title((60, 70), 1, "SECTION A-A, BETWEEN GRIDS 1 AND 2", "1:100", 190)
    t = sheet.view(10, (380, 250, 200, 300), (500, 100))
    layers = (("S-CONC", -320, -100, "220 REINFORCED CONCRETE SLAB"), (None, -100, -92, "ACOUSTIC MAT 8"),
              (None, -92, -20, "SCREED 72, WITH CONDUITS"), (None, -20, -10, "TILE ADHESIVE 10"), (None, -10, 0, "PORCELAIN TILE 10"))
    for i, (layer, z0, z1, text) in enumerate(layers):
        t.rect(0, z0, 800, z1, layer or "A-DETL")
        if layer:
            t.area(0, z0, 800, z1, "CONC", "A-DETL-PATT")
        t.leader((700, (z0 + z1) / 2), (950, -430 + i * 130), [text], 2.0)
    t.line((0, -800), (800, -800), "A-DETL")
    t.text((400, -860), "GYPSUM BOARD CEILING", 2.0, "MC")
    for x in (200, 600):
        t.line((x, -800), (x, -320), "A-DETL-THIN")
    t.text((400, -560), "SERVICES VOID", 2.0, "MC")
    t.level((150, 0), "FFL", "", 2.0)
    t.dims([-320, -100, 0], -200, "y", 0)
    sheet.paper.title((400, 240), 2, "TYPICAL FLOOR BUILD-UP", "1:10", 130)
    c = sheet.paper
    c.table((400, 210), (60, 70), [
        ("HEIGHTS", "mm"),
        ("Floor to floor", "3600"),
        ("Apartment ceiling", "2700 above FFL"),
        ("Corridor ceiling", "2500 above FFL"),
        ("Finish on the slab", "100"),
        ("Slab", "220"),
    ], row_h=8, size=2.3)
    legend(c, 560, 200, (("S-CONC", "Structure, cut"), ("A-WALL", "Wall, cut"), ("A-GLAZ", "Glazing")))
    head = Head("ARC-SE-202", ("BUILDING SECTION",), CONSULTANT, "ARCHITECTURE", "1:100 / 1:10", "18 MAY 2026", (
        "Structure to the structural engineer's drawings.",
        "Levels are finished floor levels unless noted.",
        "External walls rendered blockwork, windows ARC-LH-401.",
        "Waterproofing of the basement continuous under the raft.",
    ), ("ARC-EL-201  South elevation", "STR-FD-101  Foundation plan", "STR-ST-402  Staircase"))
    return finish(sheet, head, revision)


def finishes(revision: str):
    sheet = start()
    v = plan(sheet, "FLOOR FINISH AND SETTING OUT PLAN, TYPICAL FLOOR", grey=True)
    for x0, face, side, depth, number in b.units():
        def box(x1, y1, x2, y2, x0=x0, face=face, side=side):
            ya, yb = face + side * y1, face + side * y2
            return x0 + x1, min(ya, yb), x0 + x2, max(ya, yb)

        for rect, step, tag, label in (
            (box(100, 2500, 3600, depth - 100), (600, 600), "F1", None),
            (box(3700, depth - 4200, 7100, depth - 100), (1200, 200), "F2", None),
            (box(4950, 100, 7100, 2400), (600, 300), "F3", None),
            (box(100, 100, 4850, 2500), (600, 600), "F1", None),
        ):
            tiles(v, *rect, *step)
            x1, y1, x2, y2 = rect
            v.tag(((x1 + x2) / 2, (y1 + y2) / 2), tag, "hex", 1.8)
    for rect, step, tag in (
        ((100, b.CORRIDOR[0], 14300, b.CORRIDOR[1]), (1200, 600), "F4"),
        ((25200, b.CORRIDOR[0], 39400, b.CORRIDOR[1]), (1200, 600), "F4"),
        ((17300, 5750, 22200, 9900), (800, 800), "F5"),
    ):
        tiles(v, *rect, *step)
        x1, y1, x2, y2 = rect
        v.tag(((x1 + x2) / 2, (y1 + y2) / 2), tag, "hex", 1.8)
    for at in ((100, 9000), (39400, 9000), (19750, 5750)):
        v.circle(at, 180, "A-ANNO-SYMB")
        v.dot(at, 70, "A-ANNO-SYMB")
    c = sheet.paper
    c.table((30, 195), (14, 62, 34, 40, 44), [
        ("REF", "MATERIAL", "SIZE", "ROOMS", "SLIP RATING"),
        ("F1", "Porcelain tile, matt, sand", "600 x 600 x 10", "Living, kitchen", "R9"),
        ("F2", "Engineered oak plank on underlay", "1200 x 200 x 14", "Bedrooms", "-"),
        ("F3", "Porcelain tile, anti-slip", "600 x 300 x 10", "Bathrooms", "R11"),
        ("F4", "Porcelain tile, large format", "1200 x 600 x 10", "Corridors", "R10"),
        ("F5", "Granite, honed", "800 x 800 x 20", "Lift lobby", "R10"),
    ], row_h=7, size=2.2, title="FINISH SCHEDULE")
    c.table((245, 195), (130,), [
        ("SETTING OUT",),
        ("Start at the marked point and keep cut tiles at the far wall.",),
        ("No cut tile narrower than half a tile.",),
        ("Joints 2 mm, movement joints at doors and every 5 m.",),
        ("Bathrooms fall 1:80 to the drain; membrane turned up 150.",),
        ("Skirting 100 high in the matching material.",),
    ], row_h=7, size=2.2)
    legend(c, 400, 195, (("A-FLOR-PATT", "Tile or plank joint"), (lambda cv, at: (cv.circle(at, 2.2, "A-ANNO-SYMB"), cv.dot(at, 0.9, "A-ANNO-SYMB")), "Setting out point")))
    head = Head("ARC-FL-220", ("FLOOR FINISH AND", "TILE SETTING OUT"), CONSULTANT, "ARCHITECTURE", "1:75", "09 JUN 2026", (
        "Samples approved before ordering.",
        "Order 7 % over the net area for cutting and spares.",
        "Screed moisture below 2 % before timber is laid.",
        "Core toilets as ARC-SD-501.",
    ), ("ARC-GA-101  General arrangement", "ARC-SD-501  Core toilets"))
    return finish(sheet, head, revision)


DOORS = (
    ("D10", 1000, 2100, "Apartment entrance", "Solid timber, veneered", "FD60S", "Lever, lock, closer, viewer", 8),
    ("D11", 900, 2100, "Bedroom", "Hollow core, laminate", "-", "Lever and latch", 8),
    ("D12", 800, 2100, "Bathroom", "Moisture resistant core", "-", "Lever, privacy lock", 8),
    ("D20", 1100, 2100, "Stair", "Steel, vision panel", "FD90S", "Panic latch, closer", 2),
    ("D1 D2", 900, 2100, "Male and female WC", "Solid core, laminate", "-", "Push plate, closer", 2),
    ("D3", 1000, 2100, "Accessible WC, sliding", "Solid core, laminate", "-", "Large pull, privacy bolt", 1),
    ("D4", 750, 2100, "Cleaner", "Solid core", "-", "Lock", 1),
    ("D5", 600, 1950, "WC cubicles", "HPL panel", "-", "Indicator bolt", 5),
)


def doors_windows(revision: str):
    sheet = start()
    v = sheet.view(25, (25, 400, 510, 160), (5950, 1100))
    x = 0
    for mark, width, height, use, _, rating, _, _ in DOORS:
        v.rect(x - 60, 0, x + width + 60, height + 60, "A-WALL")
        v.rect(x, 0, x + width, height, "A-DOOR", 50)
        if mark == "D3":
            v.line((x - 60, height + 110), (x + 2 * width, height + 110), "A-DOOR")
            v.line((x + 200, 900), (x + 200, 1300), "A-DOOR", 70)
        else:
            v.line((x, 0), (x + width, height / 2), "A-DOOR-SWING")
            v.line((x + width, height / 2), (x, height), "A-DOOR-SWING")
            v.circle((x + 100, 1000), 45, "A-DOOR")
        if mark == "D20":
            v.rect(x + width - 450, 1200, x + width - 200, 1900, "A-GLAZ")
        v.line((x - 200, 0), (x + width + 200, 0), "A-WALL", 70)
        v.dims([x, x + width], -200, "x", 0)
        v.text((x + width / 2, -550), mark, 2.8, "MC", bold=True)
        x += width + 700
    v.dims([0, 2100], -350, "y", 0)
    sheet.paper.title((40, 390), 1, "DOOR ELEVATIONS", "1:25", 110)
    w = sheet.view(50, (25, 240, 330, 130), (5200, 1400))
    x = 0
    for mark, width, height, split in (("WL", 2400, 2100, 1200), ("WB", 1800, 1500, 900), ("WS", 1500, 2100, 0)):
        w.rect(x, 900, x + width, 900 + height, "A-GLAZ", 50)
        w.rect(x + 60, 960, x + width - 60, 840 + height, "A-GLAZ", 13)
        w.rect(x - 50, 840, x + width + 50, 900, "A-WALL", 35)
        w.line((x - 300, 0), (x + width + 300, 0), "A-WALL", 70)
        if split:
            w.line((x + split, 900), (x + split, 900 + height), "A-GLAZ", 35)
        w.dims([0, 900, 900 + height], x - 300, "y", x)
        w.dims([x, x + width], -300, "x", 0)
        w.text((x + width / 2, -900), mark, 2.8, "MC", bold=True)
        x += width + 1200
    sheet.paper.title((40, 232), 2, "WINDOW TYPES, SILL 900 ABOVE FLOOR", "1:50", 130)
    c = sheet.paper
    rows = [("MARK", "WIDTH", "HEIGHT", "LOCATION", "LEAF", "FIRE", "IRONMONGERY", "PER FLOOR", "L1-L10")]
    total = 0
    for mark, width, height, use, leaf, rating, iron, count in DOORS:
        rows.append((mark, str(width), str(height), use, leaf, rating, iron, str(count), str(count * 10)))
        total += count
    rows.append(("TOTAL", "", "", "", "", "", "", str(total), str(total * 10)))
    c.table((30, 188), (18, 16, 16, 46, 50, 18, 56, 24, 18), rows, row_h=7, size=2.1, title="DOOR SCHEDULE - TYPICAL FLOOR")
    c.table((410, 355), (15, 17, 17, 14, 64, 23, 18), [
        ("MARK", "WIDTH", "HEIGHT", "SILL", "GLASS AND FRAME", "PER FLOOR", "L1-L10"),
        ("WL", "2400", "2100", "900", "6 + 16 argon + 6, top hung vent", "8", "80"),
        ("WB", "1800", "1500", "900", "6 + 16 argon + 6, top hung vent", "8", "80"),
        ("WS", "1500", "2100", "900", "Obscured, fixed", "2", "20"),
    ], row_h=7, size=2.1, title="WINDOW SCHEDULE")
    legend(c, 460, 290, (("A-DOOR", "Door leaf"), ("A-DOOR-SWING", "Hinge side (point of the V)"), ("A-GLAZ", "Glazing")))
    head = Head("ARC-SC-601", ("DOOR AND WINDOW", "SCHEDULE"), CONSULTANT, "ARCHITECTURE", "1:25 / 1:50", "22 JUN 2026", (
        "Check every opening on site before manufacture.",
        "Fire doors certified as complete sets with frames.",
        "Master key system to the client's approval.",
        "Widths are the clear structural opening.",
    ), ("ARC-GA-101  General arrangement", "ARC-SD-501  Core toilets", "ARC-LH-401  Facade unit types"))
    return finish(sheet, head, revision)


def lift_shaft(revision: str):
    sheet = start()
    p = sheet.view(20, (25, 300, 190, 260), (1150, 1350))
    for x1, y1, x2, y2 in ((0, 0, 2300, 250), (0, 250, 250, 2400), (2050, 250, 2300, 2400), (0, 2400, 500, 2600), (1800, 2400, 2300, 2600)):
        p.area(x1, y1, x2, y2, "CONC", "A-DETL-PATT")
        p.rect(x1, y1, x2, y2, "S-CONC")
    p.rect(450, 550, 1850, 2150, "A-FLOR-FIXT", 50)
    p.text((1150, 1400), "CAR 1400 x 1600", 2.2, "MC", bold=True)
    p.rect(700, 300, 1600, 450, "A-FLOR-SPEC")
    p.text((1150, 375), "COUNTERWEIGHT", 1.5, "MC")
    for x in (350, 1950):
        p.rect(x - 60, 1300, x + 60, 1420, "A-DETL", 50)
    for y in (2200, 2320):
        p.line((600, y), (1700, y), "A-DOOR", 50)
    p.dims([0, 250, 2050, 2300], 2950, "x", 2600)
    p.dims([0, 250, 2400, 2600], -250, "y", 0)
    p.dims([500, 1800], 2750, "x", 2600)
    sheet.paper.title((40, 290), 1, "SHAFT PLAN", "1:20", 90)
    s = sheet.view(100, (250, 80, 200, 480), (1500, 18000))
    s.rect(0, -5200, 250, 40700, "S-CONC")
    s.rect(2050, -5200, 2300, -3600, "S-CONC")
    for name, z in LEVELS[:-1]:
        s.rect(2050, z + 2100, 2300, min(z + FLOOR, 40500), "S-CONC")
        s.line((2175, z), (2175, z + 2100), "A-DOOR", 50)
        s.line((2300, z), (3300, z), "A-DETL")
        s.level((3500, z), f"{z / 1000:+.3f}", name, 2.0)
    s.rect(0, -5500, 2300, -5200, "S-CONC")
    s.rect(0, 40500, 2300, 40800, "S-CONC")
    s.rect(450, 18000, 1850, 20300, "A-FLOR-FIXT", 50)
    s.text((1150, 19150), "CAR", 2.0, "MC", bold=True)
    s.line((1150, 20300), (1150, 39800), "A-DETL-THIN")
    s.circle((1150, 40000), 200, "A-DETL")
    s.dims([-5200, -3600], -600, "y", 0)
    s.dims([-3600, 36000], -600, "y", 0)
    s.dims([36000, 40500], -600, "y", 0)
    s.text((1150, -4700), "PIT", 1.8, "MC")
    sheet.paper.title((260, 70), 2, "SHAFT SECTION", "1:100", 90)
    c = sheet.paper
    c.table((480, 560), (70, 120), [
        ("LIFT DATA", "LIFTS 1 AND 2"),
        ("Type", "Gearless traction, no machine room"),
        ("Rated load", "1000 kg, 13 persons"),
        ("Speed", "1.75 m/s"),
        ("Stops", "12: B1, GF, L1 to L10"),
        ("Travel", "39 600"),
        ("Pit depth", "1600"),
        ("Headroom above L10", "4500"),
        ("Doors", "Two panel side opening, 1100 x 2100, E120"),
        ("Power", "22 kW for both, from the main board"),
        ("Emergency", "Lift 1 is the fire fighting lift"),
    ], row_h=8, size=2.3)
    c.table((480, 450), (190,), [
        ("BUILDER'S WORK",),
        ("Shaft plumb within 25 mm over the full height.",),
        ("Cast-in channels for guide brackets at 2500 centres.",),
        ("Lifting hook at the head, 2000 kg safe working load.",),
        ("Pit ladder, light and socket; pit waterproofed.",),
        ("Smoke vent at the top of the shaft, 0.1 m2.",),
    ], row_h=8, size=2.3)
    legend(c, 480, 375, (("S-CONC", "Concrete"), ("A-DOOR", "Landing door"), ("A-FLOR-FIXT", "Lift car")))
    head = Head("ARC-LS-420", ("LIFT SHAFT", "PLAN AND SECTION"), CONSULTANT, "ARCHITECTURE", "1:20 / 1:100", "02 JUL 2026", (
        "Confirm every dimension with the approved lift supplier.",
        "Nothing but lift services inside the shaft.",
        "Civil defence inspection before handover.",
    ), ("STR-CW-401  Core wall",), area=((17350, 200, 19650, 2800), (19850, 200, 22150, 2800)))
    return finish(sheet, head, revision)
