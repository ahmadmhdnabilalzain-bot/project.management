#!/usr/bin/env python3
"""Check that the R1 coverage matrix matches the owner's R1 sign-off list.

The owner signed off R1 and said the demo must be perfect (ledger L-052).
`docs/product/r1-coverage.md` maps every signed-off item to its spec or design,
its acceptance criteria, its demo story and its code status, and lists the gaps.
This check keeps the matrix honest, so a row cannot be forgotten or invented.

What it checks:
  IDS       Every id in `docs/product/r1-scope-signoff.md` (the first column of
            each table whose header starts with "ID") has exactly one row in the
            matrix, and the matrix has no row the list lacks. The id is the first
            cell with any trailing "(...)" removed, so "Tender stage (L-049, no
            U-id yet)" is keyed "Tender stage".
  PENDING   A row for an item that an open PR is still adding to the list sits
            in the "Rows pending a sign-off list update" section. Once the item
            is in the list the row must move to the main matrix.
  PATHS     Every repository path written in backticks in the matrix exists on
            disk. A path in an open PR is written `prN:path`. It is not checked
            on disk, and it fails once the path exists, so the prefix cannot go
            stale after the PR merges.
  COLUMNS   Every row has the seven columns, in order.
  CODE      The code status starts with `none`, `merged` or `in PR #N`.
  GAPS      Every gap is one of NO_SPEC, NO_AC, NO_DEMO or CONFLICT, written as
            `TYPE`: one sentence. A row with no gap has "-" in the gap column.
  COUNTS    The per-type counts in the summary table equal the counts in the rows.

Usage: python3 scripts/check_r1_coverage.py [REPO_ROOT]

Exit status: 0 when every rule passes, 1 when there is any finding, 2 when a
file cannot be read.

Standard library only.
"""

from __future__ import annotations

import re
import sys
from dataclasses import dataclass
from pathlib import Path

SIGNOFF_FILE = "docs/product/r1-scope-signoff.md"
MATRIX_FILE = "docs/product/r1-coverage.md"

COLUMNS = (
    "ID",
    "Item",
    "Spec or design",
    "Acceptance criteria",
    "Demo story",
    "Code status",
    "Gap",
)
GAP_TYPES = ("NO_SPEC", "NO_AC", "NO_DEMO", "CONFLICT")

MATRIX_HEADING = "Matrix"
PENDING_HEADING = "Rows pending a sign-off list update"
COUNTS_HEADING = "Gap counts"

PATH_ROOTS = ("docs/", "scripts/", "apps/", "packages/", "infra/", ".github/")
BACKTICK = re.compile(r"`([^`]+)`")
PR_PATH = re.compile(r"^pr(\d+):(.+)$")
CODE_STATUS = re.compile(r"^(none|merged|in PR #\d+)\b")
GAP_ENTRY = re.compile(r"`([A-Z_]+)`\s*:\s*(.*)")
MIN_GAP_TEXT = 12


class CoverageError(Exception):
    """A file could not be read."""


@dataclass(frozen=True)
class Finding:
    rule: str
    message: str

    def __str__(self) -> str:
        return f"{self.rule}: {self.message}"


def read_text(root: Path, relative: str) -> str:
    try:
        return (root / relative).read_text(encoding="utf-8")
    except OSError as exc:
        raise CoverageError(f"cannot read {relative}: {exc}") from exc


def split_row(line: str) -> list[str]:
    """Split a markdown table row into trimmed cells (escaped pipes stay)."""
    text = line.strip()
    if text.startswith("|"):
        text = text[1:]
    if text.endswith("|"):
        text = text[:-1]
    cells = re.split(r"(?<!\\)\|", text)
    return [cell.strip().replace("\\|", "|") for cell in cells]


def is_separator(cells: list[str]) -> bool:
    return bool(cells) and all(re.fullmatch(r":?-{3,}:?", c) for c in cells)


def normalise_id(cell: str) -> str:
    """Key of an item: the first cell, bold marks removed, "(...)" suffix dropped."""
    text = cell.replace("**", "").strip()
    text = re.sub(r"\s*\(.*$", "", text)
    return text.strip()


def parse_tables(text: str) -> list[tuple[str, list[str], list[list[str]]]]:
    """Return (nearest heading, header cells, body rows) for every table."""
    tables: list[tuple[str, list[str], list[list[str]]]] = []
    heading = ""
    lines = text.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        match = re.match(r"^#{1,6}\s+(.*?)\s*$", line)
        if match:
            heading = match.group(1)
            i += 1
            continue
        if line.lstrip().startswith("|") and i + 1 < len(lines):
            header = split_row(line)
            if is_separator(split_row(lines[i + 1])):
                rows: list[list[str]] = []
                j = i + 2
                while j < len(lines) and lines[j].lstrip().startswith("|"):
                    rows.append(split_row(lines[j]))
                    j += 1
                tables.append((heading, header, rows))
                i = j
                continue
        i += 1
    return tables


def signoff_ids(text: str) -> list[str]:
    ids: list[str] = []
    for _, header, rows in parse_tables(text):
        if not header or header[0] != "ID":
            continue
        for row in rows:
            key = normalise_id(row[0]) if row else ""
            if key:
                ids.append(key)
    return ids


def split_section(heading: str) -> str:
    """Which part of the matrix file a table belongs to."""
    if heading.startswith(PENDING_HEADING):
        return "pending"
    if heading.startswith(MATRIX_HEADING):
        return "matrix"
    if heading.startswith(COUNTS_HEADING):
        return "counts"
    return "other"


def check_paths(cell: str, row_id: str, root: Path) -> list[Finding]:
    findings: list[Finding] = []
    for token in BACKTICK.findall(cell):
        pr_match = PR_PATH.match(token)
        raw = pr_match.group(2) if pr_match else token
        path_text = raw.split("#")[0].split(" ")[0].rstrip(".,;:")
        if not path_text.startswith(PATH_ROOTS):
            continue
        exists = (root / path_text).exists()
        if pr_match and exists:
            findings.append(
                Finding("PATHS", f"{row_id}: `{token}` is on disk, so drop the `pr{pr_match.group(1)}:` prefix")
            )
        elif not pr_match and not exists:
            findings.append(Finding("PATHS", f"{row_id}: cited path does not exist: {path_text}"))
    return findings


def gap_entries(cell: str) -> tuple[list[tuple[str, str]], bool]:
    """Return ((type, text) pairs, whether the cell is a plain "-")."""
    if cell.strip() in ("-", "—"):
        return [], True
    parts = re.split(r"(?=`[A-Z_]+`\s*:)", cell)
    entries: list[tuple[str, str]] = []
    for part in parts:
        part = part.strip()
        if not part:
            continue
        match = GAP_ENTRY.match(part)
        if match:
            entries.append((match.group(1), match.group(2).strip()))
        else:
            entries.append(("", part))
    return entries, False


def check_row(row: list[str], root: Path) -> tuple[list[Finding], dict[str, int]]:
    findings: list[Finding] = []
    counts = dict.fromkeys(GAP_TYPES, 0)
    row_id = normalise_id(row[0]) if row else "?"
    if len(row) != len(COLUMNS):
        findings.append(Finding("COLUMNS", f"{row_id}: has {len(row)} columns, expected {len(COLUMNS)}"))
        return findings, counts
    for cell_index in (2, 3, 4):
        findings.extend(check_paths(row[cell_index], row_id, root))
    if not CODE_STATUS.match(row[5]):
        findings.append(Finding("CODE", f"{row_id}: code status must start with none, merged or in PR #N: {row[5]!r}"))
    entries, plain = gap_entries(row[6])
    if not plain and not entries:
        findings.append(Finding("GAPS", f"{row_id}: the gap cell is empty; write - when there is no gap"))
    for gap_type, text in entries:
        if gap_type not in GAP_TYPES:
            findings.append(Finding("GAPS", f"{row_id}: gap must be written as `TYPE`: sentence, one of {', '.join(GAP_TYPES)}"))
            continue
        if len(text) < MIN_GAP_TEXT:
            findings.append(Finding("GAPS", f"{row_id}: `{gap_type}` needs a sentence saying what is missing"))
        counts[gap_type] += 1
    return findings, counts


def check_counts(tables: list[tuple[str, list[str], list[list[str]]]], totals: dict[str, int]) -> list[Finding]:
    findings: list[Finding] = []
    stated: dict[str, int] = {}
    for heading, _header, rows in tables:
        if split_section(heading) != "counts":
            continue
        for row in rows:
            if len(row) < 2:
                continue
            key = row[0].replace("`", "").strip()
            if key in GAP_TYPES:
                digits = re.sub(r"\D", "", row[1])
                stated[key] = int(digits) if digits else -1
    for gap_type in GAP_TYPES:
        if gap_type not in stated:
            findings.append(Finding("COUNTS", f"the summary table has no row for {gap_type}"))
        elif stated[gap_type] != totals[gap_type]:
            findings.append(
                Finding("COUNTS", f"{gap_type}: the summary says {stated[gap_type]}, the rows hold {totals[gap_type]}")
            )
    return findings


def check(root: Path) -> list[Finding]:
    findings: list[Finding] = []
    expected = signoff_ids(read_text(root, SIGNOFF_FILE))
    tables = parse_tables(read_text(root, MATRIX_FILE))

    matrix_rows: dict[str, list[str]] = {}
    pending_rows: dict[str, list[str]] = {}
    for heading, header, rows in tables:
        section = split_section(heading)
        if section not in ("matrix", "pending"):
            continue
        if tuple(header) != COLUMNS:
            findings.append(Finding("COLUMNS", f"table under '{heading}' must have the columns {' | '.join(COLUMNS)}"))
            continue
        target = matrix_rows if section == "matrix" else pending_rows
        for row in rows:
            row_id = normalise_id(row[0]) if row else ""
            if row_id in matrix_rows or row_id in pending_rows:
                findings.append(Finding("IDS", f"{row_id}: appears in the matrix more than once"))
            target[row_id] = row

    expected_set = set(expected)
    if len(expected) != len(expected_set):
        duplicates = sorted({i for i in expected if expected.count(i) > 1})
        findings.append(Finding("IDS", f"the sign-off list repeats an id: {', '.join(duplicates)}"))
    for row_id in expected:
        if row_id not in matrix_rows:
            findings.append(Finding("IDS", f"{row_id}: is in the sign-off list but has no matrix row"))
    for row_id in matrix_rows:
        if row_id not in expected_set:
            findings.append(Finding("IDS", f"{row_id}: is in the matrix but not in the sign-off list"))
    for row_id in pending_rows:
        if row_id in expected_set:
            findings.append(Finding("PENDING", f"{row_id}: is in the sign-off list now, so move its row to the main matrix"))

    totals = dict.fromkeys(GAP_TYPES, 0)
    for row in [*matrix_rows.values(), *pending_rows.values()]:
        row_findings, row_counts = check_row(row, root)
        findings.extend(row_findings)
        for gap_type, n in row_counts.items():
            totals[gap_type] += n
    findings.extend(check_counts(tables, totals))
    return findings


def main(argv: list[str]) -> int:
    root = Path(argv[0]) if argv else Path(__file__).resolve().parent.parent
    try:
        findings = check(root)
    except CoverageError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    if findings:
        for finding in findings:
            print(f"FAIL {finding}", file=sys.stderr)
        print(f"{len(findings)} finding(s) in {MATRIX_FILE}", file=sys.stderr)
        return 1
    print(f"OK: {MATRIX_FILE} covers every item in {SIGNOFF_FILE}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
