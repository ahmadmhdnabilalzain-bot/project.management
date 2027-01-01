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


def fonts(doc) -> None:
    """Fonts an office may have and a server does not: TrueType, SHX and a big font."""
    doc.styles.add("TTF", font="CorporateSans-Bold.ttf")
    doc.styles.add("BIG", font="simplex.shx").dxf.bigfont = "bigfont.shx"
    model = doc.modelspace()
    model.add_text("Corporate", height=6, dxfattribs={"style": "TTF"}).set_placement((0, 20))
    model.add_text("Big font", height=6, dxfattribs={"style": "BIG"}).set_placement((0, 0))


def sheets(doc) -> None:
    """Two paper layouts of different sizes, one with a picture that is not in the file."""
    model = doc.modelspace()
    model.add_circle((0, 0), 50)
    first = doc.layouts.get("Layout1")
    first.page_setup(size=(594, 420), margins=(10, 10, 10, 10), units="mm")
    first.add_viewport(center=(297, 210), size=(500, 350), view_center_point=(0, 0), view_height=150)
    first.add_text("SHEET 1", height=10).set_placement((20, 20))
    second = doc.layouts.new("Details")
    second.page_setup(size=(297, 210), margins=(5, 5, 5, 5), units="mm")
    second.add_text("SHEET 2", height=8).set_placement((20, 20))
    second.add_line((10, 10), (280, 200))
    picture = doc.add_image_def(filename="..\\photos\\facade.jpg", size_in_pixel=(64, 48))
    model.add_image(picture, insert=(60, 0), size_in_units=(40, 30))


def solids(doc) -> None:
    """Parts of a 3D model beside flat work: what cannot be drawn is named."""
    model = doc.modelspace()
    model.add_lwpolyline([(0, 0), (100, 0), (100, 60)], close=True)
    model.add_3dface([(0, 0, 0), (10, 0, 5), (10, 10, 5), (0, 10, 0)])
    # An entity with no solid data is not saved at all, so each carries a line of it.
    # A drawing of this version holds it as bytes.
    model.add_3dsolid().sab = b"ACIS BinaryFile"
    model.add_region().sab = b"ACIS BinaryFile"


def far(doc) -> None:
    """A site drawing in national grid coordinates, hundreds of kilometres from the origin."""
    model = doc.modelspace()
    east, north = 512_345_678.0, 2_781_234_567.0
    model.add_lwpolyline(
        [(east, north), (east + 40_000, north), (east + 40_000, north + 25_000)], close=True
    )
    model.add_text("PLOT 12", height=2_000).set_placement((east + 1_000, north + 1_000))


def broken(doc) -> None:
    """Cut off in the middle of writing, as after a failed copy. Made from the saved file."""
    doc.modelspace().add_line((0, 0), (10, 10))


if __name__ == "__main__":
    kind, target = sys.argv[1:]
    drawing = ezdxf.new("R2018", setup=True)
    kinds = (full, plain, empty, fonts, sheets, solids, far, broken)
    {make.__name__: make for make in kinds}[kind](drawing)
    drawing.saveas(target)
    if kind == "broken":
        with open(target, "rb+") as written:
            written.truncate(written.seek(0, 2) // 3)
