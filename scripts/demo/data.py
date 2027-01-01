#!/usr/bin/env python3
"""Put the demo's drawings, submittals and meetings in, through the product's own API, as its people.

    python3 scripts/demo/data.py                 # against `scripts/story/run.py demo-up`
    DEMO_WEB_URL=https://... python3 scripts/demo/data.py
    python3 scripts/demo/data.py --sign-in       # only try one real sign-in (demo.py on)
    python3 scripts/demo/data.py --plan          # only say what it would load

What it loads is read, not written here: docs/design/demo-seed/03 says which drawings and
submittals there are and where each one ends, and apps/api/demo-files/drawings/manifest.json says
which sheet belongs to which. Add a record to the file and the next run adds it.

Run it on a seeded demo (infra/render/demo/seed.sql). It signs in as the demo people, so numbers,
grants, the review chain, signatures and audit entries are those of real use; nothing is written
to the database directly. It can be stopped and started again: a record that is there is left
alone, and one that was left half-way is taken on from there.

Environment: DEMO_WEB_URL (default the laptop stack), DEMO_CA_FILE for a private certificate, and
DEMO_PASSWORD_CONSULTANT, _CONTRACTOR, _MANAGER (on the laptop stack they are read from
.story/env); DEMO_ACCESS_KEY, the key of the private link, when the
demo has one. Neither is ever printed. Standard library only.
"""

from __future__ import annotations

import datetime
import hashlib
import html
import http.cookiejar
import importlib.util
import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SEED_FILE = ROOT / "docs" / "design" / "demo-seed" / "03-documents-submittals-rfis.yaml"
SHEETS = ROOT / "apps" / "api" / "demo-files" / "drawings"
LOCAL_WEB = "https://127.0.0.1:10443"
PROJECT_NAME = "Larkspur Heights Tower"
# The review copy of an upload is made by the worker; submitting waits for it.
COPY_SECONDS = 180
# How often one request is repeated when the server says "later" or does not answer.
TRIES = 6

PEOPLE = {
    "consultant": "anouk.farouk@alderfinch.example.com",
    "contractor": "dina.karlsson@ironbark.example.com",
    "manager": "faris.delacroix@ironbark.example.com",
}

# Company references of the seed files, in the order of their ids in infra/render/demo/seed.sql.
COMPANIES = (
    "gc-ironbark", "lead-alder-finch", "dev-cedar-plateau", "struct-ridgeline", "mep-palmcool",
    "nsc-sentinel-vision", "dom-meadowlark-ceilings", "dom-amberfield-boards", "dom-quillon-hvac",
    "pmc-northgate", "qs-brasswell", "sup-keystone", "mepc-cobalt-grove", "dom-emberline-fire",
    "dom-bluewren-plumbing", "nsc-skyhollow-lifts", "dom-glasswing-facade", "dom-tidemark-wp",
    "sup-tidewater-electrical", "sup-sandridge-steel", "sup-coral-boards", "lab-terra-check",
)  # fmt: skip


def organisation(reference: str) -> str:
    return f"30000000-0000-4000-8000-{COMPANIES.index(reference) + 1:012d}"


IRONBARK, ALDER = organisation("gc-ironbark"), organisation("lead-alder-finch")


def package(number: int) -> str:
    """A work package of infra/render/demo/seed.sql."""
    return f"40000000-0000-4000-8000-{number:012d}"


PACKAGES = {"STR": package(3), "FAC": package(4), "MEP": package(6), "CEI": package(7),
            "ELV": package(8), "FIN": package(9)}  # fmt: skip

# Every record is dated the day it is entered (a signature and the audit chain cover that date), so
# a long list of answers all given today would not be believed: this many are kept.
ANSWERED = 20
# Kept beside those, because the areas of the preview link to them
# (scripts/tests/test_demo_data.py).
NAMED_BY_THE_AREAS = frozenset({
    "SUB-LH-ARC-001", "SUB-LH-ARC-002", "SUB-LH-ARC-003", "SUB-LH-MAS-ARC-003",
    "SUB-LH-MAS-ARC-005", "SUB-LH-MAS-MEP-002", "SUB-LH-MEP-001", "SUB-LH-MEP-002",
    "SUB-LH-MEP-003", "SUB-LH-MEP-004", "SUB-LH-MEP-006", "SUB-LH-MEP-008", "SUB-LH-MEP-009",
    "SUB-LH-MEP-010",
})  # fmt: skip

# Where a submittal of the seed file ends here: draft, check (with the contractor's checker),
# returned (by the checker), review (with the consultant), or the consultant's answer, signed.
ENDS = {
    "draft": "draft", "submitted": "check", "contractor_check": "check",
    "returned_incomplete": "returned", "in_review": "review",
    "review_a": "A", "developer_approval": "A", "closed_approved": "A",
    "review_b": "B", "b_acknowledged": "B", "review_c": "C", "review_d": "D",
}  # fmt: skip
ANSWERS = {
    "A": "approved",
    "B": "approved_with_comments",
    "C": "revise_and_resubmit",
    "D": "rejected",
}
INTENTS = {
    "approved": "approve_record",
    "approved_with_comments": "approve_record",
    "revise_and_resubmit": "return_record",
    "rejected": "reject_record",
}
# The answer's words when the record carries none of its own (`comment`).
COMMENTS = {
    "returned": "The compliance statement is not signed. Complete it and send it again.",
    "B": "Approved as noted. Confirm the fixing details on site before installation and record "
    "them on the next shop drawing.",
    "C": "Revise and resubmit. The submission does not match the specification and the "
    "coordinated drawings.",
    "D": "Rejected. The proposal is not equal to what is specified.",
}

# Arabic titles of records that carry none of their own (`title_ar`).
ARABIC = {
    "General arrangement, typical floor L2 to L9": "المسقط العام للدور المتكرر من L2 إلى L9",
    "Reflected ceiling plan L7 to L9": "مسقط السقف المعكوس من L7 إلى L9",
    "Podium slab reinforcement": "تسليح بلاطة منصة المواقف",
    "Roof level framing": "الهيكل الإنشائي للسطح",
    "Facade unit types and fixings": "أنواع وحدات الواجهة وتثبيتها",
    "Facade unit hoisting method statement": "طريقة رفع وحدات الواجهة",
    "Fire-rated cable trays": "حوامل كابلات مقاومة للحريق",
    "Ceiling grid layout, L5 and L6": "توزيع شبكة الأسقف المستعارة، L5 و L6",
}


def seed_reader():
    """The YAML reader of the seed check: the files stay readable without a library."""
    sys.path.insert(0, str(ROOT / "scripts"))
    spec = importlib.util.spec_from_file_location(
        "check_demo_seed", ROOT / "scripts" / "check_demo_seed.py"
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def discipline_of(title: str, sheet: str | None, company: str | None) -> str:
    if sheet:
        return sheet.split("-", 1)[0]
    if re.search(r"reinforcement|structural|concrete|piling|post-tension", title, re.I):
        return "STR"
    if (company or "").startswith("mep-") or re.search(
        r"cable|camera|pipe|duct|pump|sprinkler|switchgear|panel board|lift|chiller|light",
        title,
        re.I,
    ):
        return "MEP"
    return "ARC"


def package_of(title: str, discipline: str) -> str:
    for word, key in (("ceiling|partition", "CEI"), ("facade|curtain|glaz", "FAC")):
        if re.search(word, title, re.I):
            return PACKAGES[key]
    return PACKAGES.get(discipline, PACKAGES["FIN"])


def plan(seed: dict, manifest: list[dict]) -> tuple[list[dict], list[dict], list[str]]:
    """What to load: drawings (revisions oldest first), submittals, and what cannot be loaded."""
    skipped: list[str] = []
    sheet_of = {(m["number"], m["revision"]): m["file"].removesuffix(".pdf") for m in manifest}
    by_number: dict[str, list[dict]] = {}
    for document in seed["documents"]:
        if document["kind"] == "drawing":
            by_number.setdefault(document["number"], []).append(document)
        else:
            skipped.append(f"{document['number']}: a {document['kind']}; the register takes drawings")
    drawings = []
    for number, revisions in by_number.items():
        revisions.sort(key=lambda d: d["revision"])
        sheets = [d.get("sheet") or sheet_of.get((number, d["revision"])) for d in revisions]
        sheets = [sheet for sheet in sheets if sheet]
        if not sheets:
            skipped.append(f"{number}: no sheet in the manifest")
            continue
        newest = revisions[-1]
        # The contractor's side shares its drawings; only an approval publishes a shop drawing.
        mine = not newest["owner_company"].startswith(("gc-", "mep-", "nsc-", "dom-", "sup-tide"))
        # Only a consultant registers design drawings: the contractor's side enters shop drawings.
        kind = newest.get("drawing_type") if mine else "shop_drawing"
        # A shop drawing is published only after its approval, whoever owns it.
        publish = mine and kind != "shop_drawing" and newest["status"] in ("published", "archived")
        title_ar = newest.get("title_ar") or ARABIC.get(newest["title"])
        drawings.append({
            # The product numbers its records itself. The sheet's own number leads the title, so
            # that it can be read in the register and searched for.
            "number": number, "sheets": sheets, "title": f"{number} · {newest['title']}",
            "title_ar": title_ar and f"{number} · {title_ar}",
            "who": "consultant" if mine else "contractor",
            "discipline": number.split("-", 1)[0], "publish": publish,
            "type": kind or ("ifc" if publish else "detailed_design"),
        })  # fmt: skip

    submittals = []
    for entry in seed["submittals"]:
        kind = {"MAS": "mas", "shop_drawing": "shop_drawing"}.get(entry["kind"])
        if kind is None:
            skipped.append(f"{entry['number']}: a {entry['kind']}; the product takes materials "
                           "and shop drawings")  # fmt: skip
            continue
        if entry["status"] not in ENDS:
            skipped.append(f"{entry['number']}: unknown status {entry['status']}")
            continue
        sheet = entry.get("sheet") or next(
            (m["file"].removesuffix(".pdf") for m in manifest if m["submittal"] == entry["id"]), None
        )
        subcontractor = entry.get("subcontractor_company")
        discipline = entry.get("discipline") or discipline_of(
            entry["title"], sheet, entry.get("contractor_company")
        )
        ends = ENDS[entry["status"]]
        submittals.append({
            "number": entry["number"], "title": entry["title"], "kind": kind, "ends": ends,
            "title_ar": entry.get("title_ar") or ARABIC.get(entry["title"]),
            "discipline": discipline, "sheet": sheet,
            "subcontractor": organisation(subcontractor) if subcontractor in COMPANIES else None,
            "comment": entry.get("review_comment") or entry.get("comment") or COMMENTS.get(ends),
        })  # fmt: skip
    answered = [row for row in submittals if row["ends"] in ANSWERS]
    keep = {row["number"] for row in spread(answered, ANSWERED)} | NAMED_BY_THE_AREAS
    for row in answered:
        if row["number"] not in keep:
            skipped.append(f"{row['number']}: answered; the list keeps {ANSWERED}, dated today")
    submittals = [row for row in submittals if row["ends"] not in ANSWERS or row["number"] in keep]
    return drawings, submittals, skipped


def spread(rows: list[dict], count: int) -> list[dict]:
    """`count` of them, taken in turn from each answer, so that every code is there."""
    queues = [[row for row in rows if row["ends"] == code] for code in ANSWERS]
    chosen: list[dict] = []
    while len(chosen) < count and any(queues):
        for queue in queues:
            if queue and len(chosen) < count:
                chosen.append(queue.pop(0))
    return chosen


def read_plan() -> tuple[list[dict], list[dict], list[str]]:
    reader = seed_reader()
    seed = reader.parse_yaml(SEED_FILE.read_text(encoding="utf-8"), SEED_FILE.name)
    manifest = json.loads((SHEETS / "manifest.json").read_text(encoding="utf-8"))
    return plan(seed, manifest)


class DataError(Exception):
    pass


def simple_pdf(lines: list[str]) -> bytes:
    """A one-page A4 text document: the datasheet of a material that does not exist."""
    def escape(text: str) -> str:
        return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    text = "BT /F1 14 Tf 60 780 Td 22 TL " + " ".join(f"({escape(line)}) '" for line in lines)
    content = (text + " ET").encode("latin-1", "replace")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(content), content),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.7\n")
    offsets = []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    start = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, start)
    return bytes(out)


class Person:
    """One signed-in browser session, without the browser."""

    def __init__(self, web: str, login: str, password: str, context: ssl.SSLContext) -> None:
        self.web = web
        self.login = login
        self.password = password
        self.context = context
        self.opener = self._opener()
        self.project = ""
        self.signed_in_at = 0.0

    def _opener(self) -> urllib.request.OpenerDirector:
        return urllib.request.build_opener(
            urllib.request.HTTPSHandler(context=self.context),
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
        )

    def sign_in(self) -> None:
        """A fresh session: the web's sign-in route, then the identity provider's own form."""
        self.opener = self._opener()
        key = os.environ.get("DEMO_ACCESS_KEY", "").strip()
        if key:
            # The hosted demo is behind a private link: it leaves a cookie on both hosts.
            link = f"{self.web}/?{urllib.parse.urlencode({'key': key})}"
            with self.opener.open(link, timeout=60) as page:
                page.read()
        with self.opener.open(f"{self.web}/api/auth/login", timeout=60) as page:
            text = page.read().decode()
        form = re.search(r'<form[^>]+id="kc-form-login"[^>]+action="([^"]+)"', text) or re.search(
            r'<form[^>]+action="([^"]+login-actions/authenticate[^"]*)"', text
        )
        if form is None:
            raise DataError(f"No sign-in form for {self.login}.")
        fields = urllib.parse.urlencode({"username": self.login, "password": self.password})
        with self.opener.open(html.unescape(form[1]), data=fields.encode(), timeout=60) as landed:
            landed.read()
        projects = self.get("/api/auth/projects")
        items = projects if isinstance(projects, list) else projects.get("data", projects.get("projects"))
        found = [p for p in items if p.get("name") == PROJECT_NAME]
        if not found:
            raise DataError(f"{self.login} is signed in but not on {PROJECT_NAME}.")
        self.project = found[0].get("projectId") or found[0].get("id")
        self.signed_in_at = time.monotonic()

    def request(self, method: str, path: str, body: object = None, version: int | None = None):
        headers = {"Accept": "application/json", "Origin": self.web, "x-pm-csrf": "1"}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        if method == "POST":
            # One key for every repeat: the server answers a request it already did.
            headers["Idempotency-Key"] = f'"{uuid.uuid4()}"'
        if version is not None:
            headers["If-Match"] = f'"{version}"'
        signed_in_again = False
        for attempt in range(1, TRIES + 1):
            call = urllib.request.Request(self.web + path, data=data, headers=headers, method=method)
            try:
                with self.opener.open(call, timeout=120) as answer:
                    text = answer.read()
                    return answer.status, json.loads(text) if text else None
            except urllib.error.HTTPError as error:
                text = error.read()
                if attempt < TRIES and error.code in (429, 502, 503, 504):
                    wait = error.headers.get("Retry-After", "")
                    time.sleep(max(5 * attempt, min(int(wait), 120) if wait.isdigit() else 0))
                    continue
                if error.code == 401 and not signed_in_again and self.signed_in_at:
                    signed_in_again = True
                    self.sign_in()
                    continue
                try:
                    return error.code, json.loads(text)
                except ValueError:
                    return error.code, {"detail": text[:200].decode(errors="replace")}
            except (urllib.error.URLError, TimeoutError, ConnectionError):
                if attempt == TRIES:
                    raise
                time.sleep(5 * attempt)
        raise DataError(f"{method} {path}: no answer")

    def call(self, method: str, path: str, body: object = None, version: int | None = None):
        status, answer = self.request(method, path, body, version)
        if status >= 300:
            raise DataError(f"{method} {path} as {self.login}: {status} {json.dumps(answer)[:500]}")
        return answer

    def get(self, path: str):
        return self.call("GET", path)

    def api(self, path: str) -> str:
        return f"/api/v1/projects/{self.project}{path}"

    def pages(self, path: str) -> list[dict]:
        items: list[dict] = []
        cursor = None
        while True:
            query = "?limit=50" + (f"&cursor={urllib.parse.quote(cursor)}" if cursor else "")
            page = self.get(self.api(path) + query)
            items += page["data"] if "data" in page else page["items"]
            cursor = page.get("nextCursor") or (page.get("page") or {}).get("nextCursor")
            if not cursor:
                return items

    def upload(self, record_type: str, record_id: str, name: str, content: bytes) -> str:
        slot = self.call("POST", self.api("/attachments"), {
            "recordType": record_type, "recordId": record_id, "filename": name,
            "contentType": "application/pdf", "sizeBytes": len(content),
        })  # fmt: skip
        put = urllib.request.Request(
            slot["upload"]["url"], data=content, headers=slot["upload"]["headers"], method="PUT"
        )
        with urllib.request.urlopen(put, context=self.context, timeout=300):  # noqa: S310
            pass
        attachment = slot["attachment"]["id"]
        self.call("POST", self.api(f"/attachments/{attachment}/complete"),
                  {"sha256": hashlib.sha256(content).hexdigest()})  # fmt: skip
        return attachment


def when_copied(action, what: str):
    """Repeats an action that is refused until the worker has made the review copy."""
    deadline = time.monotonic() + COPY_SECONDS
    while True:
        status, answer = action()
        if status < 300:
            return answer
        code = str((answer or {}).get("code", ""))
        if not re.search(r"COPY|SCAN|NOT_READY|FILE", code) or time.monotonic() > deadline:
            raise DataError(f"{what}: {status} {json.dumps(answer)[:500]}")
        time.sleep(3)


def nth(records: list[dict], title: str, index: int) -> dict | None:
    """The index-th record of this title, oldest first: two records may share a title."""
    same = sorted((r for r in records if r["titleEn"] == title), key=lambda r: str(r.get("ref") or r.get("createdAt") or ""))
    return same[index] if index < len(same) else None


def add_drawing(people: dict[str, Person], row: dict, found: dict | None) -> None:
    person = people[row["who"]]
    drawing = found or person.call("POST", person.api("/drawings"), {
        "titleEn": row["title"], "disciplineCode": row["discipline"], "drawingType": row["type"],
        **({"titleAr": row["title_ar"]} if row["title_ar"] else {}),
    })  # fmt: skip
    base = person.api(f"/drawings/{drawing['id']}")
    recipient = IRONBARK if row["who"] == "consultant" else ALDER
    publish = row["publish"]
    for index, sheet in enumerate(row["sheets"]):
        revisions = sorted(person.get(base)["revisions"], key=lambda r: r["seq"])
        if index < len(revisions):
            revision = revisions[index]
        else:
            revision = person.call("POST", f"{base}/revisions", {
                "reasonForIssue": "For construction" if publish else "For review",
                "statusCode": "IFC" if publish else "S3",
            })  # fmt: skip
        step = f"{base}/revisions/{revision['id']}"
        if revision["container"] == "wip":
            content = (SHEETS / f"{sheet}.pdf").read_bytes()
            person.upload("drawing_revision", revision["id"], f"{sheet}.pdf", content)
            when_copied(
                lambda: person.request("POST", f"{step}/share", {"recipientOrgIds": [recipient]},
                                       current(person, base, revision["id"])),
                f"share {sheet}",
            )  # fmt: skip
        if publish and container_of(person, base, revision["id"]) == "shared":
            when_copied(
                lambda: person.request("POST", f"{step}/publish", {},
                                       current(person, base, revision["id"])),
                f"publish {sheet}",
            )  # fmt: skip


def revision_of(person: Person, drawing: str, revision_id: str) -> dict:
    return next(r for r in person.get(drawing)["revisions"] if r["id"] == revision_id)


def current(person: Person, drawing: str, revision_id: str) -> int:
    return revision_of(person, drawing, revision_id)["rowVersion"]


def container_of(person: Person, drawing: str, revision_id: str) -> str:
    return revision_of(person, drawing, revision_id)["container"]


def add_submittal(people: dict[str, Person], row: dict, found: dict | None) -> None:
    contractor = people["contractor"]
    ends, sheet, title = row["ends"], row["sheet"], row["title"]
    if found is None:
        fields = {"titleEn": title, "disciplineCode": row["discipline"], "kind": row["kind"]}
        if row["title_ar"]:
            fields["titleAr"] = row["title_ar"]
        if row["subcontractor"]:
            fields["subcontractorOrganisationId"] = row["subcontractor"]
        if row["kind"] == "shop_drawing":
            fields["wbsNodeId"] = package_of(title, row["discipline"])
            fields["drawingRef"] = sheet.rsplit("-", 1)[0] if sheet else row["number"]
        else:
            fields |= {"specSection": "See project specification", "countryOfOrigin": "AE"}
        found = contractor.call("POST", contractor.api("/submittals"), fields)
    base = contractor.api(f"/submittals/{found['id']}")
    record = contractor.get(base)
    # A record the checker sent back is not sent again: that is where the seed file leaves it.
    if record["state"] == "draft" and not (ends == "returned" and record["revisionNo"] > 0):
        have = {f["role"] for f in record["files"]}
        roles = ["primary"] if row["kind"] == "shop_drawing" else ["datasheet", "compliance_statement"]
        for role in roles[:1] if ends == "draft" else roles:
            if role in have:
                continue
            record = contractor.get(base)
            revision = record.get("revisionId") or record["revisions"][-1]["id"]
            if role == "primary" and sheet:
                name, content = f"{sheet}.pdf", (SHEETS / f"{sheet}.pdf").read_bytes()
            else:
                name = f"{role.replace('_', '-')}.pdf"
                content = simple_pdf([
                    title, "", role.replace("_", " ").title(), "",
                    PROJECT_NAME, "Demonstration document: every name is invented.",
                ])  # fmt: skip
            attachment = contractor.upload("submittal_revision", revision, name, content)
            when_copied(
                lambda: contractor.request("PUT", f"{base}/files/{attachment}", {"role": role},
                                           contractor.get(base)["rowVersion"]),
                f"file of {title}",
            )  # fmt: skip
        if ends != "draft":
            when_copied(
                lambda: contractor.request("POST", f"{base}/submit", None,
                                           contractor.get(base)["rowVersion"]),
                f"submit {title}",
            )  # fmt: skip
    if ends == "returned":
        decide(people["manager"], found["id"], "revise_and_resubmit", row["comment"])
    elif ends not in ("draft", "check"):
        decide(people["manager"], found["id"], "approved", None)
    if ends in ANSWERS:
        outcome = ANSWERS[ends]
        comment = None if ends == "A" else row["comment"]
        decide(people["consultant"], found["id"], outcome, comment, sign=True)


SENT_BACK = ("revise_and_resubmit", "rejected")


def send_again_by(now: datetime.datetime | None = None) -> str:
    """Ten days on in the UAE, past a weekend: the date a sent-back record has to come again."""
    moment = now or datetime.datetime.now(datetime.timezone.utc)
    day = (moment + datetime.timedelta(hours=4)).date() + datetime.timedelta(days=10)
    while day.weekday() >= 5:
        day += datetime.timedelta(days=1)
    return day.isoformat()


def decide(person: Person, submittal: str, outcome: str, comment: str | None, sign: bool = False) -> None:
    """Takes the person's open step, if there is one for them; a repeat finds none."""
    if sign:
        # A signature asks for a sign-in less than five minutes old.
        if time.monotonic() - person.signed_in_at > 120:
            person.sign_in()
    record = person.get(person.api(f"/submittals/{submittal}"))
    open_steps = [s for s in record["reviewSteps"] if s["status"] == "open" and s.get("choices")]
    if not open_steps:
        return
    step = open_steps[0]
    body: dict = {"outcome": outcome}
    if comment is not None:
        body["comment"] = comment
    if sign:
        signed: dict = {
            "recordType": "submittal", "recordId": submittal, "stepId": step["stepId"],
            "intentCode": INTENTS[outcome], "outcome": outcome,
            **({} if comment is None else {"comment": comment}),
        }  # fmt: skip
        # An answer that sends the record back is signed with the date by which it comes again.
        if outcome in SENT_BACK:
            signed["resubmissionDueOn"] = send_again_by()
        try:
            challenge = person.call(
                "POST", person.api("/signatures/challenges"), signed, record["rowVersion"]
            )
        except DataError as error:
            # A holiday of the project's calendar: the server names the next working day.
            day_off = re.search(r"DAY_OFF:(\d{4}-\d{2}-\d{2})", str(error))
            if not day_off:
                raise
            signed["resubmissionDueOn"] = day_off.group(1)
            challenge = person.call(
                "POST", person.api("/signatures/challenges"), signed, record["rowVersion"]
            )
        if outcome in SENT_BACK:
            body["resubmissionDueOn"] = signed["resubmissionDueOn"]
        mark = challenge["signer"]["nameEn"]
        body["signature"] = {
            "challengeId": challenge["challengeId"],
            "localeShown": "en",
            "mark": {"kind": "typed", "sha256": hashlib.sha256(mark.encode()).hexdigest()},
            "client": {
                "appVersion": "0.0.0", "platformClass": "desktop", "browserFamily": "other",
                "osFamily": "other", "installId": "demo-data",
                "deviceTime": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            },
        }  # fmt: skip
    person.call("POST", person.api(f"/workflow/steps/{step['stepId']}/decisions"), body,
                step["rowVersion"])  # fmt: skip


# (code, type, title, Arabic, days from today of the first one, time, minutes, rule, place,
# companies invited). The product starts no series in the past.
MEETINGS = (
    ("PRG", "weekly_progress", "Weekly progress meeting", "اجتماع سير العمل الأسبوعي", 1,
     "10:00", 90, "FREQ=WEEKLY", "Site meeting room 1",
     ("gc-ironbark", "lead-alder-finch", "dev-cedar-plateau", "mep-palmcool")),
    ("TEC", "technical_coordination", "Design and services coordination",
     "تنسيق التصميم والخدمات", 2, "14:00", 60, "FREQ=WEEKLY;INTERVAL=2", "Consultant site office",
     ("gc-ironbark", "lead-alder-finch", "mep-palmcool", "mepc-cobalt-grove")),
    ("HSE", "hse", "Health and safety committee", "لجنة الصحة والسلامة", 6, "08:00", 45,
     "FREQ=MONTHLY", "Site meeting room 2", ("gc-ironbark", "lead-alder-finch", "mep-palmcool")),
    ("CLT", "client_developer", "Client progress review", "مراجعة سير العمل مع المالك", 3, "11:00",
     60, "FREQ=MONTHLY", "Developer head office",
     ("dev-cedar-plateau", "lead-alder-finch", "gc-ironbark")),
)  # fmt: skip


def add_meeting(people: dict[str, Person], row: tuple) -> None:
    code, kind, title, title_ar, first, at, minutes, rule, venue, invited = row
    person = people["consultant"]
    day = datetime.date.today() + datetime.timedelta(days=first)
    status, answer = person.request("POST", person.api("/meeting-series"), {
        "code": code, "type": kind, "titleEn": title, "titleAr": title_ar, "recurrenceRrule": rule,
        "firstDate": day.isoformat(), "time": at, "durationMin": minutes, "venueText": venue,
        "invitees": [{"organisationId": organisation(ref)} for ref in invited],
    })  # fmt: skip
    # A company's series code is its own on a project: that answer means an earlier run made it.
    taken = status == 409 and "already uses this code" in str((answer or {}).get("detail"))
    if status >= 300 and not taken:
        raise DataError(f"series {code}: {status} {json.dumps(answer)[:500]}")


# (kind, subject, text, trade, days to answer, how far it goes). The consultant writes each one to
# the contractor, whose project manager confirms receipt and answers.
CORRESPONDENCE = (
    ("engineer_instruction", "Raise the lift lobby ceiling on levels 3 to 9",
     "Raise the ceiling of the lift lobbies to 2.70 m and coordinate the ducts below it before "
     "closing the boards.", "ARC", 10, "answered",
     "We will raise the ceiling. The revised duct route follows for your review."),
    ("engineer_instruction", "Seal the floor sleeves before the screed",
     "Seal every floor sleeve of the wet areas with the approved fire-stop before the screed is "
     "poured.", "STR", 7, "confirmed", None),
    ("letter", "Access to the loading bay during the facade works",
     "The loading bay is closed to other trades on the days the facade panels are lifted. Agree "
     "the dates with the site office a week ahead.", None, 5, "sent", None),
)  # fmt: skip


def add_correspondence(people: dict[str, Person], row: tuple, found: dict | None) -> None:
    kind, subject, body, trade, days, ends, answer = row
    writer, receiver = people["consultant"], people["manager"]
    record = found or writer.call("POST", writer.api("/correspondence"), {
        "kind": kind, "subject": subject, "body": body, "lang": "en",
        "toOrganisationId": organisation("gc-ironbark"), "disciplineCode": trade,
        "replyBy": (datetime.date.today() + datetime.timedelta(days=days)).isoformat(),
    })  # fmt: skip
    path = f"/correspondence/{record['id']}"

    def move(person: Person, verb: str) -> None:
        version = person.get(person.api(path))["rowVersion"]
        person.call("POST", person.api(f"{path}/{verb}"), {}, version)

    if record["state"] == "draft":
        move(writer, "send")
    if ends == "sent":
        return
    if writer.get(writer.api(path))["state"] == "sent":
        move(receiver, "acknowledge")
    if ends != "answered" or writer.get(writer.api(path))["state"] == "replied":
        return
    title = f"Re: {subject}"
    reply = next(
        (r for r in receiver.pages("/correspondence") if r["subject"] == title), None
    ) or receiver.call("POST", receiver.api("/correspondence"), {
        "kind": "letter", "subject": title, "body": answer, "lang": "en",
        "toOrganisationId": organisation("lead-alder-finch"), "repliesToId": record["id"],
    })  # fmt: skip
    if reply["state"] == "draft":
        version = receiver.get(receiver.api(f"/correspondence/{reply['id']}"))["rowVersion"]
        receiver.call("POST", receiver.api(f"/correspondence/{reply['id']}/send"), {}, version)


# A load of records fills every bell with dozens of notices of one minute: the newest stay unread.
LEFT_UNREAD = 6


def tidy_bell(person: Person) -> None:
    """Marks all but the newest updates as read, as the person does with "mark all as read"."""
    newest = person.get(f"/api/v1/me/notifications?limit={LEFT_UNREAD + 1}")["data"]
    if len(newest) <= LEFT_UNREAD:
        return
    company = person.get("/api/auth/session")["user"]["organisationId"]
    person.call("POST", "/api/v1/me/notifications/read-all", {
        "upToSeq": newest[LEFT_UNREAD]["seq"], "organisationId": company,
    })  # fmt: skip


def load(people: dict[str, Person], drawings: list[dict], submittals: list[dict]) -> list[str]:
    """Loads what is not there, one line for each record. Returns what failed."""
    failed: list[str] = []
    total = len(drawings) + len(submittals) + len(MEETINGS) + len(CORRESPONDENCE)
    started = time.monotonic()
    done = 0

    def step(label: str, action) -> None:
        nonlocal done
        done += 1
        try:
            action()
        except (DataError, urllib.error.URLError, TimeoutError, ConnectionError, KeyError) as error:
            failed.append(f"{label}: {error}")
            label = f"FAILED  {label}"
        spent = time.monotonic() - started
        left = spent / done * (total - done)
        print(f"[{done:3}/{total}] {spent:5.0f} s, about {left:4.0f} s left  {label}", flush=True)

    registers = {who: people[who].pages("/drawings") for who in ("consultant", "contractor")}
    seen: dict[tuple[str, str], int] = {}
    for row in drawings:
        key = (row["who"], row["title"])
        seen[key] = seen.get(key, -1) + 1
        found = nth(registers[row["who"]], row["title"], seen[key])
        step(f"drawing    {row['number']}", lambda: add_drawing(people, row, found))

    records = people["contractor"].pages("/submittals")
    titles: dict[str, int] = {}
    for row in submittals:
        titles[row["title"]] = titles.get(row["title"], -1) + 1
        found = nth(records, row["title"], titles[row["title"]])
        step(f"submittal  {row['ends']:8} {row['title']}",
             lambda: add_submittal(people, row, found))  # fmt: skip

    for row in MEETINGS:
        step(f"meetings   {row[2]}", lambda: add_meeting(people, row))
    written = {r["subject"]: r for r in people["consultant"].pages("/correspondence")}
    for row in CORRESPONDENCE:
        step(f"letters    {row[1]}",
             lambda: add_correspondence(people, row, written.get(row[1])))  # fmt: skip
    for who, person in people.items():
        try:
            tidy_bell(person)
        except (DataError, urllib.error.URLError, TimeoutError, ConnectionError, KeyError) as error:
            failed.append(f"updates of the {who}: {error}")
    return failed


def progress_program():
    """scripts/demo/progress.py, which signs in as the people of this file."""
    sys.modules.setdefault("demo_data", sys.modules[__name__])
    spec = importlib.util.spec_from_file_location("demo_progress", Path(__file__).with_name("progress.py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def settings(who_is_needed=tuple(PEOPLE)) -> tuple[str, dict[str, str], ssl.SSLContext]:
    web = os.environ.get("DEMO_WEB_URL", LOCAL_WEB).rstrip("/")
    ca = os.environ.get("DEMO_CA_FILE")
    local = ROOT / ".story"
    kept: dict[str, str] = {}
    if web == LOCAL_WEB and (local / "env").exists():
        # The laptop's demo stack (run.py demo-up) keeps its passwords and link key there.
        ca = ca or str(local / "tls" / "ca.pem")
        lines = (local / "env").read_text().splitlines()
        kept = dict(line.split("=", 1) for line in lines if line)
        os.environ.setdefault("DEMO_ACCESS_KEY", kept.get("DEMO_ACCESS_KEY", ""))
    passwords = {}
    for who in who_is_needed:
        name = f"DEMO_PASSWORD_{who.upper()}"
        value = os.environ.get(name) or kept.get(name)
        if not value:
            raise DataError(f"Set {name} in the environment.")
        passwords[who] = value
    return web, passwords, ssl.create_default_context(cafile=ca)


def try_sign_in() -> None:
    web, passwords, context = settings(("consultant",))
    Person(web, PEOPLE["consultant"], passwords["consultant"], context).sign_in()
    print(f"ok   a sign-in, and {PROJECT_NAME} is there")


def main(argv: list[str]) -> int:
    try:
        if argv == ["--sign-in"]:
            try_sign_in()
            return 0
        drawings, submittals, skipped = read_plan()
        print(f"{len(drawings)} drawings, {len(submittals)} submittals, {len(MEETINGS)} "
              f"meeting series and {len(CORRESPONDENCE)} letters.")  # fmt: skip
        for line in skipped:
            print(f"not loaded  {line}")
        if argv == ["--plan"]:
            return 0
        web, passwords, context = settings()
        people = {who: Person(web, login, passwords[who], context) for who, login in PEOPLE.items()}
        for person in people.values():
            person.sign_in()
        failed = load(people, drawings, submittals)
        # Progress, blockers and held meetings. A run that moves the clock calls progress.py itself,
        # once for each day.
        if not os.environ.get("DEMO_CLOCK_FILE"):
            failed += progress_program().run(people, None)
    except (DataError, urllib.error.URLError) as error:
        print(f"demo data: {error}", file=sys.stderr)
        return 1
    for line in failed:
        print(f"demo data: {line}", file=sys.stderr)
    if failed:
        print(f"{len(failed)} records failed. Run it again to finish them.", file=sys.stderr)
        return 1
    print("Done.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
