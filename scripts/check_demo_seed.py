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
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any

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
    "escrow_bank": ("financier", "ownership", "record", "R1"),
    "lead_consultant": ("consultant", "consultancy", "user", "R1"),
    "mep_consultant": ("consultant", "consultancy", "user", "R1"),
    "design_subconsultant": ("consultant", "consultancy", "user", "R1"),
    "supervision_consultant": ("consultant", "consultancy", "user", "R1"),
    "enabling_contractor": ("contractor", "execution", "user", "R2"),
    "main_contractor": ("contractor", "execution", "user", "R1"),
    "nominated_subcontractor": ("subcontractor", "execution", "user", "R1"),
    "domestic_subcontractor": ("subcontractor", "execution", "user", "R1"),
    "supplier": ("supplier", "execution", "user", "R3"),
    "manpower_agency": ("supplier", "execution", "user", "R3"),
    "testing_lab": ("verifier", "verification", "record", "R1"),
    "tpi_agency": ("verifier", "verification", "user", "R2"),
    "commissioning_agent": ("verifier", "verification", "user", "R3"),
    "authority": ("authority", "verification", "record", "R1"),
    "fm_operator": ("operator", "verification", "user", "R3"),
}
R1_TYPES = {t for t, meta in PARTY_CATALOGUE.items() if meta[3] == "R1"}

# Role id -> party types that may hold it. Source: spec 01 section 3.4.2 role
# templates, except the three ids marked proposed, which spec 01 does not have
# yet (the PMC, cost consultant and design-engineer templates). Tenant admin and
# read-only auditor are deliberately absent: a demo persona never gets an
# administrator role (no step-up exists in the demo).
_CONSULTANT = ("lead_consultant", "mep_consultant", "design_subconsultant", "supervision_consultant")
_SUBS = ("nominated_subcontractor", "domestic_subcontractor")
ROLE_TYPES: dict[str, tuple[str, ...]] = {
    "project_director": ("developer", "pmc"),
    "developer_representative": ("developer", "pmc"),
    "project_manager": ("main_contractor",),
    "site_engineer": ("main_contractor", *_SUBS),
    "foreman": ("main_contractor", *_SUBS),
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
    "subcontractor_pm": _SUBS,
    "subcontractor_foreman": _SUBS,
    "cost_consultant_lead": ("cost_consultant",),  # proposed
    "cost_consultant_qs": ("cost_consultant",),  # proposed
    "design_engineer": ("design_subconsultant", "lead_consultant", "mep_consultant"),  # proposed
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
    "tasks", "blockers", "contracts", "payments", "permits",
)
# collection -> fields holding a company id / persona id / id of another collection.
COMPANY_FIELDS = {
    "work_packages": ["company"], "companies": ["appointed_by"], "personas": ["company"],
    "documents": ["owner_company"],
    "submittals": ["contractor_company", "subcontractor_company", "reviewer_company"],
    "rfis": ["addressed_company"], "deliveries": ["supplier_company", "buyer_company"],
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


def _walk_strings(value: Any, path: str = "$"):
    if isinstance(value, str):
        yield path, value
    elif isinstance(value, list):
        for i, item in enumerate(value):
            yield from _walk_strings(item, f"{path}[{i}]")
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from _walk_strings(item, f"{path}.{key}")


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


def check_email(doc: dict) -> list[Finding]:
    out = []
    for path, text in _walk_strings(doc):
        for match in EMAIL_RE.findall(text):
            domain = match.rsplit("@", 1)[1].lower().rstrip(".")
            if domain != "example.com" and not domain.endswith(".example.com"):
                out.append(Finding("EMAIL", path, f"email address on a non-example.com domain: {match!r}"))
    return out


def _compile_deny(entries: list[str]) -> list[tuple[str, bool, list[str]]]:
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
        compiled.append((label, whole, _tokens(fold(label))))
    return compiled


def check_deny(doc: dict, names: list[str]) -> list[Finding]:
    compiled = _compile_deny(names)
    out = []
    for path, text in _walk_strings(doc):
        tokens = _tokens(fold(text))
        squashed = "".join(tokens)
        for label, whole, needle in compiled:
            joined = "".join(needle)
            if whole:
                hit = needle == tokens or any(tokens[i : i + len(needle)] == needle for i in range(len(tokens)))
            elif len(needle) == 1:
                hit = any(joined in token for token in tokens)
            else:
                hit = joined in squashed
            if hit:
                out.append(Finding("DENY", path, f"contains the real-world name {label!r} (deny-list, after folding)"))
    return out


def check_text(doc: dict) -> list[Finding]:
    return [
        Finding("TEXT", path, "contains an angle bracket, control, format (zero-width or bidirectional) or unassigned character")
        for path, text in _walk_strings(doc)
        if any(c in "<>" or unicodedata.category(c) in FORBIDDEN_CATEGORIES for c in text)
    ]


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
    for i, persona in enumerate(_items(doc, "personas")):
        company = companies.get(persona["company"])
        if company is None:
            continue  # reported by REF
        personas_of[company["id"]] += 1
        allowed = ROLE_TYPES.get(persona["role"], ())
        if company["party_type"] not in allowed:
            out.append(Finding("PARTY", f"$.personas[{i}].role", (
                f"role {persona['role']!r} is not allowed for party type {company['party_type']!r}")))
        if company["access_mode"] == "record":
            out.append(Finding("PARTY", f"$.personas[{i}].company", "a record-only company cannot have personas"))
    out += _check_host(doc, companies)
    low, high = PERSONAS_PER_USER_COMPANY
    for company in companies.values():
        if company["access_mode"] == "user" and not low <= personas_of[company["id"]] <= high:
            out.append(Finding("PARTY", f"$.companies.{company['id']}", (
                f"a user company needs {low} to {high} personas, has {personas_of[company['id']]}")))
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

    states = {s["status"] for s in _items(doc, "submittals")}
    need(states == SUBMITTAL_STATES, "$.submittals",
         f"every review state must appear exactly as in spec 02 (missing {sorted(SUBMITTAL_STATES - states)}, extra {sorted(states - SUBMITTAL_STATES)})")
    blocked_b = False
    for i, sub in enumerate(_items(doc, "submittals")):
        path = f"$.submittals[{i}]"
        open_actions = [a for a in sub["comment_actions"] if a["status"] == "open"]
        if sub["status"] == "review_b":
            need(sub["review_code"] == "B", path, "review_b needs review_code B")
            if open_actions and sub["resubmission_blocked"]:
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
    need(any(m["status"] == "scheduled" and m["scheduled_day"] > 0 for m in meetings), "$.meetings", "needs an upcoming meeting")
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
    guarded_types = {"pmc", "cost_consultant", "lead_consultant", "design_subconsultant", "supervision_consultant", "developer", "escrow_bank", "authority"}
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
    return out


# ---------------------------------------------------------------------------
# Reference project, identifiers and the provisional sections.
# ---------------------------------------------------------------------------
def _prov(doc: dict, key: str) -> dict:
    return doc.get(key) or {}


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
                ("provisional_approvals", "approvals", "reference"), ("provisional_approvals", "authority_inspections", "authority_officer_ref"))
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
    return out


def check_prov_names(doc: dict) -> list[Finding]:
    """A person appears once: sign-in personas, unlinked positions and workers never share a name."""
    out, seen = [], {}
    people = [(f"$.personas[{i}].name", p["name"]) for i, p in enumerate(_items(doc, "personas"))]
    org = _prov(doc, "provisional_organisation")
    people += [(f"$.provisional_organisation.positions[{i}].person", p["person"]) for i, p in enumerate(org.get("positions", [])) if not p["persona"]]
    people += [(f"$.provisional_organisation.workers[{i}].person", w["person"]) for i, w in enumerate(org.get("workers", []))]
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
        if company and company["access_mode"] != "user":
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
        if company and (company["access_mode"] != "user" or company["party_type"] not in CONTRACTOR_TYPES):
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
        if company["access_mode"] == "user" and company["party_type"] not in ("escrow_bank", "authority"):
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
        if (v["cause"] == "delay") != (v["delay_responsible"] is not None):
            out.append(Finding("PROV-VARIATION", f"{path}.delay_responsible", "a delay variation names who is responsible, and no other does"))
        if v["delay_responsible"] is not None and v["delay_responsible"] not in DELAY_RESPONSIBLE:
            out.append(Finding("PROV-VARIATION", f"{path}.delay_responsible", f"must be one of {sorted(DELAY_RESPONSIBLE)}"))
        if (v["delay_responsible"] == "neutral") != (v["neutral_cause"] is not None) or (v["neutral_cause"] is not None and v["neutral_cause"] not in NEUTRAL_CAUSES):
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
        if variation and (variation["delay_responsible"], variation["neutral_cause"]) != (e["responsible"], e["neutral_cause"]):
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


PROVISIONAL_RULES = (check_prov_names, check_prov_org, check_prov_docs, check_prov_approvals, check_prov_tender,
                     check_prov_variations, check_prov_assistant)


def check_seed(doc: dict, schema: dict, deny_names: list[str]) -> list[Finding]:
    """Run every rule. Structural rules stop the run early because the rest assume the shapes."""
    findings = check_sync(schema) + validate_schema(doc, schema)
    findings += check_text(doc) + check_email(doc) + check_deny(doc, deny_names)
    if any(f.rule == "SCHEMA" for f in findings):
        return findings
    findings += check_unique(doc) + check_refs(doc) + check_prov_refs(doc) + check_ident(doc)
    if any(f.rule in ("UNIQUE", "REF") for f in findings):
        return findings
    findings += check_party(doc) + check_reference_set(doc) + check_story(doc) + check_money(doc)
    for rule in PROVISIONAL_RULES:
        findings += rule(doc)
    return findings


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
    return 0


if __name__ == "__main__":
    sys.exit(main())
