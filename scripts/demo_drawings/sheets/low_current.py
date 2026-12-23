"""Data, access control and intercom; fire detection and alarm."""

from __future__ import annotations

from collections import Counter

import building as b
from kit import ELV, FIRE, LEVELS, TYPICAL, Head, apartments, box, finish, floor_lines, key, legend, plan, start, symbol


# smoke, heat, call points and sounders where the plan of the typical floor does not apply
LOWER_FLOORS = {"B1": (6, 24, 4, 6), "GF": (22, 2, 6, 6)}


# the floors of each addressable loop of the fire alarm panel
LOOPS = (("LOOP 1", ("B1", "GF")), ("LOOP 2", ("L1", "L2", "L3")), ("LOOP 3", ("L4", "L5", "L6")),
         ("LOOP 4", ("L7", "L8", "L9", "L10")))


def data_access(revision: str):
    sheet = start()
    v = plan(sheet, "DATA, INTERCOM AND ACCESS CONTROL - TYPICAL FLOOR")
    for number, m, side, depth in apartments():
        for point in ((600, depth - 300), (4100, depth - 300)):
            symbol(v, "DATA", m(*point), "E-ELV-DEVC", 0 if side > 0 else 180)
            v.text(m(point[0] + 250, point[1] - 100), "2D+TV", 1.5)
        symbol(v, "INTERCOM", m(2500, 300), "E-ELV-DEVC")
        x, y = m(4400, 250)
        v.rect(x - 250, y - 150, x + 250, y + 150, "E-ELV-DEVC")
        v.text((x, y), "HDB", 1.5, "MC")
        v.line((x, y), (x, 9150), "E-ELV-CABL")
    v.line((600, 9150), (38900, 9150), "E-ELV-CABL")
    v.line((24400, 9150), (24400, 16800), "E-ELV-CABL")
    v.rect(23850, 16800, 24950, 17550, "E-ELV-DEVC")
    v.text((24400, 17175), "FDP", 1.8, "MC", bold=True)
    for x, y, label in ((17200, 7600, "STAIR 1"), (22300, 7600, "STAIR 2"), (20500, 11600, "AMENITY")):
        symbol(v, "READER", (x, y), "E-ELV-DEVC")
        v.text((x + 300, y), f"ACCESS {label}", 1.6)
    v.leader((14000, 9150), (11000, 11200), ["ELV TRAY 150 x 50, SEE MEP-EL-103"], 1.9, "left")
    c = sheet.paper
    c.text((30, 212), "BACKBONE RISER", 2.8, bold=True)
    ys = floor_lines(c, 35, 250, 30, 13.6, LEVELS[:-1], size=1.9)
    box(c, 90, ys["GF"] + 2, 44, 10, "MAIN DISTRIBUTOR", "telecom room, GF", size=1.7)
    c.line((112, ys["GF"] + 7), (170, ys["GF"] + 7), "E-ELV-CABL")
    c.line((170, ys["B1"] + 7), (170, ys["L10"] + 7), "E-ELV-CABL")
    for name in TYPICAL:
        y = ys[name] + 7
        box(c, 200, y, 34, 8, f"FDP-{name}", size=1.8)
        c.line((170, y), (183, y), "E-ELV-CABL")
        c.text((222, y), "8 x 2 cores SM", 1.7)
    c.table((285, 190), (24, 90, 30, 30), [
        ("REF", "DEVICE", "PER FLOOR", "CABLE"),
        ("2D+TV", "Two data outlets and one TV outlet", "16", "Cat 6, RG6"),
        ("HDB", "Home distribution box", "8", "2 core fibre"),
        ("I", "Video intercom monitor", "8", "Cat 6"),
        ("R", "Card reader with exit button", "3", "Cat 6, PoE"),
        ("FDP", "Floor distribution point", "1", "48 core fibre"),
    ], row_h=7, size=2.1, title="DEVICE SCHEDULE")
    legend(c, 480, 195, ((key("DATA", "E-ELV-DEVC"), "Data and TV outlets"), (key("INTERCOM", "E-ELV-DEVC"), "Intercom monitor"), (key("READER", "E-ELV-DEVC"), "Card reader"), ("E-ELV-CABL", "Cable route")))
    head = Head("ELV-DA-301", ("DATA, INTERCOM AND", "ACCESS CONTROL"), ELV, "ELV", "1:75 / NTS", "23 AUG 2026", (
        "Fibre to each apartment, open to every licensed operator.",
        "Doors on the escape route unlock on a fire alarm.",
        "Card readers at 1100 mm above FFL.",
        "ELV cables kept 200 mm from power cables.",
        "Read with ELV-CC-301 for the cameras.",
        "Power, data and fire alarm are boxed off from each other in the electrical riser.",
    ), ("ELV-CC-301  CCTV layout", "MEP-EL-103  Cable containment"), status="SHOP DRAWING")
    return finish(sheet, head, revision)


def fire_alarm(revision: str):
    sheet = start()
    v = plan(sheet, "FIRE DETECTION AND ALARM - TYPICAL FLOOR")
    for number, m, side, depth in apartments():
        for point in ((1900, depth - 2600), (5400, depth - 2200), (3000, 1600)):
            symbol(v, "SMOKE", m(*point), "E-ELV-DEVC")
        symbol(v, "HEAT", m(1400, 1500), "E-ELV-DEVC")
    for x in (2500, 9500, 16500, 23000, 30000, 37000):
        symbol(v, "SMOKE", (x, 8700), "E-ELV-DEVC")
    for x in (5000, 19750, 35000):
        symbol(v, "SOUNDER", (x, 9500), "E-ELV-DEVC")
    for x, y in ((16600, 6000), (22900, 6000), (38900, 8500), (800, 8500)):
        symbol(v, "CALL-POINT", (x, y), "E-ELV-DEVC")
    for x, y in ((19750, 6600), (19750, 11000), (16200, 15100), (19700, 15100), (22600, 15100)):
        symbol(v, "SMOKE", (x, y), "E-ELV-DEVC")
    v.pline([(24400, 16800), (24400, 9150), (37000, 9150), (37000, 8700), (2500, 8700), (2500, 9150), (23900, 9150), (23900, 16800)], "E-ELV-CABL")
    v.rect(23850, 16800, 24950, 17550, "E-ELV-DEVC")
    v.text((24400, 17175), "FA", 1.8, "MC", bold=True)
    c = sheet.paper
    c.text((30, 212), "LOOP RISER, 4 LOOPS WITH ISOLATORS", 2.8, bold=True)
    ys = floor_lines(c, 35, 278, 30, 13.6, LEVELS[:-1], size=1.9)
    box(c, 90, ys["GF"] + 2, 44, 10, "FIRE ALARM PANEL", "guard room, GF", size=1.7)
    panel = ys["GF"] + 7
    drawn = Counter(e.dxf.name for e in v.space.query("INSERT"))
    blocks = ("SMOKE", "HEAT", "CALL-POINT", "SOUNDER")
    counts_of = {
        name: [drawn[block] for block in blocks] if name in TYPICAL else LOWER_FLOORS[name]
        for name, _ in LEVELS[:-1]
    }
    for index, (label, floors) in enumerate(LOOPS):
        x = 124 + index * 5
        c.line((112, panel), (x, panel), "E-ELV-CABL")
        c.line((x, min(panel, ys[floors[0]] + 7)), (x, max(panel, ys[floors[-1]] + 7)), "E-ELV-CABL")
        for name in floors:
            c.line((x, ys[name] + 7), (146, ys[name] + 7), "E-ELV-CABL")
        total = sum(sum(counts_of[name]) for name in floors)
        c.text((250, ys[floors[-1]] + 7), f"{label}: {total} devices", 1.7)
    for name, _ in LEVELS[:-1]:
        y = ys[name] + 7
        c.line((146, y), (246, y), "E-ELV-CABL")
        for i, (block, count) in enumerate(zip(blocks, counts_of[name])):
            x = 150 + i * 26
            key(block, "E-ELV-DEVC")(c, (x, y))
            c.text((x + 4.5, y + 2.5), str(count), 1.7)
    sheet.loops = [sum(sum(counts_of[name]) for name in floors) for _, floors in LOOPS]
    c.table((290, 195), (62, 40, 40, 40), [
        ("CAUSE", "SOUNDERS", "DOORS AND LIFTS", "FANS"),
        ("Detector in an apartment", "That apartment", "No action", "No action"),
        ("Corridor or lobby detector", "Floor, above and below", "Unlock; lifts to GF", "Stair pressurisation on"),
        ("Manual call point", "All floors", "Unlock; lifts to GF", "Stair pressurisation on"),
        ("Sprinkler flow switch", "All floors", "Unlock; lifts to GF", "Stair pressurisation on"),
        ("Fault or removed head", "Panel only", "No action", "No action"),
        ("Any alarm: fresh air unit FAHU-1", "-", "-", "Stops"),
    ], row_h=8, size=2.0, title="CAUSE AND EFFECT")
    legend(c, 500, 195, ((key("SMOKE", "E-ELV-DEVC"), "Smoke detector"), (key("HEAT", "E-ELV-DEVC"), "Heat detector"), (key("CALL-POINT", "E-ELV-DEVC"), "Manual call point"), (key("SOUNDER", "E-ELV-DEVC"), "Sounder with beacon"), ("E-ELV-CABL", "Fire resistant loop")))
    head = Head("ELV-FA-301", ("FIRE DETECTION AND ALARM", "RISER AND LAYOUT"), FIRE, "ELV", "1:75 / NTS", "01 DEC 2026", (
        "Addressable analogue system to BS 5839-1.",
        "Cables fire resistant, red sheath, in their own conduit.",
        "Call points at 1400 mm, within 45 m travel.",
        "Detectors at least 1000 mm from air diffusers.",
        "Civil defence approval before installation.",
        "Power, data and fire alarm are boxed off from each other in the electrical riser.",
    ), ("ARC-RCP-210 Reflected ceiling plan", "MEP-FF-101  Sprinkler layout"), status="SHOP DRAWING")
    return finish(sheet, head, revision)
