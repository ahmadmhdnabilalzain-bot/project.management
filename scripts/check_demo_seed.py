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
_CONSULTANT = ("lead_consultant", "design_subconsultant", "supervision_consultant")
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
    "design_engineer": ("design_subconsultant", "lead_consultant"),  # proposed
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
    "inventory", "tasks", "blockers", "contracts", "payments", "permits",
)
# collection -> fields holding a company id / persona id / id of another collection.
COMPANY_FIELDS = {
    "work_packages": ["company"], "companies": ["appointed_by"], "personas": ["company"],
    "documents": ["owner_company"],
    "submittals": ["contractor_company", "subcontractor_company", "reviewer_company"],
    "rfis": ["addressed_company"], "deliveries": ["supplier_company", "buyer_company"],
    "inventory": ["holder_company"], "blockers": ["blocked_company", "blocking_company"],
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
    need(any(i["quantity"] < i["min_level"] for i in _items(doc, "inventory")), "$.inventory", "needs an item below its minimum level")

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


def check_seed(doc: dict, schema: dict, deny_names: list[str]) -> list[Finding]:
    """Run every rule. Structural rules stop the run early because the rest assume the shapes."""
    findings = check_sync(schema) + validate_schema(doc, schema)
    findings += check_text(doc) + check_email(doc) + check_deny(doc, deny_names)
    if any(f.rule == "SCHEMA" for f in findings):
        return findings
    findings += check_unique(doc) + check_refs(doc)
    if any(f.rule in ("UNIQUE", "REF") for f in findings):
        return findings
    return findings + check_party(doc) + check_story(doc) + check_money(doc)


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
    print(f"OK: demo seed in {args.dir} passes every rule ({counts})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
