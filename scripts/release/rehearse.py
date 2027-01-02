#!/usr/bin/env python3
"""Rehearse an upgrade of a client's copy on this machine, and its way back.

    python3 scripts/release/rehearse.py --old <checkout of the copy> --new <checkout, upgraded>
        [--no-way-back]   # stop after step 3, as for a further copy

On the story stack (docs/runbooks/story-stack.md), with synthetic data only:

1. install the old version from an empty database and walk the first story, so it holds data;
2. stop the product, count and fingerprint every table, and back the database up;
3. upgrade: build the new images, migrate, start, and read the story's record back;
4. go back: restore the backup into a new database instance, start the old images, check that
   every table is as before the upgrade, and read the record back again.

Needs Docker with compose, and the installed workspace in both checkouts. The stack is left up;
`python3 scripts/story/run.py down` in the old checkout removes it.
"""

from __future__ import annotations

import argparse
import importlib.util
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(HERE / "scripts"))

from release.client import named_in  # noqa: E402  (the path above has to come first)

SERVICES = ("api", "relay", "worker", "web", "tls")
IMAGES = ("pm-story-api", "pm-story-web")

TABLES = """
SELECT format('%I.%I', c.table_schema, c.table_name),
       string_agg(quote_ident(c.column_name), ',' ORDER BY c.ordinal_position)
FROM information_schema.columns c
JOIN information_schema.tables t USING (table_schema, table_name)
WHERE t.table_type = 'BASE TABLE' AND c.table_schema NOT IN ('pg_catalog', 'information_schema')
GROUP BY 1 ORDER BY 1
"""


@dataclass(frozen=True)
class Table:
    columns: str
    rows: int
    fingerprint: str


Snapshot = dict[str, Table]


def lost(before: Snapshot, after: Snapshot) -> list[str]:
    """Tables an upgrade must never leave: gone, or with fewer rows."""
    return [
        f"{name}: {table.rows} rows before, {after[name].rows if name in after else 'no table'} after"
        for name, table in before.items()
        if name not in after or after[name].rows < table.rows
    ]


def changed(before: Snapshot, after: Snapshot) -> list[str]:
    """Tables whose rows differ in the columns they had before, or that one side does not have."""
    return sorted(name for name in before.keys() | after.keys() if before.get(name) != after.get(name))


def client_name(checkout: Path) -> str:
    """The client whose copy this is, as the stack must be told: "story" for the master."""
    manifest = checkout / "client/manifest.yaml"
    if not manifest.exists():
        return "story"
    slug = named_in(manifest.read_text(encoding="utf-8"))
    if slug is None:
        raise SystemExit(f"{manifest} names no client")
    return slug


def load_story(checkout: Path = HERE) -> object:
    spec = importlib.util.spec_from_file_location("story_run", checkout / "scripts/story/run.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def upgrade_values(new_story, values: dict[str, str]) -> dict[str, str]:
    """What the stack of the new checkout is given: everything the installation has, each setting
    it does not have yet, and the commit that is being built."""
    fresh = new_story.make_environment()
    return {**fresh, **values, "STORY_COMMIT": fresh["STORY_COMMIT"]}


def write_values(path: Path, values: dict[str, str]) -> Path:
    """An environment file for compose. It holds passwords: its owner reads it and nobody else."""
    path.touch(mode=0o600)
    path.chmod(0o600)
    path.write_text("".join(f"{name}={value}\n" for name, value in values.items()), encoding="utf-8")
    return path


class Stack:
    """The story stack as one checkout describes it, with the values and data of the old one."""

    def __init__(self, story, checkout: Path, values: Path, *overrides: Path) -> None:
        self.story = story
        self.checkout = checkout
        self.values = values
        self.command = ["docker", "compose", "--env-file", str(values), "-f",
                        str(checkout / "infra/story/compose.yaml")]  # fmt: skip
        extra = os.environ.get("STORY_COMPOSE_EXTRA", "").split(os.pathsep)
        for override in (*(Path(path) for path in extra if path), *overrides):
            self.command += ["-f", str(override)]

    def compose(self, *arguments: str, **options: object) -> subprocess.CompletedProcess:
        return subprocess.run([*self.command, *arguments], cwd=self.checkout, **{"check": True, **options})

    def psql(self, sql: str) -> list[list[str]]:
        answer = self.compose(
            "exec", "-T", "postgres", "psql", "-U", "postgres", "-d", "pm", "-At", "-F", "\t",
            "-v", "ON_ERROR_STOP=1", input=sql, text=True, stdout=subprocess.PIPE,
        )  # fmt: skip
        return [line.split("\t") for line in answer.stdout.splitlines()]

    def snapshot(self, columns: dict[str, str] | None = None) -> Snapshot:
        """Every table, or the tables and columns of an earlier snapshot where they still exist."""
        now = dict(self.psql(TABLES))
        wanted = {name: cols for name, cols in (columns or {}).items() if name in now}
        wanted |= {name: cols for name, cols in now.items() if name not in wanted}
        result = {}
        for name, cols in sorted(wanted.items()):
            [[rows, fingerprint]] = self.psql(
                "SELECT count(*), md5(coalesce(string_agg(h, '' ORDER BY h), '')) "
                f"FROM (SELECT md5(row({cols})::text) AS h FROM {name}) AS x"
            )
            result[name] = Table(cols, int(rows), fingerprint)
        return result

    def back_up(self, to: Path) -> None:
        with to.open("wb") as file:
            self.compose("exec", "-T", "postgres", "pg_dump", "-U", "postgres", "-Fc", "pm", stdout=file)

    def restore(self, dump: Path) -> None:
        with dump.open("rb") as file:
            self.compose("exec", "-T", "postgres", "pg_restore", "-U", "postgres", "-d", "postgres",
                         "--clean", "--create", "--exit-on-error", stdin=file)  # fmt: skip

    def start(self) -> None:
        self.compose("up", "-d", *SERVICES)
        self.story.COMPOSE = self.command
        self.story.ENV_FILE = self.values
        self.story.wait_until_ready(self.story.READY)


def read_back(values: dict[str, str]) -> None:
    """In a browser, as the contractor and the consultant: the signed record and its stamped file."""
    subprocess.run(
        ["pnpm", "--filter", "@pm/web", "exec", "playwright", "test", "-c",
         "story/playwright.after.config.ts", "--trace", "off"],
        cwd=HERE, check=True,
        env={**os.environ, "STORY_USER_PASSWORD": values["STORY_USER_PASSWORD"]},
    )  # fmt: skip


def empty_queue(stack: Stack) -> None:
    """ADR-0019: a queue belongs to one state of the database and never survives a restore."""
    stack.compose("rm", "--stop", "--force", "valkey")
    subprocess.run(["docker", "volume", "rm", "--force", "pm-story_valkey_data"], check=True)


def republish(stack: Stack, values: dict[str, str], since: str) -> None:
    """Fill the empty queue from the restored outbox, as the background-processes runbook says."""
    url = f"postgres://pm_app:{values['STORY_DB_APP_KEY']}@127.0.0.1:5432/pm"

    def run(consumer: str, *extra: str) -> subprocess.CompletedProcess:
        return stack.compose(
            "run", "--rm", "-T", "--no-deps", "-e", "DATABASE_URL", "relay",
            "node", "dist/processes/republish.js", "--consumer", consumer, "--since", since, *extra,
            env={**os.environ, "DATABASE_URL": url}, check=False, capture_output=True, text=True,
        )  # fmt: skip

    # The command names its consumers when asked for one it does not have.
    listed = re.search(r"\(registered: ([a-z0-9.,\- ]+)\)", run("nobody").stdout)
    if listed is None:
        raise SystemExit("the republish command did not list its consumers")
    for consumer in listed[1].split(", "):
        answer = run(consumer, "--execute", "--reason", "rollback")
        last = (answer.stdout.strip().splitlines() or [answer.stderr.strip()])[-1]
        print(f"{consumer}: {last}")
        if answer.returncode != 0:
            raise SystemExit(f"the events of {consumer} could not be sent again")


def say(step: str) -> None:
    print(f"\n=== {step}", flush=True)


def require(problems: list[str], message: str) -> None:
    if problems:
        raise SystemExit(f"{message}:\n  " + "\n  ".join(problems))


def restored_instance(old: Path, work: Path) -> Path:
    """An override that gives PostgreSQL an empty volume; the upgraded one is kept."""
    override = work / "restored-instance.yaml"
    override.write_text(
        "services:\n  postgres:\n    volumes: !override\n"
        "      - restored_data:/var/lib/postgresql\n"
        f"      - {old / 'infra/docker/postgres/init'}:/docker-entrypoint-initdb.d:ro\n"
        "volumes:\n  restored_data:\n",
        encoding="utf-8",
    )
    return override


def rehearse(old: Path, new: Path, work: Path, way_back: bool = True) -> None:
    story = load_story()
    work.mkdir(parents=True, exist_ok=True)
    # Read by the compose file, in this process and in the story run.
    os.environ["STORY_CLIENT_NAME"] = client_name(old)
    values_file = old / ".story/env"

    since = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    say("1. install the old version from empty and walk the story")
    subprocess.run([sys.executable, str(old / "scripts/story/run.py"), "test"], cwd=old, check=True)
    story.ENV_FILE = values_file
    values = story.read_environment()
    before_stack = Stack(story, old, values_file)

    say("2. stop the product, fingerprint the data, back it up")
    before_stack.compose("stop", *SERVICES)
    before = before_stack.snapshot()
    dump = work / "before-upgrade.dump"
    before_stack.back_up(dump)
    for image in IMAGES:
        subprocess.run(["docker", "tag", image, f"{image}:before-upgrade"], check=True)
    print(f"{len(before)} tables, {sum(t.rows for t in before.values())} rows; backup in {dump}")

    say("3. upgrade")
    # The old file stays as it is: the way back needs exactly what the installation had.
    new_values = write_values(work / "upgrade.env", upgrade_values(load_story(new), values))
    upgraded = Stack(story, new, new_values)
    upgraded.compose("build", "api", "web")
    upgraded.compose("run", "--rm", "-T", "migrate")
    after = upgraded.snapshot({name: table.columns for name, table in before.items()})
    require(lost(before, after), "the upgrade lost data")
    print("tables that differ after the upgrade (new tables, and rows a migration wrote):")
    print("  " + "\n  ".join(changed(before, after) or ["none"]))
    upgraded.start()
    read_back(values)

    if not way_back:
        say("rehearsal passed (the way back was not walked)")
        return
    say("4. go back: restore into a new database instance and start the old images")
    upgraded.compose("stop", *SERVICES)
    back = Stack(story, old, values_file, restored_instance(old, work))
    # Empty, also after an earlier rehearsal.
    back.compose("rm", "--stop", "--force", "postgres")
    subprocess.run(["docker", "volume", "rm", "--force", "pm-story_restored_data"], check=True)
    back.compose("up", "-d", "--wait", "postgres")
    story.COMPOSE = back.command
    story.set_database_passwords(values)
    back.restore(dump)
    restored = back.snapshot()
    require(changed(before, restored), "the restored database differs from the backup's source")
    print(f"all {len(restored)} tables are as before the upgrade")
    for image in IMAGES:
        subprocess.run(["docker", "tag", f"{image}:before-upgrade", image], check=True)
    empty_queue(back)
    back.compose("up", "-d", "--wait", "valkey")
    back.start()
    republish(back, values, since)
    read_back(values)
    say("rehearsal passed")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--old", required=True, type=Path, help="checkout of the copy, before")
    parser.add_argument("--new", required=True, type=Path, help="checkout of the copy, upgraded")
    parser.add_argument("--work", type=Path, default=HERE / ".story/rehearsal")
    parser.add_argument("--no-way-back", action="store_true", help="stop after the upgrade")
    args = parser.parse_args(argv)
    rehearse(args.old.resolve(), args.new.resolve(), args.work.resolve(), not args.no_way_back)
    return 0


if __name__ == "__main__":
    sys.exit(main())
