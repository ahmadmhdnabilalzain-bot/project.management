"""The electrical loads of the fictional tower, so that every electrical sheet adds up the same."""

from __future__ import annotations

APARTMENTS_PER_FLOOR = 8
FLOORS = 10  # L1 to L10, the residential floors (G + 10)
APARTMENTS = FLOORS * APARTMENTS_PER_FLOOR
# Fire water: one duty for the pumps, the riser diagram and the tank.
FIRE_FLOW_LS = 47
FIRE_HEAD_BAR = 9.5
FIRE_PUMP_KW = 75
FIRE_TANK_MM = (12000, 5600, 2600)  # inside length, width and water depth
# One apartment, connected load in kW.
APARTMENT = (("Lighting", 0.6), ("Socket outlets", 3.0), ("Fan coil unit", 0.3),
             ("Water heater", 1.5), ("Cooker", 3.0), ("Washing machine", 2.0))
APARTMENT_KW = round(sum(kw for _, kw in APARTMENT), 1)
APARTMENT_DEMAND = 0.6
# Common services of one typical floor, all on phase B of its board.
FLOOR_COMMON = (("Corridor and lobby lighting", "B", 0.9, 10, 2.5), ("Cleaner's store and water heater", "B", 2.8, 20, 4.0),
                ("Corridor socket outlets", "B", 1.2, 20, 4.0), ("ELV cabinet", "B", 0.6, 16, 2.5),
                ("Corridor fan coil unit", "B", 0.4, 16, 2.5), ("Emergency and exit lights", "B", 0.3, 10, 2.5))
# Landlord loads of the main board: (name, connected kW, demand factor, on the generator)
PLANT = (
    ("Chiller 1", 75.0, 0.9, False), ("Chiller 2", 75.0, 0.9, False),
    ("Chilled water pumps, duty and standby", 22.0, 0.5, False),
    ("Lifts 1 and 2", 22.0, 0.8, True), ("Domestic water pumps", 11.0, 0.5, True),
    ("Car park fans", 21.0, 0.5, True), ("Stair pressurisation fans", 11.0, 0.3, True),
    ("Fire pump, electric", float(FIRE_PUMP_KW), 0.0, True), ("Jockey pump", 2.2, 0.0, True),
    ("Common lighting and emergency lighting", 24.0, 0.9, True),
    ("Landlord small power", 20.0, 0.5, False),
)
PF = 0.9
# The cubicles of the main board, left to right: (name, width in mm, devices).
CUBICLES = (("INCOMER", 800, ("ACB 1600 A",)), ("BUSBAR RISER", 600, ("F1 1000 A",)),
            ("OUTGOING 1", 700, ("F2 160 A", "F3 160 A", "F4 63 A", "F5 63 A")),
            ("OUTGOING 2", 700, ("F6 630 A", "F8 400 A spare")),
            ("CAPACITORS", 1200, ("F7 250 A", "125 kVAr", "5 x 25 kVAr")),
            ("ATS / EMDB", 800, ("ATS 630 A", "EMDB ways E1-E7")))
BOARD_MM = sum(width for _, width, _ in CUBICLES)
TRANSFORMER_KVA = 1000
GENERATOR_KVA = 350
CAPACITOR_KVAR = 125


def floor_circuits():
    """(way, description, phase, kW demand, breaker A, cable mm2) of the board of one floor."""
    rows, phases = [], "RRRYYYBB"
    for i, phase in enumerate(phases, 1):
        rows.append((i, f"Apartment {i:02d} board", phase, round(APARTMENT_KW * APARTMENT_DEMAND, 2), 40, 10.0))
    for j, (name, phase, kw, amps, cable) in enumerate(FLOOR_COMMON, len(rows) + 1):
        rows.append((j, name, phase, kw, amps, cable))
    return rows


def floor_phase_kw():
    totals = {"R": 0.0, "Y": 0.0, "B": 0.0}
    for _, _, phase, kw, _, _ in floor_circuits():
        totals[phase] += kw
    return {k: round(v, 2) for k, v in totals.items()}


def floor_kw() -> float:
    return round(sum(floor_phase_kw().values()), 2)


def amps(kw: float) -> float:
    return kw * 1000 / (3**0.5 * 400 * PF)


def fire_tank_m3() -> float:
    length, width, depth = FIRE_TANK_MM
    return length * width * depth / 1e9


def totals():
    """(connected kW, maximum demand kW, essential connected kW)."""
    apartments = FLOORS * APARTMENTS_PER_FLOOR * APARTMENT_KW
    common = FLOORS * sum(row[2] for row in FLOOR_COMMON)
    connected = apartments + common + sum(p[1] for p in PLANT)
    demand = FLOORS * floor_kw() * 0.9 + sum(p[1] * p[2] for p in PLANT)
    essential = sum(p[1] for p in PLANT if p[3])
    return round(connected, 1), round(demand, 1), round(essential, 1)
