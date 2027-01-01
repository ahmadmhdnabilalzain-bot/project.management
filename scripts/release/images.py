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

from release.errors import ReleaseError
from release.git import Repository
from release.publish import Publisher
from release.versions import Version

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


def run_tool(command: list[str], environment: dict[str, str]) -> str:
    """Progress and errors go straight to the log; only standard output is kept."""
    try:
        result = subprocess.run(
            command, env={**os.environ, **environment}, stdout=subprocess.PIPE, text=True, check=False
        )
    except OSError as error:
        raise ReleaseError(f"cannot run {command[0]}: {error}") from error
    if result.returncode != 0:
        raise ReleaseError(f"{command[0]} failed with status {result.returncode}: see its output above")
    return result.stdout


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build(request: ImagesRequest, publish: Publisher, tool: Tool) -> None:
    """Build, list the parts of each image, and only then write the record of all four."""
    checkout, out, version = request.checkout.resolve(), request.out.resolve(), request.version
    if out.is_relative_to(checkout):
        raise ReleaseError(f"--out {out} must be outside the checkout it describes")
    repository = Repository(checkout)
    if repository.run("status", "--porcelain"):
        raise ReleaseError(f"{checkout} has uncommitted changes: images are built from a commit")
    commit = repository.run("rev-parse", "HEAD")
    record = out / RECORD
    publish(f"remove any earlier {record}", lambda: record.unlink(missing_ok=True))
    publish(f"make {out}", lambda: out.mkdir(parents=True, exist_ok=True))

    # The build reads an export of the commit: a working tree also holds files git ignores.
    with tempfile.TemporaryDirectory(prefix="pm-images-") as scratch:
        source = Repository.clone(str(checkout), Path(scratch) / "source", "--no-checkout")
        source.run("checkout", "--quiet", "--detach", commit)
        environment = {"APP_VERSION": str(version), "APP_COMMIT": commit}
        _run(publish, tool, _bake(source.path, request), environment)
    trivy = os.environ.get("TRIVY_BIN", "trivy")
    built = []
    for name in IMAGES:
        tag, sbom = f"pm-{name}:{version}", out / f"sbom-{name}.cdx.json"
        _run(publish, tool, [trivy, "image", "--no-progress", "--format", "cyclonedx",
                             "--output", str(sbom), tag], {})  # fmt: skip
        if publish.dry_run:
            continue
        identifier = tool(["docker", "image", "inspect", "--format", "{{.Id}}", tag], {}).strip()
        built.append({"name": name, "tag": tag, "id": identifier, "sbom": sbom.name,
                      "sbomSha256": digest(sbom), "components": _count_parts(sbom)})  # fmt: skip
    text = json.dumps({"version": str(version), "commit": commit, "images": built}, indent=2) + "\n"
    publish(f"write {record}", lambda: record.write_text(text, encoding="utf-8"))


def _bake(checkout: Path, request: ImagesRequest) -> list[str]:
    """Bake runs from wherever this does, so it is told the checkout's file and its context."""
    command = ["docker", "buildx", "bake", "--allow", f"fs.read={checkout}"]
    for file in (checkout / BAKE_FILE, *request.overrides):
        command += ["--file", str(file)]
    command.append("--load")
    # The bake file builds the web app for the demo, which CI starts and scans.
    # The Keycloak file ends with a demo stage (realm, sign-in cards): a client gets the one before.
    settings = [f"*.context={checkout}", "web.args.VITE_DEPLOYMENT_PROFILE=production",
                "keycloak.target=runtime"]  # fmt: skip
    settings += [f"{name}.tags=pm-{name}:{request.version}" for name in IMAGES]
    for setting in settings:
        command += ["--set", setting]
    return [*command, *IMAGES]


def _run(publish: Publisher, tool: Tool, command: list[str], environment: dict[str, str]) -> None:
    publish(shlex.join(command), lambda: tool(command, environment))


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
