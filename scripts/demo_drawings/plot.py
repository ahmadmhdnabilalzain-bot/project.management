"""Plots a saved sheet (cad.py) to an A1 vector PDF, as a CAD plot with a monochrome pen table."""

from __future__ import annotations

import random
from pathlib import Path

import ezdxf
from ezdxf import bbox, path
from ezdxf.render import hatching
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas as pdfcanvas

from cad import LINETYPES, NARROW, SHEET_H, SHEET_W, VIEWPORT_LAYER

FONT_DIR = Path("/usr/share/fonts/truetype/liberation")  # SIL Open Font License 1.1
FONTS = {"NOTES": "LiberationSans-Regular", "BOLD": "LiberationSans-Bold"}
CAP_HEIGHT = 0.716  # of the font size; DXF gives the height of a capital
INK = {1: (0.78, 0.07, 0.07), 5: (0.05, 0.2, 0.55), 8: (0.3, 0.3, 0.3), 9: (0.56, 0.56, 0.56)}


def _register_fonts(font_dir: Path) -> None:
    for name in FONTS.values():
        if name not in pdfmetrics.getRegisteredFontNames():
            pdfmetrics.registerFont(TTFont(name, str(font_dir / f"{name}.ttf")))


class Plotter:
    def __init__(self, doc, pdf) -> None:
        self.doc, self.pdf = doc, pdf

    def ink(self, entity, parent):
        layer = entity.dxf.layer
        if layer == "0" and parent is not None:
            layer = parent.dxf.layer
        record = self.doc.layers.get(layer)
        colour = entity.dxf.color
        if colour in (0, 256):
            colour = record.dxf.color
        weight = entity.dxf.get("lineweight", -1)
        if weight < 0:
            weight = record.dxf.get("lineweight", 25)
        linetype = entity.dxf.get("linetype", "BYLAYER")
        if linetype.upper() in ("BYLAYER", "BYBLOCK"):
            linetype = record.dxf.linetype
        return INK.get(colour, (0, 0, 0)), max(weight, 5) / 100, LINETYPES.get(linetype.upper())

    def pen(self, entity, parent):
        rgb, width, dashes = self.ink(entity, parent)
        self.pdf.setStrokeColorRGB(*rgb)
        self.pdf.setFillColorRGB(*rgb)
        self.pdf.setLineWidth(width * mm)
        self.pdf.setDash([abs(v) * mm for v in dashes[1:]] if dashes else [])

    def stroke(self, points, to_paper, close=False, fill=False):
        if len(points) < 2:
            return
        shape = self.pdf.beginPath()
        for index, point in enumerate(points):
            x, y = to_paper(point)
            (shape.moveTo if index == 0 else shape.lineTo)(x * mm, y * mm)
        if close:
            shape.close()
        self.pdf.drawPath(shape, stroke=0 if fill else 1, fill=1 if fill else 0)

    def draw(self, entity, to_paper, factor, parent=None):
        kind = entity.dxftype()
        if kind in ("INSERT", "DIMENSION"):
            for child in entity.virtual_entities():
                self.draw(child, to_paper, factor, entity)
        elif kind in ("LINE", "LWPOLYLINE", "CIRCLE", "ARC", "ELLIPSE"):
            self.pen(entity, parent)
            tolerance = 0.03 / factor
            self.stroke(list(path.make_path(entity).flattening(tolerance)), to_paper)
        elif kind == "HATCH":
            self.pen(entity, parent)
            if entity.dxf.solid_fill:
                for boundary in entity.paths:
                    self.stroke([(v[0], v[1]) for v in boundary.vertices], to_paper, True, True)
            else:
                for line in hatching.hatch_entity(entity):
                    self.stroke([line[0], line[1]], to_paper)
        elif kind == "SOLID":
            self.pen(entity, parent)
            self.stroke([entity.dxf.vtx0, entity.dxf.vtx1, entity.dxf.vtx3, entity.dxf.vtx2], to_paper, True, True)
        elif kind == "TEXT":
            align, p1, _ = entity.get_placement()
            horizontal = {"LEFT": 0, "CENTER": 1, "RIGHT": 2}[align.name.split("_")[-1]]
            vertical = 0.5 if align.name.startswith("MIDDLE") else 0.0
            self.text(entity, parent, entity.dxf.text, to_paper(p1), entity.dxf.height * factor,
                      entity.dxf.rotation, horizontal, vertical, entity.dxf.style, entity.dxf.width)
        elif kind == "MTEXT":
            point = entity.dxf.attachment_point - 1
            self.text(entity, parent, entity.plain_text(), to_paper(entity.dxf.insert),
                      entity.dxf.char_height * factor, entity.get_rotation(), point % 3,
                      (1.0, 0.5, 0.0)[point // 3], entity.dxf.style, NARROW)

    def text(self, entity, parent, value, at, cap, rotation, horizontal, vertical, style, width):
        rgb, _, _ = self.ink(entity, parent)
        font = FONTS.get(style, FONTS["NOTES"])
        size = cap / CAP_HEIGHT * mm
        advance = pdfmetrics.stringWidth(value, font, size) * width
        self.pdf.saveState()
        self.pdf.setFillColorRGB(*rgb)
        self.pdf.translate(at[0] * mm, at[1] * mm)
        self.pdf.rotate(rotation)
        run = self.pdf.beginText(-advance * horizontal / 2, -cap * mm * vertical)
        run.setFont(font, size)
        run.setHorizScale(width * 100)
        run.textOut(value)
        self.pdf.drawText(run)
        self.pdf.restoreState()


def _order(entity) -> int:
    return {"HATCH": 0, "TEXT": 2, "MTEXT": 2}.get(entity.dxftype(), 1)


def plot(dxf_path: Path, pdf_path: Path, title: str, font_dir: Path = FONT_DIR) -> None:
    random.seed(0)  # ezdxf jitters the seed points of its hatch lines
    _register_fonts(font_dir)
    doc = ezdxf.readfile(dxf_path)
    pdf = pdfcanvas.Canvas(str(pdf_path), pagesize=(SHEET_W * mm, SHEET_H * mm), invariant=1,
                           pageCompression=1, initialFontName=FONTS["NOTES"])
    pdf.setTitle(title)
    pdf.setSubject("Demo drawing of a fictional project. Not for construction.")
    pdf.setAuthor("MubinFlow demo")
    pdf.setLineCap(1)
    pdf.setLineJoin(1)
    plotter = Plotter(doc, pdf)
    cache = bbox.Cache()
    model = sorted(doc.modelspace(), key=_order)
    boxes = [bbox.extents([entity], fast=True, cache=cache) for entity in model]
    layout = doc.paperspace("A1")
    for viewport in layout.query("VIEWPORT"):
        if viewport.dxf.layer != VIEWPORT_LAYER:
            continue
        cx, cy = viewport.dxf.center.x, viewport.dxf.center.y
        w, h = viewport.dxf.width, viewport.dxf.height
        factor = h / viewport.dxf.view_height
        vx, vy = viewport.dxf.view_center_point.x, viewport.dxf.view_center_point.y

        def to_paper(p, cx=cx, cy=cy, vx=vx, vy=vy, factor=factor):
            return (cx + (p[0] - vx) * factor, cy + (p[1] - vy) * factor)

        pdf.saveState()
        clip = pdf.beginPath()
        clip.rect((cx - w / 2) * mm, (cy - h / 2) * mm, w * mm, h * mm)
        pdf.clipPath(clip, stroke=0, fill=0)
        half_w, half_h = w / 2 / factor, h / 2 / factor
        for entity, box in zip(model, boxes):
            if box.has_data and (box.extmax.x < vx - half_w or box.extmin.x > vx + half_w
                                 or box.extmax.y < vy - half_h or box.extmin.y > vy + half_h):
                continue
            plotter.draw(entity, to_paper, factor)
        pdf.restoreState()
    for entity in sorted(layout, key=_order):
        if entity.dxftype() != "VIEWPORT":
            plotter.draw(entity, lambda p: (p[0], p[1]), 1.0)
    pdf.showPage()
    pdf.save()
