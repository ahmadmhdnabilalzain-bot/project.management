"""The programme of the demo project, loaded through the API by the contractor's manager.

Dates are counted from the day of loading, so the demo always has work behind it and ahead of it.
"""

import datetime
import uuid

# The first Monday this many weeks before the day of loading is the start of the project.
WEEKS_BEHIND = 8

# (code, WBS node code, kind, working days, name, Arabic name)
ACTIVITIES = (
    ("SUB-010", "SUB", "task", 20, "Bored piling", "الخوازيق المحفورة"),
    ("SUB-020", "SUB", "task", 15, "Pile caps and ground beams", "قبعات الخوازيق والميدات"),
    ("SUB-030", "SUB", "task", 10, "Basement raft", "لبشة القبو"),
    ("STR-010", "STR", "task", 25, "Columns and slabs, floors 1 to 5",
     "الأعمدة والبلاطات، الطوابق 1 إلى 5"),
    ("STR-020", "STR", "task", 25, "Columns and slabs, floors 6 to 10",
     "الأعمدة والبلاطات، الطوابق 6 إلى 10"),
    ("STR-030", "STR", "finish_milestone", 0, "Structure topped out", "اكتمال الهيكل"),
    ("BLK-010", "BLK", "task", 30, "Blockwork and plaster", "الطوب واللياسة"),
    ("MEP-010", "MEP", "task", 35, "MEP first fix", "التمديدات الأولية"),
    ("FAC-010", "FAC", "task", 40, "Facade installation", "تركيب الواجهات"),
)  # fmt: skip

# (before, after, kind, lag in working days)
LINKS = (
    ("SUB-010", "SUB-020", "FS", 0),
    ("SUB-020", "SUB-030", "FS", 0),
    ("SUB-030", "STR-010", "FS", 2),
    ("STR-010", "STR-020", "FS", 0),
    ("STR-020", "STR-030", "FS", 0),
    ("STR-010", "BLK-010", "SS", 10),
    ("BLK-010", "MEP-010", "SS", 5),
    ("STR-020", "FAC-010", "SS", 5),
)

# code -> (actual start, actual finish, remaining days); days counted from the project start.
PROGRESS = {
    "SUB-010": (0, 28, None),
    "SUB-020": (31, None, 6),
}


def _id(code: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"demo-programme/{code}"))


def start_of(today: datetime.date) -> datetime.date:
    behind = today - datetime.timedelta(weeks=WEEKS_BEHIND)
    return behind - datetime.timedelta(days=behind.weekday())


def change(nodes: dict[str, str], calendar: str, today: datetime.date) -> dict:
    """The one change that fills an empty programme. `nodes`: WBS node id by its code."""
    start = start_of(today)

    def day(offset: int | None) -> str | None:
        return None if offset is None else (start + datetime.timedelta(days=offset)).isoformat()

    activities = []
    for code, node, kind, duration, name, name_ar in ACTIVITIES:
        began, finished, remaining = PROGRESS.get(code, (None, None, None))
        activities.append({
            "id": _id(code), "wbsNodeId": nodes[node], "code": code, "kind": kind,
            "nameEn": name, "nameAr": name_ar, "durationDays": duration, "calendarId": calendar,
            "startNoEarlierThan": None, "startNoLaterThan": None,
            "finishNoEarlierThan": None, "finishNoLaterThan": None,
            "actualStart": day(began), "actualFinish": day(finished), "remainingDays": remaining,
            "responsibleOrgId": None,
        })  # fmt: skip
    return {
        "settings": {
            "projectStart": start.isoformat(), "dataDate": today.isoformat(), "mustFinishBy": None,
        },
        "upsertActivities": activities,
        "upsertLinks": [
            {"predecessorId": _id(a), "successorId": _id(b), "type": kind, "lagDays": lag}
            for a, b, kind, lag in LINKS
        ],
    }  # fmt: skip


def add(person, refused: type[Exception]) -> None:
    """Starts the programme and fills it. One that already has activities is left as it is."""
    today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=4))).date()
    path = person.api("/programme")
    status, answer = person.request("GET", path)
    if status == 404:
        person.call("POST", path, {"projectStart": start_of(today).isoformat()})
        status, answer = person.request("GET", path)
    if status >= 300:
        raise refused(f"GET {path}: {status} {str(answer)[:500]}")
    if answer["activities"]:
        return
    nodes = {node["code"]: node["id"] for node in person.get(f"{path}/nodes")["nodes"]}
    body = change(nodes, answer["calendars"][0]["id"], today)
    person.call("POST", f"{path}/changes", body, answer["rowVersion"])

