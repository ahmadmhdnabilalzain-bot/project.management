#!/usr/bin/env python3
"""Sync Release and Status in docs/product/TRACEABILITY.md from the module specs.

Each module spec in docs/product/modules/0[1-7]-*.md lists, in section 2
("## 2. Scope by release"), the blueprint IDs it delivers and the release
(R1-R5) each one is scheduled for. This script reads those tables and writes
the Release and Status columns of the traceability matrix. Item and Module
spec columns are never changed.

Usage:
    python3 scripts/sync_traceability.py          # update the matrix in place
    python3 scripts/sync_traceability.py --check  # write nothing; exit 1 if it would change

Standard library only.

Exit codes:
    0  success (or --check and the matrix is already up to date)
    1  --check and the matrix would change
    2  input error (missing matrix or no module specs)
"""

from __future__ import annotations

import argparse
import re
import sys
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
TRACEABILITY_PATH = "docs/product/TRACEABILITY.md"
SPEC_GLOB = "docs/product/modules/0[1-7]-*.md"

# Column layout of the traceability table: BP ID | Item | Module spec | Release | Status
TRACE_CELLS = 5
TRACE_RELEASE = 3
TRACE_STATUS = 4

# Status values that a person may set by hand after a release is assigned.
# The sync keeps them instead of resetting them to "specified".
MANUAL_STATUSES = frozenset({"built", "verified"})

BP_RE = re.compile(r"BP-\d+\.\d+\.\d+[a-z]?")
BP_ROW_RE = re.compile(r"^BP-\d+\.\d+\.\d+[a-z]?$")
RELEASE_RE = re.compile(r"\bR[1-5]\b")
LINK_RE = re.compile(r"\[(\d{2})\]")
SEPARATOR_RE = re.compile(r"^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$")
# A pipe that is not escaped as "\|". Markdown cells may contain escaped pipes.
CELL_SPLIT_RE = re.compile(r"(?<!\\)\|")
SECTION_2_HEADING = "## 2."
HEADING_RE = re.compile(r"^#{1,2} ")


def split_row(line: str) -> list[str]:
    """Return the raw cells of a markdown table row, keeping their spacing.

    "| a | b |" -> [" a ", " b "]. Escaped pipes stay inside their cell.
    """
    parts = CELL_SPLIT_RE.split(line.strip())
    return parts[1:-1]


def iter_tables(lines: Iterable[str]) -> Iterator[list[str]]:
    """Yield each markdown table as a list of stripped rows (header first)."""
    block: list[str] = []
    for line in list(lines) + [""]:
        if line.strip().startswith("|"):
            block.append(line.strip())
        elif block:
            yield block
            block = []


def scope_section_lines(text: str) -> list[str]:
    """Return the lines of section 2 only: from "## 2." up to the next "## " heading."""
    collected: list[str] = []
    in_section = False
    for line in text.splitlines():
        if line.startswith(SECTION_2_HEADING):
            in_section = True
            continue
        if HEADING_RE.match(line):
            in_section = False
            continue
        if in_section:
            collected.append(line)
    return collected


def parse_scope_rows(text: str) -> list[tuple[str, frozenset[str]]]:
    """Return (BP ID, releases) for every data row of every table in section 2.

    The first row of each table is its header and the separator row is skipped.
    Only BP IDs in the second column and releases in the third column count.
    """
    found: list[tuple[str, frozenset[str]]] = []
    for table in iter_tables(scope_section_lines(text)):
        if len(table) < 3 or not SEPARATOR_RE.match(table[1]):
            continue  # not a table with a header and separator; ignore it
        for row in table[2:]:
            cells = split_row(row)
            if len(cells) < 3:
                continue
            releases = frozenset(RELEASE_RE.findall(cells[2].replace("*", "")))
            for bp in BP_RE.findall(cells[1]):
                found.append((bp, releases))
    return found


@dataclass
class Scheduled:
    """Where one BP ID is scheduled: its releases and the spec modules that mention it."""

    releases: set[str] = field(default_factory=set)
    specs: set[str] = field(default_factory=set)


def module_number(path: Path) -> str:
    """Return the two-digit module number from a spec file name such as 02-document-control.md."""
    match = re.match(r"(\d{2})-", path.name)
    if not match:
        raise ValueError(f"spec file name does not start with a module number: {path.name}")
    return match.group(1)


def build_index(spec_texts: dict[str, str]) -> dict[str, Scheduled]:
    """Map every BP ID found in a spec's scope tables to its releases and spec modules."""
    index: dict[str, Scheduled] = {}
    for module, text in sorted(spec_texts.items()):
        for bp, releases in parse_scope_rows(text):
            entry = index.setdefault(bp, Scheduled())
            entry.specs.add(module)
            entry.releases.update(releases)
    return index


@dataclass
class SyncResult:
    """What a sync did, for the report."""

    rows: int = 0
    specified: list[str] = field(default_factory=list)
    pending: list[str] = field(default_factory=list)
    not_found: list[str] = field(default_factory=list)
    no_release: list[str] = field(default_factory=list)
    mismatched: list[tuple[str, str, list[str]]] = field(default_factory=list)
    changed_rows: int = 0


def sync_trace(text: str, index: dict[str, Scheduled]) -> tuple[str, SyncResult]:
    """Return the matrix text with Release and Status filled in, plus a result summary."""
    result = SyncResult()
    out_lines: list[str] = []
    for line in text.split("\n"):
        stripped = line.strip()
        if not stripped.startswith("|"):
            out_lines.append(line)
            continue
        cells = split_row(stripped)
        if len(cells) != TRACE_CELLS or not BP_ROW_RE.match(cells[0].strip()):
            out_lines.append(line)  # header, separator, summary or other table
            continue

        bp = cells[0].strip()
        result.rows += 1
        entry = index.get(bp)
        linked = LINK_RE.search(cells[2])
        linked_module = linked.group(1) if linked else None

        if entry is None or not entry.releases:
            if entry is None:
                result.not_found.append(bp)
            else:
                result.no_release.append(bp)
            new_release, new_status = "TBD", "pending"
            result.pending.append(bp)
        else:
            new_release = ", ".join(sorted(entry.releases))
            current_status = cells[TRACE_STATUS].strip()
            new_status = current_status if current_status in MANUAL_STATUSES else "specified"
            result.specified.append(bp)
            if linked_module and linked_module not in entry.specs:
                result.mismatched.append((bp, linked_module, sorted(entry.specs)))

        new_cells = list(cells)
        new_cells[TRACE_RELEASE] = f" {new_release} "
        new_cells[TRACE_STATUS] = f" {new_status} "
        if new_cells != cells:
            result.changed_rows += 1
        indent = line[: len(line) - len(line.lstrip())]
        out_lines.append(f"{indent}|" + "|".join(new_cells) + "|")

    new_text = "\n".join(out_lines)
    return new_text, result


def render_report(result: SyncResult, spec_modules: list[str], index: dict[str, Scheduled]) -> str:
    lines = [
        "sync_traceability report",
        f"  module specs read:        {len(spec_modules)} ({', '.join(spec_modules)})",
        f"  BP IDs found in scope:    {len(index)}",
        f"  matrix rows:              {result.rows}",
        f"  rows specified:           {len(result.specified)}",
        f"  rows pending:             {len(result.pending)}",
        f"  rows that would change:   {result.changed_rows}",
        "",
        "IDs not found in any scope table (left TBD / pending):",
    ]
    lines += [f"  - {bp}" for bp in result.not_found] or ["  (none)"]
    lines += ["", "IDs with a scope row but no release (left TBD / pending):"]
    lines += [f"  - {bp}" for bp in result.no_release] or ["  (none)"]
    lines += [
        "",
        "IDs found in a spec other than the one TRACEABILITY links to (report only, not changed):",
    ]
    lines += [
        f"  - {bp}: linked to {linked}, scoped in {', '.join(specs)}"
        for bp, linked, specs in result.mismatched
    ] or ["  (none)"]
    return "\n".join(lines)


@dataclass
class RunOutcome:
    """Exit code, the report text, and the BP IDs that were not found in any scope table."""

    code: int
    report: str
    not_found: list[str] = field(default_factory=list)


def run(repo_root: Path, check: bool) -> RunOutcome:
    """Sync the matrix under repo_root, or only check it when check is True."""
    trace_path = repo_root / TRACEABILITY_PATH
    spec_paths = sorted(repo_root.glob(SPEC_GLOB))
    if not trace_path.is_file():
        return RunOutcome(2, f"error: {TRACEABILITY_PATH} not found under {repo_root}")
    if not spec_paths:
        return RunOutcome(2, f"error: no module specs match {SPEC_GLOB} under {repo_root}")

    spec_texts = {module_number(p): p.read_text(encoding="utf-8") for p in spec_paths}
    index = build_index(spec_texts)
    old_text = trace_path.read_text(encoding="utf-8")
    new_text, result = sync_trace(old_text, index)
    report = render_report(result, sorted(spec_texts), index)
    changed = new_text != old_text

    if check:
        if changed:
            verdict = f"FAIL: {TRACEABILITY_PATH} is out of date. Run: python3 scripts/sync_traceability.py"
            return RunOutcome(1, f"{report}\n\n{verdict}", result.not_found)
        return RunOutcome(0, f"{report}\n\nOK: {TRACEABILITY_PATH} is up to date.", result.not_found)

    if changed:
        trace_path.write_text(new_text, encoding="utf-8")
        verdict = f"Updated {TRACEABILITY_PATH}."
    else:
        verdict = f"No change to {TRACEABILITY_PATH}."
    return RunOutcome(0, f"{report}\n\n{verdict}", result.not_found)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--check",
        action="store_true",
        help="write nothing; exit 1 if the matrix would change",
    )
    args = parser.parse_args(argv)
    outcome = run(REPO_ROOT, check=args.check)
    stream = sys.stderr if outcome.code == 2 else sys.stdout
    print(outcome.report, file=stream)
    for bp in outcome.not_found:
        print(f"WARNING: {bp} is not in any scope table; left TBD / pending", file=sys.stderr)
    return outcome.code


if __name__ == "__main__":
    sys.exit(main())
