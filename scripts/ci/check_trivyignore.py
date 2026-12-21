#!/usr/bin/env python3
"""Every image-scan exception must carry a reason and a near expiry date.

The policy (docs/development.md, "Image scanning policy"):
  * the only exception file is `.trivyignore.yaml` at the repository root; the bare
    `.trivyignore` list is not allowed, because it can hold neither field;
  * every entry has an `id`, a non-empty `statement` (why) and an `expired_at` date
    that is in the future and at most 30 days away;
  * a vulnerability entry names the files it covers in `paths`, each one literally
    (no glob), and an id appears once. Without this an entry hides its CVE in every
    package of every image (docs/design/RULINGS.md §12).

No file means no exceptions, which passes. Needs PyYAML (requirements-dev.txt) only
when the file exists. Exit status: 0 compliant, 1 violations, 2 unreadable file.
"""

from __future__ import annotations

import datetime as dt
import sys
from pathlib import Path

MAX_DAYS = 30
# The top-level keys Trivy reads from .trivyignore.yaml.
SECTIONS = ("vulnerabilities", "misconfigurations", "secrets", "licenses")
# Trivy reads `paths` as doublestar globs. Any of these characters makes a pattern.
GLOB_CHARACTERS = frozenset("*?[]{}\\")


def is_literal_path(path: object) -> bool:
    return (
        isinstance(path, str)
        and bool(path.strip(" ./"))
        and not GLOB_CHARACTERS.intersection(path)
    )


def violations(document: object, today: dt.date) -> list[str]:
    if document is None:
        return []
    if not isinstance(document, dict):
        return ["the file must be a mapping of sections to lists of entries"]
    problems = [f"unknown section '{key}'" for key in document if key not in SECTIONS]
    for section in SECTIONS:
        entries = document.get(section) or []
        if not isinstance(entries, list):
            problems.append(f"'{section}' must be a list")
            continue
        seen: set[str] = set()
        for index, entry in enumerate(entries):
            where = f"{section}[{index}]"
            if not isinstance(entry, dict):
                problems.append(f"{where} must be a mapping")
                continue
            where = f"{where} ({entry.get('id', 'no id')})"
            if not str(entry.get("id") or "").strip():
                problems.append(f"{where}: 'id' is required")
            elif entry["id"] in seen:
                problems.append(f"{where}: duplicate id; list every path in one entry")
            else:
                seen.add(entry["id"])
            paths = entry.get("paths")
            if section == "vulnerabilities" and not (
                isinstance(paths, list) and paths and all(map(is_literal_path, paths))
            ):
                problems.append(
                    f"{where}: 'paths' is required, a list of literal file paths without globs"
                )
            statement = entry.get("statement")
            if not isinstance(statement, str) or not statement.strip():
                problems.append(f"{where}: 'statement' (the reason) is required")
            expires = entry.get("expired_at")
            # YAML reads 2026-01-31 as a date; a datetime or a string is not accepted.
            if type(expires) is not dt.date:
                problems.append(f"{where}: 'expired_at' is required, as YYYY-MM-DD")
            elif expires <= today:
                problems.append(
                    f"{where}: expired on {expires}; fix the finding or remove the entry"
                )
            elif (expires - today).days > MAX_DAYS:
                problems.append(
                    f"{where}: 'expired_at' {expires} is more than {MAX_DAYS} days away"
                )
    return problems


def check(root: Path, today: dt.date) -> list[str]:
    problems = []
    if (root / ".trivyignore").exists():
        problems.append(
            ".trivyignore is not allowed; use .trivyignore.yaml with a statement and expired_at"
        )
    path = root / ".trivyignore.yaml"
    if path.exists():
        import yaml  # only needed when there is something to check

        document = yaml.safe_load(path.read_text(encoding="utf-8"))
        problems.extend(violations(document, today))
    return problems


def main() -> int:
    root = Path(__file__).resolve().parents[2]
    try:
        problems = check(root, dt.datetime.now(dt.timezone.utc).date())
    except Exception as error:  # an unreadable exception file must never pass
        print(f"trivyignore: cannot check: {error}", file=sys.stderr)
        return 2
    for problem in problems:
        print(f"trivyignore: {problem}", file=sys.stderr)
    if not problems:
        print("trivyignore: OK")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
