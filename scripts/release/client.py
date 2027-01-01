"""Make one client's copy from a release, trimmed to the modules the client has (L-060)."""

from __future__ import annotations

import json
import re
import subprocess
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from release import github
from release.drift import CLIENT_FOLDER
from release.errors import ReleaseError
from release.git import Repository, redact
from release.publish import Publisher
from release.record import read_record
from release.versions import Version, released

# What decides whether a client folder is accepted. The check runs from this checkout, so these
# must be the same here as in the release.
RULE_PATHS = ("apps/api/src/config", "packages/client-config/src", "packages/contracts/src/modules")

Validator = Callable[[Path], None]

MANIFEST = f"{CLIENT_FOLDER}manifest.yaml"


def named_in(manifest: str) -> str | None:
    """The client a copy's manifest names, as `_write_client_folder` writes it."""
    found = re.search(r'^client: "([a-z0-9-]+)"$', manifest, re.MULTILINE)
    return None if found is None else found[1]


def _require_named_after_the_client(target: str, slug: str) -> None:
    """A repository is told apart by its name: one client's files must not go to another's."""
    name = (github.repository_name(target) or target).rstrip("/").rsplit("/", 1)[-1]
    if name.removesuffix(".git").casefold() != slug.casefold():
        raise ReleaseError(
            f"the repository {redact(target)} is not named {slug!r}: a copy's repository bears "
            "the client's short name"
        )


@dataclass(frozen=True)
class NewClientRequest:
    master: str
    version: Version
    target: str
    slug: str
    name_en: str
    name_ar: str
    hosting: str
    disabled_modules: tuple[str, ...] = ()


def api_validator(tools: Repository, release: str, master: Repository) -> Validator:
    """Check a client folder with the code the API itself starts with."""

    def validate(folder: Path) -> None:
        dirty = tools.lines("status", "--porcelain", "--untracked-files=all", "--", *RULE_PATHS,
                            CLIENT_FOLDER)  # fmt: skip
        if dirty:
            raise ReleaseError("this checkout has changes that are not committed:\n" + "\n".join(dirty))
        for path in RULE_PATHS:
            if tools.run("rev-parse", f"HEAD:{path}") != master.run("rev-parse", f"{release}:{path}"):
                raise ReleaseError(
                    f"{path} in this checkout differs from {release}: check out {release}, "
                    "install and build, and run this again"
                )
        result = subprocess.run(
            ["pnpm", "--filter", "@pm/api", "exec", "tsx",
             "src/installation-setup/cli/check-client-folder.ts", str(folder)],
            cwd=tools.path, capture_output=True, text=True, check=False,
        )  # fmt: skip
        if result.returncode != 0:
            raise ReleaseError(f"the client folder is refused:\n{result.stderr or result.stdout}")

    return validate


def create(
    request: NewClientRequest,
    work: Path,
    publish: Publisher,
    gh: github.Runner,
    validator: Callable[[str, Repository], Validator],
) -> Path:
    """Build the copy in `work` and push it to the empty private repository `target`."""
    names = [github.repository_name(url) for url in (request.target, request.master)]
    if request.target == request.master or (names[0] and names[0].lower() == (names[1] or "").lower()):
        raise ReleaseError("the target is the master itself")
    _require_named_after_the_client(request.target, request.slug)
    github.require_private(request.target, gh)

    copy = Repository.clone(request.master, work / "copy")
    read_record(copy, request.version)
    if copy.lines("ls-remote", "--", request.target):
        raise ReleaseError(
            f"{redact(request.target)} is not empty: make a new, empty private repository"
        )
    copy.run("checkout", "--quiet", "-B", "main", f"refs/tags/{request.version}")
    _write_client_folder(copy.path / "client", request)
    validator(str(request.version), copy)(copy.path / "client")
    copy.run("add", "--", "client")
    copy.run("commit", "--quiet", "-m", f"chore: set up the copy for {request.slug}")

    tags = [f"refs/tags/{version}" for version in released(copy, merged_into="main")]
    publish(
        f"push main and {len(tags)} release tag(s) to {redact(request.target)}",
        lambda: copy.run("push", "--atomic", request.target, "refs/heads/main", *tags),
    )
    return copy.path


def _write_client_folder(folder: Path, request: NewClientRequest) -> None:
    # No names or addresses of people: those belong in the product (client/README.md).
    manifest = {
        "schemaVersion": 1,
        "client": request.slug,
        "createdFrom": str(request.version),
        "hosting": request.hosting,
    }
    # A JSON value is a YAML value, so nothing typed on the command line can add a key.
    lines = [f"{key}: {json.dumps(value, ensure_ascii=False)}" for key, value in manifest.items()]
    _write(folder / "manifest.yaml", "\n".join(lines) + "\n")
    settings = {
        "schemaVersion": 1,
        "client": {
            "slug": request.slug,
            "displayName": {"en": request.name_en, "ar": request.name_ar},
        },
    }
    _write_json(folder / "settings.json", settings)
    if request.disabled_modules:
        modules = {"schemaVersion": 1, "disabled": sorted(request.disabled_modules)}
        _write_json(folder / "modules.json", modules)


def _write_json(path: Path, value: object) -> None:
    _write(path, json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
