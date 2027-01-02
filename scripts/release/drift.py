"""A copy differs from its release only under `client/` (design §2)."""

from __future__ import annotations

from release.errors import ReleaseError
from release.git import Repository
from release.versions import Version, released

CLIENT_FOLDER = "client/"
MANIFEST = f"{CLIENT_FOLDER}manifest.yaml"  # only a client's copy has one


def is_copy(repository: Repository, reference: str) -> bool:
    """Whether `reference` is a client's copy.

    A commit without a manifest is the master only if its history never held one: a copy that
    lost its manifest must fail the check, not pass it by.
    """
    if reference == "HEAD":  # the checkout itself
        present = (repository.path / MANIFEST).is_file()
    else:
        present = repository.read(reference, MANIFEST) is not None
    if present:
        return True
    if repository.lines("log", "--full-history", "-1", "--format=%H", reference, "--", MANIFEST):
        raise ReleaseError(f"{MANIFEST} was removed from this copy: restore it")
    if repository.run("rev-parse", "--is-shallow-repository") == "true":
        raise ReleaseError(
            f"cannot tell whether this is a copy without {MANIFEST}: fetch the full history"
        )
    return False


def base_release(repository: Repository, reference: str) -> Version:
    """The newest release in the history of `reference`: what that commit was made from."""
    merged = released(repository, merged_into=reference)
    if not merged:
        raise ReleaseError(
            f"no release tag is in the history of {reference}: fetch the tags and the full history"
        )
    return merged[-1]


def drifted(repository: Repository, base: str, reference: str) -> list[str]:
    """The paths outside `client/` that differ between a release and `reference`."""
    changed = repository.run("diff", "--name-only", "--no-renames", "-z", base, reference, "--")
    paths = set(changed.split("\0"))
    if reference == "HEAD":  # the checkout itself: what is not committed counts too
        status = repository.run("status", "--porcelain", "--no-renames", "--untracked-files=all", "-z")
        paths |= {entry[3:] for entry in status.split("\0") if entry}
    return sorted(path for path in paths if path and not path.startswith(CLIENT_FOLDER))


def require_no_drift(repository: Repository, base: str, reference: str) -> None:
    paths = drifted(repository, base, reference)
    if paths:
        listed = "\n".join(f"  {path}" for path in paths[:20])
        more = f"\n  and {len(paths) - 20} more" if len(paths) > 20 else ""
        raise ReleaseError(
            f"shared files differ from {base}. A copy changes only {CLIENT_FOLDER}; "
            f"fix shared code in the master and take a release.\n{listed}{more}"
        )
