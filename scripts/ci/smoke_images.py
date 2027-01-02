#!/usr/bin/env python3
"""Start the images we ship, the way a deployment does, and check that they work.

What it does, in order:
  0. Every image must declare a non-root user. Step 4 overrides the user, so it
     alone would let an image that runs as root pass.
  1. PostgreSQL and Valkey from the image pins in infra/docker/docker-compose.yml.
  2. A non-superuser database owner (as on Neon), then the REAL role scripts
     infra/neon/*.sql, run twice because the runbook says re-running rotates passwords.
  3. `node migrate.mjs` from the API image, as the schema owner. The relay and the worker
     then start from the same image, each with its own login, become ready and stop
     cleanly on SIGTERM. With a test consumer mounted, an event goes through both.
  4. The API image must refuse the owner's login and one that only inherits it. Then the API and web images as an arbitrary non-root uid with a read-only root
     filesystem, then HTTP checks through the web edge.
  5. Keycloak behind the auth edge: the public discovery document answers and the
     admin paths do not.

Run it locally after building the images:
    APP_COMMIT=$(git rev-parse HEAD) docker buildx bake -f scripts/ci/docker-bake.hcl --load
    python3 scripts/ci/smoke_images.py

Every password is generated per run and passed through the environment, never on a
command line. Containers and the network carry a unique prefix, and only those are
removed. On failure the logs of every container this run started are printed.

Exit status: 0 all checks passed, 1 a check or a step failed.

Standard library only.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
COMPOSE_FILE = ROOT / "infra" / "docker" / "docker-compose.yml"
NEON_DIR = ROOT / "infra" / "neon"
# A consumer for the shipped relay and worker that depends on no product module.
SMOKE_CONSUMER = ROOT / "scripts" / "ci" / "smoke_consumer.mjs"
# A scan with large Arabic lettering, and what reads it inside the API image.
ARABIC_SCAN = ROOT / "apps" / "api" / "test" / "fixtures" / "large-arabic-scan.pdf"
ARABIC_SCAN_CHECK = ROOT / "scripts" / "ci" / "smoke_arabic_scan.mjs"
ARABIC_SCAN_READ = "arabic scan read"

# Any non-root uid in group 0: what OpenShift does, and no image may depend on a named user.
ARBITRARY_USER = "23456:0"
HARDENED = (
    "--user",
    ARBITRARY_USER,
    "--read-only",
    "--tmpfs",
    "/tmp:mode=1777",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
)
DB_OWNER = "neondb_owner"
# What the API says when it refuses a login: by name (app-config.ts) and by catalog (runtime-role.ts).
OWNER_LOGIN_REFUSAL = "must not use the migration owner role"
CATALOG_REFUSAL = "Refusing to serve: the database login"
SMOKE_CLIENT = "smoke"
COMMIT = re.compile(r"[0-9a-f]{7,40}")
MISSING_ASSET = "/assets/does-not-exist-0000.js"
DISCOVERY = "/realms/pm-demo/.well-known/openid-configuration"
# The public address of the Keycloak container this run starts (its KC_HOSTNAME and realm).
ISSUER = "https://auth.smoke.invalid/realms/pm-demo"
# No proxy: every request goes to a port on this machine.
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class SmokeError(Exception):
    """A step or a check failed."""


def log(message: str) -> None:
    print(f"smoke: {message}", flush=True)


def docker(
    *args: str,
    env: dict[str, str] | None = None,
    stdin: str | None = None,
    check: bool = True,
) -> str:
    """Run a docker command and return stdout followed by stderr. `env` adds variables for `-e NAME`."""
    result = subprocess.run(
        ["docker", *args],
        input=stdin,
        capture_output=True,
        text=True,
        env={**os.environ, **(env or {})},
    )
    output = result.stdout + result.stderr
    if check and result.returncode != 0:
        raise SmokeError(
            f"`docker {' '.join(args[:3])} ...` exited {result.returncode}:\n{output.strip()}"
        )
    return output


def env_flags(env: dict[str, str]) -> list[str]:
    """`-e NAME` for each variable, so that values stay out of the process list."""
    return [flag for name in env for flag in ("-e", name)]


def compose_images(compose_json: str, services: tuple[str, ...]) -> dict[str, str]:
    """Image reference of each service, from `docker compose config --format json`."""
    config = json.loads(compose_json)
    missing = [
        s for s in services if not config.get("services", {}).get(s, {}).get("image")
    ]
    if missing:
        raise SmokeError(
            f"no image for service(s) {', '.join(missing)} in {COMPOSE_FILE}"
        )
    return {s: config["services"][s]["image"] for s in services}


def first_asset(shell_html: str) -> str:
    """The first hashed build asset the app shell loads."""
    match = re.search(r'(?:src|href)="(/assets/[^"]+)"', shell_html)
    if not match:
        raise SmokeError("the app shell references no /assets/ file")
    return match.group(1)


def wait_until(
    what: str,
    probe: Callable[[], bool],
    timeout: float,
    alive: Callable[[], None] | None = None,
) -> None:
    started = time.monotonic()
    while True:
        if probe():
            log(f"ready: {what} ({time.monotonic() - started:.0f}s)")
            return
        if alive:
            alive()
        if time.monotonic() - started > timeout:
            raise SmokeError(f"timed out after {timeout:.0f}s waiting for {what}")
        time.sleep(1)


def http_get(url: str) -> tuple[int, dict[str, str], str]:
    """(status, lower-cased headers, body). A connection failure is status 0."""
    try:
        with OPENER.open(url, timeout=10) as response:
            status, headers, body = response.status, response.headers, response.read()
    except urllib.error.HTTPError as error:
        status, headers, body = error.code, error.headers, error.read()
    except OSError as error:
        return 0, {}, str(error)
    return (
        status,
        {k.lower(): v for k, v in headers.items()},
        body.decode("utf-8", "replace"),
    )


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: object) -> None:
        return None


def redirect_of(url: str) -> tuple[int, str]:
    """(status, `Location`) of one GET, without following the redirect."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect)
    try:
        with opener.open(url, timeout=10) as response:
            return response.status, response.headers.get("location", "")
    except urllib.error.HTTPError as error:
        return error.code, error.headers.get("location", "")
    except OSError:
        return 0, ""


def check_login_redirect(base: str, failures: list[str]) -> None:
    status, location = redirect_of(base + "/api/auth/login")
    target = urllib.parse.urlsplit(location)
    query = urllib.parse.parse_qs(target.query)
    ok = (
        status == 302
        and location.startswith(f"{ISSUER}/protocol/openid-connect/auth?")
        and all(query.get(name) for name in ("state", "nonce", "code_challenge"))
        and query.get("code_challenge_method") == ["S256"]
    )
    # Only the address and the parameter names: the values belong to one sign-in.
    check(
        failures,
        "GET /api/auth/login redirects to the issuer with state, nonce and PKCE",
        ok,
        f"{status} {target.scheme}://{target.netloc}{target.path} {sorted(query)}",
    )


def check(failures: list[str], name: str, ok: bool, detail: str) -> None:
    log(f"{'PASS' if ok else 'FAIL'}: {name}")
    if not ok:
        failures.append(f"{name}: {detail[:500]}")


def is_root_user(user: str) -> bool:
    """True when an image's `USER` (`name|uid[:group]`, empty if unset) means root."""
    uid = user.strip().split(":")[0]
    return uid in ("", "root") or (uid.isdigit() and int(uid) == 0)


def check_image_users(images: argparse.Namespace, failures: list[str]) -> None:
    for image in (
        images.api_image,
        images.web_image,
        images.edge_image,
        images.keycloak_image,
    ):
        user = docker("image", "inspect", "--format", "{{.Config.User}}", image).strip()
        check(
            failures,
            f"{image} declares a non-root user",
            not is_root_user(user),
            f"USER is {user!r}",
        )


def check_arabic_scan(image: str, failures: list[str]) -> None:
    """The shipped Tesseract must read Arabic: a newer base image could lose it without an error."""
    output = docker(
        "run",
        "--rm",
        *HARDENED,
        "--network",
        "none",
        "--volume",
        f"{ARABIC_SCAN_CHECK}:/smoke/check.mjs:ro",
        "--volume",
        f"{ARABIC_SCAN}:/smoke/scan.pdf:ro",
        image,
        "node",
        "/smoke/check.mjs",
        check=False,
    )
    check(
        failures,
        f"{image} reads an Arabic scan",
        ARABIC_SCAN_READ in output,
        output.strip(),
    )


def check_app(base: str, failures: list[str]) -> None:
    for path, expected in (
        ("/api/health", {"status": "ok"}),
        ("/api/ready", {"status": "ready", "checks": {"database": "up"}}),
        # Answers only when the browser-session module is mounted and reaches its store.
        ("/api/auth/session", {"authenticated": False}),
    ):
        status, _, body = http_get(base + path)
        try:
            payload = json.loads(body)
        except ValueError:
            payload = None
        matches = isinstance(payload, dict) and all(
            payload.get(k) == v for k, v in expected.items()
        )
        check(
            failures,
            f"GET {path} is 200 {expected}",
            status == 200 and matches,
            f"{status} {body}",
        )

    shell = ""
    for path in ("/", "/projects/deep-link"):
        status, headers, body = http_get(base + path)
        ok = (
            status == 200
            and headers.get("content-type", "").startswith("text/html")
            and 'id="root"' in body
        )
        check(failures, f"GET {path} serves the app shell", ok, f"{status} {body}")
        shell = shell or (body if ok else "")

    if shell:
        asset = first_asset(shell)
        status, _, body = http_get(base + asset)
        check(
            failures, f"GET {asset} is 200", status == 200 and bool(body), f"{status}"
        )

    status, headers, body = http_get(base + MISSING_ASSET)
    check(
        failures,
        "a missing /assets file is 404",
        status == 404,
        f"got {status} {headers.get('content-type')} cache-control={headers.get('cache-control')}",
    )


def build_facts(image: str) -> dict[str, str]:
    """The release and commit baked into an image, as the API's log lines must report them."""
    env = json.loads(docker("image", "inspect", "--format", "{{json .Config.Env}}", image))
    baked = dict(entry.split("=", 1) for entry in env)
    return {"version": baked.get("APP_VERSION", ""), "commit": baked.get("APP_COMMIT", "")}


def log_lines(text: str) -> list[dict]:
    """The JSON log lines of a container; anything else it printed is left out."""
    lines = []
    for raw in text.splitlines():
        try:
            line = json.loads(raw)
        except ValueError:
            continue
        if isinstance(line, dict):
            lines.append(line)
    return lines


def check_identity(image: str, logs: str, service: str, failures: list[str]) -> None:
    facts = build_facts(image)
    check(
        failures,
        f"the {service} image carries a version and a commit",
        bool(facts["version"]) and bool(COMMIT.fullmatch(facts["commit"])),
        f"{facts}",
    )
    expected = {"service": service, "client": SMOKE_CLIENT, **facts}
    lines = log_lines(logs)
    wrong = [
        line for line in lines if any(line.get(k) != v for k, v in expected.items())
    ]
    check(
        failures,
        f"every {service} log line carries {expected}",
        bool(lines) and not wrong,
        f"{len(lines)} lines, first wrong: {wrong[:1]}",
    )


def check_auth(base: str, failures: list[str]) -> None:
    # Keycloak can report healthy while it still imports the realm and answers 503, so wait for the document.
    last: list[tuple[int, str]] = []

    def discovery() -> bool:
        status, _, body = http_get(base + DISCOVERY)
        last[:] = [(status, body)]
        return status == 200 and '"issuer"' in body

    try:
        wait_until("the pm-demo discovery document through the auth edge", discovery, 180)
    except SmokeError:
        check(failures, "auth edge serves the pm-demo discovery document", False, "%s %s" % last[0])
    else:
        check(failures, "auth edge serves the pm-demo discovery document", True, "")
    for path in ("/admin/master/console/", "/realms/master", "/metrics", "/health/ready"):
        status, _, body = http_get(base + path)
        check(failures, f"auth edge answers 404 for {path}", status == 404, f"{status} {body}")


class Stack:
    """The containers and network of one run."""

    def __init__(self) -> None:
        self.prefix = f"pm-smoke-{os.getpid()}-{secrets.token_hex(3)}"
        self.containers: list[str] = []
        docker("network", "create", self.prefix)

    def run(
        self,
        alias: str,
        image: str,
        *command: str,
        env: dict[str, str] | None = None,
        options: tuple[str, ...] = (),
    ) -> str:
        name = f"{self.prefix}-{alias}"
        self.containers.append(name)
        env = env or {}
        docker(
            "run",
            "--detach",
            "--name",
            name,
            "--network",
            self.prefix,
            "--network-alias",
            alias,
            *env_flags(env),
            *options,
            image,
            *command,
            env=env,
        )
        return name

    def state(self, name: str, template: str) -> str:
        return docker("inspect", "--format", template, name).strip()

    def assert_running(self, name: str) -> None:
        if self.state(name, "{{.State.Running}}") != "true":
            raise SmokeError(
                f"{name} stopped (exit {self.state(name, '{{.State.ExitCode}}')})"
            )

    def wait_healthy(self, name: str, timeout: float) -> None:
        """Wait for the image's own HEALTHCHECK, so that the check itself is tested too."""
        wait_until(
            f"{name} healthy",
            lambda: self.state(name, "{{.State.Health.Status}}") == "healthy",
            timeout,
            lambda: self.assert_running(name),
        )

    def base_url(self, name: str, port: int) -> str:
        published = docker("port", name, f"{port}/tcp").strip().splitlines()[0]
        return f"http://{published}"

    def dump_logs(self) -> None:
        for name in self.containers:
            print(f"\n===== logs: {name} (last 150 lines) =====", flush=True)
            print(docker("logs", "--tail", "150", name, check=False), flush=True)

    def remove(self) -> None:
        for name in self.containers:
            docker("rm", "--force", "--volumes", name, check=False)
        docker("network", "rm", self.prefix, check=False)


def psql(
    postgres: str,
    user: str,
    password: str,
    database: str,
    sql: str,
    env: dict[str, str] | None = None,
) -> str:
    env = {**(env or {}), "PGPASSWORD": password}
    return docker(
        "exec",
        "--interactive",
        *env_flags(env),
        postgres,
        "psql",
        "--no-psqlrc",
        "-v",
        "ON_ERROR_STOP=1",
        "-h",
        "127.0.0.1",
        "-U",
        user,
        "-d",
        database,
        "-f",
        "-",
        env=env,
        stdin=sql,
    )


def run_role_script(
    postgres: str, owner_password: str, database: str, script: str, env: dict[str, str]
) -> None:
    sql = (NEON_DIR / script).read_text(encoding="utf-8")
    for attempt in ("first run", "re-run"):
        output = psql(postgres, DB_OWNER, owner_password, database, sql, env)
        # A missing variable makes the script `\quit` with status 0, so require its closing line.
        if "OK:" not in output:
            raise SmokeError(
                f"infra/neon/{script} ({attempt}) did not reach its final check:\n{output.strip()}"
            )
        log(f"PASS: infra/neon/{script} ({attempt})")


# Ports of /healthz and /readyz, the defaults of apps/api/src/config/process-config.ts.
RELAY_HEALTH_PORT = 3001
WORKER_HEALTH_PORT = 3002
# A throwaway signing pair for one run, made by the Node that ships in the image.
KEY_PAIR_SCRIPT = (
    "const {generateKeyPairSync}=require('node:crypto');"
    "const k=generateKeyPairSync('ed25519');"
    "const b=(key,type)=>key.export({format:'der',type}).toString('base64');"
    "console.log(JSON.stringify([b(k.privateKey,'pkcs8'),b(k.publicKey,'spki')]))"
)


def process_command(entrypoint: str) -> tuple[str, ...]:
    """The command of one background process, with its telemetry registration (as in the chart)."""
    return (
        "node",
        "--import",
        f"./dist/platform/telemetry/register-{entrypoint}.js",
        f"dist/{entrypoint}.js",
    )


# Events of a real contract, inserted past row security by the database superuser.
TENANT_ID = "0b6f9f3e-5d0a-4a43-9c47-1f7a3c2d9e10"
PUBLISHED_EVENT_ID = "1c7a0a4f-6e1b-4b54-8d58-2a8b4d3eaf21"
CONSUMED_EVENT_ID = "2d8b1b50-7f2c-4c65-9e69-3b9c5e4fb032"
TENANT_SQL = f"INSERT INTO tenants (id, name) VALUES ('{TENANT_ID}', 'Smoke tenant');"


def outbox_event_sql(event_id: str) -> str:
    return f"""
INSERT INTO outbox_event (id, tenant_id, event_type, aggregate_type, aggregate_id,
    aggregate_version, payload, actor_type, occurred_at, correlation_id)
VALUES ('{event_id}', '{TENANT_ID}', 'workflow.closed.v1', 'workflow_instance',
    '{event_id}', 1, jsonb_build_object(
        'workflow_instance_id', '{event_id}',
        'record_ref', jsonb_build_object('type', 'submittal', 'id', '{event_id}'),
        'template_key', '02.submittal_review', 'outcome', 'approved', 'closed_by', 'user',
        'cycle', 1),
    'system', now(), 'smoke');
"""


def outbox_state_sql(event_id: str) -> str:
    return f"""
SELECT CASE WHEN quarantined_at IS NOT NULL THEN 'RELAY_QUARANTINED'
    WHEN published_at IS NOT NULL THEN 'RELAY_PUBLISHED' ELSE 'RELAY_PENDING' END
FROM outbox_event WHERE id = '{event_id}';
"""


# The worker writes this row in the transaction of the delivery.
CONSUMED_SQL = f"""
SELECT 'WORKER_CONSUMED' FROM inbox_event
WHERE consumer = 'smoke.consumer' AND event_id = '{CONSUMED_EVENT_ID}' AND outcome = 'applied';
"""


def check_relay_publishes(
    postgres: str, superuser_password: str, alive: Callable[[], None]
) -> None:
    """The shipped relay takes an event out of the outbox, with its own login and grants.

    A ready relay is not proof of this.
    """

    def query(sql: str) -> str:
        return psql(postgres, "postgres", superuser_password, "app", sql)

    query(TENANT_SQL + outbox_event_sql(PUBLISHED_EVENT_ID))
    wait_until(
        "the relay to publish an outbox event",
        lambda: "RELAY_PUBLISHED" in query(outbox_state_sql(PUBLISHED_EVENT_ID)),
        60,
        alive,
    )


def check_event_is_consumed(
    postgres: str, superuser_password: str, alive: Callable[[], None]
) -> None:
    """An event reaches a consumer: published by the relay, handled by the worker."""

    def query(sql: str) -> str:
        return psql(postgres, "postgres", superuser_password, "app", sql)

    query(outbox_event_sql(CONSUMED_EVENT_ID))
    wait_until(
        "the worker to consume a relayed event",
        lambda: "WORKER_CONSUMED" in query(CONSUMED_SQL),
        60,
        alive,
    )


# The release gate of ADR-0013 D5: the command ships in the image and reads with its own logins.
REPUBLISH_DRY_RUN = (
    "node",
    "dist/processes/republish.js",
    "--consumer=notifications.planner",
    "--since=2020-01-01T00:00:00Z",
)


def check_timer_job(stack: Stack, name: str, failures: list[str]) -> None:
    """The worker's timer job ran, which it does only after listing due timers as pm_timer."""

    def ran() -> bool:
        return any(
            line.get("job") == "workflow.timer-sweep" and line.get("outcome") == "succeeded"
            for line in log_lines(docker("logs", name))
        )

    wait_until("the worker's timer job to run", ran, 90, lambda: stack.assert_running(name))
    check(failures, "the worker fires workflow timers with its own login", ran(), "no run")


def check_republish_dry_run(
    stack: Stack, image: str, env: dict[str, str], failures: list[str]
) -> None:
    """The republish command runs from the shipped image and, without --execute, only counts."""
    name = stack.run("republish", image, *REPUBLISH_DRY_RUN, env=env, options=HARDENED)
    exit_code = docker("wait", name).strip()
    output = docker("logs", name)
    check(
        failures,
        "the republish command of the shipped image does a dry run",
        exit_code == "0" and "dry run: nothing was sent" in output,
        f"exit {exit_code}: {output[-500:]}",
    )
    check_identity(image, output, "republish", failures)


def check_event_processes(
    stack: Stack, image: str, postgres: str, password: dict[str, str], failures: list[str]
) -> None:
    """Relay and worker start from the API image, pass an event on, and exit 0 on SIGTERM."""
    private_key, public_key = json.loads(
        docker("run", "--rm", image, "node", "-e", KEY_PAIR_SCRIPT).strip()
    )
    common = {
        "NODE_ENV": "production",
        "DEPLOYMENT_PROFILE": "demo",
        "CLIENT_NAME": SMOKE_CLIENT,
        "VALKEY_URL": "redis://valkey:6379",
    }
    processes = {
        "relay": (
            RELAY_HEALTH_PORT,
            {
                "EVENTS_RELAY_DATABASE_URL": f"postgres://pm_relay:{password['relay']}@postgres:5432/app",
                "EVENTS_SIGNING_KEY_ID": "smoke",
                "EVENTS_SIGNING_PRIVATE_KEY": private_key,
            },
        ),
        "worker": (
            WORKER_HEALTH_PORT,
            {
                "DATABASE_URL": f"postgres://pm_app:{password['app']}@postgres:5432/app",
                "WORKFLOW_TIMER_DATABASE_URL": (
                    f"postgres://pm_timer:{password['timer']}@postgres:5432/app"
                ),
                "AUDIT_VERIFY_DATABASE_URL": (
                    f"postgres://pm_auditor:{password['auditor']}@postgres:5432/app"
                ),
                "EVENTS_VERIFY_PUBLIC_KEYS": f"smoke:{public_key}",
                # The worker's recurring jobs need a store; nothing listens at this one, so the
                # orphan sweep fails and the worker must carry on.
                "S3_ENDPOINT": "http://storage.invalid:9000",
                "S3_REGION": "smoke",
                "S3_BUCKET": "smoke",
                "S3_ACCESS_KEY_ID": "smoke-sweep",
                "S3_SECRET_ACCESS_KEY": password["s3"],
                # The document jobs have an identity of their own; none is asked for here.
                "S3_DOCUMENT_ACCESS_KEY_ID": "smoke-documents",
                "S3_DOCUMENT_SECRET_ACCESS_KEY": password["s3_documents"],
            },
        ),
    }

    def start(
        alias: str, entrypoint: str, command: tuple[str, ...], *options: str
    ) -> tuple[str, str]:
        port, env = processes[entrypoint]
        name = stack.run(
            alias,
            image,
            *command,
            env={**common, **env},
            options=(*HARDENED, "--publish", f"127.0.0.1::{port}", *options),
        )
        url = stack.base_url(name, port)
        wait_until(
            f"{alias} ready",
            lambda: http_get(f"{url}/readyz")[0] == 200,
            60,
            lambda: stack.assert_running(name),
        )
        return alias, name

    def stop(started: tuple[str, str]) -> None:
        alias, name = started
        docker("stop", "--time", "30", name)
        exit_code = stack.state(name, "{{.State.ExitCode}}")
        check(
            failures,
            f"the {alias} is ready and exits 0 on SIGTERM",
            exit_code == "0",
            f"exit {exit_code}",
        )

    # As shipped, each with the command of the chart.
    for entrypoint in processes:
        running = start(entrypoint, entrypoint, process_command(entrypoint))
        if entrypoint == "relay":
            check_relay_publishes(
                postgres,
                password["superuser"],
                lambda: stack.assert_running(running[1]),
            )
        else:
            check_timer_job(stack, running[1], failures)
        stop(running)
        check_identity(image, docker("logs", running[1]), entrypoint, failures)

    check_republish_dry_run(
        stack,
        image,
        {
            **common,
            **processes["relay"][1],
            "DATABASE_URL": processes["worker"][1]["DATABASE_URL"],
        },
        failures,
    )

    # The same code with one consumer, so that an event has somewhere to go.
    consuming = [
        start(
            f"consuming-{entrypoint}",
            entrypoint,
            (
                *process_command(entrypoint)[:-1],
                "smoke/consumer.mjs",
                entrypoint,
            ),
            "--volume",
            f"{SMOKE_CONSUMER}:/app/smoke/consumer.mjs:ro",
        )
        for entrypoint in processes
    ]

    def both_running() -> None:
        for _, name in consuming:
            stack.assert_running(name)

    check_event_is_consumed(postgres, password["superuser"], both_running)
    for running in consuming:
        stop(running)


def check_login_is_refused(
    stack: Stack,
    alias: str,
    image: str,
    env: dict[str, str],
    refusal: str,
    failures: list[str],
) -> None:
    """The shipped API must exit, naming `refusal`, instead of serving with this login."""
    name = stack.run(alias, image, env=env, options=HARDENED)
    wait_until(
        f"{alias} to exit",
        lambda: stack.state(name, "{{.State.Running}}") != "true",
        60,
    )
    exit_code = stack.state(name, "{{.State.ExitCode}}")
    output = docker("logs", name)
    check(
        failures,
        f"{alias}: the API refuses this database login",
        exit_code != "0" and refusal in output,
        f"exit {exit_code}: {output.strip()[-400:]}",
    )


def smoke(stack: Stack, images: argparse.Namespace) -> list[str]:
    failures: list[str] = []
    check_image_users(images, failures)
    check_arabic_scan(images.api_image, failures)
    pins = compose_images(
        docker("compose", "-f", str(COMPOSE_FILE), "config", "--format", "json"),
        ("postgres", "valkey"),
    )
    names = (
        "superuser",
        "owner",
        "migrator",
        "app",
        "relay",
        "sweeper",
        "timer",
        "auditor",
        "keycloak_db",
        "keycloak_admin",
        "demo_user",
        "s3",
        "s3_upload",
        "s3_documents",
        "reporting",
        "oidc_client",
        "ip_pepper",
    )
    password = {name: secrets.token_hex(24) for name in names}

    postgres = stack.run(
        "postgres", pins["postgres"], env={"POSTGRES_PASSWORD": password["superuser"]}
    )
    valkey = stack.run(
        "valkey",
        pins["valkey"],
        "valkey-server",
        "--maxmemory",
        "256mb",
        "--maxmemory-policy",
        "noeviction",
    )
    # Sessions get their own instance, as in a deployment (ADR-0011).
    session_valkey = stack.run(
        "session-valkey", pins["valkey"], "valkey-server", "--maxmemory-policy", "noeviction"
    )
    # TCP on purpose: the image's init phase listens on the socket only.
    wait_until(
        "postgres",
        lambda: "accepting"
        in docker("exec", postgres, "pg_isready", "-h", "127.0.0.1", "-U", "postgres", check=False),
        90,
        lambda: stack.assert_running(postgres),
    )
    for name, container in (("valkey", valkey), ("session-valkey", session_valkey)):
        wait_until(
            name,
            lambda container=container: "PONG"
            in docker("exec", container, "valkey-cli", "ping", check=False),
            30,
        )

    # Like the Neon project owner: may create roles and databases, is NOT a superuser.
    psql(
        postgres,
        "postgres",
        password["superuser"],
        "postgres",
        f"CREATE ROLE {DB_OWNER} LOGIN CREATEROLE CREATEDB PASSWORD '{password['owner']}';\n"
        f"CREATE DATABASE app OWNER {DB_OWNER};\n"
        f"CREATE DATABASE keycloak OWNER {DB_OWNER};\n",
    )
    run_role_script(
        postgres,
        password["owner"],
        "app",
        "01-app-roles.sql",
        {
            "PM_MIGRATOR_PASSWORD": password["migrator"],
            "PM_APP_PASSWORD": password["app"],
            "PM_RELAY_PASSWORD": password["relay"],
            "PM_ATTACHMENT_SWEEPER_PASSWORD": password["sweeper"],
            "PM_TIMER_PASSWORD": password["timer"],
            "PM_AUDITOR_PASSWORD": password["auditor"],
        },
    )
    run_role_script(
        postgres,
        password["owner"],
        "keycloak",
        "02-keycloak-role.sql",
        {"KEYCLOAK_DB_PASSWORD": password["keycloak_db"]},
    )

    migration_env = {
        # The stack has no TLS, which only the production profile (the image's default) refuses.
        "DEPLOYMENT_PROFILE": "demo",
        "DATABASE_MIGRATION_URL": f"postgres://pm_migrator:{password['migrator']}@postgres:5432/app",
    }
    migrate = stack.run(
        "migrate",
        images.api_image,
        "node",
        "migrate.mjs",
        env=migration_env,
        options=HARDENED,
    )
    exit_code = docker("wait", migrate).strip()
    if exit_code != "0":
        raise SmokeError(f"migrate.mjs from the API image exited {exit_code}")
    log("PASS: migrations applied by the runner in the API image")
    check_event_processes(stack, images.api_image, postgres, password, failures)

    # Keycloak is slow to start, so it starts now and is checked after the app.
    keycloak = stack.run(
        "keycloak",
        images.keycloak_image,
        env={
            "KC_HTTP_PORT": "10000",
            "KC_HOSTNAME": "https://auth.smoke.invalid",
            "KC_DB_URL": "jdbc:postgresql://postgres:5432/keycloak",
            "KC_DB_USERNAME": "keycloak",
            "KC_DB_PASSWORD": password["keycloak_db"],
            "KC_BOOTSTRAP_ADMIN_USERNAME": "smoke-admin",
            "KC_BOOTSTRAP_ADMIN_PASSWORD": password["keycloak_admin"],
            "DEMO_WEB_ORIGIN": "https://web.smoke.invalid",
            "DEMO_API_HOSTPORT": "api.smoke.invalid:3000",
            "DEMO_OIDC_CLIENT_SECRET": password["oidc_client"],
            "DEMO_PASSWORD_CONSULTANT": password["demo_user"],
            "DEMO_PASSWORD_CONTRACTOR": password["demo_user"],
            "DEMO_PASSWORD_MANAGER": password["demo_user"],
            "DEMO_PASSWORD_CLIENT": password["demo_user"],
        },
    )

    api_env = {
        "NODE_ENV": "production",
        "DEPLOYMENT_PROFILE": "demo",
        "CLIENT_NAME": SMOKE_CLIENT,
        "TRUST_PROXY_HOPS": "1",
        "DATABASE_URL": f"postgres://pm_app:{password['app']}@postgres:5432/app",
        "VALKEY_URL": "redis://valkey:6379",
        # Required outside the local profile. Nothing calls object storage at start-up.
        "S3_ENDPOINT": "http://storage.invalid:9000",
        "S3_REGION": "smoke",
        "S3_BUCKET": "smoke",
        "S3_ACCESS_KEY_ID": "smoke",
        "S3_SECRET_ACCESS_KEY": password["s3"],
        # The browser-session module is required outside the local profile. Nothing calls the
        # identity provider at start-up.
        "PUBLIC_ORIGIN": "https://web.smoke.invalid",
        "OIDC_ISSUER_URL": ISSUER,
        "OIDC_CLIENT_ID": "pm-web",
        "OIDC_CLIENT_SECRET": password["oidc_client"],
        "SESSION_VALKEY_URL": "redis://session-valkey:6379",
        "SESSION_KEY_PROVIDER": "local",
        "SESSION_LOCAL_KEK": base64.b64encode(secrets.token_bytes(32)).decode("ascii"),
        "AUTH_IP_PEPPER": password["ip_pepper"],
        "S3_UPLOAD_ACCESS_KEY_ID": "smoke-upload",
        "S3_UPLOAD_SECRET_ACCESS_KEY": password["s3_upload"],
    }
    # Two layers: the configuration guard knows the owner by name; the start-up guard asks the
    # catalog, so it also catches a harmless-looking login that inherits the owner.
    psql(
        postgres,
        "postgres",
        password["superuser"],
        "app",
        f"CREATE ROLE smoke_reporting LOGIN PASSWORD '{password['reporting']}' IN ROLE pm_migrator;",
    )
    reporting_url = f"postgres://smoke_reporting:{password['reporting']}@postgres:5432/app"
    for alias, url, refusal in (
        ("api-as-owner", migration_env["DATABASE_MIGRATION_URL"], OWNER_LOGIN_REFUSAL),
        ("api-inheriting-owner", reporting_url, CATALOG_REFUSAL),
    ):
        check_login_is_refused(
            stack, alias, images.api_image, {**api_env, "DATABASE_URL": url}, refusal, failures
        )
    api = stack.run("api", images.api_image, env=api_env, options=HARDENED)
    web = stack.run(
        "web",
        images.web_image,
        env={"API_UPSTREAM": "http://api:3000"},
        options=(*HARDENED, "--publish", "127.0.0.1::10000"),
    )
    stack.wait_healthy(api, 90)
    stack.wait_healthy(web, 60)

    check_app(stack.base_url(web, 10000), failures)
    check_identity(images.api_image, docker("logs", api), "api", failures)
    check_login_redirect(stack.base_url(web, 10000), failures)

    stack.wait_healthy(keycloak, 240)
    edge = stack.run(
        "auth-edge",
        images.edge_image,
        env={"KEYCLOAK_UPSTREAM": "keycloak:10000"},
        options=("--publish", "127.0.0.1::10000"),
    )
    stack.wait_healthy(edge, 60)
    check_auth(stack.base_url(edge, 10000), failures)
    return failures


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Smoke test the images we ship.")
    parser.add_argument("--api-image", default="pm-api:ci")
    parser.add_argument("--web-image", default="pm-web:ci")
    parser.add_argument("--edge-image", default="pm-auth-edge:ci")
    parser.add_argument("--keycloak-image", default="pm-keycloak:ci")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    images = parse_args(argv)
    started = time.monotonic()
    try:
        stack = Stack()
    except SmokeError as error:
        print(f"smoke: FAILED: {error}", file=sys.stderr)
        return 1
    try:
        failures = smoke(stack, images)
        if failures:
            raise SmokeError("checks failed:\n  " + "\n  ".join(failures))
    except SmokeError as error:
        stack.dump_logs()
        print(f"\nsmoke: FAILED: {error}", file=sys.stderr)
        return 1
    finally:
        stack.remove()
    log(f"all checks passed in {time.monotonic() - started:.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
