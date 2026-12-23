#!/usr/bin/env python3
"""Make the hosted demo from render.yaml through Render's API, inside the existing project.

    python3 scripts/demo/render_up.py --plan   # print every request, without values; call nothing
    python3 scripts/demo/render_up.py          # create what is missing, then deploy in order
    python3 scripts/demo/render_up.py --rebuild-data   # new product data for a later release

It makes the database, the services and their variables, runs the database work as one-off jobs
inside Render, and deploys: queues, database admin, API, sign-in, file store, renderer, worker,
web. It can be run again: what is there is used, never made twice. It touches only the project
`mubinflow-projects`, and stops at the first thing that fails.

The passwords and keys of the demo are made here and kept in a file outside the repository, mode
600 (DEMO_STATE_FILE, else ~/.config/mubinflow-demo/state.json). They are never printed. Keep the
file: it is how a later run, demo.py and data.py know them.

RENDER_API_KEY may be left out where a proxy adds it. The branch Render builds is DEMO_BRANCH
(default claude/p4-demo-host-final). Needs PyYAML and openssl here, and Docker for the one step
that sets up the file store's identities (scripts/demo/storage-setup.sh).
"""

from __future__ import annotations

import base64
import importlib.util
import json
import os
import secrets
import subprocess
import sys
import time
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("demo_commands", Path(__file__).with_name("demo.py"))
demo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(demo)

REPOSITORY = "https://github.com/ahmadmhdnabilalzain-bot/project.management"
BRANCH = "claude/p4-demo-host-final"
TYPES = {"web": "web_service", "pserv": "private_service", "worker": "background_worker"}
# Where the private services listen, for the addresses the others are given.
PORTS = {
    "pm-demo-api": 3000,
    "pm-demo-keycloak": 10000,
    "pm-demo-renderer": 3000,
    "pm-demo-valkey": 6379,
    "pm-demo-session-valkey": 6379,
}
DEPLOY_SECONDS = 1800
# The logins of infra/neon/01-app-roles.sql and 02-keycloak-role.sql, by their variable.
ROLE_PASSWORDS = (
    "PM_MIGRATOR_PASSWORD",
    "PM_APP_PASSWORD",
    "PM_RELAY_PASSWORD",
    "PM_ATTACHMENT_SWEEPER_PASSWORD",
    "PM_TIMER_PASSWORD",
    "PM_AUDITOR_PASSWORD",
    "KEYCLOAK_DB_PASSWORD",
)
PEOPLE = ("CONSULTANT", "CONTRACTOR", "MANAGER", "CLIENT")


def blueprint() -> dict:
    try:
        import yaml
    except ImportError as error:
        raise demo.DemoError("Install PyYAML: pip install pyyaml") from error
    read = yaml.safe_load((ROOT / "render.yaml").read_text(encoding="utf-8"))
    [project] = read["projects"]
    [environment] = project["environments"]
    return environment


def event_key_pair() -> tuple[str, str]:
    def openssl(*args: str, stdin: bytes | None = None) -> bytes:
        ran = subprocess.run(["openssl", *args], check=True, input=stdin, capture_output=True)
        return ran.stdout

    private = openssl("genpkey", "-algorithm", "ed25519", "-outform", "DER")
    public = openssl("pkey", "-inform", "DER", "-pubout", "-outform", "DER", stdin=private)
    return base64.b64encode(private).decode(), base64.b64encode(public).decode()


def make_secrets(kept: dict[str, str]) -> dict[str, str]:
    """Every password and key of the demo; what an earlier run made is kept."""

    def key() -> str:
        return base64.b64encode(secrets.token_bytes(32)).decode()

    made = dict(kept)
    for name in (*ROLE_PASSWORDS, "VALKEY_PASSWORD", "SESSION_VALKEY_PASSWORD"):
        made.setdefault(name, secrets.token_hex(24))
    # MinIO accepts at most 40 characters.
    for name in ("MINIO_ROOT_PASSWORD", "S3_API", "S3_UPLOAD", "S3_DOCUMENT"):
        made.setdefault(name, secrets.token_hex(20))
    for name in ("OIDC_CLIENT_SECRET", "GOTENBERG_PASSWORD", "KC_ADMIN_PASSWORD"):
        made.setdefault(name, secrets.token_hex(32))
    for name in ("SESSION_LOCAL_KEK", "CRYPTO_DEV_ROOT_KEY", "ATTENDANCE_KEY", "AUTH_IP_PEPPER"):
        made.setdefault(name, key())
    for name in (*(f"DEMO_PASSWORD_{who}" for who in PEOPLE), "DEMO_ACCESS_KEY"):
        made.setdefault(name, secrets.token_urlsafe(24))
    if "EVENTS_PRIVATE" not in made:
        made["EVENTS_PRIVATE"], made["EVENTS_PUBLIC"] = event_key_pair()
    return made


def save_state(state: dict) -> None:
    path = demo.state_file()
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fresh = path.with_name(path.name + ".new")
    with open(os.open(fresh, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as file:
        json.dump(state, file, indent=1)
    fresh.chmod(0o600)
    fresh.replace(path)


def variables(kept: dict[str, str], urls: dict[str, str], hosts: dict[str, str],
              database: str) -> dict[str, dict[str, str]]:  # fmt: skip
    """The values a person would type into the Dashboard, for each service of render.yaml."""
    web, auth, files = urls["pm-demo-web"], urls["pm-demo-auth"], urls["pm-demo-files"]

    def postgres(role: str, password: str, name: str = "app") -> str:
        return f"postgresql://{role}:{kept[password]}@{database}/{name}"

    def valkey(password: str, service: str) -> str:
        return f"redis://:{kept[password]}@{hosts[service]}"

    app = postgres("pm_app", "PM_APP_PASSWORD")
    return {
        "pm-demo-web": {
            "STORAGE_PUBLIC_ORIGIN": files,
            "DEMO_ACCESS_KEY": kept["DEMO_ACCESS_KEY"],
            "DEMO_AUTH_ORIGIN": auth,
        },
        "pm-demo-api": {
            "DATABASE_URL": app,
            "DATABASE_MIGRATION_URL": postgres("pm_migrator", "PM_MIGRATOR_PASSWORD"),
            "VALKEY_URL": valkey("VALKEY_PASSWORD", "pm-demo-valkey"),
            "SESSION_VALKEY_URL": valkey("SESSION_VALKEY_PASSWORD", "pm-demo-session-valkey"),
            "PUBLIC_ORIGIN": web,
            "OIDC_ISSUER_URL": f"{auth}/realms/pm-demo",
            "OIDC_CLIENT_SECRET": kept["OIDC_CLIENT_SECRET"],
            "SESSION_LOCAL_KEK": kept["SESSION_LOCAL_KEK"],
            "AUTH_IP_PEPPER": kept["AUTH_IP_PEPPER"],
            "CRYPTO_DEV_ROOT_KEY": kept["CRYPTO_DEV_ROOT_KEY"],
            "S3_ENDPOINT": files,
            "S3_ACCESS_KEY_ID": "pm_demo_api",
            "S3_SECRET_ACCESS_KEY": kept["S3_API"],
            "S3_UPLOAD_ACCESS_KEY_ID": "pm_demo_upload",
            "S3_UPLOAD_SECRET_ACCESS_KEY": kept["S3_UPLOAD"],
            "ATTENDANCE_DEVICE_SECRET_SEALING_KEY": kept["ATTENDANCE_KEY"],
        },
        "pm-demo-worker": {
            "DATABASE_URL": app,
            "EVENTS_RELAY_DATABASE_URL": postgres("pm_relay", "PM_RELAY_PASSWORD"),
            "WORKFLOW_TIMER_DATABASE_URL": postgres("pm_timer", "PM_TIMER_PASSWORD"),
            "AUDIT_VERIFY_DATABASE_URL": postgres("pm_auditor", "PM_AUDITOR_PASSWORD"),
            "EVENTS_SIGNING_PRIVATE_KEY": kept["EVENTS_PRIVATE"],
            "EVENTS_VERIFY_PUBLIC_KEYS": f"demo:{kept['EVENTS_PUBLIC']}",
            "S3_DOCUMENT_ACCESS_KEY_ID": "pm_demo_document",
            "S3_DOCUMENT_SECRET_ACCESS_KEY": kept["S3_DOCUMENT"],
            "RENDERER_URL": f"http://{hosts['pm-demo-renderer']}",
        },
        "pm-demo-renderer": {"GOTENBERG_API_BASIC_AUTH_PASSWORD": kept["GOTENBERG_PASSWORD"]},
        "pm-demo-auth": {"DEMO_ACCESS_KEY": kept["DEMO_ACCESS_KEY"], "DEMO_WEB_ORIGIN": web},
        "pm-demo-keycloak": {
            "KC_HOSTNAME": auth,
            "KC_DB_URL": f"jdbc:postgresql://{database}/keycloak",
            "KC_DB_PASSWORD": kept["KEYCLOAK_DB_PASSWORD"],
            "KC_BOOTSTRAP_ADMIN_PASSWORD": kept["KC_ADMIN_PASSWORD"],
            "DEMO_OIDC_CLIENT_SECRET": kept["OIDC_CLIENT_SECRET"],
            "DEMO_WEB_ORIGIN": web,
            **{f"DEMO_PASSWORD_{who}": kept[f"DEMO_PASSWORD_{who}"] for who in PEOPLE},
        },
        "pm-demo-files": {
            "MINIO_ROOT_PASSWORD": kept["MINIO_ROOT_PASSWORD"],
            "MINIO_API_CORS_ALLOW_ORIGIN": web,
        },
        "pm-demo-valkey": {"VALKEY_PASSWORD": kept["VALKEY_PASSWORD"]},
        "pm-demo-session-valkey": {"VALKEY_PASSWORD": kept["SESSION_VALKEY_PASSWORD"]},
        "pm-demo-admin": {},
    }


def environment_of(service: dict, typed: dict[str, dict[str, str]], hosts: dict[str, str],
                   declared: dict[str, dict]) -> dict[str, str]:  # fmt: skip
    """All variables of one service: what the file says, and what it leaves to be typed."""
    name = service["name"]
    resolved: dict[str, str] = {}
    for variable in service.get("envVars", []):
        key = variable["key"]
        reference = variable.get("fromService")
        if "value" in variable:
            resolved[key] = str(variable["value"])
        elif reference and reference.get("property") == "hostport":
            resolved[key] = hosts[reference["name"]]
        elif reference:
            other = declared[reference["name"]]
            resolved[key] = environment_of(other, typed, hosts, declared)[reference["envVarKey"]]
        elif key in typed.get(name, {}):
            resolved[key] = typed[name][key]
        else:
            raise demo.DemoError(f"No value for {name}.{key}: render.yaml asks for one.")
    return resolved


def creation(service: dict, owner: str, environment: str, branch: str) -> dict:
    """The request that makes one service of render.yaml. Its variables follow."""
    image = service.get("image")
    specific = {
        key: service[key]
        for key in ("dockerfilePath", "dockerContext", "dockerCommand")
        if key in service
    }
    details = {
        "runtime": "image" if image else "docker",
        "region": service["region"],
        "plan": service["plan"],
        "envSpecificDetails": specific,
        **{k: service[k] for k in ("healthCheckPath", "preDeployCommand", "disk") if k in service},
    }
    request = {
        "type": TYPES[service["type"]],
        "name": service["name"],
        "ownerId": owner,
        "environmentId": environment,
        "autoDeploy": "no",
        "serviceDetails": details,
        "envVars": [
            {"key": v["key"], "value": str(v["value"])}
            for v in service.get("envVars", [])
            if "value" in v
        ],
    }
    if image:
        request["image"] = {"ownerId": owner, "imagePath": image["url"]}
    else:
        request |= {"repo": REPOSITORY, "branch": branch}
    return request


class Up:
    def __init__(self, branch: str) -> None:
        self.branch = branch
        self.wanted = blueprint()
        self.declared = {s["name"]: s for s in self.wanted["services"]}
        self.render = demo.Render()
        self.project, self.environment = self.find_project()

    def call(self, method: str, path: str, body: object = None):
        return demo.request(method, f"{self.render.base}/{path}", self.render.key, body)

    def find_project(self) -> tuple[dict, str]:
        query = urllib.parse.urlencode({"name": demo.RENDER_PROJECT, "limit": 20})
        [project] = [
            entry["project"]
            for entry in self.call("GET", f"projects?{query}")
            if entry["project"]["name"] == demo.RENDER_PROJECT
        ]
        query = urllib.parse.urlencode({"projectId": project["id"], "limit": 20})
        environments = [e["environment"] for e in self.call("GET", f"environments?{query}")]
        chosen = [e for e in environments if e["name"] == demo.RENDER_ENVIRONMENT] or environments
        print(f"project {project['name']}, environment {chosen[0]['name']}")
        return project, chosen[0]["id"]

    def existing(self, kind: str, name: str) -> dict | None:
        """A service or database of this name in our environment; one elsewhere stops the run."""
        query = urllib.parse.urlencode({"name": name, "limit": 20})
        key = "service" if kind == "services" else "postgres"
        found = [
            entry[key]
            for entry in self.call("GET", f"{kind}?{query}")
            if entry[key]["name"] == name
        ]
        ours = [item for item in found if item["id"] in self.render.ours]
        if found and not ours:
            raise demo.DemoError(
                f"{name} exists outside {demo.RENDER_PROJECT}: nothing is touched there."
            )
        return ours[0] if ours else None

    def database(self) -> str:
        """Makes the database if it is not there, and returns its private address."""
        [wanted] = self.wanted["databases"]
        found = self.existing("postgres", wanted["name"])
        if found is None:
            found = self.call("POST", "postgres", {
                "name": wanted["name"], "ownerId": self.project["owner"]["id"],
                "environmentId": self.environment, "plan": wanted["plan"],
                "version": wanted["postgresMajorVersion"], "region": wanted["region"],
                "databaseName": wanted["databaseName"], "databaseUser": wanted["user"],
                "diskSizeGB": wanted["diskSizeGB"], "ipAllowList": wanted["ipAllowList"],
            })  # fmt: skip
            self.render.ours.add(found["id"])
            print(f"created database {wanted['name']}")
        deadline = time.monotonic() + DEPLOY_SECONDS
        while self.call("GET", f"postgres/{found['id']}").get("status") != "available":
            if time.monotonic() > deadline:
                raise demo.DemoError("The database did not become available.")
            time.sleep(demo.PAUSE_SECONDS)
        connection = self.call("GET", f"postgres/{found['id']}/connection-info")
        address = urllib.parse.urlsplit(connection["internalConnectionString"])
        return address.netloc.rsplit("@", 1)[1]

    def services(self) -> dict[str, dict]:
        made = {}
        for service in self.wanted["services"]:
            name = service["name"]
            found = self.existing("services", name)
            if found is None:
                body = creation(service, self.project["owner"]["id"], self.environment, self.branch)
                found = self.call("POST", "services", body)["service"]
                self.render.ours.add(found["id"])
                print(f"created {name}")
            made[name] = found
        return made

    def deploy(self, services: dict[str, dict], name: str) -> None:
        item = services[name]
        if item.get("suspended") == "suspended":
            self.render.act(f"services/{item['id']}", "resume")
        path = f"services/{item['id']}/deploys"
        started = self.call("POST", path, {})
        deadline = time.monotonic() + DEPLOY_SECONDS
        while True:
            status = self.call("GET", f"{path}/{started['id']}").get("status", "")
            if status == "live":
                print(f"live    {name}")
                return
            failed = status.endswith("failed") or status in ("canceled", "deactivated")
            if failed or time.monotonic() > deadline:
                raise demo.DemoError(f"{name}: deploy {status or 'timed out'}. See its log.")
            time.sleep(demo.PAUSE_SECONDS)

    def run(self, rebuild: bool = False) -> None:
        state = demo.load_state()
        kept = make_secrets(state.get("secrets", {}))
        state["secrets"] = kept
        # Kept before anything is made with them.
        save_state(state)

        database = self.database()
        services = self.services()
        hosts = {name: f"{services[name]['slug']}:{port}" for name, port in PORTS.items()}
        urls = {
            name: services[name]["serviceDetails"]["url"].rstrip("/")
            for name in ("pm-demo-web", "pm-demo-auth", "pm-demo-files")
        }
        typed = variables(kept, urls, hosts, database)
        for name, service in self.declared.items():
            resolved = environment_of(service, typed, hosts, self.declared)
            body = [{"key": key, "value": value} for key, value in resolved.items()]
            self.call("PUT", f"services/{services[name]['id']}/env-vars", body)
        print("variables set")

        state["addresses"] = {
            "DEMO_WEB_URL": urls["pm-demo-web"],
            "DEMO_AUTH_URL": urls["pm-demo-auth"],
            "DEMO_FILES_URL": urls["pm-demo-files"],
        }
        state["people"] = {
            name: kept[name]
            for name in ("DEMO_ACCESS_KEY", *(f"DEMO_PASSWORD_{who}" for who in PEOPLE))
        }
        save_state(state)

        for name in ("pm-demo-valkey", "pm-demo-session-valkey", "pm-demo-admin"):
            self.deploy(services, name)
        if rebuild:
            with demo.stopped(self.render):
                self.render.database_job("drop-data")
        self.render.database_job("create")
        self.render.database_job("roles", {name: kept[name] for name in ROLE_PASSWORDS})
        print("databases and logins are there")
        # The API's pre-deploy command migrates.
        self.deploy(services, "pm-demo-api")
        issuer = f"{urls['pm-demo-auth']}/realms/pm-demo"
        self.render.database_job("seed", {"DEMO_ISSUER": issuer})
        self.render.job("pm-demo-api", "node dist/demo-host/seed-records.js")
        print("seeded")
        for name in ("pm-demo-keycloak", "pm-demo-auth", "pm-demo-files"):
            self.deploy(services, name)
        self.storage(urls["pm-demo-files"], kept)
        for name in ("pm-demo-renderer", "pm-demo-worker", "pm-demo-web"):
            self.deploy(services, name)

        self.finished(urls["pm-demo-web"])

    def finished(self, web: str) -> None:
        print(f"\nThe demo is up: {web}")
        print(f"Passwords and the key of the private link are in {demo.state_file()}.")
        print("Next: demo.py check, demo.py data, demo.py save. Schedule demo.py off.")

    def storage(self, url: str, kept: dict[str, str]) -> None:
        environment = {
            **os.environ,
            "STORE_URL": url,
            "MINIO_ROOT_PASSWORD": kept["MINIO_ROOT_PASSWORD"],
            "S3_SECRET_ACCESS_KEY": kept["S3_API"],
            "S3_UPLOAD_SECRET_ACCESS_KEY": kept["S3_UPLOAD"],
            "S3_DOCUMENT_SECRET_ACCESS_KEY": kept["S3_DOCUMENT"],
        }
        script = ROOT / "scripts" / "demo" / "storage-setup.sh"
        if subprocess.run(["bash", str(script)], env=environment, check=False).returncode:
            raise demo.DemoError("The file store's set-up failed (it needs Docker here).")
        print("file store set up")


class Plan(Up):
    """The same run against nothing: every request is printed, and answered as if it worked."""

    def __init__(self, branch: str) -> None:
        self.made: dict[str, dict] = {}
        real = demo.request
        demo.request = self.answer
        try:
            super().__init__(branch)
        except BaseException:
            demo.request = real
            raise
        self.real = real

    def answer(self, method: str, url: str, key: str, body: object = None):
        path = url.split("/v1/", 1)[-1]
        route, _, query = path.partition("?")
        name = urllib.parse.parse_qs(query).get("name", [""])[0]
        print(f"  {method:6} /{path}{describe(body)}")
        if route == "projects":
            project = {"id": "<project>", "name": demo.RENDER_PROJECT, "owner": {"id": "<owner>"}}
            return [{"project": project}]
        if route == "environments":
            return [{"environment": {"id": "<environment>", "name": demo.RENDER_ENVIRONMENT}}]
        if route in ("services", "postgres") and method == "GET":
            item = self.made.get(name)
            return [{"service" if route == "services" else "postgres": item}] if item else []
        if route == "services":
            item = {"id": f"<{body['name']}>", "name": body["name"], "slug": body["name"],
                    "suspended": "not_suspended",
                    "serviceDetails": {"url": f"https://{body['name']}.onrender.com"}}  # fmt: skip
            self.made[body["name"]] = item
            return {"service": item}
        if route == "postgres":
            item = {"id": "<database>", "name": body["name"], "suspended": "not_suspended"}
            self.made[body["name"]] = item
            return item
        if route.endswith("/connection-info"):
            return {"internalConnectionString": "postgresql://owner:x@<database-host>/pm_demo"}
        return {"id": "<id>", "status": "succeeded" if "/jobs" in route else
                "available" if route.startswith("postgres/") else "live"}  # fmt: skip

    def storage(self, url: str, kept: dict[str, str]) -> None:
        print("  run    scripts/demo/storage-setup.sh (Docker, over the file store's address)")

    def finished(self, web: str) -> None:
        print("\nThat was the plan: nothing was called, made or written.")


def describe(body: object) -> str:
    """The names in a request, never a value; a job's command is not one."""
    if isinstance(body, dict) and "startCommand" in body:
        return f"  {body['startCommand']}"
    if isinstance(body, dict):
        return f"  {{{', '.join(body)}}}" if body else ""
    if isinstance(body, list):
        return f"  [{', '.join(item['key'] for item in body)}]"
    return ""


def plan(branch: str, rebuild: bool) -> None:
    """Prints the requests of a first run. Nothing is called, made or written."""
    os.environ.setdefault("RENDER_API_KEY", "not-used")
    saved, real_save = os.environ.get("DEMO_STATE_FILE"), save_state
    os.environ["DEMO_STATE_FILE"] = os.devnull + ".none"
    globals()["save_state"] = lambda state: None
    run = Plan(branch)
    try:
        run.run(rebuild)
    finally:
        demo.request = run.real
        globals()["save_state"] = real_save
        if saved is None:
            del os.environ["DEMO_STATE_FILE"]
        else:
            os.environ["DEMO_STATE_FILE"] = saved


def main(argv: list[str]) -> int:
    if argv not in ([], ["--plan"], ["--rebuild-data"], ["--plan", "--rebuild-data"]):
        print(__doc__, file=sys.stderr)
        return 2
    branch = os.environ.get("DEMO_BRANCH", BRANCH)
    rebuild = "--rebuild-data" in argv
    try:
        if "--plan" in argv:
            plan(branch, rebuild)
        else:
            Up(branch).run(rebuild)
    except demo.DemoError as error:
        print(f"render_up: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
