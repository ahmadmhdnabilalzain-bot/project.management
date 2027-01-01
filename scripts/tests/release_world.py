"""Throwaway repositories for the tests of the release tools: a master, and copies of it."""

from __future__ import annotations

import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from release import client, cut, upgrade  # noqa: E402
from release.git import Repository  # noqa: E402
from release.publish import Publisher  # noqa: E402
from release.versions import Version  # noqa: E402

# The tests never read the git set-up of the machine (signing, hooks, default branch).
ENVIRONMENT = {
    "GIT_CONFIG_GLOBAL": os.devnull,
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_AUTHOR_NAME": "Test",
    "GIT_AUTHOR_EMAIL": "test@example.invalid",
    "GIT_COMMITTER_NAME": "Test",
    "GIT_COMMITTER_EMAIL": "test@example.invalid",
}


def no_gh(arguments: object) -> str:
    raise AssertionError(f"GitHub was asked about a local repository: {arguments}")


def v(text: str) -> Version:
    return Version.parse(text)


class World(unittest.TestCase):
    """A master with one migration, reached as a bare repository; `author` commits to it."""

    def setUp(self) -> None:
        environment = mock.patch.dict(os.environ, ENVIRONMENT)
        environment.start()
        self.addCleanup(environment.stop)
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.said: list[str] = []
        self.runs = 0

        self.master = self.bare("master")
        self.author = Repository.clone(self.master, self.root / "author")
        self.author.run("checkout", "--quiet", "-B", "main")
        self.commit(
            "feat: the product",
            {
                "app/shared.txt": "one\n",
                "client/README.md": "the guide\n",
                "docs/design/release-and-client-copies.md": "No gate is open.\n",
                "apps/api/drizzle/meta/_journal.json": self.journal("0000_start"),
            },
        )

    # --- building blocks ---------------------------------------------------

    def bare(self, name: str) -> str:
        path = self.root / f"{name}.git"
        Repository(self.root).run("init", "--quiet", "--bare", "--initial-branch=main", str(path))
        return str(path)

    @staticmethod
    def journal(*names: str) -> str:
        return json.dumps({"entries": [{"tag": name} for name in names]})

    def commit(
        self, message: str, files: dict[str, str], repository: Repository | None = None,
        branch: str = "main",
    ) -> str:  # fmt: skip
        repository = repository or self.author
        for name, text in files.items():
            path = repository.path / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
        repository.run("add", "--all")
        repository.run("commit", "--quiet", "-m", message)
        repository.run("push", "--quiet", "origin", f"HEAD:{branch}")
        return repository.run("rev-parse", "HEAD")

    def on_branch(self, branch: str) -> None:
        self.author.run("fetch", "--quiet", "origin")
        self.author.run("checkout", "--quiet", "-B", branch, f"origin/{branch}")

    def work(self) -> Path:
        self.runs += 1
        return self.root / f"work-{self.runs}"

    def publisher(self, dry_run: bool = False) -> Publisher:
        return Publisher(dry_run, self.said.append)

    def refs(self, url: str) -> dict[str, str]:
        listed = Repository(self.root).lines("ls-remote", url)
        return {name: sha for sha, name in (line.split("\t") for line in listed)}

    def clone(self, url: str) -> Repository:
        return Repository.clone(url, self.work() / "clone")

    # --- the three commands ------------------------------------------------

    def release(self, version: str, dry_run: bool = False, **options: object) -> object:
        request = cut.CutRequest(
            master=self.master, version=v(version), code_rollback_safe=True,
            unchecked_ci=True, **options,
        )  # fmt: skip
        with redirect_stdout(io.StringIO()):
            return cut.cut(request, self.work(), self.publisher(dry_run), no_gh)

    def new_client(
        self, version: str, slug: str = "acme", target: str | None = None,
        dry_run: bool = False, disabled: tuple[str, ...] = ("tendering",), refuse: str = "",
    ) -> str:  # fmt: skip
        target = target or self.bare(slug)
        request = client.NewClientRequest(
            master=self.master, version=v(version), target=target, slug=slug,
            name_en="Acme", name_ar="أكمي", hosting="their own server",
            disabled_modules=disabled,
        )  # fmt: skip

        def validator(release: str, repository: Repository):
            def validate(folder: Path) -> None:
                if refuse:
                    raise client.ReleaseError(refuse)

            return validate

        client.create(request, self.work(), self.publisher(dry_run), no_gh, validator)
        return target

    def upgrade(self, version: str, *copies: str, dry_run: bool = False) -> list[upgrade.Result]:
        clients = [upgrade.Client(Path(url).stem, url) for url in copies]
        return upgrade.upgrade_all(
            clients, self.master, v(version), self.work(), self.publisher(dry_run), no_gh
        )
