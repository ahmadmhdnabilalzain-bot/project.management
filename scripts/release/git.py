"""A thin wrapper over the git program: every failure names the command and what git said."""

from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path

from release.errors import ReleaseError

# `https://user:token@host/...` must never reach a terminal or a log.
# Up to the last `@` of the host part: a password may hold one of its own.
_LOGIN_IN_URL = re.compile(r"(?<=://)[^/\s]+@")


def redact(text: str) -> str:
    return _LOGIN_IN_URL.sub("***@", text)


class Repository:
    """A git repository on this machine."""

    def __init__(self, path: Path) -> None:
        self.path = path

    @classmethod
    def clone(cls, url: str, path: Path, *options: str) -> Repository:
        path.parent.mkdir(parents=True, exist_ok=True)
        cls(path.parent).run("clone", "--quiet", *options, "--", url, str(path))
        return cls(path)

    def run(self, *arguments: str, env: dict[str, str] | None = None) -> str:
        """The output of `git <arguments>`, without the last newline."""
        result = self._call(arguments, env)
        if result.returncode != 0:
            said = (result.stderr or result.stdout).strip()
            raise ReleaseError(redact(f"git {' '.join(arguments)} failed: {said}"))
        return result.stdout.rstrip("\n")

    def succeeds(self, *arguments: str) -> bool:
        """For git's yes-or-no commands: 0 is yes, 1 is no, anything else is a failure."""
        result = self._call(arguments, None)
        if result.returncode not in (0, 1):
            raise ReleaseError(redact(f"git {' '.join(arguments)} failed: {result.stderr.strip()}"))
        return result.returncode == 0

    def lines(self, *arguments: str) -> list[str]:
        return [line for line in self.run(*arguments).splitlines() if line]

    def is_ancestor(self, older: str, newer: str) -> bool:
        return self.succeeds("merge-base", "--is-ancestor", older, newer)

    def has(self, reference: str) -> bool:
        return self.succeeds("rev-parse", "--verify", "--quiet", reference)

    def read(self, reference: str, path: str) -> str | None:
        """The text of `path` at `reference`, or None when it is not there."""
        if not self.lines("ls-tree", "--name-only", reference, "--", path):
            return None
        return self.run("show", f"{reference}:{path}")

    def _call(
        self, arguments: tuple[str, ...], env: dict[str, str] | None
    ) -> subprocess.CompletedProcess[str]:
        try:
            return subprocess.run(
                ["git", *arguments],
                cwd=self.path,
                env={**os.environ, "GIT_TERMINAL_PROMPT": "0", **(env or {})},
                capture_output=True,
                text=True,
                check=False,
            )
        except OSError as error:
            raise ReleaseError(f"cannot run git in {self.path}: {error}") from error
