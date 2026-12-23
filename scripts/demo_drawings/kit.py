"""What the sheets of the building systems share: how a sheet starts, legends, schematic parts."""

from __future__ import annotations

from dataclasses import dataclass

from cad import Canvas, Sheet
from frame import Info, frame

CONSULTANT = "ALDER AND FINCH ARCHITECTS"
MEP_DESIGN = "COBALT GROVE ENGINEERING CONSULTANTS"
MEP_SITE = "PALMCOOL BUILDING SERVICES LLC"
STRUCTURE = "RIDGELINE STRUCTURAL ENGINEERS"
ELV = "SENTINEL VISION SECURITY SYSTEMS LLC"
FIRE = "EMBERLINE FIRE PROTECTION LLC"
PLUMBING = "BLUEWREN PLUMBING AND DRAINAGE LLC"
# Floors and their finished levels in metres, as on ARC-GA-101.
LEVELS = (("B1", -3.6), ("GF", 0.0)) + tuple((f"L{i}", i * 3.6) for i in range(1, 11)) + (("RF", 39.6),)
TYPICAL = tuple(f"L{i}" for i in range(2, 11))  # residential floors, eight apartments each


@dataclass(frozen=True)
class Head:
    number: str
    title: tuple[str, ...]
    originator: str
    discipline: str
    scale: str
    date: str
    notes: tuple[str, ...]
    references: tuple[str, ...] = ()
    status: str = "ISSUED FOR CONSTRUCTION"
    schematic: bool = False


def start() -> Sheet:
    sheet = Sheet()
    sheet.scale_bars = True
    return sheet


def finish(sheet: Sheet, head: Head, revision: str) -> tuple[Sheet, Info]:
    """Frames the sheet. Revision A is the first issue; later letters follow it."""
    history = [("A", head.date, "First issue")]
    if revision > "A":
        history += [(revision, head.date, "Coordination comments closed")]
    notes = tuple(line for i, note in enumerate(head.notes, 1) for line in _wrap(f"{i}. {note}"))
    info = Info(
        number=head.number, revision=revision, title=head.title, originator=head.originator,
        discipline=head.discipline, scale=head.scale, date=head.date, status=head.status,
        revisions=tuple(history), notes=notes, references=head.references, drawn="S.A.",
        checked="M.R.", key_plan=not head.schematic,
    )
    frame(sheet, info)
    return sheet, info


def _wrap(text: str, width: int = 62):
    line = ""
    for word in text.split():
        if line and len(line) + len(word) + 1 > width:
            yield line
            line = "    " + word
        else:
            line = f"{line} {word}" if line else word
    yield line


def legend(c: Canvas, x, y, items, title="LEGEND", step=8.0):
    """items: (kind, label). A kind is a layer name (a line sample) or a symbol function."""
    c.text((x, y), title, 2.8, bold=True)
    for index, (kind, label) in enumerate(items):
        at = y - 8 - index * step
        if isinstance(kind, str):
            c.line((x, at), (x + 14, at), kind)
        else:
            kind(c, (x + 7, at))
        c.text((x + 18, at), label, 2.1)


# ---- schematic parts, drawn on the paper; `at` is the centre --------------------------------


def box(c, x, y, w, h, *lines, layer="E-CONT", size=2.0):
    c.rect(x - w / 2, y - h / 2, x + w / 2, y + h / 2, layer)
    top = y + (len(lines) - 1) * size * 0.8
    for i, line in enumerate(lines):
        c.text((x, top - i * size * 1.6), line, size, "MC", bold=i == 0)


def breaker(c, at, label="", side="right"):
    """A circuit breaker on a vertical line: 8 mm long, the line enters top and bottom."""
    x, y = at
    c.line((x, y + 4), (x, y + 2), "E-CONT")
    c.line((x - 2.2, y + 2.4), (x, y - 2), "E-CONT")
    c.line((x, y - 2), (x, y - 4), "E-CONT")
    c.line((x - 1, y + 1), (x + 1, y + 3), "E-CONT")
    c.line((x - 1, y + 3), (x + 1, y + 1), "E-CONT")
    if label:
        c.text((x + (3 if side == "right" else -3), y), label, 1.8, "ML" if side == "right" else "MR")


def valve(c, at, vertical=False, layer="M-EQPM", s=2.0):
    x, y = at
    if vertical:
        c.pline([(x - s * 0.6, y - s), (x + s * 0.6, y - s), (x - s * 0.6, y + s), (x + s * 0.6, y + s)], layer, True)
    else:
        c.pline([(x - s, y - s * 0.6), (x - s, y + s * 0.6), (x + s, y - s * 0.6), (x + s, y + s * 0.6)], layer, True)


def check_valve(c, at, layer="M-EQPM"):
    x, y = at
    c.solid([(x - 1.8, y - 1.3), (x - 1.8, y + 1.3), (x + 1.4, y)], layer)
    c.line((x + 1.4, y - 1.5), (x + 1.4, y + 1.5), layer)


def pump(c, at, tag="", r=5.0):
    x, y = at
    c.circle(at, r, "M-EQPM")
    c.pline([(x - r * 0.5, y - r * 0.75), (x + r, y), (x - r * 0.5, y + r * 0.75)], "M-EQPM")
    if tag:
        c.text((x, y - r - 3), tag, 1.9, "MC", bold=True)


def tank(c, x1, y1, x2, y2, *lines, water=0.7):
    c.rect(x1, y1, x2, y2, "M-EQPM", 50)
    level = y1 + (y2 - y1) * water
    c.line((x1, level), (x2, level), "A-HIDDEN")
    mx, my = (x1 + x2) / 2, y1 + (y2 - y1) * 0.4
    for i, line in enumerate(lines):
        c.text((mx, my - i * 3.6), line, 2.2 if i == 0 else 1.9, "MC", bold=i == 0)


def floor_lines(c, x1, x2, y0, pitch, names_from_levels=LEVELS, size=2.2):
    """The floors of a riser diagram, bottom up. Returns {floor: y of its slab}."""
    ys = {}
    for index, (name, level) in enumerate(names_from_levels):
        y = y0 + index * pitch
        ys[name] = y
        c.line((x1, y), (x2, y), "A-DETL-THIN")
        c.text((x1, y + 2.6), name, size, bold=True)
        c.text((x1 + 12, y + 2.6), f"{level:+.3f}", 1.6)
    return ys
