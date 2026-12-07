#!/usr/bin/env python3
"""Check that every `resource:action` permission token in the module specs is
defined, exactly once, in the permission catalogue (spec 01, section 3.3).

What it checks:
  * Catalogue shape. The catalogue is the table under "### 3.3 Permission
    catalogue" in docs/product/modules/01-platform-core.md. Column 1 lists one
    or more resources in backticks and column 2 lists the actions in backticks.
    A (resource, action) pair may be defined only once, an action may not be
    repeated inside one cell, and a resource may appear in only one row.
  * Inline tokens. Every inline-backticked `resource:action` token in
    docs/product/modules/*.md (TEMPLATE.md excluded) must be a catalogue pair.
  * Fenced blocks (for example Mermaid diagrams). Bare, unbackticked
    `resource:action` tokens inside fenced code blocks are checked when the
    resource is a catalogue resource, so a stale name in a diagram is caught.
  * Party-type role templates (spec 01 section 3.4.1). Each action named in a
    template cell must be defined for the resource of that row.

Tokens that are not permissions go in ALLOWLIST below, each with a reason.

Exit status:
  0  every token is defined and the catalogue has no duplicates
  1  one or more violations (undefined token, duplicate pair, or a resource in
     two rows). Each is printed with file and line
  2  the catalogue could not be read (missing file, heading or rows)

Standard library only.
"""

from __future__ import annotations

import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

CATALOGUE_FILE = "01-platform-core.md"
CATALOGUE_HEADING = "### 3.3 Permission catalogue"
CATALOGUE_END_PREFIX = "#### 3.3.1"
PARTY_HEADING = "#### 3.4.1 Party-type templates"
PARTY_END_PREFIX = "#### 3.4.2"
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
# Bare token inside a fenced block. The lookbehind keeps it from matching the
# tail of URLs, dotted names and other `a:b` shapes.
BARE_TOKEN_RE = re.compile(r"(?<![\w.:/#-])([a-z][a-z0-9_]*):([a-z][a-z0-9_-]*|\*)(?![\w-])")


class CatalogueError(Exception):
    """The catalogue section is missing or has no usable rows."""


@dataclass
class Catalogue:
    """Parsed catalogue: the defined pairs plus any structural problems."""

    pairs: set[str] = field(default_factory=set)
    resources: set[str] = field(default_factory=set)
    problems: list[tuple[int, str]] = field(default_factory=list)  # (line number, message)


def parse_catalogue(text: str) -> Catalogue:
    """Parse the catalogue table. Raises CatalogueError if it is missing or empty."""
    lines = text.splitlines()
    try:
        start = next(i for i, line in enumerate(lines) if line.startswith(CATALOGUE_HEADING))
    except StopIteration as exc:
        raise CatalogueError(f"heading {CATALOGUE_HEADING!r} not found") from exc

    catalogue = Catalogue()
    first_row_of_resource: dict[str, int] = {}
    first_line_of_pair: dict[str, int] = {}
    for index in range(start + 1, len(lines)):
        line = lines[index]
        number = index + 1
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
            if resource in first_row_of_resource:
                catalogue.problems.append(
                    (number, f"resource `{resource}` is defined in two rows (lines {first_row_of_resource[resource]} and {number})")
                )
            else:
                first_row_of_resource[resource] = number
            for action in actions:
                pair = f"{resource}:{action}"
                if pair in first_line_of_pair:
                    catalogue.problems.append(
                        (number, f"duplicate catalogue entry `{pair}` (first defined on line {first_line_of_pair[pair]})")
                    )
                else:
                    first_line_of_pair[pair] = number
                catalogue.pairs.add(pair)
            catalogue.resources.add(resource)
    if not catalogue.pairs:
        raise CatalogueError("catalogue table has no rows")
    return catalogue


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


def extract_fenced_tokens(text: str, resources: set[str]) -> list[tuple[int, str]]:
    """Return (line number, token) for bare `resource:action` tokens inside fenced blocks.

    Only tokens whose resource is a catalogue resource count, so diagram labels
    and code such as `https://` are not mistaken for permissions.
    """
    found: list[tuple[int, str]] = []
    in_fence = False
    for number, line in enumerate(text.splitlines(), start=1):
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
            continue
        if not in_fence:
            continue
        for match in BARE_TOKEN_RE.finditer(line):
            if match.group(1) in resources:
                found.append((number, f"{match.group(1)}:{match.group(2)}"))
    return found


def party_template_pairs(text: str) -> list[tuple[int, str]]:
    """Return (line number, pair) for every action in the party-type template cells (spec 01 3.4.1).

    Rows look like `| `rfi` | view, respond | ... | A1, A2 |`. The first column
    is the resource, the last is the ABAC column (prose, skipped), and the
    columns in between list actions or `none`.
    """
    lines = text.splitlines()
    try:
        start = next(i for i, line in enumerate(lines) if line.startswith(PARTY_HEADING))
    except StopIteration:
        return []
    pairs: list[tuple[int, str]] = []
    for index in range(start + 1, len(lines)):
        line = lines[index]
        if line.startswith(PARTY_END_PREFIX) or line.startswith("###"):
            break
        match = re.match(r"\| `([a-z][a-z0-9_]*)` \|(.*)\|\s*$", line)
        if not match:
            continue
        cells = match.group(2).split("|")[:-1]  # drop the ABAC column
        for cell in cells:
            for action in (a.strip() for a in cell.split(",")):
                if action and action != "none":
                    pairs.append((index + 1, f"{match.group(1)}:{action}"))
    return pairs


def check(root: Path) -> list[str]:
    """Return one message per violation. Raises CatalogueError if the catalogue is unusable."""
    modules = root / MODULES_DIR
    catalogue_path = modules / CATALOGUE_FILE
    if not catalogue_path.is_file():
        raise CatalogueError(f"{catalogue_path} not found")
    catalogue_text = catalogue_path.read_text(encoding="utf-8")
    catalogue = parse_catalogue(catalogue_text)
    rel_catalogue = catalogue_path.relative_to(root)

    problems: list[str] = [f"{rel_catalogue}:{number}: {message}" for number, message in catalogue.problems]

    for number, pair in party_template_pairs(catalogue_text):
        if pair not in catalogue.pairs and pair not in ALLOWLIST:
            problems.append(f"{rel_catalogue}:{number}: party template grants `{pair}`, which is not in the catalogue")

    for path in sorted(modules.glob("*.md")):
        if path.name == "TEMPLATE.md":
            continue
        text = path.read_text(encoding="utf-8")
        rel = path.relative_to(root)
        for number, token in extract_tokens(text) + extract_fenced_tokens(text, catalogue.resources):
            if token in catalogue.pairs or token in ALLOWLIST:
                continue
            problems.append(f"{rel}:{number}: `{token}` is not in the spec 01 section 3.3 catalogue")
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
        print(f"{len(problems)} violation(s).", file=sys.stderr)
        return 1
    print("permission-catalogue: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
