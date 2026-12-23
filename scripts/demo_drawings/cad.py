"""Builds one example sheet as a DXF: real layers, line types, line weights, blocks and dimensions.

Geometry lives in model space at true size (mm). Each view is a viewport of an A1 paper layout,
so the file opens in a CAD program the way a drawing office leaves it. Notes, tables and the title
block live in paper space. plot.py turns the saved DXF into the PDF.
"""

from __future__ import annotations

import math

import ezdxf
from ezdxf.enums import TextEntityAlignment as Align

SHEET_W, SHEET_H = 841.0, 594.0
NARROW = 0.85  # width factor of the lettering, and of the plot
VIEWPORT_LAYER = "G-VPRT"

# name: (ACI colour, line weight in 1/100 mm, line type)
LAYERS = {
    "A-GRID": (8, 18, "CENTER"),
    "A-GRID-IDEN": (7, 25, "CONTINUOUS"),
    "A-WALL": (7, 50, "CONTINUOUS"),
    "A-WALL-FNSH": (8, 13, "CONTINUOUS"),
    "A-WALL-PATT": (8, 9, "CONTINUOUS"),
    "A-DOOR": (7, 25, "CONTINUOUS"),
    "A-DOOR-SWING": (8, 13, "CONTINUOUS"),
    "A-GLAZ": (7, 25, "CONTINUOUS"),
    "A-FLOR-FIXT": (7, 18, "CONTINUOUS"),
    "A-FLOR-SPEC": (8, 13, "CONTINUOUS"),
    "A-FLOR-PATT": (9, 9, "CONTINUOUS"),
    "A-CLNG": (7, 18, "CONTINUOUS"),
    "A-CLNG-GRID": (9, 9, "CONTINUOUS"),
    "A-HIDDEN": (8, 13, "DASHED"),
    "A-DETL": (7, 25, "CONTINUOUS"),
    "A-DETL-THIN": (8, 13, "CONTINUOUS"),
    "A-DETL-PATT": (8, 9, "CONTINUOUS"),
    "A-SECT-IDEN": (7, 35, "CONTINUOUS"),
    "A-ANNO-DIMS": (7, 13, "CONTINUOUS"),
    "A-ANNO-TEXT": (7, 18, "CONTINUOUS"),
    "A-ANNO-SYMB": (7, 18, "CONTINUOUS"),
    "A-ANNO-REVC": (1, 35, "CONTINUOUS"),
    "S-CONC": (7, 50, "CONTINUOUS"),
    "S-CONC-HIDN": (8, 18, "DASHED"),
    "S-RBAR": (7, 35, "CONTINUOUS"),
    "S-RBAR-TOP": (7, 35, "DASHED"),
    "S-STEL": (7, 50, "CONTINUOUS"),
    "M-DUCT": (7, 35, "CONTINUOUS"),
    "M-DUCT-CNTR": (8, 13, "CENTER"),
    "M-PIPE-CHWS": (5, 50, "CONTINUOUS"),
    "M-PIPE-CHWR": (5, 50, "DASHED"),
    "M-PIPE-CDRN": (7, 25, "DASHDOT"),
    "M-EQPM": (7, 35, "CONTINUOUS"),
    "E-ELV-DEVC": (7, 35, "CONTINUOUS"),
    "E-ELV-CABL": (7, 25, "DASHED"),
    "E-CONT": (7, 35, "CONTINUOUS"),
    "E-LITE": (7, 25, "CONTINUOUS"),
    "X-ARCH": (9, 13, "CONTINUOUS"),
    "G-TTLB": (7, 35, "CONTINUOUS"),
    "G-TTLB-THIN": (8, 13, "CONTINUOUS"),
    VIEWPORT_LAYER: (9, 0, "CONTINUOUS"),
}

LINETYPES = {
    "DASHED": [4.0, 2.5, -1.5],
    "CENTER": [14.0, 9.0, -2.0, 1.0, -2.0],
    "DASHDOT": [8.0, 4.0, -1.5, 1.0, -1.5],
}

# hatch name: [(angle in degrees, spacing on paper in mm)]
PATTERNS = {
    "ANSI31": [(45, 1.6)],
    "BLOCK": [(45, 1.3)],
    "BLOCK-LIGHT": [(45, 2.4)],
    "CONC": [(45, 2.6), (135, 4.2)],
    "INSUL": [(60, 1.4), (120, 1.4)],
    "SCREED": [(135, 1.0)],
    "TILE": [(0, 0.5)],
    "EARTH": [(45, 3.0), (-45, 6.0)],
}


class Sheet:
    def __init__(self) -> None:
        ezdxf.options.write_fixed_meta_data_for_testing = True
        doc = ezdxf.new("R2018", units=4)
        for name, pattern in LINETYPES.items():
            if name not in doc.linetypes:
                doc.linetypes.add(name, pattern=pattern, description=name.title())
            else:
                doc.linetypes.get(name).setup_pattern(pattern)
        for name, (colour, weight, linetype) in LAYERS.items():
            doc.layers.add(name, color=colour, lineweight=weight, linetype=linetype)
        doc.layers.get(VIEWPORT_LAYER).off()
        for name, font in (("NOTES", "LiberationSans-Regular.ttf"), ("BOLD", "LiberationSans-Bold.ttf")):
            doc.styles.add(name, font=font).dxf.width = NARROW
        self.doc = doc
        layout = doc.layouts.get("Layout1")
        doc.layouts.rename("Layout1", "A1")
        layout.page_setup(size=(SHEET_W, SHEET_H), margins=(0, 0, 0, 0), units="mm")
        self.paper = Canvas(self, layout, (0.0, 0.0), 1.0)
        self._views = 0
        self.scale_bars = False
        self.view_scales: list[str] = []
        self.tables: dict[str, list] = {}
        self.floors: list[tuple[str, ...]] = []
        self.pump_sets: list[tuple[str, ...]] = []

    def view(self, scale: float, paper_rect, centre) -> "Canvas":
        """A view at 1:`scale` shown in `paper_rect` (x, y, w, h); `centre` is the model point in
        the middle of it, in the view's own coordinates."""
        x, y, w, h = paper_rect
        origin = (self._views * 200_000.0, 0.0)
        self._views += 1
        viewport = self.paper.space.add_viewport(
            center=(x + w / 2, y + h / 2),
            size=(w, h),
            view_center_point=(origin[0] + centre[0], origin[1] + centre[1]),
            view_height=h * scale,
            dxfattribs={"layer": VIEWPORT_LAYER},
        )
        viewport.dxf.status = 1
        return Canvas(self, self.doc.modelspace(), origin, scale)

    def dimstyle(self, scale: float) -> str:
        name = f"ISO-{scale:g}"
        if name not in self.doc.dimstyles:
            style = self.doc.dimstyles.new(name)
            for key, value in {
                "dimscale": scale, "dimtxt": 1.9, "dimtsz": 0.9, "dimasz": 1.8, "dimexe": 1.0,
                "dimexo": 1.2, "dimdle": 1.0, "dimgap": 0.5, "dimtad": 1, "dimdec": 0,
                "dimtih": 0, "dimtoh": 0, "dimlfac": 1.0, "dimzin": 8, "dimlwd": 13, "dimlwe": 13,
            }.items():
                style.dxf.set(key, value)
            style.dxf.dimtxsty = "NOTES"
        return name

    def block(self, name: str, build) -> str:
        if name not in self.doc.blocks:
            build(self.doc.blocks.new(name))
        return name

    def save(self, path) -> None:
        self.doc.saveas(path)


class Canvas:
    """Draws into one view (model units) or onto the paper (mm)."""

    def __init__(self, sheet: Sheet, space, origin, scale: float) -> None:
        self.sheet, self.space, self.origin, self.s = sheet, space, origin, scale

    def p(self, point):
        return (self.origin[0] + point[0], self.origin[1] + point[1])

    def mm(self, value: float) -> float:
        """A length given in mm on paper, in this view's units."""
        return value * self.s

    def _attribs(self, layer, weight=None, **extra):
        attribs = {"layer": layer, **extra}
        if weight is not None:
            attribs["lineweight"] = weight
        return attribs

    def line(self, a, b, layer="A-DETL", weight=None):
        self.space.add_line(self.p(a), self.p(b), dxfattribs=self._attribs(layer, weight))

    def pline(self, points, layer="A-DETL", close=False, weight=None, bulge=None):
        pts = [self.p(q) for q in points]
        if bulge is not None:
            pts = [(x, y, 0, 0, bulge) for x, y in pts]
        self.space.add_lwpolyline(
            pts, format="xyseb" if bulge is not None else "xy", close=close,
            dxfattribs=self._attribs(layer, weight),
        )

    def rect(self, x1, y1, x2, y2, layer="A-DETL", weight=None):
        self.pline([(x1, y1), (x2, y1), (x2, y2), (x1, y2)], layer, True, weight)

    def circle(self, centre, radius, layer="A-DETL", weight=None):
        self.space.add_circle(self.p(centre), radius, dxfattribs=self._attribs(layer, weight))

    def arc(self, centre, radius, start, end, layer="A-DETL", weight=None):
        self.space.add_arc(
            self.p(centre), radius, start, end, dxfattribs=self._attribs(layer, weight)
        )

    def solid(self, points, layer="A-DETL", colour=None):
        hatch = self.space.add_hatch(dxfattribs={"layer": layer})
        if colour is not None:
            hatch.dxf.color = colour
        hatch.paths.add_polyline_path([self.p(q) for q in points], is_closed=True)

    def dot(self, centre, radius, layer="A-DETL"):
        cx, cy = centre
        self.solid(
            [(cx + radius * math.cos(i / 16 * math.tau), cy + radius * math.sin(i / 16 * math.tau)) for i in range(16)],
            layer,
        )

    def hatch(self, points, pattern, layer="A-WALL-PATT", holes=()):
        definition = []
        for angle, spacing in PATTERNS[pattern]:
            gap = spacing * self.s
            rad = math.radians(angle)
            definition.append((angle, (0, 0), (-math.sin(rad) * gap, math.cos(rad) * gap), []))
        hatch = self.space.add_hatch(dxfattribs={"layer": layer})
        hatch.set_pattern_fill(pattern, color=256, scale=1.0, definition=definition)
        hatch.paths.add_polyline_path([self.p(q) for q in points], is_closed=True, flags=1)
        for hole in holes:
            hatch.paths.add_polyline_path([self.p(q) for q in hole], is_closed=True, flags=16)

    def area(self, x1, y1, x2, y2, pattern, layer="A-WALL-PATT"):
        self.hatch([(x1, y1), (x2, y1), (x2, y2), (x1, y2)], pattern, layer)

    def text(self, at, value, size=2.2, align="ML", rotation=0.0, bold=False, layer="A-ANNO-TEXT"):
        entity = self.space.add_text(
            value,
            dxfattribs={
                "layer": layer, "height": size * self.s, "rotation": rotation,
                "style": "BOLD" if bold else "NOTES", "width": NARROW,
            },
        )
        where = {
            "ML": Align.MIDDLE_LEFT, "MC": Align.MIDDLE_CENTER, "MR": Align.MIDDLE_RIGHT,
            "BL": Align.LEFT, "BC": Align.CENTER, "BR": Align.RIGHT,
        }[align]
        entity.set_placement(self.p(at), align=where)

    def lines(self, at, values, size=2.2, lead=1.75, align="ML", bold=False):
        for index, value in enumerate(values):
            self.text((at[0], at[1] - index * size * lead * self.s), value, size, align, bold=bold)

    def dims(self, points, at, axis="x", override=None):
        """A dimension chain through `points` (positions along `axis`), drawn at `at`; each
        extension line starts at `override` (default: the line itself)."""
        style = self.sheet.dimstyle(self.s)
        foot = at if override is None else override
        for a, b in zip(points, points[1:]):
            if axis == "x":
                base, p1, p2, angle = (a, at), (a, foot), (b, foot), 0
            else:
                base, p1, p2, angle = (at, a), (foot, a), (foot, b), 90
            self.space.add_linear_dim(
                base=self.p(base), p1=self.p(p1), p2=self.p(p2), angle=angle,
                dimstyle=style, dxfattribs={"layer": "A-ANNO-DIMS"},
            ).render()

    def leader(self, tip, elbow, values, size=2.0, side="right"):
        """An arrow at `tip`, a line to `elbow`, then the text beside it."""
        values = [values] if isinstance(values, str) else values
        shelf = self.mm(3) * (1 if side == "right" else -1)
        self.pline([tip, elbow, (elbow[0] + shelf, elbow[1])], "A-ANNO-SYMB", weight=13)
        dx, dy = elbow[0] - tip[0], elbow[1] - tip[1]
        length = math.hypot(dx, dy) or 1.0
        ux, uy = dx / length, dy / length
        head, half = self.mm(1.8), self.mm(0.45)
        base = (tip[0] + ux * head, tip[1] + uy * head)
        self.solid([tip, (base[0] - uy * half, base[1] + ux * half), (base[0] + uy * half, base[1] - ux * half)], "A-ANNO-SYMB")
        align = "ML" if side == "right" else "MR"
        x = elbow[0] + shelf + self.mm(1) * (1 if side == "right" else -1)
        for index, value in enumerate(values):
            self.text((x, elbow[1] - index * self.mm(size * 1.6)), value, size, align)

    def insert(self, name, at, rotation=0.0, xscale=1.0, yscale=1.0, layer="A-FLOR-FIXT"):
        self.space.add_blockref(
            name, self.p(at),
            dxfattribs={"layer": layer, "rotation": rotation, "xscale": xscale, "yscale": yscale},
        )

    # ---- symbols ------------------------------------------------------------------------------

    def bubble(self, at, label, radius=4.0):
        self.circle(at, self.mm(radius), "A-GRID-IDEN")
        self.text(at, label, radius * 0.8, "MC", bold=True, layer="A-GRID-IDEN")

    def grid(self, label, a, b, bubbles=(True, True)):
        """A grid line from a to b with a bubble beyond either end."""
        self.line(a, b, "A-GRID")
        length = math.hypot(b[0] - a[0], b[1] - a[1])
        ux, uy = (b[0] - a[0]) / length, (b[1] - a[1]) / length
        r = self.mm(4)
        if bubbles[0]:
            self.bubble((a[0] - ux * r, a[1] - uy * r), label)
        if bubbles[1]:
            self.bubble((b[0] + ux * r, b[1] + uy * r), label)

    def section_mark(self, a, b, label, sheet_ref, look):
        """A cut line from a to b; `look` is the unit vector the section is seen towards."""
        ux, uy = b[0] - a[0], b[1] - a[1]
        length = math.hypot(ux, uy)
        ux, uy = ux / length, uy / length
        for end, sign in ((a, 1), (b, -1)):
            self.line(end, (end[0] + ux * sign * self.mm(9), end[1] + uy * sign * self.mm(9)), "A-SECT-IDEN", 70)
            r = self.mm(4)
            c = (end[0] - ux * sign * r, end[1] - uy * sign * r)
            self.circle(c, r, "A-SECT-IDEN")
            self.line((c[0] - r, c[1]), (c[0] + r, c[1]), "A-SECT-IDEN", 18)
            self.text((c[0], c[1] + r * 0.45), label, 2.4, "MC", bold=True)
            self.text((c[0], c[1] - r * 0.45), sheet_ref, 1.5, "MC")
            px, py = -look[1], look[0]
            self.solid([
                (c[0] + look[0] * r * 1.7, c[1] + look[1] * r * 1.7),
                (c[0] + look[0] * r + px * r * 0.7, c[1] + look[1] * r + py * r * 0.7),
                (c[0] + look[0] * r - px * r * 0.7, c[1] + look[1] * r - py * r * 0.7),
            ], "A-SECT-IDEN")

    def level(self, at, value, label="", size=2.0):
        """A level mark: the triangle sits on the point `at`."""
        x, y = at
        t = self.mm(1.6)
        self.pline([(x, y), (x - t, y + t), (x + t, y + t)], "A-ANNO-SYMB", True)
        self.solid([(x, y), (x, y + t), (x + t, y + t)], "A-ANNO-SYMB")
        self.line((x - t, y + t), (x + self.mm(18), y + t), "A-ANNO-SYMB", 13)
        self.text((x + self.mm(2.2), y + t + self.mm(1.6)), f"{label} {value}".strip(), size)

    def spot_level(self, at, value, size=1.8):
        x, y = at
        r = self.mm(1.1)
        self.circle(at, r, "A-ANNO-SYMB")
        self.line((x - r * 1.5, y), (x + r * 1.5, y), "A-ANNO-SYMB", 13)
        self.line((x, y - r * 1.5), (x, y + r * 1.5), "A-ANNO-SYMB", 13)
        self.text((x + self.mm(2.2), y + self.mm(1.4)), value, size)

    def tag(self, at, value, shape="hex", size=2.0):
        x, y = at
        if shape == "hex":
            w, h = self.mm(1.0 + size * 0.42 * len(value)), self.mm(size * 0.95)
            self.pline([(x - w, y), (x - w + h * 0.7, y + h), (x + w - h * 0.7, y + h), (x + w, y), (x + w - h * 0.7, y - h), (x - w + h * 0.7, y - h)], "A-ANNO-SYMB", True)
        elif shape == "circle":
            self.circle(at, self.mm(size * 1.25), "A-ANNO-SYMB")
        else:
            w, h = self.mm(0.8 + size * 0.38 * len(value)), self.mm(size * 0.95)
            self.rect(x - w, y - h, x + w, y + h, "A-ANNO-SYMB")
        self.text(at, value, size, "MC", bold=True)

    def room(self, at, name, number, area=None, size=2.6):
        self.text(at, name, size, "MC", bold=True)
        if number:
            self.text((at[0], at[1] - self.mm(size * 1.9)), number, size * 0.8, "MC")
            w = self.mm(max(size * 2.2, size * 0.3 * len(number) + 1))
            self.rect(at[0] - w, at[1] - self.mm(size * 2.6), at[0] + w, at[1] - self.mm(size * 1.2), "A-ANNO-SYMB")
        if area is not None:
            self.text((at[0], at[1] - self.mm(size * 3.4)), f"{area:.1f} m²", size * 0.75, "MC")

    def title(self, at, number, name, scale_label, width=90):
        """The view title under a view: bubble, name, scale."""
        self.sheet.view_scales.append(scale_label)
        x, y = at
        r = self.mm(4.2)
        self.circle((x + r, y), r, "A-SECT-IDEN")
        self.text((x + r, y), str(number), 3.2, "MC", bold=True)
        self.line((x + 2 * r, y), (x + self.mm(width), y), "A-SECT-IDEN", 50)
        self.text((x + 2 * r + self.mm(2), y + self.mm(3)), name, 3.2, bold=True)
        self.text((x + 2 * r + self.mm(2), y - self.mm(2.8)), f"SCALE {scale_label}", 2.0)
        if self.sheet.scale_bars and scale_label.startswith("1:"):
            self.scale_bar((x + 2 * r + self.mm(24), y - self.mm(3.8)), float(scale_label[2:]))

    def scale_bar(self, at, scale):
        """Five alternate blocks on the paper, each a round length on site."""
        step = next(n for n in (20, 50, 100, 200, 500, 1000, 2000, 5000) if n / scale >= 7)
        w, h = step / scale, 1.4
        x, y = at
        for i in range(5):
            self.rect(x + i * w, y, x + (i + 1) * w, y + h, "A-ANNO-SYMB")
            if i % 2 == 0:
                self.solid([(x + i * w, y), (x + (i + 1) * w, y), (x + (i + 1) * w, y + h), (x + i * w, y + h)], "A-ANNO-SYMB")
        total = step * 5
        label = f"{total / 1000:g} m" if total >= 1000 else f"{total} mm"
        self.text((x, y - 1.8), "0", 1.5, "MC")
        self.text((x + 5 * w, y - 1.8), label, 1.5, "MC")

    def cloud(self, x1, y1, x2, y2, label=None):
        """A revision cloud round a rectangle, with the delta mark of the revision."""
        step = self.mm(7 if self.s > 1 else 3.2)
        corners = [(x1, y1), (x2, y1), (x2, y2), (x1, y2)]
        points = []
        for (ax, ay), (bx, by) in zip(corners, corners[1:] + corners[:1]):
            count = max(2, round(math.hypot(bx - ax, by - ay) / step))
            points += [(ax + (bx - ax) * i / count, ay + (by - ay) * i / count) for i in range(count)]
        self.pline(points, "A-ANNO-REVC", True, bulge=0.55)
        if label:
            self.delta((x2 + self.mm(4), y2 + self.mm(3)), label, "A-ANNO-REVC")

    def delta(self, at, label, layer="A-ANNO-SYMB"):
        x, y = at
        r = self.mm(3.6)
        self.pline([(x, y + r), (x - r * 0.87, y - r / 2), (x + r * 0.87, y - r / 2)], layer, True)
        self.text((x, y - self.mm(0.1)), label, 2.2, "MC", bold=True)

    def table(self, at, widths, rows, row_h=4.6, size=1.9, title=None, header=True):
        """A schedule with its top-left corner at `at` (paper only). Returns its height."""
        if title:
            self.sheet.tables[title] = [list(row) for row in rows]
        x, y = at
        total = sum(widths)
        if title:
            self.text((x, y + 3), title, 2.8, bold=True)
        height = row_h * len(rows)
        self.rect(x, y - height, x + total, y, "G-TTLB")
        for index, row in enumerate(rows):
            top = y - index * row_h
            if index:
                self.line((x, top), (x + total, top), "G-TTLB-THIN")
            cx = x
            for width, cell in zip(widths, row):
                self.text((cx + 1.2, top - row_h / 2), cell, size, bold=header and index == 0)
                cx += width
        cx = x
        for width in widths[:-1]:
            cx += width
            self.line((cx, y), (cx, y - height), "G-TTLB-THIN")
        if header:
            self.line((x, y - row_h), (x + total, y - row_h), "G-TTLB")
        return height
