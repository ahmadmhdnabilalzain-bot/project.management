"""The command line of the release tools. It parses, wires and reports; the work is elsewhere."""

from __future__ import annotations

import argparse
import sys
import tempfile
from collections.abc import Sequence
from pathlib import Path

from release import client, cut, github, images, upgrade
from release.drift import MANIFEST, base_release, is_copy, require_no_drift
from release.errors import ReleaseError
from release.git import Repository
from release.publish import Publisher
from release.versions import Version

TOOLS = Path(__file__).resolve().parents[2]


def _list(text: str) -> tuple[str, ...]:
    return tuple(item.strip() for item in text.split(",") if item.strip())


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="release", description="Releases and client copies.")
    commands = parser.add_subparsers(dest="command", required=True)

    def command(name: str, summary: str, writes: bool = True) -> argparse.ArgumentParser:
        sub = commands.add_parser(name, help=summary, description=summary)
        if writes:
            sub.add_argument("--master", help="address of the master (default: this origin)")
            sub.add_argument("--version", required=True, type=Version.parse, help="vX.Y.Z")
            sub.add_argument("--dry-run", action="store_true", help="check and show, publish nothing")
        return sub

    release = command("release", "cut a release of the master")
    release.add_argument("--code-rollback-safe", required=True, choices=("yes", "no"))
    release.add_argument("--commit", help="default: the head of main, or of release/X.Y")
    release.add_argument("--min-upgrade-from", type=Version.parse)
    release.add_argument("--new-setting", action="extend", type=_list, default=[],
                         help="repeatable, or several by comma")  # fmt: skip
    release.add_argument("--carried", action="append", default=[], help="a patch carried by hand")
    release.add_argument("--unchecked-ci", action="store_true", help="for a master not on GitHub")
    release.add_argument("--out", type=Path, help="also write release.json here")

    new = command("new-client", "make a client's copy from a release")
    new.add_argument("--to", required=True, help="an empty private repository you made")
    new.add_argument("--slug", required=True, help="lower-case short name")
    new.add_argument("--name-en", required=True)
    new.add_argument("--name-ar", required=True)
    new.add_argument("--hosting", required=True, help="where it will run, in a few words")
    new.add_argument("--disable", type=_list, default=(), help="modules to switch off, by comma")

    up = command("upgrade", "open the upgrade pull request of one copy or of every copy")
    which = up.add_mutually_exclusive_group(required=True)
    which.add_argument("--copy", help="address of one copy")
    which.add_argument("--clients", type=Path, help="clients.yaml of the operations repository")

    build = command("images", "build the images of this commit and list their parts", writes=False)
    build.add_argument("--version", required=True, type=Version.parse, help="vX.Y.Z")
    build.add_argument("--repo", type=Path, default=TOOLS)
    build.add_argument("--out", required=True, type=Path, help="a directory outside the checkout")
    build.add_argument("--candidate", action="store_true", help="the master, before the tag")
    build.add_argument("--bake-file", action="append", default=[], type=Path, help="an override")
    build.add_argument("--dry-run", action="store_true", help="show the commands, run nothing")

    drift = command("drift", "check that a copy changed only client/", writes=False)
    drift.add_argument("--repo", type=Path, default=TOOLS)
    drift.add_argument("--ref", default="HEAD")
    drift.add_argument("--master", help="take the release tags from here, not from the copy")
    return parser


def read_clients(path: Path) -> list[upgrade.Client]:
    """`clients: [{name, repository}]`, from the private operations repository."""
    try:
        import yaml  # only this command needs it; requirements-dev.txt has it
    except ImportError as error:
        raise ReleaseError("PyYAML is missing: install requirements-dev.txt") from error
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        clients = [upgrade.Client(str(e["name"]), str(e["repository"])) for e in data["clients"]]
    except (OSError, yaml.YAMLError, KeyError, TypeError) as error:
        raise ReleaseError(f"{path} must list clients with a name and a repository: {error!r}") from error
    if not clients:
        raise ReleaseError(f"{path} lists no client")
    return clients


def main(argv: Sequence[str] | None = None) -> int:
    try:
        return _run(_parser().parse_args(argv))
    except ReleaseError as error:
        print(f"release: {error}", file=sys.stderr)
        return 1


def _run(args: argparse.Namespace) -> int:
    if args.command == "drift":
        return _drift(args)
    if args.command == "images":
        overrides = tuple(path.resolve() for path in args.bake_file)
        request = images.ImagesRequest(
            args.repo, args.version, args.out, overrides, args.candidate
        )
        images.build(request, Publisher(args.dry_run), images.run_tool)
        return 0
    master = args.master or Repository(TOOLS).run("remote", "get-url", "origin")
    publish = Publisher(args.dry_run)
    with tempfile.TemporaryDirectory(prefix="pm-release-") as scratch:
        work = Path(scratch)
        if args.command == "release":
            request = cut.CutRequest(
                master=master,
                version=args.version,
                code_rollback_safe=args.code_rollback_safe == "yes",
                commit=args.commit,
                min_upgrade_from=args.min_upgrade_from,
                new_settings=tuple(args.new_setting),
                carried=tuple(args.carried),
                unchecked_ci=args.unchecked_ci,
                out=args.out,
            )
            cut.cut(request, work, publish, github.run_gh)
            return 0
        if args.command == "new-client":
            new = client.NewClientRequest(
                master=master,
                version=args.version,
                target=args.to,
                slug=args.slug,
                name_en=args.name_en,
                name_ar=args.name_ar,
                hosting=args.hosting,
                disabled_modules=args.disable,
            )
            tools = Repository(TOOLS)
            client.create(
                new, work, publish, github.run_gh,
                lambda release, repository: client.api_validator(tools, release, repository),
            )  # fmt: skip
            return 0
        copies = (
            [upgrade.Client(args.copy, args.copy)] if args.copy else read_clients(args.clients)
        )
        results = upgrade.upgrade_all(copies, master, args.version, work, publish, github.run_gh)
    for result in results:
        print(f"{result.client}: {result.outcome.value}. {result.detail}".rstrip())
    return int(any(result.outcome.needs_a_person for result in results))


def _drift(args: argparse.Namespace) -> int:
    repository = Repository(args.repo)
    if not is_copy(repository, args.ref):
        if args.master:  # the operations side only ever checks copies
            raise ReleaseError(f"{args.repo} is not a client's copy: it has no {MANIFEST}")
        print("drift: this is not a client's copy, nothing to check")
        return 0
    if args.master:
        # The master's release tags replace the copy's: a tag moved or invented there is pruned.
        repository.run("fetch", "--quiet", "--no-tags", "--prune", "--",
                       args.master, "+refs/tags/v*:refs/tags/v*")  # fmt: skip
    base = base_release(repository, args.ref)
    require_no_drift(repository, str(base), args.ref)
    print(f"drift: OK, only client/ differs from {base}")
    return 0
