#!/usr/bin/env python3
"""Governance checker: keeps the repo's handover/ledger docs structurally valid.

The repo docs are the only memory between Claude sessions, so their format is
enforced mechanically. Standard library only (Python 3.12+).

Usage: python3 scripts/check_governance.py [--root PATH]

Exit status: 0 when every rule passes, 1 when there is any violation.
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

REQUIRED_FILES: tuple[str, ...] = (
    "README.md",
    "CLAUDE.md",
    "SECURITY.md",
    "docs/HANDOVER.md",
    "docs/LEDGER.md",
    "docs/ROADMAP.md",
    "docs/ENGINEERING_STANDARDS.md",
    "docs/AGENT_PLAYBOOK.md",
    "docs/decisions/README.md",
)

HANDOVER_SECTIONS: tuple[str, ...] = (
    "Situation",
    "Background",
    "Assessment",
    "Recommendation",
    "Active work",
    "How to resume",
)

LEDGER_ENTRY_RE = re.compile(r"^### (L-\d{3}) — (\d{4}-\d{2}-\d{2}) — (.+)$")
LEDGER_STATUS_RE = re.compile(
    r"^- \*\*Status:\*\* (active|fulfilled|superseded by (L-\d{3}))$"
)
HANDOVER_UPDATED_RE = re.compile(r"^\*\*Last updated:\*\* (\d{4}-\d{2}-\d{2})")
ROADMAP_PHASE_RE = re.compile(r"^## Phase (\d+) — (.+)$")
ROADMAP_STATUS_RE = re.compile(r"^\*\*Status:\*\* (planned|in progress|blocked|done)$")
ADR_FILENAME_RE = re.compile(r"^(\d{4})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$")
ADR_STATUS_RE = re.compile(
    r"^- \*\*Status:\*\* (Proposed|Accepted|Deprecated|Superseded by \d{4})$"
)
ADR_DATE_RE = re.compile(r"^- \*\*Date:\*\* \d{4}-\d{2}-\d{2}$")
ADR_TITLE_RE = re.compile(r"^# (\d{4})\. .+$")

# The repository every client copy is made from (L-059, L-060).
MASTER_REPOSITORY = "ahmadmhdnabilalzain-bot/project.management"
OS_FILES = {".DS_Store", "Thumbs.db"}


@dataclass(frozen=True)
class Violation:
    """One rule violation. ``line`` is 1-based; 0 means file-level."""

    path: str
    line: int
    message: str

    def __str__(self) -> str:
        return f"{self.path}:{self.line}: {self.message}"


@dataclass(frozen=True)
class Section:
    """A heading and the 1-based line numbers of its body (heading excluded)."""

    heading: str
    line: int
    body: tuple[tuple[int, str], ...]


def _read_lines(path: Path) -> list[str]:
    return path.read_text(encoding="utf-8").splitlines()


def parse_iso_date(text: str) -> date | None:
    """Return the date for a valid YYYY-MM-DD string, else None."""
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def split_sections(lines: list[str]) -> list[Section]:
    """Split lines into sections that start at each heading line.

    A section runs until the next ``## `` or ``### `` heading (or EOF).
    Headings inside fenced code blocks are ignored.
    """
    sections: list[Section] = []
    current: tuple[str, int, list[tuple[int, str]]] | None = None
    in_fence = False
    for number, line in enumerate(lines, start=1):
        if line.startswith("```") or line.startswith("~~~"):
            in_fence = not in_fence
        is_heading = not in_fence and (
            line.startswith("## ") or line.startswith("### ")
        )
        if is_heading:
            if current is not None:
                sections.append(Section(current[0], current[1], tuple(current[2])))
            current = (line, number, [])
        elif current is not None:
            current[2].append((number, line))
    if current is not None:
        sections.append(Section(current[0], current[1], tuple(current[2])))
    return sections


# --- rule a: required files -------------------------------------------------


def check_required_files(root: Path) -> list[Violation]:
    """Rule a: every required file must exist."""
    return [
        Violation(
            rel,
            0,
            f"required file is missing; create {rel} (see docs/AGENT_PLAYBOOK.md "
            "for the expected format)",
        )
        for rel in REQUIRED_FILES
        if not (root / rel).is_file()
    ]


# --- rule b: CLAUDE.md import ----------------------------------------------


def check_claude_import(root: Path) -> list[Violation]:
    """Rule b: CLAUDE.md must import the handover on its own line."""
    path = root / "CLAUDE.md"
    if not path.is_file():
        return []  # reported by rule a
    if any(line == "@docs/HANDOVER.md" for line in _read_lines(path)):
        return []
    return [
        Violation(
            "CLAUDE.md",
            0,
            "missing line '@docs/HANDOVER.md'; add it on a line by itself so "
            "Claude Code auto-loads the handover every session",
        )
    ]


# --- rule c: ledger ---------------------------------------------------------


def check_ledger(root: Path, rel: str = "docs/LEDGER.md") -> list[Violation]:
    """Rule c: append-only ledger structure."""
    path = root / rel
    if not path.is_file():
        return []
    lines = _read_lines(path)
    violations: list[Violation] = []

    entries: list[tuple[int, str, str, Section]] = []  # line, id, date, section
    for section in split_sections(lines):
        if not section.heading.startswith("### "):
            continue
        match = LEDGER_ENTRY_RE.match(section.heading)
        if match is None:
            violations.append(
                Violation(
                    rel,
                    section.line,
                    f"malformed ledger heading {section.heading!r}; use "
                    "'### L-NNN — YYYY-MM-DD — title' (em dash U+2014, single "
                    "spaces) or turn it into a '#### ' sub-heading",
                )
            )
            continue
        entries.append((section.line, match.group(1), match.group(2), section))

    if not entries:
        violations.append(
            Violation(
                rel,
                0,
                "no ledger entries found; add at least one "
                "'### L-001 — YYYY-MM-DD — title' entry",
            )
        )
        return violations

    ids = {entry_id for _, entry_id, _, _ in entries}
    seen: set[str] = set()
    previous_date: date | None = None
    for index, (line, entry_id, date_text, section) in enumerate(entries, start=1):
        number = int(entry_id[2:])
        expected = f"L-{index:03d}"
        if entry_id in seen:
            violations.append(
                Violation(
                    rel,
                    line,
                    f"duplicate ledger ID {entry_id}; IDs are unique and "
                    "append-only, give the new entry the next free number",
                )
            )
        elif entry_id != expected:
            violations.append(
                Violation(
                    rel,
                    line,
                    f"ledger ID {entry_id} out of sequence (expected {expected}); "
                    "IDs start at L-001 and increase by exactly 1 with no gaps",
                )
            )
        seen.add(entry_id)

        parsed = parse_iso_date(date_text)
        if parsed is None:
            violations.append(
                Violation(
                    rel,
                    line,
                    f"{entry_id} has invalid date {date_text!r}; use a real "
                    "calendar date in YYYY-MM-DD form",
                )
            )
        else:
            if previous_date is not None and parsed < previous_date:
                violations.append(
                    Violation(
                        rel,
                        line,
                        f"{entry_id} date {date_text} is earlier than the previous "
                        f"entry ({previous_date.isoformat()}); the ledger is "
                        "append-only and chronological, fix the date or move "
                        "the entry to the end",
                    )
                )
            previous_date = parsed

        body = [text for _, text in section.body]
        if not any(text.startswith("- **Verbatim:**") for text in body):
            violations.append(
                Violation(
                    rel,
                    line,
                    f"{entry_id} lacks a '- **Verbatim:**' line; quote the "
                    "owner's words exactly",
                )
            )
        status_lines = [
            (number_, text)
            for number_, text in section.body
            if text.startswith("- **Status:**")
        ]
        status_match = None
        for _, text in status_lines:
            status_match = LEDGER_STATUS_RE.match(text)
            if status_match:
                break
        if status_match is None:
            violations.append(
                Violation(
                    rel,
                    status_lines[0][0] if status_lines else line,
                    f"{entry_id} has no valid status line; use exactly "
                    "'- **Status:** active', '- **Status:** fulfilled' or "
                    "'- **Status:** superseded by L-NNN'",
                )
            )
        elif status_match.group(2) is not None:
            target = status_match.group(2)
            if target not in ids:
                violations.append(
                    Violation(
                        rel,
                        line,
                        f"{entry_id} is superseded by {target}, which does not "
                        "exist; point at an existing later entry",
                    )
                )
            elif int(target[2:]) <= number:
                violations.append(
                    Violation(
                        rel,
                        line,
                        f"{entry_id} is superseded by {target}, which is not a "
                        "higher number; an entry can only be superseded by a "
                        "later one",
                    )
                )
    return violations


# --- rule d: handover -------------------------------------------------------


def check_handover(
    root: Path, today: date | None = None, rel: str = "docs/HANDOVER.md"
) -> list[Violation]:
    """Rule d: handover freshness stamp and required sections."""
    path = root / rel
    if not path.is_file():
        return []
    if today is None:
        today = datetime.now(timezone.utc).date()
    lines = _read_lines(path)
    violations: list[Violation] = []

    stamp = None
    for number, line in enumerate(lines, start=1):
        match = HANDOVER_UPDATED_RE.match(line)
        if match:
            stamp = (number, match.group(1))
            break
    if stamp is None:
        violations.append(
            Violation(
                rel,
                0,
                "missing '**Last updated:** YYYY-MM-DD' line; add it near the "
                "top and refresh it on every handover edit",
            )
        )
    else:
        number, text = stamp
        parsed = parse_iso_date(text)
        if parsed is None:
            violations.append(
                Violation(
                    rel,
                    number,
                    f"'Last updated' date {text!r} is not a valid date; use "
                    "YYYY-MM-DD",
                )
            )
        elif parsed > today + timedelta(days=1):
            violations.append(
                Violation(
                    rel,
                    number,
                    f"'Last updated' date {text} is in the future (today UTC is "
                    f"{today.isoformat()}); correct the date",
                )
            )

    headings = {line[3:].strip() for line in lines if line.startswith("## ")}
    for name in HANDOVER_SECTIONS:
        if name not in headings:
            violations.append(
                Violation(
                    rel,
                    0,
                    f"missing section '## {name}'; add it (required: "
                    f"{', '.join(HANDOVER_SECTIONS)})",
                )
            )
    return violations


# --- rule e: roadmap --------------------------------------------------------


def check_roadmap(root: Path, rel: str = "docs/ROADMAP.md") -> list[Violation]:
    """Rule e: contiguous phases starting at 0, each with a valid status."""
    path = root / rel
    if not path.is_file():
        return []
    lines = _read_lines(path)
    violations: list[Violation] = []
    phases: list[tuple[int, int, Section]] = []  # line, number, section
    for section in split_sections(lines):
        if not section.heading.startswith("## "):
            continue
        match = ROADMAP_PHASE_RE.match(section.heading)
        if match:
            phases.append((section.line, int(match.group(1)), section))
        elif section.heading.startswith("## Phase"):
            violations.append(
                Violation(
                    rel,
                    section.line,
                    f"malformed phase heading {section.heading!r}; use "
                    "'## Phase N — title' (em dash U+2014)",
                )
            )

    if not phases:
        violations.append(
            Violation(
                rel,
                0,
                "no phases found; add '## Phase 0 — title' as the first phase",
            )
        )
        return violations

    for index, (line, number, section) in enumerate(phases):
        if number != index:
            violations.append(
                Violation(
                    rel,
                    line,
                    f"Phase {number} is out of sequence (expected Phase "
                    f"{index}); phases start at 0 and increase by 1 with no gaps",
                )
            )
        if not any(ROADMAP_STATUS_RE.match(text) for _, text in section.body):
            violations.append(
                Violation(
                    rel,
                    line,
                    f"Phase {number} lacks a valid status line; add exactly "
                    "'**Status:** planned|in progress|blocked|done'",
                )
            )
    return violations


# --- rule f: ADRs -----------------------------------------------------------


def check_decisions(root: Path, rel_dir: str = "docs/decisions") -> list[Violation]:
    """Rule f: ADR filenames, numbering, headers and index."""
    directory = root / rel_dir
    if not directory.is_dir():
        return []
    violations: list[Violation] = []
    adrs: list[tuple[str, int]] = []  # filename, number
    for path in sorted(directory.iterdir()):
        name = path.name
        if not path.is_file() or name in ("README.md", "TEMPLATE.md"):
            continue
        rel = f"{rel_dir}/{name}"
        match = ADR_FILENAME_RE.match(name)
        if match is None:
            violations.append(
                Violation(
                    rel,
                    0,
                    "ADR filename must match NNNN-kebab-case-title.md (lowercase "
                    "letters, digits and hyphens); rename the file, or move "
                    "non-ADR files out of docs/decisions/",
                )
            )
            continue
        adrs.append((name, int(match.group(1))))

        lines = _read_lines(path)
        first_heading = next((l for l in lines if l.startswith("#")), None)
        title = ADR_TITLE_RE.match(first_heading) if first_heading else None
        if title is None:
            violations.append(
                Violation(
                    rel,
                    0,
                    "first heading must be '# NNNN. <title>'; fix the title line",
                )
            )
        elif int(title.group(1)) != int(match.group(1)):
            violations.append(
                Violation(
                    rel,
                    1 + lines.index(first_heading),
                    f"heading number {title.group(1)} does not match filename "
                    f"number {match.group(1)}; make them equal",
                )
            )
        if not any(ADR_STATUS_RE.match(l) for l in lines):
            violations.append(
                Violation(
                    rel,
                    0,
                    "missing status line; add exactly '- **Status:** Proposed|"
                    "Accepted|Deprecated|Superseded by NNNN'",
                )
            )
        if not any(ADR_DATE_RE.match(l) for l in lines):
            violations.append(
                Violation(
                    rel,
                    0,
                    "missing date line; add '- **Date:** YYYY-MM-DD'",
                )
            )

    seen: set[int] = set()
    for index, (name, number) in enumerate(sorted(adrs, key=lambda a: (a[1], a[0]))):
        rel = f"{rel_dir}/{name}"
        if number in seen:
            violations.append(
                Violation(
                    rel,
                    0,
                    f"duplicate ADR number {number:04d}; renumber to the next "
                    "free number",
                )
            )
            continue
        expected = len(seen) + 1
        if number != expected:
            violations.append(
                Violation(
                    rel,
                    0,
                    f"ADR number {number:04d} out of sequence (expected "
                    f"{expected:04d}); numbers start at 0001 and are contiguous",
                )
            )
        seen.add(number)

    index_path = directory / "README.md"
    if index_path.is_file():
        index_text = index_path.read_text(encoding="utf-8")
        for name, _ in adrs:
            if f"({name})" not in index_text:
                violations.append(
                    Violation(
                        f"{rel_dir}/README.md",
                        0,
                        f"ADR {name} is not indexed; add a markdown link "
                        f"'({name})' to the index",
                    )
                )
    return violations


# --- orchestration ----------------------------------------------------------


def check_client_folder(root: Path, repository: str | None) -> list[Violation]:
    """In the master, ``client/`` holds only its guide: a client's files belong in its copy.

    CI names the repository in ``GITHUB_REPOSITORY``. A manifest does not make the
    master a copy, and the rule runs on documentation-only changes too.
    """
    folder = root / "client"
    if (repository or "").lower() != MASTER_REPOSITORY or not folder.is_dir():
        return []
    return [
        Violation(
            f"client/{entry.name}",
            0,
            "the master's client folder holds only README.md; "
            "a client's files belong in that client's private copy",
        )
        for entry in sorted(folder.iterdir())
        if entry.name != "README.md" and entry.name not in OS_FILES
    ]


def check_replay_gate(root: Path) -> list[Violation]:
    """A consumer needs the command that republishes events, or a release gate that asks for it.

    Without that command, a lost queue loses the consumer's work for good (ADR-0013 D5).
    """
    registry = root / "apps/api/src/platform/events/registered-consumers.ts"
    if not registry.is_file():
        return []
    registered = re.search(r"\breturn\s*\[\s*(\])?", registry.read_text(encoding="utf-8"))
    if registered and registered.group(1):
        return []
    if (root / "apps/api/src/processes/republish.ts").is_file():
        return []
    release = root / "docs/design/release-and-client-copies.md"
    if release.is_file() and re.search(
        r"^\|[^|\n]*republishes events", release.read_text(encoding="utf-8"), re.MULTILINE
    ):
        return []
    return [
        Violation(
            "docs/design/release-and-client-copies.md",
            0,
            "a consumer is registered: ship apps/api/src/processes/republish.ts, or keep the "
            "release gate row that asks for the command that republishes events",
        )
    ]


def run_all_checks(
    root: Path, today: date | None = None, repository: str | None = None
) -> list[Violation]:
    """Run every rule and return all violations."""
    return [
        *check_required_files(root),
        *check_claude_import(root),
        *check_ledger(root),
        *check_handover(root, today),
        *check_roadmap(root),
        *check_decisions(root),
        *check_client_folder(root, repository),
        *check_replay_gate(root),
    ]


def main(argv: list[str] | None = None) -> int:
    default_root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", type=Path, default=default_root, help="repo root")
    args = parser.parse_args(argv)

    violations = run_all_checks(args.root, repository=os.environ.get("GITHUB_REPOSITORY"))
    for violation in violations:
        print(violation)
    if violations:
        print(f"governance: {len(violations)} violation(s) found")
        return 1
    print("governance: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
