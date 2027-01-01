#!/usr/bin/env python3
"""Make the hosted demo from render.yaml through Render's API, inside the existing project.

    python3 scripts/demo/render_up.py --plan   # print every request, without values; call nothing
    python3 scripts/demo/render_up.py --yes    # create what is missing, then deploy in order
    python3 scripts/demo/render_up.py --rebuild-data   # new product data for a later release
    python3 scripts/demo/render_up.py --only pm-demo-keycloak,pm-demo-web   # these parts, newest commit
    python3 scripts/demo/render_up.py --yes --from storage   # go on where a run stopped

It makes the database, the services and their variables, runs the database work as one-off jobs
inside Render, and deploys: queues, database admin, API, sign-in, file store, renderer, worker,
web. It can be run again: what is there is used, never made twice. It touches only the project
`mubinflow-project-management`, and stops at the first thing that fails.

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
# A part that Render calls live may still answer 502 at its public address for a while.
ANSWER_SECONDS = 600
ANSWERS_IN_A_ROW = 3
# Where a part is seen to answer after `--only`: the public part, and the path asked there.
PUBLIC_PATHS = {
    "pm-demo-web": ("pm-demo-web", "/healthz"),
    "pm-demo-auth": ("pm-demo-auth", "/healthz"),
    "pm-demo-keycloak": ("pm-demo-auth", "/realms/pm-demo/.well-known/openid-configuration"),
    "pm-demo-files": ("pm-demo-files", "/minio/health/live"),
}
# The steps of a run, in order, for `--from`.
STEPS = ("stores", "database", "api", "seed", "signin", "storage", "apps")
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
# USD a month while running, from Render's pricing page, read 2026-12-23.
PRICES = {"0.5c-512mb": 7.0, "1c-2g": 25.0, "0.5c-1g": 19.0}
SERVICE_DISK_GB = 0.25
DATABASE_DISK_GB = 0.30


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


def costs(wanted: dict) -> tuple[list[tuple[str, str, float, float]], float, float, float]:
    """(part, size, running, paused) a month for each part, and the totals: on, paused, a day."""

    def price(name: str, plan: str) -> float:
        if plan not in PRICES:
            raise demo.DemoError(f"No price known for {name}, plan {plan}: add it here first.")
        return PRICES[plan]

    rows = []
    for service in wanted["services"]:
        rows.append((service["name"], service["plan"], price(service["name"], service["plan"]), 0.0))
        if "disk" in service:
            size = service["disk"]["sizeGB"]
            disk = size * SERVICE_DISK_GB
            rows.append((f"{service['name']} disk", f"{size} GB", disk, disk))
    for database in wanted["databases"]:
        rows.append((database["name"], database["plan"], price(database["name"], database["plan"]), 0.0))
        size = database["diskSizeGB"]
        disk = size * DATABASE_DISK_GB
        rows.append((f"{database['name']} disk", f"{size} GB", disk, disk))
    on = sum(row[2] for row in rows)
    paused = sum(row[3] for row in rows)
    return rows, on, paused, on * 24 / 730


def price_list(wanted: dict) -> str:
    rows, on, paused, day = costs(wanted)
    lines = [f"  {name:30} {size:12} {running:7.2f} USD a month" for name, size, running, _ in rows]
    lines += [
        f"  Running all month: about {on:.0f} USD. Switched on: about {day:.2f} USD a day.",
        f"  Paused: about {paused:.2f} USD a month, the disks. That a suspended database costs "
        "nothing else is assumed, not verified.",
    ]
    return "\n".join(lines)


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
        # Names of the parts that are there: what a failed run leaves switched on.
        self.standing: set[str] = set()
        # Names of the parts whose commands this run changed.
        self.changed: set[str] = set()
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
        if len(ours) > 1:
            raise demo.DemoError(
                f"There are two parts called {name} in {demo.RENDER_PROJECT}. Delete the one that "
                "is not the demo's in the Dashboard: none is chosen here."
            )
        if ours:
            self.standing.add(name)
        if found and not ours:
            raise demo.DemoError(
                f"{name} exists outside {demo.RENDER_PROJECT}: nothing is touched there."
            )
        return ours[0] if ours else None

    def ours(self, kind: str, name: str, made: dict) -> dict:
        """What Render says it made must be in our environment, or the run stops at once."""
        if made.get("environmentId") != self.environment:
            raise demo.DemoError(
                f"Render made the {kind} {name} outside our environment "
                f"(it says {made.get('environmentId')}). Delete it in the Dashboard."
            )
        self.render.ours.add(made["id"])
        self.standing.add(name)
        print(f"created {name}")
        return made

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
            found = self.ours("database", wanted["name"], found)
        if found.get("suspended") == "suspended":
            # Paused by `off`: it never becomes available by itself.
            self.call("POST", f"postgres/{found['id']}/resume")
        deadline = time.monotonic() + DEPLOY_SECONDS
        while self.call("GET", f"postgres/{found['id']}").get("status") != "available":
            if time.monotonic() > deadline:
                raise demo.DemoError("The database did not become available.")
            time.sleep(demo.PAUSE_SECONDS)
        connection = self.call("GET", f"postgres/{found['id']}/connection-info")
        address = urllib.parse.urlsplit(connection["internalConnectionString"])
        return address.netloc.rsplit("@", 1)[1]

    def service(self, service: dict) -> dict:
        name = service["name"]
        found = self.existing("services", name)
        if found is None:
            body = creation(service, self.project["owner"]["id"], self.environment, self.branch)
            found = self.ours("service", name, self.call("POST", "services", body)["service"])
        else:
            self.bring_commands_up_to_date(service, found)
        return found

    def bring_commands_up_to_date(self, wanted: dict, found: dict) -> None:
        """A part made by an earlier run keeps its commands until it is told the file's."""
        details = found.get("serviceDetails") or {}
        specific = details.get("envSpecificDetails") or {}
        changed: dict = {}
        if (specific.get("dockerCommand") or "") != wanted.get("dockerCommand", ""):
            changed["envSpecificDetails"] = {"dockerCommand": wanted.get("dockerCommand", "")}
        # Render reads the pre-deploy command beside the others, and takes it one level up.
        before = specific.get("preDeployCommand") or details.get("preDeployCommand") or ""
        if before != wanted.get("preDeployCommand", ""):
            changed["preDeployCommand"] = wanted.get("preDeployCommand", "")
        if changed:
            self.call("PATCH", f"services/{found['id']}", {"serviceDetails": changed})
            self.changed.add(wanted["name"])
            print(f"command of {wanted['name']} brought up to date")

    def by_price(self) -> list[dict]:
        """Cheapest first, one that builds nothing before the others: a wrong name costs least."""
        return sorted(
            self.wanted["services"], key=lambda s: (PRICES.get(s["plan"], 1e9), "image" not in s)
        )

    def deploy(self, services: dict[str, dict], name: str) -> None:
        item = services[name]
        if item.get("suspended") == "suspended":
            self.render.act(f"services/{item['id']}", "resume")
        path = f"services/{item['id']}/deploys"
        before = self.newest_deploy(path)
        started = self.call("POST", path, {})
        deadline = time.monotonic() + DEPLOY_SECONDS
        # "Accepted" comes without a body: follow the deploy that appears in the list.
        while not (started and started.get("id")):
            newest = self.newest_deploy(path)
            if newest and newest != before:
                started = {"id": newest}
            elif time.monotonic() > deadline:
                raise demo.DemoError(f"{name}: no deploy appeared. See the Dashboard.")
            else:
                time.sleep(demo.PAUSE_SECONDS)
        while True:
            status = self.call("GET", f"{path}/{started['id']}").get("status", "")
            if status == "live":
                print(f"live    {name}")
                return
            failed = status.endswith("failed") or status in ("canceled", "deactivated")
            if failed or time.monotonic() > deadline:
                raise demo.DemoError(f"{name}: deploy {status or 'timed out'}. See its log.")
            time.sleep(demo.PAUSE_SECONDS)

    def newest_deploy(self, path: str) -> str | None:
        found = self.call("GET", f"{path}?limit=1")
        return found[0]["deploy"]["id"] if found else None

    def refuse_to_lose_the_passwords(self) -> None:
        [database] = self.wanted["databases"]
        there = [s["name"] for s in self.wanted["services"] if self.existing("services", s["name"])]
        if self.existing("postgres", database["name"]):
            there.append(database["name"])
        if there:
            raise demo.DemoError(
                f"The demo is there ({', '.join(there[:3])}...), and {demo.state_file()} holds no "
                "passwords. New ones would not fit its data. Bring back your copy of the file, or "
                "delete the demo's parts in the Dashboard and start afresh."
            )

    def probe(self, url: str) -> bool:
        return demo.answers(url, {})

    def wait_until_answering(self, label: str, url: str) -> None:
        """Three good answers in a row: one alone may come from the only part of the edge
        that knows of the new deploy."""
        deadline = time.monotonic() + ANSWER_SECONDS
        good = 0
        while good < ANSWERS_IN_A_ROW:
            if self.probe(url):
                good += 1
            elif time.monotonic() > deadline:
                raise demo.DemoError(
                    f"{label} is live, but {url} does not answer 200 after "
                    f"{ANSWER_SECONDS // 60} minutes. Look at its log, then go on with --from."
                )
            else:
                good = 0
            if good < ANSWERS_IN_A_ROW:
                self.rest()

    def rest(self) -> None:
        time.sleep(demo.PAUSE_SECONDS)

    def run(self, rebuild: bool = False, start: str = STEPS[0]) -> None:
        def due(step: str) -> bool:
            return STEPS.index(step) >= STEPS.index(start)

        state = demo.load_state()
        if start != STEPS[0] and not state.get("secrets"):
            raise demo.DemoError("--from goes on with a run that stopped: there is no state file.")
        if not state.get("secrets"):
            self.refuse_to_lose_the_passwords()
        kept = make_secrets(state.get("secrets", {}))
        state["secrets"] = kept
        # Kept before anything is made with them.
        demo.save_state(state)

        # Looked at before anything is made or changed: a name that is there twice stops the run.
        missing = [s["name"] for s in self.wanted["services"]
                   if self.existing("services", s["name"]) is None]  # fmt: skip
        for database in self.wanted["databases"]:
            if self.existing("postgres", database["name"]) is None:
                missing.append(database["name"])
        if start != STEPS[0] and missing:
            raise demo.DemoError(
                f"--from goes on with a demo that is there; {', '.join(missing)} is not. "
                "Run without --from."
            )

        ordered = self.by_price()
        # The first thing made is the cheapest one; the database follows it.
        services = {ordered[0]["name"]: self.service(ordered[0])}
        database = self.database()
        services |= {s["name"]: self.service(s) for s in ordered[1:]}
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
        demo.save_state(state)

        def deploy(step: str, *names: str) -> None:
            for name in names:
                # A part whose command was just changed runs the old one until it is deployed.
                if due(step) or name in self.changed:
                    self.deploy(services, name)

        deploy("stores", "pm-demo-valkey", "pm-demo-session-valkey", "pm-demo-admin")
        if due("database"):
            if rebuild:
                with demo.stopped(self.render):
                    self.render.database_job("drop-data")
            self.render.database_job("create")
            self.render.database_job("roles", {name: kept[name] for name in ROLE_PASSWORDS})
            print("databases and logins are there")
        # The API's pre-deploy command migrates.
        deploy("api", "pm-demo-api")
        if due("seed"):
            issuer = f"{urls['pm-demo-auth']}/realms/pm-demo"
            self.render.database_job("seed", {"DEMO_ISSUER": issuer})
            self.render.job("pm-demo-api", "node dist/demo-host/seed-records.js")
            print("seeded")
        deploy("signin", "pm-demo-keycloak", "pm-demo-auth", "pm-demo-files")
        if due("storage"):
            files = urls["pm-demo-files"]
            self.wait_until_answering("The file store", f"{files}/minio/health/live")
            self.storage(files, kept)
        deploy("apps", "pm-demo-renderer", "pm-demo-worker", "pm-demo-web")
        self.wait_until_answering("The web app", f"{urls['pm-demo-web']}/healthz")

        self.finished(urls["pm-demo-web"])

    def only(self, names: list[str]) -> None:
        """Deploys these parts at the newest commit of the branch: no job, no variable, no
        password, and nothing else is touched."""
        unknown = [name for name in names if name not in self.declared]
        if unknown:
            raise demo.DemoError(f"Not a part of the demo: {', '.join(unknown)}.")
        services = {}
        for name in names:
            found = self.existing("services", name)
            if found is None:
                raise demo.DemoError(f"{name} is not there: run without --only.")
            services[name] = found
        for name in names:
            self.deploy(services, name)
            if name in PUBLIC_PATHS:
                part, path = PUBLIC_PATHS[name]
                found = services.get(part) or self.existing("services", part)
                url = found["serviceDetails"]["url"].rstrip("/") + path
                self.wait_until_answering(name, url)
        print(f"deployed {', '.join(names)}")

    def finished(self, web: str) -> None:
        print(f"\nThe demo is up: {web}")
        print(f"Passwords and the key of the private link are in {demo.state_file()}.")
        print(f"Copy {demo.state_file()} into a password manager now. It is the only copy of the "
              "passwords, and the files of a cloud machine go with the machine.")  # fmt: skip
        print("Next: demo.py check, demo.py data, demo.py save. Schedule demo.py off.")

    def left_on(self) -> str:
        """What a run that stopped leaves on, what it costs, and how to switch it off."""
        if not self.standing:
            return ""
        wanted = {
            kind: [part for part in self.wanted[kind] if part["name"] in self.standing]
            for kind in ("services", "databases")
        }
        *_, day = costs(wanted)
        return (
            f"Still there, on and billed: {', '.join(sorted(self.standing))}.\n"
            f"That is about {day:.2f} USD a day. Switch it off: python3 scripts/demo/demo.py off"
        )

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
                    "environmentId": body["environmentId"],
                    "suspended": "not_suspended",
                    "serviceDetails": {
                        "url": f"https://{body['name']}.onrender.com",
                        **{key: value for key, value in body["serviceDetails"].items()
                           if key in ("envSpecificDetails", "preDeployCommand")},
                    }}  # fmt: skip
            self.made[body["name"]] = item
            return {"service": item}
        if route == "postgres":
            item = {"id": "<database>", "name": body["name"], "suspended": "not_suspended",
                    "environmentId": body["environmentId"]}  # fmt: skip
            self.made[body["name"]] = item
            return item
        if method == "PATCH":
            item = next(i for i in self.made.values() if route == f"services/{i['id']}")
            for key, value in body["serviceDetails"].items():
                item["serviceDetails"][key] = value
            return item
        if route.endswith("/connection-info"):
            return {"internalConnectionString": "postgresql://owner:x@<database-host>/pm_demo"}
        if route.endswith("/deploys") and method == "GET":
            return []
        return {"id": "<id>", "status": "succeeded" if "/jobs" in route else
                "available" if route.startswith("postgres/") else "live"}  # fmt: skip

    def probe(self, url: str) -> bool:
        print(f"  GET    {url}")
        return True

    def rest(self) -> None:
        """A plan has nothing to wait for."""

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
    saved, real_save = os.environ.get("DEMO_STATE_FILE"), demo.save_state
    os.environ["DEMO_STATE_FILE"] = os.devnull + ".none"
    demo.save_state = lambda state: None
    run = Plan(branch)
    try:
        run.run(rebuild)
    finally:
        demo.request = run.real
        demo.save_state = real_save
        if saved is None:
            del os.environ["DEMO_STATE_FILE"]
        else:
            os.environ["DEMO_STATE_FILE"] = saved


def main(argv: list[str]) -> int:
    wanted_words = {"--plan", "--yes", "--rebuild-data"}
    argv, start = list(argv), STEPS[0]
    only: list[str] = []
    if "--only" in argv:
        at = argv.index("--only")
        only = [n for n in (argv[at + 1] if at + 1 < len(argv) else "").split(",") if n]
        del argv[at : at + 2]
        if argv or not only:
            print("--only takes part names, comma-separated, and nothing else.", file=sys.stderr)
            return 2
    if "--from" in argv:
        at = argv.index("--from")
        start = argv[at + 1] if at + 1 < len(argv) else ""
        del argv[at : at + 2]
        if start not in STEPS or "--plan" in argv or "--rebuild-data" in argv:
            print(f"--from takes one of: {', '.join(STEPS)}; not with --plan or --rebuild-data.",
                  file=sys.stderr)  # fmt: skip
            return 2
    if set(argv) - wanted_words or len(argv) != len(set(argv)):
        print(__doc__, file=sys.stderr)
        return 2
    branch = os.environ.get("DEMO_BRANCH", BRANCH)
    rebuild = "--rebuild-data" in argv
    run = None
    try:
        if only:
            os.environ.setdefault("RENDER_API_KEY", "not-used")
            with demo.locked():
                run = Up(branch)
                run.only(only)
        elif "--plan" in argv:
            print(price_list(blueprint()))
            plan(branch, rebuild)
        elif "--yes" not in argv:
            _, on, paused, day = costs(blueprint())
            print(price_list(blueprint()))
            print(f"\nThis makes parts that cost about {on:.0f} USD a month while running, {day:.2f} "
                  f"a day, {paused:.2f} paused. Nothing was called. To go on: add --yes.")  # fmt: skip
            return 2
        else:
            with demo.locked():
                run = Up(branch)
                run.run(rebuild, start)
    except BaseException as error:
        left = run.left_on() if run else ""
        if isinstance(error, demo.DemoError):
            print(f"render_up: {error}", file=sys.stderr)
        if left:
            print(left, file=sys.stderr)
        if not isinstance(error, demo.DemoError):
            raise
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
