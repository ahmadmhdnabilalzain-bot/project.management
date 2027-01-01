#!/usr/bin/env python3
"""Check that every pin of the Node, Keycloak, Valkey, Caddy and Gotenberg images is the same.

The demo realm is developed against the Keycloak of the dev stack, and the edge
configuration is validated and tested against one Caddy. A bump of one file
without the others would ship a version that nothing exercised. Upgrade all the
files of an image together, on purpose (a Dependabot bump of only one is wrong).

The WHOLE reference is compared, tag and digest, and the digest is mandatory:
a tag can move, and these images are deployed.

  * Node:     apps/api/Dockerfile, apps/web/Dockerfile; the version also equals .nvmrc
  * Keycloak: infra/docker/docker-compose.yml, infra/render/keycloak/Dockerfile
  * Valkey:   infra/docker/docker-compose.yml, apps/api/test/support/infrastructure.ts, render.yaml
  * Caddy:    apps/web/Dockerfile, infra/render/auth-edge/Dockerfile,
              .github/workflows/ci.yml (job images)
  * Gotenberg: infra/renderer/compose.yaml, the chart's values.yaml, render.yaml
  * OpenBao:   infra/key-store/compose.yaml, the chart's values.yaml,
               apps/api/test/support/openbao.ts

A pin of any of them in another Dockerfile (also Dockerfile.*), compose file,
chart, workflow or API test file is refused, with or without a registry prefix,
so a new copy cannot go unchecked. Wherever one of these images is named as an
image (FROM, --from=, an *IMAGE ARG or constant, an image: key, a container
built in a test), it needs a numeric tag or a digest: a bare name, `alpine` or
`lts-slim` is refused. `engines.node` in package.json must be
`>=<.nvmrc> <<next major>`.

Exit status:
  0  every image has one reference across its files
  1  the references of an image differ, or Node or engines differ from .nvmrc
  2  a file or a pin could not be read, or a pin exists in an unlisted file

Standard library only.
"""

from __future__ import annotations

import json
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
    "valkey": (
        "valkey/valkey",
        ("infra/docker/docker-compose.yml", "apps/api/test/support/infrastructure.ts", "render.yaml"),
    ),
    "caddy": (
        "caddy",
        ("apps/web/Dockerfile", "infra/render/auth-edge/Dockerfile", ".github/workflows/ci.yml"),
    ),
    "openbao": (
        "openbao/openbao",
        (
            "infra/key-store/compose.yaml",
            "infra/helm/pm-platform/values.yaml",
            "apps/api/test/support/openbao.ts",
        ),
    ),
    "clamav": (
        "clamav/clamav",
        ("infra/docker/docker-compose.yml", "infra/helm/pm-platform/values.yaml"),
    ),
    # The dev stack extends the compose file and the tests start what it says; the chart and the
    # blueprint of the hosted demo run it.
    "gotenberg": (
        "gotenberg/gotenberg",
        ("infra/renderer/compose.yaml", "infra/helm/pm-platform/values.yaml", "render.yaml"),
    ),
}
# Where an unlisted pin would matter (anything that names an image to run or build).
SCANNED = ("Dockerfile", "Dockerfile.*", "apps/*/Dockerfile", "apps/*/Dockerfile.*",
           "infra/**/Dockerfile", "infra/**/Dockerfile.*", "infra/**/*.yml", "infra/**/*.yaml",
           ".github/workflows/*.yml", "*.yml", "*.yaml", "apps/api/test/**/*.ts")  # fmt: skip


NVMRC = ".nvmrc"
PACKAGE_JSON = "package.json"


# A line that names an image, whatever its tag.
IMAGE_POSITION = re.compile(
    r"""^[ \t]*(?:
          FROM(?:[ \t]+--\S+)*[ \t]+
        | COPY[ \t]+(?:--\S+[ \t]+)*?--from=
        | ARG[ \t]+\w*IMAGE\w*=
        | (?:-[ \t]+)?["']?\w*image["']?:[ \t]*
        | (?:export[ \t]+)?(?:const|let)[ \t]+\w*IMAGE\w*[ \t]*=\s*     # TypeScript constant
        | [^\n]*?\bGenericContainer\(\s*                                # test container
        )["']?(?P<reference>[\w./:@${}-]+)""",
    re.MULTILINE | re.IGNORECASE | re.VERBOSE,
)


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


def scanned_files(root: Path) -> dict[str, str]:
    """Contents of every file that may name an image, by path."""
    return {
        path.relative_to(root).as_posix(): path.read_text(encoding="utf-8")
        for glob in SCANNED
        for path in root.glob(glob)
        if "node_modules" not in path.parts and path.is_file()
    }


def image_name(reference: str) -> str:
    """The reference without its tag and digest."""
    name = reference.split("@")[0]
    head, separator, last = name.rpartition("/")
    return head + separator + last.split(":")[0]


def vague_references(files: dict[str, str], repository: str) -> list[str]:
    """`file: reference` wherever the image is named without a numeric tag or a digest."""
    pinned = reference_pattern(repository)
    found = []
    for relative, text in files.items():
        for match in IMAGE_POSITION.finditer(text):
            reference = match["reference"]
            name = image_name(reference)
            if (name == repository or name.endswith("/" + repository)) and not pinned.fullmatch(reference):
                found.append(f"{relative}: {reference}")
    return sorted(found)


def unlisted_pins(files: dict[str, str], repository: str, listed: tuple[str, ...]) -> list[str]:
    pattern = reference_pattern(repository)
    return sorted(
        relative for relative, text in files.items() if relative not in listed and pattern.search(text)
    )


def read_nvmrc(root: Path) -> str:
    try:
        version = (root / NVMRC).read_text(encoding="utf-8").strip().removeprefix("v")
    except OSError as exc:
        raise PinError(f"cannot read {NVMRC}: {exc}") from exc
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise PinError(f"{NVMRC} must hold a full version, not {version!r}")
    return version


def read_engines(root: Path) -> str:
    try:
        return str(json.loads((root / PACKAGE_JSON).read_text(encoding="utf-8"))["engines"]["node"])
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise PinError(f"cannot read engines.node in {PACKAGE_JSON}: {exc!r}") from exc


def node_version_matches(root: Path, relative: str, reference: str) -> bool:
    """The image must run the Node that developers and CI run (.nvmrc), as `engines` says."""
    expected = read_nvmrc(root)
    tagged = re.search(r":(\d+\.\d+\.\d+)(?![\d.])", reference)
    if tagged is None:
        raise PinError(f"{relative} pins {reference} without a full version tag")
    problems = []
    if tagged.group(1) != expected:
        problems.append(f"{relative} ships Node {tagged.group(1)} but {NVMRC} says {expected}")
    engines, wanted = read_engines(root), f">={expected} <{int(expected.split('.')[0]) + 1}"
    if engines != wanted:
        problems.append(f"engines.node in {PACKAGE_JSON} is '{engines}' but {NVMRC} needs '{wanted}'")
    for problem in problems:
        print(f"image-pins: FAILED, {problem}", file=sys.stderr)
    return not problems


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    root = Path(args[0]) if args else Path(__file__).resolve().parent.parent
    status = 0
    try:
        scanned = scanned_files(root)
        for name, (repository, files) in IMAGES.items():
            vague = vague_references(scanned, repository)
            if vague:
                raise PinError(f"{name} needs a numeric tag or a digest: {', '.join(vague)}")
            strays = unlisted_pins(scanned, repository, files)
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
