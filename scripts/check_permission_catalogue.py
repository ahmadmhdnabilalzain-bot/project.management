#!/usr/bin/env python3
"""Check that every `resource:action` permission token in the module specs is
defined in the permission catalogue (spec 01, section 3.3).

Rules:
  * The catalogue is the table under "### 3.3 Permission catalogue" in
    docs/product/modules/01-platform-core.md. Column 1 lists one or more
    resources in backticks, column 2 lists the actions in backticks.
  * Every inline-backticked token shaped like `resource:action` in
    docs/product/modules/*.md (TEMPLATE.md excluded, fenced code blocks
    skipped) must be a (resource, action) pair from that table.
  * Tokens that are not permissions go in ALLOWLIST below, each with a reason.

Exit status: 0 when every token is defined, 1 otherwise (each offender is
listed with file and line), 2 on a malformed catalogue.
Standard library only.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

CATALOGUE_FILE = "01-platform-core.md"
CATALOGUE_HEADING = "### 3.3 Permission catalogue"
CATALOGUE_END_PREFIX = "#### 3.3.1"
MODULES_DIR = Path("docs") / "product" / "modules"

# Tokens that look like permissions but are not. One reason per entry.
ALLOWLIST: dict[str, str] = {
    "resource:action": "format placeholder used when the catalogue syntax is explained",
}

# The action part also matches hyphenated names and the `*` wildcard so that
# non-canonical spellings (`wir:release-hold`, `forecast:*`) are reported
# instead of silently ignored. Catalogue actions use underscores only.
TOKEN_RE = re.compile(r"`([a-z][a-z0-9_]*):([a-z][a-z0-9_-]*|\*)`")
CELL_TOKEN_RE = re.compile(r"`([a-z][a-z0-9_]*)`")


class CatalogueError(Exception):
    """The catalogue section is missing or has no usable rows."""


def parse_catalogue(text: str) -> set[str]:
    """Return the set of `resource:action` strings defined by the catalogue table."""
    lines = text.splitlines()
    try:
        start = next(i for i, line in enumerate(lines) if line.startswith(CATALOGUE_HEADING))
    except StopIteration as exc:
        raise CatalogueError(f"heading {CATALOGUE_HEADING!r} not found") from exc

    pairs: set[str] = set()
    for line in lines[start + 1 :]:
        if line.startswith(CATALOGUE_END_PREFIX) or (line.startswith("#") and not line.startswith("####")):
            break
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) < 2 or set(cells[0]) <= {"-", " "} or cells[0].lower() == "resource":
            continue
        resources = CELL_TOKEN_RE.findall(cells[0])
        actions = CELL_TOKEN_RE.findall(cells[1])
        for resource in resources:
            for action in actions:
                pairs.add(f"{resource}:{action}")
    if not pairs:
        raise CatalogueError("catalogue table has no rows")
    return pairs


def extract_tokens(text: str) -> list[tuple[int, str]]:
    """Return (line number, token) for every inline `resource:action` token, skipping fenced code."""
    found: list[tuple[int, str]] = []
    in_fence = False
    for number, line in enumerate(text.splitlines(), start=1):
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        for match in TOKEN_RE.finditer(line):
            found.append((number, f"{match.group(1)}:{match.group(2)}"))
    return found


def check(root: Path) -> list[str]:
    """Return one message per undefined token. Raises CatalogueError if the catalogue is unusable."""
    modules = root / MODULES_DIR
    catalogue_path = modules / CATALOGUE_FILE
    if not catalogue_path.is_file():
        raise CatalogueError(f"{catalogue_path} not found")
    defined = parse_catalogue(catalogue_path.read_text(encoding="utf-8"))

    problems: list[str] = []
    for path in sorted(modules.glob("*.md")):
        if path.name == "TEMPLATE.md":
            continue
        for number, token in extract_tokens(path.read_text(encoding="utf-8")):
            if token in defined or token in ALLOWLIST:
                continue
            problems.append(f"{path.relative_to(root)}:{number}: `{token}` is not in the spec 01 section 3.3 catalogue")
    return problems


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    root = Path(args[0]) if args else Path(__file__).resolve().parent.parent
    try:
        problems = check(root)
    except CatalogueError as exc:
        print(f"permission-catalogue: cannot read catalogue: {exc}", file=sys.stderr)
        return 2
    if problems:
        print("permission-catalogue: FAILED", file=sys.stderr)
        for problem in problems:
            print(f"  {problem}", file=sys.stderr)
        print(f"{len(problems)} undefined permission token(s).", file=sys.stderr)
        return 1
    print("permission-catalogue: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
