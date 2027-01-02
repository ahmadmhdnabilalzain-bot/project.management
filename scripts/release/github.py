"""The few things asked of GitHub, through the `gh` program. Other remotes have none of them."""

from __future__ import annotations

import json
import re
import subprocess
from collections.abc import Callable, Sequence
from pathlib import Path

from release.errors import ReleaseError
from release.git import redact

# The eight required checks of `main` (CLAUDE.md).
REQUIRED_CHECKS = (
    "markdown-lint", "governance", "secret-scan", "workflow-lint",
    "lint", "typecheck", "test", "build",
)  # fmt: skip

_GITHUB_URL = re.compile(
    r"(?:https://(?:[^/@]+@)?github\.com/|(?:ssh://)?git@github\.com[:/])"
    r"(?P<name>[\w.-]+/[\w.-]+?)(?:\.git)?/?"
)

Runner = Callable[[Sequence[str]], str]


def run_gh(arguments: Sequence[str]) -> str:
    try:
        result = subprocess.run(["gh", *arguments], capture_output=True, text=True, check=False)
    except OSError as error:
        raise ReleaseError(f"cannot run gh: {error}") from error
    if result.returncode != 0:
        raise ReleaseError(redact(f"gh {arguments[0]} failed: {result.stderr.strip()}"))
    return result.stdout


def repository_name(url: str) -> str | None:
    """`owner/name` of a GitHub address, or None for any other remote."""
    match = _GITHUB_URL.fullmatch(url)
    return None if match is None else match["name"]


def require_private(url: str, gh: Runner) -> None:
    """A client's copy holds the whole source: it is never public (L-060)."""
    name = repository_name(url)
    if name is None:
        if Path(url).is_dir():  # a repository on this machine has no visibility
            return
        raise ReleaseError(
            f"cannot tell whether {redact(url)} is private: give its https://github.com/ "
            "or git@github.com: address"
        )
    if gh(["api", f"repos/{name}", "--jq", ".private"]).strip() != "true":
        raise ReleaseError(f"{name} is not private. A client's copy must be a private repository.")


def require_green(url: str, commit: str, gh: Runner, unchecked: bool) -> None:
    """Every required check of `commit` succeeded. Fails closed where that cannot be asked."""
    name = repository_name(url)
    if name is None:
        if unchecked:
            return
        raise ReleaseError(
            "cannot read the checks of a master that is not on GitHub: "
            "pass --unchecked-ci only if you ran every check yourself"
        )
    if unchecked:
        raise ReleaseError("--unchecked-ci is refused for a master on GitHub")
    text = gh(["api", f"repos/{name}/commits/{commit}/check-runs?per_page=100&filter=latest"])
    runs = json.loads(text)["check_runs"]
    failed = [
        check
        for check in REQUIRED_CHECKS
        # One commit may have two runs (main and the new release branch): every one counts.
        if {run["conclusion"] for run in runs if run["name"] == check} != {"success"}
    ]
    if failed:
        raise ReleaseError(f"{commit[:12]} is not green: {', '.join(failed)}")


def find_pull_request(url: str, branch: str, gh: Runner) -> str | None:
    """The open pull request of `branch`: its address, "" when there is none, None if unaskable."""
    name = repository_name(url)
    if name is None:
        return None
    owner = name.split("/")[0]
    query = f"repos/{name}/pulls?state=open&head={owner}:{branch}"
    return gh(["api", query, "--jq", ".[].html_url"]).strip()


def open_pull_request(url: str, branch: str, title: str, body: str, gh: Runner) -> str:
    name = repository_name(url)
    if name is None:
        return f"open a pull request for {branch} by hand"
    return gh(
        ["api", f"repos/{name}/pulls", "-f", f"title={title}", "-f", f"head={branch}",
         "-f", "base=main", "-f", f"body={body}", "--jq", ".html_url"]
    ).strip()  # fmt: skip
