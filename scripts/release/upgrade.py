"""Bring a release to one copy, or to every copy, as a pull request that a person merges."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from enum import Enum
from pathlib import Path

from release import github
from release.client import MANIFEST, named_in
from release.drift import CLIENT_FOLDER, base_release, require_no_drift
from release.errors import ReleaseError
from release.git import Repository, redact
from release.publish import Publisher
from release.record import ReleaseRecord, migrations, read_record
from release.versions import Version, released

GUIDE = f"{CLIENT_FOLDER}README.md"


class Outcome(Enum):
    OPENED = "pull request opened"
    WOULD_OPEN = "would open a pull request"
    UP_TO_DATE = "already has it"
    WAITING = "upgrade branch already pushed"
    NEEDS_ITS_OWN_PATCH = "needs a patch of its own line"
    FAILED = "failed"

    @property
    def needs_a_person(self) -> bool:
        """The release does not reach this copy without someone acting."""
        return self in (Outcome.NEEDS_ITS_OWN_PATCH, Outcome.FAILED)


@dataclass(frozen=True)
class Client:
    name: str
    repository: str

    @property
    def label(self) -> str:
        """The name to show. Without a list it is the address, which may hold a login."""
        return redact(self.name)


@dataclass(frozen=True)
class Result:
    client: str
    outcome: Outcome
    detail: str = ""


def upgrade_all(
    clients: Sequence[Client],
    master: str,
    version: Version,
    work: Path,
    publish: Publisher,
    gh: github.Runner,
) -> list[Result]:
    """One copy's failure is reported and does not hold back the others."""
    results = []
    for number, client in enumerate(clients):
        publish.say(f"--- {client.label}")
        try:
            result = upgrade(client, master, version, work / str(number), publish, gh)
        except ReleaseError as error:
            result = Result(client.label, Outcome.FAILED, str(error))
        results.append(result)
    return results


def upgrade(
    client: Client,
    master: str,
    version: Version,
    work: Path,
    publish: Publisher,
    gh: github.Runner,
) -> Result:
    github.require_private(client.repository, gh)
    copy = Repository.clone(client.repository, work / "copy", "--no-checkout", "--no-tags")
    # The releases are the master's, whatever tags the copy holds. Its patch branches are read
    # for how far a release holds their fixes.
    copy.run("fetch", "--quiet", "--no-tags", "--", master, "refs/tags/v*:refs/tags/v*",
             "refs/heads/release/*:refs/remotes/master/release/*")  # fmt: skip
    record = read_record(copy, version)
    head = "refs/remotes/origin/main"
    _require_the_listed_client(copy, head, client)
    target = f"refs/tags/{version}^{{commit}}"

    if copy.is_ancestor(target, head):
        return Result(client.label, Outcome.UP_TO_DATE)
    base = base_release(copy, head)
    if base > version:
        return Result(client.label, Outcome.NEEDS_ITS_OWN_PATCH, f"on {base}, newer than {version}")
    _require_reachable(record, base)
    _require_fixes_kept(copy, record, base)
    require_no_drift(copy, str(base), head)
    body = _pull_request_body(copy, record, base)

    branch = f"upgrade/{version}"
    title = f"chore: upgrade to {version}"
    if copy.has(f"refs/remotes/origin/{branch}"):
        _require_our_branch(copy, f"refs/remotes/origin/{branch}", head, target, title)
        return _waiting(client, branch, title, body, publish, gh)

    commit = _merge(copy, head, target, title)
    require_no_drift(copy, str(version), commit)

    def push_and_open() -> str:
        copy.run("push", "--atomic", "origin", f"{commit}:refs/heads/{branch}", f"refs/tags/{version}")
        return github.open_pull_request(client.repository, branch, title, body, gh)

    url = publish(f"push {branch} to {redact(client.repository)} and open a pull request", push_and_open)
    if publish.dry_run:
        return Result(client.label, Outcome.WOULD_OPEN, f"{base} -> {version}")
    return Result(client.label, Outcome.OPENED, f"{base} -> {version}: {url}")


def _require_the_listed_client(copy: Repository, head: str, client: Client) -> None:
    """The copy says whose it is. Where a list named it, the two agree."""
    slug = named_in(copy.read(head, MANIFEST) or "")
    if slug is None:
        raise ReleaseError(f"{redact(client.repository)} is not a copy: its {MANIFEST} names no client")
    if client.name != client.repository and client.name != slug:
        raise ReleaseError(
            f"the list calls this repository {client.label!r} and it is the copy of {slug!r}: "
            "correct the list"
        )


def _require_our_branch(copy: Repository, branch: str, head: str, target: str, title: str) -> None:
    """The branch is exactly the merge this tool makes: it is about to be put up for merging."""
    parents = copy.run("log", "-1", "--format=%P", branch).split()
    release = copy.run("rev-parse", target)
    if (
        len(parents) == 2
        and parents[1] == release
        and copy.is_ancestor(parents[0], head)
        and copy.run("rev-parse", f"{branch}^{{tree}}")
        == copy.run("rev-parse", f"{_merge(copy, parents[0], target, title)}^{{tree}}")
    ):
        return
    raise ReleaseError(
        f"{branch.removeprefix('refs/remotes/origin/')} of the copy is not the upgrade this tool makes. "
        "Look at who changed it, delete it, and run this again."
    )


def _waiting(
    client: Client, branch: str, title: str, body: str, publish: Publisher, gh: github.Runner
) -> Result:
    """The branch is pushed. Without its pull request nobody would ever merge it."""
    url = github.find_pull_request(client.repository, branch, gh)
    merge = f"merge {url or branch} with a merge commit"
    if url != "":
        return Result(client.label, Outcome.WAITING, merge)
    opened = publish(
        f"open the missing pull request for {branch}",
        lambda: github.open_pull_request(client.repository, branch, title, body, gh),
    )
    if publish.dry_run:
        return Result(client.label, Outcome.WAITING, f"{branch} has no pull request: a real run opens it")
    return Result(client.label, Outcome.OPENED, f"{opened}")


def _holds(copy: Repository, record: ReleaseRecord, version: Version) -> bool:
    """Whether the release of `record` has what `version` released: in its history, or as a
    fix of another line carried by a commit of its own."""
    commit = copy.run("rev-parse", f"refs/tags/{version}^{{commit}}")
    carried = record.carriedUpTo.get(version.branch)
    return copy.is_ancestor(commit, f"refs/tags/{record.version}^{{commit}}") or bool(
        carried and copy.is_ancestor(commit, carried)
    )


def _require_fixes_kept(copy: Repository, record: ReleaseRecord, base: Version) -> None:
    """The target holds everything the copy's release has, fixes of other lines included."""
    if _holds(copy, record, base):
        return
    raise ReleaseError(
        f"{record.version} does not hold the fixes of {base}, which this copy is on: "
        "cut a patch of that line which has them, and upgrade to it"
    )


def _require_reachable(record: ReleaseRecord, base: Version) -> None:
    minimum = Version.parse(record.minUpgradeFrom)
    if base < minimum:
        raise ReleaseError(
            f"{record.version} can be taken from {minimum} or later, and this copy is on {base}: "
            f"upgrade it to {minimum} first"
        )


def _merge(copy: Repository, head: str, target: str, title: str) -> str:
    """The merge commit: the release's files, with the copy's own client folder.

    The copy was just checked to hold no shared change of its own, so there is nothing to
    reconcile outside `client/`, and no conflict can arise.
    """
    guide = copy.lines("ls-tree", target, "--", GUIDE)
    index = {"GIT_INDEX_FILE": str(copy.path.parent / "merge.index")}
    copy.run("read-tree", target, env=index)
    copy.run("rm", "--cached", "-r", "--force", "--quiet", "--ignore-unmatch", "--", CLIENT_FOLDER, env=index)
    if copy.lines("ls-tree", head, "--", CLIENT_FOLDER):
        copy.run("read-tree", f"--prefix={CLIENT_FOLDER}", f"{head}:{CLIENT_FOLDER.rstrip('/')}", env=index)
    if guide:
        # The guide of the folder is the product's, not the client's.
        mode, _, blob = guide[0].split("\t")[0].split()
        copy.run("update-index", "--add", "--cacheinfo", f"{mode},{blob},{GUIDE}", env=index)
    tree = copy.run("write-tree", env=index)
    return copy.run("commit-tree", tree, "-p", head, "-p", target, "-m", title)


def _pull_request_body(copy: Repository, record: ReleaseRecord, base: Version) -> str:
    """What the upgrade brings: everything since the release the copy is on, not the last step."""
    target = Version.parse(record.version)
    before = set(migrations(copy, str(base)))
    added = [name for name in migrations(copy, str(target)) if name not in before]
    # By what each release holds, not by number: a later patch of an older line may be new here.
    current = read_record(copy, base)
    settings = dict.fromkeys(
        name
        for release in released(copy)
        if _holds(copy, record, release) and not _holds(copy, current, release)
        for name in read_record(copy, release).newSettings
    )
    return (
        f"Upgrade from {base} to {record.version}.\n\n"
        "**Merge with a merge commit, never squash or rebase**, or later upgrades lose the link "
        "to the release.\n\n"
        f"- New migrations: {', '.join(added) or 'none'}\n"
        f"- New settings: {', '.join(settings) or 'none'}\n"
        f"- Old images can be redeployed afterwards: {'yes' if record.codeRollbackSafe else 'no'} "
        "(check every release since the running one)\n"
    )
