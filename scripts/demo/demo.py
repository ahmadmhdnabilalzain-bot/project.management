#!/usr/bin/env python3
"""Switch the hosted demo on and off, check it, and put its data back to the start.

    python3 scripts/demo/demo.py status   # what is running
    python3 scripts/demo/demo.py on       # resume every part, check each, and say how long it took
    python3 scripts/demo/demo.py check    # web, API, sign-in and file store answer
    python3 scripts/demo/demo.py data     # enter the demo's records, through the product
    python3 scripts/demo/demo.py age      # some waiting submittals sent weeks ago, some late
    python3 scripts/demo/demo.py save     # keep the data as it stands now as the prepared state
    python3 scripts/demo/demo.py reset    # the prepared state again, between two showings
    python3 scripts/demo/demo.py off      # pause every part, the database included
    python3 scripts/demo/demo.py key      # a new private link; the old one stops working
    python3 scripts/demo/demo.py where    # the file with the demo's passwords: keep a copy

The demo is made by render_up.py, which keeps its addresses and passwords in a file of its own
(DEMO_STATE_FILE, else ~/.config/mubinflow-demo/state.json); these commands read them there, and
a variable of the environment wins. RENDER_API_KEY may be left out where a proxy adds it.

`save` and `reset` work inside Render, as one-off jobs on pm-demo-admin: nothing here needs to
reach the database. Other apps may live in the same account: every command names the demo's own
Render project and environment and refuses to touch anything outside them.

Off stops the compute charges, not the disks (docs/deployment/demo-cost.md). A demo left on is
billed: schedule `demo.py off` for the evening. Standard library only.
"""

from __future__ import annotations

import contextlib
import http.client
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
    "pm-demo-admin",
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
WEB_URL = "https://pm-demo-web.onrender.com"
CHECKS = (
    ("web and API", "DEMO_WEB_URL", WEB_URL, "/api/ready"),
    ("sign-in", "DEMO_AUTH_URL", "https://pm-demo-auth.onrender.com",
     "/realms/pm-demo/.well-known/openid-configuration"),
    ("file store", "DEMO_FILES_URL", "https://pm-demo-files.onrender.com", "/minio/health/live"),
)  # fmt: skip
CHECK_SECONDS = 600
JOB_SECONDS = 900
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


def state_file() -> Path:
    default = Path.home() / ".config" / "mubinflow-demo" / "state.json"
    return Path(os.environ.get("DEMO_STATE_FILE", default))


def load_state() -> dict:
    try:
        return json.loads(state_file().read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as error:
        raise DemoError(f"{state_file()} cannot be read: {type(error).__name__}.") from error


def save_state(state: dict) -> None:
    """Whole or not at all, and the owner's alone."""
    path = state_file()
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fresh = path.with_name(path.name + ".new")
    with open(os.open(fresh, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as file:
        json.dump(state, file, indent=1)
    fresh.chmod(0o600)
    fresh.replace(path)


@contextlib.contextmanager
def locked():
    """One run at a time on this machine: two would make parts twice, or take each other's job
    variables away. `off` never asks for it."""
    import fcntl  # not there on every system, and only this needs it

    path = state_file().with_name("run.lock")
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with open(path, "a") as file:
        try:
            fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise DemoError(f"Another run holds {path}: wait for it to end.") from error
        yield


def use_state() -> None:
    """The demo's addresses and passwords, where the environment does not say otherwise."""
    state = load_state()
    for name, value in {**state.get("addresses", {}), **state.get("people", {})}.items():
        os.environ.setdefault(name, value)


def request(method: str, url: str, key: str, body: object = None):
    """One call to a vendor's API. The key never appears in a message.

    Every way it can break is a DemoError, so that a command which goes on after one does go on.
    A refusal's text is not shown for a call that sent values: it could repeat one of them.
    """
    headers = {"Authorization": f"Bearer {key}", "Accept": "application/json"}
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    try:
        call = urllib.request.Request(url, data=data, headers=headers, method=method)
        with urllib.request.urlopen(call, timeout=60) as answer:  # noqa: S310 (fixed hosts)
            text = answer.read()
        return json.loads(text) if text else None
    except urllib.error.HTTPError as error:
        said = ""
        if data is None:
            with contextlib.suppress(OSError, http.client.HTTPException):
                said = f": {error.read()[:300]!r}"
        raise DemoError(f"{method} {url} answered {error.code}{said}") from error
    except (OSError, http.client.HTTPException, ValueError) as error:
        why = getattr(error, "reason", type(error).__name__)
        raise DemoError(f"{method} {url} failed: {why}") from error


class Render:
    def __init__(self) -> None:
        self.base = os.environ.get("RENDER_API_BASE", "https://api.render.com/v1")
        # A proxy that holds the real key replaces this one.
        self.key = os.environ.get("RENDER_API_KEY", "").strip() or "added-by-proxy"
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
        ]
        # The one called `demo`, or the project's only one.
        named = [e for e in environments if e["name"] == RENDER_ENVIRONMENT]
        chosen = named or environments
        if len(chosen) != 1:
            raise DemoError(f"{RENDER_PROJECT} has no environment to use: name one `demo`.")
        found = chosen[0]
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

    def internal_database_url(self) -> str:
        path = f"postgres/{self.database()['id']}/connection-info"
        return request("GET", f"{self.base}/{path}", self.key)["internalConnectionString"]

    def set_variable(self, service_id: str, name: str, value: str) -> None:
        url = f"{self.base}/services/{service_id}/env-vars/{name}"
        request("PUT", url, self.key, {"value": value})

    def remove_variable(self, service_id: str, name: str) -> None:
        url = f"{self.base}/services/{service_id}/env-vars/{name}"
        request("DELETE", url, self.key)

    def remove_variables(self, service: str, service_id: str, names: list[str]) -> None:
        """Tries every one, then says which stayed."""
        left = []
        for name in names:
            try:
                self.remove_variable(service_id, name)
            except DemoError as error:
                if "answered 404" not in str(error):  # 404: it was never set
                    left.append(name)
        if left:
            raise DemoError(
                f"These variables are still on {service}: {', '.join(left)}. "
                "Delete them in the Dashboard (Environment), then run the command again."
            )

    def job(self, service: str, command: str, variables: dict[str, str] | None = None) -> None:
        """Runs a command as a one-off job and waits for it.

        `variables` are set on the service only for the moment the job is made: a job keeps the
        ones it was made with, and no running process of the service ever has them.
        """
        service_id = self.find(service)["id"]
        url = f"{self.base}/services/{service_id}/jobs"
        attempted: list[str] = []
        try:
            for name, value in (variables or {}).items():
                attempted.append(name)
                self.set_variable(service_id, name, value)
            job = request("POST", url, self.key, {"startCommand": command})
        finally:
            self.remove_variables(service, service_id, attempted)
        deadline = time.monotonic() + JOB_SECONDS
        while True:
            status = request("GET", f"{url}/{job['id']}", self.key).get("status")
            if status == "succeeded":
                return
            if status in ("failed", "canceled") or time.monotonic() > deadline:
                raise DemoError(
                    f"The job `{command}` on {service} {status or 'did not finish'}: "
                    f"read its log in Render ({service}, One-Off Jobs)."
                )
            time.sleep(PAUSE_SECONDS)

    def database_job(self, step: str, variables: dict[str, str] | None = None) -> None:
        owner = {"DEMO_ADMIN_DATABASE_URL": self.internal_database_url()}
        self.job("pm-demo-admin", f"sh /admin/admin.sh {step}", {**owner, **(variables or {})})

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
    """Switches off whatever of the demo exists. One part that fails does not keep the others on.

    It needs no state file: only the account's key, so that any session can do it.
    """
    try:
        render = Render()
    except DemoError as error:
        raise DemoError(f"Nothing was switched off: {error}\nRun `demo.py off` again.") from error
    failed: list[str] = []
    # The services in reverse of their start, the database last.
    parts = [("services", "service", name) for name in reversed(SERVICES)]
    for kind, key, name in [*parts, ("postgres", "postgres", DATABASE)]:
        try:
            query = urllib.parse.urlencode({"name": name, "limit": 20})
            named = [
                entry[key]
                for entry in request("GET", f"{render.base}/{kind}?{query}", render.key)
                if entry[key]["name"] == name
            ]
        except (DemoError, KeyError, TypeError) as error:
            failed.append(f"{name}: {error}")
            continue
        found = [item for item in named if item["id"] in render.ours]
        if named and not found:
            failed.append(f"{name}: outside {RENDER_PROJECT}. Nothing is touched outside it.")
        elif not found:
            print(f"not there {name}")
        for item in found:
            if item.get("suspended") == "suspended":
                continue
            try:
                render.act(f"{kind}/{item['id']}", "suspend")
                print(f"suspended {name}")
            except DemoError as error:
                failed.append(f"{name}: {error}")
    if failed:
        lines = "\n  ".join(failed)
        raise DemoError(f"Still running and billed:\n  {lines}\nRun `demo.py off` again.")
    print("The demo is paused. The disks are still billed (docs/deployment/demo-cost.md).")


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


def on_the_database(step: str) -> None:
    started = time.monotonic()
    render = Render()
    if render.database()["suspended"] == "suspended":
        raise DemoError("The demo is paused: run `demo.py on` first.")
    with stopped(render):
        render.database_job(step)
    check()
    print(f"{step.capitalize()} done after {time.monotonic() - started:.0f} s.")


def age() -> None:
    """Dates some of the waiting submittals back, after `data` and before `save`."""
    on_the_database("age")


def save() -> None:
    on_the_database("save")


def reset() -> None:
    on_the_database("reset")
    print("Sign in again in every browser.")


def answers(url: str, headers: dict[str, str]) -> bool:
    try:
        call = urllib.request.Request(url, headers=headers)  # noqa: S310 (operator's address)
        with urllib.request.urlopen(call, timeout=15) as answer:  # noqa: S310
            return answer.status == 200
    except (OSError, http.client.HTTPException):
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


def where() -> None:
    path = state_file()
    print(f"{path}  ({'there' if path.is_file() else 'not there'})")
    print("It holds the demo's passwords and keys: keep a copy in a password manager.")


def data() -> None:
    if not (DATA_PROGRAM.is_file() and passwords_set()):
        raise DemoError("No data program, or no DEMO_PASSWORD_* and no state file here.")
    # Right after a deploy the sign-in server still starts: wait until every part answers.
    check()
    data_program()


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
    state = load_state()
    if state:
        # The next run of render_up.py would otherwise put the old key back.
        for part in ("secrets", "people"):
            state.setdefault(part, {})["DEMO_ACCESS_KEY"] = key
        save_state(state)
        print(f"kept in {state_file()}")
    else:
        print(f"No state file at {state_file()}: put the key into the one you keep.")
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
    "data": data,
    "where": where,
    "age": age,
    "save": save,
    "reset": reset,
    "key": new_key,
}


def main(argv: list[str]) -> int:
    if len(argv) != 1 or argv[0] not in COMMANDS:
        print(__doc__, file=sys.stderr)
        return 2
    try:
        # `off` and `where` must work whatever the file is like.
        if argv[0] not in ("off", "where"):
            use_state()
        # These change variables or make jobs: never two at once.
        alone = argv[0] in ("age", "save", "reset", "key")
        with locked() if alone else contextlib.nullcontext():
            COMMANDS[argv[0]]()
    except DemoError as error:
        print(f"demo: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
