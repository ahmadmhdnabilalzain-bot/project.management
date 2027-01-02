"""Release versions `vMAJOR.MINOR.PATCH`, and the release tags of a repository."""

from __future__ import annotations

import re
from dataclasses import dataclass

from release.errors import ReleaseError
from release.git import Repository

_VERSION = re.compile(r"v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)")


@dataclass(frozen=True, order=True)
class Version:
    major: int
    minor: int
    patch: int

    @classmethod
    def parse(cls, text: str) -> Version:
        match = _VERSION.fullmatch(text)
        if match is None:
            raise ReleaseError(f"{text!r} is not a version: write vMAJOR.MINOR.PATCH, such as v1.2.0")
        return cls(*(int(part) for part in match.groups()))

    @property
    def line(self) -> tuple[int, int]:
        return (self.major, self.minor)

    @property
    def branch(self) -> str:
        """The branch that patches of this line are cut from."""
        return f"release/{self.major}.{self.minor}"

    def __str__(self) -> str:
        return f"v{self.major}.{self.minor}.{self.patch}"


def released(repository: Repository, merged_into: str | None = None) -> list[Version]:
    """Every release tag, oldest first; with `merged_into`, only those in its history."""
    options = [] if merged_into is None else ["--merged", merged_into]
    tags = repository.lines("tag", "--list", "v*", *options)
    return sorted(Version.parse(tag) for tag in tags if _VERSION.fullmatch(tag))


def require_next(version: Version, existing: list[Version]) -> None:
    """A version is the next one of its kind, so that none is skipped or reused."""
    if not existing:
        if version.patch != 0:
            raise ReleaseError(f"the first release ends in .0, not {version}")
        return
    latest = existing[-1]
    line = [other for other in existing if other.line == version.line]
    if line:
        expected = [Version(*version.line, line[-1].patch + 1)]
    else:
        expected = [Version(latest.major, latest.minor + 1, 0), Version(latest.major + 1, 0, 0)]
    if version not in expected:
        raise ReleaseError(
            f"{version} cannot follow the releases so far: "
            f"the next one here is {' or '.join(map(str, expected))}"
        )
