#!/usr/bin/env python3
"""The demo's progress, blockers and held meetings, through the product's own API, as its people.

    python3 scripts/demo/progress.py            # everything up to today (data.py calls this)
    python3 scripts/demo/progress.py --day -43  # only what belongs to that day of the story
    python3 scripts/demo/progress.py --plan     # only say what it would enter
    python3 scripts/demo/progress.py --sql      # the planned progress, as infra/render/demo/seed.sql holds it

Days count from the day the demo is opened (day 0). With --day, the clock already stands on that
day (the run that moves the clock calls this once for each day), so a claim is dated today.

The figures are those of the programme preview: they come from the activities of
docs/design/demo-seed/16-provisional-programme.yaml, and the blockers from file 04. Claims are made
by the contractor's project manager and certified by the consultant. Planned progress (weights and
the locked baseline) has no route in the API, so seed.sql writes it, from `--sql`.

It can be stopped and started again: what is there is left alone. Environment: as data.py.
Standard library only.
"""

from __future__ import annotations

import datetime
import importlib.util
import sys
import urllib.error
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SEEDS = ROOT / "docs" / "design" / "demo-seed"


def _data():
    """scripts/demo/data.py: the signed-in people and the ids of the demo."""
    loaded = sys.modules.get("demo_data")
    if loaded is None:
        spec = importlib.util.spec_from_file_location("demo_data", Path(__file__).with_name("data.py"))
        loaded = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = loaded
        spec.loader.exec_module(loaded)
    return loaded


data = _data()

# The packages of seed.sql (their number), and who does the work.
PACKAGES = {
    "wp-substructure": (2, "gc-ironbark", "civil"),
    "wp-superstructure": (3, "gc-ironbark", "civil"),
    "wp-facade": (4, "gc-ironbark", "architectural"),
    "wp-blockwork": (5, "gc-ironbark", "architectural"),
    "wp-mep-first-fix": (6, "mep-palmcool", "mechanical"),
    "wp-ceilings": (7, "dom-meadowlark-ceilings", "architectural"),
    "wp-security-elv": (8, "nsc-sentinel-vision", "electrical"),
    "wp-finishes": (9, "gc-ironbark", "architectural"),
    "wp-external": (10, "gc-ironbark", "civil"),
}
# The days a month's claim is made and certified. The moved clock starts 80 days back.
CLAIM_DAYS = ((-73, -66), (-43, -36), (-13, -8))
# A claim still waiting for the consultant: what the contractor says above what is certified.
OPEN_DAY = -3
OPEN_CLAIMS = {"wp-facade": 2.0, "wp-mep-first-fix": 2.0}
# The points of the planned curve, in days: weekly from the start on site to handover, and the day the
# demo is opened. The last one is the handover, which seed-records.js records as completion date.
CURVE = sorted({-380, 0, 290, *range(-380, 290, 7)})

# Why each blocker holds, and the floor of seed.sql where it bites. A blocker may point at a programme
# activity or a location; the demo has no activities, so it names the floor.
REASONS = {
    "blk-001": ("preceding_work", 11),
    "blk-002": ("inspection_pending", 11),
    "blk-003": ("approval_pending", 12),
    "blk-004": ("material", 13),
}
# Where on the sheet each blocker is pinned, as parts of its width and height. The demo's sheets are
# not drawn per blocker, so all of them stand on one, which the presenter opens.
PIN_PLACES = {"blk-001": (0.28, 0.42), "blk-002": (0.55, 0.35), "blk-003": (0.68, 0.58), "blk-004": (0.40, 0.66)}
AGENDA = ("Progress against the programme", "سير العمل مقارنة بالبرنامج الزمني")


def read(name: str) -> dict:
    reader = data.seed_reader()
    return reader.parse_yaml((SEEDS / name).read_text(encoding="utf-8"), name)


def activities() -> list[dict]:
    return read("16-provisional-programme.yaml")["provisional_programme"]["activities"]


def share(start: int, finish: int, day: int) -> float:
    """How much of a span has passed at the end of `day`, 0 to 1."""
    return min(1.0, max(0.0, (day - start + 1) / (max(finish, start) - start + 1)))


def planned_pct(rows: list[dict], package: str, day: int) -> float:
    return sum(
        row["weight_pct"] * share(row["planned_start_day"], row["planned_finish_day"], day)
        for row in rows
        if row["work_package"] == package
    )


def actual_pct(rows: list[dict], package: str, day: int) -> float:
    """Done at the end of `day`: each activity from its start to what it has reached today."""
    total = 0.0
    for row in rows:
        start = row["actual_start_day"]
        if row["work_package"] != package or start is None or day < start:
            continue
        finish = row["actual_finish_day"]
        total += row["weight_pct"] * row["progress_pct"] / 100 * share(
            start, 0 if finish is None else finish, day
        )
    return total


def basis_points(pct: float) -> int:
    return min(10_000, round(pct * 100))


def claims(rows: list[dict]) -> list[dict]:
    """Every claim of the story, oldest first. `verify` is None while it waits."""
    events: list[dict] = []
    held = dict.fromkeys(PACKAGES, 0)
    for day, verify in CLAIM_DAYS:
        # The last certified month is what has been reached today, so the figures are the previews'.
        at = 0 if day == CLAIM_DAYS[-1][0] else day
        for package in PACKAGES:
            value = basis_points(actual_pct(rows, package, at))
            if value > held[package]:
                events.append({"day": day, "verify": verify, "package": package, "bp": value})
                held[package] = value
    for package, more in OPEN_CLAIMS.items():
        events.append({
            "day": OPEN_DAY, "verify": None, "package": package,
            "bp": held[package] + basis_points(more),
        })  # fmt: skip
    return events


def blockers() -> list[dict]:
    rows = []
    for entry in read("04-operations.yaml")["blockers"]:
        if entry["id"] not in REASONS or entry["status"] != "open":
            continue
        rows.append({
            "id": entry["id"], "day": entry["raised_day"],
            "wait": entry["needed_by_day"] - entry["raised_day"],
            "title": entry["title"], "impact": entry["severity"], "note": entry["impact"],
            "blocked": entry["blocked_company"], "blocking": entry["blocking_company"],
            "floor": REASONS[entry["id"]][1],
        })  # fmt: skip
    return rows


def sql() -> str:
    """Planned progress for seed.sql: configuration, weights and the locked baseline."""
    rows = activities()
    weights = {p["id"]: p["weight"] for p in read("01-project.yaml")["work_packages"]}
    tenant = "'10000000-0000-4000-8000-000000000001'"
    site = "'20000000-0000-4000-8000-000000000001'"
    weight_set = "'81000000-0000-4000-8000-000000000001'"
    baseline = "'82000000-0000-4000-8000-000000000001'"
    contractor = "'70000000-0000-4000-8000-000000000003'"
    consultant = "'70000000-0000-4000-8000-000000000002'"
    config, weighted, points = [], [], []
    for package, (number, company, discipline) in PACKAGES.items():
        node = f"'{data.package(number)}'"
        started = any(r["actual_start_day"] is not None for r in rows if r["work_package"] == package)
        start = ":'day0'::date - 380" if started else "NULL"
        config.append(
            f"  ({tenant}, {site}, {node}, 'manual_percent', {contractor}, '{discipline}',\n"
            f"   '50000000-0000-4000-8000-000000000001', '{data.organisation(company)}', {start})"
        )
        basis = weights[package] * 100
        weighted.append(
            f"  ({tenant}, {site}, {weight_set}, {node}, '{data.package(1)}', {basis}, {basis * 100_000})"
        )
        values = ", ".join(
            f"({day}, {round(planned_pct(rows, package, day) * 10_000)})" for day in CURVE
        )
        points.append(
            f"SELECT {tenant}, {site}, {baseline}, {node}::uuid, :'day0'::date + d, ppm\n"
            f"  FROM (VALUES {values}) AS p(d, ppm);"
        )
    insert_points = (
        "INSERT INTO planned_curve_override\n"
        "  (tenant_id, project_id, baseline_id, wbs_node_id, point_date, planned_ppm)\n"
    )
    return "\n".join([
        "INSERT INTO wbs_progress_config",
        "  (tenant_id, project_id, wbs_node_id, progress_method, created_by, discipline, lbs_node_id,",
        "   responsible_org_id, actual_start) VALUES",
        ",\n".join(config) + ";",
        "INSERT INTO progress_weight_set (id, tenant_id, project_id, version_no, basis, created_by)",
        f"VALUES ({weight_set}, {tenant}, {site}, 1, 'manual', {contractor});",
        "INSERT INTO progress_weight",
        "  (tenant_id, project_id, weight_set_id, wbs_node_id, parent_node_id, weight_bp, nano) VALUES",
        ",\n".join(weighted) + ";",
        f"UPDATE progress_weight_set SET status = 'active', activated_by = {consultant},",
        f"       activated_at = now() WHERE id = {weight_set};",
        "INSERT INTO baseline_programme (id, tenant_id, project_id, kind, version_no, weight_set_id)",
        f"VALUES ({baseline}, {tenant}, {site}, 'original', 1, {weight_set});",
        *(insert_points + point for point in points),
        f"SELECT progress_lock_baseline({baseline}) \\g /dev/null",
        "-- As lockBaseline does: the calendar the plan was made with is stored with it (RULINGS §29).",
        f"UPDATE baseline_programme b SET locked_at = now(), locked_by = {consultant},",
        "       weekend_days = coalesce((SELECT c.weekend_days FROM tenant_calendar c",
        "                                 WHERE c.tenant_id = b.tenant_id), '{6,7}'::smallint[]),",
        "       days_off = '{}'",
        f" WHERE b.id = {baseline};",
    ])  # fmt: skip


def node_of(person, package: str) -> dict:
    wanted = data.package(PACKAGES[package][0])
    for node in person.pages("/progress/nodes"):
        if node["wbsNodeId"] == wanted:
            return node
        if node["wbsNodeId"] == data.package(1):
            children = person.get(person.api(f"/progress/nodes?parentId={data.package(1)}&limit=50"))
            return next(c for c in children["data"] if c["wbsNodeId"] == wanted)
    raise data.DataError(f"No progress node for {package}. Was seed.sql run with progress in it?")


def claim(people: dict, event: dict, date: datetime.date) -> None:
    """One claim of one package. A repeat finds it made."""
    manager = people["manager"]
    node = node_of(manager, event["package"])
    if (node["claimedBp"] or 0) >= event["bp"]:
        return
    manager.call("POST", manager.api("/progress/entries"), {
        "wbsNodeId": node["wbsNodeId"], "asOfDate": date.isoformat(), "manualBp": event["bp"],
    })  # fmt: skip


def certify(people: dict, event: dict) -> None:
    consultant = people["consultant"]
    node = node_of(consultant, event["package"])
    if (node["certifiedBp"] or 0) >= event["bp"]:
        return
    # The decision is on the newest claim, which may be a later one than this step's.
    if node["claimedBp"] != event["bp"]:
        raise data.DataError(f"{event['package']}: the newest claim is not the one of this step.")
    path = consultant.api(f"/progress/entries/{node['claimedEntryId']}/verifications")
    consultant.call("POST", path, {"status": "accepted"}, node["rowVersion"])


def raise_blocker(people: dict, row: dict, date: datetime.date) -> None:
    manager = people["manager"]
    # The dates of a blocker count from the day it is raised, so a later run must not send it again:
    # the same id with other content is refused.
    if any(there.get("titleEn") == row["title"] for there in manager.pages("/blockers")):
        return
    manager.call("POST", manager.api("/blockers"), {
        # One id for one blocker of the story: a repeat answers with the one already raised.
        "clientId": str(uuid.uuid5(uuid.NAMESPACE_URL, f"demo-blocker:{row['id']}")),
        "blockedOrgId": data.organisation(row["blocked"]),
        "blockingOrgId": data.organisation(row["blocking"]),
        "reasonCategory": REASONS[row["id"]][0], "titleEn": row["title"], "description": row["note"],
        "lang": "en", "locationId": f"50000000-0000-4000-8000-{row['floor']:012d}",
        "neededBy": (date + datetime.timedelta(days=row["wait"])).isoformat(),
        "impactLevel": row["impact"], "source": {"kind": "manual"},
    })  # fmt: skip


def hold(chair, meeting: dict) -> None:
    """Takes a meeting the chair has not held yet to held: agenda, attendance, closed."""
    base = chair.api(f"/meetings/{meeting['id']}")
    detail = chair.get(base)

    def post(step: str, body: object, detail: dict, method: str = "POST") -> dict:
        return chair.call(method, f"{base}/{step}", body, detail["rowVersion"])

    if detail["status"] == "scheduled":
        if not detail["agenda"]:
            detail = post("agenda-items", {"titleEn": AGENDA[0], "titleAr": AGENDA[1]}, detail)
        detail = post("issue-agenda", {}, detail)
    if detail["status"] == "agenda_issued":
        detail = post("open", {}, detail)
    entries = [{"attendeeId": a["id"], "attendance": "present"} for a in detail["attendees"]]
    if entries:
        detail = post("attendance", {"entries": entries}, detail, "PUT")
    post("close", {}, detail)


NOT_HELD = ("scheduled", "agenda_issued", "in_progress")


def sheet_to_pin(person) -> dict:
    """The first published architectural drawing of the register, or else the first published one."""
    published = sorted(
        (d for d in person.pages("/drawings") if d.get("currentRevision")),
        key=lambda d: (d["disciplineCode"] != "ARC", d["ref"]),
    )
    if not published:
        raise data.DataError("No published drawing to pin a blocker on. Load the drawings first.")
    return published[0]


def pin_blockers(people: dict) -> int:
    """Each blocker of the story on a sheet, once. Returns how many pins were added."""
    manager = people["manager"]
    raised = {there.get("titleEn"): there["id"] for there in manager.pages("/blockers")}
    sheet = None
    added = 0
    for row in blockers():
        blocker = raised.get(row["title"])
        if blocker is None:
            continue
        there = manager.get(manager.api(f"/pins?recordType=blocker&recordId={blocker}"))["data"]
        if there:
            continue
        sheet = sheet or sheet_to_pin(manager)
        x, y = PIN_PLACES[row["id"]]
        manager.call("POST", manager.api(f"/drawings/{sheet['id']}/pins"), {
            "revisionId": sheet["currentRevision"]["id"], "page": 1, "x": x, "y": y,
            "recordType": "blocker", "recordId": blocker,
        })  # fmt: skip
        added += 1
    return added


def hold_due_meetings(people: dict, today: datetime.date) -> int:
    """Every meeting of an earlier day is held. Today's may be ahead."""
    chair = people["consultant"]
    held = 0
    yesterday = today - datetime.timedelta(days=1)
    listed = chair.get(chair.api(f"/meetings?to={yesterday.isoformat()}&limit=200"))["items"]
    for meeting in listed:
        if meeting["status"] in NOT_HELD:
            hold(chair, meeting)
            held += 1
    return held


# The minutes of the progress meeting held on the day the demo is loaded: (kind, English, Arabic,
# company asked, days until it is due). The first action is found not done the same day, the second
# is reported done and waits for the consultant, the third is still open. Only a company with a login
# on the project takes an action: a subcontractor has none (L-061).
MINUTE_ITEMS = (
    ("note", "Progress was reviewed against the programme.",
     "تمت مراجعة سير العمل مقارنة بالبرنامج الزمني.", None, None),
    ("decision", "The facade mock-up is accepted as the site reference.",
     "تم قبول نموذج الواجهة مرجعًا للموقع.", None, None),
    ("action", "Report the facade embed survey for L3 to L6",
     "تقديم مسح مثبتات الواجهة للطوابق من 3 إلى 6", "gc-ironbark", 0),
    ("action", "Submit the lifting plan for the next facade loads",
     "تقديم خطة الرفع لأحمال الواجهة القادمة", "gc-ironbark", 3),
    ("action", "Confirm the delivery date of the chilled water pumps",
     "تأكيد موعد توريد مضخات المياه المبردة", "gc-ironbark", 7),
)
FOUND_NOT_DONE = "The survey of L5 and L6 is still missing."
REPORTED_DONE = "Sent to the consultant for the check."


def minute_item(row: tuple, today: datetime.date) -> dict:
    kind, text_en, text_ar, company, due = row
    action = None
    if company is not None:
        action = {"organisationId": data.organisation(company), "userId": None,
                  "dueOn": (today + datetime.timedelta(days=due)).isoformat(),
                  "checkOrganisationId": None, "checkOn": None}  # fmt: skip
    return {
        "itemKey": str(uuid.uuid4()), "kind": kind, "textEn": text_en, "textAr": text_ar,
        "decidedByPartyClass": "consultant" if kind == "decision" else None,
        "contractualFlag": False, "visibility": "attendees_and_tagged",
        "taggedOrganisationIds": [], "hasCost": False, "action": action,
    }  # fmt: skip


def minute_todays_meeting(people: dict, today: datetime.date) -> str:
    """Holds today's progress meeting, issues its minutes and moves two of the actions.
    What an earlier run did is left alone."""
    chair = people["consultant"]
    day = today.isoformat()
    listed = chair.get(chair.api(f"/meetings?from={day}&to={day}&limit=200"))["items"]
    meeting = next((m for m in listed if "-PRG-" in m["ref"]), None)
    if meeting is None:
        return "no progress meeting today: no minutes written"
    if meeting["status"] in NOT_HELD:
        hold(chair, meeting)
    base = chair.api(f"/meetings/{meeting['id']}/minutes")
    minutes = chair.get(base)
    if minutes["issued"] is None:
        if minutes["draft"] is None:
            minutes = chair.call("POST", base, {})
        items = [minute_item(row, today) for row in MINUTE_ITEMS]
        minutes = chair.call("PUT", f"{base}/draft", {"items": items}, minutes["draft"]["rowVersion"])
        minutes = chair.call("POST", f"{base}/issue", {}, minutes["draft"]["rowVersion"])

    actions = [item["action"] for item in minutes["issued"]["items"] if item["action"]]
    for who, action, step, note in (
        (chair, actions[0], "flag", FOUND_NOT_DONE),
        (people["manager"], actions[1], "report-done", REPORTED_DONE),
    ):
        path = who.api(f"/meeting-actions/{action['id']}")
        current = who.get(path)
        if current["status"] == "open" and not current["flagged"]:
            who.call("POST", f"{path}/{step}", {"note": note}, current["rowVersion"])
    return f"minutes of {meeting['ref']} issued"


def run(people: dict, day: int | None) -> list[str]:
    """Enters the events of `day`, or of every day up to today. Returns what failed."""
    failed: list[str] = []
    today = datetime.date.today()
    rows = activities()

    def on(event_day: int) -> datetime.date | None:
        if day is None:
            return today + datetime.timedelta(days=event_day)
        return today if event_day == day else None

    def step(label: str, action) -> None:
        try:
            action()
            print(f"ok      {label}", flush=True)
        except (data.DataError, urllib.error.URLError, TimeoutError, ConnectionError, KeyError,
                StopIteration) as error:  # fmt: skip
            failed.append(f"{label}: {error}")
            print(f"FAILED  {label}", flush=True)

    steps = []
    for event in claims(rows):
        what = f"{event['package']} {event['bp'] / 100:g} %"
        if (date := on(event["day"])) is not None:
            steps.append((event["day"], f"claim    {what}",
                          lambda e=event, d=date: claim(people, e, d)))  # fmt: skip
        if event["verify"] is not None and on(event["verify"]) is not None:
            steps.append((event["verify"], f"certify  {what}",
                          lambda e=event: certify(people, e)))  # fmt: skip
    for row in blockers():
        if (date := on(row["day"])) is not None:
            steps.append((row["day"], f"blocker  {row['title']}",
                          lambda r=row, d=date: raise_blocker(people, r, d)))  # fmt: skip
    for _, label, action in sorted(steps, key=lambda s: s[0]):
        step(label, action)

    def meetings() -> None:
        print(f"        {hold_due_meetings(people, today)} meetings held")

    step("meetings", meetings)

    def pins() -> None:
        print(f"        {pin_blockers(people)} pins added")

    step("pins", pins)
    # A run that moves the clock has its held meetings in the past already.
    if day is None:
        step("minutes", lambda: print(f"        {minute_todays_meeting(people, today)}"))
    return failed


def main(argv: list[str]) -> int:
    try:
        if argv == ["--sql"]:
            print(sql())
            return 0
        if argv == ["--plan"]:
            for event in claims(activities()):
                print(f"day {event['day']:4}  {event['package']:18} {event['bp'] / 100:6.2f} %  "
                      f"certified day {event['verify']}")  # fmt: skip
            for row in blockers():
                print(f"day {row['day']:4}  blocker {row['title']}")
            return 0
        day = None
        if argv:
            if len(argv) != 2 or argv[0] != "--day":
                print(__doc__, file=sys.stderr)
                return 2
            day = int(argv[1])
        web, passwords, context = data.settings(("consultant", "manager"))
        people = {
            who: data.Person(web, data.PEOPLE[who], passwords[who], context)
            for who in ("consultant", "manager")
        }
        for person in people.values():
            person.sign_in()
        failed = run(people, day)
    except (data.DataError, urllib.error.URLError, ValueError) as error:
        print(f"demo progress: {error}", file=sys.stderr)
        return 1
    for line in failed:
        print(f"demo progress: {line}", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
