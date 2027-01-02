"""The product's images of one commit, each with the list of the parts inside it (SBOM).

Used to prove that a release builds, and by a client's copy, which builds its own images (design
§1). Nothing is pushed to a registry. `docker` and `trivy` do the work; TRIVY_BIN names another
trivy than the one on PATH.
"""

from __future__ import annotations

import hashlib
import json
import os
import shlex
import subprocess
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from release.client import MANIFEST, named_in
from release.drift import base_release, require_no_drift
from release.errors import ReleaseError
from release.git import Repository
from release.publish import Publisher
from release.versions import Version, released

BAKE_FILE = "scripts/ci/docker-bake.hcl"
# The four images of the product. `demo-admin` belongs to the demo only.
IMAGES = ("api", "web", "auth-edge", "keycloak")
RECORD = "images.json"

# A command and what it needs in its environment; returns what it printed on standard output.
Tool = Callable[[list[str], dict[str, str]], str]


@dataclass(frozen=True)
class ImagesRequest:
    checkout: Path
    version: Version
    out: Path
    # Further bake files, read after the repository's own: a registry mirror, a proxy.
    overrides: tuple[Path, ...] = ()
    # The master's commit before its tag exists, as the release workflow builds it.
    candidate: bool = False


def run_tool(command: list[str], environment: dict[str, str]) -> str:
    """Errors and progress go straight to the log; standard output is returned, or shown on failure."""
    try:
        result = subprocess.run(
            command, env={**os.environ, **environment}, stdout=subprocess.PIPE, text=True, check=False
        )
    except OSError as error:
        raise ReleaseError(f"cannot run {command[0]}: {error}") from error
    if result.returncode != 0:
        print(result.stdout, end="", flush=True)
        raise ReleaseError(f"{command[0]} failed with status {result.returncode}: see its output above")
    return result.stdout


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build(request: ImagesRequest, publish: Publisher, tool: Tool) -> None:
    """Build, list the parts, scan, and only then write the record of all four."""
    checkout, out, version = request.checkout.resolve(), request.out.resolve(), request.version
    if out.is_relative_to(checkout):
        raise ReleaseError(f"--out {out} must be outside the checkout it describes")
    repository = Repository(checkout)
    if repository.run("status", "--porcelain"):
        raise ReleaseError(f"{checkout} has uncommitted changes: images are built from a commit")
    commit = repository.run("rev-parse", "HEAD")
    client = _client_of(repository, commit, request)
    prefix = "pm" if client is None else f"pm-{client}"
    tags = {name: f"{prefix}-{name}:{version}" for name in IMAGES}
    record = out / RECORD
    publish(f"remove any earlier {record}", lambda: record.unlink(missing_ok=True))
    publish(f"make {out}", lambda: out.mkdir(parents=True, exist_ok=True))

    # The build reads an export of the commit: a working tree also holds files git ignores.
    with tempfile.TemporaryDirectory(prefix="pm-images-") as scratch:
        source = Repository.clone(str(checkout), Path(scratch) / "source", "--no-checkout")
        source.run("checkout", "--quiet", "--detach", commit)
        environment = {"APP_VERSION": str(version), "APP_COMMIT": commit}
        _run(publish, tool, _bake(source.path, request, tags), environment)
        built = _list_parts(publish, tool, out, tags)
        _scan(publish, tool, source.path, list(tags.values()))
    text = json.dumps(
        {"version": str(version), "commit": commit, "client": client, "images": built}, indent=2
    )
    publish(f"write {record}", lambda: record.write_text(text + "\n", encoding="utf-8"))


def _client_of(repository: Repository, commit: str, request: ImagesRequest) -> str | None:
    """Whose images these are, once the version is proven to be that of the checkout."""
    version, manifest = request.version, repository.read(commit, MANIFEST)
    if manifest is None:
        _require_master_version(repository, commit, version, request.candidate)
        return None
    slug = named_in(manifest)
    if slug is None:
        raise ReleaseError(f"{MANIFEST} names no client")
    if request.candidate:
        raise ReleaseError("--candidate is for the release of a master: only a master has one")
    base = base_release(repository, commit)
    if version != base:
        raise ReleaseError(f"this copy is made from {base}, not {version}: upgrade it first")
    require_no_drift(repository, str(base), "HEAD")
    return slug


def _require_master_version(
    repository: Repository, commit: str, version: Version, candidate: bool
) -> None:
    here = [
        tag for tag in released(repository)
        if repository.run("rev-parse", f"refs/tags/{tag}^{{commit}}") == commit
    ]  # fmt: skip
    if not candidate:
        if version not in here:
            raise ReleaseError(
                f"the checkout is not tagged {version}. For a commit before its tag: --candidate"
            )
    elif version in released(repository):
        raise ReleaseError(f"{version} is already released: check out its tag, without --candidate")
    elif here:
        raise ReleaseError(f"this commit is {here[0]}: build it under that version")


def _list_parts(publish: Publisher, tool: Tool, out: Path, tags: dict[str, str]) -> list[dict]:
    trivy = os.environ.get("TRIVY_BIN", "trivy")
    built = []
    for name, tag in tags.items():
        sbom = out / f"sbom-{name}.cdx.json"
        _run(publish, tool, [trivy, "image", "--no-progress", "--format", "cyclonedx",
                             "--output", str(sbom), tag], {})  # fmt: skip
        if publish.dry_run:
            continue
        identifier = tool(["docker", "image", "inspect", "--format", "{{.Id}}", tag], {}).strip()
        built.append({"name": name, "tag": tag, "id": identifier, "sbom": sbom.name,
                      "sbomSha256": digest(sbom), "components": _count_parts(sbom)})  # fmt: skip
    return built


def _scan(publish: Publisher, tool: Tool, source: Path, tags: list[str]) -> None:
    """The gate and the dated exceptions CI holds the same images to."""
    _run(publish, tool, ["python3", str(source / "scripts/ci/check_trivyignore.py")], {})
    _run(publish, tool, ["bash", str(source / "scripts/ci/scan_images.sh"), *tags], {})


def _bake(checkout: Path, request: ImagesRequest, tags: dict[str, str]) -> list[str]:
    """Bake runs from wherever this does, so it is told the checkout's file and its context."""
    command = ["docker", "buildx", "bake", "--allow", f"fs.read={checkout}"]
    for file in (checkout / BAKE_FILE, *request.overrides):
        command += ["--file", str(file)]
    command.append("--load")
    # The bake file builds the web app for the demo, which CI starts and scans.
    # The Keycloak file ends with a demo stage (realm, sign-in cards): a client gets the one before.
    settings = [f"*.context={checkout}", "web.args.VITE_DEPLOYMENT_PROFILE=production",
                "keycloak.target=runtime"]  # fmt: skip
    settings += [f"{name}.tags={tag}" for name, tag in tags.items()]
    for setting in settings:
        command += ["--set", setting]
    return [*command, *IMAGES]


def _run(publish: Publisher, tool: Tool, command: list[str], environment: dict[str, str]) -> None:
    if printed := publish(shlex.join(command), lambda: tool(command, environment)):
        publish.say(str(printed).rstrip())


def _count_parts(sbom: Path) -> int:
    """A list that names nothing was not made from the image, whatever the tool's status said."""
    try:
        data = json.loads(sbom.read_text(encoding="utf-8"))
        parts = data["components"] if data.get("bomFormat") == "CycloneDX" else []
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        raise ReleaseError(f"{sbom} lists no parts: {error!r}") from error
    if not parts:
        raise ReleaseError(f"{sbom} lists no parts")
    return len(parts)
