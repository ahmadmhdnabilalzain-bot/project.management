#!/usr/bin/env python3
"""Check that every pin of the Node, Keycloak and Caddy images is the same.

The demo realm is developed against the Keycloak of the dev stack, and the edge
configuration is validated and tested against one Caddy. A bump of one file
without the others would ship a version that nothing exercised. Upgrade all the
files of an image together, on purpose (a Dependabot bump of only one is wrong).

The WHOLE reference is compared, tag and digest, and the digest is mandatory:
a tag can move, and these images are deployed.

  * Node:     apps/api/Dockerfile, apps/web/Dockerfile; the version also equals .nvmrc
  * Keycloak: infra/docker/docker-compose.yml, infra/render/keycloak/Dockerfile
  * Caddy:    apps/web/Dockerfile, infra/render/auth-edge/Dockerfile,
              .github/workflows/ci.yml (job edge-config)

A pin of either image in any other Dockerfile (also Dockerfile.*), compose file,
chart or workflow is refused, with or without a registry prefix, so a new copy
cannot go unchecked.

Exit status:
  0  every image has one reference across its files
  1  the references of an image differ, or Node differs from .nvmrc
  2  a file or a pin could not be read, or a pin exists in an unlisted file

Standard library only.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

# image name -> (repository as written, files that must pin it)
IMAGES = {
    "node": ("node", ("apps/api/Dockerfile", "apps/web/Dockerfile")),
    "keycloak": (
        "quay.io/keycloak/keycloak",
        ("infra/docker/docker-compose.yml", "infra/render/keycloak/Dockerfile"),
    ),
    "caddy": (
        "caddy",
        ("apps/web/Dockerfile", "infra/render/auth-edge/Dockerfile", ".github/workflows/ci.yml"),
    ),
}
# Where an unlisted pin would matter (anything that names an image to run or build).
SCANNED = ("Dockerfile", "Dockerfile.*", "apps/*/Dockerfile", "apps/*/Dockerfile.*",
           "infra/**/Dockerfile", "infra/**/Dockerfile.*", "infra/**/*.yml", "infra/**/*.yaml",
           ".github/workflows/*.yml", "*.yml", "*.yaml")  # fmt: skip


NVMRC = ".nvmrc"


class PinError(Exception):
    """A pin could not be read, or exists where it is not checked."""


def reference_pattern(repository: str) -> re.Pattern[str]:
    """`[registry/path/]repository:<version>[@sha256:...]`, or the digest without a tag.

    A registry or mirror prefix is part of the match, so a prefixed copy is found
    (and, in a listed file, differs from the other pins). A longer name such as
    `foocaddy` does not match.
    """
    prefix = r"(?:[\w.-]+(?::\d+)?/)*"
    digest = r"@sha256:[0-9a-f]{64}"
    version = rf"(?::\d[\w.-]*(?:{digest})?|{digest})"
    return re.compile(rf"(?<![\w.-]){prefix}{re.escape(repository)}{version}")


def read_pin(root: Path, relative: str, repository: str) -> str:
    try:
        text = (root / relative).read_text(encoding="utf-8")
    except OSError as exc:
        raise PinError(f"cannot read {relative}: {exc}") from exc
    references = sorted(set(reference_pattern(repository).findall(text)))
    if len(references) != 1:
        raise PinError(f"expected one {repository} pin in {relative}, found {references or 'none'}")
    if "@sha256:" not in references[0]:
        raise PinError(f"{relative} pins {references[0]} without a digest")
    return references[0]


def unlisted_pins(root: Path, repository: str, listed: tuple[str, ...]) -> list[str]:
    pattern = reference_pattern(repository)
    found = set()
    for glob in SCANNED:
        for path in root.glob(glob):
            relative = path.relative_to(root).as_posix()
            if relative not in listed and "node_modules" not in path.parts and path.is_file():
                if pattern.search(path.read_text(encoding="utf-8")):
                    found.add(relative)
    return sorted(found)


def node_version_matches(root: Path, relative: str, reference: str) -> bool:
    """The image must run the Node that developers and CI run (.nvmrc)."""
    try:
        expected = (root / NVMRC).read_text(encoding="utf-8").strip().removeprefix("v")
    except OSError as exc:
        raise PinError(f"cannot read {NVMRC}: {exc}") from exc
    tagged = re.search(r":(\d+\.\d+\.\d+)(?![\d.])", reference)
    if tagged is None:
        raise PinError(f"{relative} pins {reference} without a full version tag")
    if tagged.group(1) == expected:
        return True
    print(
        f"image-pins: FAILED, {relative} ships Node {tagged.group(1)} but {NVMRC} says {expected}",
        file=sys.stderr,
    )
    return False


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    root = Path(args[0]) if args else Path(__file__).resolve().parent.parent
    status = 0
    try:
        for name, (repository, files) in IMAGES.items():
            strays = unlisted_pins(root, repository, files)
            if strays:
                raise PinError(f"{name} is pinned in unchecked file(s): {', '.join(strays)}")
            found = {relative: read_pin(root, relative, repository) for relative in files}
            if len(set(found.values())) > 1:
                print(f"image-pins: FAILED, the {name} pins differ:", file=sys.stderr)
                for relative, reference in found.items():
                    print(f"  {relative}: {reference}", file=sys.stderr)
                status = 1
            else:
                if name == "node" and not node_version_matches(root, *next(iter(found.items()))):
                    status = 1
                    continue
                print(f"image-pins: OK ({next(iter(found.values())).split('@')[0]} in {len(files)} files)")
    except PinError as exc:
        print(f"image-pins: cannot read pins: {exc}", file=sys.stderr)
        return 2
    return status


if __name__ == "__main__":
    sys.exit(main())
