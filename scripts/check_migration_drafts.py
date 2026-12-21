#!/usr/bin/env python3
"""Guard the draft migration lane (apps/api/drizzle/drafts/).

A slice writes its migration as `drafts/<slice-id>.sql`; the leader turns it into the next
numbered migration at merge (`scripts/renumber_migrations`). Three rules keep that lane safe:

  1. Names. Every file in `drafts/` is `README.md` or `<slice-id>.sql`, and the slice id matches
     SLICE_ID. Anything else would be applied in an order nobody chose.
  2. One lane per branch. A branch must not add both a draft and a numbered migration (both
     would claim the next number, or one would be applied twice). The check compares the branch
     with its base (`origin/main` by default). If the base ref does not exist (a shallow clone
     that did not fetch main), the check says so and is SKIPPED, exit 0: it can only run where
     the base is known, and CI fetches it.
  3. Empty on main. With `--require-empty`, `drafts/` may hold only `README.md`. CI runs this on
     pushes to `main`, never on branches (a branch is allowed to carry a draft).

Exit status: 0 ok (or rule 2 skipped), 1 a rule is broken, 2 the repository could not be read.

Keep SLICE_ID equal to SLICE_ID_PATTERN in
apps/api/src/platform/database/migrations/drafts.ts (scripts/tests/test_check_migration_drafts.py
fails if they differ). Standard library only.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

DRAFTS_DIR = "apps/api/drizzle/drafts"
NUMBERED_PATTERN = re.compile(r"^apps/api/drizzle/\d{4}_[^/]+\.sql$")
SLICE_ID = r"^(P-[A-Z0-9]+|M\d{2}-\d+[ab]?)$"
DEFAULT_BASE = "origin/main"
README = "README.md"


def draft_name_problems(root: Path) -> list[str]:
    """Rule 1: every entry of drafts/ is README.md or <slice-id>.sql."""
    drafts = root / DRAFTS_DIR
    if not drafts.is_dir():
        return []
    problems = []
    for entry in sorted(drafts.iterdir()):
        if entry.name == README and entry.is_file():
            continue
        slice_id = entry.name[: -len(".sql")] if entry.name.endswith(".sql") else None
        if not entry.is_file() or slice_id is None or not re.match(SLICE_ID, slice_id):
            problems.append(
                f"{DRAFTS_DIR}/{entry.name} is not a draft: a draft is <slice-id>.sql and "
                f"the slice id must match {SLICE_ID}"
            )
    return problems


def leftover_problems(root: Path) -> list[str]:
    """Rule 3: nothing but README.md in drafts/ (used on main)."""
    drafts = root / DRAFTS_DIR
    if not drafts.is_dir():
        return []
    return [
        f"{DRAFTS_DIR}/{entry.name} is still on main: renumber it with scripts/renumber_migrations"
        for entry in sorted(drafts.iterdir())
        if entry.name != README
    ]


def _git(root: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args], cwd=root, capture_output=True, text=True, check=False
    )


def added_files(root: Path, base: str) -> list[str] | None:
    """Paths present in HEAD and absent from `base` (a two-dot tree diff, so no merge base is
    needed and a shallow clone works). None when `base` is not a known ref."""
    if _git(root, "rev-parse", "--verify", "--quiet", f"{base}^{{commit}}").returncode != 0:
        return None
    result = _git(root, "diff", "--name-only", "--diff-filter=A", base, "HEAD")
    if result.returncode != 0:
        raise RuntimeError(f"git diff against {base} failed: {result.stderr.strip()}")
    return [line for line in result.stdout.splitlines() if line]


def mixed_lane_problems(added: list[str]) -> list[str]:
    """Rule 2: the branch adds a draft and a numbered migration."""
    drafts = [path for path in added if path.startswith(f"{DRAFTS_DIR}/") and path.endswith(".sql")]
    numbered = [path for path in added if NUMBERED_PATTERN.match(path)]
    if drafts and numbered:
        return [
            "this branch adds both a draft migration and a numbered migration "
            f"(drafts: {', '.join(drafts)}; numbered: {', '.join(numbered)}). "
            "Use a draft, and let the leader renumber it at merge"
        ]
    return []


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument("--base", default=DEFAULT_BASE, help="ref the branch is compared with")
    parser.add_argument(
        "--require-empty",
        action="store_true",
        help="fail if drafts/ holds a draft (for pushes to main)",
    )
    args = parser.parse_args(argv)

    problems = draft_name_problems(args.root)
    if args.require_empty:
        problems += leftover_problems(args.root)
    else:
        try:
            added = added_files(args.root, args.base)
        except (OSError, RuntimeError) as error:
            print(f"ERROR: {error}", file=sys.stderr)
            return 2
        if added is None:
            print(
                f"SKIPPED the one-lane check: {args.base} does not exist here "
                "(fetch it to enable the check)."
            )
        else:
            problems += mixed_lane_problems(added)

    for problem in problems:
        print(f"ERROR: {problem}", file=sys.stderr)
    if problems:
        return 1
    print("migration drafts: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
