#!/usr/bin/env python3
"""Check that the dev stack's Postgres equals the integration test's and the deployed image's.

The integration tests (Testcontainers) must run against the same Postgres major
and minor as the dev stack and, later, the deployment targets. A bump of one
without the other would let the tests pass on a version we do not run. Upgrade
all of them together, on purpose (a Dependabot bump of only one is wrong).

What it compares (digest suffixes are ignored, only the tag counts):
  * infra/docker/docker-compose.yml: the `image: postgres:<tag>[@sha256:...]` line.
  * apps/api/test/support/postgres-image.ts: the
    `export const POSTGRES_IMAGE = 'postgres:<tag>'` constant that every
    integration-test harness imports.
  * infra/render/admin/Dockerfile: an image that is deployed, so the WHOLE
    reference, tag and digest, equals the dev stack's, and the digest is mandatory.
It also refuses any other `postgres:<tag>` literal under apps/api/test, so a
harness cannot start a container on a second, unchecked pin.

Exit status:
  0  the pins agree
  1  the tags differ, or the deployed image is not the dev stack's
  2  a file or a pin could not be read (missing file, no pin, more than one pin),
     or a second pin exists under apps/api/test

Standard library only.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

COMPOSE_FILE = "infra/docker/docker-compose.yml"
TEST_FILE = "apps/api/test/support/postgres-image.ts"
TEST_DIR = "apps/api/test"
ADMIN_FILE = "infra/render/admin/Dockerfile"

COMPOSE_PIN = re.compile(r"^\s*image:\s*['\"]?postgres:([^@\s'\"]+)(?:@\S+)?['\"]?\s*$", re.MULTILINE)
TEST_PIN = re.compile(r"""POSTGRES_IMAGE\s*=\s*['"]postgres:([^@\s'"]+)(?:@[^'"]*)?['"]""")
# Tag and digest together.
COMPOSE_REFERENCE = re.compile(r"^\s*image:\s*['\"]?postgres:([^\s'\"]+@sha256:[0-9a-f]{64})", re.MULTILINE)
# Every stage of the deployed image that starts from Postgres, in any of its spellings.
ADMIN_STAGE = re.compile(
    r"^\s*FROM\s+(?:--\S+\s+)*((?:(?:registry-1\.|index\.)?docker\.io/)?(?:library/)?postgres(?:[:@]\S+)?)(?:\s|$)",
    re.MULTILINE | re.IGNORECASE,
)
STRAY_PIN = re.compile(r"""['"`]postgres:\d""")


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


def stray_pins(root: Path) -> list[str]:
    """Files under TEST_DIR, other than TEST_FILE, that pin a postgres image themselves."""
    allowed = (root / TEST_FILE).resolve()
    found = []
    for path in sorted((root / TEST_DIR).rglob("*.ts")):
        if "node_modules" in path.parts or path.resolve() == allowed:
            continue
        if STRAY_PIN.search(path.read_text(encoding="utf-8")):
            found.append(path.relative_to(root).as_posix())
    return found


def check(root: Path) -> tuple[str, str]:
    compose_tag = read_single_pin(root, COMPOSE_FILE, COMPOSE_PIN)
    test_tag = read_single_pin(root, TEST_FILE, TEST_PIN)
    strays = stray_pins(root)
    if strays:
        raise PinError(
            f"postgres image pinned outside {TEST_FILE}: {', '.join(strays)}; import POSTGRES_IMAGE instead"
        )
    return compose_tag, test_tag


def deployed_references(root: Path) -> tuple[str, str]:
    """The dev stack's reference, and the deployed one: any stage that differs from it, else it."""
    compose = read_single_pin(root, COMPOSE_FILE, COMPOSE_REFERENCE)
    stages = ADMIN_STAGE.findall((root / ADMIN_FILE).read_text(encoding="utf-8"))
    if not stages:
        raise PinError(f"no postgres image pin found in {ADMIN_FILE}")
    if unpinned := [image for image in stages if "@sha256:" not in image]:
        raise PinError(f"{ADMIN_FILE} starts from {', '.join(unpinned)} without a digest")
    # Tag and digest, without the registry and the "postgres:" before them.
    references = [image.split("postgres:", 1)[-1] for image in stages]
    return compose, next((found for found in references if found != compose), compose)


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    root = Path(args[0]) if args else Path(__file__).resolve().parent.parent
    try:
        compose_tag, test_tag = check(root)
        compose_image, admin_image = deployed_references(root)
    except PinError as exc:
        print(f"postgres-pin: cannot read pins: {exc}", file=sys.stderr)
        return 2
    if compose_tag != test_tag:
        print("postgres-pin: FAILED", file=sys.stderr)
        print(f"  {COMPOSE_FILE} uses postgres:{compose_tag}", file=sys.stderr)
        print(f"  {TEST_FILE} uses postgres:{test_tag}", file=sys.stderr)
        print("  Upgrade the dev stack, the integration test and the deployment targets together.", file=sys.stderr)
        return 1
    if compose_image != admin_image:
        print("postgres-pin: FAILED", file=sys.stderr)
        print(f"  {COMPOSE_FILE} uses postgres:{compose_image}", file=sys.stderr)
        print(f"  {ADMIN_FILE} uses postgres:{admin_image}", file=sys.stderr)
        return 1
    print(f"postgres-pin: OK (postgres:{compose_tag})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
