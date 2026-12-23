#!/usr/bin/env python3
"""Start the story stack and walk the story in a browser (docs/runbooks/story-stack.md).

    python3 scripts/story/run.py up      # build and start the product, seeded
    python3 scripts/story/run.py test    # up, run the browser story, report
    python3 scripts/story/run.py down    # stop it and delete its data

`up --demo` starts it with the sign-ins and the project of the hosted demo instead
(docs/deployment/demo-showing.md); scripts/demo/data.py then adds its drawings and submittals.

Every run of `up` starts from an empty database. Passwords and keys are made afresh each time,
kept in .story/env (ignored by git) and never printed. Synthetic data only.

Standard library only. Needs Docker with compose, and for `test` the installed workspace
dependencies and the Playwright Chromium of apps/web.
"""

from __future__ import annotations

import base64
import os
import secrets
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
if os.environ.get("STORY_COMPOSE_EXTRA"):
    COMPOSE += ["-f", os.environ["STORY_COMPOSE_EXTRA"]]

WEB = "https://127.0.0.1:10443"
READY = ("http://127.0.0.1:10000/api/ready", "http://127.0.0.1:3001/readyz", "http://127.0.0.1:3002/readyz")
READY_SECONDS = 180
SEED = ""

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
        "STORY_IP_PEPPER",
    ):
        values[name] = secrets.token_hex(24)
    # Keycloak's default password policy is satisfied by any length; the prefix keeps it readable.
    values["STORY_USER_PASSWORD"] = "story-" + secrets.token_hex(12)
    values["STORY_DATA_ROOT"] = root_key()
    values["STORY_SESSION_ROOT"] = root_key()
    values["STORY_COMMIT"] = commit
    values["STORY_EVENTS_PRIVATE"], values["STORY_EVENTS_PUBLIC"] = event_key_pair()
    values["STORY_TLS_DIR"] = str(TLS)
    return values


def write_environment(values: dict[str, str]) -> None:
    STATE.mkdir(exist_ok=True)
    ENV_FILE.touch(mode=0o600)
    ENV_FILE.chmod(0o600)
    ENV_FILE.write_text("".join(f"{name}={value}\n" for name, value in values.items()))


def read_environment() -> dict[str, str]:
    lines = ENV_FILE.read_text().splitlines()
    return dict(line.split("=", 1) for line in lines if line)


def compose(*args: str, stdin: str | None = None) -> None:
    subprocess.run([*COMPOSE, *args], cwd=ROOT, check=True, input=stdin, text=True)


def psql(sql: str) -> None:
    compose("exec", "-T", "postgres", "psql", "-U", "postgres", "-d", "pm", "-q", "-v",
            "ON_ERROR_STOP=1", stdin=sql)


def wait_until_ready() -> None:
    deadline = time.monotonic() + READY_SECONDS
    for url in READY:
        while True:
            try:
                with urllib.request.urlopen(url, timeout=5) as answer:  # noqa: S310 (fixed, local)
                    if answer.status == 200:
                        break
            except (urllib.error.URLError, ConnectionError, TimeoutError):
                pass
            if time.monotonic() > deadline:
                compose("logs", "--tail", "20", "api", "relay", "worker", "web", "tls")
                raise SystemExit(f"Not ready after {READY_SECONDS} s: {url}")
            time.sleep(2)


def use_demo() -> None:
    """The sign-ins and the project of the hosted demo (infra/story/demo.yaml)."""
    global SEED  # noqa: PLW0603 (one command line, read once)
    COMPOSE.extend(["-f", str(ROOT / "infra/story/demo.yaml")])
    SEED = "\\set issuer https://127.0.0.1:8443/realms/pm-demo\n" + (
        ROOT / "infra/render/demo/seed.sql"
    ).read_text(encoding="utf-8")


def up() -> None:
    down()
    write_environment(make_environment())
    make_certificates()
    started = time.monotonic()
    compose("build", "api", "web")
    compose("up", "-d", "--wait", "postgres", "valkey", "session-valkey", "minio", "keycloak")
    compose("run", "--rm", "-T", "minio-setup")
    values = read_environment()
    # The role script of the development stack gives known passwords: replaced before use.
    psql("".join(f"ALTER ROLE {role} PASSWORD '{values[name]}';\n" for role, name in DATABASE_ROLES.items()))
    compose("run", "--rm", "-T", "migrate")
    psql(SEED or (ROOT / "infra/story/seed.sql").read_text(encoding="utf-8"))
    compose("up", "-d", "api", "relay", "worker", "web", "tls")
    wait_until_ready()
    print(f"The story stack is up at {WEB} after {time.monotonic() - started:.0f} s.")
    who = "dina.karlsson@ironbark, faris.delacroix@ironbark or anouk.farouk@alderfinch (.example.com)" if SEED else (
        "story.controller, story.manager or story.engineer"
    )
    print(f"Sign in as {who}; the password is")
    print(f"STORY_USER_PASSWORD in {ENV_FILE}.")


def test() -> int:
    up()
    started = time.monotonic()
    environment = {**os.environ, "STORY_USER_PASSWORD": read_environment()["STORY_USER_PASSWORD"]}
    result = subprocess.run(
        ["pnpm", "--filter", "@pm/web", "exec", "playwright", "test", "-c", "story/playwright.config.ts",
         "--trace", "off"],
        cwd=ROOT,
        env=environment,
        check=False,
    )
    print(f"The story took {time.monotonic() - started:.0f} s.")
    if result.returncode != 0:
        STATE.mkdir(exist_ok=True)
        log = subprocess.run([*COMPOSE, "logs", "--no-color", "api", "relay", "worker", "web"],
                             cwd=ROOT, check=False, capture_output=True, text=True)
        (STATE / "services.log").write_text(log.stdout)
        print(f"The logs of the product are in {STATE / 'services.log'}.")
    return result.returncode


def down() -> None:
    # Compose needs every variable to read the file, also to stop what an earlier run left, and
    # that run's file may be missing or older than the file it is read with.
    earlier = read_environment() if ENV_FILE.exists() else {}
    write_environment({**make_environment(), **earlier})
    compose("--profile", "setup", "down", "--volumes", "--remove-orphans")
    ENV_FILE.unlink()


def main(argv: list[str]) -> int:
    commands = {"up": up, "test": test, "down": down}
    if argv == ["up", "--demo"]:
        use_demo()
        up()
        return 0
    if len(argv) != 1 or argv[0] not in commands:
        print(__doc__, file=sys.stderr)
        return 2
    return commands[argv[0]]() or 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
