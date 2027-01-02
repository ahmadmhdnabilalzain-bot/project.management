"""The record of one release, kept in the message of its annotated tag.

Tags never move and every copy fetches them, so the record travels with the release itself.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass

from release.errors import ReleaseError
from release.git import Repository
from release.versions import Version

JOURNAL = "apps/api/drizzle/meta/_journal.json"


@dataclass(frozen=True)
class ReleaseRecord:
    version: str
    commit: str
    previous: str | None
    firstMigration: str | None  # noqa: N815 (the names of release.json, design §1)
    lastMigration: str | None  # noqa: N815
    newMigrations: list[str]  # noqa: N815
    minUpgradeFrom: str  # noqa: N815
    codeRollbackSafe: bool  # noqa: N815
    newSettings: list[str]  # noqa: N815
    # The head of each patch branch when the last x.y.0 was cut: everything up to it was carried.
    carriedUpTo: dict[str, str]  # noqa: N815
    schemaVersion: int = 1  # noqa: N815

    def to_json(self) -> str:
        return json.dumps(asdict(self), indent=2) + "\n"

    def tag_message(self) -> str:
        return f"Release {self.version}\n\n{self.to_json()}"


def migrations(repository: Repository, reference: str) -> list[str]:
    """The names of the master's migrations at `reference`, in the order they run."""
    return [name for name, _ in journal(repository, reference)]


def journal(repository: Repository, reference: str) -> list[tuple[str, object]]:
    """Each migration's name and time at `reference`: the migrator runs them by these."""
    text = repository.read(reference, JOURNAL)
    if text is None:
        raise ReleaseError(f"{JOURNAL} is not in {reference}")
    try:
        return [(str(entry["tag"]), entry.get("when")) for entry in json.loads(text)["entries"]]
    except (ValueError, KeyError, TypeError, AttributeError) as error:
        raise ReleaseError(f"{JOURNAL} in {reference} cannot be read: {error!r}") from error


def read_record(repository: Repository, version: Version) -> ReleaseRecord:
    tag = f"refs/tags/{version}"
    if not repository.has(tag):
        raise ReleaseError(f"there is no release {version}")
    message = repository.run("for-each-ref", "--format=%(contents)", tag)
    _, _, body = message.partition("\n\n")
    try:
        record = ReleaseRecord(**json.loads(body))
    except (ValueError, TypeError) as error:
        raise ReleaseError(
            f"the tag {version} holds no release record: it was not made by this tool"
        ) from error
    if record.version != str(version) or record.commit != repository.run("rev-parse", f"{tag}^{{commit}}"):
        raise ReleaseError(
            f"the record in the tag {version} does not match it: it says {record.version} "
            f"at {record.commit[:12]}. Release tags never move."
        )
    return record
