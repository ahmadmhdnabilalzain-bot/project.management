"""The floor plate of the fictional tower, shared by the plans so that the disciplines line up.

Model units are mm. x runs along grid lines 1 to 6, y upwards along grid lines A to D. The core
toilets of ARC-SD-501 sit between grids 3-4 and C-D.
"""

from __future__ import annotations

import math

from cad import Canvas
from symbols import basin, column, door, urinal, wall, wc

GX = {"1": 0, "2": 7200, "3": 14400, "4": 25100, "5": 32300, "6": 39500}
GY = {"A": 0, "B": 6000, "C": 12000, "D": 17750}
WIDTH, DEPTH = 39500, 17750
# The two riser shafts of the core, north of the corridor between grids 3-4: (x1, y1, x2, y2).
SERVICES_RISER = (21500, 16700, 23700, 17650)  # water: chilled water, sprinklers, fresh air
ELECTRICAL_RISER = (23800, 16700, 25000, 17650)  # busbar, data and fire alarm, each boxed off
CORRIDOR = (8100, 9900)  # inner faces of the corridor walls, between B and C
BAYS = (0, 7200, 25100, 32300)  # left edges of the apartment bays, each 7200 wide
UNIT_NUMBERS = {(0, -1): "01", (7200, -1): "02", (25100, -1): "03", (32300, -1): "04",
                (0, 1): "05", (7200, 1): "06", (25100, 1): "07", (32300, 1): "08"}


def grids(v: Canvas, dims: bool = True) -> None:
    for label, x in GX.items():
        v.grid(label, (x, -1600), (x, DEPTH + v.mm(22)), (False, True))
    for label, y in GY.items():
        v.grid(label, (-v.mm(22), y), (WIDTH + 1600, y), (True, False))
    if dims:
        xs, ys = list(GX.values()), list(GY.values())
        v.dims(xs, DEPTH + v.mm(14), "x", DEPTH + 300)
        v.dims([0, WIDTH], DEPTH + v.mm(20), "x", DEPTH + 300)
        v.dims(ys, -v.mm(14), "y", -300)
        v.dims([0, DEPTH], -v.mm(20), "y", -300)


def units():
    """(left edge, corridor face, direction away from the corridor, depth, number) of each."""
    for x0 in BAYS:
        for side in (-1, 1):
            face = CORRIDOR[1] if side > 0 else CORRIDOR[0]
            depth = DEPTH - face if side > 0 else face
            yield x0, face, side, depth, UNIT_NUMBERS[(x0, side)]


def _mapper(x0, face, side):
    return lambda x, y: (x0 + x, face + side * y)


def apartment_fitout(v: Canvas, x0, face, side, depth, layer=None, furniture=True) -> None:
    """Internal walls, doors and fittings of one apartment. `layer` draws it all as background."""
    m = _mapper(x0, face, side)

    def part(x1, y1, x2, y2):
        (ax, ay), (bx, by) = m(x1, y1), m(x2, y2)
        box = (min(ax, bx), min(ay, by), max(ax, bx), max(ay, by))
        if layer:
            v.rect(*box, layer)
        else:
            wall(v, *box, "BLOCK-LIGHT")

    def swing(hx, hy, width, closed, turn):
        angle = closed if closed in (0, 180) else (closed * side) % 360
        if layer:
            tip = (hx, hy + turn * width) if closed in (0, 180) else (hx + turn * width * (1 if closed == 90 else -1) * -1, hy)
            v.line(m(hx, hy), m(*tip), layer)
        else:
            door(v, m(hx, hy), width, angle, turn * side)

    part(4850, 100, 4950, 850)       # bathroom wall, broken at its door
    part(4850, 1650, 4950, 2500)
    part(4950, 2400, 7100, 2500)
    part(3600, depth - 4300, 3900, depth - 4200)   # bedroom wall
    part(4800, depth - 4300, 7100, depth - 4200)
    part(3600, depth - 4200, 3700, depth - 200)
    swing(3900, depth - 4200, 900, 0, 1)
    swing(4950, 850, 800, 90, -1)
    if not furniture:
        return
    fixed = layer or "A-FLOR-FIXT"
    wc(v, m(7100, 1900), 270 if side > 0 else 270, fixed)
    basin(v, m(5400, 350), 180 if side > 0 else 0, fixed)
    (ax, ay), (bx, by) = m(6000, 100), m(7100, 1200)
    v.rect(ax, min(ay, by), bx, max(ay, by), fixed)
    v.line(m(6000, 100), m(7100, 1200), fixed, 13)
    (ax, ay), (bx, by) = m(100, 100), m(700, 2900)
    v.rect(ax, min(ay, by), bx, max(ay, by), fixed)
    v.circle(m(400, 900), 180, fixed)
    for dx, dy in ((-130, -130), (130, -130), (-130, 130), (130, 130)):
        v.circle(m(400 + dx, 2100 + dy), 75, fixed)
    for x1, y1, x2, y2 in (
        (4600, depth - 2400, 6600, depth - 400),      # bed
        (600, depth - 1400, 2800, depth - 600),       # sofa
        (1100, 3300, 2500, 4200),                     # table
        (3750, depth - 4100, 4350, depth - 2500),     # wardrobe
    ):
        (ax, ay), (bx, by) = m(x1, y1), m(x2, y2)
        v.rect(ax, min(ay, by), bx, max(ay, by), layer or "A-FLOR-SPEC")


def unit_labels(v: Canvas, floor: str, size=2.0) -> None:
    for x0, face, side, depth, number in units():
        m = _mapper(x0, face, side)
        v.room(m(1900, depth - 2600), "LIVING / DINING", f"{floor}{number}-1",
               3.5 * (depth - 3000) / 1e6 * 1000, size)
        v.room(m(5400, depth - 3300), "BEDROOM", f"{floor}{number}-2", 3.4 * 4.0, size)
        v.text(m(5900, 1550), "BATH", size * 0.8, "MC")
        v.text(m(1700, 1400), "KITCHEN", size * 0.8, "MC")


def _external(v: Canvas, layer) -> None:
    """The facade wall with a window to each living room and bedroom, and to the two stairs."""
    for y0, y1 in ((-100, 100), (DEPTH - 100, DEPTH + 100)):
        openings = [(x0 + a, x0 + b) for x0 in BAYS for a, b in ((700, 3100), (4500, 6300))]
        if y0 < 0:  # the stairs are on the south face
            openings += [(15200, 16700), (22800, 24300)]
        openings.sort()
        start = -100
        for a, b in openings:
            _solid_wall(v, start, y0, a, y1, layer)
            for offset in (y0 + 60, (y0 + y1) / 2, y1 - 60):
                v.line((a, offset), (b, offset), layer or "A-GLAZ")
            start = b
        _solid_wall(v, start, y0, WIDTH + 100, y1, layer)
    for x0, x1 in ((-100, 100), (WIDTH - 100, WIDTH + 100)):
        _solid_wall(v, x0, 100, x1, DEPTH - 100, layer)


def _solid_wall(v, x1, y1, x2, y2, layer):
    if layer:
        v.rect(x1, y1, x2, y2, layer)
    else:
        wall(v, x1, y1, x2, y2, "BLOCK")


def core(v: Canvas, layer=None, label=True, toilets=False) -> None:
    """Lifts and stairs south of the corridor, the toilet core north of it."""
    line = layer or "A-WALL"
    fine = layer or "A-DETL-THIN"
    for x in (14400, 25100):
        _solid_wall(v, x - 100, 100, x + 100, CORRIDOR[0] - 150, layer)
        _solid_wall(v, x - 100, CORRIDOR[1] + 150, x + 100, DEPTH - 100, layer)
    for x0 in (14600, 22300):  # two stairs
        v.rect(x0, 200, x0 + 2600, 5600, line)
        for step in range(14):
            v.line((x0 + 100, 1500 + step * 280), (x0 + 2500, 1500 + step * 280), fine)
        v.line((x0 + 1300, 1500), (x0 + 1300, 5140), fine)
        v.line((x0 + 650, 1700), (x0 + 650, 4900), fine)
        if label:
            v.text((x0 + 1300, 800), "STAIR " + ("1" if x0 < 20000 else "2"), 2.0, "MC", bold=True)
    for x0 in (17350, 19850):  # two lifts
        v.rect(x0, 200, x0 + 2300, 2800, line)
        v.rect(x0 + 250, 450, x0 + 2050, 2550, fine)
        v.line((x0 + 250, 450), (x0 + 2050, 2550), fine)
        v.line((x0 + 250, 2550), (x0 + 2050, 450), fine)
        v.rect(x0 + 600, 2800, x0 + 1700, 2900, line)
        if label:
            v.text((x0 + 1150, 1500), "LIFT " + ("1" if x0 < 19000 else "2"), 2.0, "MC", bold=True)
    for x0 in (14600, 22300):  # stair doors, opening in the direction of escape
        for a, c in ((x0, x0 + 750), (x0 + 1850, x0 + 2600)):
            _solid_wall(v, a, 5600, c, 5750, layer)
        if layer:
            v.line((x0 + 750, 5675), (x0 + 750, 4575), layer)
        else:
            door(v, (x0 + 750, 5600), 1100, 0, -90)
    if label:
        v.room((19750, 5600), "LIFT LOBBY", "LB-01", 26.0, 2.2)
    # the core toilets, exactly as ARC-SD-501 draws them
    block = Canvas(v.sheet, v.space, (v.origin[0] + TOILETS[0], v.origin[1] + TOILETS[1]), v.s)
    toilet_block(block, layer, fittings=toilets)
    if label and not toilets:
        block.text((5000, 3100), "CLEANER'S STORE", 1.8, "MC", bold=True)
        block.text((5000, 2500), "THE TOILET CORE IS ON LEVEL 5: ARC-SD-501", 1.6, "MC")
    if label and toilets:
        for x, y, name in ((1700, 3300, "MALE WC"), (5200, 3300, "FEMALE WC"), (8100, 3150, "ACC. WC"), (9900, 3150, "CL.")):
            block.text((x, y), name, 1.7, "MC", bold=True)
        for x, y, tag in ((2550, 1450, "D1"), (4350, 1450, "D2"), (7800, 1450, "D3"), (9900, 800, "D4")):
            block.tag((x, y), tag, "circle", 1.5)
        block.text((3000, 750), "SEE ARC-SD-501", 1.8, "MC")
        v.text((16800, 11000), "AMENITY LOBBY", 2.0, "MC", bold=True)


# Where ARC-SD-501's own origin (the inside corner at grids 3 and C) falls on the plate.
TOILETS = (GX["3"] + 100, GY["C"] + 100)
# The opening to the lift lobby, in the toilet block's own coordinates.
LOBBY_OPENING = (4650, 5850)


def toilet_block(v: Canvas, layer=None, revised: bool = True, fittings: bool = True) -> None:
    """Walls, doors and fittings of the core toilets. `revised` is revision B of ARC-SD-501."""

    def part(x1, y1, x2, y2):
        _solid_wall(v, x1, y1, x2, y2, layer)

    def swing(hinge, width, closed, turn, leaf=40):
        if layer:
            angle = math.radians(closed + turn)
            v.line(hinge, (hinge[0] + width * math.cos(angle), hinge[1] + width * math.sin(angle)), layer)
        else:
            door(v, hinge, width, closed, turn, leaf)

    fitting = layer or "A-FLOR-FIXT"
    a, b = LOBBY_OPENING
    part(-200, -200, a, 0)
    part(b, -200, 10700, 0)
    part(-200, 5550, 10700, 5750)
    part(-200, 0, 0, 5550)
    part(10500, 0, 10700, 5550)
    if not fittings:  # the floors without the toilet core keep the walls and the riser shafts
        for box in ((6900, 4500, 9200, 4600), (9300, 4500, 10500, 4600), (6900, 4600, 7000, 5550), (9200, 4600, 9300, 5550)):
            part(*box)
        _core_columns(v, layer)
        return
    d3 = (7300, 8300) if revised else (7350, 8150)
    start = 0
    for left, right in ((2100, 3000), (3900, 4800), d3, (9525, 10275)):
        part(start, 1800, left, 1950)
        start = right
    part(start, 1800, 10500, 1950)
    for x in (3400, 6900, 9200):
        part(x, 1950, x + 100, 5550)
    part(7000, 4500, 9200, 4600)
    part(9300, 4500, 10500, 4600)
    swing((3000, 1950), 900, 180, -90)
    swing((3900, 1950), 900, 0, 90)
    swing((10275, 1800), 750, 180, 90)
    fine = layer or "A-DOOR"
    if revised:
        v.rect(8250, 1730, 9350, 1775, fine)
        v.line((7250, 1795), (9420, 1795), layer or "A-DOOR-SWING")
        v.rect(7300, 1730, 8300, 1775, layer or "A-HIDDEN")
        if not layer:
            v.line((7600, 1680), (8150, 1680), "A-ANNO-SYMB")
            v.solid([(8300, 1680), (8150, 1725), (8150, 1635)], "A-ANNO-SYMB")
    else:
        swing((7350, 1950), 800, 0, 90)
    # cubicles: male two, female three, 600 leaf opening in
    for x1, x2 in ((0, 950), (975, 1925), (3500, 4625), (4650, 5750), (5775, 6900)):
        left = x1 + 120
        v.rect(x1, 3937, left, 3963, fine)
        v.rect(left + 600, 3937, x2, 3963, fine)
        swing((left, 3963), 600, 0, 90, 25)
        wc(v, ((x1 + x2) / 2, 5550), layer=fitting)
    for x in (950, 1925, 4625, 5750):
        v.rect(x, 3937, x + 25, 5550, fine)
    urinal(v, (3400, 4350), 270, fitting)
    urinal(v, (3400, 5100), 270, fitting)
    v.rect(2950, 4712, 3400, 4738, fine)
    v.rect(0, 2150, 550, 3550, fitting)
    v.rect(6350, 2150, 6900, 3550, fitting)
    for y in (2500, 3200):
        basin(v, (280, y), 90, fitting)
        basin(v, (6620, y), 270, fitting)
    wc(v, (8700, 4500), layer=fitting)
    basin(v, (7230, 3350), 90, fitting)
    v.line((9140, 3450), (9140, 4400), fitting, 50)
    v.line((8320, 3800), (8320, 4480), fitting, 50)
    v.rect(9550, 3950, 10250, 4450, fitting)
    v.circle((9900, 4200), 160, fitting)
    _core_columns(v, layer)


def _core_columns(v: Canvas, layer) -> None:
    for x in (-100, 10600):
        for y in (-100, 5650):
            if layer:
                v.rect(x - 150, y - 300, x + 150, y + 300, layer)
            else:
                column(v, (x, y), 300, 600)


def plate(v: Canvas, layer=None, furniture=True, labels=True, toilets=False) -> None:
    """Walls, doors and fittings of a whole floor; `layer` greys it as a background."""
    _external(v, layer)
    for x in (7200, 32300):
        _solid_wall(v, x - 100, 100, x + 100, CORRIDOR[0] - 150, layer)
        _solid_wall(v, x - 100, CORRIDOR[1] + 150, x + 100, DEPTH - 100, layer)
    for y0, y1, side in ((CORRIDOR[0] - 150, CORRIDOR[0], -1), (CORRIDOR[1], CORRIDOR[1] + 150, 1)):
        face = CORRIDOR[1] if side > 0 else CORRIDOR[0]
        gaps = [(x0 + 2900, x0 + 3900) for x0 in BAYS]
        for a, _ in gaps:
            if layer:
                v.line((a, face), (a, face + side * 1000), layer)
            else:
                door(v, (a, face + side * 150), 1000, 0, 90 * side)
        if side < 0:  # open to the lift lobby
            gaps.append((17200, 22300))
        else:  # and to the amenity lobby in front of the core toilets
            gaps.append((TOILETS[0] + LOBBY_OPENING[0], TOILETS[0] + LOBBY_OPENING[1]))
        start = 100
        for a, end in sorted(gaps) + [(WIDTH - 100, WIDTH - 100)]:
            _solid_wall(v, start, y0, a, y1, layer)
            start = end
    for x0, face, side, depth, _ in units():
        apartment_fitout(v, x0, face, side, depth, layer, furniture)
    core(v, layer, labels, toilets)
    for gx in GX.values():
        for gy in GY.values():
            if gx in (GX["3"], GX["4"]) and gy >= GY["C"]:
                continue  # drawn with the core toilets
            if layer:
                v.rect(gx - 150, gy - 300, gx + 150, gy + 300, layer)
            else:
                column(v, (gx, gy), 300, 600)
