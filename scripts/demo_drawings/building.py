"""The floor plate of the fictional tower, shared by the plans so that the disciplines line up.

Model units are mm. x runs along grid lines 1 to 6, y upwards along grid lines A to D. The core
toilets of ARC-SD-501 sit between grids 3-4 and C-D.
"""

from __future__ import annotations

from cad import Canvas
from symbols import basin, column, door, urinal, wall, wc

GX = {"1": 0, "2": 7200, "3": 14400, "4": 25100, "5": 32300, "6": 39500}
GY = {"A": 0, "B": 6000, "C": 12000, "D": 17750}
WIDTH, DEPTH = 39500, 17750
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
    wc(v, m(7100, 1900), 270 if side > 0 else 270)
    basin(v, m(5400, 350), 180 if side > 0 else 0)
    (ax, ay), (bx, by) = m(6000, 100), m(7100, 1200)
    v.rect(ax, min(ay, by), bx, max(ay, by), "A-FLOR-FIXT")
    v.line(m(6000, 100), m(7100, 1200), "A-FLOR-FIXT", 13)
    (ax, ay), (bx, by) = m(100, 100), m(700, 2900)
    v.rect(ax, min(ay, by), bx, max(ay, by), "A-FLOR-FIXT")
    v.circle(m(400, 900), 180, "A-FLOR-FIXT")
    for dx, dy in ((-130, -130), (130, -130), (-130, 130), (130, 130)):
        v.circle(m(400 + dx, 2100 + dy), 75, "A-FLOR-FIXT")
    for x1, y1, x2, y2 in (
        (4600, depth - 2400, 6600, depth - 400),      # bed
        (600, depth - 1400, 2800, depth - 600),       # sofa
        (1100, 3300, 2500, 4200),                     # table
        (3750, depth - 4100, 4350, depth - 2500),     # wardrobe
    ):
        (ax, ay), (bx, by) = m(x1, y1), m(x2, y2)
        v.rect(ax, min(ay, by), bx, max(ay, by), "A-FLOR-SPEC")


def unit_labels(v: Canvas, floor: str, size=2.0) -> None:
    for x0, face, side, depth, number in units():
        m = _mapper(x0, face, side)
        v.room(m(1900, depth - 2600), "LIVING / DINING", f"{floor}{number}-1",
               3.5 * (depth - 3000) / 1e6 * 1000, size)
        v.room(m(5400, depth - 3300), "BEDROOM", f"{floor}{number}-2", 3.4 * 4.0, size)
        v.text(m(5900, 1550), "BATH", size * 0.8, "MC")
        v.text(m(1700, 1400), "KITCHEN", size * 0.8, "MC")


def _external(v: Canvas, layer) -> None:
    """The facade wall with a window to each living room and bedroom."""
    for y0, y1 in ((-100, 100), (DEPTH - 100, DEPTH + 100)):
        openings = sorted((x0 + a, x0 + b) for x0 in BAYS for a, b in ((700, 3100), (4500, 6300)))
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


def core(v: Canvas, layer=None, label=True) -> None:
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
    # toilet core: the walls of ARC-SD-501 at a smaller scale
    base_y = CORRIDOR[1] + 150
    for x in (14600, 18000, 21500, 23800):
        _solid_wall(v, x, base_y + 1950, x + 100, DEPTH - 100, layer)
    _solid_wall(v, 14600, base_y + 1800, 24900, base_y + 1950, layer)
    fine_layer = layer or "A-DOOR"
    for x1, x2 in ((14700, 15650), (15675, 16625), (18100, 19225), (19250, 20350), (20375, 21500)):
        v.line((x1, base_y + 3940), (x1 + 120, base_y + 3940), fine_layer)
        v.line((x1 + 720, base_y + 3940), (x2, base_y + 3940), fine_layer)
        v.line((x2, base_y + 3940), (x2, DEPTH - 100), fine_layer)
        if not layer:
            door(v, (x1 + 120, base_y + 3940), 600, 0, 90, 25)
        wc(v, ((x1 + x2) / 2, DEPTH - 100))
    for y in (base_y + 2450, base_y + 3150):
        basin(v, (14980, y), 90)
        basin(v, (21220, y), 270)
    for y in (base_y + 4200, base_y + 4950):
        urinal(v, (18000, y), 270)
    wc(v, (23300, base_y + 4500))
    basin(v, (21830, base_y + 3300), 90)
    _solid_wall(v, 21600, base_y + 4500, 23800, base_y + 4600, layer)
    if label:
        for x, name in ((16300, "MALE WC"), (19800, "FEMALE WC"), (22700, "ACC. WC"), (24400, "CL.")):
            v.text((x, base_y + 3000), name, 1.7, "MC", bold=True)
        v.text((19750, base_y + 900), "SEE ARC-SD-501", 1.8, "MC")


def plate(v: Canvas, layer=None, furniture=True, labels=True) -> None:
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
        start = 100
        for a, end in sorted(gaps) + [(WIDTH - 100, WIDTH - 100)]:
            _solid_wall(v, start, y0, a, y1, layer)
            start = end
    for x0, face, side, depth, _ in units():
        apartment_fitout(v, x0, face, side, depth, layer, furniture)
    core(v, layer, labels)
    for gx in GX.values():
        for gy in (0, DEPTH, CORRIDOR[0] - 300, CORRIDOR[1] + 300):
            if layer:
                v.rect(gx - 150, gy - 300, gx + 150, gy + 300, layer)
            else:
                column(v, (gx, gy), 300, 600)
