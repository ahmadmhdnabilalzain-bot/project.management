"""ARC-SD-501, the Level 5 toilet core shop drawing, in revisions A and B.

Revision A carries the one mistake the consultant is meant to find: the accessible toilet door D3
is an 800 mm leaf (750 mm clear, under the 815 mm the Dubai Building Code asks of a toilet door)
and it swings into the 1500 mm wheelchair turning circle. Revision B makes it a 1000 mm sliding
door (950 mm clear) and clouds the change.
"""

from __future__ import annotations

from cad import Sheet
from frame import Info, frame
from symbols import basin, column, door, floor_drain, tiles, urinal, wall, wc

NUMBER = "ARC-SD-501"

NOTES = (
    "1. All dimensions are in millimetres, levels in metres DMD.",
    "2. Do not scale from this drawing. Verify on site before work.",
    "3. Blockwork: solid blocks, joints tooled flush for tiling.",
    "4. Waterproofing to all wet floors, turned up 300 mm on walls",
    "    and 1800 mm at shower and mop sink positions.",
    "5. Flood test 48 hours before screed. Record with the engineer.",
    "6. Floor falls 1:80 to floor drains, min. screed 40 mm.",
    "7. Set out wall tiles from the room centre line; no cut tile",
    "    narrower than half a tile.",
    "8. Ceiling: moisture resistant board at 2700 above FFL, with",
    "    600 x 600 access panels under all valves.",
    "9. Accessible toilet to Dubai Building Code part C.",
    "10. Coordinate penetrations with MEP before casting.",
)


def build(revision: str) -> tuple[Sheet, Info]:
    revised = revision == "B"
    sheet = Sheet()
    _plan(sheet, revised)
    _accessible(sheet, revised)
    _section(sheet)
    _elevations(sheet)
    _schedules(sheet, revised)
    _drain_detail(sheet)
    revisions = (("A", "02 DEC 2026", "Issued for consultant review"),)
    if revised:
        revisions += (("B", "17 DEC 2026", "D3 revised to 1000 sliding door, comments of rev A"),)
    info = Info(
        number=NUMBER,
        revision=revision,
        title=("LEVEL 5 TOILET CORE", "PLAN, ELEVATIONS AND DETAILS"),
        originator="IRONBARK CONTRACTING LLC",
        discipline="ARCHITECTURE",
        scale="1:50 / 1:20",
        date=revisions[-1][1],
        status="SHOP DRAWING",
        revisions=revisions,
        notes=NOTES,
        references=("ARC-GA-101  General arrangement, typical floor", "ARC-RCP-210 Reflected ceiling plan"),
    )
    frame(sheet, info)
    return sheet, info


def _plan(sheet: Sheet, revised: bool) -> None:
    v = sheet.view(50, (22, 376, 326, 206), (5050, 3050))
    # floor finishes first, so everything else lies on them
    tiles(v, 0, 0, 10500, 1800, 1200, 600)
    for x1, x2, y2 in ((0, 3400, 5550), (3500, 6900, 5550), (7000, 9200, 4500), (9300, 10500, 4500)):
        tiles(v, x1, 1950, x2, y2, 600, 600)
    # external walls; the west end of the corridor is open to the lift lobby
    wall(v, -200, -200, 10700, 0)
    wall(v, -200, 5550, 10700, 5750)
    wall(v, -200, 1800, 0, 5550)
    wall(v, -200, 0, 0, 200)
    wall(v, -200, 1600, 0, 1800)
    wall(v, 10500, 0, 10700, 5550)
    # corridor wall, broken at the doors
    d3 = (7300, 8300) if revised else (7350, 8150)
    start = 0
    for a, b in ((2100, 3000), (3900, 4800), d3, (9525, 10275)):
        wall(v, start, 1800, a, 1950)
        start = b
    wall(v, start, 1800, 10500, 1950)
    for x in (3400, 6900, 9200):
        wall(v, x, 1950, x + 100, 5550)
    wall(v, 7000, 4500, 9200, 4600)
    wall(v, 9300, 4500, 10500, 4600)
    for gx in (-100, 10600):
        for gy in (-100, 5650):
            column(v, (gx, gy), 400, 400)
    # doors
    door(v, (3000, 1950), 900, 180, -90)
    door(v, (3900, 1950), 900, 0, 90)
    door(v, (10275, 1800), 750, 180, 90)
    if revised:
        v.rect(8250, 1730, 9350, 1775, "A-DOOR")
        v.line((7250, 1795), (9420, 1795), "A-DOOR-SWING")
        v.rect(7300, 1730, 8300, 1775, "A-HIDDEN")
        v.line((7600, 1680), (8150, 1680), "A-ANNO-SYMB")
        v.solid([(8300, 1680), (8150, 1725), (8150, 1635)], "A-ANNO-SYMB")
    else:
        door(v, (7350, 1950), 800, 0, 90)
    for x, y, tag in ((2550, 1650, "D1"), (4350, 1650, "D2"), (7800, 1250 if revised else 1650, "D3"), (9900, 870, "D4")):
        v.tag((x, y), tag, "circle", 1.8)
    # cubicles: male two, female three, 600 leaf opening in
    for x1, x2 in ((0, 950), (975, 1925), (3500, 4625), (4650, 5750), (5775, 6900)):
        left = x1 + 120
        v.rect(x1, 3937, left, 3963, "A-DOOR")
        v.rect(left + 600, 3937, x2, 3963, "A-DOOR")
        door(v, (left, 3963), 600, 0, 90, 25)
        wc(v, ((x1 + x2) / 2, 5550))
    for x in (950, 1925, 4625, 5750):
        v.rect(x, 3937, x + 25, 5550, "A-DOOR")
    v.tag((1450, 4250), "D5", "circle", 1.8)
    # urinals with a screen
    urinal(v, (3400, 4350), 270)
    urinal(v, (3400, 5100), 270)
    v.rect(2950, 4712, 3400, 4738, "A-DOOR")
    # vanity counters
    v.rect(0, 2150, 550, 3550, "A-FLOR-FIXT")
    v.rect(6350, 2150, 6900, 3550, "A-FLOR-FIXT")
    for y in (2500, 3200):
        basin(v, (280, y), 90)
        basin(v, (6620, y), 270)
    # accessible toilet
    wc(v, (8700, 4500))
    basin(v, (7230, 3350), 90)
    v.line((9140, 3450), (9140, 4400), "A-FLOR-FIXT", 50)
    v.line((8320, 3800), (8320, 4480), "A-FLOR-FIXT", 50)
    v.circle((7850, 2900), 750, "A-HIDDEN")
    # cleaner's store and risers
    v.rect(9550, 3950, 10250, 4450, "A-FLOR-FIXT")
    v.circle((9900, 4200), 160, "A-FLOR-FIXT")
    for x1, x2, name in ((7000, 9200, "SERVICES RISER"), (9300, 10500, "ELEC. RISER")):
        v.line((x1, 4600), (x2, 5550), "A-DETL-THIN")
        v.line((x1, 5550), (x2, 4600), "A-DETL-THIN")
        v.text(((x1 + x2) / 2, 4800), name, 1.8, "MC")
    # drains and falls
    for x, y in ((1850, 2900), (5050, 2900), (7750, 2500), (9900, 2500)):
        floor_drain(v, (x, y))
        v.text((x, y - 210), "FD", 1.6, "MC")
        for dx in (-600, 600) if x < 7000 else (()):
            v.line((x + dx, y), (x + dx * 0.25, y), "A-ANNO-SYMB", 13)
            tip = x + dx * 0.25
            v.solid([(tip, y), (tip + (80 if dx > 0 else -80), y + 30), (tip + (80 if dx > 0 else -80), y - 30)], "A-ANNO-SYMB")
            v.text((x + dx * 0.68, y + 110), "1:80", 1.6, "MC")
    v.room((1700, 3500), "MALE WC", "L5-01", 12.24, 2.2)
    v.room((5200, 3650), "FEMALE WC", "L5-02", 12.24, 2.2)
    v.room((8250, 3150), "ACC. WC", "L5-03", 5.61, 2.0)
    v.room((9900, 3550), "CLEANER", "L5-04", 3.06, 1.8)
    v.room((5600, 1150), "CORRIDOR", "L5-05", 18.90, 2.2)
    v.text((300, 900), "TO LIFT LOBBY", 1.8)
    v.spot_level((1100, 700), "FFL +18.000")
    v.spot_level((900, 2450), "+17.990")
    v.spot_level((4250, 2450), "+17.990")
    # wall tags
    for at, tag in (((8200, 5650), "W1"), ((600, 1875), "W2"), ((3450, 3650), "W3")):
        v.tag(at, tag, "hex", 1.6)
    # grids and dimension chains
    for label, x in (("3", -100), ("4", 10600)):
        v.grid(label, (x, -1300), (x, 7450), (False, True))
    for label, y in (("C", -100), ("D", 5650)):
        v.grid(label, (-1500, y), (11500, y), (True, False))
    v.dims([-100, 10600], 7200, "x", 5850)
    v.dims([-200, 0, 3400, 3500, 6900, 7000, 9200, 9300, 10500, 10700], 6750, "x", 5850)
    v.dims([-200, 0, 1800, 1950, 5550, 5750], 11150, "y", 10800)
    v.dims([-100, 5650], -950, "y", -300)
    v.dims([0, 2100, 3000, 3900, 4800, d3[0], d3[1], 9525, 10275, 10500], -700, "x", -250)
    # section cut and detail mark
    v.section_mark((5450, 6150), (5450, -1000), "A", "501", (1, 0))
    v.rect(6920, 1600, 9280, 4650, "A-ANNO-SYMB")
    v.bubble((6750, 1480), "2", 3.0)
    if revised:
        v.cloud(7150, 1480, 9520, 2050, "B")
    sheet.paper.title((40, 368), 1, "PART PLAN - LEVEL 5", "1:50")


def _accessible(sheet: Sheet, revised: bool) -> None:
    v = sheet.view(20, (350, 378, 213, 204), (1220, 1200))
    tiles(v, 0, 0, 2200, 2550, 600, 600)
    wall(v, -100, -150, 0, 2550, "BLOCK-LIGHT")
    wall(v, 2200, -150, 2300, 2550, "BLOCK-LIGHT")
    wall(v, -100, 2550, 2300, 2650, "BLOCK-LIGHT")
    a, b = (300, 1300) if revised else (350, 1150)
    wall(v, 0, -150, a, 0)
    wall(v, b, -150, 2200, 0)
    if revised:
        v.rect(1250, -215, 2290, -170, "A-DOOR")
        v.rect(a, -215, b, -170, "A-HIDDEN")
        v.line((250, -160), (2300, -160), "A-DOOR-SWING")
    else:
        door(v, (a, 0), 800, 0, 90)
    v.line((20, 20), (2180, 20), "A-WALL-FNSH")
    v.line((20, 20), (20, 2530), "A-WALL-FNSH")
    v.line((2180, 20), (2180, 2530), "A-WALL-FNSH")
    v.line((20, 2530), (2180, 2530), "A-WALL-FNSH")
    wc(v, (1700, 2550))
    basin(v, (230, 1400), 90)
    for p1, p2 in (((2130, 1500), (2130, 2400)), ((1320, 1850), (1320, 2520))):
        v.line(p1, p2, "A-FLOR-FIXT", 60)
    v.line((1900, 2500), (2160, 2500), "A-FLOR-FIXT", 60)
    v.circle((850, 950), 750, "A-HIDDEN")
    v.line((850, 950), (1380, 1480), "A-ANNO-SYMB", 13)
    v.text((900, 880), "Ø1500 TURNING", 1.8, "BL")
    floor_drain(v, (750, 550))
    v.leader((2130, 1600), (2700, 1600), ["GRAB BAR Ø32", "AT 750 AFFL"])
    v.leader((1320, 2200), (-250, 2200), ["DROP-DOWN", "RAIL"], side="left")
    v.leader((230, 1400), (-250, 1150), ["BASIN RIM", "AT 800 AFFL"], side="left")
    v.leader((1700, 2100), (2700, 2100), ["WC SEAT", "AT 450 AFFL"])
    v.leader((750, 550), (-250, 350), ["FD, FALL 1:80"], side="left")
    v.leader((a + 200, -190 if revised else 700), (-250, -350),
             ["D3 SLIDING 1000", "950 CLEAR"] if revised else ["D3 800 LEAF", "750 CLEAR"], side="left")
    v.dims([0, 1700, 2200], 2850, "x", 2680)
    v.dims([a, b], -450, "x", -250)
    v.dims([0, a], -450, "x", -250)
    v.dims([b, 2200], -450, "x", -250)
    v.dims([0, 2200], -750, "x", -250)
    v.dims([0, 1400, 2550], 2500, "y", 2320)
    if revised:
        v.cloud(150, -320, 2350, 120, "B")
    sheet.paper.title((385, 368), 2, "ENLARGED PLAN - ACCESSIBLE WC L5-03", "1:20", 100)


def _section(sheet: Sheet) -> None:
    """Section through the north wall of the female toilet, floor to soffit."""
    v = sheet.view(20, (565, 378, 114, 204), (520, 1605))
    # slab below, build-up, slab above
    v.area(-200, -350, 1400, -100, "CONC", "A-DETL-PATT")
    v.rect(-200, -350, 1400, -100, "S-CONC")
    v.area(200, -100, 1400, -28, "SCREED", "A-DETL-PATT")
    v.line((200, -94), (1400, -94), "A-HIDDEN", 50)
    v.rect(215, -10, 1400, -18, "A-DETL-THIN")
    v.line((215, 0), (1400, 0), "A-DETL", 35)
    v.area(0, -100, 200, 3400, "BLOCK", "A-DETL-PATT")
    v.rect(0, -100, 200, 3400, "A-WALL")
    v.line((-15, -100), (-15, 3400), "A-DETL-THIN")
    v.line((215, -10), (215, 2700), "A-DETL", 25)
    v.line((200, -94), (212, 300), "A-HIDDEN", 35)
    v.rect(215, 2700, 1400, 2713, "A-CLNG")
    for x in (500, 900, 1300):
        v.line((x, 2713), (x, 3400), "A-DETL-THIN")
    v.area(-200, 3400, 1400, 3650, "CONC", "A-DETL-PATT")
    v.rect(-200, 3400, 1400, 3650, "S-CONC")
    # WC in elevation
    v.pline([(215, 450), (600, 450), (650, 400), (500, 180), (320, 150), (215, 150)], "A-FLOR-FIXT", True)
    v.rect(215, 900, 235, 1100, "A-FLOR-FIXT")
    for tip, text in (
        ((100, 3000), ["200 BLOCKWORK"]),
        ((-15, 2500), ["15 PLASTER", "OTHER FACE"]),
        ((215, 1900), ["10 TILE ON", "ADHESIVE, ON", "RENDER"]),
        ((600, 2706), ["12.5 MR BOARD"]),
        ((420, -14), ["10 PORCELAIN TILE"]),
        ((700, -60), ["SCREED TO FALLS"]),
        ((950, -94), ["2 COATS", "WATERPROOFING"]),
        ((700, -220), ["250 RC SLAB"]),
    ):
        elbow = {
            (100, 3000): (550, 3150), (-15, 2500): (-150, 2500), (215, 1900): (500, 2000),
            (600, 2706): (750, 2450), (420, -14): (550, 850), (700, -60): (780, 620),
            (950, -94): (1000, 390), (700, -220): (500, -420),
        }[tip]
        v.leader(tip, elbow, text, 1.7, "left" if elbow[0] < 0 else "right")
    v.level((1150, 0), "+18.000", "FFL", 1.7)
    v.text((1350, 3320), "SOFFIT +21.350", 1.7, "MR")
    v.dims([0, 2700, 3400], -450, "y", -200)
    sheet.paper.title((590, 368), "A", "SECTION A-A", "1:20", 60)


def _wall_grid(v, width, behind=()):
    tiles(v, 0, 0, width, 2700, 600, 300, "A-DETL-PATT", behind)
    v.rect(0, 0, width, 2700, "A-DETL")
    v.line((-200, 0), (width + 200, 0), "A-WALL")
    v.line((-100, 2700), (width + 100, 2700), "A-CLNG", 50)


def _elevations(sheet: Sheet) -> None:
    v = sheet.view(20, (22, 190, 180, 172), (1050, 1250))
    _wall_grid(v, 2200, [(150, 1000, 650, 2000), (150, 700, 650, 850), (1500, 250, 1900, 490), (1580, 900, 1820, 1060), (1290, 250, 1350, 750)])
    # WC, cistern plate and rails on the north wall of the accessible toilet
    v.pline([(1520, 450), (1880, 450), (1830, 250), (1570, 250)], "A-FLOR-FIXT", True)
    v.rect(1500, 450, 1900, 490, "A-FLOR-FIXT")
    v.rect(1580, 900, 1820, 1060, "A-FLOR-FIXT")
    v.rect(1290, 250, 1350, 750, "A-FLOR-FIXT")
    v.line((1900, 750), (2150, 750), "A-FLOR-FIXT", 60)
    v.rect(150, 800, 650, 850, "A-FLOR-FIXT")
    v.rect(150, 700, 650, 800, "A-FLOR-FIXT")
    v.rect(150, 1000, 650, 2000, "A-GLAZ")
    v.line((200, 1700), (450, 1950), "A-GLAZ", 13)
    v.text((400, 2150), "MIRROR", 1.7, "MC")
    v.leader((1700, 1000), (1050, 1500), ["FLUSH PLATE"], 1.7, "left")
    v.dims([0, 450, 750, 1000, 2000, 2700], -250, "y", 0)
    v.dims([0, 400, 1700, 2200], -280, "x", 0)
    sheet.paper.title((40, 184), 3, "ELEVATION - ACC. WC, NORTH WALL", "1:20", 80)

    v = sheet.view(20, (206, 190, 232, 172), (1700, 1250))
    _wall_grid(v, 3600, [(250, 1150, 850, 2100), (950, 1150, 1550, 2100), (200, 600, 1600, 860), (1800, 900, 2050, 1400), (2500, 0, 3450, 2100)])
    v.rect(200, 820, 1600, 860, "A-FLOR-FIXT")
    v.rect(200, 600, 1600, 820, "A-FLOR-FIXT")
    for x in (550, 1250):
        v.arc((x, 860), 180, 0, 180, "A-FLOR-FIXT")
        v.line((x, 1040), (x, 1100), "A-FLOR-FIXT", 35)
        v.rect(x - 300, 1150, x + 300, 2100, "A-GLAZ")
        v.line((x - 250, 1800), (x, 2050), "A-GLAZ", 13)
    v.rect(1800, 900, 2050, 1400, "A-FLOR-FIXT")
    v.text((1925, 1500), "DISPENSER", 1.6, "MC")
    v.rect(2500, 0, 3450, 2100, "A-DOOR")
    v.text((2975, 1100), "CUBICLE", 1.7, "MC")
    v.dims([0, 600, 860, 1150, 2100, 2700], -250, "y", 0)
    v.dims([0, 200, 1600, 2500, 3450, 3600], -280, "x", 0)
    sheet.paper.title((235, 184), 4, "ELEVATION - MALE WC, VANITY WALL", "1:20", 90)

    v = sheet.view(20, (442, 190, 237, 172), (1700, 1250))
    _wall_grid(v, 3400, [(10, 0, 1115, 2100), (1160, 0, 2240, 2100), (2285, 0, 3390, 2100)])
    for x1, x2 in ((0, 1125), (1150, 2250), (2275, 3400)):
        left = x1 + 120
        v.rect(x1 + 10, 150, x2 - 10, 2100, "A-DOOR")
        v.rect(left, 160, left + 600, 2090, "A-DOOR")
        v.circle((left + 520, 1000), 30, "A-DOOR")
        v.line((left, 160), (left + 600, 1125), "A-DOOR-SWING")
        v.line((left + 600, 1125), (left, 2090), "A-DOOR-SWING")
        v.line((x1 + 40, 0), (x1 + 40, 150), "A-DOOR", 50)
        v.line((x2 - 40, 0), (x2 - 40, 150), "A-DOOR", 50)
    v.text((1700, 2830), "12 MM HPL CUBICLE SYSTEM", 1.8, "MC")
    v.dims([0, 150, 2100, 2700], -250, "y", 0)
    v.dims([0, 1125, 1150, 2250, 2275, 3400], -280, "x", 0)
    sheet.paper.title((475, 184), 5, "ELEVATION - FEMALE WC, CUBICLE FRONTS", "1:20", 100)


def _schedules(sheet: Sheet, revised: bool) -> None:
    c = sheet.paper
    d3 = (("D3", "Accessible WC", "1000 x 2100", "950", "Sliding, HPL, soft close") if revised
          else ("D3", "Accessible WC", "800 x 2100", "750", "Hinged, opens in"))
    widths = (10, 32, 24, 12, 52)
    c.table((25, 158), widths, [
        ("TAG", "LOCATION", "LEAF SIZE", "CLEAR", "TYPE"),
        ("D1", "Male WC", "900 x 2100", "850", "Flush, self closing, opens in"),
        ("D2", "Female WC", "900 x 2100", "850", "Flush, self closing, opens in"),
        d3,
        ("D4", "Cleaner", "750 x 2100", "700", "Flush, louvred, opens out"),
        ("D5", "Cubicles (5 No.)", "600 x 1950", "575", "HPL with indicator bolt"),
    ], title="DOOR SCHEDULE")
    if revised:
        v_y = 158 - 3 * 4.6
        c.cloud(24, v_y - 4.6, 156, v_y, "B")
    c.table((25, 112), (10, 62, 12, 46), [
        ("TAG", "SANITARY FITTING", "QTY", "REMARKS"),
        ("WC1", "Wall hung WC with concealed cistern, 6/3 L", "5", "Seat at 400"),
        ("WC2", "Accessible WC, raised, 750 projection", "1", "Seat at 450"),
        ("UR1", "Wall hung urinal with sensor flush", "2", "Lip at 610"),
        ("WB1", "Counter top basin with sensor tap", "4", "Counter at 860"),
        ("WB2", "Accessible wall basin with lever tap", "1", "Rim at 800"),
        ("MS1", "Cleaner's mop sink, stainless steel", "1", ""),
        ("FD", "Floor drain 150 x 150, 75 mm seal", "4", "Stainless grate"),
    ], title="SANITARY FIXTURE SCHEDULE")
    c.table((175, 158), (14, 52, 52, 40), [
        ("ROOM", "FLOOR", "WALL", "CEILING"),
        ("L5-01", "600 x 600 porcelain, R10", "600 x 300 ceramic to 2700", "MR board, painted"),
        ("L5-02", "600 x 600 porcelain, R10", "600 x 300 ceramic to 2700", "MR board, painted"),
        ("L5-03", "600 x 600 porcelain, R11", "600 x 300 ceramic to 2700", "MR board, painted"),
        ("L5-04", "300 x 300 porcelain, R11", "Ceramic to 1800, paint above", "Cement board"),
        ("L5-05", "1200 x 600 porcelain", "Plaster and paint", "Gypsum tile 600 x 600"),
    ], title="FINISHES SCHEDULE")
    c.table((175, 112), (14, 96), [
        ("TYPE", "WALL BUILD-UP"),
        ("W1", "200 solid blockwork, plaster one face, tile the wet face"),
        ("W2", "150 solid blockwork, tile and plaster"),
        ("W3", "100 solid blockwork, tiled both faces"),
    ], title="WALL TYPES")
    # legend
    x, y = 345, 158
    c.text((x, y + 3), "LEGEND", 2.8, bold=True)
    for index, (kind, label) in enumerate((
        ("BLOCK", "Blockwork, cut"), ("CONC", "Reinforced concrete"), ("SCREED", "Screed to falls"),
        ("drain", "Floor drain"), ("level", "Finished floor level (m DMD)"), ("circle", "Wheelchair turning space"),
    )):
        top = y - 3 - index * 8
        if kind == "drain":
            floor_drain_mark(c, (x + 6, top - 2))
        elif kind == "level":
            c.spot_level((x + 6, top - 2), "")
        elif kind == "circle":
            c.circle((x + 6, top - 2), 2.8, "A-HIDDEN")
        else:
            c.area(x, top - 5, x + 12, top + 1, kind)
            c.rect(x, top - 5, x + 12, top + 1, "A-DETL-THIN")
        c.text((x + 16, top - 2), label, 2.0)


def _drain_detail(sheet: Sheet) -> None:
    """The floor drain with its waterproofing, the joint that leaks when it is done badly."""
    v = sheet.view(5, (440, 30, 239, 130), (130, -10))
    for x1, x2 in ((-400, -90), (90, 400)):
        v.area(x1, -270, x2, -100, "CONC", "A-DETL-PATT")
        v.rect(x1, -270, x2, -100, "S-CONC")
        v.area(x1, -100, x2, -22, "SCREED", "A-DETL-PATT")
    for side in (-1, 1):
        v.pline([(side * 400, -97), (side * 110, -97), (side * 75, -112), (side * 58, -125)], "A-DETL", weight=70)
        v.rect(side * 80, -18, side * 400, -12, "A-DETL-THIN")
        v.rect(side * 80, -12, side * 400, -2 if side < 0 else -2, "A-DETL")
        v.area(min(side * 90, side * 52), -270, max(side * 90, side * 52), -100, "BLOCK-LIGHT", "A-DETL-PATT")
        v.pline([(side * 52, -270), (side * 52, -115), (side * 75, -100), (side * 75, 0)], "A-DETL", weight=35)
    v.rect(-75, -12, 75, -2, "A-DETL", 50)
    for x in range(-60, 61, 24):
        v.line((x, -12), (x, -2), "A-DETL-THIN")
    for tip, elbow, text in (
        ((0, -2), (130, 80), ["150 x 150 STAINLESS GRATING"]),
        ((250, -7), (300, 40), ["PORCELAIN TILE ON ADHESIVE"]),
        ((250, -60), (420, -45), ["SCREED TO FALL 1:80"]),
        ((200, -97), (420, -110), ["WATERPROOFING, 2 COATS,", "DRESSED INTO THE TRAP"]),
        ((70, -200), (420, -185), ["75 SEAL TRAP, SEALED", "WITH NON-SHRINK GROUT"]),
        ((300, -240), (420, -250), ["RC SLAB"]),
    ):
        v.leader(tip, elbow, text, 1.8)
    sheet.paper.title((475, 20), 6, "DETAIL - FLOOR DRAIN", "1:5", 75)


def floor_drain_mark(c, at):
    c.circle(at, 2.2, "A-FLOR-FIXT")
    c.line((at[0] - 1.5, at[1] - 1.5), (at[0] + 1.5, at[1] + 1.5), "A-FLOR-FIXT")
    c.line((at[0] - 1.5, at[1] + 1.5), (at[0] + 1.5, at[1] - 1.5), "A-FLOR-FIXT")
