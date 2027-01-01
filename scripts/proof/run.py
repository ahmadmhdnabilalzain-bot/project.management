#!/usr/bin/env python3
"""A client installation on one machine, for the tester of `main` (docs/testing/proof-of-main.md).

    python3 scripts/proof/run.py up       # a new, empty installation, as the runbooks set one up
    python3 scripts/proof/run.py seed     # its client, companies, people and project, once
    python3 scripts/proof/run.py test     # the browser stories on the seeded installation
    python3 scripts/proof/run.py down     # stop it and delete its data
    python3 scripts/proof/run.py user <address> <first name> <last name>
                                          # a person in the client's identity provider
    python3 scripts/proof/run.py node <script in dist> [flags]
    python3 scripts/proof/run.py owner-node <script in dist> [flags]
    python3 scripts/proof/run.py import-structure <project code> <file.csv>
                                          # an operator command in the API container

`up` builds nothing: it runs the images `pm-proof-api` and `pm-proof-web` (PRODUCTION profile),
built from the commit under test:

    docker build -f apps/api/Dockerfile --build-arg APP_VERSION=0.0.0-proof \\
        --build-arg APP_COMMIT=$(git rev-parse HEAD) -t pm-proof-api .
    docker build -f apps/web/Dockerfile --build-arg VITE_DEPLOYMENT_PROFILE=production \\
        -t pm-proof-web .

Every password and key is made afresh, kept in .proof/ (ignored by git) and never printed, except
the invitation links that the product itself prints. Standard library only; needs Docker.
"""

from __future__ import annotations

import base64
import importlib.util
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STATE = ROOT / ".proof"
ENV_FILE = STATE / "env"
TLS = STATE / "tls"
KEYS = STATE / "keys"
KEY_STORE_TLS = STATE / "key-store-tls"
STORY_ENV = STATE / "story.env"
CLIENT = ROOT / "apps/web/story/proof/client.json"
INVITATION = re.compile(r"https://127\.0\.0\.1:10443[^\s\"]+")
COMPOSE = ["docker", "compose", "--env-file", str(ENV_FILE), "-f", str(ROOT / "infra/proof/compose.yaml")]
SERVICES = ("postgres", "valkey", "session-valkey", "minio", "keycloak", "renderer", "clamav")
PRODUCT = ("api", "relay", "worker", "web", "tls")
READY = ("http://127.0.0.1:3000/api/ready", "http://127.0.0.1:3001/readyz", "http://127.0.0.1:3002/readyz")
DATABASE_PASSWORDS = {
    "PM_MIGRATOR_PASSWORD": "PROOF_DB_MIGRATOR_KEY",
    "PM_APP_PASSWORD": "PROOF_DB_APP_KEY",
    "PM_RELAY_PASSWORD": "PROOF_DB_RELAY_KEY",
    "PM_ATTACHMENT_SWEEPER_PASSWORD": "PROOF_DB_SWEEPER_KEY",
    "PM_TIMER_PASSWORD": "PROOF_DB_TIMER_KEY",
    "PM_AUDITOR_PASSWORD": "PROOF_DB_AUDITOR_KEY",
}


def _story_runner():
    """The story stack's helpers: certificates, signing keys and the readiness wait."""
    spec = importlib.util.spec_from_file_location("story_run", ROOT / "scripts/story/run.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


story = _story_runner()


def make_environment() -> dict[str, str]:
    """Fresh values for one installation. Hex where a value goes into a URL."""

    def key() -> str:
        return base64.b64encode(secrets.token_bytes(32)).decode()

    names = [*DATABASE_PASSWORDS.values()] + [
        f"PROOF_{name}_KEY"
        for name in ("DB_ROOT", "VALKEY", "S3_ROOT", "S3_API", "S3_UPLOAD", "S3_SWEEP",
                     "S3_DOCUMENT", "S3_ANCHOR", "OIDC_ADMIN", "OIDC_CLIENT", "RENDERER")
    ]
    values = {name: secrets.token_hex(24) for name in names}
    values["PROOF_IP_PEPPER"] = secrets.token_hex(24)
    values["PROOF_ATTENDANCE_KEY"] = key()
    values["PROOF_MAIL_KEY"] = key()
    values["PROOF_USER_PASSWORD"] = "proof-" + secrets.token_hex(12)
    values["PROOF_EVENTS_PRIVATE"], values["PROOF_EVENTS_PUBLIC"] = story.event_key_pair()
    values["PROOF_STATE_DIR"] = str(STATE)
    values["KEY_STORE_TLS_DIR"] = str(KEY_STORE_TLS)
    return values


def write_environment(values: dict[str, str]) -> None:
    # Private to this user: the key files below are readable so that the containers can use them.
    STATE.mkdir(mode=0o700, exist_ok=True)
    STATE.chmod(0o700)
    ENV_FILE.touch(mode=0o600)
    ENV_FILE.write_text("".join(f"{name}={value}\n" for name, value in values.items()))


def read_environment() -> dict[str, str]:
    return dict(line.split("=", 1) for line in ENV_FILE.read_text().splitlines() if line)


def compose(*args: str, stdin: str | None = None, capture: bool = False,
            env: dict[str, str] | None = None) -> str:
    """`env` is where a password goes, with `-e NAME` in the arguments: others can read arguments."""
    done = subprocess.run(
        [*COMPOSE, *args], cwd=ROOT, check=True, input=stdin, text=True,
        env={**os.environ, **env} if env else None,
        stdout=subprocess.PIPE if capture else None,
    )
    return done.stdout or ""


def by_name(env: dict[str, str]) -> list[str]:
    """The flags that hand the variables of `env` into a container, without their values."""
    return [item for name in env for item in ("-e", name)]


def make_certificates() -> None:
    """One certificate authority of this run for the front, and the same for the key store."""
    story.TLS = TLS
    story.make_certificates()
    KEY_STORE_TLS.mkdir(exist_ok=True)
    for source, target in (("ca.pem", "ca.crt"), ("server.pem", "tls.crt"), ("server-key.pem", "tls.key")):
        shutil.copy(TLS / source, KEY_STORE_TLS / target)
        (KEY_STORE_TLS / target).chmod(0o644)


def create_database() -> None:
    """Section "Database roles" of the chart's README, then the migration job."""
    values = read_environment()
    passwords = {name: values[source] for name, source in DATABASE_PASSWORDS.items()}
    compose("exec", "-T", *by_name(passwords), "postgres", "psql", "-U", "postgres", "-d", "pm", "-q",
            "-v", "ON_ERROR_STOP=1", stdin=(ROOT / "infra/neon/01-app-roles.sql").read_text(encoding="utf-8"),
            env=passwords)
    compose("run", "--rm", "-T", "migrate")


def hold_key_ceremony() -> None:
    """infra/key-store/README.md sections 2 and 3, and the escrow ceremony of ADR-0019 D5.2."""
    KEYS.mkdir(exist_ok=True)
    KEYS.chmod(0o777)
    subprocess.run(
        ["docker", "run", "--rm", "--network", "none", "-v", f"{KEYS}:/out", "pm-proof-api",
         "node", "dist/platform/crypto/cli/escrow-ceremony.js", "/out"],
        check=True,
    )
    for share in KEYS.glob("escrow-share-*.txt"):
        share.unlink()
    bao = ("exec", "-T", "key-store", "bao")
    compose("up", "-d", "key-store")
    story.wait_until_port(8200)
    initialised = json.loads(compose(*bao, "operator", "init", "-key-shares=5", "-key-threshold=3",
                                     "-format=json", capture=True))
    for share in initialised["unseal_keys_b64"][:3]:
        compose(*bao, "write", "sys/unseal", "key=-", stdin=share, capture=True)
    root = {"BAO_TOKEN": initialised["root_token"]}
    with_token = ("exec", "-T", *by_name(root), "key-store")
    compose(*with_token, "/openbao/pm/provision.sh", "setup", env=root)
    for policy, file in (("pm-sessions", "session-token"), ("pm-person-data", "data-token")):
        token = compose(*with_token, "/openbao/pm/provision.sh", "token", policy, capture=True, env=root)
        (KEYS / file).write_text(token.strip())
        (KEYS / file).chmod(0o644)
    compose(*with_token, "bao", "token", "revoke", "-self", capture=True, env=root)
    KEYS.chmod(0o755)


def up() -> None:
    down()
    write_environment(make_environment())
    make_certificates()
    compose("up", "-d", "--wait", *SERVICES)
    compose("run", "--rm", "-T", "minio-setup")
    create_database()
    hold_key_ceremony()
    compose("up", "-d", *PRODUCT)
    story.wait_until_ready(READY)
    print("The installation is up at https://127.0.0.1:10443, empty.")


def down() -> None:
    earlier = read_environment() if ENV_FILE.exists() else {}
    write_environment({**make_environment(), **earlier})
    compose("--profile", "setup", "down", "--volumes", "--remove-orphans")
    shutil.rmtree(STATE)


def add_user(address: str, first: str, last: str) -> None:
    """A person in the client's identity provider, with a verified address."""
    values = read_environment()
    kcadm = ("exec", "-T", "keycloak", "/opt/keycloak/bin/kcadm.sh")
    admin = {"KC_CLI_PASSWORD": values["PROOF_OIDC_ADMIN_KEY"]}
    compose("exec", "-T", *by_name(admin), *kcadm[2:], "config", "credentials", "--server",
            "http://127.0.0.1:8080", "--realm", "master", "--user", "admin", capture=True, env=admin)
    person = {
        "username": address, "email": address, "firstName": first, "lastName": last,
        "enabled": True, "emailVerified": True,
        "credentials": [{"type": "password", "value": values["PROOF_USER_PASSWORD"], "temporary": False}],
    }
    compose(*kcadm, "create", "users", "-r", "pm-client", "-f", "-", stdin=json.dumps(person), capture=True)


def node(script: str, *flags: str, as_owner: bool = False, capture: bool = False) -> str:
    """An operator command in the API container, with the API's own environment. The commands of
    docs/runbooks/first-administrator.md that write as the schema's owner take `as_owner`."""
    login: dict[str, str] = {}
    if as_owner:
        key = read_environment()["PROOF_DB_MIGRATOR_KEY"]
        login = {"DATABASE_MIGRATION_URL": f"postgres://pm_migrator:{key}@127.0.0.1:5432/pm"}
    return compose("exec", "-T", *by_name(login), "api", "node", script, *flags, env=login,
                   capture=capture)


def import_structure(project_code: str, file: str) -> None:
    """A project's work packages and locations, through the operator's import."""
    compose("cp", file, "api:/tmp/structure.csv")
    node("dist/installation-setup/cli/import-structure.js", "--project", project_code,
         "--file", "/tmp/structure.csv", "--execute")


def invitation_link(output: str) -> str:
    """The link the first-administrator command prints for the person."""
    links = INVITATION.findall(output)
    if not links:
        raise SystemExit("The command printed no invitation link.")
    return links[-1]


def playwright(config: str, extra: dict[str, str]) -> None:
    subprocess.run(
        ["pnpm", "--filter", "@pm/web", "exec", "playwright", "test", "-c", config],
        cwd=ROOT, check=True, env={**os.environ, **extra},
    )


def story_password() -> dict[str, str]:
    return {"STORY_USER_PASSWORD": read_environment()["PROOF_USER_PASSWORD"]}


def seed() -> None:
    """The client of `client.json` on an empty installation (docs/runbooks/first-administrator.md)."""
    client = json.loads(CLIENT.read_text(encoding="utf-8"))
    admin = client["administrator"]
    add_user(admin["signIn"], *admin["name"].split(" ", 1))
    for person in client["people"]:
        add_user(f"{person['id']}@example.com", *person["name"].split(" ", 1))
    printed = node(
        "dist/modules/tenancy/cli/install-first-admin.js", "--company", admin["company"],
        "--party-type", admin["partyType"], "--display-name", admin["name"],
        "--email", admin["signIn"], as_owner=True, capture=True,
    )
    node("dist/installation-setup/cli/install-lists.js", "--execute", as_owner=True)
    tenant = compose("exec", "-T", "postgres", "psql", "-U", "postgres", "-d", "pm", "-tAc",
                     "select id from tenants", capture=True).strip()
    node("dist/platform/crypto/cli/key-canary.js", "plant", tenant)
    playwright("story/playwright.proof-setup.config.ts",
               {**story_password(), "PROOF_ADMIN_LINK": invitation_link(printed)})


def test() -> None:
    if not STORY_ENV.exists():
        raise SystemExit("Seed the installation first: python3 scripts/proof/run.py seed")
    seeded = dict(line.split("=", 1) for line in STORY_ENV.read_text().splitlines() if line)
    playwright("story/playwright.proof.config.ts", {**story_password(), **seeded})


def main(argv: list[str]) -> int:
    commands = {
        "up": (up, 0), "seed": (seed, 0), "test": (test, 0), "down": (down, 0),
        "user": (add_user, 3), "import-structure": (import_structure, 2),
    }
    if argv[:1] in (["node"], ["owner-node"]) and len(argv) > 1:
        node(*argv[1:], as_owner=argv[0] == "owner-node")
        return 0
    command = commands.get(argv[0]) if argv else None
    if command is None or len(argv) - 1 != command[1]:
        print(__doc__, file=sys.stderr)
        return 2
    command[0](*argv[1:])
    return 0


def run(argv: list[str]) -> int:
    """`main`, with a failed command reported without its arguments: they can hold a password."""
    try:
        return main(argv)
    except subprocess.CalledProcessError as failed:
        print(f"A step failed with exit code {failed.returncode}.", file=sys.stderr)
        return failed.returncode


if __name__ == "__main__":
    sys.exit(run(sys.argv[1:]))
