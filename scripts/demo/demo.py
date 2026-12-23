#!/usr/bin/env python3
"""Switch the hosted demo on and off, check it, and put its data back to the start.

    python3 scripts/demo/demo.py status   # what is running
    python3 scripts/demo/demo.py on       # resume every part, then check
    python3 scripts/demo/demo.py check    # web, API, sign-in and file store answer
    python3 scripts/demo/demo.py reset    # the data of the prepared state again, between two showings
    python3 scripts/demo/demo.py off      # suspend every part

Keys come from the environment, never from the command line (docs/deployment/demo-render-neon.md,
"The day of the showing"): RENDER_API_KEY for status, on and off; NEON_API_KEY and
NEON_PROJECT_ID for reset. DEMO_WEB_URL, DEMO_AUTH_URL and DEMO_FILES_URL replace the default
addresses when Render gave a service another name.

Off stops the compute charges, not the disk of the file store, and possibly not the two key value
stores (docs/deployment/demo-cost.md). Standard library only.
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

# In the order they are started: what others need comes first. Stopped in reverse, so the worker
# goes before the database and queue it keeps busy.
KEY_VALUE = ("pm-demo-valkey", "pm-demo-session-valkey")
SERVICES = (
    "pm-demo-files",
    "pm-demo-keycloak",
    "pm-demo-renderer",
    "pm-demo-api",
    "pm-demo-worker",
    "pm-demo-web",
    "pm-demo-auth",
)
# The Neon branch the services use, and the branch that holds the prepared state.
SHOWING_BRANCH = "showing"
PREPARED_BRANCH = "main"

CHECKS = (
    ("web and API", "DEMO_WEB_URL", "https://pm-demo-web.onrender.com", "/api/ready"),
    ("sign-in", "DEMO_AUTH_URL", "https://pm-demo-auth.onrender.com",
     "/realms/pm-demo/.well-known/openid-configuration"),
    ("file store", "DEMO_FILES_URL", "https://pm-demo-files.onrender.com", "/minio/health/live"),
)  # fmt: skip
CHECK_SECONDS = 600
RESET_SECONDS = 300
PAUSE_SECONDS = 5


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

    def find(self, kind: str, name: str) -> dict:
        """The one service or key value instance of this name."""
        path, field = ("services", "service") if kind == "service" else ("key-value", "keyValue")
        query = urllib.parse.urlencode({"name": name, "limit": 20})
        found = [
            entry[field]
            for entry in request("GET", f"{self.base}/{path}?{query}", self.key)
            if entry[field]["name"] == name
        ]
        if len(found) != 1:
            raise DemoError(f"Expected one {path} entry called {name}, found {len(found)}.")
        return found[0]

    def parts(self) -> list[tuple[str, str, bool]]:
        """(path under the API, name, is suspended), in starting order."""
        parts = []
        for name in KEY_VALUE:
            item = self.find("key-value", name)
            parts.append((f"key-value/{item['id']}", name, item["status"] == "suspended"))
        for name in SERVICES:
            item = self.find("service", name)
            parts.append((f"services/{item['id']}", name, item["suspended"] == "suspended"))
        return parts

    def act(self, path: str, action: str) -> None:
        request("POST", f"{self.base}/{path}/{action}", self.key)


def status() -> None:
    for _, name, suspended in Render().parts():
        print(f"{'off' if suspended else 'on '}  {name}")


def switch_on() -> None:
    render = Render()
    for path, name, suspended in render.parts():
        if suspended:
            render.act(path, "resume")
            print(f"resumed {name}")
    check()


def switch_off() -> None:
    render = Render()
    for path, name, suspended in reversed(render.parts()):
        if not suspended:
            render.act(path, "suspend")
            print(f"suspended {name}")
    print("Off. The file store's disk is still billed (docs/deployment/demo-cost.md).")


def answers(url: str) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=15) as answer:  # noqa: S310 (operator's address)
            return answer.status == 200
    except (urllib.error.URLError, ConnectionError, TimeoutError):
        return False


def check() -> None:
    deadline = time.monotonic() + CHECK_SECONDS
    for label, variable, default, path in CHECKS:
        url = os.environ.get(variable, default).rstrip("/") + path
        while not answers(url):
            if time.monotonic() > deadline:
                raise DemoError(f"{label} does not answer: {url}")
            time.sleep(PAUSE_SECONDS)
        print(f"ok   {label}")
    print("The worker has no address: send one small PDF and see that it is prepared.")


def reset() -> None:
    base = os.environ.get("NEON_API_BASE", "https://console.neon.tech/api/v2")
    key = required("NEON_API_KEY")
    project = urllib.parse.quote(required("NEON_PROJECT_ID"), safe="")
    listed = request("GET", f"{base}/projects/{project}/branches", key)["branches"]
    branches = {branch["name"]: branch for branch in listed}
    missing = [name for name in (SHOWING_BRANCH, PREPARED_BRANCH) if name not in branches]
    if missing:
        raise DemoError(f"The Neon project has no branch called {', '.join(missing)}.")
    showing = branches[SHOWING_BRANCH]
    # Only ever the showing branch, and only from the branch it was made from.
    if showing.get("parent_id") != branches[PREPARED_BRANCH]["id"]:
        raise DemoError(f"Branch {SHOWING_BRANCH} was not made from {PREPARED_BRANCH}: not touched.")
    url = f"{base}/projects/{project}/branches/{showing['id']}"
    request("POST", f"{url}/restore", key, {"source_branch_id": branches[PREPARED_BRANCH]["id"]})
    deadline = time.monotonic() + RESET_SECONDS
    while True:
        branch = request("GET", url, key)["branch"]
        if branch.get("current_state") == "ready" and not branch.get("pending_state"):
            break
        if time.monotonic() > deadline:
            raise DemoError("The branch is not ready again: look at the Neon console.")
        time.sleep(PAUSE_SECONDS)
    print("The data is back to the prepared state. Sign out and in again in every browser.")
    check()


COMMANDS = {"status": status, "on": switch_on, "off": switch_off, "check": check, "reset": reset}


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
