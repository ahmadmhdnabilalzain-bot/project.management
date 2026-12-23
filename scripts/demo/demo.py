#!/usr/bin/env python3
"""Switch the hosted demo on and off, check it, and put its data back to the start.

    python3 scripts/demo/demo.py status   # what is running
    python3 scripts/demo/demo.py on       # resume every part, check each, and say how long it took
    python3 scripts/demo/demo.py check    # web, API, sign-in and file store answer
    python3 scripts/demo/demo.py save     # keep the data as it stands now as the prepared state
    python3 scripts/demo/demo.py reset    # the prepared state again, between two showings
    python3 scripts/demo/demo.py off      # pause every part, the database included
    python3 scripts/demo/demo.py key      # a new private link; the old one stops working

Keys come from the environment, never from the command line (docs/deployment/demo-render-neon.md,
"Before and after a meeting"): RENDER_API_KEY for every command but check; DEMO_DB_URL, the
database's external address with its owner's password, for save and reset, which need psql here;
DEMO_ACCESS_KEY, the key of the private link, for check to see the web app and its API (on, save
and reset end with a check). DEMO_WEB_URL, DEMO_AUTH_URL and DEMO_FILES_URL replace the default
addresses when Render gave a service another name.

Other apps may live in the same account. Every command names the demo's own Render project and
environment, and refuses to touch anything outside them.

Off stops the compute charges, not the disks (docs/deployment/demo-cost.md). When data.py is
beside this file and DEMO_PASSWORD_* are set, `on` also signs in as a demo person. Standard
library only.
"""

from __future__ import annotations

import contextlib
import json
import os
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

# The only things these commands may touch.
RENDER_PROJECT = "mubinflow-project-management"
RENDER_ENVIRONMENT = "demo"
DATABASE = "pm-demo-db"

# In the order they are started: what others need comes first. Stopped in reverse, so the worker
# goes before the database and queue it keeps busy.
SERVICES = (
    "pm-demo-valkey",
    "pm-demo-session-valkey",
    "pm-demo-files",
    "pm-demo-keycloak",
    "pm-demo-renderer",
    "pm-demo-api",
    "pm-demo-worker",
    "pm-demo-web",
    "pm-demo-auth",
)
# The two public edges, which must hold the same key of the private link.
EDGES = ("pm-demo-auth", "pm-demo-web")
# What has a database connection that a copy has to wait for, or holds rows of it in memory.
DATABASE_USERS = (
    "pm-demo-valkey",
    "pm-demo-session-valkey",
    "pm-demo-keycloak",
    "pm-demo-api",
    "pm-demo-worker",
)
# Each database of the instance: its owner and who may connect to it, as infra/neon/01-app-roles.sql
# and 02-keycloak-role.sql grant it. A copy does not carry these, so they are given again.
DATABASES = {
    "app": (
        "pm_migrator",
        (
            "pm_app", "pm_relay", "pm_timer", "pm_auditor", "pm_workflow_definer",
            "pm_attachment_sweeper", "pm_grant_definer", "pm_identity", "pm_installation_definer",
            "pm_provisioning_definer", "pm_notification_definer", "pm_contract_definer",
            "pm_roster_definer", "pm_tender_party",
        ),
    ),
    "keycloak": ("keycloak", ("keycloak",)),
}  # fmt: skip
PREPARED = "_prepared"

WEB_URL = "https://pm-demo-web.onrender.com"
CHECKS = (
    ("web and API", "DEMO_WEB_URL", WEB_URL, "/api/ready"),
    ("sign-in", "DEMO_AUTH_URL", "https://pm-demo-auth.onrender.com",
     "/realms/pm-demo/.well-known/openid-configuration"),
    ("file store", "DEMO_FILES_URL", "https://pm-demo-files.onrender.com", "/minio/health/live"),
)  # fmt: skip
CHECK_SECONDS = 600
PAUSE_SECONDS = 5
# Enters the example records and tries a real sign-in; it comes with the demo's data.
DATA_PROGRAM = Path(__file__).resolve().with_name("data.py")


class DemoError(Exception):
    """Something the person running the command has to act on."""


def required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise DemoError(f"Set {name} in the environment.")
    return value


def request(method: str, url: str, key: str, body: dict | None = None):
    """One call to a vendor's API. The key never appears in a message."""
    headers = {"Authorization": f"Bearer {key}", "Accept": "application/json"}
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    call = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(call, timeout=60) as answer:  # noqa: S310 (fixed hosts)
            text = answer.read()
    except urllib.error.HTTPError as error:
        raise DemoError(f"{method} {url} answered {error.code}: {error.read()[:300]!r}") from error
    except urllib.error.URLError as error:
        raise DemoError(f"{method} {url} failed: {error.reason}") from error
    return json.loads(text) if text else None


class Render:
    def __init__(self) -> None:
        self.base = os.environ.get("RENDER_API_BASE", "https://api.render.com/v1")
        self.key = required("RENDER_API_KEY")
        self.ours = self.members()

    def members(self) -> set[str]:
        """The ids of the services and databases in the demo's project and environment."""
        query = urllib.parse.urlencode({"name": RENDER_PROJECT, "limit": 20})
        projects = [
            entry["project"]
            for entry in request("GET", f"{self.base}/projects?{query}", self.key)
            if entry["project"]["name"] == RENDER_PROJECT
        ]
        if len(projects) != 1:
            raise DemoError(f"Expected one Render project called {RENDER_PROJECT}.")
        query = urllib.parse.urlencode({"projectId": projects[0]["id"], "limit": 20})
        environments = [
            entry["environment"]
            for entry in request("GET", f"{self.base}/environments?{query}", self.key)
            if entry["environment"]["name"] == RENDER_ENVIRONMENT
        ]
        if len(environments) != 1:
            raise DemoError(f"{RENDER_PROJECT} has no environment called {RENDER_ENVIRONMENT}.")
        found = environments[0]
        return {*(found.get("serviceIds") or []), *(found.get("databasesIds") or [])}

    def find(self, name: str) -> dict:
        """The one service of this name in the demo's project and environment."""
        query = urllib.parse.urlencode({"name": name, "limit": 20})
        found = [
            entry["service"]
            for entry in request("GET", f"{self.base}/services?{query}", self.key)
            if entry["service"]["name"] == name and entry["service"]["id"] in self.ours
        ]
        if len(found) != 1:
            raise DemoError(
                f"Expected one service called {name} in {RENDER_PROJECT}/{RENDER_ENVIRONMENT},"
                f" found {len(found)}. Nothing is touched outside it."
            )
        return found[0]

    def database(self) -> dict:
        """The one database of the demo, in its project and environment."""
        query = urllib.parse.urlencode({"name": DATABASE, "limit": 20})
        found = [
            entry["postgres"]
            for entry in request("GET", f"{self.base}/postgres?{query}", self.key)
            if entry["postgres"]["name"] == DATABASE and entry["postgres"]["id"] in self.ours
        ]
        if len(found) != 1:
            raise DemoError(
                f"Expected one database called {DATABASE} in {RENDER_PROJECT}/{RENDER_ENVIRONMENT},"
                f" found {len(found)}. Nothing is touched outside it."
            )
        return found[0]

    def parts(self) -> list[tuple[str, str, bool]]:
        """(path under the API, name, is suspended), in starting order."""
        database = self.database()
        suspended = database["suspended"] == "suspended"
        parts = [(f"postgres/{database['id']}", DATABASE, suspended)]
        for name in SERVICES:
            item = self.find(name)
            parts.append((f"services/{item['id']}", name, item["suspended"] == "suspended"))
        return parts

    def act(self, path: str, action: str) -> None:
        request("POST", f"{self.base}/{path}/{action}", self.key)


def status() -> None:
    for _, name, suspended in Render().parts():
        print(f"{'off' if suspended else 'on '}  {name}")


def switch_on() -> None:
    started = time.monotonic()
    render = Render()
    for path, name, suspended in render.parts():
        if suspended:
            render.act(path, "resume")
            print(f"resumed {name}")
    check()
    sign_in()
    print(f"The demo is on after {time.monotonic() - started:.0f} s.")


def switch_off() -> None:
    render = Render()
    for path, name, suspended in reversed(render.parts()):
        if not suspended:
            render.act(path, "suspend")
            print(f"suspended {name}")
    print("The demo is paused. The disks are still billed (docs/deployment/demo-cost.md).")


def psql(sql: str) -> str:
    """Runs SQL as the database's owner, in the instance's own database, and returns the output."""
    address = urllib.parse.urlsplit(required("DEMO_DB_URL"))
    if not (address.hostname and address.username and address.password and address.path[1:]):
        raise DemoError("DEMO_DB_URL is not postgres://<owner>:<password>@<host>/<database>.")
    if address.path[1:] in DATABASES:
        raise DemoError("DEMO_DB_URL must name the instance's own database, not one that is copied.")
    environment = {
        "PGSSLMODE": "require",
        **os.environ,
        "PGHOST": address.hostname,
        "PGPORT": str(address.port or 5432),
        "PGUSER": urllib.parse.unquote(address.username),
        "PGPASSWORD": urllib.parse.unquote(address.password),
        "PGDATABASE": address.path[1:],
    }
    command = ["psql", "--no-psqlrc", "--quiet", "--tuples-only", "--no-align",
               "--set=ON_ERROR_STOP=1", "--file=-"]  # fmt: skip
    try:
        ran = subprocess.run(
            command, input=sql, env=environment, capture_output=True, text=True, check=False
        )
    except FileNotFoundError as error:
        raise DemoError("psql is not installed here.") from error
    if ran.returncode:
        raise DemoError(f"The database refused: {ran.stderr.strip()[:600]}")
    return ran.stdout


def copy_sql(source: str, target: str, database: str) -> str:
    """Replaces `target` by a copy of `source`, inside the server.

    A dump cannot be taken here: every table forces row-level security, and the host's owner may
    not bypass it. A database used as a template is copied file by file, rows and rights in it
    included.
    """
    owner, connects = DATABASES[database]
    lines = [
        f"GRANT {owner} TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;",
        f"DROP DATABASE IF EXISTS {target} WITH (FORCE);",
        f"CREATE DATABASE {target} TEMPLATE {source} OWNER {owner};",
        f"REVOKE CONNECT ON DATABASE {target} FROM PUBLIC;",
    ]
    if target == database:
        lines.append(f"GRANT CONNECT ON DATABASE {target} TO CURRENT_USER, {', '.join(connects)};")
    return "\n".join(lines) + "\n"


def existing_databases() -> set[str]:
    return set(psql("SELECT datname FROM pg_database;\n").split())


@contextlib.contextmanager
def stopped(render: Render):
    """Suspends what uses the databases, and resumes it whatever happens in between."""
    parts = [(path, name) for path, name, suspended in render.parts() if not suspended]
    users = [(path, name) for path, name in parts if name in DATABASE_USERS]
    for path, name in reversed(users):
        render.act(path, "suspend")
        print(f"suspended {name}")
    try:
        yield
    finally:
        for path, name in users:
            render.act(path, "resume")
            print(f"resumed {name}")


def running_database(render: Render) -> None:
    if render.database()["suspended"] == "suspended":
        raise DemoError("The database is paused: run `demo.py on` first.")


def save() -> None:
    started = time.monotonic()
    render = Render()
    running_database(render)
    missing = sorted(set(DATABASES) - existing_databases())
    if missing:
        raise DemoError(f"There is no database {', '.join(missing)}: nothing saved.")
    with stopped(render):
        for name in DATABASES:
            psql(copy_sql(name, name + PREPARED, name))
            print(f"saved    {name}")
    check()
    print(f"This is the prepared state now ({time.monotonic() - started:.0f} s).")


def reset() -> None:
    started = time.monotonic()
    render = Render()
    running_database(render)
    # Seen before anything is thrown away.
    missing = sorted({name + PREPARED for name in DATABASES} - existing_databases())
    if missing:
        raise DemoError(f"No prepared state ({', '.join(missing)}): run `demo.py save` first.")
    with stopped(render):
        for name in DATABASES:
            psql(copy_sql(name + PREPARED, name, name))
            print(f"restored {name}")
    check()
    print(f"Back to the prepared state after {time.monotonic() - started:.0f} s.")
    print("Sign in again in every browser.")


def answers(url: str, headers: dict[str, str]) -> bool:
    try:
        call = urllib.request.Request(url, headers=headers)  # noqa: S310 (operator's address)
        with urllib.request.urlopen(call, timeout=15) as answer:  # noqa: S310
            return answer.status == 200
    except (urllib.error.URLError, ConnectionError, TimeoutError):
        return False


def check() -> None:
    deadline = time.monotonic() + CHECK_SECONDS
    key = os.environ.get("DEMO_ACCESS_KEY", "").strip()
    for label, variable, default, path in CHECKS:
        headers = {}
        if variable == "DEMO_WEB_URL":
            if key:
                headers = {"Cookie": f"pm_demo_key={key}"}
            else:
                # Without the key everything but this answers 404.
                label, path = "web (API not checked: set DEMO_ACCESS_KEY)", "/healthz"
        url = os.environ.get(variable, default).rstrip("/") + path
        while not answers(url, headers):
            if time.monotonic() > deadline:
                raise DemoError(f"{label} does not answer: {url}")
            time.sleep(PAUSE_SECONDS)
        print(f"ok   {label}")
    print("The worker has no address: send one small PDF and see that it is prepared.")


def passwords_set() -> bool:
    return bool(os.environ.get("DEMO_PASSWORD_CONSULTANT", "").strip())


def data_program(*arguments: str) -> None:
    # The hosted demo's address, not the data program's own default of a laptop.
    _, variable, default, _ = CHECKS[0]
    environment = {variable: default, **os.environ}
    command = [sys.executable, str(DATA_PROGRAM), *arguments]
    if subprocess.run(command, env=environment, check=False).returncode:
        raise DemoError("The data program failed: its message is above.")


def sign_in() -> None:
    """A real sign-in of the demo people, when the program and their passwords are here."""
    if not (DATA_PROGRAM.is_file() and passwords_set()):
        print("skip sign-in: no data program or no DEMO_PASSWORD_* here; sign in once by hand.")
        return
    data_program("--sign-in")


def new_key() -> None:
    """A new key on both edges, which are then deployed again, and the link to hand out."""
    render = Render()
    # Both are found before either is changed.
    edges = [(name, render.find(name)["id"]) for name in EDGES]
    key = secrets.token_urlsafe(32)
    for _, service_id in edges:
        url = f"{render.base}/services/{service_id}/env-vars/DEMO_ACCESS_KEY"
        request("PUT", url, render.key, {"value": key})
    for name, service_id in edges:
        request("POST", f"{render.base}/services/{service_id}/deploys", render.key, {})
        print(f"deploying {name}")
    web = os.environ.get("DEMO_WEB_URL", WEB_URL).rstrip("/")
    print(f"The new link, once both are live: {web}/?key={key}")
    print("Whoever holds it can enter the demo as any of its people.")


COMMANDS = {
    "status": status,
    "on": switch_on,
    "off": switch_off,
    "check": check,
    "save": save,
    "reset": reset,
    "key": new_key,
}


def main(argv: list[str]) -> int:
    if len(argv) != 1 or argv[0] not in COMMANDS:
        print(__doc__, file=sys.stderr)
        return 2
    try:
        COMMANDS[argv[0]]()
    except DemoError as error:
        print(f"demo: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
