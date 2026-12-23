"""Lighting, socket outlets, cable containment, and earthing with lightning protection."""

from __future__ import annotations

from collections import Counter

import building as b
import loads
from kit import MEP_DESIGN, MEP_SITE, Head, apartments, box, finish, key, legend, plan, start, symbol

REFS = ("ARC-GA-101  General arrangement", "MEP-EL-004  Floor board schedule")


EMERGENCY = ((2400, 9400), (9600, 9400), (19750, 8500), (30000, 9400), (15900, 4400), (23600, 4400))
EXITS = ((15000, 5900), (24500, 5900), (19750, 8000))


def lighting(revision: str):
    sheet = start()
    v = plan(sheet, "LIGHTING LAYOUT - TYPICAL FLOOR, L1 TO L10", furniture=True)
    for number, m, side, depth in apartments():
        # the same points as the reflected ceiling plan
        rooms = (((1900, 3900), (1900, depth - 1700)), ((5400, depth - 2200),), ((6000, 1300),), ((1500, 1400),))
        switches = ((2800, 350), (3950, depth - 3900), (4750, 1150), (2650, 800))
        for index, (points, switch) in enumerate(zip(rooms, switches), 1):
            for point in points:
                symbol(v, "LAMP", m(*point), "E-LITE")
            symbol(v, "SWITCH", m(*switch), "E-CONT")
            a, z = m(*switch), m(*points[0])
            mid = ((a[0] + z[0]) / 2 + 300, (a[1] + z[1]) / 2)
            v.pline([a, mid, z], "E-ELV-CABL")
            if len(points) > 1:
                v.line(m(*points[0]), m(*points[1]), "E-ELV-CABL")
        symbol(v, "BOARD", m(4400, 200), "E-CONT")
        v.text(m(4400, 560), f"DB-{number}", 1.6, "MC", bold=True)
    for x in range(1600, b.WIDTH - 900, 2400):
        symbol(v, "LAMP", (x, b.CORRIDOR[0] + 900), "E-LITE")
    v.line((1600, b.CORRIDOR[0] + 900), (37000, b.CORRIDOR[0] + 900), "E-ELV-CABL")
    v.text((10000, b.CORRIDOR[0] + 1200), "CIRCUIT L1, ON OCCUPANCY SENSORS", 1.8, "MC")
    for x, y in ((15900, 3000), (23600, 3000), (19750, 6200), (16200, 15100), (19700, 15100), (22600, 15100), (19750, 11000)):
        symbol(v, "LAMP", (x, y), "E-LITE")
    for x, y in EMERGENCY:
        symbol(v, "LAMP-EM", (x, y), "E-LITE")
    for x, y in EXITS:
        symbol(v, "EXIT", (x, y), "E-LITE")
    drawn = Counter(e.dxf.name for e in v.space.query("INSERT"))
    bathrooms = len(list(apartments()))
    c = sheet.paper
    c.table((30, 190), (20, 120, 26, 30), [
        ("REF", "LUMINAIRE", "LOAD", "PER FLOOR"),
        ("L1", "Recessed LED downlight 12 W, 3000 K, IP20", "12 W", str(drawn["LAMP"] - bathrooms)),
        ("L2", "Recessed LED downlight 12 W, IP44, bathrooms", "12 W", str(bathrooms)),
        ("EM", "Self-test emergency downlight, 3 h", "5 W", str(drawn["LAMP-EM"])),
        ("EX", "Maintained exit sign", "3 W", str(drawn["EXIT"])),
    ], row_h=7, size=2.1, title="LUMINAIRE SCHEDULE")
    c.table((250, 190), (90, 40, 40), [
        ("AREA", "LUX, MAINTAINED", "CONTROL"),
        ("Living and dining", "150", "Switch"),
        ("Bedroom", "100", "Switch"),
        ("Kitchen worktop", "300", "Switch"),
        ("Corridor and lobby", "100", "Sensor"),
        ("Stairs", "150", "Sensor, 20 % standby"),
    ], row_h=7, size=2.1, title="DESIGN LEVELS")
    legend(c, 450, 195, ((key("LAMP", "E-LITE"), "Luminaire L1 or L2"), (key("LAMP-EM", "E-LITE"), "Emergency EM"), (key("EXIT", "E-LITE"), "Exit sign EX"), (key("SWITCH", "E-CONT"), "Switch"), (key("BOARD", "E-CONT"), "Apartment distribution board"), ("E-ELV-CABL", "Switched circuit, 3 x 1.5 mm2")))
    head = Head("MEP-EL-101", ("LIGHTING LAYOUT", "TYPICAL FLOOR, L1 TO L10"), MEP_DESIGN, "MEP", "1:75", "06 MAY 2026", (
        "Switches at 1200 mm above FFL, on the latch side of doors.",
        "Lighting circuits 1.5 mm2 copper, 10 A protection.",
        "Emergency luminaires on the central battery circuit.",
        "Positions follow the reflected ceiling plan ARC-RCP-210.",
        "IP44 in bathrooms; no switch inside a bathroom.",
    ), REFS + ("ARC-RCP-210 Reflected ceiling plan",))
    return finish(sheet, head, revision)


def small_power(revision: str):
    sheet = start()
    v = plan(sheet, "SOCKET OUTLET AND FIXED APPLIANCE LAYOUT - TYPICAL FLOOR")
    for number, m, side, depth in apartments():
        up = 0 if side > 0 else 180
        down = 180 - up
        points = [((900, depth - 250), down), ((2900, depth - 250), down), ((250, 4300), 270), ((3350, 4300), 90),
                  ((4000, depth - 250), down), ((6850, depth - 250), down), ((2600, 2400), 90)]
        for point, angle in points:
            symbol(v, "SOCKET", m(*point), "E-CONT", angle)
        for point, label in (((400, 900), "CK 32A"), ((400, 2100), "SINK"), ((2100, 250), "WM 16A"), ((6900, 2250), "WH 20A"), ((5200, 2250), "SH")):
            x, y = m(*point)
            v.rect(x - 160, y - 160, x + 160, y + 160, "E-CONT")
            v.text((x + 250, y), label, 1.6)
        symbol(v, "BOARD", m(4400, 200), "E-CONT")
        v.text(m(4400, 560), f"DB-{number}", 1.6, "MC", bold=True)
    for x in (2000, 13000, 26500, 37500):
        symbol(v, "SOCKET", (x, b.CORRIDOR[1] - 100), "E-CONT", 180)
    v.text((10000, 8900), "CLEANERS' SOCKETS, CIRCUIT 11", 1.8, "MC")
    c = sheet.paper
    c.table((30, 190), (22, 100, 24, 30, 24), [
        ("CKT", "APARTMENT FINAL CIRCUIT", "MCB A", "CABLE mm2", "RCD"),
        ("1", "Living and dining sockets, ring", "20", "3 x 2.5", "30 mA"),
        ("2", "Bedroom sockets, radial", "20", "3 x 2.5", "30 mA"),
        ("3", "Kitchen sockets", "20", "3 x 4", "30 mA"),
        ("4", "Cooker", "32", "3 x 6", "30 mA"),
        ("5", "Washing machine", "16", "3 x 2.5", "30 mA"),
        ("6", "Water heater with isolator", "20", "3 x 4", "30 mA"),
        ("7", "Fan coil unit", "10", "3 x 1.5", "30 mA"),
    ], row_h=7, size=2.1, title="APARTMENT BOARD DB-01 TO DB-08")
    c.table((250, 190), (110, 50), [
        ("MOUNTING HEIGHTS", "ABOVE FFL mm"),
        ("Socket outlets, general", "300"),
        ("Sockets over the kitchen worktop", "1150"),
        ("Cooker control unit", "1150"),
        ("Water heater isolator, outside the bathroom", "1800"),
        ("Distribution board, top", "1800"),
    ], row_h=7, size=2.1)
    legend(c, 450, 195, ((key("SOCKET", "E-CONT"), "Twin switched socket 13 A"), (key("BOARD", "E-CONT"), "Apartment distribution board"), (lambda cv, at: cv.rect(at[0] - 3, at[1] - 3, at[0] + 3, at[1] + 3, "E-CONT"), "Fixed appliance connection"), ("X-ARCH", "Architectural background")))
    head = Head("MEP-EL-102", ("SMALL POWER LAYOUT", "TYPICAL FLOOR, L1 TO L10"), MEP_DESIGN, "MEP", "1:75", "06 MAY 2026", (
        "No socket within 3000 mm of a bath or shower.",
        "Sockets in kitchens at least 300 mm from the sink.",
        "All sockets to BS 1363 with shutters.",
        "Conduit 20 mm concealed in blockwork, run only vertically or horizontally.",
        "Coordinate kitchen points with the joinery drawings.",
    ), REFS)
    return finish(sheet, head, revision)


def containment(revision: str):
    sheet = start()
    v = plan(sheet, "CABLE CONTAINMENT - TYPICAL FLOOR")
    for y, layer, label in ((9650, "E-CONT", "POWER TRAY 300 x 50"), (9150, "E-ELV-CABL", "ELV TRAY 150 x 50")):
        v.line((600, y), (38900, y), layer)
        v.line((600, y - 150), (38900, y - 150), layer)
        v.text((12000 if layer == "E-CONT" else 30000, y + 90), label, 1.9, "BC")
    for x, y0, label in ((24100, 9650, "BUSBAR 1000 A"), (24700, 9150, "ELV LADDER 300")):
        v.line((x, y0), (x, 16800), "E-CONT" if y0 > 9500 else "E-ELV-CABL")
    v.rect(23850, 16800, 24950, 17550, "E-CONT")
    v.text((24400, 17175), "ELEC.", 1.8, "MC", bold=True)
    v.leader((24100, 14000), (21500, 11100), ["RISING BUSBAR AND LADDER", "IN THE ELECTRICAL RISER"], 1.9, "left")
    for number, m, side, depth in apartments():
        x, y = m(4400, 200)
        v.line((x, y), (x, 9500), "E-ELV-CABL")
        symbol(v, "BOARD", (x, y), "E-CONT")
        v.text(m(4400, 650), "2 x 32 CONDUIT", 1.5, "MC")
    v.section_mark((11000, 10900), (11000, 7200), "1", "103", (1, 0))
    s = sheet.view(10, (30, 20, 300, 190), (900, 2900))
    s.area(-250, 3350, 2050, 3600, "CONC", "A-DETL-PATT")
    s.rect(-250, 3350, 2050, 3600, "S-CONC")
    for x1, x2 in ((-200, 0), (1800, 2000)):
        s.area(x1, 2300, x2, 3350, "BLOCK", "A-DETL-PATT")
        s.rect(x1, 2300, x2, 3350, "A-WALL")
    s.line((0, 2500), (1800, 2500), "A-CLNG", 50)
    for x1, x2, y, name in ((150, 450, 2900, "POWER 300x50"), (750, 900, 2900, "ELV 150x50")):
        s.pline([(x1, y + 50), (x1, y), (x2, y), (x2, y + 50)], "E-CONT")
        for x in (x1, x2):
            s.line((x, y + 50), (x, 3350), "A-DETL-THIN")
        s.text(((x1 + x2) / 2, y - 80), name, 1.8, "MC")
    s.circle((1300, 2900), 90, "A-HIDDEN")
    s.circle((1550, 2900), 90, "A-HIDDEN")
    s.text((1425, 2720), "CHW, BY MEP-HV-220", 1.6, "MC")
    s.dims([0, 150, 450, 750, 900, 1800], 2350, "x", 2480)
    s.dims([2500, 2900, 3350], -350, "y", -220)
    sheet.paper.title((45, 16), 1, "SECTION 1 - CORRIDOR CEILING", "1:10", 100)
    c = sheet.paper
    c.table((350, 190), (60, 60, 60), [
        ("ROUTE", "CONTAINMENT", "CABLES"),
        ("Corridor, power", "Perforated tray 300 x 50", "Board and common circuits"),
        ("Corridor, ELV", "Perforated tray 150 x 50", "Data, CCTV, access"),
        ("Fire alarm", "Red enamelled conduit 20", "Fire resistant loop"),
        ("Riser, power", "Busbar trunking 1000 A", "Floor tap-offs"),
        ("Riser, ELV", "Ladder 300", "Backbone cables"),
    ], row_h=7, size=2.1, title="CONTAINMENT SCHEDULE")
    legend(c, 550, 195, (("E-CONT", "Power tray and busbar"), ("E-ELV-CABL", "ELV tray and conduit"), (key("BOARD", "E-CONT"), "Distribution board")))
    head = Head("MEP-EL-103", ("CABLE CONTAINMENT", "TYPICAL FLOOR"), MEP_SITE, "MEP", "1:75 / 1:10", "03 DEC 2026", (
        "Power and ELV trays separated by at least 200 mm.",
        "Supports at 1200 mm centres; earth continuity at joints.",
        "Fire stop every penetration of a rated wall or slab.",
        "Keep 250 mm clear of chilled water pipes.",
        "Trays filled to not more than 40 %.",
    ), ("MEP-EL-101  Lighting layout", "MEP-HV-220  HVAC ceiling void"), status="SHOP DRAWING")
    return finish(sheet, head, revision)


def earthing(revision: str):
    sheet = start()
    v = plan(sheet, "ROOF - LIGHTNING PROTECTION AND EARTHING PLAN", grey=False)
    v.rect(-150, -300, b.WIDTH + 150, b.DEPTH + 300, "A-DETL")
    tape = "M-DUCT"
    v.rect(0, -150, b.WIDTH, b.DEPTH + 150, tape)
    for x in (7200, 14400, 25100, 32300):
        v.line((x, -150), (x, b.DEPTH + 150), tape)
    v.line((0, 9000), (b.WIDTH, 9000), tape)
    downs = [(x, y) for x in (0, 7200, 14400, 25100, 32300, 39500) for y in (-150, b.DEPTH + 150)] + [(0, 9000), (b.WIDTH, 9000)]
    for i, (x, y) in enumerate(downs, 1):
        v.dot((x, y), 180, "E-CONT")
        v.text((x + 300, y + (300 if y > 0 else -400)), f"DC{i:02d}", 1.7, "BL", bold=True)
    for x, y in ((0, -150), (0, b.DEPTH + 150), (b.WIDTH, -150), (b.WIDTH, b.DEPTH + 150), (19750, b.DEPTH + 150), (19750, -150)):
        v.circle((x, y), 300, "E-CONT")
    for x, y, w in ((2600, 2200, 6000), (8400, 2200, 6000), (27000, 2200, 9000)):
        v.rect(x, y, x + w, y + 2600, "A-HIDDEN")
        v.text((x + w / 2, y + 1300), "PLANT, BOND TO TAPE", 1.8, "MC")
    v.text((10800, 12500), "25 x 3 COPPER TAPE MESH, NOT MORE THAN 10 m x 20 m", 2.2, "MC", bold=True)
    c = sheet.paper
    c.text((30, 212), "EARTHING SCHEMATIC", 2.8, bold=True)
    box(c, 140, 150, 70, 14, "MAIN EARTH TERMINAL", "LV room")
    for i, (name, cable) in enumerate((("Transformer neutral", "1 x 240"), ("MDB and EMDB", "1 x 185"), ("Generator frame and neutral", "1 x 120"),
                                        ("Water and gas pipes", "1 x 25"), ("Structural steel and lift rails", "1 x 70"), ("ELV and telecom bar", "1 x 35"))):
        y = 200 - i * 20
        box(c, 270, y, 90, 12, name, f"{cable} mm2 Cu/PVC", size=1.8)
        c.pline([(225, y), (200, y), (200, 150), (175, 150)], "E-CONT")
    for i, name in enumerate(("Pit 1", "Pit 2", "Pit 3", "Pit 4")):
        x = 70 + i * 30
        c.line((140, 143), (x, 90), "E-CONT")
        c.circle((x, 84), 6, "E-CONT")
        c.text((x, 84), "E", 3, "MC", bold=True)
        c.text((x, 72), name, 1.9, "MC")
    c.text((115, 62), "4 copper bonded rods 20 mm x 3 m, combined value below 1 ohm", 2.0, "MC")
    c.table((360, 190), (70, 100), [
        ("ITEM", "REQUIREMENT"),
        ("Protection class", "Level III to BS EN 62305"),
        ("Air termination", "Tape mesh and 600 mm rods at corners"),
        ("Down conductors", "14, in columns, 70 mm2, spacing under 15 m"),
        ("Test clamps", "1000 mm above ground at each conductor"),
        ("Lightning earth", "Under 10 ohm, bonded to the main earth"),
        ("Surge protection", "Type 1 + 2 at MDB, type 2 at floor boards"),
    ], row_h=7, size=2.1, title="LIGHTNING PROTECTION")
    legend(c, 560, 195, ((tape, "Copper tape 25 x 3"), (lambda cv, at: cv.dot(at, 1.8, "E-CONT"), "Down conductor"), (lambda cv, at: cv.circle(at, 2.5, "E-CONT"), "Air rod or earth rod"), ("A-HIDDEN", "Plant plinth")))
    head = Head("MEP-EL-201", ("EARTHING AND LIGHTNING", "PROTECTION"), MEP_DESIGN, "MEP", "1:75", "27 MAY 2026", (
        "Bond all roof metalwork, railings and plant to the tape.",
        "Joints in the ground are exothermic welds.",
        "Do not bend the tape to a radius under 200 mm.",
        "Test and record each rod before connecting.",
        "Keep tape clear of roof drainage outlets.",
    ), ("STR-RF-501  Roof level framing", "MEP-EL-001  Single line diagram"))
    return finish(sheet, head, revision)
