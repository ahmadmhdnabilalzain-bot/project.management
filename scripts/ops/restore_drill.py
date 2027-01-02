#!/usr/bin/env python3
"""A restore drill of a whole installation, on the story stack (ADR-0019 D7, D8).

    python3 scripts/ops/restore_drill.py --work <empty folder outside the repository>

It installs the product from empty and walks the story, backs up the database, the identity
provider's database, the files and the keys, destroys the installation, restores it in the order
of ADR-0019 D5.4 and proves that what came back is what was there. Each step is timed and the
result is written to `<work>/drill.json`.

It removes the story stack's volumes. Synthetic data only. Needs Docker and the Playwright setup
of `apps/web`.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
from collections.abc import Callable
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(HERE / "scripts"))

from release import rehearse  # noqa: E402  (the path above has to come first)

OVERRIDE = HERE / "infra/story/drill.compose.yaml"
BUCKETS = ("pm-files", "pm-audit-anchors")
LOCKED = {"pm-audit-anchors"}
PRODUCT = ("api", "relay", "worker", "web", "tls")
REPLICA = "pm-drill-replica"
REPLICA_AT = "127.0.0.1:9100"
DATABASES = ("pm", "keycloak")
ANCHOR_JOB = "tenancy.audit-chain-verification"
# Users and their credentials: what a person needs to sign in again.
IDENTITY = """
SELECT count(*), md5(coalesce(string_agg(row(u.id, u.username, u.enabled, c.secret_data)::text,
                                         '' ORDER BY u.id, c.id), ''))
FROM user_entity u LEFT JOIN credential c ON c.user_id = u.id
"""
QUEUE_ANCHOR = f"""
import {{ Queue }} from 'bullmq';
const url = new URL(process.env.VALKEY_URL);
const queue = new Queue('jobs.{ANCHOR_JOB}', {{ connection: {{ host: url.hostname, port: Number(url.port) }} }});
await queue.add('{ANCHOR_JOB}', {{}}, {{ removeOnComplete: true, removeOnFail: true }});
await queue.close();
"""


@dataclass(frozen=True)
class Stored:
    size: int
    etag: str
    content_type: str


Listing = dict[str, Stored]


def parse_listing(bucket: str, output: str) -> Listing:
    """`mc stat --recursive --json`: one object a line."""
    listing = {}
    for line in filter(str.strip, output.splitlines()):
        entry = json.loads(line)
        if entry.get("status") != "success":
            raise SystemExit(f"{bucket} could not be listed: {line}")
        name = entry["name"].split(f"{bucket}/", 1)[-1]
        kind = (entry.get("metadata") or {}).get("Content-Type", "")
        listing[f"{bucket}/{name}"] = Stored(int(entry["size"]), entry["etag"], kind)
    return listing


def differences(before: dict, after: dict) -> list[str]:
    """What was there and is not, what changed, and what appeared from nowhere."""
    return sorted(
        [f"missing: {name}" for name in before.keys() - after.keys()]
        + [f"appeared: {name}" for name in after.keys() - before.keys()]
        + [f"changed: {name}" for name in before.keys() & after.keys() if before[name] != after[name]]
    )


def unexpected_role_errors(stderr: str) -> list[str]:
    """Roles the first set-up made already exist; anything else that fails is a real failure."""
    return [
        line for line in stderr.splitlines()
        if "ERROR:" in line and not line.rstrip().endswith("already exists")
    ]  # fmt: skip


def audit_problems(line: str, *, restored: bool) -> list[str]:
    """Why the audit job's line does not prove the chain. "Succeeded" alone does not: the job also
    succeeds when it has no tenant or no anchor store."""
    fields = json.loads(line)
    wanted = {"outcome": "succeeded", "verified": 1, "anchorConfigured": 1}
    problems = [
        f"{name} is {fields.get(name)!r}, not {value!r}"
        for name, value in wanted.items()
        if fields.get(name) != value
    ]
    # A new installation has no anchor yet; a restored one must be held against those it had.
    if restored and not fields.get("anchorsCompared", 0) >= 1:
        problems.append("anchorsCompared is 0: no anchor was held against the restored chain")
    return problems


def compare(before: dict, after: dict) -> list[str]:
    return [
        problem
        for part in ("tables", "objects", "identity")
        for problem in differences(before[part], after[part])
    ]


def conclude(work: Path, report: dict) -> int:
    """Writes the report; the exit code is the verdict."""
    (work / "drill.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    if report["differences"]:
        print("THE RESTORE FAILED: what came back is not what was there.")
        return 1
    if report["anchorsUnlocked"]:
        print("THE RESTORE IS INCOMPLETE: audit anchors came back without their lock.")
        return 2
    return 0


def require_something_to_lose(fingerprint: dict) -> None:
    """A drill that backs up nothing passes whatever the restore does."""
    empty = [
        f"no object in {bucket}"
        for bucket in BUCKETS
        if not any(name.startswith(f"{bucket}/") for name in fingerprint["objects"])
    ]
    if not any(table["rows"] for table in fingerprint["tables"].values()):
        empty.append("no row in the database")
    if not fingerprint["identity"]["users"]:
        empty.append("no user of the identity provider")
    if empty:
        raise SystemExit("the drill would prove nothing: " + ", ".join(empty))


class Clock:
    def __init__(self, now: Callable[[], float] = time.monotonic) -> None:
        self.now = now
        self.steps: list[tuple[str, float]] = []
        self.failed: str | None = None

    @contextmanager
    def step(self, name: str):
        print(f"\n=== {name}", flush=True)
        started = self.now()
        try:
            yield
        except BaseException:
            self.failed = name
            raise
        self.steps.append((name, round(self.now() - started, 1)))

    def total(self, prefix: str) -> float:
        return round(sum(seconds for name, seconds in self.steps if name.startswith(prefix)), 1)


class Objects:
    """The object store and its replica, reached with the store's own client."""

    def __init__(self, image: str, root_key: str) -> None:
        self.image = image
        self.environment = {
            **os.environ,
            "MC_HOST_store": f"http://minio_dev:{root_key}@127.0.0.1:9000",
            "MC_HOST_replica": f"http://minio_dev:{root_key}@{REPLICA_AT}",
            "MINIO_ROOT_USER": "minio_dev",
            "MINIO_ROOT_PASSWORD": root_key,
        }

    def mc(self, *arguments: str) -> str:
        return subprocess.run(
            ["docker", "run", "--rm", "--network", "host", "-e", "MC_HOST_store",
             "-e", "MC_HOST_replica", "--entrypoint", "mc", self.image, *arguments],
            env=self.environment, check=True, capture_output=True, text=True,
        ).stdout  # fmt: skip

    def start_replica(self, data: Path) -> None:
        data.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            ["docker", "run", "-d", "--name", REPLICA, "-p", f"{REPLICA_AT}:9000",
             "-e", "MINIO_ROOT_USER", "-e", "MINIO_ROOT_PASSWORD",
             "-v", f"{data}:/data", self.image, "server", "/data"],
            env=self.environment, check=True, capture_output=True,
        )  # fmt: skip
        for attempt in range(30):
            try:
                self.mc("ls", "replica")
                return
            except subprocess.CalledProcessError:
                if attempt == 29:
                    raise
                time.sleep(1)

    def stop_replica(self) -> None:
        subprocess.run(["docker", "rm", "--force", REPLICA], check=False, capture_output=True)

    def copy(self, source: str, target: str) -> None:
        for bucket in BUCKETS:
            if target == "replica":
                lock = ["--with-lock"] if bucket in LOCKED else []
                self.mc("mb", "--ignore-existing", *lock, f"{target}/{bucket}")
            self.mc("mirror", "--preserve", "--overwrite", f"{source}/{bucket}", f"{target}/{bucket}")

    def listing(self) -> Listing:
        found: Listing = {}
        for bucket in BUCKETS:
            found |= parse_listing(bucket, self.mc("stat", "--recursive", "--json", f"store/{bucket}"))
        return found

    def unlocked(self, listing: Listing) -> list[str]:
        """Audit anchors that could now be deleted."""
        open_ones = []
        for name in sorted(listing):
            bucket = name.split("/", 1)[0]
            if bucket in LOCKED and "COMPLIANCE" not in self.mc("retention", "info", f"store/{name}"):
                open_ones.append(name)
        return open_ones


class Installation:
    def __init__(self, checkout: Path, work: Path) -> None:
        self.story = rehearse.load_story()
        self.stack = rehearse.Stack(self.story, checkout, checkout / ".story/env")
        self.state = checkout / ".story"
        self.work = work

    def values(self) -> dict[str, str]:
        self.story.ENV_FILE = self.stack.values
        return self.story.read_environment()

    def psql(self, database: str, sql: str) -> str:
        return self.stack.compose(
            "exec", "-T", "postgres", "psql", "-U", "postgres", "-d", database, "-At", "-F", "\t",
            "-v", "ON_ERROR_STOP=1", input=sql, text=True, stdout=subprocess.PIPE,
        ).stdout.strip()  # fmt: skip

    def verify_audit_chain(self, *, restored: bool = False) -> None:
        """Queue the daily job now and wait for its line: it checks the chain and the anchors."""
        since = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.stack.compose("exec", "-T", "worker", "node", "--input-type=module", "-e", QUEUE_ANCHOR)
        for _ in range(60):
            log = self.stack.compose(
                "logs", "--since", since, "--no-log-prefix", "worker", stdout=subprocess.PIPE, text=True
            ).stdout
            line = next((x for x in log.splitlines() if ANCHOR_JOB in x and "job run finished" in x), None)
            if line is not None:
                problems = audit_problems(line, restored=restored)
                if problems:
                    raise SystemExit(f"the audit chain did not verify ({'; '.join(problems)}): {line}")
                print(line)
                return
            time.sleep(2)
        raise SystemExit("the audit verification did not run")

    def fingerprint(self, objects: Objects) -> dict:
        tables = {name: asdict(table) for name, table in self.stack.snapshot().items()}
        users, digest = self.psql("keycloak", IDENTITY).split("\t")
        return {"tables": tables, "identity": {"users": int(users), "digest": digest},
                "objects": {name: asdict(o) for name, o in objects.listing().items()}}  # fmt: skip

    def back_up(self, to: Path, objects: Objects) -> None:
        to.mkdir(mode=0o700, parents=True)
        with (to / "roles.sql").open("wb") as file:
            self.stack.compose("exec", "-T", "postgres", "pg_dumpall", "-U", "postgres",
                               "--globals-only", stdout=file)  # fmt: skip
        for database in DATABASES:
            with (to / f"{database}.dump").open("wb") as file:
                self.stack.compose("exec", "-T", "postgres", "pg_dump", "-U", "postgres", "-Fc",
                                   database, stdout=file)  # fmt: skip
        objects.start_replica(to / "objects")
        objects.copy("store", "replica")
        shutil.copytree(self.state / "tls", to / "keys/tls")
        shutil.copy2(self.stack.values, to / "keys/env")

    def destroy(self) -> None:
        self.stack.compose("--profile", "setup", "down", "--volumes", "--remove-orphans")
        shutil.rmtree(self.state / "tls")
        self.stack.values.unlink()

    def restore_keys(self, backup: Path) -> None:
        shutil.copytree(backup / "keys/tls", self.state / "tls")
        shutil.copy2(backup / "keys/env", self.stack.values)

    def restore_databases(self, backup: Path) -> None:
        self.stack.compose("up", "-d", "--wait", "postgres")
        roles = self.stack.compose(
            "exec", "-T", "postgres", "psql", "-U", "postgres", "-d", "postgres",
            input=(backup / "roles.sql").read_text(encoding="utf-8"), text=True,
            capture_output=True,
        )  # fmt: skip
        problems = unexpected_role_errors(roles.stderr)
        if problems:
            raise SystemExit("the roles could not be restored:\n  " + "\n  ".join(problems))
        for database in DATABASES:
            with (backup / f"{database}.dump").open("rb") as file:
                self.stack.compose("exec", "-T", "postgres", "pg_restore", "-U", "postgres",
                                   "-d", "postgres", "--clean", "--create", "--exit-on-error",
                                   stdin=file)  # fmt: skip

    def restore_objects(self, objects: Objects) -> None:
        self.stack.compose("up", "-d", "--wait", "minio")
        self.stack.compose("run", "--rm", "-T", "minio-setup")
        objects.copy("replica", "store")


def drill(work: Path) -> int:
    if work.resolve().is_relative_to(HERE):
        raise SystemExit("--work must be outside the repository: it receives keys and backups")
    work.mkdir(parents=True, exist_ok=True)
    if any(work.iterdir()):
        raise SystemExit(f"{work} is not empty")
    extra = [*filter(None, os.environ.get("STORY_COMPOSE_EXTRA", "").split(os.pathsep)), str(OVERRIDE)]
    os.environ["STORY_COMPOSE_EXTRA"] = os.pathsep.join(extra)
    clock = Clock()
    try:
        return conclude(work, walk(work, clock))
    # Also SystemExit, by which most checks here refuse: the drill that failed is evidence too.
    except BaseException as error:
        write_failure(work, clock, error)
        raise


def write_failure(work: Path, clock: Clock, error: BaseException) -> None:
    report = {
        "at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "failedStep": clock.failed,
        "error": f"{type(error).__name__}: {error}"[:2000],
        "steps": clock.steps,
    }
    (work / "drill.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"THE DRILL FAILED: see {work / 'drill.json'}")


def walk(work: Path, clock: Clock) -> dict:
    """The drill itself. Returns what it found; raises where a step cannot go on."""
    backup = work / "backup"

    with clock.step("set up: install from empty and walk the story"):
        subprocess.run([sys.executable, str(HERE / "scripts/story/run.py"), "test"], cwd=HERE, check=True)
    installation = Installation(HERE, work)
    values = installation.values()
    minio = installation.stack.compose("images", "-q", "minio", stdout=subprocess.PIPE, text=True)
    objects = Objects(minio.stdout.split()[0], values["STORY_S3_ROOT_KEY"])
    try:
        with clock.step("set up: anchor the audit chain"):
            installation.verify_audit_chain()
        with clock.step("backup: stop the product and take a fingerprint"):
            installation.stack.compose("stop", *PRODUCT, "keycloak")
            before = installation.fingerprint(objects)
        require_something_to_lose(before)
        since = "2000-01-01T00:00:00Z"
        with clock.step("backup: databases, files and keys"):
            installation.back_up(backup, objects)
        with clock.step("disaster: remove every volume and the keys"):
            installation.destroy()
        with clock.step("restore 1: keys"):
            installation.restore_keys(backup)
        with clock.step("restore 2: databases"):
            installation.restore_databases(backup)
        with clock.step("restore 3: files"):
            installation.restore_objects(objects)
        # Before anything of the product runs: from then on a restored installation writes.
        with clock.step("check: compare with the fingerprint"):
            after = installation.fingerprint(objects)
            problems = compare(before, after)
            unlocked = objects.unlocked(objects.listing())
        with clock.step("restore 4: identity provider, queues and product"):
            installation.stack.compose("up", "-d", "--wait", "keycloak", "valkey", "session-valkey",
                                       "renderer")  # fmt: skip
            rehearse.republish(installation.stack, values, since)
        with clock.step("restore 5: start and sign in"):
            installation.stack.start()
        with clock.step("check: audit chain and anchors"):
            installation.verify_audit_chain(restored=True)
        with clock.step("check: read the signed record back in a browser"):
            rehearse.read_back(values)
    finally:
        objects.stop_replica()

    report = {
        "commit": values["STORY_COMMIT"],
        "at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "tables": len(before["tables"]),
        "rows": sum(table["rows"] for table in before["tables"].values()),
        "objects": len(before["objects"]),
        "users": before["identity"]["users"],
        "restoreSeconds": clock.total("restore"),
        "backupSeconds": clock.total("backup"),
        "steps": clock.steps,
        "differences": problems,
        "anchorsUnlocked": unlocked,
        "fingerprint": hashlib.sha256(json.dumps(before, sort_keys=True).encode()).hexdigest(),
    }
    return report


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--work", type=Path, required=True, help="an empty folder for the backups")
    return drill(parser.parse_args(argv).work)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
