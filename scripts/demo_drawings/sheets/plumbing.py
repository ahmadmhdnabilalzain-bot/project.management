"""Water supply and drainage: risers, a typical bathroom with its isometric, pumps and roof."""

from __future__ import annotations

import math

import building as b
import loads
from kit import MEP_DESIGN, PLUMBING, LEVELS, TYPICAL, Head, box, check_valve, finish, floor_lines, key, legend, parallel_pumps, plan, pump, start, tank, valve

PEOPLE = loads.APARTMENTS * 2.5  # residents: apartments times persons each
LITRES = 200  # per person per day
DAILY_M3 = PEOPLE * LITRES / 1000
FLOORS = LEVELS
CW, HW, SOIL, WASTE, VENT = "M-PIPE-CHWS", "M-PIPE-CHWR", "E-CONT", "M-PIPE-CDRN", "A-HIDDEN"


def water_riser_dn(index: int) -> int:
    """The cold water riser just above the `index`th floor from the bottom, fed from the roof."""
    return 32 if index < 3 else 40 if index < 6 else 50 if index < 8 else 65


def water_riser(revision: str):
    sheet = start()
    c = sheet.paper
    ys = floor_lines(c, 30, 660, 110, 33, FLOORS)
    # ground tank and transfer pumps
    tank(c, 80, ys["B1"] + 3, 160, ys["B1"] + 30, "GROUND TANK", f"{DAILY_M3:.0f} m3, 2 cells")
    c.line((40, ys["GF"] + 12), (80, ys["GF"] + 12), CW)
    c.line((80, ys["GF"] + 12), (80, ys["B1"] + 30), CW)
    box(c, 45, ys["GF"] + 20, 26, 9, "UTILITY METER", size=1.7)
    parallel_pumps(c, 172, 232, (("TP-1 duty", ys["B1"] + 9), ("TP-2 standby", ys["B1"] + 22)), CW, 3.0)
    c.line((160, ys["B1"] + 14), (172, ys["B1"] + 14), CW)
    c.line((232, ys["B1"] + 22), (232, ys["B1"] + 27), CW)
    c.line((232, ys["B1"] + 27), (250, ys["B1"] + 27), CW)
    c.line((250, ys["B1"] + 27), (250, ys["RF"] + 40), CW)
    c.line((250, ys["RF"] + 40), (290, ys["RF"] + 40), CW)
    c.text((253, ys["L5"] + 20), "DN65 TRANSFER MAIN", 2.0, rotation=90)
    tank(c, 290, ys["RF"] + 6, 370, ys["RF"] + 46, "ROOF TANK", f"{DAILY_M3 / 2:.0f} m3, insulated GRP")
    parallel_pumps(c, 382, 442, (("BP-1 duty", ys["RF"] + 14), ("BP-2 standby", ys["RF"] + 28)), CW, 3.0)
    c.line((370, ys["RF"] + 14), (382, ys["RF"] + 14), CW)
    c.line((442, ys["RF"] + 19), (470, ys["RF"] + 19), CW)
    box(c, 462, ys["RF"] + 36, 30, 12, "PRESSURE", "VESSEL 300 L", size=1.7)
    c.line((462, ys["RF"] + 30), (462, ys["RF"] + 19), CW)
    riser_x = 470
    c.line((riser_x, ys["RF"] + 19), (riser_x, ys["L1"] + 20), CW)
    for index, name in enumerate(TYPICAL):
        y = ys[name] + 20
        c.line((riser_x, y), (riser_x + 140, y), CW)
        valve(c, (riser_x + 12, y))
        box(c, riser_x + 34, y, 22, 8, "METERS", "8 No.", size=1.5)
        # equal floors, equal branches; the riser above a floor carries that floor and all below
        c.text((riser_x + 17, y + 4), "DN40", 1.8)
        c.text((riser_x - 3, y + 16), f"DN{water_riser_dn(index)}", 1.8, "MR")
        for k in range(8):
            x = riser_x + 56 + k * 11
            c.line((x, y), (x, y - 6), CW)
            c.rect(x - 2, y - 12, x + 5, y - 6, "M-EQPM")
            c.text((x + 1.5, y - 9), "WH", 1.3, "MC")
            c.line((x + 1.5, y - 12), (x + 1.5, y - 16), HW)
        c.text((riser_x + 146, y), "cold to apartments 01-08", 1.7)
        c.text((riser_x + 146, y - 12), "hot from each heater", 1.7)
        if index < 2:
            box(c, riser_x + 19.5, y, 6, 6, "PRV", size=1.1, layer="M-EQPM")
    c.table((30, 92), (80, 60), [
        ("DESIGN DATA", ""),
        ("Residents", f"{PEOPLE:.0f}"),
        ("Daily demand at 200 L per person", f"{DAILY_M3:.0f} m3"),
        ("Storage, ground and roof tank", f"{DAILY_M3 * 1.5:.0f} m3, 36 h"),
        ("Booster duty", "7.5 L/s at 3 bar, duty and standby"),
    ], row_h=6.5, size=2.1)
    c.table((200, 92), (80, 60), [
        ("PIPEWORK", ""),
        ("Cold water, mains and risers", "PP-R PN20"),
        ("Hot water, in apartments", "PP-R PN20, insulated 19 mm"),
        ("Water heater", "80 L electric, one per apartment"),
        ("Pressure reducing valves", "L1 and L2, set at 4 bar"),
    ], row_h=6.5, size=2.1)
    legend(c, 380, 90, ((CW, "Cold water"), (HW, "Hot water"), (lambda cv, at: valve(cv, at), "Isolating valve"), (lambda cv, at: check_valve(cv, at), "Non-return valve"), (lambda cv, at: pump(cv, at, r=3), "Pump")), step=9)
    head = Head("MEP-PL-001", ("COLD AND HOT WATER", "RISER DIAGRAM"), MEP_DESIGN, "MEP", "NTS", "11 MAR 2026", (
        "Potable water fittings approved by the utility.",
        "Tanks lined, with overflow, drain and warning pipe.",
        "Disinfect and test the system before handover.",
        "Pressure test at 1.5 times working pressure for 2 h.",
        "Hammer arresters at the top of each riser.",
    ), ("MEP-PL-002  Pump room", "MEP-PL-101  Typical bathroom"), schematic=True)
    return finish(sheet, head, revision)


def _iso(x, y, z):
    """Isometric projection of a point in mm, onto the paper at 1:20."""
    a = math.radians(30)
    return (560 + (x - y) * math.cos(a) / 20, 300 + ((x + y) * math.sin(a) + z) / 20)


def _bathrooms():
    """The bathroom of each apartment on the plate."""
    import building as b

    boxes = []
    for x0, face, side, _, _ in b.units():
        ya, yb = face + side * 100, face + side * 2400
        boxes.append((x0 + 4950, min(ya, yb), x0 + 7100, max(ya, yb)))
    return tuple(boxes)


BATHROOMS = _bathrooms()


def bathroom(revision: str):
    """The bathroom of an apartment, 2150 x 2300 inside, as on ARC-GA-101."""
    sheet = start()
    from symbols import basin, door, floor_drain, tiles, wall, wc
    v = sheet.view(20, (30, 240, 250, 330), (1100, 1300))
    tiles(v, 0, 0, 2150, 2300, 600, 600)
    wall(v, -100, -100, 0, 2400, "BLOCK-LIGHT")
    wall(v, 2150, -100, 2350, 2400, "BLOCK-LIGHT")
    wall(v, -100, 2300, 2150, 2400, "BLOCK-LIGHT")
    wall(v, -100, -100, 2150, 0, "BLOCK-LIGHT")
    door(v, (0, 750), 800, 90, -90)
    wc(v, (2150, 1800), 270)
    basin(v, (450, 250), 180)
    v.rect(1050, 0, 2150, 1100, "A-FLOR-FIXT")
    v.line((1050, 0), (2150, 1100), "A-FLOR-FIXT", 13)
    for at in ((1600, 550), (700, 1500)):
        floor_drain(v, at)
    v.pline([(-60, 2000), (-60, 250), (450, 250)], CW)
    v.pline([(-30, 2000), (-30, 300), (400, 300)], HW)
    v.pline([(2200, 2300), (2200, 1800), (2150, 1800)], CW)
    v.pline([(2150, 1750), (1900, 1750), (1900, 2350)], SOIL, weight=70)
    v.pline([(450, 250), (700, 1500), (1900, 2000)], WASTE)
    v.line((1600, 550), (700, 1500), WASTE)
    v.circle((1900, 2350), 110, "E-CONT")
    v.dims([0, 1050, 2150], 2750, "x", 2400)
    v.dims([0, 1100, 1800, 2300], 2700, "y", 2350)
    v.leader((1900, 2350), (1400, 2600), ["SOIL STACK Ø110"], 1.9, "left")
    v.text((1600, 850), "SHOWER", 2.2, "MC", bold=True)
    v.text((1600, 1800), "WC", 2.2, "MC", bold=True)
    sheet.paper.title((45, 250), 1, "PLAN - TYPICAL BATHROOM", "1:20", 110)
    c = sheet.paper
    def iso(dx, x, y, z):
        px, py = _iso(x, y, z)
        return px + dx, py

    def room(dx):
        floor = ((0, 0), (2150, 0), (2150, 2300), (0, 2300))
        for (ax, ay), (bx, by) in zip(floor, floor[1:] + floor[:1]):
            c.line(iso(dx, ax, ay, 0), iso(dx, bx, by, 0), "A-DETL-THIN")
        c.line(iso(dx, 0, 2300, 0), iso(dx, 0, 2300, 2400), "A-DETL-THIN")

    def run(dx, layer, *points):
        c.pline([iso(dx, *p) for p in points], layer, weight=50)

    def end(dx, point, label, side=1, up=0.0):
        x, y = iso(dx, *point)
        c.circle((x, y), 0.9, "E-CONT")
        c.text((x + 3 * side, y + up), label, 2.0, "ML" if side > 0 else "MR")

    c.text((330, 560), "ISOMETRIC: WATER SUPPLY", 3.0, bold=True)
    room(-190)
    run(-190, CW, (0, 2300, 2200), (0, 1900, 2200), (0, 1900, 800))
    run(-190, CW, (0, 1900, 2200), (0, 300, 2200), (450, 0, 2200), (450, 0, 600))
    run(-190, CW, (450, 0, 2200), (2150, 0, 2200), (2150, 1800, 2200), (2150, 1800, 1000))
    end(-190, (0, 1900, 800), "Shower mixer DN15", -1)
    end(-190, (450, 0, 600), "Basin DN15", 1)
    end(-190, (2150, 1800, 1000), "WC cistern DN15", 1)
    end(-190, (0, 2300, 2200), "From meter DN20", 1, 4)
    run(-190, HW, (0, 2300, 2450), (0, 1700, 2450), (0, 1700, 800))
    run(-190, HW, (0, 1700, 2450), (0, 300, 2450), (550, 0, 2450), (550, 0, 600))
    end(-190, (550, 0, 600), "Basin hot", 1, -4)
    end(-190, (0, 2300, 2450), "From water heater", -1, 2)
    c.text((520, 560), "ISOMETRIC: DRAINAGE", 3.0, bold=True)
    room(20)
    run(20, SOIL, (2150, 1800, 200), (1900, 1800, 0), (1900, 2300, -150), (1900, 2300, -900))
    run(20, WASTE, (450, 0, 450), (450, 0, -80), (700, 1500, -150), (1900, 2000, -250), (1900, 2300, -300))
    run(20, WASTE, (1600, 550, 0), (700, 1500, -150))
    run(20, VENT, (1900, 2300, -150), (1900, 2300, 2700))
    end(20, (2150, 1800, 200), "WC Ø110", 1)
    end(20, (450, 0, 450), "Basin Ø32", -1)
    end(20, (1600, 550, 0), "Shower trap Ø50", 1)
    end(20, (1900, 2300, 2700), "Vent Ø50 to roof", 1)
    end(20, (1900, 2300, -900), "Soil stack Ø110", 1)
    c.table((30, 215), (60, 26, 26, 26), [
        ("APPLIANCE", "COLD", "HOT", "WASTE"),
        ("Wash basin", "DN15", "DN15", "Ø32"),
        ("Water closet", "DN15", "-", "Ø110"),
        ("Shower", "DN15", "DN15", "Ø50"),
        ("Floor drain, trapped", "-", "-", "Ø75"),
    ], row_h=7, size=2.2, title="CONNECTIONS")
    c.table((200, 215), (110, 50), [
        ("INSTALLATION HEIGHTS", "ABOVE FFL mm"),
        ("Basin water points", "600"),
        ("Basin waste", "450"),
        ("Shower mixer", "1100"),
        ("Shower head", "2100"),
        ("WC cistern supply", "1000"),
    ], row_h=7, size=2.2)
    legend(c, 390, 130, ((CW, "Cold water"), (HW, "Hot water"), (SOIL, "Soil"), (WASTE, "Waste"), (VENT, "Vent")))
    head = Head("MEP-PL-101", ("TYPICAL BATHROOM", "PLAN AND ISOMETRIC"), PLUMBING, "MEP", "1:20", "17 DEC 2026", (
        "Waterproofing and flood test before tiling.",
        "Falls: soil 1:40, waste 1:40, to the stack.",
        "Isolating valve on cold and hot at the bathroom entry.",
        "No joint in pipe buried in the floor screed.",
        "Floor drains with 75 mm water seal.",
    ), ("ARC-GA-101  General arrangement", "MEP-PL-003  Drainage riser"), status="SHOP DRAWING", area=BATHROOMS)
    return finish(sheet, head, revision)


def pump_room(revision: str):
    sheet = start()
    from symbols import door, wall
    v = sheet.view(50, (30, 190, 440, 385), (5200, 3600))
    wall(v, -200, -200, 10700, 0)
    wall(v, -200, 0, 0, 7000)
    wall(v, 10500, 0, 10700, 7000)
    wall(v, -200, 7000, 8600, 7200)
    wall(v, 9800, 7000, 10700, 7200)
    door(v, (8600, 7200), 1200, 0, 90)
    for x, name in ((300, "CELL 1"), (3300, "CELL 2")):
        v.rect(x, 300, x + 2800, 4800, "M-EQPM", 70)
        v.line((x, 300), (x + 2800, 4800), "A-DETL-THIN")
        v.text((x + 1400, 2900), name, 2.6, "MC", bold=True)
        v.text((x + 1400, 2500), f"{DAILY_M3 / 2:.0f} m3", 2.2, "MC")
        v.rect(x + 1900, 3900, x + 2500, 4500, "A-HIDDEN")
    for i, y in enumerate((1000, 2500)):
        v.rect(7600, y, 9000, y + 700, "M-EQPM", 50)
        v.circle((8000, y + 350), 260, "M-EQPM")
        v.text((8300, y + 900), f"TP-{i + 1}", 2.2, "MC", bold=True)
        v.line((6600, y + 350), (7600, y + 350), CW)
        v.line((9000, y + 350), (9600, y + 350), CW)
        for x in (6900, 7300):
            v.pline([(x - 120, y + 260), (x - 120, y + 440), (x + 120, y + 260), (x + 120, y + 440)], "M-EQPM", True)
    v.line((9600, 1350), (9600, 6000), CW)
    # suction: one header, fed by each cell through its own valve
    v.line((6600, 150), (6600, 2850), CW, 100)
    v.text((6450, 2100), "SUCTION HEADER DN100", 1.9, "MC", 90)
    v.pline([(1700, 300), (1700, 150), (6600, 150)], CW)
    v.line((6100, 800), (6600, 800), CW)
    for x, y in ((2100, 150), (6350, 800)):
        v.pline([(x - 120, y - 90), (x - 120, y + 90), (x + 120, y - 90), (x + 120, y + 90)], "M-EQPM", True)
    # supply from the meter, to a float valve in each cell
    v.pline([(1900, 7000), (1900, 4800)], CW)
    v.pline([(1900, 5200), (4700, 5200), (4700, 4800)], CW)
    for x in (1900, 4700):
        v.circle((x, 4650), 130, "M-EQPM")
    v.text((2050, 6600), "INCOMING SUPPLY DN50", 1.9)
    v.text((3300, 5350), "FLOAT VALVE IN EACH CELL", 1.8, "MC")
    v.text((9750, 4300), "TO ROOF TANK DN65", 1.9, "MC", 90)
    v.rect(7600, 5300, 9000, 5900, "E-CONT", 50)
    v.text((8300, 5600), "CONTROL PANEL", 1.9, "MC")
    v.rect(300, 5600, 1500, 6700, "A-HIDDEN")
    v.text((900, 6150), "SUMP", 2.0, "MC")
    v.line((1500, 6150), (7000, 6150), WASTE)
    v.text((4200, 6300), "FALL 1:100 TO SUMP", 1.9, "MC")
    v.dims([0, 300, 3100, 3300, 6100, 7600, 9000, 10500], 8000, "x", 7300)
    v.dims([0, 300, 4800, 7000], -700, "y", -300)
    sheet.paper.title((45, 196), 1, "BASEMENT PUMP ROOM - GRIDS 1-2 / C-D", "1:50", 170)
    c = sheet.paper
    c.table((490, 560), (22, 94, 20, 26, 20), [
        ("TAG", "EQUIPMENT", "No.", "DUTY", "kW"),
        ("TP", "Transfer pump, vertical multistage", "2", "4 L/s, 55 m", "5.5"),
        ("BP", "Booster set on the roof, variable speed", "2", "7.5 L/s, 30 m", "5.5"),
        ("SP", "Submersible sump pump", "2", "3 L/s, 8 m", "1.1"),
        ("PV", "Pressure vessel", "1", "300 L, 10 bar", "-"),
        ("LS", "Level switches and alarms", "8", "-", "-"),
    ], row_h=7, size=2.1, title="EQUIPMENT SCHEDULE")
    c.table((490, 490), (90, 92), [
        ("CONTROLS", ""),
        ("Start transfer pump", "Roof tank at 70 %"),
        ("Stop transfer pump", "Roof tank at 95 %"),
        ("Dry run protection", "Ground tank below 10 %"),
        ("Duty changeover", "Every start"),
        ("Alarms to the BMS", "Low level, high level, pump fault, flood"),
    ], row_h=7, size=2.1)
    legend(c, 30, 160, ((CW, "Water pipe"), (WASTE, "Drain to sump"), ("M-EQPM", "Tank and pump"), ("A-HIDDEN", "Access hatch or sump"), ("A-WALL", "Wall")))
    head = Head("MEP-PL-002", ("WATER PUMP ROOM", "AND GROUND TANK"), PLUMBING, "MEP", "1:50", "15 APR 2026", (
        "Tank walls independent of the building structure where they hold drinking water.",
        "Two cells so that one can be cleaned in service.",
        "Pumps on inertia bases with flexible connections.",
        "Door sill raised 150 mm to hold a leak.",
        "Ventilate the room at 6 air changes an hour.",
    ), ("MEP-PL-001  Water riser",), status="SHOP DRAWING", area=((0, 12000, 7200, 17750),))
    return finish(sheet, head, revision)


def drainage_riser(revision: str):
    sheet = start()
    c = sheet.paper
    ys = floor_lines(c, 30, 660, 110, 33, FLOORS)
    for stack in range(8):
        x = 110 + stack * 68
        c.line((x, ys["GF"] - 12), (x, ys["RF"] + 14), SOIL, 70)
        c.line((x + 18, ys["L1"]), (x + 18, ys["RF"] + 14), WASTE, 50)
        c.line((x + 9, ys["L1"] + 4), (x + 9, ys["RF"] + 8), VENT)
        c.line((x, ys["RF"] + 8), (x + 9, ys["RF"] + 8), VENT)
        for cap in (x, x + 18):
            c.pline([(cap - 3, ys["RF"] + 14), (cap, ys["RF"] + 18), (cap + 3, ys["RF"] + 14)], "M-EQPM")
        c.text((x + 9, ys["RF"] + 24), f"S{stack + 1} / W{stack + 1}", 2.2, "MC", bold=True)
        for name in TYPICAL:
            y = ys[name] + 8
            c.line((x - 14, y + 4), (x, y), SOIL)
            c.line((x + 34, y + 4), (x + 18, y), WASTE)
            c.circle((x - 15, y + 5), 1.6, "M-EQPM")
            c.circle((x + 35, y + 5), 1.6, "M-EQPM")
        # the foot of the stack drops onto the main drain below the ground floor
        c.line((x, ys["GF"] - 12), (x, ys["GF"] - 20 - 4 * (x - 110) / 510), SOIL, 70)
    c.line((110, ys["GF"] - 20), (625, ys["GF"] - 24.04), SOIL, 90)
    for x in (200, 340, 480, 620):
        c.rect(x - 5, ys["GF"] - 28, x + 5, ys["GF"] - 18, "M-EQPM")
        c.text((x, ys["GF"] - 32), f"MH{(x - 60) // 140}", 2.0, "MC", bold=True)
    c.text((640, ys["GF"] - 24), "TO SEWER", 2.0)
    c.table((30, 72), (30, 50, 50, 50), [
        ("PIPE", "SIZE", "MATERIAL", "FALL"),
        ("Soil stack", "Ø110", "uPVC, sound insulated", "Vertical"),
        ("Waste stack", "Ø75", "uPVC", "Vertical"),
        ("Vent", "Ø50", "uPVC", "Rising to roof"),
        ("Drain below ground", "Ø160", "uPVC SN8", "1:80"),
    ], row_h=7, size=2.1)
    legend(c, 260, 72, ((SOIL, "Soil pipe"), (WASTE, "Waste pipe"), (VENT, "Vent pipe"), (lambda cv, at: cv.circle(at, 1.8, "M-EQPM"), "Connection from an apartment")), step=9)
    c.text((440, 72), "Each pair of stacks serves one apartment bathroom and kitchen line, 01 to 08.", 2.2)
    c.text((440, 66), "Access fittings at every third floor and at the foot of each stack.", 2.2)
    head = Head("MEP-PL-003", ("DRAINAGE RISER", "DIAGRAM"), MEP_DESIGN, "MEP", "NTS", "25 MAR 2026", (
        "Drainage to BS EN 12056, two pipe system.",
        "Fire collars at every slab the stacks cross.",
        "Vents end 2000 mm above the roof, away from intakes.",
        "Water test each floor before closing the duct.",
        "Grease and oil traps for the podium car park by others.",
    ), ("MEP-PL-101  Typical bathroom", "MEP-PL-201  Roof drainage"), schematic=True)
    return finish(sheet, head, revision)


def roof_drainage(revision: str):
    sheet = start()
    v = plan(sheet, "ROOF DRAINAGE PLAN", grey=False)
    v.rect(-150, -300, b.WIDTH + 150, b.DEPTH + 300, "A-WALL")
    outlets = [(x, y) for x in (900, 14400, 25100, 38600) for y in (900, 16900)]
    ridge = 8900
    v.line((0, ridge), (b.WIDTH, ridge), "A-HIDDEN")
    v.text((19750, ridge + 250), "HIGH POINT  +39.720", 2.2, "MC", bold=True)
    for x in (7650, 19750, 31850):
        v.line((x, 0), (x, b.DEPTH), "A-HIDDEN")
    for i, (x, y) in enumerate(outlets, 1):
        v.circle((x, y), 200, "M-EQPM")
        v.circle((x, y), 90, "M-EQPM")
        v.text((x + 350, y), f"RWO{i}  Ø110", 1.9)
        v.spot_level((x + 350, y + (600 if y < 5000 else -600)), "+39.620")
        sx = x + (2900 if x in (900, 25100) else -2900)
        for sy in (y + (3500 if y < 5000 else -3500),):
            v.line((sx, sy), ((sx + x) / 2, (sy + y) / 2), "A-ANNO-SYMB")
            v.dot(((sx + x) / 2, (sy + y) / 2), 100, "A-ANNO-SYMB")
            v.text((sx, sy + (200 if y < 5000 else -200)), "1:100", 1.9, "MC")
    for x, y, w in ((2600, 2200, 6000), (8400, 2200, 6000), (27000, 2200, 9000)):
        v.rect(x, y, x + w, y + 2600, "A-HIDDEN")
        v.text((x + w / 2, y + 1300), "PLANT PLINTH", 1.8, "MC")
    c = sheet.paper
    area = (b.WIDTH + 300) * (b.DEPTH + 600) / 1e6
    flow = area * 75.3 / 3600
    c.table((30, 190), (90, 50), [
        ("RAINFALL DESIGN", ""),
        ("Roof area", f"{area:.0f} m2"),
        ("Intensity, 100 year, 30 minutes", "75.3 mm/h"),
        ("Total flow", f"{flow:.1f} L/s"),
        ("Outlets provided", "8 No. Ø110"),
        ("Flow per outlet", f"{flow / 8:.1f} L/s, capacity 4.5 L/s"),
        ("Overflow", "Scupper at +39.750, one per parapet side"),
    ], row_h=7, size=2.2)
    legend(c, 240, 195, ((lambda cv, at: cv.circle(at, 2.5, "M-EQPM"), "Rainwater outlet"), ("A-HIDDEN", "Ridge and valley of the screed"), (lambda cv, at: cv.dot(at, 1.2, "A-ANNO-SYMB"), "Fall direction")))
    head = Head("MEP-PL-201", ("ROOF DRAINAGE",), MEP_DESIGN, "MEP", "1:75", "15 APR 2026", (
        "Falls 1:100 minimum, formed in the screed.",
        "Outlets with leaf guards, dressed into the waterproofing.",
        "Downpipes in the risers, to the storm water network.",
        "Rainwater is never connected to the foul drain.",
        "Flood test the roof for 48 hours before finishes.",
    ), ("STR-RF-501  Roof level framing", "MEP-PL-003  Drainage riser"))
    return finish(sheet, head, revision)
