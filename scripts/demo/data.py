#!/usr/bin/env python3
"""Put the demo's drawings and submittals in, through the product's own API, as its people.

    python3 scripts/demo/data.py                 # against `scripts/story/run.py up --demo`
    DEMO_WEB_URL=https://... python3 scripts/demo/data.py
    python3 scripts/demo/data.py --sign-in       # only try one real sign-in (demo.py on)

Run it on a freshly seeded demo (infra/render/demo/seed.sql). It signs in as the demo people, so
numbers, grants, the review chain, signatures and audit entries are those of real use; nothing is
written to the database directly. A second run adds nothing: a record with the same title is left
as it stands, and one that a failed run left half-way is taken on from there.

Environment: DEMO_WEB_URL (default the laptop stack), DEMO_CA_FILE for a private certificate, and
DEMO_PASSWORD_CONSULTANT, _CONTRACTOR, _MANAGER, _MEP (on the laptop stack all four
are read from .story/env). Passwords are never printed. Standard library only.
"""

from __future__ import annotations

import hashlib
import html
import http.cookiejar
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
SHEETS = ROOT / "apps" / "api" / "demo-files" / "drawings"
LOCAL_WEB = "https://127.0.0.1:10443"
PROJECT_NAME = "Larkspur Heights Tower"
# The review copy of an upload is made by the worker; submitting waits for it.
COPY_SECONDS = 180

PEOPLE = {
    "consultant": "demo.consultant@example.com",
    "contractor": "demo.contractor@example.com",
    "manager": "demo.manager@example.com",
    "mep": "demo.mep@example.com",
}


def organisation(number: int) -> str:
    """The fixed ids of infra/render/demo/seed.sql."""
    return f"30000000-0000-4000-8000-{number:012d}"


IRONBARK, ALDER = organisation(1), organisation(2)
MEADOWLARK, AMBERFIELD, QUILLON = organisation(7), organisation(8), organisation(9)
STRUCTURE_PACKAGE = "40000000-0000-4000-8000-000000000003"
CEILING_PACKAGE = "40000000-0000-4000-8000-000000000007"
TOILET_PACKAGE = "40000000-0000-4000-8000-000000000009"

# The lead consultant enters the structural sheets too: a design sub-consultant may not publish.
# (sheet files oldest first, who enters it, title, Arabic, discipline, type, published)
DRAWINGS = (
    (["ARC-GA-101-C"], "consultant", "General arrangement, typical floor L2 to L9",
     "المسقط العام للدور المتكرر من L2 إلى L9", "ARC", "ifc", True),
    (["ARC-RCP-210-C", "ARC-RCP-210-D"], "consultant", "Reflected ceiling plan L7 to L9",
     "مسقط السقف المعكوس من L7 إلى L9", "ARC", "ifc", True),
    (["ARC-LH-401-B"], "consultant", "Facade unit types and fixings",
     "أنواع وحدات الواجهة وتثبيتها", "ARC", "detailed_design", True),
    (["STR-SL-301-B"], "consultant", "Podium slab reinforcement",
     "تسليح بلاطة منصة المواقف", "STR", "ifc", True),
    (["STR-RF-501-A"], "consultant", "Roof level framing", "الهيكل الإنشائي للسطح", "STR", "ifc",
     True),
    (["MEP-HV-220-A"], "mep", "HVAC ceiling void coordination, L7",
     "تنسيق فراغ السقف لأعمال التكييف، L7", "MEP", "shop_drawing", False),
    (["ELV-CC-301-B"], "contractor", "CCTV layout, L7 to L9 (shop drawing)",
     "مخطط كاميرات المراقبة من L7 إلى L9", "ELV", "shop_drawing", False),
    (["ARC-SD-501-A"], "contractor", "Level 5 toilet core, shop drawing",
     "دورات مياه الطابق الخامس، مخطط تنفيذي", "ARC", "shop_drawing", False),
)  # fmt: skip

# Where each submittal ends: draft, check (the contractor's), review (the consultant's), or the
# consultant's answer. The answered ones are signed.
ANSWERS = {
    "A": "approved",
    "B": "approved_with_comments",
    "C": "revise_and_resubmit",
    "D": "rejected",
}
INTENTS = {
    "approved": "approve_record",
    "approved_with_comments": "approve_record",
    "revise_and_resubmit": "reject_record",
    "rejected": "reject_record",
}

# (title, Arabic, discipline, ends, extra fields, sheet of a shop drawing, comment)
SUBMITTALS = (
    ("Curtain wall gaskets and sealants", "حشوات ومواد إحكام الحوائط الستائرية", "ARC", "draft",
     {}, None, None),
    ("Fire-rated cable trays", "حوامل كابلات مقاومة للحريق", "MEP", "check",
     {"subcontractorOrganisationId": AMBERFIELD}, None, None),
    ("Ceiling grid layout, L5 and L6", "توزيع شبكة الأسقف المستعارة، L5 و L6", "ARC", "check",
     {"subcontractorOrganisationId": MEADOWLARK, "wbsNodeId": CEILING_PACKAGE}, "ARC-SD-502-A",
     None),
    ("Chilled water pipe insulation", "عزل أنابيب المياه المبردة", "MEP", "review",
     {"subcontractorOrganisationId": QUILLON}, None, None),
    ("Acoustic ceiling tiles", "بلاطات أسقف عازلة للصوت", "ARC", "review",
     {"subcontractorOrganisationId": MEADOWLARK}, None, None),
    ("Level 5 toilet core, shop drawing", "دورات مياه الطابق الخامس، مخطط تنفيذي", "ARC", "review",
     {"wbsNodeId": TOILET_PACKAGE}, "ARC-SD-501-A", None),
    ("Apartment door hardware", "إكسسوارات أبواب الشقق", "ARC", "A", {}, None, None),
    ("Reinforcement steel, grade and origin", "حديد التسليح: الرتبة وبلد المنشأ", "STR", "A", {},
     None, None),
    ("Apartment door frames, steel", "حلوق أبواب الشقق الفولاذية", "ARC", "A", {}, None, None),
    ("Chilled water pipe DN100", "أنابيب المياه المبردة DN100", "MEP", "A", {}, None, None),
    ("CCTV cameras and network video recorder", "كاميرات المراقبة وجهاز التسجيل الشبكي", "MEP",
     "B", {}, None,
     "Confirm the camera mounting height against ARC-RCP-210 revision D, and send the ceiling "
     "void clearance and power supply details for the L7 to L9 corridors."),
    ("Roof plant plinth and parapet reinforcement", "تسليح قواعد معدات السطح والدروة", "STR", "C",
     {"wbsNodeId": STRUCTURE_PACKAGE}, "STR-SD-101-C",
     "Lap lengths do not match the structural notes."),
    ("Alternative waterproofing membrane", "غشاء عزل مائي بديل", "ARC", "D", {}, None,
     "The alternative is not equal to the specified membrane."),
)  # fmt: skip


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
            headers["Idempotency-Key"] = f'"{uuid.uuid4()}"'
        if version is not None:
            headers["If-Match"] = f'"{version}"'
        call = urllib.request.Request(self.web + path, data=data, headers=headers, method=method)
        try:
            with self.opener.open(call, timeout=120) as answer:
                text = answer.read()
                return answer.status, json.loads(text) if text else None
        except urllib.error.HTTPError as error:
            text = error.read()
            try:
                return error.code, json.loads(text)
            except ValueError:
                return error.code, {"detail": text[:200].decode(errors="replace")}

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
            items += page["data"]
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


def add_drawing(people: dict[str, Person], row: tuple) -> None:
    sheets, who, title, title_ar, discipline, drawing_type, publish = row
    person = people[who]
    drawings = [d for d in person.pages("/drawings") if d["titleEn"] == title]
    drawing = drawings[0] if drawings else person.call("POST", person.api("/drawings"), {
        "titleEn": title, "titleAr": title_ar, "disciplineCode": discipline,
        "drawingType": drawing_type,
    })  # fmt: skip
    base = person.api(f"/drawings/{drawing['id']}")
    recipient = IRONBARK if who == "consultant" else ALDER
    for index, sheet in enumerate(sheets):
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
    print(f"drawing    {sheets[-1]}")


def revision_of(person: Person, drawing: str, revision_id: str) -> dict:
    return next(r for r in person.get(drawing)["revisions"] if r["id"] == revision_id)


def current(person: Person, drawing: str, revision_id: str) -> int:
    return revision_of(person, drawing, revision_id)["rowVersion"]


def container_of(person: Person, drawing: str, revision_id: str) -> str:
    return revision_of(person, drawing, revision_id)["container"]


def add_submittal(people: dict[str, Person], row: tuple) -> None:
    title, title_ar, discipline, ends, extra, sheet, comment = row
    contractor = people["contractor"]
    found = [s for s in contractor.pages("/submittals") if s["titleEn"] == title]
    if not found:
        fields = {"titleEn": title, "titleAr": title_ar, "disciplineCode": discipline, **extra}
        if sheet is None:
            fields |= {"kind": "mas", "specSection": "See project specification",
                       "countryOfOrigin": "AE"}  # fmt: skip
        else:
            fields |= {"kind": "shop_drawing", "drawingRef": sheet.rsplit("-", 1)[0]}
        found = [contractor.call("POST", contractor.api("/submittals"), fields)]
    base = contractor.api(f"/submittals/{found[0]['id']}")
    record = contractor.get(base)
    if record["state"] == "draft":
        have = {f["role"] for f in record["files"]}
        roles = ["primary"] if sheet else ["datasheet", "compliance_statement"]
        for role in roles[:1] if ends == "draft" else roles:
            if role in have:
                continue
            record = contractor.get(base)
            revision = record["revisions"][-1]["id"] if "revisionId" not in record else record["revisionId"]
            if sheet:
                name, content = f"{sheet}.pdf", (SHEETS / f"{sheet}.pdf").read_bytes()
            else:
                name = f"{role.replace('_', '-')}.pdf"
                content = simple_pdf([
                    title, "", role.replace("_", " ").title(), "",
                    "Larkspur Heights Tower", "Demonstration document: every name is invented.",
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
    if ends not in ("draft", "check"):
        decide(people["manager"], found[0]["id"], "approved", None)
    if ends in ANSWERS:
        decide(people["consultant"], found[0]["id"], ANSWERS[ends], comment, sign=True)
    print(f"submittal  {ends:6} {title}")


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
        challenge = person.call("POST", person.api("/signatures/challenges"), {
            "recordType": "submittal", "recordId": submittal, "stepId": step["stepId"],
            "intentCode": INTENTS[outcome], "outcome": outcome,
            **({} if comment is None else {"comment": comment}),
        }, record["rowVersion"])  # fmt: skip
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


def settings(who_is_needed=tuple(PEOPLE)) -> tuple[str, dict[str, str], ssl.SSLContext]:
    web = os.environ.get("DEMO_WEB_URL", LOCAL_WEB).rstrip("/")
    ca = os.environ.get("DEMO_CA_FILE")
    local = ROOT / ".story"
    shared = None
    if web == LOCAL_WEB and (local / "env").exists():
        ca = ca or str(local / "tls" / "ca.pem")
        lines = (local / "env").read_text().splitlines()
        shared = dict(line.split("=", 1) for line in lines if line).get("STORY_USER_PASSWORD")
    passwords = {}
    for who in who_is_needed:
        name = f"DEMO_PASSWORD_{who.upper()}"
        value = os.environ.get(name) or shared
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
        web, passwords, context = settings()
        people = {who: Person(web, login, passwords[who], context) for who, login in PEOPLE.items()}
        for person in people.values():
            person.sign_in()
        for row in DRAWINGS:
            add_drawing(people, row)
        for row in SUBMITTALS:
            add_submittal(people, row)
    except (DataError, urllib.error.URLError) as error:
        print(f"demo data: {error}", file=sys.stderr)
        return 1
    print("Done.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
