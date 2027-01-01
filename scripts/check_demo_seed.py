#!/usr/bin/env python3
"""Checker for the synthetic demo dataset in docs/design/demo-seed/.

The demo shows visitors a believable construction project (owner instruction
L-041). The dataset must stay fictional, internally consistent and safe to ship
on a public demo, so it is checked mechanically. Standard library only
(Python 3.12+). PyYAML is NOT available in CI, so this file contains a reader
for the small YAML subset the dataset uses (see ``parse_yaml``).

Usage: python3 scripts/check_demo_seed.py [--dir PATH]

Exit status: 0 when every rule passes, 1 when there is any finding, 2 when a
file cannot be read or parsed.

Rules (each finding carries its rule id, so tests can pin each one):

  SCHEMA    the merged dataset validates against seed.schema.json
  SYNC      the schema enums match PARTY_CATALOGUE and ROLE_TYPES below
  UNIQUE    ids are unique across the whole dataset, persona emails and company
            names too (names are compared after folding)
  REF       every reference (company, persona, record, ``collection:id``) resolves
  EMAIL     the only email addresses are on example.com
  DENY      no name from deny-list.txt appears anywhere, after folding away Unicode
            tricks (see ``fold``): zero-width characters, homoglyphs, fullwidth
            letters, run-together words
  TEXT      no HTML angle brackets and no control or format characters (zero-width,
            bidirectional controls)
  PARTY     every R1 party type is present, modes and persona counts follow the
            catalogue, every persona's role is allowed for its party type, and the
            project host (L-043) is a developer or consultant with a host persona
  STORY     the template tells the agreed story (progress, submittals, RFIs,
            meetings, inspections, deliveries, milestones, blockers)
  SCRIPT    every demo story (DS-1 to DS-17) names who clicks, and that persona's roles hold
            the permission of every step (spec 01)
  MONEY     subcontract and supply money is visible only to its two parties (L-039)
  IDENT     no realistic identifier: no Emirates ID pattern, no long digit runs, and every
            document, approval and officer number starts with 999-

The sections below ``provisional_*`` are models whose designs are not final (organisation chart,
staff documents, authority approvals, tender, variations, assistant evaluation). Their field
names may change, but they are checked now so the demo cannot drift from the data:

  PROV-ORG        positions, workers, reporting lines, the persona links
  PROV-DOCS       staff and company documents, expiry spread, compliance status, the PRO case
  PROV-APPROVAL   the Dubai approval trail and the two authority inspections
  PROV-TENDER     the completed tender, its comparison and the award (L-049)
  PROV-VARIATION  variations, their money (kept apart), EOT claims, deviations (L-045)
  PROV-ASSISTANT  sample assistant questions, re-run against the dataset (L-048)

Wave 1 of the R1 gap closing (docs/product/r1-coverage.md, owner instruction L-052) adds nine more provisional models. Each
recomputes what its design computes, so the story cannot drift from the data:

  PROV-PROGRAMME     the baseline programme: weights, planned and actual progress per package, logic links, and the late-activity flags of section 4.2 (U-52)
  PROV-DAILY         thirty daily site reports and the plant register: manpower within what is deployed, work under way that day
  PROV-APPROVED-SET  authority-approved drawing sets tied to their approvals, and a shop drawing that cites a set item (U-67)
  PROV-HANDOVER      the closeout package and the readiness meter, recomputed with exact fractions (U-68)
  PROV-DECISIONS     the client decisions, their blockers, and the counts in the Monday brief (U-73, U-70)
  PROV-SAMPLES       material samples, their placeholder photos, the hidden sample in review, and a site check (U-100)
  PROV-HINTS         planted-defect sheets: the hints are recomputed from the sheet metadata (AI review hints)
  STAGE              the project's opening move: at construction, on the main contract, no later than day 0
  PROV-CHAT          the demo-only reach rule, a record thread and a channel (U-42)
  PROV-QUALITY       NCRs in every cost state, and cost rows that agree with the NCR flags (G-24)
  PROV-REGISTER      the showcase's inspections, checklists, NCR stories, cube results and snags agree with each other
  PROV-SAFETY        the showcase's permits to work, talks, observations, incidents and lost-time record tell one story
  FLOORS             no text names a floor the building does not have
  DAY-TEXT           no text says "day N": a date a person reads is written {date:N}
  RECORD-CODE        one project code, and numbers that rise with the dates
  INSPECTION-TIMING  a work inspection names an activity that was not finished before it
  CLOSEOUT-TIMING    an as-built or commissioning item is past draft only when its activity is finished
  STORY-RECORD       a story step that decides something names a record that waits for that decision
  MINUTES            a message quotes a meeting only after it was held
  INSPECTOR          the person named on a WIR or MIR holds the right to inspect it
  SUPPLY, REVIEWER   orders, deliveries, escalation and review follow who appointed whom
  EVENT-ORDER        nothing is dated before what it depends on; weather maxima and payment months agree
  DEVIATION-LINK     a site check that says a deviation was raised has one
  PROV-RESPONSIBILITY who holds each work package, and that seeded blockers agree with it (U-39)
  PROV-EMERGENCY      the five call lists and the demo phone rule, so that no seeded number can ring anyone (U-86)
  PROV-EXCHANGE      company and review stamps and the transmittals agree with the submittals they carry (U-43, U-47)
  PROV-PRESUBMIT     the specification index, its submittal and the blocked draft follow spec 02 (U-48a, U-49a)
  DELIVERY           delivery lines, their inspections and the site stock add up (U-51, deliveries-and-site-stock.md)
  PROV-ATTENDANCE    the devices, the scripted workday and the headcounts from the 40 workers (Item 36)
  PROV-CALENDAR      the records behind the combined calendar and its privacy story: days, the unshared
                     meeting and the open tender (U-44, dashboards-and-reports.md section 11.8)
  PROV-SYSTEMS      the specified systems, offers and reviews of the showcase, their agreement with the submittal register, and
                    the design and tender stages

The meetings of ``provisional_calendar`` join ``meetings`` before the other rules run, so they are
held to the same rules.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from collections.abc import Callable
from collections import Counter
from dataclasses import dataclass
from fractions import Fraction
from functools import lru_cache
from pathlib import Path
from typing import Any

import demo_access

DEFAULT_DIR = Path(__file__).resolve().parent.parent / "docs" / "design" / "demo-seed"
SCHEMA_FILE = "seed.schema.json"
DENY_FILE = "deny-list.txt"

# ---------------------------------------------------------------------------
# Party catalogue. MUST follow docs/product/PARTIES.md (party catalogue v2,
# PR #62), tables 2.1 to 2.4: type id -> (class, tier, R1 access mode,
# first release in which the type is usable). Keep in step with the
# ``party_type`` enum in seed.schema.json (the SYNC rule enforces that).
# ---------------------------------------------------------------------------
PARTY_CATALOGUE: dict[str, tuple[str, str, str, str]] = {
    "developer": ("developer", "ownership", "user", "R1"),
    "pmc": ("developer", "ownership", "user", "R1"),
    "cost_consultant": ("developer", "ownership", "user", "R1"),
    "lead_consultant": ("consultant", "consultancy", "user", "R1"),
    "mep_consultant": ("consultant", "consultancy", "user", "R1"),
    "design_subconsultant": ("consultant", "consultancy", "user", "R1"),
    "supervision_consultant": ("consultant", "consultancy", "user", "R1"),
    "enabling_contractor": ("contractor", "execution", "user", "R2"),
    "main_contractor": ("contractor", "execution", "user", "R1"),
    "nominated_subcontractor": ("subcontractor", "execution", "record", "R1"),
    "domestic_subcontractor": ("subcontractor", "execution", "record", "R1"),
    "supplier": ("supplier", "execution", "record", "R3"),
    "manpower_agency": ("supplier", "execution", "record", "R3"),
    "testing_lab": ("verifier", "verification", "record", "R1"),
    "tpi_agency": ("verifier", "verification", "user", "R2"),
    "commissioning_agent": ("verifier", "verification", "user", "R3"),
    "authority": ("authority", "verification", "record", "R1"),
    "fm_operator": ("operator", "verification", "record", "R3"),
}
R1_TYPES = {t for t, meta in PARTY_CATALOGUE.items() if meta[3] == "R1"}

# Role id -> party types that may hold it. Source: spec 01 section 3.4.2 role
# templates, except the three ids marked proposed, which spec 01 does not have
# yet (the PMC, cost consultant and design-engineer templates). Tenant admin and
# read-only auditor are deliberately absent: a demo persona never gets an
# administrator role (no step-up exists in the demo).
_CONSULTANT = ("lead_consultant", "mep_consultant", "design_subconsultant", "supervision_consultant")
ROLE_TYPES: dict[str, tuple[str, ...]] = {
    "project_director": ("developer", "pmc"),
    "developer_representative": ("developer", "pmc"),
    "project_manager": ("main_contractor",),
    "site_engineer": ("main_contractor",),
    "foreman": ("main_contractor",),
    "planner": ("main_contractor",),
    "quantity_surveyor": ("main_contractor",),
    "qa_qc_engineer": ("main_contractor",),
    "hse_officer": ("main_contractor",),
    "contractor_document_controller": ("main_contractor",),
    "surveyor": ("main_contractor",),
    "storekeeper": ("main_contractor",),
    "timekeeper_hr": ("main_contractor",),
    "resident_engineer": ("supervision_consultant", "lead_consultant"),
    "inspector": ("supervision_consultant",),
    "lead_consultant_design_manager": ("lead_consultant",),
    "consultant_document_controller": _CONSULTANT,
    "cost_consultant_lead": ("cost_consultant",),  # proposed
    "cost_consultant_qs": ("cost_consultant",),  # proposed
    "design_engineer": ("design_subconsultant", "lead_consultant", "mep_consultant"),  # proposed
}

# Roles a persona may hold beside its site role (spec 01 section 3.4.3), by party type.
EXTRA_ROLE_TYPES: dict[str, tuple[str, ...]] = {
    **ROLE_TYPES,
    "tender_employer_representative": ("developer", "pmc"),
    # Consultants run the owner's tenders. A main contractor runs its own subcontract tenders (tender.md section 4.2);
    # spec 01 and the policy catalogue still grant the role to the consultant class only. A PMC is in the developer class.
    "tender_runner": (*(kind for kind, meta in PARTY_CATALOGUE.items() if meta[0] == "consultant"), "main_contractor"),
}

PERSONAS_PER_USER_COMPANY = (2, 4)
SUBMITTAL_STATES = {
    "draft", "submitted", "contractor_check", "returned_incomplete", "in_review",
    "review_a", "review_b", "b_acknowledged", "developer_approval", "review_c",
    "review_d", "closed_approved",
}  # spec 02 section 5.3
PROGRESS_RANGE = (50.0, 60.0)
PCT_TOLERANCE = 0.1

# Collections whose items carry ``id`` and can be named in ``collection:id`` refs.
COLLECTIONS = (
    "work_packages", "milestones", "companies", "personas", "documents",
    "submittals", "rfis", "meetings", "actions", "inspections", "deliveries",
    "tasks", "blockers", "contracts", "payments", "permits", "site_stock", "site_stock_ledger",
)
# collection -> fields holding a company id / persona id / id of another collection.
COMPANY_FIELDS = {
    "work_packages": ["company"], "companies": ["appointed_by"], "personas": ["company"],
    "documents": ["owner_company"],
    "submittals": ["contractor_company", "subcontractor_company", "reviewer_company"],
    "rfis": ["addressed_company"], "deliveries": ["supplier_company", "buyer_company", "holder_company"],
    "site_stock": ["holder_company"],
    "blockers": ["blocked_company", "blocking_company"],
    "permits": ["authority_company"],
}
PERSONA_FIELDS = {
    "rfis": ["raised_by"], "meetings": ["chair"], "actions": ["owner"],
    "inspections": ["requested_by", "inspector"], "tasks": ["assignee"],
    "permits": ["uploaded_by"],
}
LINK_FIELDS = {  # (collection, field) -> target collection
    ("documents", "superseded_by"): "documents",
    ("actions", "origin_meeting"): "meetings",
    ("payments", "contract"): "contracts",
}

EMAIL_RE = re.compile(r"[^\s@\"',;<>()\[\]]+@[^\s@\"',;<>()\[\]]+")
FORBIDDEN_CATEGORIES = {"Cc", "Cf", "Co", "Cs", "Cn"}  # control, format (zero-width, bidi), private, unassigned
HOST_PERSONA_ROLES = {"project_director", "lead_consultant_design_manager"}  # never an administrator role
HOST_CLASSES = {"developer", "consultant"}  # L-043: the host is the project owner or the consultant

# The reference G+10 project (owner instruction L-045) must have a subcontractor for each of these systems.
REFERENCE_SYSTEMS = {"fire", "cctv_security", "hvac", "plumbing", "electrical_boards", "lifts", "facade", "waterproofing"}
CONSULTANT_TYPES = {"lead_consultant", "mep_consultant", "design_subconsultant", "supervision_consultant"}
SUBCONTRACTOR_TYPES = {"nominated_subcontractor", "domestic_subcontractor"}
CONTRACTOR_TYPES = {"main_contractor", *SUBCONTRACTOR_TYPES}

# Document type codes from docs/product/research/uae-staff-and-company-documents.md section 2.
PERSON_DOC_CODES = {
    "P-PASSPORT", "P-RESVISA", "P-EID", "P-WORKPERMIT", "P-EMPCONTRACT", "P-HEALTHINS", "P-MEDFIT", "P-ILOE",
    "P-DRVLIC", "P-INDUCTION", "P-SAFETYTRAIN", "P-DEGREE", "C-SOE", "C-DM-ENG", "C-ADM-ENG", "C-DM-PCC",
    "C-OHS-DM", "C-OSHAD", "C-NEBOSH", "C-IOSH", "C-CRANE", "C-RIGGER", "C-SIGNAL", "C-LIFTSUP", "C-FORKLIFT",
    "C-MEWP", "C-SCAFFOLD", "C-SCAFINSP", "C-ELEC", "C-FIRE", "C-WELDER", "C-FIRSTAID", "C-FIREWARDEN",
    "C-SURVEY", "C-LABTECH", "C-PMP",
}
COMPANY_DOC_CODES = {
    "O-TRADE", "O-MOHRE-EST", "O-CLASS-DM", "O-CLASS-ADM", "O-DCD", "O-UTIL", "O-INS-PROJ", "O-INS-WORKER",
    "O-INS-PI", "O-INS-DECENNIAL", "O-VAT", "O-ISO", "O-PERMIT",
}
# Canonical delay responsibility set (leader ruling): neutral carries a neutral cause, there is no "mixed".
DELAY_RESPONSIBLE = {"owner", "consultant", "main_contractor", "mep_contractor", "subcontractor", "supplier", "authority", "neutral", "unknown"}
NEUTRAL_CAUSES = {"weather", "force_majeure", "other"}
EXPIRED_SHARE = (0.08, 0.12)   # about 10% of documents are expired
EXPIRING_SHARE = (0.12, 0.18)  # about 15% expire within 30 days
EXPIRING_DAYS = 30
FAKE_NUMBER_RE = re.compile(r"^999-[A-Z][A-Z0-9-]*-\d{3,4}$")
EID_RE = re.compile(r"784[-\s]?\d{4}[-\s]?\d{7}[-\s]?\d")  # the real Emirates ID layout
LONG_DIGITS_RE = re.compile(r"\d{9,}")


@dataclass(frozen=True)
class Finding:
    """One rule violation. ``path`` locates it in the merged dataset."""

    rule: str
    path: str
    message: str

    def __str__(self) -> str:
        return f"{self.rule}: {self.path}: {self.message}"


class SeedError(Exception):
    """A file could not be read or parsed (exit status 2)."""


# ---------------------------------------------------------------------------
# YAML subset reader.
#
# Supported: comments, block mappings, block sequences (including a mapping
# opened on the "- " line), flow sequences and flow mappings, double-quoted
# strings (JSON escapes), single-quoted strings, null, booleans, integers and
# decimals, plain strings. Everything else (anchors, tags, multi-line scalars,
# tabs) is refused, so a file that parses here parses identically in a full
# YAML reader. Block text is indented with spaces only.
# ---------------------------------------------------------------------------
_KEY_RE = re.compile(r"^([A-Za-z_][A-Za-z0-9_-]*):(?:\s+(.*))?$")
_INT_RE = re.compile(r"^-?\d+$")
_FLOAT_RE = re.compile(r"^-?\d+\.\d+$")


def _strip_comment(text: str, where: str) -> str:
    """Remove a trailing ``# comment`` that is outside quotes."""
    quote: str | None = None
    i = 0
    while i < len(text):
        ch = text[i]
        if quote:
            if quote == '"' and ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
        elif ch == "#" and (i == 0 or text[i - 1] in " \t"):
            return text[:i].rstrip()
        i += 1
    if quote:
        raise SeedError(f"{where}: unterminated quote")
    return text.rstrip()


def _split_top_level(text: str, where: str) -> list[str]:
    """Split ``a, b, c`` on commas that are outside quotes and brackets."""
    parts: list[str] = []
    depth = 0
    quote: str | None = None
    start = 0
    i = 0
    while i < len(text):
        ch = text[i]
        if quote:
            if quote == '"' and ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
        elif ch in "[{":
            depth += 1
        elif ch in "]}":
            depth -= 1
        elif ch == "," and depth == 0:
            parts.append(text[start:i])
            start = i + 1
        i += 1
    if quote or depth != 0:
        raise SeedError(f"{where}: unbalanced quote or bracket in flow value")
    tail = text[start:]
    if tail.strip() or parts:
        parts.append(tail)
    return [p.strip() for p in parts]


def _parse_scalar(text: str, where: str) -> Any:
    text = text.strip()
    if text.startswith('"'):
        end = _closing_double_quote(text, where)
        if text[end + 1:].strip():
            raise SeedError(f"{where}: text after closing quote")
        try:
            return json.loads(text[: end + 1])
        except json.JSONDecodeError as exc:
            raise SeedError(f"{where}: bad double-quoted string ({exc.msg})") from exc
    if text.startswith("'"):
        if len(text) < 2 or not text.endswith("'"):
            raise SeedError(f"{where}: bad single-quoted string")
        return text[1:-1].replace("''", "'")
    if text in ("null", "~", ""):
        return None
    if text == "true":
        return True
    if text == "false":
        return False
    if _INT_RE.match(text):
        return int(text)
    if _FLOAT_RE.match(text):
        return float(text)
    if text[0] in "&*!|>%@`" or ": " in text or text.endswith(":"):
        raise SeedError(f"{where}: unsupported or ambiguous plain scalar {text!r} (quote it)")
    return text


def _closing_double_quote(text: str, where: str) -> int:
    i = 1
    while i < len(text):
        if text[i] == "\\":
            i += 2
            continue
        if text[i] == '"':
            return i
        i += 1
    raise SeedError(f"{where}: unterminated double quote")


def _parse_inline(text: str, where: str) -> Any:
    text = text.strip()
    if text.startswith("["):
        if not text.endswith("]"):
            raise SeedError(f"{where}: flow sequence not closed")
        return [_parse_inline(p, where) for p in _split_top_level(text[1:-1], where) if p]
    if text.startswith("{"):
        if not text.endswith("}"):
            raise SeedError(f"{where}: flow mapping not closed")
        result: dict[str, Any] = {}
        for part in _split_top_level(text[1:-1], where):
            if not part:
                continue
            match = _KEY_RE.match(part)
            if not match:
                raise SeedError(f"{where}: bad flow mapping entry {part!r}")
            key, value = match.group(1), match.group(2)
            if key in result:
                raise SeedError(f"{where}: duplicate key {key!r}")
            result[key] = _parse_inline(value or "", where)
        return result
    return _parse_scalar(text, where)


def parse_yaml(text: str, source: str = "<string>") -> Any:
    """Parse the YAML subset described above into dicts, lists and scalars."""
    lines: list[list[Any]] = []  # [indent, content, line number]
    for number, raw in enumerate(text.splitlines(), start=1):
        where = f"{source}:{number}"
        if "\t" in raw[: len(raw) - len(raw.lstrip())]:
            raise SeedError(f"{where}: tab indentation is not allowed")
        content = _strip_comment(raw.strip(), where) if raw.strip() else ""
        if not content:
            continue
        lines.append([len(raw) - len(raw.lstrip(" ")), content, number])
    if not lines:
        raise SeedError(f"{source}: empty document")
    value, position = _parse_block(lines, 0, lines[0][0], source)
    if position != len(lines):
        raise SeedError(f"{source}:{lines[position][2]}: unexpected indentation")
    return value


def _parse_block(lines: list[list[Any]], pos: int, indent: int, source: str) -> tuple[Any, int]:
    content = lines[pos][1]
    if content == "-" or content.startswith("- "):
        return _parse_sequence(lines, pos, indent, source)
    return _parse_mapping(lines, pos, indent, source)


def _parse_mapping(lines: list[list[Any]], pos: int, indent: int, source: str) -> tuple[dict, int]:
    result: dict[str, Any] = {}
    while pos < len(lines) and lines[pos][0] == indent:
        _, content, number = lines[pos]
        where = f"{source}:{number}"
        if content == "-" or content.startswith("- "):
            break
        match = _KEY_RE.match(content)
        if not match:
            raise SeedError(f"{where}: expected 'key: value', got {content!r}")
        key, inline = match.group(1), match.group(2)
        if key in result:
            raise SeedError(f"{where}: duplicate key {key!r}")
        pos += 1
        if inline:
            result[key] = _parse_inline(inline, where)
        elif pos < len(lines) and lines[pos][0] > indent:
            result[key], pos = _parse_block(lines, pos, lines[pos][0], source)
        elif pos < len(lines) and lines[pos][0] == indent and lines[pos][1].startswith("- "):
            result[key], pos = _parse_sequence(lines, pos, indent, source)
        else:
            result[key] = None
    if pos < len(lines) and lines[pos][0] > indent:
        raise SeedError(f"{source}:{lines[pos][2]}: unexpected indentation")
    return result, pos


def _parse_sequence(lines: list[list[Any]], pos: int, indent: int, source: str) -> tuple[list, int]:
    result: list[Any] = []
    while pos < len(lines) and lines[pos][0] == indent and (
        lines[pos][1] == "-" or lines[pos][1].startswith("- ")
    ):
        _, content, number = lines[pos]
        where = f"{source}:{number}"
        rest = content[1:].strip()
        if not rest:
            pos += 1
            if pos < len(lines) and lines[pos][0] > indent:
                item, pos = _parse_block(lines, pos, lines[pos][0], source)
            else:
                item = None
        elif _KEY_RE.match(rest) and not rest.startswith(("{", "[", '"', "'")):
            lines[pos] = [indent + 2, rest, number]  # re-read as a mapping one level in
            item, pos = _parse_mapping(lines, pos, indent + 2, source)
        else:
            item = _parse_inline(rest, where)
            pos += 1
        result.append(item)
    return result, pos


# ---------------------------------------------------------------------------
# JSON Schema subset validator (no third-party library is available in CI).
# Unknown keywords are an error so the schema cannot silently stop checking.
# ---------------------------------------------------------------------------
_ANNOTATIONS = {"$schema", "$id", "title", "description", "$comment", "$defs"}
_TYPE_CHECKS = {
    "object": lambda v: isinstance(v, dict),
    "array": lambda v: isinstance(v, list),
    "string": lambda v: isinstance(v, str),
    "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
    "number": lambda v: isinstance(v, (int, float)) and not isinstance(v, bool),
    "boolean": lambda v: isinstance(v, bool),
    "null": lambda v: v is None,
}


def validate_schema(instance: Any, schema: dict, root: dict | None = None, path: str = "$") -> list[Finding]:
    """Validate ``instance`` against the supported JSON Schema subset."""
    root = root if root is not None else schema
    out: list[Finding] = []

    def fail(message: str) -> None:
        out.append(Finding("SCHEMA", path, message))

    if "$ref" in schema:
        ref = schema["$ref"]
        if not ref.startswith("#/$defs/") or ref[8:] not in root.get("$defs", {}):
            fail(f"unresolvable $ref {ref!r}")
            return out
        return validate_schema(instance, root["$defs"][ref[8:]], root, path)

    known = {"type", "enum", "const", "pattern", "minLength", "maxLength", "minimum", "maximum",
             "items", "minItems", "maxItems", "uniqueItems", "properties", "required",
             "additionalProperties"} | _ANNOTATIONS
    for keyword in schema:
        if keyword not in known and not keyword.startswith("x-"):
            fail(f"unsupported schema keyword {keyword!r}")

    if "type" in schema:
        types = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        if not any(_TYPE_CHECKS[t](instance) for t in types):
            fail(f"expected {'/'.join(types)}, got {type(instance).__name__}")
            return out
    if "const" in schema and instance != schema["const"]:
        fail(f"must equal {schema['const']!r}, got {instance!r}")
    if "enum" in schema and instance not in schema["enum"]:
        fail(f"{instance!r} is not one of {schema['enum']}")
    if isinstance(instance, str):
        if len(instance) < schema.get("minLength", 0):
            fail(f"shorter than {schema['minLength']} characters")
        if len(instance) > schema.get("maxLength", 10**9):
            fail(f"longer than {schema['maxLength']} characters")
        if "pattern" in schema and not re.search(schema["pattern"], instance):
            fail(f"{instance!r} does not match {schema['pattern']}")
    if isinstance(instance, (int, float)) and not isinstance(instance, bool):
        if "minimum" in schema and instance < schema["minimum"]:
            fail(f"{instance} is below the minimum {schema['minimum']}")
        if "maximum" in schema and instance > schema["maximum"]:
            fail(f"{instance} is above the maximum {schema['maximum']}")
    if isinstance(instance, list):
        if len(instance) < schema.get("minItems", 0):
            fail(f"fewer than {schema['minItems']} items")
        if len(instance) > schema.get("maxItems", 10**9):
            fail(f"more than {schema['maxItems']} items")
        if schema.get("uniqueItems") and len({json.dumps(i, sort_keys=True) for i in instance}) != len(instance):
            fail("items are not unique")
        if "items" in schema:
            for index, item in enumerate(instance):
                out += validate_schema(item, schema["items"], root, f"{path}[{index}]")
    if isinstance(instance, dict):
        properties = schema.get("properties", {})
        for name in schema.get("required", []):
            if name not in instance:
                fail(f"missing required field {name!r}")
        for name, value in instance.items():
            if name in properties:
                out += validate_schema(value, properties[name], root, f"{path}.{name}")
            elif schema.get("additionalProperties") is False:
                fail(f"unexpected field {name!r}")
    return out


# ---------------------------------------------------------------------------
# Loading
# ---------------------------------------------------------------------------
def load_seed(directory: Path) -> dict[str, Any]:
    """Merge every ``*.yaml`` file in ``directory`` into one document."""
    files = sorted(directory.glob("*.yaml"))
    if not files:
        raise SeedError(f"{directory}: no *.yaml dataset files found")
    merged: dict[str, Any] = {}
    for file in files:
        try:
            part = parse_yaml(file.read_text(encoding="utf-8"), file.name)
        except OSError as exc:
            raise SeedError(f"{file}: {exc}") from exc
        if not isinstance(part, dict):
            raise SeedError(f"{file.name}: top level must be a mapping")
        for key, value in part.items():
            if key in merged:
                raise SeedError(f"{file.name}: top-level key {key!r} is already defined in another file")
            merged[key] = value
    return merged


def load_deny_list(path: Path) -> list[str]:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise SeedError(f"{path}: {exc}") from exc
    names = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.lstrip().startswith("#")]
    if not names:
        raise SeedError(f"{path}: the deny-list is empty")
    return names


def load_schema(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise SeedError(f"{path}: {exc}") from exc


# ---------------------------------------------------------------------------
# Rules. Each takes the merged document (already schema-valid, so the shapes
# can be relied on) and returns findings.
# ---------------------------------------------------------------------------
# ---------------------------------------------------------------------------
# Folding. The deny-list must not be beatable by typography, so every string
# and every deny entry is folded the same way before matching: NFKD (fullwidth
# and compatibility forms become plain letters, accents split off), drop
# combining marks, control and format characters (zero-width spaces, bidi
# controls), case-fold, then map Cyrillic, Greek and other Latin look-alikes to
# Latin. Digit-for-letter leetspeak ("Em4ar") is NOT folded: it would corrupt
# honest text, and the review of every change to the dataset still applies.
# ---------------------------------------------------------------------------
_CONFUSABLES = str.maketrans({
    "а": "a", "в": "b", "е": "e", "ё": "e", "к": "k", "м": "m", "н": "h", "о": "o", "р": "p",
    "с": "c", "т": "t", "у": "y", "х": "x", "і": "i", "ї": "i", "ј": "j", "ѕ": "s", "ԁ": "d",
    "һ": "h", "ԛ": "q", "ԝ": "w", "α": "a", "β": "b", "γ": "y", "ε": "e", "η": "n", "ι": "i",
    "κ": "k", "μ": "u", "ν": "v", "ο": "o", "ρ": "p", "τ": "t", "υ": "u", "χ": "x", "ω": "w",
    "ı": "i", "ɑ": "a", "ɡ": "g", "ø": "o", "ð": "d", "þ": "p",
    "ى": "ي", "ة": "ه",  # Arabic alef maqsura and ta marbuta
})


def fold(text: str) -> str:
    """Fold ``text`` for deny-list matching (see the section comment)."""
    decomposed = unicodedata.normalize("NFKD", text)
    kept = "".join(c for c in decomposed if unicodedata.category(c) not in ("Mn", "Me", "Cc", "Cf"))
    return unicodedata.normalize("NFKC", kept).casefold().translate(_CONFUSABLES)


def _tokens(folded: str) -> list[str]:
    """Words of a folded string, with runs of single letters joined ("e m a a r" or "e.m.a.a.r")."""
    raw = re.sub(r"[\W_]+", " ", folded).split()
    out: list[str] = []
    run = ""
    for token in raw:
        if len(token) == 1:
            run += token
            continue
        if run:
            out.append(run)
            run = ""
        out.append(token)
    if run:
        out.append(run)
    return out


def _walk_strings(value: Any, path: str = "$") -> list[tuple[str, str]]:
    """(path, text) of every string, in document order."""
    found: list[tuple[str, str]] = []

    def visit(item: Any, where: str) -> None:
        if isinstance(item, str):
            found.append((where, item))
        elif isinstance(item, list):
            for i, child in enumerate(item):
                visit(child, f"{where}[{i}]")
        elif isinstance(item, dict):
            for key, child in item.items():
                visit(child, f"{where}.{key}")

    visit(value, path)
    return found


# What a rule says about one text depends on that text alone. The functions marked with this remember
# it, because the unit tests check the same texts hundreds of times, each with one deliberate defect.
_per_text = lru_cache(maxsize=32_768)


def _items(doc: dict, collection: str) -> list[dict]:
    return doc.get(collection) or []


def check_sync(schema: dict) -> list[Finding]:
    defs = schema.get("$defs", {})
    out = []
    pairs = (("party_type", set(PARTY_CATALOGUE)), ("role", set(ROLE_TYPES)))
    for name, expected in pairs:
        actual = set(defs.get(name, {}).get("enum", []))
        if actual != expected:
            out.append(Finding("SYNC", f"$defs.{name}", (
                f"schema enum differs from the checker table: only in schema {sorted(actual - expected)}, "
                f"only in checker {sorted(expected - actual)}")))
    return out


def check_unique(doc: dict) -> list[Finding]:
    out, seen = [], {}

    def visit(value: Any, path: str) -> None:
        if isinstance(value, dict):
            ident = value.get("id")
            if isinstance(ident, str):
                if ident in seen:
                    out.append(Finding("UNIQUE", path, f"id {ident!r} is already used at {seen[ident]}"))
                else:
                    seen[ident] = path
            for key, item in value.items():
                visit(item, f"{path}.{key}")
        elif isinstance(value, list):
            for i, item in enumerate(value):
                visit(item, f"{path}[{i}]")

    visit(doc, "$")
    names: dict[str, str] = {}
    for i, company in enumerate(_items(doc, "companies")):
        key = "".join(_tokens(fold(company["name"])))
        if key in names:
            out.append(Finding("UNIQUE", f"$.companies[{i}].name", f"company name duplicates {names[key]!r} (compared after folding)"))
        names[key] = company["id"]
    codes: dict[str, str] = {}
    for i, company in enumerate(_items(doc, "companies")):
        code = company.get("short_code")
        if code in codes:
            out.append(Finding("UNIQUE", f"$.companies[{i}].short_code", f"short code already belongs to {codes[code]!r}"))
        codes[code] = company["id"]
    emails: dict[str, str] = {}
    for i, persona in enumerate(_items(doc, "personas")):
        email = persona["email"].lower()
        if email in emails:
            out.append(Finding("UNIQUE", f"$.personas[{i}].email", f"email already used by {emails[email]}"))
        emails[email] = persona["id"]
    return out


def check_refs(doc: dict) -> list[Finding]:
    out = []
    ids = {c: {i["id"] for i in _items(doc, c)} for c in COLLECTIONS}
    ids["decisions"] = {d["id"] for d in _prov(doc, "provisional_decisions").get("decisions", [])}  # a blocker can wait on a decision

    def need(path: str, value: str | None, collection: str) -> None:
        if value is not None and value not in ids[collection]:
            out.append(Finding("REF", path, f"{value!r} is not an id in {collection}"))

    for collection, fields in COMPANY_FIELDS.items():
        for i, item in enumerate(_items(doc, collection)):
            for field in fields:
                need(f"$.{collection}[{i}].{field}", item.get(field), "companies")
    for collection, fields in PERSONA_FIELDS.items():
        for i, item in enumerate(_items(doc, collection)):
            for field in fields:
                need(f"$.{collection}[{i}].{field}", item.get(field), "personas")
    for (collection, field), target in LINK_FIELDS.items():
        for i, item in enumerate(_items(doc, collection)):
            need(f"$.{collection}[{i}].{field}", item.get(field), target)
    need("$.project.host_company", doc["project"].get("host_company"), "companies")
    need("$.project.host_persona", doc["project"].get("host_persona"), "personas")
    for i, meeting in enumerate(_items(doc, "meetings")):
        for j, attendee in enumerate(meeting["attendees"]):
            need(f"$.meetings[{i}].attendees[{j}]", attendee, "personas")
    for i, contract in enumerate(_items(doc, "contracts")):
        for j, party in enumerate(contract["parties"]):
            need(f"$.contracts[{i}].parties[{j}]", party, "companies")
        for j, role in enumerate(contract["contract_roles"]):
            need(f"$.contracts[{i}].contract_roles[{j}].company", role["company"], "companies")
    for collection, field in (("tasks", "linked_ref"), ("blockers", "blocked_ref"), ("blockers", "blocking_ref")):
        for i, item in enumerate(_items(doc, collection)):
            target_collection, _, target_id = item[field].partition(":")
            path = f"$.{collection}[{i}].{field}"
            if target_collection not in ids:
                out.append(Finding("REF", path, f"unknown collection {target_collection!r}"))
            else:
                need(path, target_id, target_collection)
    return out


@_per_text
def _email_addresses(text: str) -> tuple[str, ...]:
    return tuple(EMAIL_RE.findall(text))


def check_email(doc: dict) -> list[Finding]:
    out = []
    for path, text in _walk_strings(doc):
        for match in _email_addresses(text):
            domain = match.rsplit("@", 1)[1].lower().rstrip(".")
            if domain != "example.com" and not domain.endswith(".example.com"):
                out.append(Finding("EMAIL", path, f"email address on a non-example.com domain: {match!r}"))
    return out


@_per_text
def _folded_tokens(text: str) -> tuple[str, ...]:
    """Folded words of a dataset string."""
    return tuple(_tokens(fold(text)))


def _compile_deny(entries: list[str]) -> list[tuple[str, bool, tuple[str, ...]]]:
    """Return (label, whole_word_only, folded tokens) per deny-list line.

    A line ``word: Mace`` matches only a whole word (for short names that are also
    ordinary words or surnames). Any other line matches when the folded name occurs
    inside a word (``EmaarProperties``) or, for multi-word names, across consecutive
    words, with spaces and punctuation ignored.
    """
    compiled = []
    for entry in entries:
        whole = entry.lower().startswith("word:")
        label = entry[5:].strip() if whole else entry
        compiled.append((label, whole, _folded_tokens(label)))
    return compiled


def check_deny(doc: dict, names: list[str]) -> list[Finding]:
    compiled = [(label, whole, needle, "".join(needle)) for label, whole, needle in _compile_deny(names)]
    # Every kind of match below needs the joined name inside the joined text, so one search settles most texts.
    any_name = re.compile("|".join(re.escape(joined) for *_, joined in compiled))
    out = []
    for path, text in _walk_strings(doc):
        tokens = _folded_tokens(text)
        squashed = "".join(tokens)
        if not any_name.search(squashed):
            continue
        for label, whole, needle, joined in compiled:
            if joined not in squashed:
                continue
            if whole:
                hit = needle == tokens or any(tokens[i : i + len(needle)] == needle for i in range(len(tokens)))
            elif len(needle) == 1:
                hit = any(joined in token for token in tokens)
            else:
                hit = True
            if hit:
                out.append(Finding("DENY", path, f"contains the real-world name {label!r} (deny-list, after folding)"))
    return out


@_per_text
def _has_forbidden_character(text: str) -> bool:
    return any(c in "<>" or unicodedata.category(c) in FORBIDDEN_CATEGORIES for c in text)


def check_text(doc: dict) -> list[Finding]:
    return [
        Finding("TEXT", path, "contains an angle bracket, control, format (zero-width or bidirectional) or unassigned character")
        for path, text in _walk_strings(doc)
        if _has_forbidden_character(text)
    ]


def _check_opening(doc: dict) -> list[Finding]:
    """Tender design 2.1: the project joins under construction, on the evidence of its main contract."""
    out = []
    project = doc["project"]
    opening = project["opening"]
    kinds = {c["id"]: c["kind"] for c in _items(doc, "contracts")}
    if kinds.get(opening["contract"]) != "main_contract":
        out.append(Finding("STAGE", "$.project.opening.contract", (
            f"{opening['contract']!r} is not the main contract")))
    if not project["start_day"] <= opening["day"] <= 0:
        out.append(Finding("STAGE", "$.project.opening.day", "must fall between start_day and day 0"))
    return out


def _check_host(doc: dict, companies: dict[str, dict]) -> list[Finding]:
    """L-043: the host of the project (and so of the sandbox tenant) is the developer or the consultant."""
    out = []
    project = doc["project"]
    host = companies.get(project["host_company"])
    if host is None:
        return out  # reported by REF
    meta = PARTY_CATALOGUE.get(host["party_type"])
    if meta is None or meta[0] not in HOST_CLASSES:
        out.append(Finding("PARTY", "$.project.host_company", (
            f"the host must be a developer or consultant organisation (L-043), not {host['party_type']!r}")))
    elif host["access_mode"] != "user":
        out.append(Finding("PARTY", "$.project.host_company", "the host must be a company people log in for"))
    persona = next((p for p in _items(doc, "personas") if p["id"] == project["host_persona"]), None)
    if persona is not None:
        if persona["company"] != host["id"]:
            out.append(Finding("PARTY", "$.project.host_persona", "the host persona must belong to the host company"))
        if persona["role"] not in HOST_PERSONA_ROLES:
            out.append(Finding("PARTY", "$.project.host_persona", (
                f"the host persona holds the host-level project role, one of {sorted(HOST_PERSONA_ROLES)} "
                "(tenant administration stays with no persona)")))
    return out


ROLE_GRANTS_FILE = Path(__file__).resolve().parent.parent / "packages" / "policy" / "src" / "generated" / "role-grants.ts"
CONDITION_FIELDS = {"A3": "disciplines", "A4": "locations"}


def role_condition_fields() -> dict[str, frozenset[str]]:
    """The condition fields each role needs, read from the generated permission catalogue."""
    text = ROLE_GRANTS_FILE.read_text(encoding="utf-8")
    found = re.findall(r"^  (\w+): \{$.*?^    abac: \[([^\]]*)\]", text, re.MULTILINE | re.DOTALL)
    if not found:
        raise SeedError(f"{ROLE_GRANTS_FILE}: no role grants found")
    return {role: frozenset(field for code, field in CONDITION_FIELDS.items() if f"'{code}'" in abac) for role, abac in found}


def check_party(doc: dict) -> list[Finding]:
    out = []
    companies = {c["id"]: c for c in _items(doc, "companies")}
    present = {c["party_type"] for c in companies.values()}
    for missing in sorted(R1_TYPES - present):
        out.append(Finding("PARTY", "$.companies", f"no company for the R1 party type {missing!r}"))
    personas_of: dict[str, int] = {cid: 0 for cid in companies}
    for i, company in enumerate(_items(doc, "companies")):
        meta = PARTY_CATALOGUE.get(company["party_type"])
        if meta is None:
            out.append(Finding("PARTY", f"$.companies[{i}].party_type", f"{company['party_type']!r} is not in the party catalogue"))
            continue
        expected_mode = meta[2] if meta[3] == "R1" else "record"
        if company["access_mode"] != expected_mode:
            out.append(Finding("PARTY", f"$.companies[{i}].access_mode", (
                f"{company['party_type']} must be {expected_mode!r} in the demo "
                f"(catalogue: mode {meta[2]!r}, release {meta[3]})")))
        if company["party_type"] == "authority" and "authority_kind" not in company:
            out.append(Finding("PARTY", f"$.companies[{i}]", "an authority needs an authority_kind"))
    needed = role_condition_fields()
    for i, persona in enumerate(_items(doc, "personas")):
        stored = set(persona.get("conditions", {}))
        held = [persona["role"], *persona.get("extra_roles", [])]
        expected = frozenset().union(*(needed.get(role, frozenset()) for role in held))
        if stored != expected:
            out.append(Finding("PARTY", f"$.personas[{i}].conditions", (
                f"roles {held} need exactly {sorted(expected)}, have {sorted(stored)}")))
        company = companies.get(persona["company"])
        if company is None:
            continue  # reported by REF
        personas_of[company["id"]] += 1
        allowed = ROLE_TYPES.get(persona["role"], ())
        if company["party_type"] not in allowed:
            out.append(Finding("PARTY", f"$.personas[{i}].role", (
                f"role {persona['role']!r} is not allowed for party type {company['party_type']!r}")))
        for j, extra in enumerate(persona.get("extra_roles", [])):
            if company["party_type"] not in EXTRA_ROLE_TYPES.get(extra, ()):
                out.append(Finding("PARTY", f"$.personas[{i}].extra_roles[{j}]", (
                    f"role {extra!r} is not allowed for party type {company['party_type']!r}")))
        if company["access_mode"] == "record":
            out.append(Finding("PARTY", f"$.personas[{i}].company", "a record-only company cannot have personas"))
    out += _check_host(doc, companies)
    out += _check_opening(doc)
    low, high = PERSONAS_PER_USER_COMPANY
    for company in companies.values():
        if company["access_mode"] == "user" and not low <= personas_of[company["id"]] <= high:
            out.append(Finding("PARTY", f"$.companies.{company['id']}", (
                f"a user company needs {low} to {high} personas, has {personas_of[company['id']]}")))
    return out


DEMO_STORY_IDS = tuple(f"DS-{number}" for number in range(1, 18))  # r1-build-plan section 6


# What an observer of a scripted attendance step must be allowed to do, by step kind.
OBSERVER_PERMISSIONS = {
    "supervisor_views": "attendance_event:view",
    "headcounts_only": "attendance_headcount:view",
    "one_subcontractor": "attendance_event:view",
    "daily_report_prefill": "dsr:view",
    "revoke_device": "attendance_device:approve",
}


def check_script(doc: dict) -> list[Finding]:
    """Every demo story and scripted observer names who clicks, and that persona's roles permit it."""
    grants, baseline, catalogue = demo_access.role_grants()
    out: list[Finding] = []
    held: dict[str, set[str]] = {}
    for persona in _items(doc, "personas"):
        for role in persona.get("extra_roles", []):
            if role not in grants:
                out.append(Finding("SCRIPT", f"$.personas.{persona['id']}.extra_roles", f"{role} is not a role in spec 01"))
        roles = [persona["role"], *persona.get("extra_roles", [])]
        held[persona["id"]] = set(baseline).union(*(grants.get(role, frozenset()) for role in roles))
    stories = [story["id"] for story in doc.get("demo_stories", [])]
    if sorted(stories) != sorted(DEMO_STORY_IDS):
        out.append(Finding("SCRIPT", "$.demo_stories", "has each of DS-1 to DS-17 exactly once"))
    for story in doc.get("demo_stories", []):
        for index, step in enumerate(story["steps"]):
            path = f"$.demo_stories.{story['id']}.steps[{index}]"
            persona, permission = step["persona"], step["permission"]
            if persona not in held:
                out.append(Finding("SCRIPT", path, f"names the unknown persona {persona}"))
            elif permission not in catalogue:
                out.append(Finding("SCRIPT", path, f"names {permission}, which is not in the permission catalogue"))
            elif permission not in held[persona]:
                out.append(Finding("SCRIPT", path, f"{persona} does not hold {permission}"))
    steps = doc.get("provisional_attendance", {}).get("scenario", {}).get("steps", [])
    for index, step in enumerate(steps):
        permission = OBSERVER_PERMISSIONS.get(step["kind"])
        persona = step["observer"]
        if permission and persona in held and permission not in held[persona]:
            out.append(Finding("SCRIPT", f"$.provisional_attendance.scenario.steps[{index}].observer",
                               f"{persona} does not hold {permission}"))
    return out


def check_story(doc: dict) -> list[Finding]:
    out: list[Finding] = []

    def need(condition: bool, path: str, message: str) -> None:
        if not condition:
            out.append(Finding("STORY", path, message))

    project = doc["project"]
    low, high = PROGRESS_RANGE
    need(low <= project["progress_pct"] <= high, "$.project.progress_pct", f"must be about 55 ({low} to {high})")
    packages = _items(doc, "work_packages")
    need(abs(sum(p["weight"] for p in packages) - 100) < 1e-6, "$.work_packages", "weights must sum to 100")
    for key, label in (("actual_pct", "progress_pct"), ("planned_pct", "planned_pct")):
        total = sum(p["weight"] * p[key] / 100 for p in packages)
        need(abs(total - project[label]) <= PCT_TOLERANCE, f"$.project.{label}",
             f"is {project[label]} but the weighted work packages give {total:.2f}")

    # The story itself must hold these; the wider showcase register (`register_only`) does not count.
    states = {s["status"] for s in _items(doc, "submittals") if not s.get("register_only")}
    need(states == SUBMITTAL_STATES, "$.submittals",
         f"every review state must appear exactly as in spec 02 (missing {sorted(SUBMITTAL_STATES - states)}, extra {sorted(states - SUBMITTAL_STATES)})")
    blocked_b = False
    for i, sub in enumerate(_items(doc, "submittals")):
        path = f"$.submittals[{i}]"
        open_actions = [a for a in sub["comment_actions"] if a["status"] == "open"]
        if sub["status"] == "review_b":
            need(sub["review_code"] == "B", path, "review_b needs review_code B")
            if open_actions and sub["resubmission_blocked"] and not sub.get("register_only"):
                blocked_b = True
        need(sub["resubmission_blocked"] == (sub["status"] == "review_b" and bool(open_actions)), path,
             "resubmission_blocked must be true exactly for a review_b submittal with open comment actions")
        need((sub["status"] == "draft") == (sub["submitted_day"] is None), path, "only a draft has no submitted_day")
    need(blocked_b, "$.submittals", "needs an 'approved with comments' (B) submittal with open actions that block resubmission")

    rfis = _items(doc, "rfis")
    need({"open", "answered", "closed"} <= {r["status"] for r in rfis}, "$.rfis", "needs open, answered and closed RFIs")
    need(any(r["status"] == "open" and r["response_due_day"] < 0 for r in rfis), "$.rfis", "needs an overdue open RFI")
    need(any(r["critical_path"] for r in rfis), "$.rfis", "needs a critical-path RFI")
    for i, rfi in enumerate(rfis):
        need((rfi["status"] == "open") == (rfi["answered_day"] is None), f"$.rfis[{i}]", "answered_day is set exactly when the RFI is not open")

    meetings = _items(doc, "meetings")
    need(any(m["status"] == "held" and m["minutes_status"] == "issued" for m in meetings), "$.meetings", "needs a held meeting with issued minutes")
    # The next weekly meeting is part of the story itself: a calendar coordination meeting does not stand in for it.
    calendar_ids = {m["id"] for m in _prov(doc, "provisional_calendar").get("meetings", [])}
    need(any(m["status"] == "scheduled" and m["scheduled_day"] > 0 and m["id"] not in calendar_ids for m in meetings),
         "$.meetings", "needs an upcoming meeting")
    for i, meeting in enumerate(meetings):
        held = meeting["status"] == "held"
        need(held == (meeting["held_day"] is not None) and (not held or meeting["held_day"] <= 0), f"$.meetings[{i}]", "held_day is set, and not in the future, exactly for a held meeting")
    actions = _items(doc, "actions")
    need(any(a["status"] == "open" and a["due_day"] < 0 for a in actions), "$.actions", "needs an overdue open action")
    need(any(a["status"] == "closed" for a in actions) and sum(a["status"] == "open" for a in actions) >= 3, "$.actions", "needs closed actions and at least 3 open ones")
    for i, action in enumerate(actions):
        need((action["status"] == "closed") == (action["closed_day"] is not None), f"$.actions[{i}]", "closed_day is set exactly for a closed action")

    inspections = _items(doc, "inspections")
    need(any(w["status"] == "scheduled" and (w["scheduled_day"] or 0) > 0 for w in inspections), "$.inspections", "needs a booked (scheduled, upcoming) inspection")
    need(any(w["status"] in ("inspected", "closed") for w in inspections), "$.inspections", "needs a completed inspection")
    for i, w in enumerate(inspections):
        done = w["status"] in ("inspected", "closed")
        need(done == (w["outcome"] is not None), f"$.inspections[{i}]", "outcome is set exactly for a completed inspection")
        need((w["status"] == "submitted") == (w["scheduled_day"] is None), f"$.inspections[{i}]", "only a submitted inspection has no slot")

    deliveries = _items(doc, "deliveries")
    late = [d for d in deliveries if d["status"] == "late"]
    need(len(late) == 1, "$.deliveries", f"needs exactly one late delivery, has {len(late)}")
    for i, d in enumerate(deliveries):
        received = d["status"] in ("received", "rejected")
        need(received == (d["received_day"] is not None), f"$.deliveries[{i}]", "received_day is set exactly for a received or rejected delivery")
        if d["status"] == "late":
            need(d["expected_day"] < 0, f"$.deliveries[{i}]", "a late delivery must be past its expected day")

    milestones = _items(doc, "milestones")
    slipping = [m for m in milestones if m["status"] == "slipping"]
    need(len(slipping) == 1, "$.milestones", f"needs exactly one slipping milestone, has {len(slipping)}")
    for i, m in enumerate(milestones):
        path = f"$.milestones[{i}]"
        if m["status"] == "achieved":
            need(m["actual_day"] is not None and m["actual_day"] <= 0, path, "an achieved milestone has a past actual_day")
        else:
            need(m["actual_day"] is None, path, "only an achieved milestone has an actual_day")
        need((m["forecast_day"] > m["baseline_day"]) == (m["status"] == "slipping"), path, "forecast is later than baseline exactly for the slipping milestone")
    handover = [m for m in milestones if m["baseline_day"] == project["handover_day"]]
    need(len(handover) == 1 and project["handover_day"] > 0, "$.milestones", "needs one milestone on the project's future handover_day")

    companies = {c["id"]: c for c in _items(doc, "companies")}
    cross = [b for b in _items(doc, "blockers") if b["status"] == "open" and b["blocked_company"] != b["blocking_company"]]
    need(bool(cross), "$.blockers", "needs an open blocker between two different companies")
    for i, b in enumerate(_items(doc, "blockers")):
        need(b["blocked_company"] != b["blocking_company"], f"$.blockers[{i}]", "a blocker must cross companies")
    need(any(companies.get(b["blocked_company"], {}).get("party_type") == "nominated_subcontractor" for b in cross), "$.blockers", "needs an open blocker that holds up the nominated subcontractor (the ceiling-blocks-CCTV story)")
    need(len(_items(doc, "tasks")) >= 10, "$.tasks", "needs at least 10 tasks")
    need(any(d["kind"] == "drawing" for d in _items(doc, "documents")) and any(d["kind"] == "specification" for d in _items(doc, "documents")), "$.documents", "needs drawings and specifications")
    need(any(d["status"] == "archived" and d.get("superseded_by") for d in _items(doc, "documents")), "$.documents", "needs a superseded drawing revision")
    return out


def check_money(doc: dict) -> list[Finding]:
    """L-039: a subcontract's or supplier's money is visible only to its two parties."""
    out = []
    companies = {c["id"]: c for c in _items(doc, "companies")}
    restricted = {"nominated_subcontract", "domestic_subcontract", "supply_order"}
    guarded_types = {"pmc", "cost_consultant", "lead_consultant", "design_subconsultant", "supervision_consultant", "developer", "authority"}
    for i, contract in enumerate(_items(doc, "contracts")):
        parties = set(contract["parties"])
        if contract["kind"] in restricted:
            for j, role in enumerate(contract["contract_roles"]):
                company = role["company"]
                out.append(Finding("MONEY", f"$.contracts[{i}].contract_roles[{j}]", (
                    f"{contract['kind']} {contract['id']} must be visible to its two parties only, "
                    f"but grants {role['role']!r} to {company!r}")))
            for party in parties:
                if companies.get(party, {}).get("party_type") in guarded_types:
                    out.append(Finding("MONEY", f"$.contracts[{i}].parties", f"party {party!r} (a client-side or consultant type) cannot be a party to a {contract['kind']}"))
        if contract["kind"] == "main_contract":
            types = {companies.get(p, {}).get("party_type") for p in parties}
            if types != {"developer", "main_contractor"}:
                out.append(Finding("MONEY", f"$.contracts[{i}].parties", "the main contract is between the developer and the main contractor"))
    return out + _check_claim_amounts(doc)


# "6.6 million", "AED 640k" or "Dh 4.3m". A bare m or k needs a currency before it, so that metres do not match.
_NUMBER = r"(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?"  # 6600, 6,600 or 6.6
SCALED_AMOUNT = re.compile(
    rf"(?:(?:AED|Dhs?)\.?\s*(?P<short>{_NUMBER})\s?(?P<letter>[mk])(?![\w.]?\w)"
    rf"|(?<![\d.,])(?P<number>{_NUMBER})\s*(?P<word>million|mn|thousand)\b)",
    re.IGNORECASE,
)
SCALES = {"m": 1_000_000, "mn": 1_000_000, "million": 1_000_000, "k": 1_000, "thousand": 1_000}


@_per_text
def _scaled_amounts(text: str) -> tuple[tuple[float, float], ...]:
    """(value, half of the last written digit) for every amount written with a scale."""
    out = []
    for match in SCALED_AMOUNT.finditer(text):
        number = (match["short"] or match["number"]).replace(",", "")
        scale = SCALES[(match["letter"] or match["word"]).lower()]
        decimals = len(number.partition(".")[2])
        out.append((float(number) * scale, 0.5 * scale / 10 ** decimals))
    return tuple(out)


def _check_claim_amounts(doc: dict) -> list[Finding]:
    """L-062: only the contractor that raised a claim sees its amount, so no story text repeats one."""
    amounts = {p["amount_aed"] for p in _items(doc, "payments") if p["amount_aed"]}
    if not amounts:
        return []
    forms = "|".join(sorted({re.escape(form) for amount in amounts for form in (str(amount), f"{amount:,}")}))
    written_out = re.compile(rf"(?<![\d,])(?:{forms})(?![\d,])")
    return [
        Finding("MONEY", path, "repeats a payment claim amount, which only the contractor that raised it may see")
        for path, text in _walk_strings(doc)
        if written_out.search(text)
        or any(abs(amount - value) < half for value, half in _scaled_amounts(text) for amount in amounts)
    ]


# ---------------------------------------------------------------------------
# Reference project, identifiers and the provisional sections.
# ---------------------------------------------------------------------------
def _prov(doc: dict, key: str) -> dict:
    return doc.get(key) or {}


def check_responsibility(doc: dict) -> list[Finding]:
    """U-39: rows point at real packages, parties and seats, and the seeded blockers agree with them."""
    base = "$.provisional_responsibility"
    section = _prov(doc, "provisional_responsibility")
    if not section:
        return [Finding("PROV-RESPONSIBILITY", base, "the demo needs the responsibility rows")]
    out: list[Finding] = []
    packages = {p["id"] for p in _items(doc, "work_packages")}
    companies = {c["id"] for c in _items(doc, "companies")}
    seats = {p["id"]: p["company"] for p in _prov(doc, "provisional_organisation").get("positions", [])}
    holders: dict[tuple[str, str], str] = {}
    for i, row in enumerate(section["rows"]):
        path = f"{base}.rows[{i}]"
        for field, known in (("work_package", packages), ("organisation", companies)):
            if row[field] not in known:
                out.append(Finding("PROV-RESPONSIBILITY", f"{path}.{field}", f"unknown {row[field]}"))
        if row["seat"] is not None and seats.get(row["seat"]) != row["organisation"]:
            out.append(Finding("PROV-RESPONSIBILITY", f"{path}.seat", f"{row['seat']} is not a seat of {row['organisation']}"))
        if row["status"] != "active":
            continue
        scope = (row["kind"], row["work_package"])
        if scope in holders:
            out.append(Finding("PROV-RESPONSIBILITY", path, "one active row per kind and work package"))
        holders[scope] = row["organisation"]
    for i, blocker in enumerate(_items(doc, "blockers")):
        collection, _, target = blocker["blocking_ref"].partition(":")
        holder = holders.get(("blocker_holder", target)) if collection == "work_packages" else None
        if holder and blocker["blocking_company"] != holder:
            out.append(Finding("PROV-RESPONSIBILITY", f"$.blockers[{i}].blocking_company", f"the matrix gives {target} to {holder}"))
    return out


EMERGENCY_KINDS = ("fire", "injury", "collapse", "utility_strike", "security")
UAE_PUBLIC_NUMBERS = {"uae_police": "999", "uae_ambulance": "998", "uae_civil_defence": "997"}
FICTIONAL_PHONE_RE = re.compile(r"\+971 00 000 \d{4}")
# A run of digits with any of the usual separators, in any script (\d and \s are Unicode-aware).
PHONE_RUN_RE = re.compile(r"\+?\(?\d[\d\s().\-\u2010-\u2015/]{5,}\d")
DIGIT_GROUP_RE = re.compile(r"(?<!\d)(?=\+|\d)")


def _could_ring(text: str) -> bool:
    """True when text holds anything that could be dialled, other than the fictional +971 00 form.

    Separators are dropped and every digit group is tried as a start, so a number after a room or gate number is seen.
    """
    for run in PHONE_RUN_RE.findall(unicodedata.normalize("NFKC", text)):
        for start in DIGIT_GROUP_RE.finditer(run):
            part = run[start.start():]
            digits = "".join(str(unicodedata.digit(c)) for c in part if c.isdigit())
            if part.startswith("+") or digits.startswith("00"):
                national = digits if part.startswith("+") else digits[2:]
                if len(national) >= 8 and not national.startswith("97100"):
                    return True
            elif re.fullmatch(r"971[1-9]\d{7,}|0[2-79]\d{7,}", digits):
                return True
    return False


def check_emergency(doc: dict) -> list[Finding]:
    """U-86: the five call lists, and no number in the seed that could ring a real person."""
    base = "$.provisional_emergency"
    out: list[Finding] = [
        Finding("PROV-EMERGENCY", path, "a number that could ring; use +971 00 000 NNNN")
        for path, text in _walk_strings(doc)
        if _could_ring(text)
    ]
    section = _prov(doc, "provisional_emergency")
    if not section:
        return [*out, Finding("PROV-EMERGENCY", base, "the demo needs the emergency contact tree")]

    def bad(path: str, message: str) -> None:
        out.append(Finding("PROV-EMERGENCY", f"{base}.{path}", message))

    public = {row["code"]: row["phone"] for row in section["public_numbers"]}
    if public != UAE_PUBLIC_NUMBERS or len(section["public_numbers"]) != len(UAE_PUBLIC_NUMBERS):
        bad("public_numbers", "the public numbers are police 999, ambulance 998 and civil defence 997, once each")
    externals = {row["id"]: row for row in section["external_contacts"]}
    for i, row in enumerate(section["external_contacts"]):
        path = f"external_contacts[{i}]"
        if ("public_number_code" in row) == ("phone" in row):
            bad(path, "has either a public number code or its own phone")
        elif "public_number_code" in row and row["public_number_code"] not in UAE_PUBLIC_NUMBERS:
            bad(path, "names an unknown public number")
        elif "phone" in row:
            if not FICTIONAL_PHONE_RE.fullmatch(row["phone"]):
                bad(f"{path}.phone", "must have the form +971 00 000 NNNN")
            if "verification" not in row:
                bad(path, "a phone needs a verification state")
        if row.get("verification") == "verified" and not ("source_url" in row and "source_checked_on" in row):
            bad(path, "a verified number needs its source and check day")
    seats = {p["id"]: p["company"] for p in _prov(doc, "provisional_organisation").get("positions", [])}
    companies = {c["id"] for c in _items(doc, "companies")}
    bilingual = [("plan", section["plan"]), *((f"external_contacts[{i}]", row) for i, row in enumerate(section["external_contacts"])),
                 *((f"entries[{i}]", row) for i, row in enumerate(section["entries"]))]
    for path, row in bilingual:  # the poster is printed in both languages
        for field in ("site_address", "site_gate_note", "label", "address", "role_label", "instruction"):
            if (field in row) != (f"{field}_ar" in row):
                bad(path, f"{field} and {field}_ar come together")
    needed = {"position": {"role_label", "position", "phone", "phone_basis"},
              "named_contact": {"role_label", "employer", "contact_name", "phone", "phone_basis"},
              "external": {"external"}}
    kind_fields = set().union(*needed.values())
    orders: set[tuple[str, int]] = set()
    for i, entry in enumerate(section["entries"]):
        path = f"entries[{i}]"
        if kind_fields & entry.keys() != needed[entry["entry_kind"]]:
            bad(path, f"a {entry['entry_kind']} entry has exactly {sorted(needed[entry['entry_kind']])}")
            continue
        if "phone" in entry and not FICTIONAL_PHONE_RE.fullmatch(entry["phone"]):
            bad(f"{path}.phone", "must have the form +971 00 000 NNNN")
        if "employer" in entry and entry["employer"] not in companies:
            bad(f"{path}.employer", "is not a company of the seed")
        if "external" in entry and entry["external"] not in externals:
            bad(f"{path}.external", "unknown external contact")
        if "position" in entry and seats.get(entry["position"]) != "gc-ironbark":
            bad(f"{path}.position", "must be a seat of the main contractor")
        order = (entry["emergency_kind"], entry["call_order"])
        if order in orders:
            bad(f"{path}.call_order", "is unique within a list")
        orders.add(order)
    if {kind for kind, _ in orders} != set(EMERGENCY_KINDS):
        bad("entries", f"has each of the lists {', '.join(EMERGENCY_KINDS)}")
    return out


def _provisional_collection(doc: dict, name: str) -> list[dict] | None:
    """Find a collection by name at the top level or inside a ``provisional_*`` section."""
    if isinstance(doc.get(name), list):
        return doc[name]
    for key, value in doc.items():
        if key.startswith("provisional_") and isinstance(value, dict) and isinstance(value.get(name), list):
            return value[name]
    return None


def check_reference_set(doc: dict) -> list[Finding]:
    """L-045: the G+10 reference project has the full party set, with every system covered."""
    out = []
    companies = list(_items(doc, "companies"))
    by_id = {c["id"]: c for c in companies}

    if not any(c["party_type"] == "lead_consultant" for c in companies):
        out.append(Finding("PARTY", "$.companies", "the reference project needs a main consultant"))
    mep_consultants = [c for c in companies if c["party_type"] == "mep_consultant"]
    if not mep_consultants:
        out.append(Finding("PARTY", "$.companies", "the reference project needs an MEP consultant (party type mep_consultant)"))
    for company in mep_consultants:
        if by_id.get(company.get("appointed_by", ""), {}).get("party_type") != "developer":
            out.append(Finding("PARTY", "$.companies", f"the owner appoints the MEP consultant directly (L-045): {company['id']}"))
    direct = [c for c in companies if c["party_type"] == "main_contractor" and by_id.get(c.get("appointed_by", ""), {}).get("party_type") == "developer"]
    if len(direct) < 2 or not any(c.get("specialism") == "mep" for c in direct):
        out.append(Finding("PARTY", "$.companies", "the main contractor and the MEP contractor must both be appointed directly by the owner"))
    covered = {c["system"] for c in companies if c["party_type"] in SUBCONTRACTOR_TYPES and "system" in c}
    for missing in sorted(REFERENCE_SYSTEMS - covered):
        out.append(Finding("PARTY", "$.companies", f"no subcontractor for the system {missing!r}"))
    for i, company in enumerate(companies):
        if "system" in company and company["party_type"] not in SUBCONTRACTOR_TYPES:
            out.append(Finding("PARTY", f"$.companies[{i}].system", "only a subcontractor has a system"))
        if company["party_type"] in SUBCONTRACTOR_TYPES:
            appointer = by_id.get(company.get("appointed_by", ""), {})
            allowed = {"main_contractor"} | ({"developer"} if company["party_type"] == "nominated_subcontractor" else set())
            if appointer.get("party_type") not in allowed:
                out.append(Finding("PARTY", f"$.companies[{i}].appointed_by", (
                    f"a {company['party_type']} is appointed by a main contractor"
                    + (" or nominated by the developer" if company["party_type"] == "nominated_subcontractor" else ""))))
    return out


def check_ident(doc: dict) -> list[Finding]:
    """No identifier may look real: the demo is public and the data is invented."""
    out = []
    for path, text in _walk_strings(doc):
        if EID_RE.search(text):
            out.append(Finding("IDENT", path, "looks like an Emirates ID (784-...); use a 999- number"))
        if LONG_DIGITS_RE.search(text):
            out.append(Finding("IDENT", path, "contains a run of 9 or more digits"))
    numbered = (("provisional_staff_documents", "staff_documents", "number"), ("provisional_staff_documents", "company_documents", "number"),
                ("provisional_approvals", "approvals", "reference"), ("provisional_approvals", "authority_inspections", "authority_officer_ref"),
                ("provisional_approved_sets", "sets", "authority_reference"))
    for section, collection, field in numbered:
        for i, item in enumerate(_prov(doc, section).get(collection, [])):
            if not FAKE_NUMBER_RE.match(item[field]):
                out.append(Finding("IDENT", f"$.{section}.{collection}[{i}].{field}", f"{item[field]!r} must look like 999-CODE-0000"))
    return out


class _Ids:
    """Id sets of the provisional collections, for reference checks."""

    def __init__(self, doc: dict) -> None:
        org, docs, appr = _prov(doc, "provisional_organisation"), _prov(doc, "provisional_staff_documents"), _prov(doc, "provisional_approvals")
        var = _prov(doc, "provisional_variations")
        self.companies = {c["id"] for c in _items(doc, "companies")}
        self.personas = {p["id"] for p in _items(doc, "personas")}
        self.positions = {p["id"] for p in org.get("positions", [])}
        self.workers = {w["id"] for w in org.get("workers", [])}
        self.staff_docs = {d["id"] for d in docs.get("staff_documents", [])}
        self.approvals = {a["id"] for a in appr.get("approvals", [])}
        self.permits = {p["id"] for p in _items(doc, "permits")}
        self.documents = {d["id"] for d in _items(doc, "documents")}
        self.contracts = {c["id"] for c in _items(doc, "contracts")}
        self.variations = {v["id"] for v in var.get("variations", [])}
        self.collections = {c: {i["id"] for i in _items(doc, c)} for c in COLLECTIONS}
        self.collections["sample_checks"] = {c["id"] for c in _prov(doc, "provisional_material_samples").get("checks", [])}


def check_prov_refs(doc: dict) -> list[Finding]:
    """Every reference inside the provisional sections resolves (reported as REF)."""
    out: list[Finding] = []
    ids = _Ids(doc)

    def need(path: str, value: str | None, valid: set[str], what: str) -> None:
        if value is not None and value not in valid:
            out.append(Finding("REF", path, f"{value!r} is not an id in {what}"))

    org = _prov(doc, "provisional_organisation")
    for i, p in enumerate(org.get("positions", [])):
        base = f"$.provisional_organisation.positions[{i}]"
        need(f"{base}.company", p["company"], ids.companies, "companies")
        need(f"{base}.persona", p["persona"], ids.personas, "personas")
        need(f"{base}.reports_to", p["reports_to"], ids.positions, "positions")
    for i, w in enumerate(org.get("workers", [])):
        need(f"$.provisional_organisation.workers[{i}].company", w["company"], ids.companies, "companies")
    docs = _prov(doc, "provisional_staff_documents")
    for i, d in enumerate(docs.get("staff_documents", [])):
        base = f"$.provisional_staff_documents.staff_documents[{i}]"
        need(f"{base}.holder", d["holder"], ids.positions | ids.workers, "positions or workers")
        need(f"{base}.company", d["company"], ids.companies, "companies")
    for i, d in enumerate(docs.get("company_documents", [])):
        need(f"$.provisional_staff_documents.company_documents[{i}].company", d["company"], ids.companies, "companies")
    for i, c in enumerate(docs.get("pro_cases", [])):
        base = f"$.provisional_staff_documents.pro_cases[{i}]"
        need(f"{base}.company", c["company"], ids.companies, "companies")
        need(f"{base}.document", c["document"], ids.staff_docs, "staff documents")
        need(f"{base}.shared_by", c["shared_by"], ids.personas, "personas")
    appr = _prov(doc, "provisional_approvals")
    for i, a in enumerate(appr.get("approvals", [])):
        base = f"$.provisional_approvals.approvals[{i}]"
        need(f"{base}.authority_company", a["authority_company"], ids.companies, "companies")
        need(f"{base}.applicant_company", a["applicant_company"], ids.companies, "companies")
        need(f"{base}.permit", a["permit"], ids.permits, "permits")
        need(f"{base}.uploaded_by", a["uploaded_by"], ids.personas, "personas")
        for j, ref in enumerate(a["prerequisites"]):
            need(f"{base}.prerequisites[{j}]", ref, ids.approvals, "approvals")
        for j, ref in enumerate(a["stamped_by"]):
            need(f"{base}.stamped_by[{j}]", ref, ids.personas, "personas")
    for i, a in enumerate(appr.get("authority_inspections", [])):
        base = f"$.provisional_approvals.authority_inspections[{i}]"
        need(f"{base}.approval", a["approval"], ids.approvals, "approvals")
        need(f"{base}.authority_company", a["authority_company"], ids.companies, "companies")
        for field in ("requested_by", "uploaded_by"):
            need(f"{base}.{field}", a[field], ids.personas, "personas")
        for j, ref in enumerate(a["attended_by"]):
            need(f"{base}.attended_by[{j}]", ref, ids.personas, "personas")
        for j, comment in enumerate(a["comments"]):
            need(f"{base}.comments[{j}].owner", comment["owner"], ids.personas, "personas")
    tender = _prov(doc, "provisional_tender").get("tender")
    if tender:
        base = "$.provisional_tender.tender"
        need(f"{base}.run_by_company", tender["run_by_company"], ids.companies, "companies")
        for j, ref in enumerate(tender["baseline_documents"]):
            need(f"{base}.baseline_documents[{j}]", ref, ids.documents, "documents")
        for j, b in enumerate(tender["bidders"]):
            need(f"{base}.bidders[{j}].company", b["company"], ids.companies, "companies")
        need(f"{base}.recommendation.recommended_by", tender["recommendation"]["recommended_by"], ids.personas, "personas")
        need(f"{base}.owner_decision.decided_by", tender["owner_decision"]["decided_by"], ids.personas, "personas")
        need(f"{base}.award.company", tender["award"]["company"], ids.companies, "companies")
        need(f"{base}.award.contract", tender["award"]["contract"], ids.contracts, "contracts")
    var = _prov(doc, "provisional_variations")
    for i, v in enumerate(var.get("variations", [])):
        base = f"$.provisional_variations.variations[{i}]"
        need(f"{base}.contract", v["contract"], ids.contracts, "contracts")
        for field in ("raised_by", "decided_by"):
            need(f"{base}.{field}", v[field], ids.personas, "personas")
        if v["related"]:
            collection, _, target = v["related"].partition(":")
            need(f"{base}.related", target, ids.collections.get(collection, set()), collection)
    for i, c in enumerate(var.get("variation_commercial", [])):
        need(f"$.provisional_variations.variation_commercial[{i}].variation", c["variation"], ids.variations, "variations")
        need(f"$.provisional_variations.variation_commercial[{i}].contract", c["contract"], ids.contracts, "contracts")
    for i, e in enumerate(var.get("eot_claims", [])):
        need(f"$.provisional_variations.eot_claims[{i}].variation", e["variation"], ids.variations, "variations")
    for i, d in enumerate(var.get("deviations", [])):
        base = f"$.provisional_variations.deviations[{i}]"
        collection, _, target = d["source"].partition(":")
        need(f"{base}.source", target, ids.collections.get(collection, set()), collection)
        for field in ("raised_by", "reviewed_by"):
            need(f"{base}.{field}", d[field], ids.personas, "personas")
    for i, q in enumerate(_prov(doc, "provisional_assistant").get("questions", [])):
        need(f"$.provisional_assistant.questions[{i}].asker", q["asker"], ids.personas, "personas")
    for i, t in enumerate(_prov(doc, "provisional_calendar").get("open_tenders", [])):
        base = f"$.provisional_calendar.open_tenders[{i}]"
        need(f"{base}.employer_company", t["employer_company"], ids.companies, "companies")
        need(f"{base}.run_by_company", t["run_by_company"], ids.companies, "companies")
        need(f"{base}.runner", t["runner"], ids.personas, "personas")
        need(f"{base}.parent_contract", t["parent_contract"], ids.contracts, "contracts")
    return out


def check_prov_names(doc: dict) -> list[Finding]:
    """A person appears once: sign-in personas, unlinked positions and workers never share a name."""
    out, seen = [], {}
    people = [(f"$.personas[{i}].name", p["name"]) for i, p in enumerate(_items(doc, "personas"))]
    org = _prov(doc, "provisional_organisation")
    people += [(f"$.provisional_organisation.positions[{i}].person", p["person"]) for i, p in enumerate(org.get("positions", [])) if not p["persona"]]
    people += [(f"$.provisional_organisation.workers[{i}].person", w["person"]) for i, w in enumerate(org.get("workers", []))]
    entries = _prov(doc, "provisional_emergency").get("entries", [])
    people += [(f"$.provisional_emergency.entries[{i}].contact_name", e["contact_name"]) for i, e in enumerate(entries) if "contact_name" in e]
    for path, name in people:
        key = "".join(_tokens(fold(name)))
        if key in seen:
            out.append(Finding("UNIQUE", path, f"person name already used at {seen[key]}"))
        seen[key] = path
    return out


def check_prov_org(doc: dict) -> list[Finding]:
    out: list[Finding] = []
    org = _prov(doc, "provisional_organisation")
    positions, workers = org.get("positions", []), org.get("workers", [])
    personas = {p["id"]: p for p in _items(doc, "personas")}
    companies = {c["id"]: c for c in _items(doc, "companies")}
    if not 55 <= len(positions) <= 70:
        out.append(Finding("PROV-ORG", "$.provisional_organisation.positions", f"about 60 key positions are expected, found {len(positions)}"))
    if not 35 <= len(workers) <= 45:
        out.append(Finding("PROV-ORG", "$.provisional_organisation.workers", f"about 40 worker records are expected, found {len(workers)}"))
    by_id = {p["id"]: p for p in positions}
    linked: dict[str, str] = {}
    for i, pos in enumerate(positions):
        path = f"$.provisional_organisation.positions[{i}]"
        company = companies.get(pos["company"])
        # The main contractor keeps the positions of its record-only subcontractors (L-061).
        if company and company["access_mode"] != "user" and company["party_type"] not in SUBCONTRACTOR_TYPES:
            out.append(Finding("PROV-ORG", f"{path}.company", "a record-only company has no organisation chart"))
        if pos["persona"]:
            persona = personas.get(pos["persona"])
            if persona and (persona["company"] != pos["company"] or persona["name"] != pos["person"]):
                out.append(Finding("PROV-ORG", f"{path}.persona", "the persona must be the same person, in the same company"))
            if pos["persona"] in linked:
                out.append(Finding("PROV-ORG", f"{path}.persona", f"persona already on position {linked[pos['persona']]}"))
            linked[pos["persona"]] = pos["id"]
        parent = by_id.get(pos["reports_to"]) if pos["reports_to"] else None
        if pos["reports_to"] and parent and parent["company"] != pos["company"]:
            out.append(Finding("PROV-ORG", f"{path}.reports_to", "a position reports to someone in the same company"))
        hops, cursor = 0, pos
        while cursor and cursor["reports_to"] and hops < 50:
            cursor, hops = by_id.get(cursor["reports_to"]), hops + 1
        if hops >= 50:
            out.append(Finding("PROV-ORG", f"{path}.reports_to", "reporting lines contain a cycle"))
    for missing in sorted(set(personas) - set(linked)):
        out.append(Finding("PROV-ORG", f"$.personas.{missing}", "every sign-in persona is a position on the organisation chart"))
    roots: dict[str, int] = {}
    for pos in positions:
        if not pos["reports_to"]:
            roots[pos["company"]] = roots.get(pos["company"], 0) + 1
    for cid, company in companies.items():
        if company["access_mode"] != "user":
            continue
        if not any(p["company"] == cid for p in positions):
            out.append(Finding("PROV-ORG", f"$.companies.{cid}", "a user company needs key positions on the chart"))
        elif roots.get(cid, 0) != 1:
            out.append(Finding("PROV-ORG", f"$.companies.{cid}", f"needs exactly one top position, has {roots.get(cid, 0)}"))
    for i, worker in enumerate(workers):
        company = companies.get(worker["company"])
        if company and company["party_type"] not in CONTRACTOR_TYPES:
            out.append(Finding("PROV-ORG", f"$.provisional_organisation.workers[{i}].company", "workers belong to a contractor or subcontractor"))
    return out


def _compliance(expiry_day: int) -> str:
    return "expired" if expiry_day < 0 else ("expiring_30" if expiry_day <= EXPIRING_DAYS else "valid")


def _check_spread(items: list[dict], label: str) -> list[Finding]:
    out = []
    if not items:
        return [Finding("PROV-DOCS", label, "no documents")]
    total = len(items)
    expired = sum(i["compliance"] == "expired" for i in items) / total
    expiring = sum(i["compliance"] == "expiring_30" for i in items) / total
    if not EXPIRED_SHARE[0] <= expired <= EXPIRED_SHARE[1]:
        out.append(Finding("PROV-DOCS", label, f"about 10% of documents should be expired, {expired:.1%} are"))
    if not EXPIRING_SHARE[0] <= expiring <= EXPIRING_SHARE[1]:
        out.append(Finding("PROV-DOCS", label, f"about 15% of documents should expire within {EXPIRING_DAYS} days, {expiring:.1%} do"))
    return out


def check_prov_docs(doc: dict) -> list[Finding]:
    out: list[Finding] = []
    section = _prov(doc, "provisional_staff_documents")
    org = _prov(doc, "provisional_organisation")
    holders = {p["id"]: p["company"] for p in org.get("positions", [])} | {w["id"]: w["company"] for w in org.get("workers", [])}
    companies = {c["id"]: c for c in _items(doc, "companies")}
    staff, firm = section.get("staff_documents", []), section.get("company_documents", [])
    numbers: dict[str, str] = {}
    for kind, items, codes in (("staff_documents", staff, PERSON_DOC_CODES), ("company_documents", firm, COMPANY_DOC_CODES)):
        for i, d in enumerate(items):
            path = f"$.provisional_staff_documents.{kind}[{i}]"
            if d["type"] not in codes:
                out.append(Finding("PROV-DOCS", f"{path}.type", f"{d['type']!r} is not a document code from the staff-documents research"))
            if d["compliance"] != _compliance(d["expiry_day"]):
                out.append(Finding("PROV-DOCS", f"{path}.compliance", f"{d['compliance']!r} does not match expiry_day {d['expiry_day']}"))
            if d["number"] in numbers:
                out.append(Finding("PROV-DOCS", f"{path}.number", f"number already used at {numbers[d['number']]}"))
            numbers[d["number"]] = path
    for i, d in enumerate(staff):
        if holders.get(d["holder"]) not in (None, d["company"]):
            out.append(Finding("PROV-DOCS", f"$.provisional_staff_documents.staff_documents[{i}].company", "a document belongs to the holder's employer"))
    for kind, items in (("staff_documents", staff), ("company_documents", firm)):
        for i, d in enumerate(items):
            if d.get("visibility") != "employer_only":
                out.append(Finding("PROV-DOCS", f"$.provisional_staff_documents.{kind}[{i}].visibility", "documents are visible to the employing company only (L-046)"))
    out += _check_spread(staff, "$.provisional_staff_documents.staff_documents")
    out += _check_spread(firm, "$.provisional_staff_documents.company_documents")
    for cid, company in companies.items():
        if company["access_mode"] == "user" and company["party_type"] != "authority":
            if not any(d["company"] == cid and d["type"] == "O-TRADE" for d in firm):
                out.append(Finding("PROV-DOCS", f"$.companies.{cid}", "every user company has a trade licence record"))
    docs_by_id = {d["id"]: d for d in staff}
    cases = section.get("pro_cases", [])
    if not any(c["status"] == "in_progress" for c in cases):
        out.append(Finding("PROV-DOCS", "$.provisional_staff_documents.pro_cases", "needs one PRO case in progress"))
    for i, case in enumerate(cases):
        path = f"$.provisional_staff_documents.pro_cases[{i}]"
        target = docs_by_id.get(case["document"])
        if target is None:
            continue  # reported by REF
        if target["company"] != case["company"]:
            out.append(Finding("PROV-DOCS", f"{path}.document", "a PRO case is for a document of the same company"))
        if target["compliance"] == "valid":
            out.append(Finding("PROV-DOCS", f"{path}.document", "a PRO case is for a document that is expiring or expired"))
        persona = next((p for p in _items(doc, "personas") if p["id"] == case["shared_by"]), None)
        if persona and persona["company"] != case["company"]:
            out.append(Finding("PROV-DOCS", f"{path}.shared_by", "shared by someone in the same company"))
        order = {"done": 0, "in_progress": 1, "pending": 2}
        ranks = [order[s["status"]] for s in case["steps"]]
        if ranks != sorted(ranks):
            out.append(Finding("PROV-DOCS", f"{path}.steps", "steps run in order: done, then in_progress, then pending"))
        if case["status"] == "in_progress" and all(r == 0 for r in ranks):
            out.append(Finding("PROV-DOCS", f"{path}.status", "a case in progress has an open step"))
    return out


def check_prov_approvals(doc: dict) -> list[Finding]:
    out: list[Finding] = []
    section = _prov(doc, "provisional_approvals")
    approvals, inspections = section.get("approvals", []), section.get("authority_inspections", [])
    companies = {c["id"]: c for c in _items(doc, "companies")}
    permits = {p["id"]: p for p in _items(doc, "permits")}
    by_id = {a["id"]: a for a in approvals}
    required = {"DXB-07", "DXB-08", "DXB-09", "DXB-10", "DXB-16", "DXB-17", "DXB-25", "DXB-26"}
    for missing in sorted(required - {a["register_id"] for a in approvals}):
        out.append(Finding("PROV-APPROVAL", "$.provisional_approvals.approvals", f"the Dubai trail needs register item {missing}"))
    for i, a in enumerate(approvals):
        path = f"$.provisional_approvals.approvals[{i}]"
        authority, applicant = companies.get(a["authority_company"]), companies.get(a["applicant_company"])
        if authority and authority["party_type"] != "authority":
            out.append(Finding("PROV-APPROVAL", f"{path}.authority_company", "must be an authority"))
        if applicant:
            if a["stage"] == "design" and applicant["party_type"] not in CONSULTANT_TYPES:
                out.append(Finding("PROV-APPROVAL", f"{path}.applicant_company", "design approvals are obtained by the consultant"))
            if a["applicant_role"] == "contractor" and applicant["party_type"] != "main_contractor":
                out.append(Finding("PROV-APPROVAL", f"{path}.applicant_company", "a contractor applicant is a main contractor"))
            if a["stage"] != "design" and a["applicant_role"] != "contractor":
                out.append(Finding("PROV-APPROVAL", f"{path}.applicant_role", "permits and inspections are requested by the contractor"))
        if a["status"] == "pending" and a["decided_day"] is not None:
            out.append(Finding("PROV-APPROVAL", f"{path}.decided_day", "a pending approval has no decision day"))
        if a["status"] != "pending" and (a["decided_day"] is None or a["decided_day"] < a["submitted_day"]):
            out.append(Finding("PROV-APPROVAL", f"{path}.decided_day", "a decided approval has a decision day on or after submission"))
        for ref in a["prerequisites"]:
            pre = by_id.get(ref)
            if pre and (pre["status"] != "approved" or pre["decided_day"] is None or a["decided_day"] is None or pre["decided_day"] > a["decided_day"]):
                if not (a["status"] == "failed" and pre["status"] == "approved"):
                    out.append(Finding("PROV-APPROVAL", f"{path}.prerequisites", f"{ref} must be approved before this one is decided"))
        permit = permits.get(a["permit"]) if a["permit"] else None
        if permit and permit["authority_company"] != a["authority_company"]:
            out.append(Finding("PROV-APPROVAL", f"{path}.permit", "the permit record is from the same authority"))
        if a["register_id"] in ("DXB-25", "DXB-26"):
            stamp_types = {companies[c["company"]]["party_type"] for c in _items(doc, "personas") if c["id"] in a["stamped_by"]}
            if not (stamp_types & {"main_contractor"} and stamp_types & CONSULTANT_TYPES):
                out.append(Finding("PROV-APPROVAL", f"{path}.stamped_by", "an inspection request is stamped by the contractor and the consultant"))
    design = [a for a in approvals if a["stage"] == "design" and a["decided_day"] is not None]
    later = [a for a in approvals if a["stage"] != "design"]
    if design and later and max(a["decided_day"] for a in design) >= min(a["submitted_day"] for a in later):
        out.append(Finding("PROV-APPROVAL", "$.provisional_approvals.approvals", "design approvals are decided before any permit or inspection is requested"))
    if len(inspections) != 2 or {i["outcome"] for i in inspections} != {"pass", "fail"}:
        out.append(Finding("PROV-APPROVAL", "$.provisional_approvals.authority_inspections", "needs exactly two authority inspections, one passed and one failed"))
    for i, ins in enumerate(inspections):
        path = f"$.provisional_approvals.authority_inspections[{i}]"
        approval = by_id.get(ins["approval"])
        if approval:
            if approval["authority_company"] != ins["authority_company"]:
                out.append(Finding("PROV-APPROVAL", f"{path}.authority_company", "the inspection is by the authority of its approval"))
            if (ins["outcome"] == "fail") != (approval["status"] == "failed"):
                out.append(Finding("PROV-APPROVAL", f"{path}.approval", "a failed inspection belongs to a failed approval and a passed one does not"))
        if not ins["scheduled_day"] == ins["inspected_day"] <= 0 or ins["report_uploaded_day"] < ins["inspected_day"]:
            out.append(Finding("PROV-APPROVAL", path, "an inspection is held on its booked day, in the past, and its report is uploaded afterwards"))
        if ins["outcome"] == "fail" and not ins["comments"]:
            out.append(Finding("PROV-APPROVAL", f"{path}.comments", "a failed inspection carries the authority's comments"))
        if ins["outcome"] == "pass" and ins["comments"]:
            out.append(Finding("PROV-APPROVAL", f"{path}.comments", "a passed inspection has no open comments"))
        for j, comment in enumerate(ins["comments"]):
            if comment["status"] == "open" and comment["due_day"] < ins["inspected_day"]:
                out.append(Finding("PROV-APPROVAL", f"{path}.comments[{j}].due_day", "a comment is due after the inspection"))
    return out


def _share(value: float) -> float:
    return round(value, 1)


def check_prov_tender(doc: dict) -> list[Finding]:
    out: list[Finding] = []
    tender = _prov(doc, "provisional_tender").get("tender")
    if not tender:
        return [Finding("PROV-TENDER", "$.provisional_tender", "the demo needs a completed tender")]
    base = "$.provisional_tender.tender"
    contracts = {c["id"]: c for c in _items(doc, "contracts")}
    companies = {c["id"]: c for c in _items(doc, "companies")}
    personas = {p["id"]: p for p in _items(doc, "personas")}
    start_day = doc["project"]["start_day"]
    chain = [tender["issued_day"], tender["clarification_deadline_day"], tender["bid_deadline_day"], tender["bids_opened_day"],
             tender["evaluation_complete_day"], tender["owner_approval_day"], tender["award_day"], start_day]
    if any(a >= b for a, b in zip(chain, chain[1:], strict=False)):
        out.append(Finding("PROV-TENDER", base, "dates run in order: issued, clarifications close, bids due, bids opened (after the deadline), evaluation, owner approval, award, project start"))
    months = round((doc["project"]["handover_day"] - start_day) / 30.4)
    winner_bid = next((b for b in tender["bidders"] if b["id"] == tender["award"]["bidder"]), None)
    if winner_bid and winner_bid["programme_months"] != months:
        out.append(Finding("PROV-TENDER", f"{base}.bidders", f"the winning programme ({winner_bid['programme_months']} months) must match the project timeline ({months} months)"))
    if tender["technical_weight"] + tender["commercial_weight"] != 100:
        out.append(Finding("PROV-TENDER", f"{base}.technical_weight", "weights add up to 100"))
    for j, addendum in enumerate(tender["addenda"]):
        if not tender["issued_day"] < addendum["day"] < tender["bid_deadline_day"]:
            out.append(Finding("PROV-TENDER", f"{base}.addenda[{j}].day", "addenda are issued while the tender is open"))
    bidders = {b["id"]: b for b in tender["bidders"]}
    if len(bidders) != 3:
        out.append(Finding("PROV-TENDER", f"{base}.bidders", "three bidders have distinct ids"))
    compliant = [b for b in tender["bidders"] if b["status"] != "rejected_non_compliant"]
    lowest = min((b["price_aed"] for b in compliant), default=None)
    ranked = sorted(compliant, key=lambda b: -(b["total_score"] or 0))
    for j, b in enumerate(tender["bidders"]):
        path = f"{base}.bidders[{j}]"
        if b["status"] == "rejected_non_compliant":
            if b["commercial_score"] is not None or b["total_score"] is not None or b["rank"] is not None:
                out.append(Finding("PROV-TENDER", path, "a non-compliant bid is not scored or ranked"))
            continue
        if lowest and b["commercial_score"] is not None and abs(b["commercial_score"] - _share(100 * lowest / b["price_aed"])) > 0.1:
            out.append(Finding("PROV-TENDER", f"{path}.commercial_score", "commercial score is 100 times the lowest compliant price over this price"))
        expected_total = (tender["technical_weight"] * b["technical_score"] + tender["commercial_weight"] * (b["commercial_score"] or 0)) / 100
        if b["total_score"] is None or abs(b["total_score"] - expected_total) > 0.1:
            out.append(Finding("PROV-TENDER", f"{path}.total_score", f"total score should be {expected_total:.1f} from the weights"))
        if b["rank"] != ranked.index(b) + 1:
            out.append(Finding("PROV-TENDER", f"{path}.rank", "rank follows the total score"))
        if b["company"] is not None and b["id"] != tender["award"]["bidder"]:
            out.append(Finding("PROV-TENDER", f"{path}.company", "only the winner is a company on the project; losing bidders never join it"))
    existing = {"".join(_tokens(fold(c["name"]))) for c in companies.values()}
    for j, b in enumerate(tender["bidders"]):
        if b["company"] is None and "".join(_tokens(fold(b["name"]))) in existing:
            out.append(Finding("PROV-TENDER", f"{base}.bidders[{j}].name", "a losing bidder is not a company of the project"))
    rec, award, decision = tender["recommendation"], tender["award"], tender["owner_decision"]
    if ranked and rec["bidder"] != ranked[0]["id"]:
        out.append(Finding("PROV-TENDER", f"{base}.recommendation.bidder", "the consultant recommends the top-ranked bidder"))
    winner = bidders.get(award["bidder"])
    if award["bidder"] != rec["bidder"] or decision["outcome"] != "approved":
        out.append(Finding("PROV-TENDER", f"{base}.award", "the award follows the recommendation and the owner's approval"))
    if winner:
        if winner["company"] != award["company"]:
            out.append(Finding("PROV-TENDER", f"{base}.award.company", "the awarded company is the winning bidder"))
        if winner["price_aed"] != award["price_aed"]:
            out.append(Finding("PROV-TENDER", f"{base}.award.price_aed", "the awarded price is the winning bid"))
    contract = contracts.get(award["contract"])
    if contract:
        if contract["kind"] != "main_contract" or set(contract["parties"]) != {award["company"], next((c["id"] for c in companies.values() if c["party_type"] == "developer"), "")}:
            out.append(Finding("PROV-TENDER", f"{base}.award.contract", "the award creates the main contract between the developer and the winner"))
        if contract["amount_aed"] != award["price_aed"]:
            out.append(Finding("PROV-TENDER", f"{base}.award.contract", "the contract value equals the awarded price"))
    if award["day"] != tender["award_day"] or decision["day"] != tender["owner_approval_day"] or rec["day"] != tender["evaluation_complete_day"]:
        out.append(Finding("PROV-TENDER", base, "the recommendation, approval and award days match the tender dates"))
    runner, approver = personas.get(rec["recommended_by"]), personas.get(decision["decided_by"])
    if runner and runner["company"] != tender["run_by_company"]:
        out.append(Finding("PROV-TENDER", f"{base}.recommendation.recommended_by", "the consultant running the tender recommends"))
    if approver and companies.get(approver["company"], {}).get("party_type") != "developer":
        out.append(Finding("PROV-TENDER", f"{base}.owner_decision.decided_by", "the owner decides"))
    return out


def check_prov_variations(doc: dict) -> list[Finding]:
    out: list[Finding] = []
    section = _prov(doc, "provisional_variations")
    variations, commercial = section.get("variations", []), section.get("variation_commercial", [])
    eots, deviations = section.get("eot_claims", []), section.get("deviations", [])
    contracts = {c["id"]: c for c in _items(doc, "contracts")}
    priced = {c["variation"]: c for c in commercial}
    if len(priced) != len(commercial):
        out.append(Finding("PROV-VARIATION", "$.provisional_variations.variation_commercial", "one commercial record per variation"))
    for i, v in enumerate(variations):
        path = f"$.provisional_variations.variations[{i}]"
        contract = contracts.get(v["contract"])
        if contract and contract["kind"] != "main_contract":
            out.append(Finding("PROV-VARIATION", f"{path}.contract", "R1 variations are on the main contract"))
        if v["has_cost"] != (v["id"] in priced):
            out.append(Finding("PROV-VARIATION", f"{path}.has_cost", "has_cost is true exactly when a commercial record exists"))
        if v["time_effect_days_assessed"] > v["time_effect_days_claimed"]:
            out.append(Finding("PROV-VARIATION", f"{path}.time_effect_days_assessed", "the assessed days are not more than the claimed days"))
        if (v["cause"] == "delay") != (v["responsible"] is not None):
            out.append(Finding("PROV-VARIATION", f"{path}.responsible", "a delay variation names who is responsible, and no other does"))
        if v["responsible"] is not None and v["responsible"] not in DELAY_RESPONSIBLE:
            out.append(Finding("PROV-VARIATION", f"{path}.responsible", f"must be one of {sorted(DELAY_RESPONSIBLE)}"))
        if (v["responsible"] == "neutral") != (v["neutral_cause"] is not None) or (v["neutral_cause"] is not None and v["neutral_cause"] not in NEUTRAL_CAUSES):
            out.append(Finding("PROV-VARIATION", f"{path}.neutral_cause", "a neutral delay carries weather, force_majeure or other, and nothing else does"))
        if v["time_effect_days_claimed"] > 0 and not v["affects_completion"]:
            out.append(Finding("PROV-VARIATION", f"{path}.affects_completion", "a time effect means the completion date is affected"))
        if v["status"] == "awaiting_owner":
            if not v["owner_approval_required"] or v["decided_day"] is not None or v["awaiting_owner_since_day"] is None or v["awaiting_owner_since_day"] > 0:
                out.append(Finding("PROV-VARIATION", path, "a variation awaiting the owner needs the owner step, no decision yet and a past start day"))
        elif v["awaiting_owner_since_day"] is not None:
            out.append(Finding("PROV-VARIATION", f"{path}.awaiting_owner_since_day", "only a variation awaiting the owner has a start day"))
        if v["status"] == "approved" and (v["decided_by"] is None or v["decided_day"] is None):
            out.append(Finding("PROV-VARIATION", path, "an approved variation records who decided and when"))
        for field in ("title",):
            if "AED" in v[field] or re.search(r"\d{4,}", v[field]):
                out.append(Finding("PROV-VARIATION", f"{path}.{field}", "no money in text (L-039)"))
    for i, c in enumerate(commercial):
        path = f"$.provisional_variations.variation_commercial[{i}]"
        variation = next((v for v in variations if v["id"] == c["variation"]), None)
        if variation is None:
            continue  # reported by REF
        if variation["contract"] != c["contract"]:
            out.append(Finding("PROV-VARIATION", f"{path}.contract", "the commercial record is on the variation's contract"))
        if (c["approved_aed"] is not None) != (variation["status"] == "approved"):
            out.append(Finding("PROV-VARIATION", f"{path}.approved_aed", "an approved value exists exactly for an approved variation"))
        if c["approved_aed"] is not None and c["approved_aed"] > c["quoted_aed"]:
            out.append(Finding("PROV-VARIATION", f"{path}.approved_aed", "the approved value is not above the quoted value"))
    for i, e in enumerate(eots):
        path = f"$.provisional_variations.eot_claims[{i}]"
        variation = next((v for v in variations if v["id"] == e["variation"]), None)
        if e["responsible"] not in DELAY_RESPONSIBLE or (e["responsible"] == "neutral") != (e["neutral_cause"] in NEUTRAL_CAUSES):
            out.append(Finding("PROV-VARIATION", f"{path}.responsible", "responsibility comes from the canonical set, and a neutral claim names its neutral cause"))
        if variation and (variation["responsible"], variation["neutral_cause"]) != (e["responsible"], e["neutral_cause"]):
            out.append(Finding("PROV-VARIATION", f"{path}.responsible", "the EOT claim and its variation agree on who is responsible"))
        if variation and e["days_decided"] != variation["time_effect_days_assessed"]:
            out.append(Finding("PROV-VARIATION", f"{path}.days_decided", "the granted days match the variation's assessed days"))
        if e["days_decided"] > e["days_claimed"] or (e["status"] == "granted") != (e["decided_day"] is not None):
            out.append(Finding("PROV-VARIATION", path, "granted days are not above the claim, and a granted claim has a decision day"))
    if not any(v["neutral_cause"] == "weather" and v["status"] == "approved" for v in variations) or not eots:
        out.append(Finding("PROV-VARIATION", "$.provisional_variations", "needs a variation after a heavy-rain stoppage, with its EOT claim"))
    if sum(v["status"] == "awaiting_owner" for v in variations) != 1:
        out.append(Finding("PROV-VARIATION", "$.provisional_variations.variations", "needs exactly one variation awaiting the owner's approval"))
    if len(variations) != 2:
        out.append(Finding("PROV-VARIATION", "$.provisional_variations.variations", "the demo shows two variations"))
    if len(deviations) < 1:
        out.append(Finding("PROV-VARIATION", "$.provisional_variations.deviations", "needs a specification deviation"))
    for i, d in enumerate(deviations):
        path = f"$.provisional_variations.deviations[{i}]"
        if d["severity"] != "minor" and not d["owner_approval_required"]:
            out.append(Finding("PROV-VARIATION", f"{path}.owner_approval_required", "a major or critical deviation reaches the owner (L-045)"))
        if d["status"] == "decided" and d["decision"] is None:
            out.append(Finding("PROV-VARIATION", f"{path}.decision", "a decided deviation has a decision"))
        if d["status"] != "decided" and d["decision"] is not None:
            out.append(Finding("PROV-VARIATION", f"{path}.decision", "an open deviation has no decision yet"))
    return out


def _matches(item: dict, cond: dict) -> bool:
    value = item.get(cond["field"])
    if cond["op"] == "eq":
        return value == cond["value"]
    if not isinstance(value, int) or isinstance(value, bool):
        return False
    return value >= cond["value"] if cond["op"] == "gte" else value <= cond["value"]


def check_prov_assistant(doc: dict) -> list[Finding]:
    """L-048: each sample question is re-run against the dataset, so the expected answer cannot drift."""
    out: list[Finding] = []
    questions = _prov(doc, "provisional_assistant").get("questions", [])
    personas = {p["id"]: p for p in _items(doc, "personas")}
    if not any(q["answer_kind"] == "nothing_recorded" for q in questions):
        out.append(Finding("PROV-ASSISTANT", "$.provisional_assistant.questions", "needs a question whose honest answer is that nothing is recorded"))
    for i, q in enumerate(questions):
        path = f"$.provisional_assistant.questions[{i}]"
        collection = _provisional_collection(doc, q["query"]["collection"])
        if collection is None:
            out.append(Finding("PROV-ASSISTANT", f"{path}.query.collection", f"unknown collection {q['query']['collection']!r}"))
            continue
        hits = [item for item in collection if all(_matches(item, c) for c in q["query"]["where"])]
        if sorted(item["id"] for item in hits) != sorted(q["expected_ids"]):
            out.append(Finding("PROV-ASSISTANT", f"{path}.expected_ids", f"the query returns {sorted(item['id'] for item in hits)}, not {sorted(q['expected_ids'])}"))
        answer = q["expected_answer"]
        if (q["answer_kind"] == "nothing_recorded") != (not q["expected_ids"]):
            out.append(Finding("PROV-ASSISTANT", f"{path}.answer_kind", "nothing_recorded exactly when no record matches"))
        if q["answer_kind"] == "nothing_recorded" and not ("no " in answer.lower() and "recorded" in answer.lower()):
            out.append(Finding("PROV-ASSISTANT", f"{path}.expected_answer", "an empty answer says plainly that nothing is recorded"))
        if "AED" in answer or re.search(r"\d{5,}", answer):
            out.append(Finding("PROV-ASSISTANT", f"{path}.expected_answer", "expected answers carry no money (L-039)"))
        if len(hits) > 5:
            if str(len(hits)) not in answer:
                out.append(Finding("PROV-ASSISTANT", f"{path}.expected_answer", f"a long list states its count ({len(hits)})"))
        else:
            for item in hits:
                code = item.get("number") or item.get("ref")
                if code and code not in answer:
                    out.append(Finding("PROV-ASSISTANT", f"{path}.expected_answer", f"the answer names {code}"))
        if q["query"]["collection"] == "staff_documents":
            asker = personas.get(q["asker"], {})
            if not any(c["field"] == "company" and c["op"] == "eq" and c["value"] == asker.get("company") for c in q["query"]["where"]):
                out.append(Finding("PROV-ASSISTANT", f"{path}.query", "staff documents are private to the employer: the query is limited to the asker's own company (L-046)"))
    return out


# ---------------------------------------------------------------------------
# Wave 1 of the R1 demo-seed gap closing (docs/product/r1-coverage.md, L-052).
# Each section below is a provisional model whose design is settled but not built:
#   PROV-PROGRAMME   the baseline programme and its late-activity flags (U-52)
#   PROV-APPROVED-SET the authority-approved drawing set and a shop drawing that cites it (U-67)
#   PROV-HANDOVER    the closeout package rows and the readiness meter (U-68)
#   PROV-DECISIONS   the client decisions log and the Monday brief inputs (U-73, U-70)
#   PROV-SAMPLES     material samples with placeholder photos, and one site check (U-100)
#   PROV-HINTS       planted-defect sheets and the expected AI hints (AI review hints)
#   PROV-CHAT        a record thread, a channel and the demo-only reach rule (U-42)
#   PROV-QUALITY     four NCRs in every cost state and their cost rows (G-24)
#   PROV-ATTENDANCE  devices, the scripted workday and the fixed random seed (Item 36)
# ---------------------------------------------------------------------------
MONEY_TEXT_RE = re.compile(r"AED|\b(?:USD|EUR)\b|\d{5,}")
OWNER_SIDE_TYPES = {"developer", "pmc"}
# Who records an NCR cost decision, by the party type of the decider's organisation (design 04 section 6, I).
NCR_DECIDER_ROLES = {
    "developer": ("developer_representative",),
    "pmc": ("developer_representative",),
    "main_contractor": ("qa_qc_manager", "qa_qc_engineer"),
}
MEP_SAMPLE_SYSTEMS = {"plumbing_sanitary", "electrical_lighting", "hvac", "fire_protection"}
# RULINGS section 8: who counts as the client side, and who as a consultant party, when a conversation is started.
CLIENT_SIDE_TYPES = {"developer"}
CONSULTANT_PARTY_TYPES = {"lead_consultant", "mep_consultant", "design_subconsultant", "supervision_consultant", "pmc", "cost_consultant"}
HINT_CHECKS = {"R1-01", "R1-02", "R1-03", "R1-04", "R1-05", "R1-06", "R1-08"}  # class (a) checks 1 to 6 and 8
HINT_LABEL = "General engineering practice, not a code citation"
CODE_CLAIM_RE = re.compile(r"\b(?:NFPA|ISO|ASHRAE|IBC|BS EN|EN \d+|clause|code requires)\b", re.IGNORECASE)
BIOMETRIC_KEY_RE = re.compile(r"face|finger|biometric|photo|template|iris|selfie", re.IGNORECASE)
CLOSEOUT_CATEGORIES = {
    "om_manual", "as_built_drawing", "test_commissioning_certificate", "warranty_guarantee",
    "asset_register", "training_record", "spare_parts", "keys", "other",
}  # docs/design/handover-and-taking-over.md section 2.4
ATTENDANCE_STEP_ORDER = (
    "morning_punch_in", "supervisor_views", "turnstile_replay", "skewed_kiosk",
    "headcounts_only", "one_subcontractor", "daily_report_prefill", "revoke_device",
)  # docs/design/06-site-attendance.md section 13.2


def _walk_keys(value: Any, path: str = "$"):
    """Yield (path, key) for every mapping key, so a forbidden field name is found whatever its value type."""
    if isinstance(value, dict):
        for key, item in value.items():
            yield f"{path}.{key}", key
            yield from _walk_keys(item, f"{path}.{key}")
    elif isinstance(value, list):
        for i, item in enumerate(value):
            yield from _walk_keys(item, f"{path}[{i}]")


def _money(text: str | None) -> bool:
    return bool(text) and bool(MONEY_TEXT_RE.search(text))


def _companies(doc: dict) -> dict[str, dict]:
    return {c["id"]: c for c in _items(doc, "companies")}


def _personas(doc: dict) -> dict[str, dict]:
    return {p["id"]: p for p in _items(doc, "personas")}


def _persona_type(doc: dict, persona_id: str | None) -> str | None:
    persona = _personas(doc).get(persona_id or "")
    company = _companies(doc).get(persona["company"]) if persona else None
    return company["party_type"] if company else None


def check_wave1_refs(doc: dict) -> list[Finding]:
    """Every reference inside the wave 1 sections resolves (reported as REF)."""
    out: list[Finding] = []
    companies, personas = set(_companies(doc)), set(_personas(doc))
    collections = {c: {i["id"] for i in _items(doc, c)} for c in COLLECTIONS}
    collections["decisions"] = {d["id"] for d in _prov(doc, "provisional_decisions").get("decisions", [])}
    collections["inspections"] = set(_all_inspections(doc))
    organisation = _prov(doc, "provisional_organisation")
    workers = {w["id"] for w in organisation.get("workers", [])}

    def need(path: str, value: str | None, valid: set[str], what: str) -> None:
        if value is not None and value not in valid:
            out.append(Finding("REF", path, f"{value!r} is not an id in {what}"))

    def need_ref(path: str, value: str | None) -> None:
        if value is None:
            return
        collection, _, target = value.partition(":")
        if collection not in collections:
            out.append(Finding("REF", path, f"unknown collection {collection!r}"))
        else:
            need(path, target, collections[collection], collection)

    programme = _prov(doc, "provisional_programme")
    if programme:
        base = "$.provisional_programme"
        activity_ids = {a["id"] for a in programme["activities"]}
        need(f"{base}.baseline.document", programme["baseline"]["document"], collections["documents"], "documents")
        need(f"{base}.baseline.loaded_by", programme["baseline"]["loaded_by"], personas, "personas")
        for field in ("preparer_company", "approver_company"):
            need(f"{base}.baseline.{field}", programme["baseline"][field], companies, "companies")
        for i, a in enumerate(programme["activities"]):
            need(f"{base}.activities[{i}].work_package", a["work_package"], collections["work_packages"], "work_packages")
            need(f"{base}.activities[{i}].responsible_company", a["responsible_company"], companies, "companies")
            need(f"{base}.activities[{i}].milestone", a["milestone"], collections["milestones"], "milestones")
            for j, link in enumerate(a["predecessors"]):
                need(f"{base}.activities[{i}].predecessors[{j}].activity", link["activity"], activity_ids, "activities")
        for i, a in enumerate(programme["alerts"]):
            need(f"{base}.alerts[{i}].activity", a["activity"], activity_ids, "activities")
            need(f"{base}.alerts[{i}].responsible_company", a["responsible_company"], companies, "companies")

    approved = _prov(doc, "provisional_approved_sets")
    if approved:
        base = "$.provisional_approved_sets"
        approvals = {a["id"] for a in _prov(doc, "provisional_approvals").get("approvals", [])}
        set_ids, item_ids = {s["id"] for s in approved["sets"]}, {i["id"] for i in approved["items"]}
        for i, s in enumerate(approved["sets"]):
            need(f"{base}.sets[{i}].approval", s["approval"], approvals, "approvals")
            need(f"{base}.sets[{i}].authority_company", s["authority_company"], companies, "companies")
            need(f"{base}.sets[{i}].frozen_by", s["frozen_by"], personas, "personas")
        for i, item in enumerate(approved["items"]):
            need(f"{base}.items[{i}].set", item["set"], set_ids, "sets")
            need(f"{base}.items[{i}].register_document", item["register_document"], collections["documents"], "documents")
        for i, link in enumerate(approved["baseline_links"]):
            need(f"{base}.baseline_links[{i}].submittal", link["submittal"], collections["submittals"], "submittals")
            need(f"{base}.baseline_links[{i}].item", link["item"], item_ids, "set items")

    handover = _prov(doc, "provisional_handover")
    if handover:
        base = "$.provisional_handover"
        for i, item in enumerate(handover["items"]):
            for field in ("provider_company", "via_company", "reviewer_company"):
                need(f"{base}.items[{i}].{field}", item[field], companies, "companies")
        need(f"{base}.toc.contract", handover["toc"]["contract"], collections["contracts"], "contracts")
        need(f"{base}.toc.issuer_company", handover["toc"]["issuer_company"], companies, "companies")
        need(f"{base}.toc.handover_milestone", handover["toc"]["handover_milestone"], collections["milestones"], "milestones")

    decisions = _prov(doc, "provisional_decisions")
    if decisions:
        base = "$.provisional_decisions"
        samples = {s["id"] for s in _prov(doc, "provisional_material_samples").get("samples", [])}
        for i, d in enumerate(decisions["decisions"]):
            path = f"{base}.decisions[{i}]"
            need(f"{path}.raised_by", d["raised_by"], personas, "personas")
            need(f"{path}.decided_by", d["decided_by"], personas, "personas")
            need(f"{path}.blocker", d["blocker"], collections["blockers"], "blockers")
            for field in ("affected_company", "addressed_company"):
                need(f"{path}.{field}", d[field], companies, "companies")
            need_ref(f"{path}.source_ref", d["source_ref"])
            for j, option in enumerate(d["options"]):
                need(f"{path}.options[{j}].approved_sample", option["approved_sample"], samples, "material samples")
        for j, recipient in enumerate(decisions["owner_brief"]["recipients"]):
            need(f"{base}.owner_brief.recipients[{j}]", recipient, personas, "personas")
        need(f"{base}.owner_brief.expected_brief.latest_minutes", decisions["owner_brief"]["expected_brief"]["latest_minutes"], collections["meetings"], "meetings")

    samples_section = _prov(doc, "provisional_material_samples")
    if samples_section:
        base = "$.provisional_material_samples"
        sample_ids = {s["id"] for s in samples_section["samples"]}
        for i, s in enumerate(samples_section["samples"]):
            for field in ("supplier_company", "responsible_company", "reviewer_company"):
                need(f"{base}.samples[{i}].{field}", s[field], companies, "companies")
            need(f"{base}.samples[{i}].submitted_by", s["submitted_by"], personas, "personas")
            need(f"{base}.samples[{i}].custody.holder_company", s["custody"]["holder_company"], companies, "companies")
        for i, c in enumerate(samples_section["checks"]):
            need(f"{base}.checks[{i}].sample", c["sample"], sample_ids, "material samples")
            need(f"{base}.checks[{i}].checked_by", c["checked_by"], personas, "personas")

    hints = _prov(doc, "provisional_ai_hints")
    if hints:
        base = "$.provisional_ai_hints"
        sheet_ids = {s["id"] for s in hints["sheets"]}
        for i, s in enumerate(hints["sheets"]):
            need(f"{base}.sheets[{i}].submittal", s["submittal"], collections["submittals"], "submittals")
            need(f"{base}.sheets[{i}].document", s["document"], collections["documents"], "documents")
        for i, h in enumerate(hints["expected_hints"]):
            need(f"{base}.expected_hints[{i}].sheet", h["sheet"], sheet_ids, "sheets")

    chat = _prov(doc, "provisional_chat")
    if chat:
        base = "$.provisional_chat"
        # A card names its action by code: a row of the register, or one followed up from the minutes.
        action_codes = {a["code"] for a in _items(doc, "actions")} | {a["code"] for a in doc.get("provisional_action_follow_up", [])}
        for i, c in enumerate(chat["channels"]):
            need(f"{base}.channels[{i}].started_by", c["started_by"], personas, "personas")
        for i, t in enumerate(chat["threads"]):
            need_ref(f"{base}.threads[{i}].record", t["record"])
            for j, member in enumerate(t["members"]):
                need(f"{base}.threads[{i}].members[{j}]", member, personas, "personas")
            for j, m in enumerate(t["messages"]):
                need(f"{base}.threads[{i}].messages[{j}].author", m["author"], personas, "personas")
                if "task" in m:
                    need(f"{base}.threads[{i}].messages[{j}].task", m["task"], action_codes, "action codes")
        for i, c in enumerate(chat["channels"]):
            for j, member in enumerate(c["members"]):
                need(f"{base}.channels[{i}].members[{j}]", member, personas, "personas")
            for j, m in enumerate(c["messages"]):
                need(f"{base}.channels[{i}].messages[{j}].author", m["author"], personas, "personas")
                if "task" in m:
                    need(f"{base}.channels[{i}].messages[{j}].task", m["task"], action_codes, "action codes")

    quality = _prov(doc, "provisional_quality")
    for i, n in enumerate(quality.get("ncrs", [])):
        path = f"$.provisional_quality.ncrs[{i}]"
        for field in ("responsible_company", "issuer_company"):
            need(f"{path}.{field}", n[field], companies, "companies")
        need(f"{path}.contract", n["contract"], collections["contracts"], "contracts")
        for field in ("raised_by", "cost_decided_by", "closed_by"):
            need(f"{path}.{field}", n[field], personas, "personas")
        need(f"{path}.affected_work_package", n["affected_work_package"], collections["work_packages"], "work_packages")
        need_ref(f"{path}.source", n["source"])

    attendance = _prov(doc, "provisional_attendance")
    if attendance:
        base = "$.provisional_attendance"
        device_ids = {d["id"] for d in attendance["devices"]}
        for i, d in enumerate(attendance["devices"]):
            need(f"{base}.devices[{i}].owner_company", d["owner_company"], companies, "companies")
        scenario = attendance["scenario"]
        need(f"{base}.scenario.velocity_worker", scenario["velocity_worker"], workers, "workers")
        for j, w in enumerate(scenario["kiosk_review_workers"]):
            need(f"{base}.scenario.kiosk_review_workers[{j}]", w, workers, "workers")
        for i, s in enumerate(scenario["steps"]):
            need(f"{base}.scenario.steps[{i}].device", s["device"], device_ids, "devices")
            need(f"{base}.scenario.steps[{i}].observer", s["observer"], personas, "personas")
        for i, row in enumerate(attendance["expected_headcounts"]):
            need(f"{base}.expected_headcounts[{i}].company", row["company"], companies, "companies")
    return out


def _planned_share(activity: dict) -> float:
    """Planned share at day 0: linear over the days from start to finish inclusive, as in @pm/progress."""
    start, finish = activity["planned_start_day"], activity["planned_finish_day"]
    if start > 0:
        return 0.0
    return 1.0 if finish <= 0 else (1 - start) / (finish - start + 1)


def _check_programme_links(activities: list[dict], base: str) -> list[Finding]:
    """The logic links agree with the planned dates and hold no loop, so float can be computed from them."""
    out: list[Finding] = []
    by_id = {a["id"]: a for a in activities}
    for i, a in enumerate(activities):
        for j, link in enumerate(a["predecessors"]):
            before = by_id.get(link["activity"])
            if before is None:
                continue
            mine, theirs = {"FS": ("planned_start_day", "planned_finish_day"), "SS": ("planned_start_day", "planned_start_day"),
                            "FF": ("planned_finish_day", "planned_finish_day")}[link["type"]]
            if a[mine] < before[theirs] + link["lag_days"] + (link["type"] == "FS"):
                out.append(Finding("PROV-PROGRAMME", f"{base}.activities[{i}].predecessors[{j}]",
                                   f"the {link['type']} link from {before['id']} contradicts the planned dates"))
    followed = {link["activity"] for a in activities for link in a["predecessors"]}
    for i, a in enumerate(activities):
        if a["actual_finish_day"] is None and a["milestone"] != "ms-handover" and a["id"] not in followed:
            out.append(Finding("PROV-PROGRAMME", f"{base}.activities[{i}]", f"{a['id']} is not finished and nothing follows it"))
    waiting = {a["id"]: {link["activity"] for link in a["predecessors"] if link["activity"] in by_id} for a in activities}
    while ready := {key for key, before in waiting.items() if not before}:
        waiting = {key: before - ready for key, before in waiting.items() if key not in ready}
    if waiting:
        out.append(Finding("PROV-PROGRAMME", f"{base}.activities", f"the logic links form a loop through {sorted(waiting)}"))
    return out


def check_prov_programme(doc: dict) -> list[Finding]:
    """U-52: the baseline loads as activities, and the checker recomputes the late-activity flags of section 4.2."""
    out: list[Finding] = []
    programme = _prov(doc, "provisional_programme")
    if not programme:
        return [Finding("PROV-PROGRAMME", "$.provisional_programme", "the demo needs a loaded baseline programme")]
    base, header, activities = "$.provisional_programme", programme["baseline"], programme["activities"]
    personas, companies = _personas(doc), _companies(doc)
    packages = {p["id"]: p for p in _items(doc, "work_packages")}
    milestones = {m["id"]: m for m in _items(doc, "milestones")}
    planner = personas.get(header["loaded_by"], {})
    if planner.get("role") != "planner" or planner.get("company") != header["preparer_company"]:
        out.append(Finding("PROV-PROGRAMME", f"{base}.baseline.loaded_by", "the baseline is loaded by the planner of the preparing company"))
    if companies.get(header["approver_company"], {}).get("party_type") not in CONSULTANT_TYPES:
        out.append(Finding("PROV-PROGRAMME", f"{base}.baseline.approver_company", "the consultant approves the baseline (no-objection)"))
    order = ([header["loaded_day"], header["approved_day"], header["locked_day"]] if header["approval_mode"] == "approve"
             else [header["loaded_day"], header["locked_day"], header["approved_day"]])
    if order != sorted(order) or max(order) > 0:
        out.append(Finding("PROV-PROGRAMME", f"{base}.baseline", f"in mode {header['approval_mode']} the days run in order, in the past: {order}"))
    document = next((d for d in _items(doc, "documents") if d["id"] == header["document"]), None)
    if document and document["issued_day"] != header["loaded_day"]:
        out.append(Finding("PROV-PROGRAMME", f"{base}.baseline.loaded_day", "the baseline is loaded on the day its document was issued"))

    weight: dict[str, float] = {}
    earned: dict[str, float] = {}
    for i, a in enumerate(activities):
        path = f"{base}.activities[{i}]"
        weight[a["work_package"]] = weight.get(a["work_package"], 0) + a["weight_pct"]
        earned[a["work_package"]] = earned.get(a["work_package"], 0) + a["weight_pct"] * a["progress_pct"] / 100
        if a["planned_finish_day"] < a["planned_start_day"]:
            out.append(Finding("PROV-PROGRAMME", path, "an activity finishes on or after its start"))
        if (a["actual_start_day"] is not None) != (a["progress_pct"] > 0) or (a["actual_finish_day"] is not None) != (a["progress_pct"] == 100):
            out.append(Finding("PROV-PROGRAMME", path, "an actual start exists exactly when progress is above 0, and an actual finish exactly at 100"))
        for field in ("actual_start_day", "actual_finish_day"):
            if a[field] is not None and a[field] > 0:
                out.append(Finding("PROV-PROGRAMME", f"{path}.{field}", "an actual date is not in the future"))
        milestone = milestones.get(a["milestone"]) if a["milestone"] else None
        if milestone:
            if a["planned_finish_day"] != milestone["baseline_day"]:
                out.append(Finding("PROV-PROGRAMME", f"{path}.milestone", "a milestone-driving activity finishes on the milestone's baseline day"))
            if milestone["status"] == "achieved" and a["actual_finish_day"] != milestone["actual_day"]:
                out.append(Finding("PROV-PROGRAMME", f"{path}.milestone", "an achieved milestone has the actual finish of its activity"))
        package = packages.get(a["work_package"])
        if package:
            if package["planned_pct"] == 100 and a["planned_finish_day"] > 0:
                out.append(Finding("PROV-PROGRAMME", path, "a package planned at 100% has no activity planned to finish later"))
            if package["planned_pct"] == 0 and a["planned_start_day"] <= 0:
                out.append(Finding("PROV-PROGRAMME", path, "a package planned at 0% has no activity planned to start yet"))
    out += _check_programme_links(activities, base)
    planned: dict[str, float] = {}
    for a in activities:
        planned[a["work_package"]] = planned.get(a["work_package"], 0) + a["weight_pct"] * _planned_share(a)
    for package_id, package in packages.items():
        path = f"{base}.activities"
        if package_id in planned and abs(planned[package_id] - package["planned_pct"]) > PCT_TOLERANCE:
            out.append(Finding("PROV-PROGRAMME", path, f"{package_id} is planned at {package['planned_pct']}% but its activities' dates give {planned[package_id]:.2f}%"))
        if package_id not in weight:
            out.append(Finding("PROV-PROGRAMME", path, f"work package {package_id} has no activity"))
        elif abs(weight[package_id] - 100) > 1e-6:
            out.append(Finding("PROV-PROGRAMME", path, f"weights of {package_id} sum to {weight[package_id]}, not 100"))
        elif abs(earned[package_id] - package["actual_pct"]) > PCT_TOLERANCE:
            out.append(Finding("PROV-PROGRAMME", path, f"{package_id} is {package['actual_pct']}% but its weighted activities give {earned[package_id]:.2f}%"))

    # Section 4.2, with working days read as calendar days in the seed: a late start is more than one day past the planned
    # start with no progress, and a late finish is past the planned finish below 100%. A late start is "watch" until 5 days late.
    expected: set[tuple[str, str, str, int]] = set()
    for a in activities:
        if a["planned_finish_day"] < 0 and a["progress_pct"] < 100:
            expected.add((a["id"], "activity.finish_late", "missed", -a["planned_finish_day"]))
        if a["planned_start_day"] < -1 and a["progress_pct"] == 0:
            days = -a["planned_start_day"]
            expected.add((a["id"], "activity.start_late", "at_risk" if days >= 5 else "watch", days))
    seeded = {(a["activity"], a["rule"], a["severity"], a["days_late"]) for a in programme["alerts"]}
    if seeded != expected:
        out.append(Finding("PROV-PROGRAMME", f"{base}.alerts", f"the late-activity flags are {sorted(expected)}, not {sorted(seeded)}"))
    late_activities = {e[0] for e in expected}
    if not 2 <= len(late_activities) <= 3:
        out.append(Finding("PROV-PROGRAMME", f"{base}.activities", f"two or three activities must be late today, found {len(late_activities)}"))
    by_activity = {a["id"]: a for a in activities}
    for i, alert in enumerate(programme["alerts"]):
        activity = by_activity.get(alert["activity"])
        if activity and alert["responsible_company"] != activity["responsible_company"]:
            out.append(Finding("PROV-PROGRAMME", f"{base}.alerts[{i}].responsible_company", "an alert names the organisation responsible for the activity"))
        if alert["raised_day"] > 0:
            out.append(Finding("PROV-PROGRAMME", f"{base}.alerts[{i}].raised_day", "an alert is raised in the past"))
    return out


def check_prov_approved_sets(doc: dict) -> list[Finding]:
    """U-67: stamped drawings are flagged with their approval reference, and a shop drawing cites one of them."""
    out: list[Finding] = []
    section = _prov(doc, "provisional_approved_sets")
    if not section:
        return [Finding("PROV-APPROVED-SET", "$.provisional_approved_sets", "the demo needs an authority-approved drawing set")]
    base = "$.provisional_approved_sets"
    approvals = {a["id"]: a for a in _prov(doc, "provisional_approvals").get("approvals", [])}
    documents = {d["id"]: d for d in _items(doc, "documents")}
    submittals = {s["id"]: s for s in _items(doc, "submittals")}
    sets = {s["id"]: s for s in section["sets"]}
    items = {i["id"]: i for i in section["items"]}
    for i, s in enumerate(section["sets"]):
        path = f"{base}.sets[{i}]"
        approval = approvals.get(s["approval"])
        if approval:
            if approval["status"] != "approved":
                out.append(Finding("PROV-APPROVED-SET", f"{path}.approval", "a set hangs on an approved approval"))
            if approval["reference"] != s["authority_reference"] or approval["authority_company"] != s["authority_company"]:
                out.append(Finding("PROV-APPROVED-SET", path, "a set repeats the approval's authority and reference"))
            if approval["decided_day"] != s["stamp_day"]:
                out.append(Finding("PROV-APPROVED-SET", f"{path}.stamp_day", "the stamp day is the approval's decision day"))
        if _persona_type(doc, s["frozen_by"]) not in CONSULTANT_TYPES:
            out.append(Finding("PROV-APPROVED-SET", f"{path}.frozen_by", "the consultant freezes the approved set"))
        if not any(i["set"] == s["id"] and i["status"] == "current" for i in section["items"]):
            out.append(Finding("PROV-APPROVED-SET", path, "a set has at least one current item"))
    for i, item in enumerate(section["items"]):
        path = f"{base}.items[{i}]"
        document, owner = documents.get(item["register_document"]), sets.get(item["set"])
        if document and owner:
            if document["kind"] != "drawing" or document["number"] != item["sheet_ref"]:
                out.append(Finding("PROV-APPROVED-SET", f"{path}.register_document", "the register drawing carries the item's sheet number"))
            if document["discipline"] != owner["discipline"]:
                out.append(Finding("PROV-APPROVED-SET", f"{path}.register_document", "the drawing is of the set's discipline"))
            if document["issued_day"] < owner["stamp_day"]:
                out.append(Finding("PROV-APPROVED-SET", f"{path}.register_document", "the register revision is issued on or after the stamp day"))
    if not section["baseline_links"]:
        out.append(Finding("PROV-APPROVED-SET", f"{base}.baseline_links", "a shop drawing must cite a set item"))
    for i, link in enumerate(section["baseline_links"]):
        path = f"{base}.baseline_links[{i}]"
        submittal, item = submittals.get(link["submittal"]), items.get(link["item"])
        if submittal:
            if submittal["kind"] != "shop_drawing" or submittal["status"] == "draft":
                out.append(Finding("PROV-APPROVED-SET", f"{path}.submittal", "a submitted shop drawing cites the approved set"))
            if _companies(doc).get(submittal["reviewer_company"], {}).get("party_type") not in CONSULTANT_TYPES:
                out.append(Finding("PROV-APPROVED-SET", f"{path}.submittal", "the consultant reviews against the approved set"))
        if item and (item["status"] != "current" or sets[item["set"]]["status"] != "frozen"):
            out.append(Finding("PROV-APPROVED-SET", f"{path}.item", "only a current item of a frozen set can be cited"))
    return out


def _meter(handover: dict, handover_day: int) -> dict[str, int]:
    """The readiness formula of docs/design/handover-and-taking-over.md section 3.2, in exact integer fractions."""
    weights, inputs = handover["settings"]["weights_bp"], handover["meter_inputs"]
    items = [i for i in handover["items"] if i["required"]]
    authority_total, authority_met = inputs["authority"]["counted"], inputs["authority"]["met"]
    if inputs["authority"]["coverage"] != "verified" or authority_total == 0:
        authority_total += 1  # the synthetic unit "authority outputs not verified" (section 3.1)
    package_total = len(items)
    package_met = sum(1 for i in items if i["status"] in ("accepted", "waived"))
    if package_total == 0:
        package_total = 1  # the synthetic unit "package not declared"
    quality = inputs["quality"]
    quality_total = quality["hold_points_total"] + quality["critical_snags_total"]
    quality_met = quality["hold_points_released"] + quality["critical_snags_accepted"]
    components = [("authority", authority_total, authority_met), ("package", package_total, package_met)]
    if quality_total:
        components.append(("quality", quality_total, quality_met))
    total_weight = sum(weights[name] for name, _, _ in components)
    score = sum(Fraction(weights[name] * met, total) for name, total, met in components)
    return {
        "readiness_bp": int(10000 * score / total_weight),
        "blocking_count": sum(total - met for _, total, met in components),
        "waived_units": sum(1 for i in items if i["status"] == "waived") + inputs["authority"]["waived"],
        "days_to_handover": handover_day,
    }


def check_prov_handover(doc: dict) -> list[Finding]:
    """U-68: the package rows give the meter a real percentage and a blocking list, recomputed exactly."""
    out: list[Finding] = []
    handover = _prov(doc, "provisional_handover")
    if not handover:
        return [Finding("PROV-HANDOVER", "$.provisional_handover", "the demo needs handover package rows")]
    base, items, companies = "$.provisional_handover", handover["items"], _companies(doc)
    weights = handover["settings"]["weights_bp"]
    if sum(weights.values()) != 10000:
        out.append(Finding("PROV-HANDOVER", f"{base}.settings.weights_bp", "the three weights sum to 10000 basis points"))
    if handover["settings"]["sectional_handover"]:
        out.append(Finding("PROV-HANDOVER", f"{base}.settings.sectional_handover", "the demo has sectional handover off"))
    inputs = handover["meter_inputs"]
    if inputs["authority"]["met"] > inputs["authority"]["counted"] or inputs["authority"]["waived"] > inputs["authority"]["met"]:
        out.append(Finding("PROV-HANDOVER", f"{base}.meter_inputs.authority", "met units are at most counted, and waived at most met"))
    quality = inputs["quality"]
    if quality["hold_points_released"] > quality["hold_points_total"] or quality["critical_snags_accepted"] > quality["critical_snags_total"]:
        out.append(Finding("PROV-HANDOVER", f"{base}.meter_inputs.quality", "released and accepted units are at most their totals"))
    if not 38 <= len(items) <= 42:
        out.append(Finding("PROV-HANDOVER", f"{base}.items", f"about 40 package items are expected, found {len(items)}"))
    refs = [i["ref"] for i in items]
    if len(refs) != len(set(refs)):
        out.append(Finding("PROV-HANDOVER", f"{base}.items", "a package item reference is used once"))
    if {i["category"] for i in items} != CLOSEOUT_CATEGORIES:
        out.append(Finding("PROV-HANDOVER", f"{base}.items", "the package covers every category"))
    providers = {i["provider_company"] for i in items}
    subs = {p for p in providers if companies.get(p, {}).get("party_type") in SUBCONTRACTOR_TYPES}
    if not {"gc-ironbark", "mep-palmcool"} <= providers or len(subs) != 2 or len(providers) != 4:
        out.append(Finding("PROV-HANDOVER", f"{base}.items", "three providers' worth of items: the main contractor, the MEP contractor and two subcontractors"))
    statuses = {s: sum(1 for i in items if i["status"] == s) for s in ("accepted", "waived", "in_review", "returned", "reopened", "draft")}
    if not all(statuses[s] >= 1 for s in ("accepted", "waived", "in_review", "returned", "reopened")):
        out.append(Finding("PROV-HANDOVER", f"{base}.items", f"the package shows accepted, waived, in review, returned and reopened items: {statuses}"))
    for i, item in enumerate(items):
        path = f"{base}.items[{i}]"
        provider = companies.get(item["provider_company"], {})
        if provider.get("party_type") in SUBCONTRACTOR_TYPES:
            if companies.get(item["via_company"], {}).get("party_type") != "main_contractor":
                out.append(Finding("PROV-HANDOVER", f"{path}.via_company", "a subcontractor's item reaches the consultant through a main contractor"))
        elif item["via_company"] is not None:
            out.append(Finding("PROV-HANDOVER", f"{path}.via_company", "only a subcontractor's item has a forwarding company"))
        if companies.get(item["reviewer_company"], {}).get("party_type") not in CONSULTANT_TYPES:
            out.append(Finding("PROV-HANDOVER", f"{path}.reviewer_company", "a consultant reviews the item"))
        if (item["note"] is not None) != (item["status"] == "waived"):
            out.append(Finding("PROV-HANDOVER", f"{path}.note", "a waived item carries its reason, and no other item has a note"))
        if _money(item["title"]) or _money(item["note"]):
            out.append(Finding("PROV-HANDOVER", path, "no money in text (L-039)"))
        if item["last_change_day"] > 0:
            out.append(Finding("PROV-HANDOVER", f"{path}.last_change_day", "an item last changed in the past"))
    toc = handover["toc"]
    contract = next((c for c in _items(doc, "contracts") if c["id"] == toc["contract"]), None)
    if contract and not any(r["company"] == toc["issuer_company"] and r["role"] == "engineer" for r in contract["contract_roles"]):
        out.append(Finding("PROV-HANDOVER", f"{base}.toc.issuer_company", "the taking-over certificate is issued by the engineer of the contract"))
    milestone = next((m for m in _items(doc, "milestones") if m["id"] == toc["handover_milestone"]), None)
    if milestone and milestone["baseline_day"] != doc["project"]["handover_day"]:
        out.append(Finding("PROV-HANDOVER", f"{base}.toc.handover_milestone", "the certificate belongs to the handover milestone"))
    if not out:
        meter = _meter(handover, doc["project"]["handover_day"])
        for key, value in meter.items():
            if handover["expected_meter"][key] != value:
                out.append(Finding("PROV-HANDOVER", f"{base}.expected_meter.{key}", f"the meter gives {key} = {value}, not {handover['expected_meter'][key]}"))
    return out


def check_prov_decisions(doc: dict) -> list[Finding]:
    """U-73 and U-70: the decisions are owner-side, money-free and consistent, and the Monday brief inputs are recomputed."""
    out: list[Finding] = []
    section = _prov(doc, "provisional_decisions")
    if not section:
        return [Finding("PROV-DECISIONS", "$.provisional_decisions", "the demo needs client decisions")]
    base, decisions = "$.provisional_decisions", section["decisions"]
    companies, personas = _companies(doc), _personas(doc)
    blockers = {b["id"]: b for b in _items(doc, "blockers")}
    samples = {s["id"]: s for s in _prov(doc, "provisional_material_samples").get("samples", [])}
    for i, d in enumerate(decisions):
        path = f"{base}.decisions[{i}]"
        if companies.get(d["addressed_company"], {}).get("party_type") not in OWNER_SIDE_TYPES:
            out.append(Finding("PROV-DECISIONS", f"{path}.addressed_company", "a decision is addressed to the owner side (developer or PMC)"))
        if d["addressed_company"] == d["affected_company"]:
            out.append(Finding("PROV-DECISIONS", f"{path}.affected_company", "the affected organisation is not the one asked to decide"))
        raiser = personas.get(d["raised_by"], {})
        if raiser.get("company") != d["affected_company"] and _persona_type(doc, d["raised_by"]) not in (
                {"main_contractor", "pmc", *CONSULTANT_TYPES}):
            out.append(Finding("PROV-DECISIONS", f"{path}.raised_by", "the requester is the affected organisation, or a main contractor, consultant or PMC naming it"))
        if d["due_basis"] == "manual" and d["due_reason_code"] is None:
            out.append(Finding("PROV-DECISIONS", f"{path}.due_reason_code", "a manual due date needs a reason code"))
        if d["due_basis"] == "programme_derived" and d["due_reason_code"] is not None:
            out.append(Finding("PROV-DECISIONS", f"{path}.due_reason_code", "a programme-derived due date has no reason code"))
        if d["raised_day"] > 0 or d["due_day"] < d["raised_day"]:
            out.append(Finding("PROV-DECISIONS", path, "a decision is raised in the past and is due after it is raised"))
        if d["source_kind"] == "manual" and d["source_ref"] is not None or d["source_kind"] != "manual" and d["source_ref"] is None:
            out.append(Finding("PROV-DECISIONS", f"{path}.source_ref", "a source reference exists exactly when the source is not manual"))
        for field in ("title", "late_effect_text"):
            if _money(d[field]):
                out.append(Finding("PROV-DECISIONS", f"{path}.{field}", "no money in text (L-039)"))
        numbers = [o["option_no"] for o in d["options"]]
        if d["response_kind"] != "choice" or numbers != list(range(1, len(numbers) + 1)):
            out.append(Finding("PROV-DECISIONS", f"{path}.options", "a choice has numbered options 1 to n"))
        if sum(1 for o in d["options"] if o["recommended"]) > 1:
            out.append(Finding("PROV-DECISIONS", f"{path}.options", "at most one option is recommended"))
        for j, option in enumerate(d["options"]):
            if _money(option["label"]):
                out.append(Finding("PROV-DECISIONS", f"{path}.options[{j}].label", "no money in text (L-039)"))
            sample = samples.get(option["approved_sample"]) if option["approved_sample"] else None
            if option["approved_sample"] and (not sample or sample["status"] != "approved" or not sample["published"]):
                out.append(Finding("PROV-DECISIONS", f"{path}.options[{j}].approved_sample", "an option names an approved, published sample"))
        decided = d["status"] == "decided"
        if decided:
            if d["selected_option"] not in numbers or d["decided_day"] is None or d["decided_day"] > 0 or d["decided_day"] < d["raised_day"]:
                out.append(Finding("PROV-DECISIONS", path, "a decided decision selects one of its options, on a past day after it was raised"))
            if _persona_type(doc, d["decided_by"]) not in OWNER_SIDE_TYPES or personas.get(d["decided_by"], {}).get("company") != d["addressed_company"]:
                out.append(Finding("PROV-DECISIONS", f"{path}.decided_by", "the addressed owner-side organisation decides"))
            elif d["decided_late_working_days"] != max(0, d["decided_day"] - d["due_day"]):
                out.append(Finding("PROV-DECISIONS", f"{path}.decided_late_working_days", "lateness is the days between the due day and the decision, never negative"))
        elif any(d[f] is not None for f in ("selected_option", "decided_by", "decided_day", "decided_late_working_days")):
            out.append(Finding("PROV-DECISIONS", path, "only a decided decision has a selection, a decider and a decision day"))
        overdue = d["status"] == "open" and d["due_day"] < 0
        if overdue != (d["overdue_since_day"] is not None) or (overdue and d["overdue_since_day"] != d["due_day"]):
            out.append(Finding("PROV-DECISIONS", f"{path}.overdue_since_day", "an open decision past its due day is overdue since that day, and no other is overdue"))
        if overdue != (d["blocker"] is not None):
            out.append(Finding("PROV-DECISIONS", f"{path}.blocker", "an overdue decision has its blocker, and no other decision has one"))
        blocker = blockers.get(d["blocker"]) if d["blocker"] else None
        if blocker and not (blocker["status"] == "open" and blocker["blocked_company"] == d["affected_company"]
                            and blocker["blocking_company"] == d["addressed_company"] and blocker["blocking_ref"] == f"decisions:{d['id']}"):
            out.append(Finding("PROV-DECISIONS", f"{path}.blocker", "the blocker is open, blocks the affected company, and is held by the addressee through this decision"))
    overdue_rows = [d for d in decisions if d["status"] == "open" and d["due_day"] < 0]
    if len(overdue_rows) != 1 or not any(d["status"] == "decided" and any(o["approved_sample"] for o in d["options"]) for d in decisions):
        out.append(Finding("PROV-DECISIONS", f"{base}.decisions", "needs one overdue decision with its blocker and one decided decision with an approved sample"))

    brief = section["owner_brief"]
    for j, recipient in enumerate(brief["recipients"]):
        if _persona_type(doc, recipient) not in OWNER_SIDE_TYPES:
            out.append(Finding("PROV-DECISIONS", f"{base}.owner_brief.recipients[{j}]", "the brief goes to the owner side only (developer or PMC)"))
    variation = _prov(doc, "provisional_variations")
    inspections = _items(doc, "inspections")
    held = [m for m in _items(doc, "meetings") if m["status"] == "held" and m["minutes_status"] == "issued"]
    look_ahead = brief["params"]["look_ahead_days"]
    expected = {
        "decisions_open": sum(1 for d in decisions if d["status"] == "open"),
        "decisions_overdue": len(overdue_rows),
        "approvals_waiting": sum(1 for v in variation.get("variations", []) if v["status"] == "awaiting_owner")
        + sum(1 for v in variation.get("deviations", []) if v["status"] == "awaiting_owner"),
        "progress_alerts_open": len(_prov(doc, "provisional_programme").get("alerts", [])),
        "open_blockers": sum(1 for b in blockers.values() if b["status"] == "open"),
        "latest_minutes": max(held, key=lambda m: m["held_day"])["id"] if held else None,
        "open_deviations": sum(1 for v in variation.get("deviations", []) if v["status"] != "decided"),
        "upcoming_inspections": sum(1 for w in inspections if w["status"] == "scheduled" and 1 <= (w["scheduled_day"] or 0) <= look_ahead),
        "open_authority_comments": sum(1 for a in _prov(doc, "provisional_approvals").get("authority_inspections", [])
                                       for c in a["comments"] if c["status"] == "open"),
    }
    for key, value in expected.items():
        if brief["expected_brief"][key] != value:
            out.append(Finding("PROV-DECISIONS", f"{base}.owner_brief.expected_brief.{key}", f"the dataset gives {key} = {value}, not {brief['expected_brief'][key]}"))
    return out


def check_prov_samples(doc: dict) -> list[Finding]:
    """U-100: approved samples are published with both photo sets, samples in review are hidden, and a site check joins one."""
    out: list[Finding] = []
    section = _prov(doc, "provisional_material_samples")
    if not section:
        return [Finding("PROV-SAMPLES", "$.provisional_material_samples", "the demo needs material samples")]
    base, samples, companies, personas = "$.provisional_material_samples", section["samples"], _companies(doc), _personas(doc)
    approved = [s for s in samples if s["status"] == "approved"]
    reviewing = [s for s in samples if s["status"] == "in_review"]
    if len(approved) != 3 or len(reviewing) != 2 or len(samples) != 5:
        out.append(Finding("PROV-SAMPLES", f"{base}.samples", "needs three approved samples and two in review"))
    refs = [s["ref"] for s in samples if s["ref"] is not None]
    if len(refs) != len(set(refs)):
        out.append(Finding("PROV-SAMPLES", f"{base}.samples", "a sample reference is used once"))
    for i, s in enumerate(samples):
        path = f"{base}.samples[{i}]"
        kinds = [p["kind"] for p in s["photos"]]
        reviewer_type = companies.get(s["reviewer_company"], {}).get("party_type")
        if reviewer_type != ("mep_consultant" if s["system"] in MEP_SAMPLE_SYSTEMS else "lead_consultant"):
            out.append(Finding("PROV-SAMPLES", f"{path}.reviewer_company", "an MEP sample is reviewed by the MEP consultant, any other by the lead consultant"))
        if personas.get(s["submitted_by"], {}).get("company") != s["responsible_company"]:
            out.append(Finding("PROV-SAMPLES", f"{path}.submitted_by", "the sample is submitted by a person of the responsible company"))
        if s["submitted_day"] > 0:
            out.append(Finding("PROV-SAMPLES", f"{path}.submitted_day", "a sample is submitted in the past"))
        for j, photo in enumerate(s["photos"]):
            if not photo["file_ref"].startswith(f"placeholder:{s['id']}:"):
                out.append(Finding("PROV-SAMPLES", f"{path}.photos[{j}].file_ref", "a photo is a synthetic placeholder reference of its own sample, never a real photo"))
        for field in ("title", "conditions_text", "boq_item_ref"):
            if _money(s[field]):
                out.append(Finding("PROV-SAMPLES", f"{path}.{field}", "no money in text (L-039)"))
        if s["status"] == "approved":
            if not (s["published"] and s["ref"] and s["seal_tag_ref"] and s["review_code"] in ("A", "B")):
                out.append(Finding("PROV-SAMPLES", path, "an approved sample is published, has a reference, a seal tag and an approving code A or B"))
            if "as_submitted" not in kinds or "as_approved" not in kinds:
                out.append(Finding("PROV-SAMPLES", f"{path}.photos", "an approved sample shows photos as submitted and photos as approved"))
            if s["approved_day"] is None or not s["submitted_day"] <= s["approved_day"] <= 0:
                out.append(Finding("PROV-SAMPLES", f"{path}.approved_day", "approval comes after submission, in the past"))
            if (s["review_code"] == "B") != (s["conditions_text"] is not None):
                out.append(Finding("PROV-SAMPLES", f"{path}.conditions_text", "a published condition exists exactly for approval with comments (code B)"))
        else:
            if s["published"] or s["ref"] or s["seal_tag_ref"] or s["review_code"] or s["approved_day"] is not None or "as_approved" in kinds:
                out.append(Finding("PROV-SAMPLES", path, "a sample in review is not published and has no reference, approval or approved photo"))
    by_id = {s["id"]: s for s in samples}
    for i, c in enumerate(section["checks"]):
        path = f"{base}.checks[{i}]"
        sample = by_id.get(c["sample"])
        if sample and (sample["status"] != "approved" or c["checked_day"] < sample["approved_day"] or c["checked_day"] > 0):
            out.append(Finding("PROV-SAMPLES", path, "a site check compares an approved sample, after its approval, in the past"))
        if _persona_type(doc, c["checked_by"]) not in OWNER_SIDE_TYPES:
            out.append(Finding("PROV-SAMPLES", f"{path}.checked_by", "the client walks the site and checks"))
        differs = c["result"] == "differs"
        if differs != bool(c["differs_aspects"]) or differs != (c["deviation_status"] is not None) or differs != (c["deviation_severity"] is not None):
            out.append(Finding("PROV-SAMPLES", path, "a mismatch names what differs and has a deviation with its severity, and a match has none"))
        if _money(c["note"]):
            out.append(Finding("PROV-SAMPLES", f"{path}.note", "no money in text (L-039)"))
    return out


def _sheet_hints(sheet: dict) -> set[tuple[str, str, str]]:
    """The deterministic class (a) hints the fake adapter returns for one sheet's metadata."""
    hints: set[tuple[str, str, str]] = set()
    latest = max(sheet["revision_table"], key=lambda r: r["day"])["revision"]
    if sheet["title_block_revision"] != latest:
        hints.add(("R1-02", "revision_mismatch", "title_block"))
    for callout in sheet["callouts"]:
        if callout["target_sheet"] not in sheet["sheet_index"]:
            hints.add(("R1-04", "missing_sheet_callout", callout["id"]))
    for symbol in sheet["symbols_used"]:
        if symbol not in sheet["legend"]:
            hints.add(("R1-05", "undefined_symbol", symbol))
    return hints


def check_prov_hints(doc: dict) -> list[Finding]:
    """AI review hints: the planted defects produce exactly the expected hints, and the clean sheet produces none."""
    out: list[Finding] = []
    section = _prov(doc, "provisional_ai_hints")
    if not section:
        return [Finding("PROV-HINTS", "$.provisional_ai_hints", "the demo needs planted-defect sheets")]
    base, demo = "$.provisional_ai_hints", section["demo"]
    if set(demo["checks_enabled"]) != HINT_CHECKS or demo["class_b_enabled"] or demo["code_citations_enabled"] or demo["label"] != HINT_LABEL:
        out.append(Finding("PROV-HINTS", f"{base}.demo", "the demo runs class (a) checks 1 to 6 and 8 only, with no code citation, labelled as general practice"))
    expected = {(h["sheet"], h["check_id"], h["kind"], h["subject"]) for h in section["expected_hints"]}
    if len(expected) != len(section["expected_hints"]):
        out.append(Finding("PROV-HINTS", f"{base}.expected_hints", "a hint is listed once"))
    computed: set[tuple[str, str, str, str]] = set()
    for i, sheet in enumerate(section["sheets"]):
        path = f"{base}.sheets[{i}]"
        days = [r["day"] for r in sheet["revision_table"]]
        if days != sorted(days) or max(days) > 0:
            out.append(Finding("PROV-HINTS", f"{path}.revision_table", "revisions run oldest first, in the past"))
        if sheet["sheet_no"] not in sheet["sheet_index"]:
            out.append(Finding("PROV-HINTS", f"{path}.sheet_index", "the sheet index lists the sheet itself"))
        hints = {(sheet["id"], *h) for h in _sheet_hints(sheet)}
        computed |= hints
        defects = {h[2] for h in hints}
        if defects != ({sheet["planted_defect"]} if sheet["planted_defect"] else set()) or len(hints) > 1:
            out.append(Finding("PROV-HINTS", f"{path}.planted_defect", f"the sheet's planted defect is {sheet['planted_defect']!r} but its metadata produces {sorted(defects)}"))
    if computed != expected:
        out.append(Finding("PROV-HINTS", f"{base}.expected_hints", f"the sheets produce {sorted(computed)}, not {sorted(expected)}"))
    kinds = {s["planted_defect"] for s in section["sheets"]}
    if not {"revision_mismatch", "missing_sheet_callout", "undefined_symbol", None} <= kinds:
        out.append(Finding("PROV-HINTS", f"{base}.sheets", "needs a mismatched revision, a callout to a missing sheet, an undefined symbol and one clean sheet"))
    for i, hint in enumerate(section["expected_hints"]):
        path = f"{base}.expected_hints[{i}]"
        if hint["check_id"] not in demo["checks_enabled"]:
            out.append(Finding("PROV-HINTS", f"{path}.check_id", "a demo hint comes from an enabled check"))
        if CODE_CLAIM_RE.search(hint["message"]) or _money(hint["message"]):
            out.append(Finding("PROV-HINTS", f"{path}.message", "a demo hint cites no code or clause and carries no money"))
    if len(section["expected_hints"]) > 25:
        out.append(Finding("PROV-HINTS", f"{base}.expected_hints", "a run returns at most 25 hints"))
    return out


def _record_viewers(doc: dict, ref: str) -> set[str] | None:
    """Companies that may read a record thread: the parties that hold the record (None when the kind is not supported)."""
    collection, _, ident = ref.partition(":")
    rows = _prov(doc, "provisional_decisions").get("decisions", []) if collection == "decisions" else _items(doc, collection)
    record = next((r for r in rows if r["id"] == ident), None)
    if record is None:
        return None
    if collection == "submittals":
        holders = {c for c in (record["contractor_company"], record["subcontractor_company"], record["reviewer_company"]) if c}
        if record["status"] == "developer_approval":
            holders |= {c for c, row in _companies(doc).items() if row["party_type"] == "developer"}
        return holders
    companies, personas = _companies(doc), _personas(doc)

    def of_type(*types: str) -> set[str]:
        return {c for c, row in companies.items() if row["party_type"] in types}

    def of_people(*ids: str) -> set[str]:
        return {personas[p]["company"] for p in ids if p in personas}

    everyone = {c for c, row in companies.items() if row["access_mode"] == "user"}
    if collection == "rfis":
        raiser = personas.get(record["raised_by"], {}).get("company")
        # The supervision consultant follows every site query.
        return {c for c in (record["addressed_company"], raiser) if c} | of_type("supervision_consultant", "main_contractor")
    if collection in ("documents", "blockers", "permits", "decisions"):
        return everyone
    if collection == "inspections":
        return of_people(record["requested_by"], record["inspector"]) | of_type("supervision_consultant", "main_contractor")
    if collection == "meetings":
        return of_people(*record["attendees"])
    if collection == "payments":
        # A claim on the main contract: the client side and the contractor who raises it (L-062).
        contract = next(c for c in _items(doc, "contracts") if c["id"] == record["contract"])
        if contract["kind"] != "main_contract":
            return None
        return set(contract["parties"]) | of_type("pmc", "cost_consultant")
    return None


def check_prov_chat(doc: dict) -> list[Finding]:
    """U-42: one record thread and one channel, under the reach rule of RULINGS section 8 (ADR-0020 Amendment 1), with no money."""
    out: list[Finding] = []
    chat = _prov(doc, "provisional_chat")
    if not chat:
        return [Finding("PROV-CHAT", "$.provisional_chat", "the demo needs a thread and a channel")]
    base = "$.provisional_chat"
    companies, personas = _companies(doc), _personas(doc)

    def has_login(persona_id: str) -> bool:
        company = companies.get(personas.get(persona_id, {}).get("company"), {})
        return company.get("access_mode") == "user" and company.get("party_type") not in SUBCONTRACTOR_TYPES | {"supplier"}

    def messages_ok(path: str, messages: list[dict], allowed: set[str] | None, members: set[str] | None) -> None:
        days = [(m["sent_day"], m["at"]) for m in messages]
        if days != sorted(days) or (days and max(days)[0] > 0):
            out.append(Finding("PROV-CHAT", path, "messages run oldest first, in the past"))
        for j, m in enumerate(messages):
            author = personas.get(m["author"], {})
            if allowed is not None and author.get("company") not in allowed:
                out.append(Finding("PROV-CHAT", f"{path}[{j}].author", "an author can see the record: a party that holds it"))
            if not has_login(m["author"]):
                out.append(Finding("PROV-CHAT", f"{path}[{j}].author", "a subcontractor or a supplier has no login, so writes no message (L-061)"))
            if members is not None and m["author"] not in members:
                out.append(Finding("PROV-CHAT", f"{path}[{j}].author", "an author is a member of the channel"))
            if any(_money(text) for text in (m["body"], *m.get("attachments", []))):
                out.append(Finding("PROV-CHAT", f"{path}[{j}].body", "no money in a message (L-039)"))

    for i, thread in enumerate(chat["threads"]):
        path = f"{base}.threads[{i}]"
        viewers = _record_viewers(doc, thread["record"])
        if viewers is None:
            out.append(Finding("PROV-CHAT", f"{path}.record", "a demo thread is on a record whose holders are known"))
        members = set(thread["members"])
        if not all(has_login(m) for m in members):
            out.append(Finding("PROV-CHAT", f"{path}.members", "a subcontractor or a supplier has no login, so is never a member (L-061)"))
        if viewers is not None and not {personas.get(m, {}).get("company") for m in members} <= viewers:
            out.append(Finding("PROV-CHAT", f"{path}.members", "a member can see the record"))
        types = {_persona_type(doc, m) for m in members}
        starter = _persona_type(doc, thread["messages"][0]["author"])
        if types & CLIENT_SIDE_TYPES and starter not in CLIENT_SIDE_TYPES | CONSULTANT_PARTY_TYPES:
            out.append(Finding("PROV-CHAT", f"{path}.messages[0].author", "only a consultant or the client side starts a conversation that includes the client side (RULINGS 8)"))
        messages_ok(f"{path}.messages", thread["messages"], viewers, members)
    rule_types = set()
    for i, channel in enumerate(chat["channels"]):
        path = f"{base}.channels[{i}]"
        rule_types = set(channel["membership_rule"]["party_types"])
        members = set(channel["members"])
        for t in rule_types:
            if PARTY_CATALOGUE.get(t, ("", "", "", ""))[2] != "user":
                out.append(Finding("PROV-CHAT", f"{path}.membership_rule", f"{t!r} is not a platform-user party type"))
        types = {_persona_type(doc, m) for m in members}
        if not types <= rule_types:
            out.append(Finding("PROV-CHAT", f"{path}.members", "every member satisfies the channel's membership rule"))
        if not all(has_login(m) for m in members):
            out.append(Finding("PROV-CHAT", f"{path}.members", "a subcontractor or a supplier has no login, so is never a member (L-061)"))
        if channel["started_by"] not in members:
            out.append(Finding("PROV-CHAT", f"{path}.started_by", "the person who started the channel is a member of it"))
        starter = _persona_type(doc, channel["started_by"])
        if types & CLIENT_SIDE_TYPES and starter not in CLIENT_SIDE_TYPES | CONSULTANT_PARTY_TYPES:
            out.append(Finding("PROV-CHAT", f"{path}.started_by", "only a consultant or the client side starts a conversation that includes the client side (RULINGS 8)"))
        messages_ok(f"{path}.messages", channel["messages"], None, members)
    return out


def _ncr_decider_problem(doc: dict, ncr: dict, contract: dict | None, responsible: dict) -> str | None:
    """Why ``cost_decided_by`` may not record this NCR's cost decision, or None (design 04 sections 2.6 and 3.3a).

    With a contract the decider acts for its employer (``parties[0]``), and on a main contract also
    for the PMC acting for the developer. With no contract it acts for the appointer of the
    responsible subcontractor. The role follows the side: developer's representative or QA/QC.
    """
    persona = _personas(doc).get(ncr["cost_decided_by"], {})
    if contract is None:
        allowed = {responsible.get("appointed_by")} - {None}
        who = "the organisation that appointed the responsible subcontractor"
    else:
        allowed = {contract["parties"][0]}
        if contract["kind"] == "main_contract":
            allowed |= {r["company"] for r in contract["contract_roles"] if r["role"] == "pmc"}
        who = "the contract's employer, or the PMC acting for the developer on a main contract"
    if persona.get("company") not in allowed:
        return f"the cost decider belongs to {who}"
    side = _persona_type(doc, ncr["cost_decided_by"])
    roles = NCR_DECIDER_ROLES.get(side or "", ())
    if persona.get("role") not in roles:
        wanted = " or ".join(roles) if roles else "nobody: this side records no cost decision"
        return f"the cost decider of a {side} holds the role {wanted}"
    return None


def check_prov_quality(doc: dict) -> list[Finding]:
    """G-24: NCRs on subcontractors' work show every cost state, and the cost rows agree with the NCR flags (design 04 section 2.6)."""
    out: list[Finding] = []
    section = _prov(doc, "provisional_quality")
    ncrs, costs = section.get("ncrs", []), section.get("ncr_costs", [])
    base, companies, personas = "$.provisional_quality", _companies(doc), _personas(doc)
    contracts = {c["id"]: c for c in _items(doc, "contracts")}
    refs = [n["ref"] for n in ncrs]
    if len(refs) != len(set(refs)):
        out.append(Finding("PROV-QUALITY", f"{base}.ncrs", "an NCR reference is used once"))
    by_ncr: dict[str, list[dict]] = {}
    for cost in costs:
        by_ncr.setdefault(cost["ncr"], []).append(cost)
    ids = {n["id"] for n in ncrs}
    # Findings point at a cost row by its place in the whole list, not among its NCR's rows.
    cost_index = {id(cost): i for i, cost in enumerate(costs)}
    for i, cost in enumerate(costs):
        path = f"{base}.ncr_costs[{i}]"
        if cost["ncr"] not in ids:
            out.append(Finding("REF", f"{path}.ncr", f"{cost['ncr']!r} is not an id in NCRs"))
        if cost["contract"] not in contracts:
            out.append(Finding("REF", f"{path}.contract", f"{cost['contract']!r} is not an id in contracts"))
        if (cost["backcharge_decision"] == "estimated") != (cost["estimated_cost_aed"] is not None):
            out.append(Finding("PROV-QUALITY", path, "an estimate carries an amount and a no-back-charge decision carries none"))
        if cost["backcharge_decision"] == "none_required" and cost["no_backcharge_basis"] is None:
            out.append(Finding("PROV-QUALITY", path, "a no-back-charge decision states its basis (AC-NC-9)"))
        if cost["backcharge_decision"] == "estimated" and cost["no_backcharge_basis"] is not None:
            out.append(Finding("PROV-QUALITY", path, "only a no-back-charge decision has a basis"))
    # A contract lists its employer first and its contractor second.
    story = [n for n in ncrs if n["responsible_company"] == "dom-tidemark-wp" and n["status"] not in ("closed", "void")]
    if len(story) != 1 or story[0]["cost_state"] != "pending_decision" or story[0]["source"] != "inspections:wir-203" or (story[0]["status"], story[0]["reinspection"]) != ("rectified", "passed"):
        out.append(Finding("PROV-QUALITY", f"{base}.ncrs", "needs the G-24 story: one open NCR from the failed wir-203 against dom-tidemark-wp, rectified, re-inspection passed, pending_decision"))
    for i, n in enumerate(ncrs):
        path = f"{base}.ncrs[{i}]"
        own = by_ncr.get(n["id"], [])
        responsible = companies.get(n["responsible_company"], {})
        on_file = [c["id"] for c in contracts.values() if c["kind"].endswith("contract") and c["parties"][1] == n["responsible_company"]]
        # (a) has_cost is true exactly when one estimate row exists.
        estimates = [c for c in own if c["backcharge_decision"] == "estimated"]
        if n["has_cost"] and len(estimates) != 1:
            out.append(Finding("PROV-QUALITY", f"{path}.has_cost", "an NCR with has_cost true has exactly one cost row with the decision estimated"))
        if not n["has_cost"] and estimates:
            out.append(Finding("PROV-QUALITY", f"{path}.has_cost", "an NCR with an estimate row has has_cost true"))
        # (b) a pending decision has no cost row.
        if n["cost_state"] == "pending_decision" and own:
            out.append(Finding("PROV-QUALITY", f"{path}.cost_state", "an NCR pending a decision has no cost row"))
        # (c) a decided NCR on the contract path has exactly one cost row.
        if n["cost_state"] == "decided" and n["no_contract_basis"] is None and len(own) != 1:
            out.append(Finding("PROV-QUALITY", f"{path}.cost_state", "a decided NCR without no_contract_basis has exactly one cost row"))
        if n["cost_state"] in ("none", "not_assessed") and own:
            out.append(Finding("PROV-QUALITY", f"{path}.cost_state", "an NCR with no assessed cost has no cost row"))
        # (d) the no-contract path: decided, no cost row, no cost, and the basis is on no other NCR.
        if n["no_contract_basis"] is not None and (n["cost_state"] != "decided" or own or n["has_cost"]):
            out.append(Finding("PROV-QUALITY", f"{path}.no_contract_basis", "a set no_contract_basis implies decided, no cost row and has_cost false"))
        if (n["no_contract_basis"] is None) != (n["no_contract_reason"] is None):
            out.append(Finding("PROV-QUALITY", f"{path}.no_contract_reason", "no_contract_basis and its reason are set together"))
        if n["no_contract_basis"] is not None and (on_file or n["contract"] or responsible.get("party_type") not in SUBCONTRACTOR_TYPES):
            out.append(Finding("PROV-QUALITY", f"{path}.no_contract_basis", "the no-contract decision is for a subcontractor with no subcontract on file"))
        # (e) every decided NCR names a decider who neither raised nor closed it.
        decided = n["cost_state"] == "decided"
        if decided != (n["cost_decided_by"] is not None):
            out.append(Finding("PROV-QUALITY", f"{path}.cost_decided_by", "cost_decided_by is set exactly when the cost state is decided"))
        if decided and n["cost_decided_by"] in (n["raised_by"], n["closed_by"]):
            out.append(Finding("PROV-QUALITY", f"{path}.cost_decided_by", "the cost decider is neither the person who raised the NCR nor the one who closed it"))
        if n["cost_decided_by"]:
            problem = _ncr_decider_problem(doc, n, contracts.get(n["contract"]), responsible)
            if problem:
                out.append(Finding("PROV-QUALITY", f"{path}.cost_decided_by", problem))
        # Contract and cost state agree.
        if n["contract"] is None:
            if on_file:
                out.append(Finding("PROV-QUALITY", f"{path}.contract", "the responsible organisation has a contract on file, so the NCR names it"))
            if responsible.get("party_type") in SUBCONTRACTOR_TYPES and n["cost_state"] in ("none", "not_assessed"):
                out.append(Finding("PROV-QUALITY", f"{path}.cost_state", "a subcontractor with no subcontract is never none: it takes the no-contract decision path"))
            if responsible.get("party_type") not in SUBCONTRACTOR_TYPES and n["cost_state"] != "none":
                out.append(Finding("PROV-QUALITY", f"{path}.cost_state", "an NCR with no contract that is not on a subcontractor is none"))
        else:
            if n["contract"] not in on_file:
                out.append(Finding("PROV-QUALITY", f"{path}.contract", "the contract is the responsible subcontractor's subcontract, or the responsible contractor's main contract"))
            if n["cost_state"] in ("none", "not_assessed"):
                out.append(Finding("PROV-QUALITY", f"{path}.cost_state", "an NCR on a contract is pending a decision or decided"))
        for cost in own:
            cost_path = f"{base}.ncr_costs[{cost_index[id(cost)]}]"
            if n["contract"] != cost["contract"]:
                out.append(Finding("PROV-QUALITY", f"{cost_path}.contract", f"cost row {cost['id']} is on the contract of its NCR"))
            if cost["contract"] in contracts and n["responsible_company"] not in contracts[cost["contract"]]["parties"]:
                out.append(Finding("PROV-QUALITY", cost_path, f"cost row {cost['id']}: only the parties of the contract may read a cost row"))
        # Status, dates and the story.
        if personas.get(n["raised_by"], {}).get("company") != n["issuer_company"]:
            out.append(Finding("PROV-QUALITY", f"{path}.raised_by", "the NCR is raised by a person of the issuing company"))
        closed = n["status"] == "closed"
        if closed != (n["closed_day"] is not None) or closed != (n["closed_by"] is not None):
            out.append(Finding("PROV-QUALITY", path, "a closed NCR has a closing day and a closer, and no other NCR has"))
        if closed and n["closed_by"] == n["raised_by"]:
            out.append(Finding("PROV-QUALITY", f"{path}.closed_by", "the person who raised the NCR does not close it (close check 3)"))
        if closed and n["reinspection"] != "passed":
            out.append(Finding("PROV-QUALITY", f"{path}.reinspection", "an NCR closes only after a passed re-inspection (close check 1)"))
        if closed and n["cost_state"] == "pending_decision":
            out.append(Finding("PROV-QUALITY", f"{path}.status", "close is refused while the cost decision is pending (R-17)"))
        if n["raised_day"] > 0 or n["due_day"] < n["raised_day"] or (n["closed_day"] is not None and not n["raised_day"] <= n["closed_day"] <= 0):
            out.append(Finding("PROV-QUALITY", path, "an NCR is raised in the past, due after it is raised, and closed after it is raised"))
        if n["causes_delay"] != (n["delay_days_estimate"] is not None) or n["causes_delay"] != (n["affected_work_package"] is not None):
            out.append(Finding("PROV-QUALITY", f"{path}.causes_delay", "a delaying NCR has a delay estimate in days and the package it delays"))
        if (n["source_kind"] in ("wir", "mir")) != (n["source"] is not None):
            out.append(Finding("PROV-QUALITY", f"{path}.source", "an NCR from a work or material inspection names it, and no other NCR does"))
        for field in ("description", "location", "no_contract_reason"):
            text = n[field]
            if text and (_money(text) or re.search(r"back-?charge|estimate", text, re.IGNORECASE)):
                out.append(Finding("PROV-QUALITY", f"{path}.{field}", "an NCR carries no price, no rate and no cost text (R7)"))
    return out


def check_prov_attendance(doc: dict) -> list[Finding]:
    """Item 36: the devices and the scripted workday are consistent with the 40 workers, and no biometric data exists."""
    out: list[Finding] = []
    section = _prov(doc, "provisional_attendance")
    if not section:
        return [Finding("PROV-ATTENDANCE", "$.provisional_attendance", "the demo needs the attendance devices and script")]
    base, scenario = "$.provisional_attendance", section["scenario"]
    companies, personas = _companies(doc), _personas(doc)
    workers = _prov(doc, "provisional_organisation").get("workers", [])
    for path, key in _walk_keys(section, base):
        if BIOMETRIC_KEY_RE.search(key):
            out.append(Finding("PROV-ATTENDANCE", path, "no biometric field (face, fingerprint, photo, template) exists in the demo"))
    if not section["banner_stays"]:
        out.append(Finding("PROV-ATTENDANCE", f"{base}.banner_stays", "the demo banner stays (L-041)"))
    devices = {d["id"]: d for d in section["devices"]}
    for i, d in enumerate(section["devices"]):
        owner = companies.get(d["owner_company"], {}).get("party_type")
        if owner != "main_contractor":
            out.append(Finding("PROV-ATTENDANCE", f"{base}.devices[{i}].owner_company", "a device belongs to a main contractor (the main and the MEP contractor)"))
        if d["simulated"] != (d["transport"] != "csv_import"):
            out.append(Finding("PROV-ATTENDANCE", f"{base}.devices[{i}].simulated", "the push and kiosk devices are simulated, and the CSV terminal is not simulated live"))
    if {d["owner_company"] for d in section["devices"]} != {"gc-ironbark", "mep-palmcool"}:
        out.append(Finding("PROV-ATTENDANCE", f"{base}.devices", "the devices belong to the main contractor and the MEP contractor"))
    worker_ids = {w["id"] for w in workers}
    if len(set(scenario["kiosk_review_workers"])) != len(scenario["kiosk_review_workers"]) or scenario["velocity_worker"] in scenario["kiosk_review_workers"]:
        out.append(Finding("PROV-ATTENDANCE", f"{base}.scenario", "the review-queue workers and the velocity worker are different people"))
    if scenario["punch_in_workers"] > len(worker_ids):
        out.append(Finding("PROV-ATTENDANCE", f"{base}.scenario.punch_in_workers", "no more punch-ins than workers"))
    employers = {w["company"] for w in workers}
    if scenario["employers_on_site"] != len(employers):
        out.append(Finding("PROV-ATTENDANCE", f"{base}.scenario.employers_on_site", f"the workers belong to {len(employers)} employers"))
    steps = scenario["steps"]
    if [s["kind"] for s in steps] != list(ATTENDANCE_STEP_ORDER) or [s["order"] for s in steps] != list(range(1, 9)):
        out.append(Finding("PROV-ATTENDANCE", f"{base}.scenario.steps", "the eight steps run in the order of design section 13.2"))
    by_kind = {s["kind"]: s for s in steps}
    expected_flags = {"morning_punch_in": "VELOCITY_FLAG", "skewed_kiosk": "CLOCK_SKEW", "daily_report_prefill": "attendance_derived", "revoke_device": "LATE_FROM_REVOKED_DEVICE"}
    for kind, flag in expected_flags.items():
        if kind in by_kind and by_kind[kind]["flag"] != flag:
            out.append(Finding("PROV-ATTENDANCE", f"{base}.scenario.steps", f"step {kind} carries the flag {flag}"))
    if "morning_punch_in" in by_kind and by_kind["morning_punch_in"]["count"] != scenario["punch_in_workers"]:
        out.append(Finding("PROV-ATTENDANCE", f"{base}.scenario.steps", "the morning step punches in the scenario's workers"))
    if "skewed_kiosk" in by_kind and by_kind["skewed_kiosk"]["count"] != len(scenario["kiosk_review_workers"]):
        out.append(Finding("PROV-ATTENDANCE", f"{base}.scenario.steps", "the skewed kiosk queues one event per review-queue worker"))
    for kind, behaviour in (("turnstile_replay", "quiet_then_replay"), ("skewed_kiosk", "clock_skew"), ("revoke_device", "clock_skew")):
        step = by_kind.get(kind)
        if step and devices.get(step["device"], {}).get("behaviour") != behaviour:
            out.append(Finding("PROV-ATTENDANCE", f"{base}.scenario.steps", f"step {kind} uses a device that behaves {behaviour}"))
    for kind, party_class in (("headcounts_only", "developer"), ("one_subcontractor", "contractor")):
        step = by_kind.get(kind)
        persona_type = _persona_type(doc, step["observer"]) if step else None
        if step and PARTY_CATALOGUE.get(persona_type or "", ("",))[0] != party_class:
            out.append(Finding("PROV-ATTENDANCE", f"{base}.scenario.steps", f"step {kind} is watched by a {party_class} persona"))
    own = by_kind.get("one_subcontractor")
    if own and personas.get(own["observer"], {}).get("company") not in employers:
        out.append(Finding("PROV-ATTENDANCE", f"{base}.scenario.steps", "the observer's company has workers to see"))
    counts = {"gc-ironbark": 0, "mep-palmcool": 0}
    others = 0
    for w in workers:
        if w["company"] in counts:
            counts[w["company"]] += 1
        else:
            others += 1
    expected = [{"company": c, "deployed": n} for c, n in counts.items()] + [{"company": None, "deployed": others}]
    if section["expected_headcounts"] != expected:
        out.append(Finding("PROV-ATTENDANCE", f"{base}.expected_headcounts", f"the workers give {expected}"))
    return out


# A submittal whose answer may go to a subcontractor: not one still waiting for the developer.
ANSWERED_SUBMITTAL = {"review_a", "review_b", "review_c", "review_d", "b_acknowledged", "closed_approved"}


def check_prov_letters(doc: dict) -> list[Finding]:
    """Communication showcase: minutes, letters, commissioning, action follow-up and sends to subcontractors hold together."""
    out: list[Finding] = []
    companies, personas = _companies(doc), _personas(doc)
    meetings = {m["id"] for m in _items(doc, "meetings")}
    submittals = {s["id"]: s for s in _items(doc, "submittals")}
    minutes = {m["meeting"]: m for m in doc.get("provisional_minutes", [])}
    for i, m in enumerate(doc.get("provisional_minutes", [])):
        if m["meeting"] not in meetings:
            out.append(Finding("PROV-LETTERS", f"$.provisional_minutes[{i}].meeting", "minutes belong to a meeting"))
    for i, letter in enumerate(doc.get("provisional_letters", [])):
        path = f"$.provisional_letters[{i}]"
        parties = [letter["from_company"], letter["to_company"], *letter["cc_companies"]]
        if any(c not in companies for c in parties) or len(parties) != len(set(parties)):
            out.append(Finding("PROV-LETTERS", path, "a letter goes between different companies of the project"))
        replied, due = letter["replied_day"], letter["reply_due_day"]
        if letter["sent_day"] > 0 or (due is not None and due < letter["sent_day"]) or (
                replied is not None and not letter["sent_day"] <= replied <= 0):
            out.append(Finding("PROV-LETTERS", path, "a letter is sent in the past and answered after it was sent"))
        if any(_money(letter[f]) for f in ("subject", "body")):
            out.append(Finding("PROV-LETTERS", path, "no money in text (L-039)"))
    codes = [a["code"] for a in _items(doc, "actions")]
    for i, f in enumerate(doc.get("provisional_action_follow_up", [])):
        path = f"$.provisional_action_follow_up[{i}]"
        codes.append(f["code"])
        if f["meeting"] not in minutes or not 0 <= f["item"] < len(minutes[f["meeting"]]["items"]):
            out.append(Finding("PROV-LETTERS", f"{path}.item", "an action comes from a line of the minutes"))
        people = [f["owner"], f["checker"], *(e["by"] for e in f["events"])]
        if any(who not in personas for who in people):
            out.append(Finding("PROV-LETTERS", path, "owner, checker and every step name a person of the project"))
    if len(codes) != len(set(codes)):
        out.append(Finding("PROV-LETTERS", "$.provisional_action_follow_up", "an action number is used once"))
    for i, s in enumerate(doc.get("provisional_subcontractor_sends", [])):
        path = f"$.provisional_subcontractor_sends[{i}]"
        if companies.get(s["from_company"], {}).get("party_type") != "main_contractor" or (
                personas.get(s["sent_by"], {}).get("company") != s["from_company"]):
            out.append(Finding("PROV-LETTERS", f"{path}.sent_by", "a main contractor sends through its own person"))
        if s["submittal"] not in submittals or s["day"] > 0:
            out.append(Finding("PROV-LETTERS", path, "a past send names a submittal of the project"))
        else:
            sub = submittals[s["submittal"]]
            if sub["status"] not in ANSWERED_SUBMITTAL or s["answer_code"] != sub["review_code"]:
                out.append(Finding("PROV-LETTERS", f"{path}.submittal", "a send passes on the answer of an answered submittal"))
            elif not sub["submitted_day"] < s["answered_day"] <= s["day"]:
                out.append(Finding("PROV-LETTERS", f"{path}.answered_day", "the answer comes after the submittal and before it is sent on"))
        if not s["contact_email"].endswith(".example.com"):
            out.append(Finding("PROV-LETTERS", f"{path}.contact_email", "an invented address under example.com"))
    return out


def _earliest_site_day(day: int) -> int:
    """The furthest back a report of `day` working days ago can fall: each Sunday between, and 1 January."""
    return 0 if day == 0 else day - ((-day - 1) // 6 + 1) - 1


def check_prov_daily(doc: dict) -> list[Finding]:
    """The daily reports and the plant register: manpower within what is deployed, references and dates that hold."""
    out: list[Finding] = []
    daily = _prov(doc, "provisional_daily_reports")
    base = "$.provisional_daily_reports"
    if not daily:
        return [Finding("PROV-DAILY", base, "the demo needs daily site reports")]

    def need(condition: bool, path: str, message: str) -> None:
        if not condition:
            out.append(Finding("PROV-DAILY", path, message))

    companies, personas = _companies(doc), _personas(doc)
    activities = {a["id"]: a for a in _prov(doc, "provisional_programme").get("activities", [])}
    deliveries = {d["id"]: d for d in _items(doc, "deliveries")}
    blockers = {b["id"] for b in _items(doc, "blockers")}
    plant = {e["id"] for e in daily["equipment"]}
    on_site = {row["company"]: row for row in daily["on_site"]}
    for company, row in on_site.items():
        need(company in companies and row["present"] <= row["deployed"], f"{base}.on_site", f"{company}: a company has at most its deployed people present")
    people = _prov(doc, "provisional_showcase_people").get("workers", [])
    if people:
        deployed = Counter(w["company"] for w in people)
        need({c: r["deployed"] for c, r in on_site.items()} == dict(deployed), f"{base}.on_site", "differs from the people area")
    for i, e in enumerate(daily["equipment"]):
        path = f"{base}.equipment[{i}]"
        need(e["owner_company"] in companies, f"{path}.owner_company", "names no company")
        need(e["inspected_day"] <= 0 < e["certificate_expiry_day"] - e["inspected_day"], path, "is inspected in the past, before its certificate ends")
        need(e["certificate_expiry_day"] >= 0 or e["state"] == "stood_down", path, "plant with an expired certificate is stood down")
    talks = Counter()
    for talk in _prov(doc, "provisional_safety").get("toolbox_talks", []):
        talks[(talk["company"], talk["day"])] += talk["attendees"]
    most_at_a_talk = {company: max(n for (c, _), n in talks.items() if c == company) for company, _ in talks}
    reports = daily["reports"]
    need([r["day"] for r in reports] == list(range(-30, 1)), f"{base}.reports", "there is one report for today and each of the thirty working days before it")
    for i, report in enumerate(reports):
        path = f"{base}.reports[{i}]"
        need(report["prepared_by"] in personas, f"{path}.prepared_by", "names no persona")
        need((report["decided_by"] is None) == (report["status"] == "submitted"), f"{path}.decided_by", "a report is decided exactly when it left submitted")
        need(report["decided_by"] in (None, *personas), f"{path}.decided_by", "names no persona")
        need((report["return_note"] is None) == (report["status"] != "returned"), f"{path}.return_note", "a returned report says why")
        present = Counter()
        for row in report["manpower"]:
            present[row["company"]] += row["count"]
        need(all(count <= on_site.get(c, {}).get("deployed", 0) for c, count in present.items()), f"{path}.manpower", "shows more people of a company than are deployed")
        if report["day"] == 0:
            need(all(present[c] == row["present"] for c, row in on_site.items()), f"{path}.manpower", "today's report shows those present")
        for j, row in enumerate(report["equipment"]):
            need(row["equipment"] in plant, f"{path}.equipment[{j}]", "names no equipment")
            need(row["state"] == "worked" or row["hours"] == 0, f"{path}.equipment[{j}]", "stood-down plant works no hours")
        for company, row in on_site.items():
            attended = min(row["present"], most_at_a_talk.get(company, 0))
            need(report["day"] == 0 or present[company] >= attended, f"{path}.manpower", f"shows fewer people of {company} than attended a toolbox talk")
        for j, row in enumerate(report["work"]):
            activity = activities.get(row["activity"])
            need(activity is not None and activity["actual_start_day"] is not None
                 and activity["actual_start_day"] <= _earliest_site_day(report["day"])
                 and (activity["actual_finish_day"] is None or activity["actual_finish_day"] >= report["day"]),
                 f"{path}.work[{j}]", "names an activity that was not under way that day")
        for j, row in enumerate(report["deliveries"]):
            if row["delivery"] is not None:
                delivery = deliveries.get(row["delivery"])
                need(delivery is not None and delivery["received_day"] == report["day"], f"{path}.deliveries[{j}]", "a named delivery arrived that day")
        for j, row in enumerate(report["visitors"]):
            need(row["company"] in companies, f"{path}.visitors[{j}]", "names no company")
        for j, row in enumerate(report["delays"]):
            need(row["blocker"] in (None, *blockers), f"{path}.delays[{j}]", "names no blocker")
    return out


WAVE1_RULES = (check_prov_programme, check_prov_approved_sets, check_prov_handover, check_prov_decisions, check_prov_samples,
               check_prov_hints, check_prov_chat, check_prov_quality, check_prov_attendance,
               check_prov_letters, check_prov_daily)


def _permissions_of(persona: dict) -> set[str]:
    grants, baseline, _ = demo_access.role_grants()
    roles = [persona["role"], *persona.get("extra_roles", [])]
    return set(baseline).union(*(grants.get(role, frozenset()) for role in roles))


# Stamp application kind -> (purpose of the stamp definition, submittal field naming who applies it, permission it needs).
STAMP_KINDS = {
    "submission": ("submission", "contractor_company", "submittal:submit"),
    "forwarding": ("review", "contractor_company", "submittal:check"),
    "review": ("review", "reviewer_company", "submittal:review"),
}
# Automatic trigger of a submittal hand-off -> (purpose, stamp kind of the same moment, sender field, recipient field).
HANDOFFS = {
    "submit": ("for_approval", "submission", "contractor_company", "reviewer_company"),
    "forward": ("for_approval", "forwarding", "contractor_company", "reviewer_company"),
    "return": ("for_information", "review", "reviewer_company", "contractor_company"),
}


def check_document_exchange(doc: dict) -> list[Finding]:
    """U-43 and U-47: stamps and transmittals that fit their submittals, companies, signatories and dates."""
    base = "$.provisional_document_exchange"
    section = _prov(doc, "provisional_document_exchange")
    if not section:
        return [Finding("PROV-EXCHANGE", base, "the demo needs the stamps and transmittals")]
    out: list[Finding] = []

    def need(condition: bool, path: str, message: str) -> None:
        if not condition:
            out.append(Finding("PROV-EXCHANGE", f"{base}.{path}", message))

    applied = _check_stamps(doc, section, need)
    _check_transmittals(doc, section, applied, need)
    return out


def _check_stamps(doc: dict, section: dict, need: Callable[[bool, str, str], None]) -> dict[tuple[str, str], int]:
    """Check stamps and their applications; return the day of each (submittal, kind) applied."""
    companies, personas = _companies(doc), _personas(doc)
    submittals = {s["id"]: s for s in _items(doc, "submittals")}
    stamps = {s["id"]: s for s in section["stamps"]}
    active: set[tuple[str, str]] = set()
    for i, stamp in enumerate(section["stamps"]):
        path = f"stamps[{i}]"
        need(companies.get(stamp["company"], {}).get("access_mode") == "user", f"{path}.company", "a stamp belongs to a company with users")
        if stamp["status"] == "active":
            key = (stamp["company"], stamp["purpose"])
            need(key not in active, path, "one active stamp per company and purpose")
            active.add(key)
        for signatory in stamp["signatories"]:
            persona = personas.get(signatory)
            need(bool(persona) and persona["company"] == stamp["company"] and "stamp:apply" in _permissions_of(persona),
                 f"{path}.signatories", f"{signatory} must be a persona of the company who holds stamp:apply")

    applied: dict[tuple[str, str], int] = {}
    for i, application in enumerate(section["stamp_applications"]):
        path = f"stamp_applications[{i}]"
        stamp, submittal = stamps.get(application["stamp"]), submittals.get(application["submittal"])
        if stamp is None or submittal is None:
            need(False, path, "names an unknown stamp or submittal")
            continue
        kind, letter, day = application["kind"], application["outcome_letter"], application["day"]
        purpose, company_field, permission = STAMP_KINDS[kind]
        signer = personas.get(application["applied_by"])
        need(stamp["status"] == "active" and application["applied_by"] in stamp["signatories"], path, "a signatory applies an active stamp")
        need(bool(signer) and permission in _permissions_of(signer), f"{path}.applied_by", f"needs {permission} for a {kind} stamp")
        need(stamp["purpose"] == purpose and stamp["company"] == submittal[company_field], f"{path}.stamp",
             f"a {kind} stamp is the {purpose} stamp of the {company_field.replace('_', ' ')}")
        need(application["revision"] == submittal["revision"], f"{path}.revision", "is the submittal's revision")
        if kind == "submission":
            need(letter is None and day == submittal["submitted_day"], path, "carries no code and is applied on the day of submission")
        elif kind == "forwarding":
            need(letter in ("A", "B"), f"{path}.outcome_letter", "only a forward outcome (A or B) is stamped")
        else:
            need(letter == submittal["review_code"], f"{path}.outcome_letter", "a review stamp carries the review code")
        need(submittal["submitted_day"] <= day <= 0, f"{path}.day", "is after the submission and not in the future")
        applied[(application["submittal"], kind)] = day

    for target, kind in list(applied):
        if submittals[target]["subcontractor_company"] and kind in ("submission", "review"):
            forwarded = applied.get((target, "forwarding"))
            need(forwarded is not None, "stamp_applications", f"{target} has a subcontractor and needs a forwarding stamp")
            need(kind != "review" or forwarded is None or forwarded <= applied[(target, kind)], "stamp_applications",
                 "the review comes after the forward")
    return applied


def _check_transmittals(doc: dict, section: dict, applied: dict[tuple[str, str], int], need: Callable[[bool, str, str], None]) -> None:
    companies, personas = _companies(doc), _personas(doc)
    submittals = {s["id"]: s for s in _items(doc, "submittals")}
    documents = {d["id"]: d for d in _items(doc, "documents")}
    refs: set[str] = set()
    sent: set[tuple[str, str]] = set()
    for i, transmittal in enumerate(section["transmittals"]):
        path = f"transmittals[{i}]"
        ref, origin, trigger, day = (transmittal[k] for k in ("ref", "origin", "trigger", "issued_day"))
        need(bool(re.fullmatch(r"TMT-[A-Z]{2}-\d{4}", ref)) and ref not in refs, f"{path}.ref", "is a unique TMT-XX-0000 number")
        need(all((other["issued_day"] - day) * (other["ref"] > ref) >= 0 for other in section["transmittals"]), f"{path}.ref",
             "numbers follow the issue date")
        need(day <= 0, f"{path}.issued_day", "is not in the future")
        refs.add(ref)
        source, targets = transmittal["from_company"], transmittal["to_companies"]
        for company in (source, *targets):
            need(companies.get(company, {}).get("access_mode") == "user", path, f"{company} is not a company with users")
        need(source not in targets, path, "no transmittal to its own sender")
        if origin == "automatic":
            need(trigger is not None and len(targets) == 1 and transmittal["issued_by"] is None, path,
                 "the system issues an automatic transmittal for one trigger to one recipient")
        else:
            sender = personas.get(transmittal["issued_by"] or "")
            need(trigger is None and bool(sender) and sender["company"] == source
                 and {"transmittal:create", "transmittal:send"} <= _permissions_of(sender), path,
                 "a person of the sender who holds transmittal:create and transmittal:send issues it, with no trigger")
        if trigger == "issue_for_construction":
            need(transmittal["purpose"] == "for_construction", f"{path}.purpose", "is for_construction")
        for item in transmittal["items"]:
            collection, _, target = item["record"].partition(":")
            if collection == "documents" and target in documents:
                document = documents[target]
                need(item["revision"] == document["revision"], f"{path}.items", f"{target} is at another revision")
                need(day >= document["issued_day"], f"{path}.issued_day", f"{target} was not yet issued")
                if trigger == "issue_for_construction":
                    need((document["kind"], document["status"]) == ("drawing", "published"), f"{path}.items",
                         "only a published drawing is issued for construction")
                    need(document["owner_company"] == source, f"{path}.from_company", "its owner issues it for construction")
                continue
            submittal = submittals.get(target) if collection == "submittals" else None
            if submittal is None:
                need(False, f"{path}.items", f"unknown item {item['record']}")
                continue
            need(item["revision"] == str(submittal["revision"]), f"{path}.items", f"{target} is at another revision")
            if trigger in HANDOFFS:
                purpose, kind, from_field, to_field = HANDOFFS[trigger]
                need(transmittal["purpose"] == purpose, f"{path}.purpose", f"a {trigger} is {purpose}")
                need((source, targets) == (submittal[from_field], [submittal[to_field]]), path,
                     "goes between the submitting company and the reviewer")
                need(applied.get((target, kind)) == day, f"{path}.issued_day", f"is the day of the {kind} stamp")
                sent.add((target, kind))
    for target, kind in applied:
        # With a subcontractor the submit opens the contractor's own step, so the forward is the first hand-off.
        if kind != "submission" or not submittals[target]["subcontractor_company"]:
            need((target, kind) in sent, "transmittals", f"every stamped hand-off has its transmittal ({target}, {kind})")

PRECHECK_CODES = {
    "title_block_present": {"TITLE_BLOCK_FIELD_MISSING"},
    "revision_scheme": {"REVISION_NOT_IN_SCHEME", "REVISION_UNEXPECTED"},
    "file_name_convention": {"FILE_NAME_PATTERN_MISMATCH"},
    "stamp_present": {"STAMP_NOT_AVAILABLE"},
}


def check_pre_submission(doc: dict) -> list[Finding]:
    """U-48a and U-49a: an indexed specification submittal, and a draft that the checks would block."""
    base = "$.provisional_pre_submission"
    section = _prov(doc, "provisional_pre_submission")
    if not section:
        return [Finding("PROV-PRESUBMIT", base, "the demo needs the specification index and a blocked draft")]
    out: list[Finding] = []

    def need(condition: bool, path: str, message: str) -> None:
        if not condition:
            out.append(Finding("PROV-PRESUBMIT", f"{base}.{path}", message))

    companies, personas = _companies(doc), _personas(doc)

    def of_class(company: str, party_class: str) -> bool:
        kind = companies.get(company, {}).get("party_type")
        return PARTY_CATALOGUE.get(kind, ("",))[0] == party_class

    need(of_class(section["spec_index_loaded_by"], "consultant"), "spec_index_loaded_by", "a consultant loads the index")
    numbers = [row["section_no"] for row in section["spec_sections"]]
    need(len(numbers) == len(set(numbers)), "spec_sections", "section numbers are unique in the project")
    taken = {s["number"] for s in _items(doc, "submittals")}
    for name in ("specification_submittals", "precheck_drafts"):
        for i, row in enumerate(section[name]):
            path = f"{name}[{i}]"
            need(row["number"] not in taken, f"{path}.number", "submittal numbers are unique")
            taken.add(row["number"])
            need(of_class(row["contractor_company"], "contractor"), f"{path}.contractor_company", "a contractor submits")
            need(of_class(row["reviewer_company"], "consultant"), f"{path}.reviewer_company", "a consultant reviews")
    for i, row in enumerate(section["specification_submittals"]):
        need(row["section_no"] in numbers, f"specification_submittals[{i}].section_no", "is not in the index (SPEC_SECTION_UNKNOWN)")

    settings = {row["check_key"]: row for row in section["precheck_settings"]}
    need(len(settings) == len(section["precheck_settings"]), "precheck_settings", "one setting per check")
    for i, draft in enumerate(section["precheck_drafts"]):
        path = f"precheck_drafts[{i}]"
        preparer = personas.get(draft["prepared_by"])
        need(bool(preparer) and preparer["company"] == draft["contractor_company"] and "submittal:create" in _permissions_of(preparer),
             f"{path}.prepared_by", "a person of the submitting company who holds submittal:create")
        blocked = False
        for result in draft["results"]:
            setting = settings.get(result["check_key"])
            need(bool(setting) and draft["kind"] in setting["kinds"], f"{path}.results", f"{result['check_key']} is not set for the kind")
            need(result["detail_code"] in PRECHECK_CODES[result["check_key"]], f"{path}.results", "the detail code belongs to another check")
            blocked = blocked or bool(setting) and setting["severity"] == "block"
        need(blocked, f"{path}.results", "the demo draft fails at least one blocking check")
        failed = {r["check_key"] for r in draft["results"]}
        need("title_block_present" in failed, f"{path}.title_block_missing", "a missing field fails title_block_present")
    return out


# Delivery line state -> (inspection outcomes it needs, inspection statuses it needs). States not listed have no inspection.
LINE_INSPECTIONS = {
    "awaiting_inspection": ({None}, {"submitted", "scheduled"}),
    "accepted": ({"pass", "pass_with_comments"}, {"inspected", "closed"}),
    "inspected_unlinked": ({"pass", "pass_with_comments"}, {"inspected", "closed"}),
    "quarantined": ({"fail"}, {"inspected", "closed"}),
}
APPROVED_CODES = {"A", "B"}


def check_deliveries(doc: dict) -> list[Finding]:
    """U-51: a line's state follows its inspection, only accepted goods are stock, and every balance is its ledger."""
    out: list[Finding] = []

    def need(condition: bool, path: str, message: str) -> None:
        if not condition:
            out.append(Finding("DELIVERY", path, message))

    submittals = {s["id"]: s for s in _items(doc, "submittals")}
    inspections = {w["id"]: w for w in _items(doc, "inspections")}
    lines: dict[str, tuple[dict, dict]] = {}
    for i, delivery in enumerate(_items(doc, "deliveries")):
        received_on = delivery["received_day"]
        need((delivery["delivery_note_no"] is None) == (received_on is None), f"$.deliveries[{i}]", "a received delivery has its note number")
        need(delivery["quantity"] == sum(line["expected_qty"] for line in delivery["lines"]), f"$.deliveries[{i}]", "quantity is the sum of its lines")
        for j, line in enumerate(delivery["lines"]):
            path, state = f"$.deliveries[{i}].lines[{j}]", line["line_state"]
            lines[line["id"]] = (delivery, line)
            need((state == "expected") == (line["received_qty"] is None) == (received_on is None), path, "only an expected line is not yet received")
            need(line["submittal"] is None or line["submittal"] in submittals, path, "names an unknown submittal")
            need(state == "expected" or line["submittal"] is None or submittals.get(line["submittal"], {}).get("review_code") in APPROVED_CODES,
                 path, "a material is not received before its submittal is approved")
            need(line["submittal"] is not None or state in ("expected", "received", "inspected_unlinked"), path,
                 "without a material submittal nothing is inspected into stock")
            if state not in LINE_INSPECTIONS:
                need(line["mir"] is None, path, "has no inspection yet")
                continue
            inspection = inspections.get(line["mir"] or "")
            outcomes, statuses = LINE_INSPECTIONS[state]
            need(bool(inspection) and inspection["number"].startswith("MIR-") and inspection["outcome"] in outcomes
                 and inspection["status"] in statuses, path, f"a {state} line needs a material inspection that says so")
            if inspection and inspection["status"] in ("inspected", "closed"):
                need(received_on is not None and received_on <= inspection["scheduled_day"] <= 0, path, "is inspected after receipt and not in the future")
            if state == "accepted":
                need(submittals.get(line["submittal"], {}).get("review_code") in APPROVED_CODES, path, "only an approved material is accepted")
    _check_stock(doc, lines, submittals, inspections, need)
    return out


def _check_stock(doc: dict, lines: dict, submittals: dict, inspections: dict, need: Callable[[bool, str, str], None]) -> None:
    personas = _personas(doc)
    balances = {b["id"]: b for b in _items(doc, "site_stock")}
    held: dict[tuple[str, str, str], float] = {}
    for delivery, line in lines.values():
        if submittals.get(line["submittal"], {}).get("review_code") in APPROVED_CODES and line["line_state"] in ("awaiting_inspection", "quarantined"):
            key = (delivery["holder_company"], line["submittal"], line["line_state"])
            held[key] = held.get(key, 0) + line["received_qty"]
    seen: set[tuple[str, str]] = set()
    for i, balance in enumerate(_items(doc, "site_stock")):
        path = f"$.site_stock[{i}]"
        key = (balance["holder_company"], balance["submittal"])
        need(key not in seen, path, "one balance per holder and material")
        seen.add(key)
        need(submittals.get(balance["submittal"], {}).get("review_code") in APPROVED_CODES, path, "stock is only of an approved material")
        for state in ("awaiting_inspection", "quarantined"):
            need(balance[state] == held.get((*key, state), 0), f"{path}.{state}", "is the sum of the delivery lines in that state")
    need({(h, s) for h, s, _ in held} <= seen, "$.site_stock", "every held approved material has a balance")

    running = dict.fromkeys(balances, 0)
    received: list[str] = []
    ledger = list(enumerate(_items(doc, "site_stock_ledger")))
    for i, entry in sorted(ledger, key=lambda pair: pair[1]["day"]):
        path, balance = f"$.site_stock_ledger[{i}]", balances.get(entry["balance"])
        if balance is None:
            need(False, path, "names an unknown balance")
            continue
        kind, quantity = entry["movement_type"], entry["qty_delta"]
        running[balance["id"]] += quantity
        need(running[balance["id"]] >= 0, path, "stock never goes below zero")
        need(entry["day"] <= 0 and quantity != 0, path, "moves a quantity and is not in the future")
        if kind == "receipt":
            delivery, line = lines.get(entry["delivery_line"], (None, None))
            need(bool(line) and line["line_state"] == "accepted" and quantity == line["received_qty"]
                 and (delivery["holder_company"], line["submittal"]) == (balance["holder_company"], balance["submittal"]), path,
                 "a receipt is the accepted quantity of its delivery line")
            need(entry["delivery_line"] not in received, path, "a line is received once")
            received.append(entry["delivery_line"])
            inspection = inspections.get((line or {}).get("mir") or "")
            need(not inspection or entry["day"] >= (inspection["scheduled_day"] or 0), path, "stock waits for the inspection")
            continue
        actor = personas.get(entry["actor"] or "")
        permission = "site_stock:issue" if kind == "issue" else "site_stock:adjust"
        need(bool(actor) and actor["company"] == balance["holder_company"] and permission in _permissions_of(actor), path,
             f"a person of the holder who holds {permission}")
        if kind == "issue":
            need(quantity < 0 and entry["package_ref"] is not None, path, "an issue takes quantity out for a package")
        else:
            need(entry["adjustment_kind"] is not None and len(entry["reason"] or "") >= 10, path, "an adjustment has a kind and a reason")
    accepted = {i for i, (_, line) in lines.items() if line["line_state"] == "accepted"}
    need(accepted <= set(received), "$.site_stock_ledger", "every accepted line has its receipt")
    for i, balance in enumerate(_items(doc, "site_stock")):
        need(running[balance["id"]] == balance["on_hand"], f"$.site_stock[{i}].on_hand", "is the sum of its ledger")


# The calendar story (dashboards-and-reports.md section 11.8): the viewer opens the month view, and the
# other persona has a meeting that the viewer must never see.
CALENDAR_VIEWER = "u-ibrahim"
CALENDAR_OTHER = "u-tomas"
CONSTRUCTION_TENDER_KINDS = {"mep_contract", "subcontract"}  # tender.md section 2.3: what may be tendered during construction


def _with_calendar_meetings(doc: dict) -> dict:
    """A copy of ``doc`` whose meetings include those of ``provisional_calendar``."""
    extra = _prov(doc, "provisional_calendar").get("meetings", [])
    return {**doc, "meetings": [*_items(doc, "meetings"), *extra]} if extra else doc


def check_calendar(doc: dict) -> list[Finding]:
    """U-44: what the month view shows, and what it must not show. ``doc`` has the merged meetings."""
    base = "$.provisional_calendar"
    section = _prov(doc, "provisional_calendar")
    if not section:
        return [Finding("PROV-CALENDAR", base, "the demo needs the calendar records")]
    out: list[Finding] = []

    def need(condition: bool, path: str, message: str) -> None:
        if not condition:
            out.append(Finding("PROV-CALENDAR", path, message))

    companies, personas = _companies(doc), _personas(doc)
    contracts = {c["id"]: c for c in _items(doc, "contracts")}
    viewer_company = personas.get(CALENDAR_VIEWER, {}).get("company")

    for i, meeting in enumerate(_items(doc, "meetings")):
        path = f"$.meetings[{i}]"
        need(meeting["chair"] in meeting["attendees"], f"{path}.chair", "the chair attends the meeting")
        need(meeting["status"] != "scheduled" or meeting["scheduled_day"] > 0, f"{path}.scheduled_day", "a scheduled meeting is in the future")
    for i, meeting in enumerate(section["meetings"]):
        path = f"{base}.meetings[{i}]"
        need(all(personas.get(a, {}).get("company") != viewer_company for a in meeting["attendees"]), f"{path}.attendees",
             f"nobody from the company of {CALENDAR_VIEWER} attends, so it never reaches that calendar")
        need(CALENDAR_OTHER in meeting["attendees"], f"{path}.attendees", f"{CALENDAR_OTHER} attends, so it shows in that calendar")
        need(meeting["status"] == "scheduled", f"{path}.status", "a calendar meeting is upcoming")
    need(any(m["status"] == "scheduled" and CALENDAR_VIEWER in m["attendees"] for m in _items(doc, "meetings")),
         "$.meetings", f"{CALENDAR_VIEWER} needs an upcoming meeting")

    inspections = _items(doc, "inspections")
    for i, inspection in enumerate(inspections):
        need(inspection["status"] != "scheduled" or (inspection["scheduled_day"] or 0) > 0,
             f"$.inspections[{i}].scheduled_day", "a scheduled inspection has an upcoming day")
    booked = [w["id"] for w in inspections if w["status"] == "scheduled"]
    need(any(i.startswith("wir-") for i in booked), "$.inspections", "needs a booked work inspection")
    need(any(i.startswith("mir-") for i in booked), "$.inspections", "needs a booked material inspection")
    need(any(w["status"] == "submitted" and w["id"].startswith("wir-") for w in inspections), "$.inspections",
         "needs a work inspection with no slot, listed as unscheduled")
    visits = _prov(doc, "provisional_approvals").get("authority_inspections", [])
    for i, visit in enumerate(visits):
        # The assistant answers that none is booked (10-provisional-assistant.yaml, aq-005).
        need(visit["scheduled_day"] <= 0, f"$.provisional_approvals.authority_inspections[{i}].scheduled_day",
             "no authority inspection is booked ahead")
    need(any(v["outcome"] == "fail" and -7 <= v["scheduled_day"] < 0 and CALENDAR_VIEWER in v["attended_by"] for v in visits),
         "$.provisional_approvals.authority_inspections", f"{CALENDAR_VIEWER} needs a failed authority visit in the past week")

    need(any(v["outcome"] == "fail" and CALENDAR_OTHER in v["attended_by"] for v in visits),
         "$.provisional_approvals.authority_inspections", f"{CALENDAR_OTHER} attended the failed visit, so it shows in that calendar")
    need(not any(v["outcome"] != "fail" and CALENDAR_OTHER in v["attended_by"] for v in visits)
         and not any(CALENDAR_OTHER in (w["requested_by"], w["inspector"]) for w in inspections),
         "$.inspections", f"{CALENDAR_OTHER} has no visit or inspection that others booked")

    project = doc["project"]
    need(project["start_day"] <= 0 < project["handover_day"], "$.project", "the open tender assumes a project in construction")
    taken = {b["name"] for b in _prov(doc, "provisional_tender").get("tender", {}).get("bidders", [])}
    taken |= {c["name"] for c in companies.values()}
    taken_keys = {"".join(_tokens(fold(name))) for name in taken}
    rest = {key: value for key, value in doc.items() if key != "provisional_calendar"}
    for i, tender in enumerate(section["open_tenders"]):
        path = f"{base}.open_tenders[{i}]"
        need(tender["kind"] in CONSTRUCTION_TENDER_KINDS, f"{path}.kind", "this kind of tender cannot be created during construction")
        need(tender["kind"] == "subcontract", f"{path}.kind", "only a subcontract tender is hidden from the client and the consultants")
        parent = contracts.get(tender["parent_contract"], {})
        need(parent.get("kind") == "main_contract", f"{path}.parent_contract", "the parent is a main contract")
        contractor = tender["employer_company"]
        need(contractor in parent.get("parties", []) and companies.get(contractor, {}).get("party_type") == "main_contractor",
             f"{path}.employer_company", "the employer is the main contractor of the parent contract")
        need(tender["run_by_company"] == contractor, f"{path}.run_by_company",
             "the main contractor runs it, so no client, PMC or consultant company can see it")
        runner = personas.get(tender["runner"], {})
        need(runner.get("company") == tender["run_by_company"] and "tender_runner" in runner.get("extra_roles", []),
             f"{path}.runner", "the runner belongs to the running company and holds tender_runner")
        for where, text in _walk_strings(rest):
            if tender["id"] in text or tender["title"] in text:
                out.append(Finding("PROV-CALENDAR", where, f"names {tender['id']}, which only the main contractor may learn of"))
        need(tender["issued_day"] <= 0 < tender["clarification_deadline_day"] < tender["bid_deadline_day"], path,
             "issued already, then the clarification deadline and the bid deadline, both still ahead")
        for field in ("title", "scope_label"):
            need(not _money(tender[field]), f"{path}.{field}", "no money in text (L-039)")
        names = [b["name"] for b in tender["invited_bidders"]]
        need(len(set(names)) == len(names), f"{path}.invited_bidders", "each organisation is invited once")
        need(len(names) <= 3, f"{path}.invited_bidders", "two or three firms are invited")
        for j, name in enumerate(names):
            need("".join(_tokens(fold(name))) not in taken_keys, f"{path}.invited_bidders[{j}].name",
                 "an invited firm is new: not a company of the project (no login, L-061) or a main works bidder")
    return out


# ---------------------------------------------------------------------------
# Consistency between records: a site engineer reads every one of them.
# ---------------------------------------------------------------------------

FLOOR_RE = re.compile(r"\bL(\d{1,2})\b")
DAY_TEXT_RE = re.compile(r"\bdays? [-+]?\d+\b", re.IGNORECASE)
PLACEHOLDER_RE = re.compile(r"\{date:-?\d+\}")
RECORD_CODE_RE = re.compile(r"(?<![-\w])(?:SUB|RFI|WIR|MIR|ACT|MOM|VAR|DEV|TMT|NCR|DEC|CLO|MCK|BP|NOC|IC)-(?!LH-)[A-Z0-9]")
MEETING_RE = re.compile(r"\bmeeting (\d+)\b", re.IGNORECASE)
FINISHED_WORK_CATEGORIES = {"as_built_drawing", "test_commissioning_certificate"}


@_per_text
def _named_floors(text: str) -> tuple[int, ...]:
    return tuple(int(n) for n in FLOOR_RE.findall(text))


def check_text_of_records(doc: dict) -> list[Finding]:
    """Floors exist, one project code is used, and no text a person reads speaks in seed day numbers."""
    out: list[Finding] = []
    floors = doc["project"]["floors"]
    rfi_numbers = {r["number"] for r in doc.get("rfis", [])}
    for path, text in _walk_strings(doc):
        # {due:RFI-...} is the due date of a request that exists, filled by the page that shows it.
        if "{due:" in text:
            for number in rfi_numbers:
                text = text.replace("{due:" + number + "}", "")
        if any(n > floors for n in _named_floors(text)):
            out.append(Finding("FLOORS", path, f"names a floor above L{floors}, the top floor of the building"))
        if DAY_TEXT_RE.search(text):
            out.append(Finding("DAY-TEXT", path, "says 'day N': write {date:N}, which the seed runner turns into a date"))
        if "{" in PLACEHOLDER_RE.sub("", text) or "}" in PLACEHOLDER_RE.sub("", text):
            out.append(Finding("DAY-TEXT", path, "the only placeholder is {date:N}, with N a whole number of days"))
        if RECORD_CODE_RE.search(text):
            out.append(Finding("RECORD-CODE", path, "every record number carries the project code LH"))
    return out


def check_sequence(doc: dict) -> list[Finding]:
    """Numbers rise with the dates they were given: RFIs, and submittals of one type that were never revised."""
    out: list[Finding] = []

    def rising(records: list[tuple[int, str]], path: str) -> None:
        numbers = [number for _, number in sorted(records)]
        if numbers != sorted(numbers):
            out.append(Finding("RECORD-CODE", path, f"numbers must rise with the dates, in date order they are {numbers}"))

    rising([(r["raised_day"], r["number"]) for r in _items(doc, "rfis")], "$.rfis")
    by_type: dict[str, list[tuple[int, str]]] = {}
    for s in _items(doc, "submittals"):
        if s["revision"] == 0 and s["submitted_day"] is not None:
            by_type.setdefault(s["number"].rsplit("-", 1)[0], []).append((s["submitted_day"], s["number"]))
    for records in by_type.values():
        rising(records, "$.submittals")
    return out


def check_work_timing(doc: dict) -> list[Finding]:
    """No work is inspected after it finished, and nothing is certified or drawn as built before it finished."""
    out: list[Finding] = []
    activities = {a["id"]: a for a in _prov(doc, "provisional_programme").get("activities", [])}
    for i, w in enumerate(_items(doc, "inspections")):
        path = f"$.inspections[{i}].activity"
        if not w["number"].startswith("WIR-"):
            continue
        activity = activities.get(w.get("activity", ""))
        if activity is None:
            out.append(Finding("INSPECTION-TIMING", path, "a work inspection names the programme activity it inspects"))
            continue
        finished = activity["actual_finish_day"]
        if finished is not None and (w["scheduled_day"] is None or w["scheduled_day"] > finished):
            out.append(Finding("INSPECTION-TIMING", path, f"inspects {activity['name']!r}, which was already finished"))
    for i, item in enumerate(_prov(doc, "provisional_handover").get("items", [])):
        path = f"$.provisional_handover.items[{i}]"
        if item.get("activity") is not None and item["activity"] not in activities:
            out.append(Finding("REF", f"{path}.activity", f"{item['activity']!r} is not a programme activity"))
        if item["category"] in FINISHED_WORK_CATEGORIES and item["status"] not in ("draft", "not_applicable"):
            activity = activities.get(item.get("activity", ""))
            if activity is None or activity["actual_finish_day"] is None:
                out.append(Finding("CLOSEOUT-TIMING", path, "an as-built or commissioning item is past draft only when its activity is finished"))
    return out


def check_story_records(doc: dict) -> list[Finding]:
    """A story step that decides something names its record, and that record waits for exactly that decision."""
    out: list[Finding] = []
    personas = _personas(doc)
    tender = _prov(doc, "provisional_tender").get("tender")
    records = {
        "material_samples": {r["id"]: r for r in _prov(doc, "provisional_material_samples").get("samples", [])},
        "ncrs": {r["id"]: r for r in _prov(doc, "provisional_quality").get("ncrs", [])},
        "tenders": {tender["id"]: tender} if tender else {},
    }
    evaluating = ("tenders", lambda r, p: r["stage"] == "evaluation", "a tender that is being evaluated")
    needs = {
        "submittal:approve": ("material_samples", lambda r, p: r["status"] == "in_review" and r["reviewer_company"] == p["company"],
                              "a sample that waits for this person's company"),
        "ncr:decide_cost": ("ncrs", lambda r, p: r["cost_state"] == "pending_decision", "an NCR whose cost is not yet decided"),
        "tender_evaluation:score": evaluating,
        "tender_award:recommend": evaluating,
        "tender_award:approve": evaluating,
    }
    for i, story in enumerate(_items(doc, "demo_stories")):
        for j, step in enumerate(story["steps"]):
            path = f"$.demo_stories[{i}].steps[{j}]"
            record = None
            collection = None
            if step.get("record") is not None:
                collection, _, ident = step["record"].partition(":")
                record = records.get(collection, {}).get(ident)
                if record is None:
                    out.append(Finding("STORY-RECORD", f"{path}.record", f"{step['record']!r} is not a record of the seed"))
                    continue
            need = needs.get(step["permission"])
            if need is None:
                continue
            wanted, ready, words = need
            if record is None or collection != wanted or not ready(record, personas[step["persona"]]):
                out.append(Finding("STORY-RECORD", path, f"{step['permission']} needs {words}"))
    return out


def check_minutes(doc: dict) -> list[Finding]:
    """A message quotes a meeting only after that meeting was held."""
    out: list[Finding] = []
    held = {}
    for meeting in _items(doc, "meetings"):
        number = re.search(r"no\. (\d+)", meeting["title"])
        if number:
            held[int(number.group(1))] = meeting["held_day"]
    chat = _prov(doc, "provisional_chat")
    for kind in ("threads", "channels"):
        for i, conversation in enumerate(chat.get(kind, [])):
            for j, message in enumerate(conversation["messages"]):
                for number in MEETING_RE.findall(message["body"]):
                    day = held.get(int(number))
                    if day is None or message["sent_day"] < day:
                        out.append(Finding("MINUTES", f"$.provisional_chat.{kind}[{i}].messages[{j}].body",
                                           f"quotes meeting {number} before it was held"))
    return out


def check_inspectors(doc: dict) -> list[Finding]:
    """Whoever is named to inspect can record the result: WIR needs wir:inspect, MIR needs mir:inspect."""
    out: list[Finding] = []
    personas = _personas(doc)
    for i, w in enumerate(_items(doc, "inspections")):
        permission = f"{w['number'].split('-')[0].lower()}:inspect"
        if w["inspector"] is not None and permission not in _permissions_of(personas[w["inspector"]]):
            out.append(Finding("INSPECTOR", f"$.inspections[{i}].inspector", f"{w['inspector']} does not hold {permission}"))
    return out


ENGINEER_REVIEWED_SYSTEMS = {"hvac", "plumbing", "electrical_boards"}


def check_trade_chain(doc: dict) -> list[Finding]:
    """Orders, deliveries, escalation and review follow who appointed whom."""
    out: list[Finding] = []
    companies = _companies(doc)

    def appointer(ident: str) -> str | None:
        return companies.get(ident, {}).get("appointed_by")

    contracts = _items(doc, "contracts")
    for i, contract in enumerate(contracts):
        if contract["kind"] == "supply_order" and contract["parties"][0] != appointer(contract["parties"][1]):
            out.append(Finding("SUPPLY", f"$.contracts[{i}].parties", "a supply order is placed by the company that appointed the supplier"))
    ordered = {c["parties"][1]: c["title"].split()[0] for c in contracts if c["kind"] == "supply_order"}
    for i, delivery in enumerate(_items(doc, "deliveries")):
        supplier = delivery["supplier_company"]
        if delivery["buyer_company"] != appointer(supplier):
            out.append(Finding("SUPPLY", f"$.deliveries[{i}].buyer_company", "the buyer is the company that appointed the supplier"))
        if supplier in ordered and not delivery["material"].startswith(ordered[supplier]):
            out.append(Finding("SUPPLY", f"$.deliveries[{i}].supplier_company",
                               f"holds an {ordered[supplier].lower()} supply order, and this material is not {ordered[supplier].lower()}"))
    packages = {p["id"]: p["company"] for p in _items(doc, "work_packages")}
    for i, row in enumerate(_prov(doc, "provisional_responsibility").get("rows", [])):
        company = packages.get(row.get("work_package"))
        if row["kind"] == "escalation_contact" and companies.get(company, {}).get("party_type") in SUBCONTRACTOR_TYPES:
            buyers = {c["parties"][0] for c in contracts if c["parties"][1] == company}
            if row["organisation"] not in buyers:
                out.append(Finding("SUPPLY", f"$.provisional_responsibility.rows[{i}].organisation",
                                   "a subcontractor's work is escalated to the company that holds its contract"))
    engineers = {c["parties"][1]: r["company"] for c in contracts if c["kind"] == "main_contract"
                 and companies.get(c["parties"][1], {}).get("specialism") == "mep"
                 for r in c["contract_roles"] if r["role"] == "engineer"}
    for i, s in enumerate(_items(doc, "submittals")):
        # The MEP engineer reviews the MEP contractor's own work and its air, water and power packages.
        subcontractor = companies.get(s["subcontractor_company"], {})
        if s["subcontractor_company"] and subcontractor.get("system") not in ENGINEER_REVIEWED_SYSTEMS:
            continue
        engineer = engineers.get(s["contractor_company"])
        if engineer is not None and s["reviewer_company"] != engineer:
            out.append(Finding("REVIEWER", f"$.submittals[{i}].reviewer_company", f"the engineer of that contract, {engineer}, reviews it"))
    return out


def check_order_of_events(doc: dict) -> list[Finding]:
    """Nothing is dated before what it depends on."""
    out: list[Finding] = []

    def need(condition: bool, path: str, message: str) -> None:
        if not condition:
            out.append(Finding("EVENT-ORDER", path, message))

    approvals = _prov(doc, "provisional_approvals").get("approvals", [])
    decided = {a["id"]: a["decided_day"] for a in approvals}
    activities = {a["id"]: a for a in _prov(doc, "provisional_programme").get("activities", [])}
    for i, a in enumerate(approvals):
        path = f"$.provisional_approvals.approvals[{i}].submitted_day"
        for before in a["prerequisites"]:
            need(a["submitted_day"] is None or (decided.get(before) is not None and a["submitted_day"] >= decided[before]),
                 path, f"is submitted before its prerequisite {before} is decided")
        if "completion" in a["title"].lower():
            finished = activities.get(a.get("activity", ""), {}).get("actual_finish_day")
            need(finished is not None and (a["submitted_day"] is None or a["submitted_day"] >= finished),
                 path, "a completion is submitted after the activity it names has finished")
    inspections = _all_inspections(doc)
    for i, ncr in enumerate(_prov(doc, "provisional_quality").get("ncrs", [])):
        path = f"$.provisional_quality.ncrs[{i}].raised_day"
        collection, _, ident = (ncr["source"] or "").partition(":")
        if collection == "inspections":
            need(ncr["raised_day"] >= inspections[ident]["scheduled_day"], path, "is raised before the inspection that failed")
        if _companies(doc)[ncr["responsible_company"]]["party_type"] == "supplier":
            arrived = [d["received_day"] for d in _items(doc, "deliveries")
                       if d["supplier_company"] == ncr["responsible_company"] and d["received_day"] is not None]
            need(bool(arrived) and ncr["raised_day"] >= min(arrived), path, "is raised before anything of that supplier arrived")
    for i, action in enumerate(_items(doc, "actions")):
        path = f"$.actions[{i}]"
        if "book the inspection" in action["title"]:
            inspection = inspections.get(action.get("inspection", ""))
            need(bool(inspection) and action["due_day"] <= (inspection["scheduled_day"] or action["due_day"]), path,
                 "an action that books an inspection names it and is due no later than it")
    weather = _prov(doc, "provisional_site_weather")
    for i, entry in enumerate(weather.get("manual_entries", [])):
        readings = [r for r in weather.get("observations", []) if r["day"] == entry["day"]]
        for maximum, reading in (("temperature_max_c", "temperature_c"), ("humidity_max_pct", "humidity_pct"),
                                 ("wind_max_kmh", "wind_speed_kmh")):
            need(all(entry[maximum] >= r[reading] for r in readings), f"$.provisional_site_weather.manual_entries[{i}].{maximum}",
                 "a day's maximum is below a reading of that day")
    contracts = {c["id"]: c for c in _items(doc, "contracts")}
    for i, payment in enumerate(_items(doc, "payments")):
        contract = contracts[payment["contract"]]
        starts = [a["actual_start_day"] for a in activities.values()
                  if a["responsible_company"] == contract["parties"][1] and a["actual_start_day"] is not None]
        start = doc["project"]["start_day"] if contract["kind"] == "main_contract" or not starts else min(starts)
        month = int(payment["period"].split()[-1])
        need(month <= -start // 30 + 1, f"$.payments[{i}].period", f"the work of this contract is in month {-start // 30 + 1} at most")
    return out


def check_raised_deviations(doc: dict) -> list[Finding]:
    """A site check that says a deviation was raised has one."""
    deviations = _prov(doc, "provisional_variations").get("deviations", [])
    sources = {d["source"] for d in deviations}
    return [Finding("DEVIATION-LINK", f"$.provisional_material_samples.checks[{i}]", "says a deviation was raised, and none points at it")
            for i, check in enumerate(_prov(doc, "provisional_material_samples").get("checks", []))
            if check.get("deviation_status") and f"sample_checks:{check['id']}" not in sources]


def _walk_numbers(value: Any, path: str = "$"):
    if isinstance(value, dict):
        for key, item in value.items():
            if key in ("number", "ref", "code") and isinstance(item, str) and "-LH-" in item:
                yield f"{path}.{key}", item
            else:
                yield from _walk_numbers(item, f"{path}.{key}")
    elif isinstance(value, list):
        for i, item in enumerate(value):
            yield from _walk_numbers(item, f"{path}[{i}]")


def check_record_numbers(doc: dict) -> list[Finding]:
    """No two records of one collection carry the same number. A meeting and its minutes share one on purpose."""
    out, seen = [], {}
    for path, number in _walk_numbers(doc):
        key = (re.sub(r"\[\d+\]", "", path), number)
        if key in seen:
            out.append(Finding("RECORD-CODE", path, f"{number} is already the number of {seen[key]}"))
        seen[key] = path
    return out


# ---------------------------------------------------------------------------
# The quality register and the safety records behind the showcase screens.
# ---------------------------------------------------------------------------

DONE_STATES = {"inspected", "closed"}

# Who is on site of each company (the people area holds the count), and the frame: topped out on this day.
PRESENT_ON_SITE = {"gc-ironbark": 59, "mep-palmcool": 26}
TOPPING_OUT_DAY = -36
FRAME_ELEMENT = re.compile(r"^L\d+ (slab|columns)$")


def _all_inspections(doc: dict) -> dict[str, dict]:
    """The inspections of 04-operations.yaml and of the quality register, by id."""
    register = _prov(doc, "provisional_quality_register").get("inspections", [])
    return {w["id"]: w for w in [*_items(doc, "inspections"), *register]}


def check_quality_register(doc: dict) -> list[Finding]:
    """The register, its checklists, the NCR stories, the cube results and the snags agree with each other."""
    out: list[Finding] = []
    register = _prov(doc, "provisional_quality_register")
    if not register:
        return out
    base = "$.provisional_quality_register"
    companies, personas = _companies(doc), _personas(doc)
    checklists = {c["id"]: c for c in register["checklists"]}
    ncrs = {n["id"] for n in _prov(doc, "provisional_quality").get("ncrs", [])}
    linked = {kind: {r["id"] for r in _items(doc, kind)} for kind in ("documents", "deliveries", "submittals", "work_packages", "inspections")}

    def need(condition: bool, path: str, message: str) -> None:
        if not condition:
            out.append(Finding("PROV-REGISTER", path, message))

    def resolve(ref: str | None, kind: str, path: str) -> None:
        if ref is not None:
            collection, _, ident = ref.partition(":")
            need(collection == kind and ident in linked[kind], path, f"{ref!r} is not a record of {kind}")

    existing = {e["inspection"] for e in register["existing"]}
    need(existing == linked["inspections"], f"{base}.existing", "describes every inspection of 04-operations.yaml once")
    for section, rows in (("inspections", register["inspections"]), ("existing", register["existing"])):
        for i, w in enumerate(rows):
            path = f"{base}.{section}[{i}]"
            checklist = checklists.get(w["checklist"])
            need(checklist is not None, f"{path}.checklist", "names a checklist of the register")
            if checklist is not None:
                need(all(0 <= n < len(checklist["items"]) for n in w["failed_items"]), f"{path}.failed_items", "names items of its checklist")
            need(w["company"] in companies, f"{path}.company", "is a company of the project")
            need(w["supplier_company"] is None or w["supplier_company"] in companies, f"{path}.supplier_company", "is a company of the project")
            need(w["work_package"] is None or w["work_package"] in linked["work_packages"], f"{path}.work_package", "is a work package")
            resolve(w["drawing"], "documents", f"{path}.drawing")
            resolve(w["delivery"], "deliveries", f"{path}.delivery")
            resolve(w["submittal"], "submittals", f"{path}.submittal")
    # Material comes to site only once its submittal is approved (code A or B).
    submittals = {f"submittals:{s['id']}": s for s in _items(doc, "submittals")}
    for section, rows in (("inspections", register["inspections"]), ("existing", register["existing"])):
        for i, w in enumerate(rows):
            submittal = submittals.get(w["submittal"])
            if submittal is None:
                continue
            approved = submittal.get("answered_day", submittal.get("submitted_day"))
            need(submittal.get("review_code") in ("A", "B") and approved is not None and w["requested_day"] >= approved,
                 f"{base}.{section}[{i}].submittal", "no material inspection before the approval of its submittal")
    for i, w in enumerate(register["inspections"]):
        path = f"{base}.inspections[{i}]"
        done = w["status"] in DONE_STATES
        need(done == (w["outcome"] is not None), path, "an outcome is set exactly for a completed inspection")
        need((w["status"] == "submitted") == (w["scheduled_day"] is None), path, "only a submitted inspection has no slot")
        if w["scheduled_day"] is not None:
            need(w["scheduled_day"] <= 0 if done else w["scheduled_day"] >= 0, path, "a completed inspection is past, a booked one is not")
            need(w["requested_day"] <= min(w["scheduled_day"], 0), path, "is requested in the past and no later than its slot")
        need((w["outcome"] in ("fail", "pass_with_comments")) == bool(w["failed_items"]), path, "failed or commented items go with a fail or comments")
        need(not w["failed_items"] or w["comment"] is not None, path, "failed or commented items have a comment")
        need((w["kind"] == "material") == (w["material"] is not None), path, "a material inspection names its material")
        need((w["booked_time"] is None) == (w["scheduled_day"] is None), path, "a slot, and nothing else, has a booked hour")
        need(w["number"].startswith("MIR-" if w["kind"] == "material" else "WIR-"), path, "the number follows the kind")
        need(w["requested_by"] in personas and w["inspector"] in personas, path, "is requested and inspected by personas")

    details = [d["ncr"] for d in register["ncr_details"]]
    need(sorted(details) == sorted(ncrs), f"{base}.ncr_details", "tells the story of every NCR once")
    for i, d in enumerate(register["ncr_details"]):
        resolve(d["drawing"], "documents", f"{base}.ncr_details[{i}].drawing")

    for i, pour in enumerate(register["pours"]):
        path = f"{base}.pours[{i}]"
        need(pour["cast_day"] < 0 and pour["required_mpa"] > 0, path, "a pour is cast in the past")
        need(not (FRAME_ELEMENT.match(pour["element"]) or "slab" in pour["element"].lower()) or pour["cast_day"] <= TOPPING_OUT_DAY, f"{path}.cast_day", "no pour of the frame lies after topping out")
        need(pour["lab_company"] in companies, f"{path}.lab_company", "is a company of the project")
        need(len(pour["results_7"]) == (3 if pour["cast_day"] <= -7 else 0), f"{path}.results_7", "three cubes, once 7 days have passed")
        need(len(pour["results_28"]) == (3 if pour["cast_day"] <= -28 else 0), f"{path}.results_28", "three cubes, once 28 days have passed")
        results = pour["results_28"]
        below = bool(results) and min(results) < pour["required_mpa"]
        need(below == (pour["ncr"] is not None), f"{path}.ncr", "a pour with a cube below the required strength, and no other, names an NCR")
        need(pour["ncr"] is None or pour["ncr"] in ncrs, f"{path}.ncr", "is an NCR")

    rooms = {r["id"]: r for r in register["rooms"]}
    for i, snag in enumerate(register["snags"]):
        path = f"{base}.snags[{i}]"
        room = rooms.get(snag["room"])
        need(room is not None and room["x"] <= snag["x"] <= room["x"] + room["w"] and room["y"] <= snag["y"] <= room["y"] + room["h"],
             path, "the pin lies inside its room on the plan")
        need(snag["company"] in companies and snag["logged_by"] in personas, path, "names a company and a persona")
        need(snag["logged_day"] <= 0 and snag["due_day"] > snag["logged_day"], path, "is logged in the past and due after that")
    return out


def check_safety(doc: dict) -> list[Finding]:
    """Permits to work, talks, observations, incidents and the lost-time record tell one possible story."""
    out: list[Finding] = []
    safety = _prov(doc, "provisional_safety")
    if not safety:
        return out
    base = "$.provisional_safety"
    companies, personas = _companies(doc), _personas(doc)
    hazards, controls = {h["id"] for h in safety["hazards"]}, {c["id"] for c in safety["controls"]}

    def need(condition: bool, path: str, message: str) -> None:
        if not condition:
            out.append(Finding("PROV-SAFETY", path, message))

    for i, permit in enumerate(safety["permits"]):
        path = f"{base}.permits[{i}]"
        status, start = permit["status"], permit["start_day"]
        need(set(permit["hazards"]) <= hazards and set(permit["controls"]) <= controls, path, "names listed hazards and controls")
        need(bool(permit["hazards"]) and bool(permit["controls"]), path, "has hazards and controls")
        need(permit["company"] in companies and permit["requested_by"] in personas, path, "names a company and a requester")
        need((status in ("active", "suspended", "closed")) == (permit["issued_by"] is not None), path, "only an issued permit has an issuer")
        need(permit["issued_by"] in (None, "contractor_safety_officer"), f"{path}.issued_by", "the contractor's safety officer issues permits")
        need((status in ("rejected", "suspended")) == (permit["note"] is not None), path, "a refusal and a suspension, and nothing else, give a reason")
        need(re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", permit["start_time"]) is not None, f"{path}.start_time", "is a time of day")
        need(permit["valid_hours"] > 0 and all(member["count"] > 0 for member in permit["team"]), path, "has hours and a team")
        roles = {member["role"] for member in permit["team"]}
        need(permit["type"] != "confined_space" or {"entrant", "standby"} <= roles, f"{path}.team", "a confined space has entrants and a standby")
        need(permit["type"] != "hot_works" or "fire_watch" in roles, f"{path}.team", "hot work has a fire watch")
        if status == "active":
            need(start <= 0 and -start * 24 < permit["valid_hours"], path, "an active permit is still valid today")
        elif status == "suspended":
            need(start == 0, path, "the suspended permit is one of today")
        elif status == "closed":
            need(start < 0, path, "a closed permit is of an earlier day")
        elif status == "requested":
            need(start >= 0, path, "a requested permit is not in the past")
    # A working day's permits: three to seven in force at any hour, the dark ones lit.
    today = []
    for i, permit in enumerate(safety["permits"]):
        if permit["status"] == "active" and permit["start_day"] == 0:
            hours, minutes = permit["start_time"].split(":")
            start = int(hours) * 60 + int(minutes)
            today.append((start, start + permit["valid_hours"] * 60))
            need(17 * 60 > start >= 6 * 60 or "ct-light" in permit["controls"], f"{base}.permits[{i}].controls", "work in the dark is lit")
    thin = [m for m in range(0, 24 * 60, 15) if not 3 <= sum(a <= m < b for a, b in today) <= 7]
    need(not thin, f"{base}.permits", "three to seven permits are in force at every hour of a day")
    for i, talk in enumerate(safety["toolbox_talks"]):
        path = f"{base}.toolbox_talks[{i}]"
        need(talk["day"] <= 0 and talk["attendees"] > 0 and talk["presenter"] in personas, path, "is past, attended and presented")
    attended: dict[tuple[str, int], int] = {}
    for i, talk in enumerate(safety["toolbox_talks"]):
        key = (talk["company"], talk["day"])
        attended[key] = attended.get(key, 0) + talk["attendees"]
        need(attended[key] <= PRESENT_ON_SITE.get(talk["company"], 0), f"{base}.toolbox_talks[{i}].attendees", "the talks of a day stay within the people of the company on site")
    for i, item in enumerate(safety["observations"]):
        path = f"{base}.observations[{i}]"
        need(item["raised_day"] <= 0 and item["due_day"] >= item["raised_day"], path, "is raised in the past and due no earlier")
        need(item["type"] != "unsafe_condition" or item["risk"] is not None, path, "an unsafe condition has a risk rating")
        need(item["assignee"] in companies and item["raised_by"] in personas, path, "names a company and a persona")
    records = safety["records"]
    need(records["last_lost_time_day"] < 0 and records["hours_since_lost_time"] > 0, f"{base}.records", "the last lost-time injury is in the past")
    for i, incident in enumerate(safety["incidents"]):
        path = f"{base}.incidents[{i}]"
        need(records["last_lost_time_day"] < incident["day"] <= 0, path, "is past and after the last lost-time injury (none of these is one)")
        need(incident["company"] in companies, f"{path}.company", "is a company of the project")
        open_actions = [a for a in incident["actions"] if a["done_day"] is None]
        need((incident["status"] == "closed") == (not open_actions), path, "an incident is closed exactly when every action is done")
        need(all(a["owner"] in companies and (a["done_day"] is None or incident["day"] <= a["done_day"] <= 0) for a in incident["actions"]),
             f"{path}.actions", "actions have an owner and are done after the event")
    return out


# Which review code each state of a submission carries.
SYSTEM_STATE_CODES = {"submitted": None, "in_review": None, "returned_incomplete": None, "review_a": "A", "closed_approved": "A",
                      "developer_approval": "A", "review_b": "B", "review_c": "C", "review_d": "D"}
# The fields a submittal of the register and its latest revision of a specified system must agree on.
SYSTEM_REVISION_FIELDS = ("status", "review_code", "revision", "submitted_day")
SYSTEM_COMPANY_FIELDS = ("contractor_company", "subcontractor_company", "reviewer_company")


def check_systems(doc: dict) -> list[Finding]:
    """Specified systems (PROV-SYSTEMS): references, clauses, the course of each review and the register."""
    out: list[Finding] = []
    systems = doc.get("provisional_systems", [])
    companies = {c["id"] for c in _items(doc, "companies")}
    personas = {p["id"]: p for p in _items(doc, "personas")}
    register = {s["number"]: s for s in _items(doc, "submittals")}
    register_ids = {s["id"]: s["number"] for s in _items(doc, "submittals")}
    targets = {
        "documents": {d["id"] for d in _items(doc, "documents")},
        "samples": {s["id"] for s in _prov(doc, "provisional_material_samples").get("samples", [])},
        "deliveries": {d["id"] for d in _items(doc, "deliveries")},
        "inspections": {d["id"] for d in _items(doc, "inspections")},
        "rfis": {d["id"] for d in _items(doc, "rfis")},
        "submittals": set(register),
        "drawings": {d["number"] for d in _items(doc, "documents") if d["kind"] == "drawing" and d["status"] != "archived"},
    }
    numbers: set[str] = set()
    firsts: dict[str, list[tuple[int, str]]] = {}
    for i, system in enumerate(systems):
        base = f"$.provisional_systems[{i}]"

        def need(ok: bool, path: str, message: str, base: str = base) -> None:
            if not ok:
                out.append(Finding("PROV-SYSTEMS", f"{base}.{path}", message))

        for field in SYSTEM_COMPANY_FIELDS:
            need(system[field] is None or system[field] in companies, field, "names an unknown company")
        engineer = personas.get(system["engineer"])
        need(engineer is not None and engineer["company"] == system["reviewer_company"], "engineer", "is not a persona of the reviewing company")
        for name, known in targets.items():
            for ref in system["links"][name]:
                need(ref in known, f"links.{name}", f"{ref!r} does not exist")
        clauses = [r["clause"] for r in system["requirements"]]
        need(len(clauses) == len(set(clauses)), "requirements", "a clause number is used twice")
        need(bool(system["vendor_list"]["makers"]), "vendor_list.makers", "is empty")
        need(bool(system["submissions"]) or system["needed_by_day"] is not None, "needed_by_day", "a system with nothing submitted says when it is needed")
        for j, sub in enumerate(system["submissions"]):
            path = f"submissions[{j}]"
            need(sub["number"] not in numbers, f"{path}.number", "is used by another submission")
            numbers.add(sub["number"])
            need([r["revision"] for r in sub["revisions"]] == list(range(sub["revisions"][0]["revision"], sub["revisions"][0]["revision"] + len(sub["revisions"]))),
                 f"{path}.revisions", "revision numbers follow one another")
            previous = None
            for k, rev in enumerate(sub["revisions"]):
                at = f"{path}.revisions[{k}]"
                submitted, reviewed, stamped = rev["submitted_day"], rev["reviewed_day"], rev["stamped_day"]
                need(rev["review_code"] == SYSTEM_STATE_CODES[rev["status"]], f"{at}.review_code", "does not fit the state")
                need(submitted <= 0 and submitted < rev["review_due_day"], f"{at}.submitted_day", "is in the future or after the review is due")
                need(reviewed is None or submitted <= reviewed <= 0, f"{at}.reviewed_day", "is before the submission or in the future")
                need((stamped is None) == (rev["review_code"] is None), f"{at}.stamped_day", "a stamp and a review code go together")
                need(stamped is None or (reviewed is not None and reviewed <= stamped <= 0), f"{at}.stamped_day", "is before the review or in the future")
                need(rev["resubmission_due_day"] is None or (rev["review_code"] in ("B", "C", "D") and reviewed is not None and rev["resubmission_due_day"] > reviewed),
                     f"{at}.resubmission_due_day", "needs a returned review before it")
                need(previous is None or (previous["reviewed_day"] is not None and previous["reviewed_day"] <= submitted),
                     f"{at}.submitted_day", "is before the earlier revision was answered")
                for part in ("values", "comments"):
                    used = [row["clause"] for row in rev[part]]
                    need(all(c in clauses for c in used), f"{at}.{part}", "names a clause the system does not have")
                previous = rev
            need(sub["subcontractor_company"] is None or sub["subcontractor_company"] in companies, f"{path}.subcontractor_company", "names an unknown company")
            listed_makers = {fold(maker) for maker in system["vendor_list"]["makers"]}
            for k, rev in enumerate(sub["revisions"]):
                unlisted = fold(rev["maker"]) not in listed_makers
                need(rev["deviation"] is None or unlisted, f"{path}.revisions[{k}].deviation", "is raised for a maker that is on the list")
                need(not (unlisted and rev["review_code"] in ("A", "B")) or rev["deviation"] is not None,
                     f"{path}.revisions[{k}].deviation", "approving a maker that is not on the list raises a deviation")
            latest = sub["revisions"][-1]
            listed = register.get(sub["number"])
            need(register_ids.get(sub["register_id"], sub["number"]) == sub["number"], f"{path}.register_id", "belongs to another submittal of the register")
            need(listed is not None, f"{path}.number", f"{sub['number']} is not in the register of submittals")
            if listed is not None:
                need(listed["id"] == sub["register_id"] and listed["title"] == sub["title"] and listed["required_on_site_day"] == sub["required_on_site_day"],
                     path, f"id, title or required day differ from {sub['number']} in the register")
                need(all(listed[f] == latest[f] for f in SYSTEM_REVISION_FIELDS), path, f"state, code, revision or day differ from {sub['number']} in the register")
                companies_of = {**system, "subcontractor_company": sub["subcontractor_company"]}
                need(all(listed[f] == companies_of[f] for f in SYSTEM_COMPANY_FIELDS), path, f"companies differ from {sub['number']} in the register")
            prefix = sub["number"].rsplit("-", 1)[0]
            if prefix.rsplit("-", 1)[1] in ("MEP", "ARC"):
                firsts.setdefault(prefix, []).append((sub["revisions"][0]["submitted_day"], sub["number"]))
    for prefix, rows in firsts.items():
        ordered = [number for _, number in sorted(rows)]
        if ordered != sorted(ordered):
            out.append(Finding("PROV-SYSTEMS", "$.provisional_systems", f"{prefix} numbers must rise with the first submission: {ordered}"))
    issued = _prov(doc, "provisional_tender").get("tender", {}).get("issued_day")
    deadline = _prov(doc, "provisional_tender").get("tender", {}).get("clarification_deadline_day")
    stages = doc.get("provisional_stages")
    if stages:
        for i, package in enumerate(stages["design"]["packages"]):
            if not (package["started_day"] < package["submitted_day"] <= package["approved_day"] < issued):
                out.append(Finding("PROV-SYSTEMS", f"$.provisional_stages.design.packages[{i}]", "is not designed, submitted and approved before the tender"))
        for i, question in enumerate(stages["tender"]["clarifications"]):
            if not (issued <= question["asked_day"] <= question["answered_day"] <= deadline):
                out.append(Finding("PROV-SYSTEMS", f"$.provisional_stages.tender.clarifications[{i}]", "falls outside the tender period"))
    return out


SPEC_SECTION = re.compile(r"^\d\d \d\d \d\d$")


def check_named_products(doc: dict) -> list[Finding]:
    """A maker or a specification section named anywhere is one the specified systems (file 31) know."""
    systems = doc.get("provisional_systems", [])
    if not systems:
        return []
    makers = {m for s in systems for m in s["vendor_list"]["makers"]}
    makers |= {r["maker"] for s in systems for sub in s["submissions"] for r in sub["revisions"]}
    # A subsection (09 30 13) belongs to the section of the index (09 30 00).
    groups = {s["section"][:5] for s in systems}
    out: list[Finding] = []

    def walk(value: object, path: str) -> None:
        if isinstance(value, dict):
            for key, item in value.items():
                at = f"{path}.{key}" if path else key
                if key in ("maker", "manufacturer") and isinstance(item, str) and item not in makers:
                    out.append(Finding("PROV-PRODUCTS", at, f"no vendor list of file 31 has the maker {item}"))
                if key in ("spec_section", "section") and isinstance(item, str) and SPEC_SECTION.match(item) and item[:5] not in groups:
                    out.append(Finding("PROV-PRODUCTS", at, f"file 31 has no section {item[:5]}"))
                walk(item, at)
        elif isinstance(value, list):
            for index, item in enumerate(value):
                walk(item, f"{path}[{index}]")

    walk(doc, "")
    return out


PROVISIONAL_RULES = (check_inspectors, check_trade_chain, check_order_of_events, check_raised_deviations, check_record_numbers,
                     check_text_of_records, check_sequence, check_work_timing, check_story_records, check_minutes, check_calendar, check_prov_names, check_prov_org, check_prov_docs, check_prov_approvals, check_prov_tender,
                     check_prov_variations, check_prov_assistant, *WAVE1_RULES,
                     check_responsibility, check_quality_register, check_safety, check_emergency, check_document_exchange, check_pre_submission, check_deliveries, check_systems,
                     check_named_products)


def check_seed(doc: dict, schema: dict, deny_names: list[str]) -> list[Finding]:
    """Run every rule. Structural rules stop the run early because the rest assume the shapes."""
    findings = check_sync(schema) + validate_schema(doc, schema)
    findings += check_text(doc) + check_email(doc) + check_deny(doc, deny_names)
    if any(f.rule == "SCHEMA" for f in findings):
        return findings
    findings += check_unique(doc)
    doc = _with_calendar_meetings(doc)
    findings += check_refs(doc) + check_prov_refs(doc) + check_wave1_refs(doc) + check_ident(doc)
    if any(f.rule in ("UNIQUE", "REF") for f in findings):
        return findings
    findings += check_party(doc) + check_reference_set(doc) + check_story(doc) + check_script(doc) + check_money(doc)
    for rule in PROVISIONAL_RULES:
        findings += rule(doc)
    return findings


# Printed on success so that a pass is never read as proof that a story works.
NOT_MODELLED = (
    "NOTE: the demo-story check reads role grants only. Attribute conditions (A1 to A8) and record scope "
    "are not modelled; each story's end-to-end test covers them."
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--dir", type=Path, default=DEFAULT_DIR, help="dataset directory")
    args = parser.parse_args(argv)
    try:
        doc = load_seed(args.dir)
        schema = load_schema(args.dir / SCHEMA_FILE)
        deny = load_deny_list(args.dir / DENY_FILE)
    except SeedError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    findings = check_seed(doc, schema, deny)
    if findings:
        for finding in findings:
            print(finding)
        print(f"\n{len(findings)} finding(s) in {args.dir}", file=sys.stderr)
        return 1
    counts = ", ".join(f"{len(doc[c])} {c}" for c in ("companies", "personas", "submittals", "rfis", "tasks", "blockers"))
    counts += f", {len(doc['provisional_organisation']['positions'])} positions, {len(doc['provisional_staff_documents']['staff_documents'])} staff documents"
    print(f"OK: demo seed in {args.dir} passes every rule ({counts})")
    print(NOT_MODELLED)
    return 0


if __name__ == "__main__":
    sys.exit(main())
