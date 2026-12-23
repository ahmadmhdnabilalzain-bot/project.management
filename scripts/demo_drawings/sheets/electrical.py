"""Power: single line diagram, substation, main board, floor board schedule, generator."""

from __future__ import annotations

import loads
from kit import CONSULTANT, MEP_DESIGN, MEP_SITE, Head, box, breaker, finish, legend, start

# Outgoing ways of the main board: (ref, name, breaker, A, cable, demand kW)
FLOORS_KW = loads.FLOORS * loads.floor_kw() * 0.9


def _plant(*names):
    return sum(p[1] * p[2] for p in loads.PLANT if p[0] in names)


FEEDERS = (
    ("F1", "Rising busbar to floor boards, L1-L10", "MCCB", 1000, "1000 A busbar trunking", FLOORS_KW),
    ("F2", "Chiller 1", "MCCB", 160, "4C x 70 + E35 XLPE/SWA", _plant("Chiller 1")),
    ("F3", "Chiller 2", "MCCB", 160, "4C x 70 + E35 XLPE/SWA", _plant("Chiller 2")),
    ("F4", "Chilled water pumps (MCC-R)", "MCCB", 63, "4C x 16 + E16 XLPE/SWA", _plant("Chilled water pumps, duty and standby")),
    ("F5", "Landlord board, podium and GF", "MCCB", 63, "4C x 16 + E16 XLPE/SWA", _plant("Landlord small power")),
    ("F6", "Essential board EMDB, through ATS", "MCCB", 630, "2 x 4C x 185 + E185 XLPE/SWA",
     sum(p[1] * p[2] for p in loads.PLANT if p[3])),
    ("F7", f"Capacitor bank, {loads.CAPACITOR_KVAR} kVAr", "MCCB", 250, "4C x 150 XLPE", 0.0),
    ("F8", "Spare", "MCCB", 400, "-", 0.0),
)
EMDB = (
    ("E1", "Fire pump, electric", 250, "4C x 120 FR", float(loads.FIRE_PUMP_KW)), ("E2", "Jockey pump", 16, "4C x 4 FR", 2.2),
    ("E3", "Lifts 1 and 2", 63, "4C x 16 FR", 22.0), ("E4", "Stair pressurisation", 40, "4C x 10 FR", 11.0),
    ("E5", "Car park jet and extract fans", 40, "4C x 10 FR", 15.0), ("E6", "Domestic water pumps", 32, "4C x 6", 11.0),
    ("E7", "Common and emergency lighting", 63, "4C x 16 FR", 24.0),
)


def _transformer(c, x, y):
    c.circle((x, y + 4), 6, "E-CONT")
    c.circle((x, y - 4), 6, "E-CONT")
    c.text((x, y + 5.5), "Δ", 3, "MC")
    c.text((x, y - 5.5), "Y", 3, "MC")


def sld(revision: str):
    sheet = start()
    c = sheet.paper
    connected, demand, essential = loads.totals()
    bus_y = 390
    c.text((40, 562), "UTILITY 11 kV RING", 2.6, bold=True)
    c.line((40, 552), (150, 552), "E-CONT")
    c.text((40, 547), "Incoming 1", 1.9)
    c.text((150, 547), "Ring out", 1.9, "MR")
    c.line((95, 552), (95, 540), "E-CONT")
    breaker(c, (95, 536), "RMU, SF6, 630 A, 21 kA")
    c.line((95, 532), (95, 516), "E-CONT")
    breaker(c, (95, 512), "Transformer switch, 200 A, fused")
    c.line((95, 508), (95, 489), "E-CONT")
    c.text((99, 498), "11 kV, 3C x 70 XLPE/SWA", 1.8)
    _transformer(c, 95, 479)
    c.text((106, 483), "TX-1  1000 kVA", 2.4, bold=True)
    c.text((106, 478), "11 / 0.4 kV, Dyn11, cast resin", 1.9)
    c.text((106, 473), "Z = 6 %, AN, IP23", 1.9)
    c.line((95, 469), (95, 440), "E-CONT")
    c.text((99, 455), "1600 A busbar trunking, 4P + E", 1.8)
    breaker(c, (95, 436), "ACB 1600 A, 4P, 50 kA, LSIG")
    c.line((95, 432), (95, bus_y), "E-CONT")
    box(c, 45, 455, 26, 12, "kWh", "CT 1600/5", size=1.8)
    c.line((58, 455), (95, 455), "A-HIDDEN")
    c.line((60, bus_y), (600, bus_y), "E-CONT", 140)
    c.text((60, bus_y + 4), "MAIN DISTRIBUTION BOARD MDB - 400/230 V, 50 Hz, 1600 A, 50 kA, form 4b", 2.4, bold=True)
    step = 66
    for i, (ref, name, kind, rating, cable, kw) in enumerate(FEEDERS):
        x = 80 + i * step
        c.line((x, bus_y), (x, 372), "E-CONT")
        breaker(c, (x, 368), f"{rating} A")
        c.line((x, 364), (x, 330), "E-CONT")
        c.text((x - 2, 347), cable, 1.6, "BC", 90)
        words = name.split(" ")
        cut = (len(words) + 1) // 2
        lines = [ref, " ".join(words[:cut]), " ".join(words[cut:]), f"{kw:.0f} kW" if kw else "-"]
        box(c, x, 318, 62, 24, *lines, size=1.8)
    # essential board and generator
    x = 80 + 5 * step
    c.line((x, 306), (x, 252), "E-CONT")
    box(c, x, 243, 44, 18, "ATS 630 A, 4P", "mains / generator")
    c.circle((x + 110, 243), 10, "E-CONT")
    c.text((x + 110, 243), "G", 5, "MC", bold=True)
    c.text((x + 110, 228), f"Generator {loads.GENERATOR_KVA} kVA, 400 V", 2.0, "MC", bold=True)
    c.text((x + 110, 224), "standby, starts within 15 s", 1.8, "MC")
    c.line((x + 22, 243), (x + 100, 243), "E-CONT")
    breaker(c, (x + 61, 243 + 0.1))
    c.line((x, 234), (x, 196), "E-CONT")
    c.line((150, 196), (560, 196), "E-CONT", 100)
    c.text((150, 200), "ESSENTIAL BOARD EMDB - 630 A, 25 kA", 2.4, bold=True)
    for i, (ref, name, rating, cable, kw) in enumerate(EMDB):
        ex = 170 + i * 62
        c.line((ex, 196), (ex, 182), "E-CONT")
        breaker(c, (ex, 178), f"{rating} A")
        c.line((ex, 174), (ex, 146), "E-CONT")
        c.text((ex - 2, 160), cable, 1.6, "BC", 90)
        words = name.split(" ")
        cut = (len(words) + 1) // 2
        box(c, ex, 134, 58, 24, ref, " ".join(words[:cut]), " ".join(words[cut:]), f"{kw:g} kW", size=1.8)
    c.table((40, 105), (90, 40), [
        ("LOAD SUMMARY", ""),
        ("Total connected load", f"{connected:.0f} kW"),
        ("Maximum demand after diversity", f"{demand:.0f} kW"),
        (f"Maximum demand at {loads.PF} power factor", f"{demand / loads.PF:.0f} kVA"),
        ("Transformer rating", f"{loads.TRANSFORMER_KVA} kVA"),
        ("Transformer loading", f"{demand / loads.PF / loads.TRANSFORMER_KVA:.0%}"),
        ("Essential load on the generator", f"{essential:.0f} kW"),
    ], row_h=6, size=2.1)
    legend(c, 250, 100, (
        (lambda cv, at: breaker(cv, at), "Circuit breaker"),
        (lambda cv, at: cv.circle(at, 3, "E-CONT"), "Source: generator or transformer winding"),
        ("E-CONT", "Power cable or busbar"),
        ("A-HIDDEN", "Metering and control"),
    ), step=10)
    head = Head("MEP-EL-001", ("ELECTRICAL SINGLE LINE", "DIAGRAM, LV AND 11 kV"), MEP_DESIGN, "MEP", "NTS", "12 MAR 2026", (
        "400/230 V, 3 phase, 4 wire, 50 Hz, TN-S earthing.",
        "Cables copper, XLPE/SWA/LSOH. FR means fire resistant to BS 6387 CWZ.",
        "Prospective fault current at MDB to be confirmed with the utility before ordering.",
        "Discrimination study by the contractor before manufacture.",
        "Capacitor bank keeps the power factor above 0.95.",
        "Read with MEP-EL-002, 003 and 004.",
    ), ("MEP-EL-002  Substation layout", "MEP-EL-003  Main distribution board", "MEP-EL-004  Floor board schedule"), schematic=True)
    return finish(sheet, head, revision)


def _transformer_room_section(sheet) -> None:
    """Section B-B: y runs from the back wall (0) to the door wall (5000), looking west."""
    s = sheet.view(40, (478, 200, 200, 170), (2500, 1450))
    for z1, z2 in ((-300, 0), (3300, 3500)):
        s.area(-300, z1, 5300, z2, "CONC", "A-DETL-PATT")
        s.rect(-300, z1, 5300, z2, "S-CONC")
    # back wall with the high outlet louvre, door wall with the low inlet louvre in the door
    for z1, z2 in ((0, 2400), (3100, 3300)):
        s.area(-200, z1, 0, z2, "BLOCK", "A-DETL-PATT")
        s.rect(-200, z1, 0, z2, "A-WALL")
    s.area(5000, 2100, 5200, 3300, "BLOCK", "A-DETL-PATT")
    s.rect(5000, 2100, 5200, 3300, "A-WALL")
    s.rect(5060, 0, 5140, 2100, "A-DOOR")
    for z in range(2450, 3100, 100):
        s.line((-200, z), (0, z + 60), "M-DUCT")
    for z in range(200, 900, 100):
        s.line((5060, z + 60), (5140, z), "M-DUCT")
    s.rect(900, 150, 2000, 2200, "M-EQPM", 70)
    for y in (1050, 1850):
        s.circle((y, 75), 75, "M-EQPM")
    s.text((1450, 1250), "TX-1", 2.4, "MC", bold=True)
    s.text((1450, 950), "1000 kVA", 1.8, "MC")
    s.rect(300, -250, 700, 0, "A-HIDDEN")
    s.pline([(500, -120), (750, -120), (750, 500), (900, 500)], "E-ELV-CABL")
    s.pline([(1450, 2200), (1450, 2650), (4900, 2650)], "E-CONT", weight=70)
    s.line((5000, 500), (4200, 500), "M-DUCT", 50)
    s.solid([(4200, 500), (4350, 560), (4350, 440)], "M-DUCT")
    s.text((4200, 700), "COOL AIR IN", 1.8, "MC")
    s.line((800, 2850), (100, 2850), "M-DUCT", 50)
    s.solid([(100, 2850), (250, 2910), (250, 2790)], "M-DUCT")
    s.text((900, 2850), "HOT AIR OUT", 1.8, "ML")
    s.text((3500, 2780), "LV BUSBAR TO MDB", 1.8, "MC")
    s.text((-350, 3200), "LOUVRE 1000 x 700", 1.6, "MR")
    s.leader((5100, 600), (5500, 1200), ["DOOR LOUVRE", "1000 x 700"], 1.7)
    s.leader((550, -200), (1300, -700), ["CABLE TRENCH 400 x 250"], 1.8)
    s.dims([0, 900, 2000, 5000], -950, "x", -300)
    s.dims([0, 2200, 3300], -650, "y", -200)
    sheet.paper.title((495, 198), "B", "SECTION B-B, TRANSFORMER ROOM", "1:40", 130)


def substation(revision: str):
    sheet = start()
    v = sheet.view(40, (30, 205, 440, 370), (5600, 2900))
    from symbols import door, wall
    # RMU room, transformer room, LV room: ground floor, grids 1 to 3 / A-B
    wall(v, -200, -200, 11400, 0)
    for x in (-200, 2800, 6400):
        wall(v, x, 0, x + 200, 5000)
    wall(v, 11200, 0, 11400, 5000)
    for a, b in ((-200, 700), (2100, 3600), (5600, 9000), (10200, 11400)):
        wall(v, a, 5000, b, 5200)
    door(v, (700, 5200), 700, 0, 90)
    door(v, (2100, 5200), 700, 180, -90)
    door(v, (3600, 5200), 1000, 0, 90)
    door(v, (5600, 5200), 1000, 180, -90)
    door(v, (9000, 5200), 1200, 0, 90)
    v.rect(500, 600, 2300, 1500, "M-EQPM", 50)
    v.text((1400, 1050), "RMU 11 kV", 2.2, "MC", bold=True)
    v.rect(3700, 900, 5500, 2000, "M-EQPM", 70)
    for x in (4000, 4600, 5200):
        v.circle((x, 1450), 240, "E-CONT")
    v.text((4600, 2300), "TX-1  1000 kVA", 2.2, "MC", bold=True)
    for i, (w, name) in enumerate(((800, "INCOMER"), (600, "OUT 1"), (600, "OUT 2"), (800, "CAP."), (800, "ATS / EMDB"))):
        x = 6900 + sum((800, 600, 600, 800, 800)[:i])
        v.rect(x, 800, x + w, 1600, "E-CONT")
        v.text((x + w / 2, 1200), name, 1.6, "MC")
    v.line((6900, 1600), (10500, 1600), "E-CONT", 50)
    for x1, x2 in ((500, 2300), (3700, 5500)):
        v.rect(x1, 300, x2, 700, "A-HIDDEN")
    v.line((2300, 1050), (3700, 1050), "E-ELV-CABL")
    v.line((5500, 1450), (6900, 1450), "E-ELV-CABL")
    v.text((1400, 3900), "RMU ROOM", 2.6, "MC", bold=True)
    v.text((4600, 3900), "TRANSFORMER ROOM", 2.6, "MC", bold=True)
    v.text((8800, 3900), "LV ROOM", 2.6, "MC", bold=True)
    v.text((8800, 3550), "FFL +0.150", 2.0, "MC")
    v.dims([-200, 0, 2800, 3000, 6400, 6600, 11200, 11400], 6300, "x", 5300)
    v.dims([-200, 11400], 6750, "x", 5300)
    v.dims([0, 5000], -800, "y", -300)
    v.dims([3000, 3700, 5500, 6400], 3000, "x", 2000)
    v.dims([0, 800, 1600, 2800, 5000], 11900, "y", 11500)
    v.dims([0, 900, 2000, 5000], 3350, "y", 3700)
    v.section_mark((4150, 4900), (4150, -900), "B", "002", (-1, 0))
    v.section_mark((8000, 4900), (8000, -900), "A", "002", (1, 0))
    sheet.paper.title((45, 212), 1, "SUBSTATION AND LV ROOM - PLAN", "1:40", 140)
    s = sheet.view(40, (478, 390, 200, 175), (2400, 1450))
    s.area(-300, -300, 5300, 0, "CONC", "A-DETL-PATT")
    s.rect(-300, -300, 5300, 0, "S-CONC")
    s.area(-300, 3300, 5300, 3500, "CONC", "A-DETL-PATT")
    s.rect(-300, 3300, 5300, 3500, "S-CONC")
    for x1, x2 in ((-200, 0), (5000, 5200)):
        s.area(x1, 0, x2, 3300, "BLOCK", "A-DETL-PATT")
        s.rect(x1, 0, x2, 3300, "A-WALL")
    s.rect(800, 0, 1600, 2200, "E-CONT", 50)
    s.text((1200, 1100), "MDB", 2.4, "MC", bold=True)
    s.rect(1000, 2600, 1400, 2700, "E-ELV-DEVC")
    s.line((1200, 2200), (1200, 2600), "E-ELV-CABL")
    s.rect(300, -250, 700, 0, "A-HIDDEN")
    s.text((2900, 1500), "OPERATING", 1.9, "MC")
    s.text((2900, 1350), "SPACE", 1.9, "MC")
    s.dims([0, 800, 1600, 5000], -650, "x", -300)
    s.dims([0, 2200, 2600, 3300], 5750, "y", 5300)
    s.leader((1200, 2650), (2200, 2900), ["CABLE TRAY"], 1.9)
    s.leader((500, -120), (1500, -900), ["CABLE TRENCH 400 x 250"], 1.9)
    sheet.paper.title((495, 388), "A", "SECTION A-A, LV ROOM", "1:40", 110)
    _transformer_room_section(sheet)
    c = sheet.paper
    c.table((30, 190), (60, 40, 40, 90), [
        ("CLEARANCE", "REQUIRED mm", "PROVIDED mm", "REMARK"),
        ("In front of MDB", "1200", "3400", "Draw-out of the ACB"),
        ("Behind MDB", "800", "800", "Rear access, form 4b"),
        ("Transformer to wall, left / right", "600", "700 / 900", "Utility to confirm"),
        ("Transformer to the back wall", "600", "900", "Section B-B, hot air outlet"),
        ("Transformer to the door wall", "1000", "3000", "Withdrawal through the double door"),
        ("Above the transformer", "600", "1100", "Section B-B"),
        ("Room height, clear", "3000", "3300", ""),
    ], row_h=6.5, size=2.1, title="CLEARANCES")
    c.table((280, 190), (14, 110, 30), [
        ("No.", "EQUIPMENT", "MASS kg"),
        ("1", "Ring main unit, SF6, 3 way", "450"),
        ("2", "Cast resin transformer 1000 kVA", "2400"),
        ("3", "Main distribution board, 5 cubicles", "1500"),
        ("4", "Battery and charger for tripping", "80"),
    ], row_h=6.5, size=2.1, title="EQUIPMENT")
    legend(c, 480, 180, (("E-CONT", "Switchgear"), ("E-ELV-CABL", "Cable or busbar route"), ("A-HIDDEN", "Cable trench below floor"), ("A-WALL", "Blockwork wall, 2 h")))
    head = Head("MEP-EL-002", ("SUBSTATION AND LV ROOM", "LAYOUT AND SECTION"), MEP_DESIGN, "MEP", "1:40", "20 MAR 2026", (
        "Ground floor, grids 1 to 3 / A-B, with direct access from the road for the utility.",
        "RMU and transformer rooms are keyed to the utility. Doors open outwards.",
        "Fire rating of walls and floor 2 hours, doors 2 hours.",
        "Ventilation: 0.1 m3/s of air per kW of losses; transformer losses 12 kW.",
        "No water or drain pipe may cross these rooms.",
        "Cable trench with chequered plate cover.",
    ), ("MEP-EL-001  Single line diagram",), area=((0, 0, 11400, 5200),))
    return finish(sheet, head, revision)


def mdb(revision: str):
    sheet = start()
    v = sheet.view(20, (30, 310, 390, 260), (3500, 1150))
    cubicles = (("INCOMER", 800, ["ACB 1600 A"]), ("BUSBAR RISER", 600, ["F1 1000 A"]),
                ("OUTGOING 1", 700, ["F2 160 A", "F3 160 A", "F4 63 A", "F5 63 A"]),
                ("OUTGOING 2", 700, ["F6 630 A", "F8 400 A spare"]),
                ("CAPACITORS", 1200, ["F7 250 A", "125 kVAr", "5 x 25 kVAr"]),
                ("ATS / EMDB", 800, ["ATS 630 A", "EMDB ways E1-E7"]))
    x = 0
    for name, width, items in cubicles:
        v.rect(x, 0, x + width, 2200, "E-CONT", 50)
        v.rect(x + 30, 1900, x + width - 30, 2170, "E-CONT")
        v.text((x + width / 2, 2035), name, 1.8, "MC", bold=True)
        h = 1700 / len(items)
        for i, item in enumerate(items):
            top = 1850 - i * h
            v.rect(x + 50, top - h + 40, x + width - 50, top, "E-CONT", 25)
            v.text((x + width / 2, top - h / 2 + 20), item, 1.8, "MC")
            v.circle((x + width - 110, top - h / 2 + 20), 22, "E-CONT")
        x += width
    v.rect(0, -100, x, 0, "A-DETL")
    widths = [0]
    for _, width, _ in cubicles:
        widths.append(widths[-1] + width)
    v.dims(widths, -280, "x", -100)
    v.dims([0, x], -460, "x", -100)
    v.dims([-100, 0, 1900, 2200], -200, "y", 0)
    sheet.paper.title((40, 316), 1, "MDB FRONT ELEVATION", "1:20", 90)
    c = sheet.paper
    rows = [("WAY", "CIRCUIT", "DEVICE", "RATING A", "CABLE", "DEMAND kW", "CURRENT A")]
    total = 0.0
    for ref, name, kind, rating, cable, kw in FEEDERS:
        total += kw
        rows.append((ref, name, kind, str(rating), cable, f"{kw:.1f}" if kw else "-", f"{loads.amps(kw):.0f}" if kw else "-"))
    rows.append(("", "TOTAL DEMAND", "ACB", "1600", "1600 A busbar trunking", f"{total:.1f}", f"{loads.amps(total):.0f}"))
    c.table((30, 270), (14, 92, 20, 22, 62, 26, 24), rows, row_h=7, size=2.1, title="MDB CIRCUIT SCHEDULE")
    rows = [("WAY", "ESSENTIAL CIRCUIT", "MCCB A", "CABLE", "CONNECTED kW")]
    for ref, name, rating, cable, kw in EMDB:
        rows.append((ref, name, str(rating), cable, f"{kw:g}"))
    rows.append(("", "TOTAL", "630", "", f"{sum(r[4] for r in EMDB):g}"))
    c.table((30, 185), (14, 92, 20, 62, 26), rows, row_h=7, size=2.1, title="EMDB CIRCUIT SCHEDULE (fed from F6 through the ATS)")
    c.table((440, 560), (56, 170), [
        ("BOARD DATA", ""),
        ("Standard", "BS EN 61439-2, type tested assembly"),
        ("Form of separation", "Form 4b, type 6"),
        ("Rated current", "1600 A busbar, 50 kA for 1 s"),
        ("Supply", "400 V, 3 phase + N + PE, 50 Hz"),
        ("Enclosure", "Floor standing, IP42, front and rear access"),
        ("Finish", "Powder coated, RAL 7035"),
        ("Surge protection", "Type 1 + 2 on the incomer"),
        ("Metering", "Multifunction meter on incomer, kWh on F1-F6"),
    ], row_h=7, size=2.1)
    legend(c, 440, 470, (("E-CONT", "Compartment and device"), (lambda cv, at: cv.circle(at, 1.5, "E-CONT"), "Operating handle"), ("A-DETL", "Plinth, 100 mm")))
    head = Head("MEP-EL-003", ("MAIN DISTRIBUTION BOARD", "ELEVATION AND SCHEDULE"), MEP_SITE, "MEP", "1:20", "24 JUL 2026", (
        "Manufacturer's drawings to be approved before fabrication.",
        "Outgoing devices are fixed pattern MCCB; the incomer is a draw-out ACB.",
        "20 % spare space on the busbar, one spare way fitted.",
        "Currents at 400 V and 0.9 power factor.",
        "Lugs and glands sized for the cables shown.",
    ), ("MEP-EL-001  Single line diagram", "MEP-EL-002  Substation layout"), status="SHOP DRAWING", area=((6600, 0, 11400, 5000),))
    return finish(sheet, head, revision)


def floor_board(revision: str):
    sheet = start()
    c = sheet.paper
    rows = [("WAY", "CIRCUIT", "DEVICE", "A", "CABLE mm²", "R kW", "Y kW", "B kW")]
    for way, name, phase, kw, rating, cable in loads.floor_circuits():
        values = [f"{kw:.2f}" if phase == p else "" for p in "RYB"]
        kind = "MCB 1P+N, type C" if way <= 8 else "RCBO 30 mA"
        rows.append((str(way), name, kind, str(rating), f"3 x {cable:g}", *values))
    for way in range(len(rows), 19):
        rows.append((str(way), "Spare" if way < 17 else "Space", "-", "-", "-", "", "", ""))
    phases = loads.floor_phase_kw()
    rows.append(("", "TOTAL PER PHASE", "", "", "", *(f"{phases[p]:.2f}" for p in "RYB")))
    c.table((30, 545), (16, 96, 46, 16, 34, 30, 30, 30), rows, row_h=9, size=2.4, title="PANEL SCHEDULE - SMDB-L5, TYPICAL FOR L1 TO L10")
    spread = (max(phases.values()) - min(phases.values())) / (loads.floor_kw() / 3)
    c.table((30, 340), (90, 50), [
        ("BOARD SUMMARY", ""),
        ("Demand load of the board", f"{loads.floor_kw():.2f} kW"),
        ("Current per phase, balanced", f"{loads.amps(loads.floor_kw()):.0f} A"),
        ("Unbalance between phases", f"{spread:.1%}"),
        ("Incoming device at the busbar tap-off", "125 A MCCB, 4P"),
        ("Busbar of the board", "125 A, 25 kA"),
    ], row_h=7, size=2.2)
    rows = [("APARTMENT CIRCUIT (type 1A and 1B)", "kW")]
    rows += [(name, f"{kw:.1f}") for name, kw in loads.APARTMENT]
    rows += [("Connected load", f"{loads.APARTMENT_KW:.1f}"), (f"Demand at {loads.APARTMENT_DEMAND}", f"{loads.APARTMENT_KW * loads.APARTMENT_DEMAND:.2f}")]
    c.table((200, 340), (90, 30), rows, row_h=7, size=2.2)
    # one line of the board
    x = 420
    c.text((x, 556), "ONE LINE OF THE BOARD", 2.8, bold=True)
    c.line((x + 20, 540), (x + 20, 520), "E-CONT")
    c.text((x + 24, 534), "From rising busbar, tap-off 125 A", 2.0)
    breaker(c, (x + 20, 516), "125 A, 4P")
    c.line((x + 20, 512), (x + 20, 210), "E-CONT", 100)
    for i, (way, name, phase, kw, rating, cable) in enumerate(loads.floor_circuits()):
        y = 500 - i * 21
        c.line((x + 20, y), (x + 40, y), "E-CONT")
        c.line((x + 40, y), (x + 46, y + 3), "E-CONT")
        c.line((x + 46, y), (x + 70, y), "E-CONT")
        c.text((x + 43, y + 6), f"{rating} A", 1.8, "MC")
        c.text((x + 74, y), f"{way}. {name}", 2.1)
        c.text((x + 215, y), phase, 2.4, "MC", bold=True)
    legend(c, 30, 270, (("E-CONT", "Busbar and circuit"), (lambda cv, at: cv.line((at[0] - 3, at[1]), (at[0] + 3, at[1] + 3), "E-CONT"), "Protective device")))
    head = Head("MEP-EL-004", ("FLOOR DISTRIBUTION BOARD", "PANEL SCHEDULE, L1 TO L10"), MEP_DESIGN, "MEP", "NTS", "22 APR 2026", (
        "One board per residential floor, in the electrical riser.",
        "Loads shown are demand loads after diversity.",
        "Apartment meters by the utility in the floor meter cabinet.",
        "All final socket circuits have 30 mA residual current protection.",
        "Phases are balanced to within 5 %.",
        "Label every way; fix a printed schedule inside the door.",
    ), ("MEP-EL-001  Single line diagram",), schematic=True)
    return finish(sheet, head, revision)


def generator(revision: str):
    sheet = start()
    from symbols import door, wall
    v = sheet.view(30, (30, 220, 420, 350), (3800, 2500))
    wall(v, -200, -200, 7800, 0)
    wall(v, -200, 0, 0, 5000)
    wall(v, 7600, 0, 7800, 5000)
    wall(v, -200, 5000, 2600, 5200)
    wall(v, 4200, 5000, 7800, 5200)
    door(v, (2600, 5200), 1600, 0, 90)
    v.rect(1800, 1600, 5000, 2900, "M-EQPM", 70)
    v.rect(2000, 1800, 3400, 2700, "E-CONT")
    v.circle((2700, 2250), 380, "E-CONT")
    v.text((2700, 2250), "G", 5, "MC", bold=True)
    v.rect(3600, 1800, 4800, 2700, "M-EQPM")
    v.text((4200, 2250), "DIESEL", 2.0, "MC")
    v.text((3400, 1300), f"GENERATOR SET {loads.GENERATOR_KVA} kVA", 2.4, "MC", bold=True)
    v.rect(5900, 1700, 7300, 2800, "M-EQPM", 50)
    v.text((6600, 2250), "DAY TANK", 1.9, "MC")
    v.text((6600, 2000), "1000 L", 1.9, "MC")
    v.rect(200, 3600, 1600, 4200, "E-CONT", 50)
    v.text((900, 3900), "ATS 630 A", 2.0, "MC")
    v.line((5000, 2250), (5900, 2250), "M-PIPE-CDRN")
    for x1 in (-200, 7600):
        for y in range(900, 3700, 300):
            v.line((x1, y), (x1 + 200, y + 200), "M-DUCT")
    v.text((250, 650), "AIR INLET LOUVRE", 1.9)
    v.text((7350, 650), "DISCHARGE LOUVRE", 1.9, "MR")
    v.line((5000, 2700), (6200, 4300), "M-DUCT", 70)
    v.line((6200, 4300), (7600, 4300), "M-DUCT", 70)
    v.text((6200, 4550), "EXHAUST Ø150, LAGGED", 1.9, "MC")
    v.dims([0, 1800, 5000, 7600], 6000, "x", 5300)
    v.dims([0, 1600, 2900, 5000], -800, "y", -300)
    sheet.paper.title((45, 228), 1, "GENERATOR ROOM - GROUND FLOOR, GRIDS 5-6 / A-B", "1:30", 190)
    c = sheet.paper
    x = 490
    c.text((x - 10, 560), "CHANGE-OVER SCHEMATIC", 2.8, bold=True)
    box(c, x + 20, 535, 50, 16, "MDB way F6", "mains, normal")
    box(c, x + 130, 535, 50, 16, "Generator", "control panel")
    for dx in (20, 130):
        c.line((x + dx, 527), (x + dx, 494), "E-CONT")
        breaker(c, (x + dx, 510), "630 A, 4P")
    box(c, x + 75, 485, 140, 18, "ATS 630 A, 4 pole, mechanically interlocked", "open transition")
    c.line((x + 75, 476), (x + 75, 450), "E-CONT")
    box(c, x + 75, 441, 90, 18, "EMDB", "essential board")
    c.line((x + 130, 527), (x + 185, 527), "A-HIDDEN")
    c.line((x + 185, 527), (x + 185, 485), "A-HIDDEN")
    c.line((x + 185, 485), (x + 145, 485), "A-HIDDEN")
    c.table((x - 12, 410), (20, 160), [
        ("STEP", "SEQUENCE ON LOSS OF MAINS"),
        ("1", "Mains monitor sees under-voltage for 3 s"),
        ("2", "Start signal to the engine"),
        ("3", "Voltage and frequency stable within 10 s"),
        ("4", "ATS transfers to generator, total under 15 s"),
        ("5", "Fire pump, lifts and fans start in steps of 5 s"),
        ("6", "Mains stable for 5 min: transfer back"),
        ("7", "Engine cools for 5 min and stops"),
    ], row_h=7, size=2.1)
    c.table((30, 190), (80, 60), [
        ("SET DATA", ""),
        ("Standby rating", f"{loads.GENERATOR_KVA} kVA, 400 V, 0.8 pf"),
        ("Essential connected load", f"{loads.totals()[2]:.0f} kW"),
        ("Fuel autonomy", "8 h at full load (day tank and bulk tank)"),
        ("Noise at 1 m from the louvre", "not more than 75 dB(A)"),
        ("Starting", "24 V battery with mains charger"),
    ], row_h=7, size=2.2)
    legend(c, 220, 190, (("M-EQPM", "Equipment"), ("M-DUCT", "Exhaust and louvres"), ("M-PIPE-CDRN", "Fuel line"), ("A-HIDDEN", "Control wiring")))
    head = Head("MEP-EL-005", ("STANDBY GENERATOR AND", "TRANSFER SWITCH"), MEP_DESIGN, "MEP", "1:30", "15 APR 2026", (
        "Set on anti-vibration mounts on a 200 mm plinth.",
        "Fuel tank in a bund of 110 % of its volume.",
        "Exhaust discharges above roof level, away from intakes.",
        "Room walls and door 2 hour fire rated, acoustic lining.",
        "Weekly no-load test, monthly test on load.",
    ), ("MEP-EL-001  Single line diagram",), area=((32300, 0, 39500, 6000),))
    return finish(sheet, head, revision)
