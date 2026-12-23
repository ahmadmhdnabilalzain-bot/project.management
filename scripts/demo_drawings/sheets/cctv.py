"""ELV-CC-301, the CCTV shop drawing of levels 7 to 9."""

from __future__ import annotations

import math

import building as b
from cad import Sheet
from frame import Info, frame

NOTES = (
    "1. IP dome cameras, 4 MP, PoE IEEE 802.3af.",
    "2. Mounting height 2500 above FFL, fixed to the",
    "    ceiling. Confirm level with ARC-RCP-210 rev D.",
    "3. Cat 6 LSZH cable, no run over 90 m.",
    "4. Containment: 150 x 50 galvanised tray in the",
    "    corridor ceiling, 20 mm conduit to each camera.",
    "5. Keep 250 clear of chilled water and 200 clear of",
    "    power cables.",
    "6. Provide 600 x 600 ceiling access at each junction.",
    "7. 30 days recording, clocks from one time source.",
    "8. No camera may see into an apartment or a toilet.",
)
# (tag suffix, x, y, direction in degrees, field of view, range, what it watches)
CAMERAS = (
    ("01", 600, 9000, 0, 70, 6500, "Corridor west, looking east"),
    ("02", 38900, 9000, 180, 70, 6500, "Corridor east, looking west"),
    ("03", 13900, 9500, 0, 70, 5000, "Corridor at lift lobby, west"),
    ("04", 25600, 9500, 180, 70, 5000, "Corridor at lift lobby, east"),
    ("05", 19750, 7800, 270, 100, 4200, "Lift doors"),
    ("06", 17600, 6500, 180, 90, 2400, "Stair 1 door"),
    ("07", 21900, 6500, 0, 90, 2400, "Stair 2 door"),
)


def build(revision: str) -> tuple[Sheet, Info]:
    sheet = Sheet()
    _plan(sheet)
    _mounting(sheet)
    _riser(sheet)
    _schedule(sheet)
    info = Info(
        number="ELV-CC-301",
        revision=revision,
        title=("CCTV LAYOUT, L7 TO L9", "SHOP DRAWING"),
        originator="SENTINEL VISION SECURITY SYSTEMS LLC",
        discipline="ELV",
        scale="1:75 / 1:10",
        date="14 DEC 2026",
        status="SHOP DRAWING",
        revisions=(("A", "27 NOV 2026", "Issued for coordination"), ("B", "14 DEC 2026", "Stair door cameras added")),
        notes=NOTES,
        references=("ARC-RCP-210 Reflected ceiling plan", "MEP-HV-220  HVAC ceiling void"),
        drawn="N.V.", checked="D.O.",
    )
    frame(sheet, info)
    return sheet, info


def _camera(block) -> None:
    block.add_circle((0, 0), 170)
    block.add_circle((0, 0), 70)
    block.add_lwpolyline([(130, -90), (280, -90), (280, 90), (130, 90)])


# Corridor and lift lobby: a view is cut where it would leave them (note 8).
SHARED = ((100, 8100, 39400, 9900), (17200, 2900, 22300, 8100), (14500, 5750, 25000, 7950))


def _sight(x, y, heading, fov, reach):
    """The far edge of what a camera sees: each ray stops at its range or at a wall."""
    points = []
    for step in range(41):
        angle = math.radians(heading - fov / 2 + fov * step / 40)
        dx, dy = math.cos(angle), math.sin(angle)
        length = 0
        while length + 20 <= reach:
            px, py = x + dx * (length + 20), y + dy * (length + 20)
            if not any(x1 <= px <= x2 and y1 <= py <= y2 for x1, y1, x2, y2 in SHARED):
                break
            length += 20
        points.append((x + dx * length, y + dy * length))
    return points


def _plan(sheet: Sheet) -> None:
    v = sheet.view(75, (25, 240, 652, 342), (19700, 9100))
    b.grids(v)
    b.plate(v, layer="X-ARCH", furniture=False, labels=False)
    name = v.sheet.block("CCTV-DOME", _camera)
    for suffix, x, y, heading, fov, reach, _ in CAMERAS:
        v.insert(name, (x, y), heading, layer="E-ELV-DEVC")
        v.pline([(x, y)] + _sight(x, y, heading, fov, reach), "A-HIDDEN", True)
        v.tag((x + 560, y + 400), f"C{suffix}", "box", 1.7)
    # containment from the ELV riser
    tray = 9150
    v.line((600, tray), (38900, tray), "E-ELV-CABL")
    v.line((600, tray - 120), (38900, tray - 120), "E-ELV-CABL")
    v.pline([(24300, tray), (24300, 16800)], "E-ELV-CABL")
    for _, x, y, *_ in CAMERAS:
        if abs(y - tray) > 500:
            v.pline([(x, tray), (x, y)], "E-ELV-CABL")
    v.rect(23900, 16800, 24900, 17550, "E-ELV-DEVC")
    v.text((24400, 17175), "ELV", 2.0, "MC", bold=True)
    v.leader((23900, 17000), (22400, 11100), ["ELV RISER, 24-PORT PoE SWITCH", "ON EACH OF L7, L8 AND L9"], 1.9, "left")
    v.leader((9800, tray), (10800, 11200), ["150 x 50 CABLE TRAY IN CEILING VOID"], 1.9)
    v.room((10000, 6900), "CORRIDOR", "", None, 2.0)
    v.text((19750, 4700), "LIFT LOBBY", 2.2, "MC", bold=True)
    sheet.paper.title((40, 230), 1, "CCTV LAYOUT - TYPICAL OF LEVELS 7, 8 AND 9", "1:75", 150)


def _mounting(sheet: Sheet) -> None:
    v = sheet.view(10, (25, 30, 170, 190), (450, 2750))
    v.area(-300, 3350, 1100, 3550, "CONC", "A-DETL-PATT")
    v.rect(-300, 3350, 1100, 3550, "S-CONC")
    v.line((-300, 2500), (1100, 2500), "A-CLNG", 50)
    v.line((-300, 2515), (1100, 2515), "A-CLNG")
    v.rect(-200, 2900, 100, 2950, "E-ELV-DEVC")
    for x in (-180, 80):
        v.line((x, 2950), (x, 3350), "A-DETL-THIN")
    v.pline([(100, 2925), (400, 2925), (400, 2560)], "E-ELV-CABL")
    v.rect(350, 2515, 450, 2560, "E-ELV-DEVC")
    v.arc((400, 2500), 70, 180, 360, "E-ELV-DEVC")
    v.circle((400, 2465), 25, "E-ELV-DEVC")
    v.leader((-50, 2950), (150, 3150), ["CABLE TRAY"], 2.0)
    v.leader((400, 2750), (550, 2850), ["20 mm CONDUIT"], 2.0)
    v.leader((450, 2540), (600, 2650), ["JUNCTION BOX"], 2.0)
    v.leader((470, 2470), (600, 2300), ["DOME CAMERA"], 2.0)
    v.dims([2500, 3350], -250, "y", 0)
    v.level((850, 2500), "+2.500", "", 1.9)
    sheet.paper.title((40, 22), 2, "CAMERA MOUNTING AT CEILING", "1:10", 90)


def _riser(sheet: Sheet) -> None:
    c = sheet.paper
    c.text((205, 214), "RISER DIAGRAM (NOT TO SCALE)", 2.8, bold=True)
    for index, level in enumerate(("L9", "L8", "L7")):
        y = 185 - index * 38
        c.line((205, y - 12), (335, y - 12), "A-DETL-THIN")
        c.text((207, y + 14), level, 2.6, bold=True)
        c.rect(235, y - 5, 265, y + 5, "E-ELV-DEVC")
        c.text((250, y), "PoE 24p", 2.0, "MC")
        for k in range(7):
            cx = 280 + k * 8
            c.line((265, y), (cx, y), "E-ELV-CABL")
            c.line((cx, y), (cx, y + 8), "E-ELV-CABL")
            c.circle((cx, y + 10.5), 2.5, "E-ELV-DEVC")
            c.text((cx, y + 16), f"{k + 1:02d}", 1.6, "MC")
    c.line((222, 185), (222, 58), "E-CONT")
    for y in (185, 147, 109):
        c.line((222, y), (235, y), "E-CONT")
    c.rect(205, 40, 290, 58, "E-ELV-DEVC")
    c.text((247.5, 52), "NETWORK VIDEO RECORDER", 2.2, "MC", bold=True)
    c.text((247.5, 45), "Security room, ground floor, on UPS", 1.9, "MC")
    c.text((225, 70), "OM3 FIBRE", 1.9)


def _schedule(sheet: Sheet) -> None:
    c = sheet.paper
    rows = [("TAG", "LOCATION", "LENS", "HEIGHT")]
    for level in "789":
        rows.append((f"CAM-L{level}-01 to 07", f"Level {level}, as tagged C01 to C07", "2.8 mm", "2500"))
    c.table((350, 205), (38, 62, 18, 18), rows, row_h=6, size=2.0, title="DEVICE SCHEDULE")
    rows = [("TAG", "VIEW")] + [(f"C{suffix}", what) for suffix, *_, what in CAMERAS]
    c.table((500, 205), (14, 130), rows, row_h=6, size=2.0, title="CAMERA VIEWS, EACH LEVEL")
    c.table((350, 160), (70, 24, 42), [
        ("EQUIPMENT", "QTY", "POWER"),
        ("Dome camera, 4 MP", "21", "PoE, 7 W each"),
        ("PoE switch, 24 port", "3", "230 V from UPS"),
        ("Recorder, 32 channel, 30 days", "1", "230 V from UPS"),
    ], row_h=6, size=2.0, title="EQUIPMENT, LEVELS 7 TO 9")
