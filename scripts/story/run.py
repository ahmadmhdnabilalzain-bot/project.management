#!/usr/bin/env python3
"""Start the story stack and walk the story in a browser (docs/runbooks/story-stack.md).

    python3 scripts/story/run.py up      # build and start the product, seeded
    python3 scripts/story/run.py test    # up, run the browser story, report
    python3 scripts/story/run.py down    # stop it and delete its data
    python3 scripts/story/run.py demo-up    # the same, set up as the hosted demo is
    python3 scripts/story/run.py demo-test  # demo-up, then walk its one-click entry
    python3 scripts/story/run.py set-up-test  # start empty, then walk the set-up of an installation

Every run of `up` starts from an empty database. Passwords and keys are made afresh each time,
kept in .story/env (ignored by git) and never printed. Synthetic data only.

Standard library only. Needs Docker with compose, and for `test` the installed workspace
dependencies and the Playwright Chromium of apps/web.
"""

from __future__ import annotations

import base64
import os
import secrets
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STATE = ROOT / ".story"
TLS = STATE / "tls"
ENV_FILE = STATE / "env"
COMPOSE = ["docker", "compose", "--env-file", str(ENV_FILE), "-f", str(ROOT / "infra/story/compose.yaml")]
# A machine behind its own proxy or registry mirror adds what its image builds need in a file of
# its own, named by this variable; the file is never part of the repository.
# Several files are separated as paths are.
for extra in filter(None, os.environ.get("STORY_COMPOSE_EXTRA", "").split(os.pathsep)):
    COMPOSE += ["-f", extra]

DEMO_OVERLAY = ROOT / "infra/story/demo/compose.yaml"
# The variables the demo's set-up adds: one password per card, and the key of the private link.
DEMO_VALUES = (
    "DEMO_PASSWORD_CONSULTANT",
    "DEMO_PASSWORD_CONTRACTOR",
    "DEMO_PASSWORD_MANAGER",
    "DEMO_PASSWORD_CLIENT",
    "DEMO_ACCESS_KEY",
)

WEB = "https://127.0.0.1:10443"
READY = ("http://127.0.0.1:10000/api/ready", "http://127.0.0.1:3001/readyz", "http://127.0.0.1:3002/readyz")
READY_SECONDS = 180
PUBLIC_VALUES = {"STORY_COMMIT", "STORY_EVENTS_PUBLIC", "STORY_TLS_DIR"}

# The role of each login, and the variable that carries its new password.
DATABASE_ROLES = {
    "pm_migrator": "STORY_DB_MIGRATOR_KEY",
    "pm_app": "STORY_DB_APP_KEY",
    "pm_relay": "STORY_DB_RELAY_KEY",
    "pm_timer": "STORY_DB_TIMER_KEY",
    "pm_auditor": "STORY_DB_AUDITOR_KEY",
}


def openssl(*args: str, stdin: bytes | None = None) -> bytes:
    return subprocess.run(["openssl", *args], check=True, input=stdin, capture_output=True).stdout


def event_key_pair() -> tuple[str, str]:
    """The relay's Ed25519 key, as the processes read it: base64 DER, PKCS#8 and SPKI."""
    private = openssl("genpkey", "-algorithm", "ed25519", "-outform", "DER")
    public = openssl("pkey", "-inform", "DER", "-pubout", "-outform", "DER", stdin=private)
    return base64.b64encode(private).decode(), base64.b64encode(public).decode()


def make_certificates() -> None:
    """A certificate authority for this run only, and a certificate for 127.0.0.1."""
    TLS.mkdir(parents=True, exist_ok=True)
    TLS.chmod(0o755)
    ca, ca_key = TLS / "ca.pem", TLS / "ca-key.pem"
    server, server_key, request = TLS / "server.pem", TLS / "server-key.pem", TLS / "server.csr"
    openssl("req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes",
            "-days", "2", "-subj", "/CN=Story stack authority",
            "-addext", "basicConstraints=critical,CA:TRUE",
            "-addext", "keyUsage=critical,keyCertSign,cRLSign",
            "-keyout", str(ca_key), "-out", str(ca))
    openssl("req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes",
            "-subj", "/CN=127.0.0.1", "-keyout", str(server_key), "-out", str(request))
    extensions = TLS / "server.ext"
    extensions.write_text("subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n")
    openssl("x509", "-req", "-in", str(request), "-CA", str(ca), "-CAkey", str(ca_key),
            "-CAcreateserial", "-days", "2", "-extfile", str(extensions), "-out", str(server))
    # Read by processes that run as other users inside their containers; this run's own files.
    for readable in (ca, server, server_key):
        readable.chmod(0o644)
    ca_key.unlink()


def make_environment() -> dict[str, str]:
    """Fresh values for one stack. Hex where a value goes into a URL."""

    def root_key() -> str:
        return base64.b64encode(secrets.token_bytes(32)).decode()

    commit = subprocess.run(
        ["git", "rev-parse", "HEAD"], cwd=ROOT, check=True, capture_output=True, text=True
    ).stdout.strip()
    values = {name: secrets.token_hex(24) for name in DATABASE_ROLES.values()}
    for name in (
        "STORY_S3_API_KEY",
        "STORY_S3_UPLOAD_KEY",
        "STORY_S3_SWEEP_KEY",
        "STORY_S3_DOCUMENT_KEY",
        "STORY_OIDC_CLIENT_KEY",
        "STORY_IDENTITY_ADMIN_KEY",
        "STORY_IP_PEPPER",
        "STORY_DB_ROOT_KEY",
        "STORY_S3_ROOT_KEY",
        "STORY_S3_ANCHOR_KEY",
        "STORY_OIDC_ADMIN_KEY",
        "STORY_RENDERER_KEY",
    ):
        values[name] = secrets.token_hex(24)
    # Keycloak's default password policy is satisfied by any length; the prefix keeps it readable.
    values["STORY_USER_PASSWORD"] = "story-" + secrets.token_hex(12)
    values["STORY_DATA_ROOT"] = root_key()
    values["STORY_SESSION_ROOT"] = root_key()
    values["STORY_ATTENDANCE_KEY"] = root_key()
    values["STORY_COMMIT"] = commit
    values["STORY_EVENTS_PRIVATE"], values["STORY_EVENTS_PUBLIC"] = event_key_pair()
    values["STORY_TLS_DIR"] = str(TLS)
    for name in DEMO_VALUES:
        values[name] = secrets.token_urlsafe(24)
    return values


def write_environment(values: dict[str, str]) -> None:
    STATE.mkdir(exist_ok=True)
    ENV_FILE.touch(mode=0o600)
    ENV_FILE.chmod(0o600)
    ENV_FILE.write_text("".join(f"{name}={value}\n" for name, value in values.items()))


def redact(text: str) -> str:
    """The text with every password and key of this run taken out."""
    for name, value in read_environment().items():
        if name not in PUBLIC_VALUES:
            text = text.replace(value, "[redacted]")
    return text


def read_environment() -> dict[str, str]:
    lines = ENV_FILE.read_text().splitlines()
    return dict(line.split("=", 1) for line in lines if line)


def compose(*args: str, stdin: str | None = None) -> None:
    subprocess.run([*COMPOSE, *args], cwd=ROOT, check=True, input=stdin, text=True)


def output_of(*args: str) -> str:
    return subprocess.run(
        [*COMPOSE, *args], cwd=ROOT, check=False, capture_output=True, text=True
    ).stdout


def psql(sql: str) -> None:
    compose("exec", "-T", "postgres", "psql", "-U", "postgres", "-d", "pm", "-q", "-v",
            "ON_ERROR_STOP=1", stdin=sql)


def set_database_passwords(values: dict[str, str]) -> None:
    """The role script of the development stack gives known passwords: replaced before use.
    First every login gets one nobody knows, then the ones the product uses get theirs."""
    psql("SELECT format('ALTER ROLE %I PASSWORD %L', rolname, gen_random_uuid()) FROM pg_roles\n"
         "WHERE rolcanlogin AND rolname <> 'postgres' \\gexec\n")
    psql("".join(f"ALTER ROLE {role} PASSWORD '{values[name]}';\n" for role, name in DATABASE_ROLES.items()))


def wait_until_ready(urls: tuple[str, ...]) -> None:
    deadline = time.monotonic() + READY_SECONDS
    for url in urls:
        while True:
            try:
                with urllib.request.urlopen(url, timeout=5) as answer:  # noqa: S310 (fixed, local)
                    if answer.status == 200:
                        break
            except (urllib.error.URLError, ConnectionError, TimeoutError):
                pass
            if time.monotonic() > deadline:
                print(redact(output_of("logs", "--no-color", "--tail", "20", "api", "relay",
                                       "worker", "web", "tls")))
                raise SystemExit(f"Not ready after {READY_SECONDS} s: {url}")
            time.sleep(2)


def wait_until_port(port: int) -> None:
    """Until something listens on a loopback port, for a service that is not yet healthy."""
    deadline = time.monotonic() + READY_SECONDS
    while True:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=2):
                return
        except OSError:
            if time.monotonic() > deadline:
                raise SystemExit(f"Nothing listens on port {port} after {READY_SECONDS} s")
            time.sleep(1)


def up(demo: bool = False, seeded: bool = True) -> None:
    down()
    if demo:
        COMPOSE.extend(["-f", str(DEMO_OVERLAY)])
    write_environment(make_environment())
    make_certificates()
    started = time.monotonic()
    compose("build", "api", "web", *(["auth-edge"] if demo else []))
    compose("up", "-d", "--wait", "postgres", "valkey", "session-valkey", "minio", "keycloak",
            "renderer")
    compose("run", "--rm", "-T", "minio-setup")
    values = read_environment()
    set_database_passwords(values)
    compose("run", "--rm", "-T", "migrate")
    if demo:
        seed = (ROOT / "infra/render/demo/seed.sql").read_text(encoding="utf-8")
        psql("\\set issuer https://127.0.0.1:8443/realms/pm-demo\n" + seed)
    elif seeded:
        for seed_file in ("seed.sql", "contracts-seed.sql", "attendance-seed.sql"):
            psql((ROOT / "infra/story" / seed_file).read_text(encoding="utf-8"))
    compose("up", "-d", "api", "relay", "worker", "web", "tls", *(["auth-edge"] if demo else []))
    # The demo's gate answers 404 to a request without the key, so its API is asked directly.
    wait_until_ready(("http://127.0.0.1:3000/api/ready", *READY[1:]) if demo else READY)
    print(f"The story stack is up at {WEB} after {time.monotonic() - started:.0f} s.")
    if demo:
        print(f"Open {WEB}/?key=… with DEMO_ACCESS_KEY of {ENV_FILE}.")
    else:
        print("Sign in as story.controller, story.manager or story.engineer; the password is")
        print(f"STORY_USER_PASSWORD in {ENV_FILE}.")


def first_administrator_link() -> str:
    """What an operator does on an empty installation (docs/runbooks/first-administrator.md)."""
    password = read_environment()["STORY_DB_MIGRATOR_KEY"]
    # Handed over in the environment of the one command, never in its arguments.
    result = subprocess.run(
        [*COMPOSE, "exec", "-T", "-e", "DATABASE_MIGRATION_URL", "api", "node",
         "dist/modules/tenancy/cli/install-first-admin.js",
         "--company", "Creek Developments", "--party-type", "developer",
         "--display-name", "Huda Karim", "--email", "contracts.client@example.com"],
        cwd=ROOT,
        env={**os.environ,
             "DATABASE_MIGRATION_URL": f"postgres://pm_migrator:{password}@127.0.0.1:5432/pm"},
        capture_output=True,
        text=True,
        check=False,
    )
    # The command's log shares standard output with the link and may be written after it.
    links = [line for line in result.stdout.splitlines() if line.startswith(f"{WEB}/invitation#")]
    if result.returncode != 0 or len(links) != 1:
        # The link carries a one-time token: it is not printed.
        print(redact(result.stderr))
        raise SystemExit("The first administrator was not made.")
    return links[0]


def test(demo: bool = False, set_up: bool = False) -> int:
    up(demo, seeded=not set_up)
    started = time.monotonic()
    wanted = ("DEMO_ACCESS_KEY",) if demo else ("STORY_USER_PASSWORD",)
    environment = {**os.environ, **{name: read_environment()[name] for name in wanted}}
    config = "story/playwright.demo.config.ts" if demo else "story/playwright.config.ts"
    if set_up:
        environment["STORY_FIRST_LINK"] = first_administrator_link()
        config = "story/playwright.set-up.config.ts"
    playwright = subprocess.Popen(
        ["pnpm", "--filter", "@pm/web", "exec", "playwright", "test", "-c", config,
         "--trace", "off"],
        cwd=ROOT,
        env=environment,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    for line in playwright.stdout or []:
        print(redact(line), end="", flush=True)
    returncode = playwright.wait()
    print(f"The story took {time.monotonic() - started:.0f} s.")
    if returncode != 0:
        keep_the_evidence()
    return returncode


def keep_the_evidence() -> None:
    """What a failed run leaves to be read, and in CI uploaded: nothing with a password in it."""
    STATE.mkdir(exist_ok=True)
    log = output_of("logs", "--no-color", "api", "relay", "worker", "web")
    (STATE / "services.log").write_text(redact(log))
    for page_text in (STATE / "results").rglob("*.md"):
        page_text.write_text(redact(page_text.read_text(encoding="utf-8")), encoding="utf-8")
    print(f"The logs of the product are in {STATE / 'services.log'}.")


def down() -> None:
    # Compose needs every variable to read the file, also to stop what an earlier run left, and
    # that run's file may be missing or older than the file it is read with.
    earlier = read_environment() if ENV_FILE.exists() else {}
    write_environment({**make_environment(), **earlier})
    compose("--profile", "setup", "down", "--volumes", "--remove-orphans")
    ENV_FILE.unlink()


def main(argv: list[str]) -> int:
    commands = {
        "up": up,
        "test": test,
        "down": down,
        "demo-up": lambda: up(demo=True),
        "demo-test": lambda: test(demo=True),
        "set-up-test": lambda: test(set_up=True),
    }
    if len(argv) != 1 or argv[0] not in commands:
        print(__doc__, file=sys.stderr)
        return 2
    return commands[argv[0]]() or 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
