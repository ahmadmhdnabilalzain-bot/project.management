"""One DXF file to one PDF, with a list of everything that could not be drawn as it is.

    convert_dxf.py IN.dxf OUT.pdf REPORT.json FONT_DIRECTORY

Every paper layout that holds something becomes a page at its own paper size; a drawing without
one gives a page of its model space, which has no scale. Nothing is left out in silence: what is
missing or replaced is in the report, by name.

Exit status: 0 done, 2 the file cannot be read, 3 nothing to draw, 4 too large, 1 our fault.
"""
import json
import logging
import math
import os
import sys
from collections import Counter
from pathlib import Path

import matplotlib

matplotlib.use("pdf")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.patches import PathPatch  # noqa: E402
from matplotlib.path import Path as Path_  # noqa: E402
from matplotlib.backends.backend_pdf import PdfPages  # noqa: E402
from matplotlib.collections import LineCollection  # noqa: E402

import ezdxf  # noqa: E402
from ezdxf.addons import acadctb  # noqa: E402
from ezdxf.addons.drawing import Frontend, RenderContext  # noqa: E402
from ezdxf.addons.drawing.config import BackgroundPolicy, Configuration, ImagePolicy  # noqa: E402
from ezdxf.addons.drawing.matplotlib import MatplotlibBackend  # noqa: E402
from ezdxf.addons.drawing.pipeline import RenderPipeline2d  # noqa: E402
from ezdxf.fonts import fonts  # noqa: E402
from ezdxf.npshapes import to_matplotlib_path  # noqa: E402
from ezdxf.render import hatching, linetypes  # noqa: E402

import shaping  # noqa: E402
from sandbox import lock_down  # noqa: E402

UNREADABLE, NOTHING, TOO_LARGE = 2, 3, 4
MAX_ENTITIES = 400_000
# What may be drawn, however small the file that asks for it: entities, counting every copy of a
# block, and strokes, counting every dash and hatch line. They keep a run under 1 GiB.
MAX_DRAWN = 300_000
MAX_STROKES = 1_000_000
# Strokes of one style that are written to the PDF as one object.
BATCH = 5_000
MAX_PAGES = 100
MAX_PAPER_MM = 5_000
MM_PER_INCH = 25.4
ARABIC_FONT = "Alexandria_400Regular.ttf"
# Draws the Latin of a text whose own font we do not have.
FALLBACK_FONT = "IBMPlexSans_400Regular.ttf"
TEXT_ENTITIES = {"TEXT", "MTEXT", "ATTRIB", "ATTDEF"}
# Entities that hold 3D bodies or embedded objects which cannot be drawn here.
NOT_DRAWN = {"3DSOLID", "BODY", "REGION", "SURFACE", "PLANESURFACE", "OLE2FRAME", "OLEFRAME"}


class Refused(Exception):
    def __init__(self, status: int) -> None:
        super().__init__(status)
        self.status = status


class Budget:
    """Ends the conversion once a drawing asks for more than the worker can hold."""

    def __init__(self) -> None:
        self.drawn = 0
        self.strokes = 0

    def entity(self) -> None:
        self.drawn += 1
        if self.drawn > MAX_DRAWN:
            raise Refused(TOO_LARGE)

    def stroke(self, count: float = 1) -> None:
        self.strokes += count
        if self.strokes > MAX_STROKES:
            raise Refused(TOO_LARGE)


budget = Budget()


def bound_patterns() -> None:
    """Dashes and hatch lines are made by the library, before anything is drawn: they are counted
    where they are made."""
    segments = linetypes.LineTypeRenderer.line_segment

    def line_segment(self, *args, **kwargs):
        for segment in segments(self, *args, **kwargs):
            budget.stroke()
            yield segment

    hatch_paths = hatching.hatch_paths

    def bounded_hatch_paths(baseline, paths, *args, **kwargs):
        # The library finds every crossing before it gives the first line, so this is estimated.
        points = [point for path in paths for point in path.control_vertices()]
        if points:
            across = math.hypot(
                max(p.x for p in points) - min(p.x for p in points),
                max(p.y for p in points) - min(p.y for p in points),
            )
            lines = across / abs(baseline.normal_distance)
            period = sum(abs(part) for part in baseline.line_pattern)
            budget.stroke(lines * max(1.0, across / period if period else 1.0))
        return hatch_paths(baseline, paths, *args, **kwargs)

    linetypes.LineTypeRenderer.line_segment = line_segment
    hatching.hatch_paths = bounded_hatch_paths


class Problems:
    """What differs from the drawing, counted, by kind and name."""

    def __init__(self) -> None:
        self.found: Counter[tuple[str, str]] = Counter()

    def add(self, kind: str, name: str = "") -> None:
        self.found[(kind, name[:120])] += 1

    def as_list(self) -> list[dict]:
        return [
            {"kind": kind, "name": name, "count": count}
            for (kind, name), count in sorted(self.found.items())
        ][:500]


class ReportingFrontend(Frontend):
    def __init__(self, *args, problems: Problems, **kwargs) -> None:
        self.problems: Problems | None = None
        super().__init__(*args, **kwargs)
        # From here on: what the library says of its own settings is not about the drawing.
        self.problems = problems

    def draw_entity(self, entity, properties) -> None:
        budget.entity()
        super().draw_entity(entity, properties)

    def skip_entity(self, entity, msg: str) -> None:
        # Switched off or frozen is how the draughter wants it.
        # What is never drawn is counted once, from the file itself.
        if msg != "invisible" and entity.dxftype() not in NOT_DRAWN:
            self.problems.add("not-drawn", entity.dxftype())

    def log_message(self, message: str) -> None:
        if self.problems is not None:
            self.problems.add("remark", message)


class Backend(MatplotlibBackend):
    """Fills letters by their winding, as their fonts mean: joined letters overlap, and finding
    holes between outlines would punch those joins out.

    Strokes that follow one another in one style are written as one object, which keeps their
    order and takes a tenth of the memory of one object each."""

    drawing_text = False

    def __init__(self, *args, **kwargs) -> None:
        super().__init__(*args, **kwargs)
        self.style: tuple | None = None
        self.lines: list = []
        self.paths: list = []

    def flush(self) -> None:
        if self.lines:
            colour, width = self.style
            self.ax.add_collection(
                LineCollection(
                    self.lines, linewidths=width, color=colour, zorder=self._get_z(), capstyle="projecting"
                )
            )
        if self.paths:
            colour, width = self.style
            self.ax.add_patch(
                PathPatch(
                    Path_.make_compound_path(*self.paths),
                    linewidth=width,
                    fill=False,
                    color=colour,
                    zorder=self._get_z(),
                )
            )
        self.lines, self.paths = [], []

    def _gather(self, properties, other: list) -> None:
        """Ends the batch when the next stroke does not belong to it."""
        style = (properties.color, self.get_lineweight(properties))
        if style != self.style or other or len(self.lines) + len(self.paths) >= BATCH:
            self.flush()
            self.style = style

    def draw_line(self, start, end, properties):
        budget.stroke()
        if start.isclose(end):
            self.draw_point(start, properties)
            return
        self._gather(properties, self.paths)
        self.lines.append(((start.x, start.y), (end.x, end.y)))

    def draw_path(self, path, properties):
        budget.stroke(len(path))
        outline = to_matplotlib_path([path])
        if len(outline.vertices):
            self._gather(properties, self.lines)
            self.paths.append(outline)

    def draw_point(self, pos, properties):
        self.flush()
        super().draw_point(pos, properties)

    def draw_solid_lines(self, lines, properties):
        lines = list(lines)
        budget.stroke(len(lines))
        self.flush()
        super().draw_solid_lines(lines, properties)

    def draw_filled_polygon(self, points, properties):
        budget.stroke(len(points))
        self.flush()
        super().draw_filled_polygon(points, properties)

    def draw_filled_paths(self, paths, properties):
        paths = list(paths)
        budget.stroke(sum(len(path) for path in paths))
        self.flush()
        if not self.drawing_text:
            super().draw_filled_paths(paths, properties)
            return
        outlines = [to_matplotlib_path([path], detect_holes=False) for path in paths if len(path)]
        if outlines:
            self.ax.add_patch(
                PathPatch(
                    Path_.make_compound_path(*outlines),
                    color=properties.color,
                    linewidth=0,
                    zorder=self._get_z(),
                )
            )

    def finalize(self):
        self.flush()
        super().finalize()


def mark_text() -> None:
    """Tells the backend which filled shapes are letters."""
    draw = RenderPipeline2d.draw_text

    def draw_text(self, *args, **kwargs):
        Backend.drawing_text = True
        try:
            draw(self, *args, **kwargs)
        finally:
            Backend.drawing_text = False

    RenderPipeline2d.draw_text = draw_text


def use_fonts(directory: Path) -> None:
    """Only the fonts we ship: a drawing never reaches for one of the machine."""
    fonts.font_manager.clear()
    fonts.font_manager.scan_folder(directory)
    fonts.font_manager.fallback_font_name = lambda: FALLBACK_FONT
    shaping.install(shaping.Shaper(directory / ARABIC_FONT))
    mark_text()
    bound_patterns()


def file_name(path: str) -> str:
    """The last part of a path as the drawing holds it. A path from Windows uses backslashes, and
    the folders before the name say things about the machine it was drawn on."""
    return path.replace("\\", "/").rsplit("/", 1)[-1]


def file_name(path: str) -> str:
    """The last part of a path as the drawing holds it. A path from Windows uses backslashes, and
    the folders before the name say things about the machine it was drawn on."""
    return path.replace("\\", "/").rsplit("/", 1)[-1]


def look_for_missing(doc, problems: Problems) -> None:
    for block in doc.blocks:
        record = block.block
        if record is not None and record.dxf.get("flags", 0) & (4 | 8):
            problems.add("missing-reference", file_name(record.dxf.get("xref_path", block.name)))
    for definition in doc.objects.query("IMAGEDEF"):
        problems.add("missing-image", file_name(definition.dxf.get("filename", "")))
    for definition in doc.objects.query("PDFDEFINITION DWFDEFINITION DGNDEFINITION"):
        problems.add("missing-underlay", file_name(definition.dxf.get("filename", "")))
    # Only the styles that some text is written in.
    used = {
        entity.dxf.get("style", "Standard").lower()
        for entity in doc.entitydb.values()
        if entity.dxftype() in TEXT_ENTITIES
    }
    for style in doc.styles:
        if style.dxf.name.lower() not in used:
            continue
        name = style.dxf.get("font", "")
        if name and not fonts.font_manager.has_font(name):
            problems.add("replaced-font", file_name(name))
        big = style.dxf.get("bigfont", "")
        if big:
            problems.add("replaced-font", file_name(big))
    for entity in doc.entitydb.values():
        kind = entity.dxftype()
        if kind in NOT_DRAWN:
            problems.add("not-drawn", kind)
        elif kind == "ACAD_PROXY_ENTITY":
            problems.add("proxy-object", "drawn from its stored picture, which may be incomplete")


def keep_arabic_lines_whole(doc) -> None:
    """ezdxf places the words of a paragraph from the left one by one, which turns an Arabic
    sentence round. With its spaces stood in for, the line is one word, and is shaped as one.
    Such a line is not wrapped."""
    for entity in doc.entitydb.values():
        if entity.dxftype() != "MTEXT" or not shaping.has_arabic(entity.text):
            continue
        entity.text = "\\P".join(
            line.replace(" ", shaping.JOINED_SPACE) if shaping.has_arabic(line) else line
            for line in entity.text.split("\\P")
        )


def paper_of(layout) -> tuple[tuple[float, float, float, float], float]:
    """The sheet in the layout's own units, and millimetres per unit."""
    (x0, y0), (x1, y1) = layout.get_paper_limits()
    unit = MM_PER_INCH if layout.dxf.get("plot_paper_units", 1) == 0 else 1.0
    return (x0, y0, x1, y1), unit


def draw_page(doc, layout, problems: Problems):
    figure = plt.figure()
    axes = figure.add_axes((0, 0, 1, 1))
    # A picture is its outline: a drawing gives a path, and nothing is read from it.
    config = Configuration(background_policy=BackgroundPolicy.WHITE, image_policy=ImagePolicy.RECT)
    frontend = ReportingFrontend(
        RenderContext(doc, ctb=acadctb.new_ctb()), Backend(axes, adjust_figure=False), config=config, problems=problems
    )
    frontend.draw_layout(layout, finalize=True)
    return figure, axes


def pages_of(doc, problems: Problems):
    """`(figure, description)` of each page."""
    paper = [
        layout
        for layout in (doc.paperspace(name) for name in doc.layout_names_in_taborder() if name != "Model")
        # The first viewport of a layout is the sheet itself.
        if len(layout) > 1
    ]
    if len(paper) > MAX_PAGES:
        raise Refused(TOO_LARGE)
    for layout in paper:
        (x0, y0, x1, y1), unit = paper_of(layout)
        width, height = (x1 - x0) * unit, (y1 - y0) * unit
        if not (10 <= width <= MAX_PAPER_MM and 10 <= height <= MAX_PAPER_MM):
            problems.add("no-paper-size", layout.name)
            continue
        figure, axes = draw_page(doc, layout, problems)
        figure.set_size_inches(width / MM_PER_INCH, height / MM_PER_INCH)
        axes.set_aspect("auto")
        axes.set_xlim(x0, x1)
        axes.set_ylim(y0, y1)
        style = layout.dxf.get("current_style_sheet", "")
        if style:
            problems.add("plot-style", file_name(style))
        yield figure, {"name": layout.name, "widthMm": round(width), "heightMm": round(height), "scale": "as-drawn"}
    if paper:
        return
    model = doc.modelspace()
    if len(model) == 0:
        return
    figure, axes = draw_page(doc, model, problems)
    (x0, x1), (y0, y1) = axes.get_xlim(), axes.get_ylim()
    wide = abs(x1 - x0) >= abs(y1 - y0)
    width, height = (841, 594) if wide else (594, 841)
    figure.set_size_inches(width / MM_PER_INCH, height / MM_PER_INCH)
    axes.set_aspect("equal", adjustable="datalim")
    problems.add("no-layout", "model space fitted to A1, not to scale")
    yield figure, {"name": "Model", "widthMm": width, "heightMm": height, "scale": "fitted"}


def convert(source: Path, target: Path, font_directory: Path) -> dict:
    use_fonts(font_directory)
    try:
        doc = ezdxf.readfile(source)
    except MemoryError:
        raise
    except Exception as error:  # whatever a broken file makes the reader raise
        raise Refused(UNREADABLE) from error
    if len(doc.entitydb) > MAX_ENTITIES:
        raise Refused(TOO_LARGE)
    problems = Problems()
    look_for_missing(doc, problems)
    keep_arabic_lines_whole(doc)
    for _error in doc.audit().errors:
        problems.add("damaged-entity", "")
    pages = []
    with PdfPages(target, metadata={"CreationDate": None, "Creator": None, "Producer": None}) as pdf:
        for figure, page in pages_of(doc, problems):
            pdf.savefig(figure)
            plt.close(figure)
            pages.append(page)
    if not pages:
        raise Refused(NOTHING)
    return {"pages": pages, "problems": problems.as_list()}


def main(argv: list[str]) -> int:
    source, target, report, font_directory = map(Path, argv)
    logging.disable(logging.CRITICAL)  # a library's message can quote the file
    # Before a byte of the file is read. A failure here ends the process.
    lock_down(
        read=[Path(__file__).resolve().parent, source, font_directory],
        write=[Path.cwd(), target.parent, report.parent],
    )
    try:
        result = convert(source, target, font_directory)
    except Refused as refusal:
        return refusal.status
    except MemoryError:
        return TOO_LARGE
    except RecursionError:  # a block that holds itself
        return UNREADABLE
    report.write_text(json.dumps(result), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
