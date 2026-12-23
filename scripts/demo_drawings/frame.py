"""The border and title block every sheet shares. All companies and the project are invented."""

from __future__ import annotations

from dataclasses import dataclass, field

from cad import SHEET_H, SHEET_W, Sheet

PROJECT = "LARKSPUR HEIGHTS TOWER"
CLIENT = "CEDAR PLATEAU DEVELOPMENTS LLC"
CONSULTANT = "ALDER AND FINCH ARCHITECTS"
CONTRACTOR = "IRONBARK CONTRACTING LLC"
STRIP_X = 681.0  # left edge of the title strip
AREA = (20.0, 10.0, STRIP_X, SHEET_H - 10.0)  # what the views may use


@dataclass(frozen=True)
class Info:
    number: str
    revision: str
    title: tuple[str, ...]
    originator: str
    discipline: str
    scale: str
    date: str
    status: str
    revisions: tuple[tuple[str, str, str], ...]  # rev, date, description: oldest first
    notes: tuple[str, ...]
    drawn: str = "R.K."
    checked: str = "M.S."
    references: tuple[str, ...] = field(default_factory=tuple)
    key_plan: bool = True


def frame(sheet: Sheet, info: Info) -> None:
    c = sheet.paper
    c.rect(20, 10, SHEET_W - 10, SHEET_H - 10, "G-TTLB", 70)
    c.rect(5, 5, SHEET_W - 5, SHEET_H - 5, "G-TTLB-THIN")
    c.line((STRIP_X, 10), (STRIP_X, SHEET_H - 10), "G-TTLB", 70)
    x, right = STRIP_X + 4, SHEET_W - 14
    mid = (STRIP_X + SHEET_W - 10) / 2
    # zone references round the border
    for i in range(8):
        zx = 20 + (i + 0.5) * (SHEET_W - 30) / 8
        for y in (7.5, SHEET_H - 7.5):
            c.text((zx, y), str(i + 1), 2.2, "MC")
    for i in range(6):
        zy = SHEET_H - 10 - (i + 0.5) * (SHEET_H - 20) / 6
        for zx in (12.5, SHEET_W - 7.5):
            c.text((zx, zy), "ABCDEF"[i], 2.2, "MC")

    def rule(y):
        c.line((STRIP_X, y), (SHEET_W - 10, y), "G-TTLB")

    c.text((mid, 578), "DEMO DRAWING", 4.6, "MC", bold=True)
    c.text((mid, 571), "Fictional project. Not for construction.", 2.2, "MC")
    rule(566)
    y = 560
    c.text((x, y), "GENERAL NOTES", 2.6, bold=True)
    y -= 6
    for note in info.notes:
        c.text((x, y), note, 1.8)
        y -= 3.7
    if info.references:
        y -= 3
        c.text((x, y), "REFERENCE DRAWINGS", 2.6, bold=True)
        y -= 5.5
        for reference in info.references:
            c.text((x, y), reference, 1.8)
            y -= 3.7
    assert y > 342, f"{info.number}: the notes run into the key plan"

    stamp_box(c, x, 258)
    rule(248)
    if info.key_plan:
        c.text((x, 244), "KEY PLAN - LEVEL PLATE", 2.2, bold=True)
        key_plan(c, x + 12, 196, info.number)
    else:
        c.text((mid, 219), "SCHEMATIC", 4.0, "MC", bold=True)
        c.text((mid, 210), "Not to scale. Sizes and ratings govern.", 2.2, "MC")
    rule(190)
    c.text((x, 186), "REVISIONS", 2.2, bold=True)
    rows = [("REV", "DATE", "DESCRIPTION", "BY")]
    rows += [(rev, date, what, info.drawn) for rev, date, what in reversed(info.revisions)]
    rows += [("", "", "", "")] * (5 - len(rows))
    c.table((x, 182), (9, 20, 103, 10), rows, row_h=4.4, size=1.7)
    rule(155)
    for y, label, value in (
        (151, "CLIENT / DEVELOPER", CLIENT),
        (137, "LEAD CONSULTANT", CONSULTANT),
        (123, "MAIN CONTRACTOR", CONTRACTOR),
        (109, "PREPARED BY", info.originator),
    ):
        c.text((x, y), label, 1.6)
        c.text((x, y - 6), value, 2.8, bold=True)
        rule(y - 10)
    c.text((x, 95), "PROJECT", 1.6)
    c.text((x, 89), PROJECT, 3.4, bold=True)
    c.text((x, 83), "G + 10 residential over podium and basement, Jumeirah Village Circle, Dubai", 1.7)
    rule(79)
    c.text((x, 75), "DRAWING TITLE", 1.6)
    for index, line in enumerate(info.title):
        c.text((x, 68 - index * 6), line, 3.2, bold=True)
    rule(49)
    for row_y, cells in (
        (45, (("DISCIPLINE", info.discipline), ("STATUS", info.status))),
        (34, (("SCALE @ A1", info.scale), ("DATE", info.date))),
        (23, (("DRAWN", info.drawn), ("CHECKED", info.checked))),
    ):
        for (label, value), cx in zip(cells, (x, mid + 6)):
            c.text((cx, row_y), label, 1.5)
            c.text((cx, row_y - 4.5), value, 2.4, bold=True)
    c.line((mid + 2, 27), (mid + 2, 49), "G-TTLB-THIN")
    rule(38)
    rule(27)
    rule(16.5)
    c.text((x, 13.2), "DWG No.", 1.6)
    c.text((x + 16, 13.2), info.number, 4.0, bold=True)
    c.line((right - 22, 10), (right - 22, 16.5), "G-TTLB")
    c.text((right - 19, 13.2), "REV", 1.6)
    c.text((right - 7, 13.2), info.revision, 4.0, bold=True)


def stamp_box(c, x, y) -> None:
    """Room for the consultant's review stamp; left empty, the review fills it."""
    c.rect(x, y, x + 142, y + 82, "G-TTLB")
    c.line((x, y + 73), (x + 142, y + 73), "G-TTLB-THIN")
    c.text((x + 3, y + 77.5), "CONSULTANT'S REVIEW STAMP", 2.4, bold=True)
    c.text((x + 3, y + 3.5), "Review does not relieve the contractor of its duties under the contract.", 1.6)


def key_plan(c, x, y, number) -> None:
    """The tower plate with the core; the part a sheet shows is filled."""
    c.rect(x, y, x + 100, y + 40, "G-TTLB-THIN")
    c.rect(x + 3, y + 3, x + 97, y + 37, "A-DETL")
    core = (x + 40, y + 13, x + 62, y + 28)
    c.rect(*core, "A-DETL")
    for i in range(1, 5):
        c.line((x + 3 + i * 18.8, y + 3), (x + 3 + i * 18.8, y + 37), "G-TTLB-THIN")
        c.text((x + 3 + i * 18.8 - 9.4, y + 40 + 2.2), str(i), 1.6, "MC")
    c.text((x + 97 - 9.4, y + 40 + 2.2), "5", 1.6, "MC")
    for i, label in enumerate("ABC"):
        c.text((x - 3, y + 31.3 - i * 11.3), label, 1.6, "MC")
    if number == "ARC-SD-501":
        c.solid([(core[0], core[1]), (core[2], core[1]), (core[2], core[1] + 8), (core[0], core[1] + 8)], "A-ANNO-SYMB")
    else:
        c.area(x + 3, y + 3, x + 97, y + 37, "BLOCK-LIGHT")
    c.line((x + 112, y + 12), (x + 112, y + 28), "A-ANNO-SYMB")
    c.solid([(x + 112, y + 30), (x + 109.5, y + 23), (x + 112, y + 25)], "A-ANNO-SYMB")
    c.text((x + 112, y + 34), "N", 3, "MC", bold=True)
