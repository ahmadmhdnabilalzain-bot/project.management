#!/usr/bin/env python3
"""Check that the dev stack's Postgres tag equals the integration test's.

The integration tests (Testcontainers) must run against the same Postgres major
and minor as the dev stack and, later, the deployment targets. A bump of one
without the other would let the tests pass on a version we do not run. Upgrade
all of them together, on purpose (a Dependabot bump of only one is wrong).

What it compares (digest suffixes are ignored, only the tag counts):
  * infra/docker/docker-compose.yml: the `image: postgres:<tag>[@sha256:...]` line.
  * apps/api/test/support/database-fixture.ts (shared by every integration test): the
    `const POSTGRES_IMAGE = 'postgres:<tag>'` constant.

Exit status:
  0  both tags are equal
  1  the tags differ
  2  a file or a pin could not be read (missing file, no pin, more than one pin)

Standard library only.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

COMPOSE_FILE = "infra/docker/docker-compose.yml"
TEST_FILE = "apps/api/test/support/database-fixture.ts"

COMPOSE_PIN = re.compile(r"^\s*image:\s*['\"]?postgres:([^@\s'\"]+)(?:@\S+)?['\"]?\s*$", re.MULTILINE)
TEST_PIN = re.compile(r"""POSTGRES_IMAGE\s*=\s*['"]postgres:([^@\s'"]+)(?:@[^'"]*)?['"]""")


class PinError(Exception):
    """A pin could not be read from a file."""


def read_single_pin(root: Path, relative: str, pattern: re.Pattern[str]) -> str:
    path = root / relative
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise PinError(f"cannot read {relative}: {exc}") from exc
    tags = pattern.findall(text)
    if not tags:
        raise PinError(f"no postgres image pin found in {relative}")
    if len(set(tags)) > 1:
        raise PinError(f"more than one distinct postgres tag in {relative}: {sorted(set(tags))}")
    return tags[0]


def check(root: Path) -> tuple[str, str]:
    return read_single_pin(root, COMPOSE_FILE, COMPOSE_PIN), read_single_pin(root, TEST_FILE, TEST_PIN)


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    root = Path(args[0]) if args else Path(__file__).resolve().parent.parent
    try:
        compose_tag, test_tag = check(root)
    except PinError as exc:
        print(f"postgres-pin: cannot read pins: {exc}", file=sys.stderr)
        return 2
    if compose_tag != test_tag:
        print("postgres-pin: FAILED", file=sys.stderr)
        print(f"  {COMPOSE_FILE} uses postgres:{compose_tag}", file=sys.stderr)
        print(f"  {TEST_FILE} uses postgres:{test_tag}", file=sys.stderr)
        print("  Upgrade the dev stack, the integration test and the deployment targets together.", file=sys.stderr)
        return 1
    print(f"postgres-pin: OK (postgres:{compose_tag})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
