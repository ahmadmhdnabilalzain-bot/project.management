"""Blocks and building parts used on several sheets."""

from __future__ import annotations


def _wc(b):
    b.add_lwpolyline([(-200, 0), (200, 0), (200, -180), (-200, -180)], close=True)
    b.add_ellipse((0, -430), major_axis=(0, 270), ratio=0.67)
    b.add_ellipse((0, -455), major_axis=(0, 195), ratio=0.65)
    b.add_line((-60, -90), (60, -90))


def _basin(b):
    b.add_ellipse((0, 0), major_axis=(250, 0), ratio=0.72)
    b.add_ellipse((0, -15), major_axis=(195, 0), ratio=0.68)
    b.add_circle((0, -15), 22)
    b.add_circle((0, 145), 18)
    b.add_line((0, 145), (0, 70))


def _urinal(b):
    b.add_lwpolyline([(-190, 0), (190, 0), (190, -110), (90, -340), (-90, -340), (-190, -110)], close=True)
    b.add_ellipse((0, -170), major_axis=(0, 110), ratio=0.8)


def _drain(b):
    b.add_circle((0, 0), 75)
    b.add_lwpolyline([(-53, -53), (53, 53)])
    b.add_lwpolyline([(-53, 53), (53, -53)])


def wc(canvas, at, rotation=0.0, layer="A-FLOR-FIXT"):
    canvas.insert(canvas.sheet.block("WC-WALL-HUNG", _wc), at, rotation, layer=layer)


def basin(canvas, at, rotation=0.0, layer="A-FLOR-FIXT"):
    canvas.insert(canvas.sheet.block("BASIN-500", _basin), at, rotation, layer=layer)


def urinal(canvas, at, rotation=0.0, layer="A-FLOR-FIXT"):
    canvas.insert(canvas.sheet.block("URINAL", _urinal), at, rotation, layer=layer)


def floor_drain(canvas, at):
    canvas.insert(canvas.sheet.block("FLOOR-DRAIN-150", _drain), at)


def door(canvas, hinge, width, closed_angle, swing=90.0, leaf=40.0):
    """A single door drawn open: `closed_angle` points from the hinge to the latch when shut,
    `swing` is +90 or -90."""
    import math

    open_angle = math.radians(closed_angle + swing)
    along = (math.cos(open_angle), math.sin(open_angle))
    shut = math.radians(closed_angle)
    thick = (math.cos(shut) * leaf, math.sin(shut) * leaf)
    hx, hy = hinge
    tip = (hx + along[0] * width, hy + along[1] * width)
    canvas.pline([hinge, tip, (tip[0] + thick[0], tip[1] + thick[1]), (hx + thick[0], hy + thick[1])], "A-DOOR", True)
    start, end = sorted((closed_angle, closed_angle + swing))
    canvas.arc(hinge, width, start, end, "A-DOOR-SWING")


def _visible(start, end, spans):
    """The parts of start..end that no span covers."""
    for low, high in sorted(spans):
        if low > start:
            yield start, min(low, end)
        start = max(start, high)
        if start >= end:
            return
    yield start, end


def tiles(canvas, x1, y1, x2, y2, step_x, step_y, layer="A-FLOR-PATT", behind=()):
    """Joint lines of a tiled face, stopped at the boxes (x1, y1, x2, y2) that stand before it."""
    x = x1 + step_x
    while x < x2 - 1:
        for a, b in _visible(y1, y2, [(q, s) for p, q, r, s in behind if p < x < r]):
            canvas.line((x, a), (x, b), layer)
        x += step_x
    y = y1 + step_y
    while y < y2 - 1:
        for a, b in _visible(x1, x2, [(p, r) for p, q, r, s in behind if q < y < s]):
            canvas.line((a, y), (b, y), layer)
        y += step_y


def wall(canvas, x1, y1, x2, y2, pattern="BLOCK"):
    """A straight blockwork wall, cut: outline and hatch."""
    canvas.area(x1, y1, x2, y2, pattern)
    canvas.rect(x1, y1, x2, y2, "A-WALL")


def column(canvas, centre, width, depth):
    x, y = centre
    box = (x - width / 2, y - depth / 2, x + width / 2, y + depth / 2)
    canvas.solid([(box[0], box[1]), (box[2], box[1]), (box[2], box[3]), (box[0], box[3])], "A-WALL-PATT", colour=253)
    canvas.area(*box, "CONC")
    canvas.rect(*box, "S-CONC")
