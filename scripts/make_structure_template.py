#!/usr/bin/env python3
"""Writes the Excel template of the structure import, which the set-up screen offers.

The two code columns are formatted as text: Excel would otherwise keep 001 as 1 and 1.10 as 1.1,
and the import refuses a number where a code belongs. Run it after changing the columns or the
example rows; the file it writes is committed.
"""

from pathlib import Path
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

TARGET = Path(__file__).resolve().parents[1] / "apps/web/public/templates/work-packages-and-places.xlsx"

# The import leaves out a row whose English name starts with "(example)".
ROWS = (
    ("code", "parent_code", "name_en", "name_ar", "node_type", "responsible_org"),
    ("001", "", "(example) Plot 1", "القطعة 1", "plot", ""),
    ("T-A", "001", "(example) Tower A", "البرج أ", "building", ""),
    ("1.10", "001/T-A", "(example) Level 1", "الطابق 1", "floor", ""),
    ("STR", "", "(example) Structure", "الهيكل الإنشائي", "package", ""),
    ("RAFT", "STR", "(example) Raft foundation", "اللبشة", "activity", ""),
)
WIDTHS = (14, 22, 34, 24, 14, 28)
TEXT_STYLE = 1  # The second entry of cellXfs: number format 49, "@".
TEXT_COLUMNS = 2

MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PACKAGE = "http://schemas.openxmlformats.org/package/2006"
TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml"


def cell(row: int, column: int, value: str) -> str:
    style = f' s="{TEXT_STYLE}"' if column < TEXT_COLUMNS else ""
    reference = f"{chr(ord('A') + column)}{row}"
    return f'<c r="{reference}" t="inlineStr"{style}><is><t>{escape(value)}</t></is></c>'


def sheet() -> str:
    columns = "".join(
        f'<col min="{at}" max="{at}" width="{width}" customWidth="1"'
        + (f' style="{TEXT_STYLE}"' if at <= TEXT_COLUMNS else "")
        + "/>"
        for at, width in enumerate(WIDTHS, start=1)
    )
    rows = "".join(
        f'<row r="{at}">'
        + "".join(cell(at, column, value) for column, value in enumerate(values) if value)
        + "</row>"
        for at, values in enumerate(ROWS, start=1)
    )
    return (
        f'<worksheet xmlns="{MAIN}"><sheetViews><sheetView workbookViewId="0">'
        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
        f"</sheetView></sheetViews><cols>{columns}</cols><sheetData>{rows}</sheetData></worksheet>"
    )


STYLES = (
    f'<styleSheet xmlns="{MAIN}">'
    '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>'
    '<fills count="2"><fill><patternFill patternType="none"/></fill>'
    '<fill><patternFill patternType="gray125"/></fill></fills>'
    '<borders count="1"><border/></borders>'
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
    '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
    "</cellXfs>"
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    "</styleSheet>"
)

PARTS = {
    "[Content_Types].xml": (
        f'<Types xmlns="{PACKAGE}/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        f'<Override PartName="/xl/workbook.xml" ContentType="{TYPE}.sheet.main+xml"/>'
        f'<Override PartName="/xl/styles.xml" ContentType="{TYPE}.styles+xml"/>'
        f'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="{TYPE}.worksheet+xml"/>'
        "</Types>"
    ),
    "_rels/.rels": (
        f'<Relationships xmlns="{PACKAGE}/relationships">'
        f'<Relationship Id="rId1" Type="{REL}/officeDocument" Target="xl/workbook.xml"/>'
        "</Relationships>"
    ),
    "xl/workbook.xml": (
        f'<workbook xmlns="{MAIN}" xmlns:r="{REL}">'
        '<sheets><sheet name="Work packages and places" sheetId="1" r:id="rId1"/></sheets></workbook>'
    ),
    "xl/_rels/workbook.xml.rels": (
        f'<Relationships xmlns="{PACKAGE}/relationships">'
        f'<Relationship Id="rId1" Type="{REL}/worksheet" Target="worksheets/sheet1.xml"/>'
        f'<Relationship Id="rId2" Type="{REL}/styles" Target="styles.xml"/>'
        "</Relationships>"
    ),
    "xl/styles.xml": STYLES,
    "xl/worksheets/sheet1.xml": sheet(),
}


def main() -> None:
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(TARGET, "w") as archive:
        for name, content in PARTS.items():
            # A fixed time, so that a run with nothing changed writes the same bytes.
            info = ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
            info.compress_type = ZIP_DEFLATED
            archive.writestr(info, f'<?xml version="1.0" encoding="UTF-8"?>\n{content}')
    print(f"wrote {TARGET}")


if __name__ == "__main__":
    main()
