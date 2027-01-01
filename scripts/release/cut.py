"""Cut a release of the master: the tag with its record, and the branch for later patches."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from release import github
from release.errors import ReleaseError
from release.git import Repository
from release.publish import Publisher
from release.record import ReleaseRecord, migrations, read_record
from release.versions import Version, released, require_next

MIGRATIONS = "apps/api/drizzle"
DRAFTS = f"{MIGRATIONS}/drafts"
DESIGN = "docs/design/release-and-client-copies.md"
NO_GATE = "No gate is open."


@dataclass(frozen=True)
class CutRequest:
    master: str
    version: Version
    code_rollback_safe: bool
    commit: str | None = None
    min_upgrade_from: Version | None = None
    new_settings: tuple[str, ...] = ()
    carried: tuple[str, ...] = ()
    unchecked_ci: bool = False
    out: Path | None = None


def cut(request: CutRequest, work: Path, publish: Publisher, gh: github.Runner) -> ReleaseRecord:
    version = request.version
    master = Repository.clone(request.master, work / "master", "--no-checkout")
    existing = released(master)
    require_next(version, existing)

    branch = "main" if version.patch == 0 else version.branch
    head = f"refs/remotes/origin/{branch}"
    if not master.has(head):
        raise ReleaseError(f"the master has no branch {branch}")
    commit = master.run("rev-parse", "--verify", f"{request.commit or head}^{{commit}}")
    if not master.is_ancestor(commit, head):
        raise ReleaseError(f"{commit[:12]} is not on {branch}: {version} is cut from there")

    _require_releasable(master, commit)
    _require_released_migrations_unchanged(master, commit, [old for old in existing if old < version])
    carried_up_to = _require_patches_carried(master, commit, existing, request, version)
    github.require_green(request.master, commit, gh, request.unchecked_ci)

    record = _record(master, request, commit, existing, carried_up_to)
    publish.say(record.to_json())
    publish.say(_notes(master, record))
    if request.out is not None:
        request.out.write_text(record.to_json(), encoding="utf-8")

    publish(f"tag {version} at {commit[:12]} and push it to the master", lambda: _push(master, record))
    return record


def _require_releasable(master: Repository, commit: str) -> None:
    drafts = master.lines("ls-tree", "-r", "--name-only", commit, "--", DRAFTS)
    if any(path.endswith(".sql") for path in drafts):
        raise ReleaseError(f"{DRAFTS} holds migrations without a number: number them first")
    if NO_GATE not in (master.read(commit, DESIGN) or ""):
        raise ReleaseError(f"a release gate is open (or {DESIGN} §1 no longer says {NO_GATE!r})")


def _require_released_migrations_unchanged(
    master: Repository, commit: str, earlier: list[Version]
) -> None:
    """A database that ran a migration never runs it again, so a released file is final."""
    now = _migration_files(master, commit)
    for release in earlier:
        changed = sorted(
            path for path, blob in _migration_files(master, str(release)).items() if now.get(path) != blob
        )
        if changed:
            raise ReleaseError(
                f"migrations released in {release} are edited or gone:\n  "
                + "\n  ".join(changed)
                + "\nRestore them as released, and make the change in a new migration."
            )


def _migration_files(master: Repository, reference: str) -> dict[str, str]:
    """Each numbered migration of `reference`, and the id of its content."""
    files = {}
    for line in master.lines("ls-tree", reference, "--", f"{MIGRATIONS}/"):
        entry, _, path = line.partition("\t")
        if path.endswith(".sql"):
            files[path] = entry.split()[2]
    return files


def _require_patches_carried(
    master: Repository,
    commit: str,
    existing: list[Version],
    request: CutRequest,
    version: Version,
) -> dict[str, str]:
    """A fix made on a release branch is in the next x.y.0 too, or an upgrade would lose it.

    Returns how far each patch branch is now accounted for. A patch itself accounts for nothing
    new and keeps what the last x.y.0 recorded.
    """
    minors = [other for other in existing if other.patch == 0]
    checked = read_record(master, minors[-1]).carriedUpTo if minors else {}
    if version.patch != 0:
        return checked
    heads: dict[str, str] = {}
    missing: list[str] = []
    for branch in sorted({other.branch for other in existing}):
        remote = f"refs/remotes/origin/{branch}"
        if not master.has(remote):
            continue
        heads[branch] = master.run("rev-parse", remote)
        limit = [checked[branch]] if branch in checked else []
        # `+` marks a commit of the branch whose change is not in `commit`.
        missing += [
            line.removeprefix("+ ")
            for line in master.lines("cherry", commit, remote, *limit)
            if line.startswith("+ ")
        ]
    missing = [sha for sha in missing if not any(sha.startswith(known) for known in request.carried)]
    if missing:
        listed = "\n".join(f"  {master.run('log', '-1', '--format=%h %s', sha)}" for sha in missing)
        raise ReleaseError(
            f"these fixes of earlier release branches are not in this commit:\n{listed}\n"
            "Carry them to main first. Where one was carried by a different change, "
            "say so with --carried <commit>."
        )
    return heads


def _record(
    master: Repository,
    request: CutRequest,
    commit: str,
    existing: list[Version],
    carried_up_to: dict[str, str],
) -> ReleaseRecord:
    version = request.version
    merged = [other for other in released(master, merged_into=commit) if other < version]
    previous = merged[-1] if merged else None
    names = migrations(master, commit)
    before = set(migrations(master, str(previous))) if previous else set()
    is_major = bool(existing) and version.minor == 0 and version.patch == 0
    if is_major and request.min_upgrade_from is None:
        # A major release needs a manual step: from where it can be taken is a decision.
        raise ReleaseError(f"{version} is a major release: say --min-upgrade-from")
    minimum = request.min_upgrade_from or Version(version.major, 0, 0)
    return ReleaseRecord(
        version=str(version),
        commit=commit,
        previous=None if previous is None else str(previous),
        firstMigration=names[0] if names else None,
        lastMigration=names[-1] if names else None,
        newMigrations=[name for name in names if name not in before],
        minUpgradeFrom=str(minimum),
        codeRollbackSafe=request.code_rollback_safe,
        newSettings=list(request.new_settings),
        carriedUpTo=carried_up_to,
    )


def _notes(master: Repository, record: ReleaseRecord) -> str:
    span = record.commit if record.previous is None else f"{record.previous}..{record.commit}"
    changes = master.lines("log", "--first-parent", "--format=- %s", span)
    return f"Changes in {record.version}:\n" + "\n".join(changes)


def _push(master: Repository, record: ReleaseRecord) -> None:
    version = Version.parse(record.version)
    master.run("tag", "--annotate", "--cleanup=verbatim", "-m", record.tag_message(),
               record.version, record.commit)  # fmt: skip
    references = [f"refs/tags/{version}"]
    if version.patch == 0:
        references.append(f"{record.commit}:refs/heads/{version.branch}")
    # All or nothing: a tag without its patch branch would block the next patch.
    master.run("push", "--atomic", "origin", *references)
