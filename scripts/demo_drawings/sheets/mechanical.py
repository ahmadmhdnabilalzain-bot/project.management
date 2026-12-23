"""Air conditioning and fire fighting: ducts, chilled water, plant, sprinklers and wet risers."""

from __future__ import annotations

import building as b
import loads
from kit import FIRE, MEP_DESIGN, MEP_SITE, LEVELS, TYPICAL, Head, apartments, box, check_valve, finish, floor_lines, key, legend, parallel_pumps, plan, pump, start, symbol, tank, valve

# Cooling of the whole tower: apartments at 5.3 kW each plus the common areas.
APARTMENT_KW, COMMON_KW = loads.APARTMENTS * 5.3, 40.0
COOLING_KW = APARTMENT_KW + COMMON_KW
CHILLER_KW = 240
FLOW_LS = COOLING_KW / (4.19 * 6)  # chilled water at 6 K difference
FLOORS = LEVELS
CHWS, CHWR = "M-PIPE-CHWS", "M-PIPE-CHWR"


DUTY = f"{loads.FIRE_FLOW_LS} L/s at {loads.FIRE_HEAD_BAR} bar"


def _pipe_size(flow):
    return next(dn for limit, dn in ((0.6, 25), (1.3, 32), (2.0, 40), (3.8, 50), (7.5, 65), (11.5, 80), (23.0, 100), (60.0, 150)) if flow <= limit)


def extract(revision: str):
    sheet = start()
    v = plan(sheet, "TOILET AND KITCHEN EXTRACT, FRESH AIR - TYPICAL FLOOR", furniture=True)

    def duct(a, z, width):
        if a[0] == z[0]:
            v.line((a[0] - width / 2, a[1]), (z[0] - width / 2, z[1]), "M-DUCT")
            v.line((a[0] + width / 2, a[1]), (z[0] + width / 2, z[1]), "M-DUCT")
        else:
            v.line((a[0], a[1] - width / 2), (z[0], z[1] - width / 2), "M-DUCT")
            v.line((a[0], a[1] + width / 2), (z[0], z[1] + width / 2), "M-DUCT")
        v.line(a, z, "M-DUCT-CNTR")

    for number, m, side, depth in apartments():
        bath, hood = m(5900, 1400), m(400, 900)
        symbol(v, "EXTRACT", bath, "M-EQPM")
        v.text((bath[0] + 250, bath[1]), "25 L/s", 1.5)
        shaft = m(4550, 250)
        v.rect(shaft[0] - 200, shaft[1] - 150, shaft[0] + 200, shaft[1] + 150, "M-DUCT")
        v.line((shaft[0] - 200, shaft[1] - 150), (shaft[0] + 200, shaft[1] + 150), "M-DUCT")
        v.pline([bath, (bath[0], shaft[1]), shaft], "M-DUCT")
        v.text(m(3900, 600), f"TX-{number}", 1.5, "MC", bold=True)
        v.rect(hood[0] - 250, hood[1] - 300, hood[0] + 250, hood[1] + 300, "M-EQPM")
        v.pline([hood, (hood[0], m(0, 250)[1]), m(4350, 250)], "M-DUCT")
        v.text(m(2200, 450), "KITCHEN HOOD, 60 L/s, Ø150", 1.4, "MC")
    duct((3000, 9500), (36800, 9500), 300)
    v.text((12000, 9750), "FRESH AIR 300 x 200", 1.8, "BC")
    for x in (3000, 13000, 27000, 36800):
        v.rect(x - 220, 8780, x + 220, 9220, "M-DUCT")
        v.line((x, 9350), (x, 9220), "M-DUCT")
        v.text((x, 8500), "SAG 20 L/s", 1.5, "MC")
    c = sheet.paper
    c.table((30, 190), (60, 40, 40, 50), [
        ("EXTRACT FAN, ROOF", "DUTY", "SERVES", "CONTROL"),
        ("EF-1 toilets, lines 01-04", "1000 L/s", "40 bathrooms", "Continuous"),
        ("EF-2 toilets, lines 05-08", "1000 L/s", "40 bathrooms", "Continuous"),
        ("EF-3 amenity toilets", "220 L/s", "Level 5 core", "Time clock"),
        ("FAHU-1 fresh air unit", "800 L/s", "Corridors L1-L10", "Time clock"),
    ], row_h=7, size=2.1, title="FANS")
    c.table((250, 190), (100, 40), [
        ("AIR RATES", "L/s"),
        ("Bathroom extract, continuous", "25"),
        ("Kitchen hood, on demand", "60"),
        ("Fresh air to the corridor, each floor", "80"),
        ("Amenity toilet, per WC or urinal", "25"),
    ], row_h=7, size=2.1, title="AIR RATES")
    legend(c, 430, 195, (("M-DUCT", "Duct, galvanised steel"), (key("EXTRACT", "M-EQPM"), "Extract valve"), (lambda cv, at: cv.rect(at[0] - 3, at[1] - 3, at[0] + 3, at[1] + 3, "M-DUCT"), "Riser shaft or grille")))
    head = Head("MEP-AC-101", ("EXTRACT AND FRESH AIR", "DUCT LAYOUT"), MEP_DESIGN, "MEP", "1:75", "29 APR 2026", (
        "Fire damper wherever a duct enters a riser shaft.",
        "Branch from each bathroom Ø100, into a shunt duct of one storey height.",
        "Kitchen extract is separate from toilet extract.",
        "Ducts to DW/144, leakage class B.",
        "Balance to within 10 % of the rates shown.",
    ), ("MEP-HV-220  Chilled water and supply ducts", "MEP-AC-001  Chilled water riser"))
    return finish(sheet, head, revision)


def chw_riser_dn(index: int) -> int:
    """The riser just above the `index`th floor from the bottom. It is fed from the roof, so it
    carries that floor and all below it."""
    return _pipe_size(FLOW_LS / len(TYPICAL) * (index + 1))


def chw_riser(revision: str):
    sheet = start()
    c = sheet.paper
    ys = floor_lines(c, 30, 660, 100, 34, FLOORS)
    roof = ys["RF"]
    for i, x in enumerate((110, 190)):
        box(c, x, roof + 34, 60, 22, f"CHILLER {i + 1}", f"air cooled, {CHILLER_KW} kW", "6 / 12 °C", layer="M-EQPM", size=2.0)
        c.line((x - 10, roof + 23), (x - 10, roof + 14), CHWS)
        c.line((x + 10, roof + 23), (x + 10, roof + 6), CHWR)
    parallel_pumps(c, 236, 298, (("CHP-1 duty", roof + 14), ("CHP-2 standby", roof + 30)), CHWS)
    c.line((100, roof + 14), (236, roof + 14), CHWS)
    c.line((298, roof + 14), (400, roof + 14), CHWS)
    c.line((120, roof + 6), (430, roof + 6), CHWR)
    tank(c, 320, roof + 22, 350, roof + 46, "BUFFER", "1500 L")
    c.line((335, roof + 22), (335, roof + 14), CHWS)
    box(c, 385, roof + 34, 34, 14, "EXPANSION", "AND DOSING", layer="M-EQPM", size=1.8)
    c.line((385, roof + 27), (385, roof + 6), CHWR)
    c.line((400, roof + 14), (400, ys["L1"] + 24), CHWS)
    c.line((430, roof + 6), (430, ys["L1"] + 14), CHWR)
    per_floor = FLOW_LS / len(TYPICAL)
    for index, name in enumerate(TYPICAL):
        y = ys[name]
        c.text((437, y + 30), f"RISER DN{chw_riser_dn(index)}", 1.8)
        c.line((400, y + 24), (520, y + 24), CHWS)
        c.line((430, y + 14), (520, y + 14), CHWR)
        valve(c, (446, y + 24))
        valve(c, (446, y + 14))
        box(c, 476, y + 19, 30, 14, "DPCV +", "BTU METER", layer="M-EQPM", size=1.5)
        for k in range(8):
            x = 530 + k * 14
            c.rect(x, y + 14, x + 9, y + 24, "M-EQPM")
            c.text((x + 4.5, y + 19), f"0{k + 1}", 1.6, "MC")
        c.line((520, y + 24), (639, y + 24), CHWS)
        c.line((520, y + 14), (639, y + 14), CHWR)
        c.text((643, y + 19), f"{per_floor:.2f} L/s", 1.6)
    c.table((30, 88), (70, 50), [
        ("SYSTEM DATA", ""),
        ("Cooling load", f"{COOLING_KW:.0f} kW"),
        ("Installed, 2 chillers", f"{2 * CHILLER_KW} kW"),
        ("Flow at 6 / 12 °C", f"{FLOW_LS:.1f} L/s"),
        ("Main size at the roof", f"DN{_pipe_size(FLOW_LS)}"),
    ], row_h=6.5, size=2.1)
    legend(c, 180, 88, ((CHWS, "Chilled water flow"), (CHWR, "Chilled water return"), (lambda cv, at: valve(cv, at), "Isolating valve"), (lambda cv, at: pump(cv, at, r=3), "Pump"), (lambda cv, at: cv.rect(at[0] - 3, at[1] - 3, at[0] + 3, at[1] + 3, "M-EQPM"), "Fan coil units of an apartment")), step=9)
    head = Head("MEP-AC-001", ("CHILLED WATER", "RISER DIAGRAM"), MEP_DESIGN, "MEP", "NTS", "11 MAR 2026", (
        "Variable flow primary circuit, pumps duty and standby.",
        "Each floor has a differential pressure control valve and an energy meter.",
        "Insulation closed cell with vapour barrier, cladded on the roof.",
        "Flush, clean and dose before connecting the coils.",
        "Automatic air vents at the head of each riser.",
    ), ("MEP-AC-002  Roof plant layout", "MEP-AC-601  Equipment schedule"), schematic=True)
    return finish(sheet, head, revision)


def roof_plant(revision: str):
    sheet = start()
    v = plan(sheet, "ROOF PLANT LAYOUT", grey=False)
    v.rect(-150, -300, b.WIDTH + 150, b.DEPTH + 300, "A-WALL")
    for x, y, w, tag in ((2600, 2200, 6000, "CHILLER 1"), (8400, 2200, 6000, "CHILLER 2")):
        v.rect(x, y, x + w - 200, y + 2600, "A-HIDDEN")
        v.rect(x + 300, y + 250, x + w - 500, y + 2350, "M-EQPM", 70)
        for i in range(4):
            v.circle((x + 1000 + i * 1200, y + 1300), 480, "M-EQPM")
        v.text((x + w / 2 - 100, y + 2900), f"{tag}  {CHILLER_KW} kW", 2.2, "MC", bold=True)
    v.rect(27000, 2200, 36000, 4800, "A-HIDDEN")
    for i, tag in enumerate(("CHP-1", "CHP-2", "BP-1", "BP-2")):
        x = 27800 + i * 2000
        v.rect(x, 2700, x + 1200, 4200, "M-EQPM", 50)
        v.circle((x + 600, 3450), 380, "M-EQPM")
        v.text((x + 600, 4600), tag, 2.0, "MC", bold=True)
    for x, y, tag in ((3000, 13500, "EF-1"), (35000, 13500, "EF-2"), (18000, 15000, "EF-3")):
        v.rect(x, y, x + 1600, y + 1200, "M-EQPM", 50)
        v.text((x + 800, y + 600), tag, 2.0, "MC", bold=True)
    v.rect(9000, 13000, 14000, 15500, "M-EQPM", 70)
    v.text((11500, 14250), "FAHU-1", 2.4, "MC", bold=True)
    v.rect(27000, 12500, 32000, 15500, "M-EQPM", 50)
    v.text((29500, 14000), f"ROOF TANK", 2.2, "MC", bold=True)
    # chilled water: each chiller to the flow header, both pumps between it and the riser,
    # and the return from the riser back to each chiller
    for x in (3500, 9300):
        v.line((x, 4800), (x, 6200), CHWS)
        v.dot((x, 6200), 90, CHWS)
    v.line((3500, 6200), (30950, 6200), CHWS)
    for x in (28950, 30950):
        v.line((x, 6200), (x, 4200), CHWS)
        v.line((x - 1100, 2700), (x - 1100, 1600), CHWS)
    v.pline([(27850, 1600), (29850, 1600)], CHWS)
    v.pline([(27850, 1600), (25800, 1600), (25800, 7600), (23600, 7600), (23600, 16800)], CHWS)
    for x in (7700, 13500):
        v.line((x, 4800), (x, 6900), CHWR)
        v.dot((x, 6900), 90, CHWR)
    v.pline([(7700, 6900), (23000, 6900), (23000, 16800)], CHWR)
    v.text((17500, 7050), "CHW RETURN DN100", 1.8, "BC")
    v.text((17500, 6320), "CHW FLOW DN100", 1.8, "BC")
    # booster pumps: from the roof tank, duty and standby, down to the cold water riser
    v.pline([(32000, 13200), (34950, 13200), (34950, 4200)], "M-PIPE-CDRN")
    v.line((32950, 13200), (32950, 4200), "M-PIPE-CDRN")
    for x in (32950, 34950):
        v.line((x - 1100, 2700), (x - 1100, 700), "M-PIPE-CDRN")
    v.pline([(33850, 700), (21800, 700), (21800, 16800)], "M-PIPE-CDRN")
    v.text((35150, 9000), "FROM ROOF TANK", 1.8, "ML", 90)
    v.text((21650, 11000), "BOOSTED COLD WATER DN65", 1.8, "BC", 90)
    for x, y in ((28950, 5200), (30950, 5200), (32950, 5200), (34950, 5200), (27850, 2150), (29850, 2150), (31850, 2150), (33850, 2150)):
        v.pline([(x - 120, y - 180), (x + 120, y - 180), (x - 120, y + 180), (x + 120, y + 180)], "M-EQPM", True)
    v.dims([2600, 8400, 14400], 100, "x", 2200)
    v.dims([0, 2200, 4800], 16500, "y", 14400)
    c = sheet.paper
    c.table((30, 190), (30, 80, 34, 30), [
        ("TAG", "PLANT", "MASS kg", "PLINTH"),
        ("CHILLER 1", f"Air cooled scroll chiller {CHILLER_KW} kW", "2100", "PL1"),
        ("CHILLER 2", f"Air cooled scroll chiller {CHILLER_KW} kW", "2100", "PL2"),
        ("CHP, BP", "Pump sets on inertia bases", "650", "PL3"),
        ("FAHU-1", "Fresh air handling unit 800 L/s", "480", "Steel frame"),
        ("EF-1 to 3", "Roof extract fans", "90", "Steel frame"),
    ], row_h=7, size=2.1, title="PLANT SCHEDULE")
    c.table((230, 190), (100, 40), [
        ("MAINTENANCE CLEARANCES", "mm"),
        ("Chiller, coil side", "1500"),
        ("Chiller, ends", "1000"),
        ("Pumps, all round", "800"),
        ("Walkway from the stair to each plant", "900"),
    ], row_h=7, size=2.1)
    legend(c, 400, 195, ((CHWS, "Chilled water flow"), (CHWR, "Chilled water return"), ("M-PIPE-CDRN", "Domestic cold water"), ("M-EQPM", "Plant"), ("A-HIDDEN", "Plinth, see STR-RF-501")))
    head = Head("MEP-AC-002", ("ROOF PLANT LAYOUT",), MEP_SITE, "MEP", "1:75", "04 DEC 2026", (
        "Plant on the plinths of STR-RF-501, on anti-vibration mounts.",
        "Acoustic screen on the side facing neighbouring plots.",
        "Drip trays and drains under pumps and the fresh air unit.",
        "Confirm masses with the structural engineer before lifting.",
        "Crane lifting plan by the contractor.",
    ), ("STR-RF-501  Roof level framing", "MEP-AC-001  Chilled water riser"), status="SHOP DRAWING")
    return finish(sheet, head, revision)


def equipment(revision: str):
    sheet = start()
    c = sheet.paper
    rows = [("TAG", "EQUIPMENT", "LOCATION", "DUTY", "POWER kW", "SUPPLY", "QTY")]
    rows += [
        ("CH-1, 2", "Air cooled chiller, scroll, R454B", "Roof, PL1 and PL2", f"{CHILLER_KW} kW cooling", "75", "400 V 3 ph", "2"),
        ("CHP-1, 2", "Chilled water pump, variable speed", "Roof, PL3", f"{FLOW_LS:.0f} L/s, 25 m", "11", "400 V 3 ph", "2"),
        ("FAHU-1", "Fresh air unit with cooling coil", "Roof", "800 L/s, 300 Pa", "3", "400 V 3 ph", "1"),
        ("EF-1, 2", "Toilet extract fan", "Roof", "1000 L/s, 250 Pa", "0.55", "230 V", "2"),
        ("EF-3", "Amenity extract fan", "Roof", "220 L/s, 200 Pa", "0.2", "230 V", "1"),
        ("SPF-1, 2", "Stair pressurisation fan", "Roof", "5 m3/s, 50 Pa in stair", "5.5", "400 V 3 ph", "2"),
        ("JF-1 to 4", "Car park jet fan", "Basement", "50 N thrust", "1.5", "400 V 3 ph", "4"),
        ("CPF-1, 2", "Car park extract fan, 300 °C for 2 h", "Basement", "7 m3/s", "7.5", "400 V 3 ph", "2"),
        ("FCU-A", "Fan coil unit, apartment", "Apartment ceilings", "5.3 kW, 300 L/s", "0.09", "230 V", str(loads.APARTMENTS)),
        ("FCU-C", "Fan coil unit, common areas", "Corridor and lobby", "4.0 kW", "0.07", "230 V", "10"),
        ("ET-1", "Expansion tank and dosing pot", "Roof", "300 L, 6 bar", "-", "-", "1"),
        ("BT-1", "Buffer tank, insulated", "Roof", "1500 L", "-", "-", "1"),
    ]
    c.table((30, 540), (40, 130, 90, 100, 44, 60, 24), rows, row_h=11, size=2.6, title="AIR CONDITIONING AND VENTILATION EQUIPMENT")
    c.table((30, 350), (100, 70), [
        ("COOLING LOAD", "kW"),
        (f"{loads.APARTMENTS} apartments at 5.3 kW", f"{APARTMENT_KW:.0f}"),
        ("Corridors, lobbies and fresh air unit", f"{COMMON_KW:.0f}"),
        ("Total", f"{COOLING_KW:.0f}"),
        (f"Installed capacity, 2 x {CHILLER_KW}", f"{2 * CHILLER_KW}"),
        ("Margin", f"{2 * CHILLER_KW / COOLING_KW - 1:.0%}"),
    ], row_h=10, size=2.6)
    c.table((260, 350), (80, 190), [
        ("DESIGN CONDITIONS", ""),
        ("Outdoor, summer", "46 °C dry bulb, 29 °C wet bulb"),
        ("Indoor", "24 °C, 50 to 60 % relative humidity"),
        ("Chilled water", "6 °C flow, 12 °C return"),
        ("Noise in bedrooms", "not more than NC 30"),
        ("Controls", "Thermostat per apartment, building management on plant"),
    ], row_h=10, size=2.6)
    c.text((560, 350), "KEY TO TAGS", 2.8, bold=True)
    c.text((560, 325), "CH chiller, CHP pump, FAHU fresh air unit,", 2.2)
    c.text((560, 319), "EF extract fan, SPF stair fan, JF jet fan,", 2.2)
    c.text((560, 313), "FCU fan coil unit.", 2.2)
    head = Head("MEP-AC-601", ("SCHEDULE OF MECHANICAL", "EQUIPMENT"), MEP_DESIGN, "MEP", "NTS", "08 APR 2026", (
        "Duties are at site conditions, not catalogue conditions.",
        "Submit a material submittal for each item before ordering.",
        "Fans serving smoke control are tested with their cables.",
        "Refrigerant and efficiency to the current building code.",
    ), ("MEP-AC-001  Chilled water riser", "MEP-EL-003  Main distribution board"), schematic=True)
    return finish(sheet, head, revision)


def sprinklers(revision: str):
    sheet = start()
    v = plan(sheet, "SPRINKLER LAYOUT - TYPICAL FLOOR")
    main = 9500
    count = 0
    for number, m, side, depth in apartments():
        ys = (1500, 4100, depth - 1900)
        for x in (1900, 5300):
            points = [m(x, y) for y in ys]
            v.line((points[0][0], main), points[-1], "M-PIPE-CHWS")
            for point in points:
                symbol(v, "SPRINKLER-HEAD", point, "M-EQPM")
                count += 1
            v.text((points[0][0] + 150, (main + points[0][1]) / 2), "DN32", 1.4)
    for x in range(2000, 39000, 3500):
        symbol(v, "SPRINKLER-HEAD", (x, 8700), "M-EQPM")
        v.line((x, main), (x, 8700), "M-PIPE-CHWS")
        count += 1
    for x, y in ((19750, 6500), (19750, 3800), (16200, 15100), (19700, 15100), (22600, 15100), (19750, 11000)):
        symbol(v, "SPRINKLER-HEAD", (x, y), "M-EQPM")
        v.line((x, main), (x, y), "M-PIPE-CHWS")
        count += 1
    v.line((2000, main), (37000, main), "M-PIPE-CHWS", 100)
    riser_x = b.SERVICES_RISER[0] + 250
    v.line((riser_x, main), (riser_x, 16800), "M-PIPE-CHWS", 100)
    v.rect(riser_x - 200, 16800, riser_x + 200, 17550, "M-EQPM")
    v.text((riser_x, 17175), "SPK", 1.6, "MC", bold=True)
    sheet.sprinkler_riser_x = riser_x
    v.leader((riser_x, 13500), (20500, 11400), ["FLOOR CONTROL VALVE, FLOW SWITCH", "AND TEST DRAIN, DN80"], 1.9, "left")
    v.text((9000, 9700), "MAIN DN80", 1.8, "BC")
    v.dims([b.CORRIDOR[1] + 1500, b.CORRIDOR[1] + 4100, b.DEPTH - 1900], 300, "y", 1800)
    c = sheet.paper
    c.table((30, 190), (90, 60), [
        ("HYDRAULIC DATA", ""),
        ("Hazard class", "Light, residential"),
        ("Design density", "2.25 mm/min over 84 m2"),
        ("Head", "Quick response, K 80, 68 °C"),
        ("Maximum area per head", "21 m2"),
        ("Heads on this floor", str(count)),
        ("Minimum pressure at the far head", "0.7 bar"),
    ], row_h=7, size=2.2)
    legend(c, 220, 195, ((key("SPRINKLER-HEAD", "M-EQPM"), "Pendent sprinkler head"), ("M-PIPE-CHWS", "Sprinkler pipe"), (lambda cv, at: cv.rect(at[0] - 3, at[1] - 3, at[0] + 3, at[1] + 3, "M-EQPM"), "Riser")))
    head = Head("MEP-FF-101", ("SPRINKLER LAYOUT", "TYPICAL FLOOR"), FIRE, "MEP", "1:75", "08 DEC 2026", (
        "Design to NFPA 13 as adopted by the UAE fire code.",
        "Black steel to DN50 threaded, above grooved.",
        "Heads at least 100 mm from walls, 2300 mm apart or more.",
        "Hydrostatic test at 14 bar for 2 hours.",
        "Approved contractor and listed materials only.",
    ), ("ARC-RCP-210 Reflected ceiling plan", "MEP-FF-001  Wet riser diagram"), status="SHOP DRAWING")
    return finish(sheet, head, revision)


def wet_riser(revision: str):
    sheet = start()
    c = sheet.paper
    ys = floor_lines(c, 30, 660, 110, 34, LEVELS)
    for x, label in ((250, "WET RISER 1, STAIR 1"), (420, "WET RISER 2, STAIR 2")):
        c.line((x, ys["B1"] + 14), (x, ys["RF"] + 24), "M-PIPE-CHWS", 80)
        c.text((x + 3, ys["RF"] + 28), label, 2.2, bold=True)
        for name in ("B1", "GF") + TYPICAL:
            y = ys[name] + 18
            c.line((x, y), (x + 22, y), "M-PIPE-CHWS")
            valve(c, (x + 10, y))
            kind = "PRV LANDING VALVE" if name in ("B1", "GF") else "LANDING VALVE"
            box(c, x + 40, y, 36, 11, kind, "+ HOSE REEL", layer="M-EQPM", size=1.5)
    c.line((520, ys["B1"] + 14), (520, ys["L10"] + 40), "M-PIPE-CHWR", 80)
    c.text((524, ys["L10"] + 37), "SPRINKLER RISER", 2.2, bold=True)
    for name in ("B1", "GF") + TYPICAL:
        y = ys[name] + 28
        c.line((520, y), (543, y), "M-PIPE-CHWR")
        c.line((569, y), (600, y), "M-PIPE-CHWR")
        valve(c, (532, y))
        box(c, 556, y, 26, 8, "ZCV + FS", layer="M-EQPM", size=1.6)
        c.text((603, y + 2.5), f"zone {name}", 1.8)
    valve(c, (520, ys["B1"] + 20), vertical=True)
    c.text((524, ys["B1"] + 20), "ALARM VALVE SET", 1.8)
    c.line((110, ys["B1"] + 14), (135, ys["B1"] + 14), "M-PIPE-CHWS", 80)
    c.line((215, ys["B1"] + 14), (520, ys["B1"] + 14), "M-PIPE-CHWS", 80)
    tank(c, 60, ys["B1"] + 24, 110, ys["B1"] + 62, "FIRE TANK", f"{loads.fire_tank_m3():.0f} m3")
    c.line((80, ys["B1"] + 24), (80, ys["B1"] + 14), "M-PIPE-CHWS")
    c.line((80, ys["B1"] + 14), (110, ys["B1"] + 14), "M-PIPE-CHWS")
    b1 = ys["B1"]
    parallel_pumps(c, 135, 215, (("JOCKEY", b1 + 6), ("ELECTRIC", b1 + 14), ("DIESEL", b1 + 25)), "M-PIPE-CHWS", 3.0)
    c.line((300, ys["B1"] + 14), (300, ys["GF"] + 26), "M-PIPE-CHWS")
    check_valve(c, (312, ys["GF"] + 26))
    c.line((300, ys["GF"] + 26), (340, ys["GF"] + 26), "M-PIPE-CHWS")
    box(c, 362, ys["GF"] + 26, 40, 12, "FIRE BRIGADE", "BREECHING INLET", layer="M-EQPM", size=1.6)
    c.table((30, 98), (80, 80), [
        ("FIRE WATER", ""),
        ("Pump duty", DUTY),
        ("Electric pump", f"{loads.FIRE_PUMP_KW} kW, on the essential board"),
        ("Diesel pump", "Standby, 6 h fuel"),
        ("Storage, reserved for fire only", f"{loads.fire_tank_m3():.0f} m3, 60 min"),
        ("Residual pressure at the top landing", "4.5 to 7 bar"),
    ], row_h=6.5, size=2.1)
    legend(c, 220, 96, (("M-PIPE-CHWS", "Wet riser and hose reels"), ("M-PIPE-CHWR", "Sprinkler riser"), (lambda cv, at: valve(cv, at), "Isolating valve"), (lambda cv, at: check_valve(cv, at), "Non-return valve"), (lambda cv, at: pump(cv, at, r=3), "Pump")), step=9)
    head = Head("MEP-FF-001", ("WET RISER AND SPRINKLER", "RISER DIAGRAM"), FIRE, "MEP", "NTS", "25 MAR 2026", (
        "Wet risers in the stair lobbies, one landing valve per floor.",
        "Pressure reducing landing valves at B1 and GF, where the pressure exceeds 7 bar.",
        "Valves supervised and locked open.",
        "Flow and pressure test with the civil defence.",
        "Drain and air release at each riser.",
    ), ("MEP-FF-002  Fire pump room", "MEP-FF-101  Sprinkler layout"), schematic=True)
    return finish(sheet, head, revision)


def fire_pumps(revision: str):
    sheet = start()
    from symbols import door, wall
    length, width, depth = loads.FIRE_TANK_MM
    pumps_x, tank_x = 9000, 9400  # the pump room, the tank wall, then the tank
    right = tank_x + length
    v = sheet.view(50, (30, 190, 450, 385), (10300, 3000))
    wall(v, -200, -200, right + 200, 0)
    wall(v, -200, 0, 0, width)
    wall(v, -200, width, 800, width + 200)
    wall(v, 2000, width, right + 200, width + 200)
    for x1, x2 in ((pumps_x, tank_x), (right, right + 200)):
        v.area(x1, 0, x2, width, "CONC", "A-DETL-PATT")
        v.rect(x1, 0, x2, width, "S-CONC")
    door(v, (800, width + 200), 1200, 0, 90)
    v.rect(tank_x, 0, right, width, "M-EQPM", 70)
    v.line((tank_x, 0), (right, width), "A-DETL-THIN")
    middle = (tank_x + right) / 2
    v.text((middle, 3900), "FIRE TANK, CONCRETE, LINED", 2.6, "MC", bold=True)
    v.text((middle, 3450), f"{loads.fire_tank_m3():.0f} m3 AT {depth} WATER DEPTH", 2.2, "MC")
    v.rect(right - 1400, 600, right - 500, 1500, "A-HIDDEN")
    v.text((right - 950, 1750), "ACCESS HATCH", 1.8, "MC")
    for y, tag, size in ((600, f"ELECTRIC {loads.FIRE_PUMP_KW} kW", 2200), (2300, "DIESEL", 2600), (4200, "JOCKEY 2.2 kW", 900)):
        v.rect(1800, y, 1800 + size, y + 800, "M-EQPM", 50)
        v.circle((2200, y + 400), 300, "M-EQPM")
        v.text((1800 + size / 2 + 300, y + 1050), tag, 2.0, "MC", bold=True)
        v.line((1800 + size, y + 400), (8300, y + 400), "M-PIPE-CHWS")
        v.line((900, y + 400), (1800, y + 400), "M-PIPE-CHWS")
        for x in (5600, 6200):
            v.pline([(x - 130, y + 300), (x - 130, y + 500), (x + 130, y + 300), (x + 130, y + 500)], "M-EQPM", True)
    v.line((900, 1000), (900, 4600), "M-PIPE-CHWS", 100)
    v.text((620, 2800), "DISCHARGE HEADER DN150", 1.9, "MC", 90)
    v.line((8300, 1000), (8300, 4600), "M-PIPE-CHWS", 100)
    v.line((8300, 1000), (tank_x, 1000), "M-PIPE-CHWS", 100)
    v.text((8150, 2000), "SUCTION DN200", 1.9, "MC", 90)
    v.rect(4600, 4800, 6600, 5400, "E-CONT", 50)
    v.text((5600, 5100), "PUMP PANELS", 1.9, "MC")
    v.dims([0, pumps_x, tank_x, right], width + 900, "x", width + 200)
    v.dims([0, 600, 2300, 4200, width], -700, "y", -300)
    sheet.paper.title((45, 196), 1, "FIRE PUMP ROOM AND TANK - BASEMENT, GRIDS 3-6 / C-D", "1:50", 190)
    c = sheet.paper
    c.table((490, 560), (60, 122), [
        ("PUMP SET", ""),
        ("Electric pump", f"{DUTY}, {loads.FIRE_PUMP_KW} kW"),
        ("Diesel pump", f"{DUTY}, radiator cooled"),
        ("Jockey pump", "1.5 L/s at 11 bar, 2.2 kW"),
        ("Start, jockey", "10.5 bar, stop 11 bar"),
        ("Start, electric", "9.5 bar, stop by hand"),
        ("Start, diesel", "8.5 bar, stop by hand"),
        ("Test line", "Flow meter back to the tank"),
        ("Tank inside", f"{length} x {width} x {depth} water"),
        ("Tank holds / needs", f"{loads.fire_tank_m3():.0f} m3 / {loads.FIRE_FLOW_LS * 3.6:.0f} m3 for 60 min"),
    ], row_h=7, size=2.1)
    c.table((490, 465), (60, 122), [
        ("THE ROOM", ""),
        ("Enclosure", "2 hour fire rated"),
        ("Access", "Direct from stair 2 and the ramp"),
        ("Ventilation", "Combustion and cooling air for the diesel"),
        ("Drainage", "Floor gully to sump"),
    ], row_h=7, size=2.1)
    legend(c, 30, 160, (("M-PIPE-CHWS", "Fire water pipe"), ("M-EQPM", "Pump, tank and valve"), ("E-CONT", "Control panel"), ("A-WALL", "Rated wall")))
    head = Head("MEP-FF-002", ("FIRE PUMP ROOM",), FIRE, "MEP", "1:50", "04 JUN 2026", (
        "Listed pumps with flooded suction from the tank.",
        "Diesel tank in a bund, exhaust to outside.",
        "Pump running and fault signals to the fire alarm panel.",
        "Weekly start test from the pressure drop.",
        "Keep 1000 mm clear around every pump.",
    ), ("MEP-FF-001  Wet riser diagram",), status="SHOP DRAWING", area=((14400, 12000, 39500, 17750),))
    return finish(sheet, head, revision)
