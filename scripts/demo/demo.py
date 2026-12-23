#!/usr/bin/env python3
"""Switch the hosted demo on and off, check it, and put its data back to the start.

    python3 scripts/demo/demo.py status   # what is running
    python3 scripts/demo/demo.py on       # resume every part, check each, and say how long it took
    python3 scripts/demo/demo.py check    # web, API, sign-in and file store answer
    python3 scripts/demo/demo.py reset    # the data of the prepared state again, between two showings
    python3 scripts/demo/demo.py off      # pause every part and let both databases sleep
    python3 scripts/demo/demo.py key      # a new private link; the old one stops working

Keys come from the environment, never from the command line (docs/deployment/demo-render-neon.md,
"Before and after a meeting"): RENDER_API_KEY for status, on, off and key; NEON_API_KEY and
NEON_PROJECT_ID for off and reset; DEMO_ACCESS_KEY, the key of the private link, for check to see
the web app and its API (on and reset end with a check). DEMO_WEB_URL, DEMO_AUTH_URL and DEMO_FILES_URL replace the default
addresses when Render gave a service another name.

Other apps may live in the same accounts. Every command names the demo's own Render project and
environment, and its Neon project, and refuses to touch anything outside them.

Off stops the compute charges, not the disk of the file store (docs/deployment/demo-cost.md).
When data.py is beside this file and DEMO_PASSWORD_* are set, `on` also signs in as a demo person
and `reset` enters the example records again, dated today. Standard library only.
"""

from __future__ import annotations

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
NEON_PROJECT = "pm-demo"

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
# The Neon branch the services use, and the branch that holds the prepared state.
SHOWING_BRANCH = "showing"
PREPARED_BRANCH = "main"

WEB_URL = "https://pm-demo-web.onrender.com"
CHECKS = (
    ("web and API", "DEMO_WEB_URL", WEB_URL, "/api/ready"),
    ("sign-in", "DEMO_AUTH_URL", "https://pm-demo-auth.onrender.com",
     "/realms/pm-demo/.well-known/openid-configuration"),
    ("file store", "DEMO_FILES_URL", "https://pm-demo-files.onrender.com", "/minio/health/live"),
)  # fmt: skip
CHECK_SECONDS = 600
RESET_SECONDS = 300
SLEEP_SECONDS = 180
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
        """The ids of the services in the demo's project and environment."""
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
        return set(found.get("serviceIds") or [])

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

    def parts(self) -> list[tuple[str, str, bool]]:
        """(path under the API, name, is suspended), in starting order."""
        parts = []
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
    print("Render is paused. The file store's disk is still billed (docs/deployment/demo-cost.md).")
    sleep_databases()


class Neon:
    """The demo's own Neon project: its name is checked before anything else is asked."""

    def __init__(self) -> None:
        self.key = required("NEON_API_KEY")
        base = os.environ.get("NEON_API_BASE", "https://console.neon.tech/api/v2")
        self.url = f"{base}/projects/{urllib.parse.quote(required('NEON_PROJECT_ID'), safe='')}"
        name = request("GET", self.url, self.key)["project"]["name"]
        if name != NEON_PROJECT:
            raise DemoError(f"That Neon project is not {NEON_PROJECT}: not touched.")

    def get(self, path: str):
        return request("GET", self.url + path, self.key)

    def post(self, path: str, body: dict | None = None):
        return request("POST", self.url + path, self.key, body)


def sleep_databases() -> None:
    """Puts every compute of the demo's database project to sleep, and sees that it sleeps."""
    neon = Neon()
    for endpoint in neon.get("/endpoints")["endpoints"]:
        if endpoint["current_state"] != "idle":
            neon.post(f"/endpoints/{urllib.parse.quote(endpoint['id'], safe='')}/suspend")
    deadline = time.monotonic() + SLEEP_SECONDS
    while True:
        endpoints = neon.get("/endpoints")["endpoints"]
        awake = [e["id"] for e in endpoints if e["current_state"] != "idle"]
        if not awake:
            break
        if time.monotonic() > deadline:
            raise DemoError(f"Database computes still awake: {', '.join(awake)}. See the Neon console.")
        time.sleep(PAUSE_SECONDS)
    print(f"ok   the database sleeps ({len(endpoints)} computes idle)")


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


def reset() -> None:
    # Before anything is thrown away: the records cannot be entered again without these.
    if DATA_PROGRAM.is_file() and not passwords_set():
        raise DemoError("Set the DEMO_PASSWORD_* variables first: reset enters the records again.")
    neon = Neon()
    listed = neon.get("/branches")["branches"]
    branches = {branch["name"]: branch for branch in listed}
    missing = [name for name in (SHOWING_BRANCH, PREPARED_BRANCH) if name not in branches]
    if missing:
        raise DemoError(f"The Neon project has no branch called {', '.join(missing)}.")
    showing = branches[SHOWING_BRANCH]
    # Only ever the showing branch, and only from the branch it was made from.
    if showing.get("parent_id") != branches[PREPARED_BRANCH]["id"]:
        raise DemoError(f"Branch {SHOWING_BRANCH} was not made from {PREPARED_BRANCH}: not touched.")
    path = f"/branches/{urllib.parse.quote(showing['id'], safe='')}"
    neon.post(f"{path}/restore", {"source_branch_id": branches[PREPARED_BRANCH]["id"]})
    deadline = time.monotonic() + RESET_SECONDS
    while True:
        branch = neon.get(path)["branch"]
        if branch.get("current_state") == "ready" and not branch.get("pending_state"):
            break
        if time.monotonic() > deadline:
            raise DemoError("The branch is not ready again: look at the Neon console.")
        time.sleep(PAUSE_SECONDS)
    print("The database is back to the prepared state.")
    check()
    if DATA_PROGRAM.is_file():
        data_program()
    print("Sign out and in again in every browser.")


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
