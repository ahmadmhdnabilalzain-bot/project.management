"""Writes the drawings the tests convert. Invented: no client drawing goes into this repository.

    make_sample.py KIND OUT.dxf
"""
import sys

import ezdxf


def full(doc) -> None:
    """A paper layout on A3, Latin and Arabic labels, a font and a reference we do not have."""
    doc.styles.add("AR", font="Alexandria_400Regular.ttf")
    doc.styles.add("OLD", font="romans.shx")
    doc.styles.add("UNUSED", font="never-used.shx")
    model = doc.modelspace()
    model.add_lwpolyline([(0, 0), (200, 0), (200, 100), (0, 100)], close=True)
    model.add_text("GROUND FLOOR PLAN", height=6).set_placement((10, 80))
    model.add_text("مخطط الطابق الأرضي 24", height=6, dxfattribs={"style": "AR"}).set_placement((10, 65))
    model.add_text("OLD FONT", height=6, dxfattribs={"style": "OLD"}).set_placement((10, 50))
    model.add_mtext(
        "غرفة المعدات والمضخات\\PPlant room",
        dxfattribs={"style": "AR", "char_height": 6, "width": 80},
    ).set_location((10, 40))
    sheet = doc.layouts.get("Layout1")
    sheet.page_setup(size=(420, 297), margins=(10, 10, 10, 10), units="mm")
    sheet.add_viewport(center=(200, 150), size=(380, 190), view_center_point=(100, 50), view_height=110)
    sheet.add_text("A-101", height=8).set_placement((20, 20))
    reference = doc.blocks.new("SITE", dxfattribs={"flags": 4})
    reference.block.dxf.xref_path = "..\\refs\\site-plan.dwg"
    model.add_blockref("SITE", (0, 0))


def plain(doc) -> None:
    """Model space only."""
    doc.modelspace().add_line((0, 0), (500, 200))


def empty(doc) -> None:
    pass


if __name__ == "__main__":
    kind, target = sys.argv[1:]
    drawing = ezdxf.new("R2018", setup=True)
    {"full": full, "plain": plain, "empty": empty}[kind](drawing)
    drawing.saveas(target)
