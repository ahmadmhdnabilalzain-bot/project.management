#!/usr/bin/env python3
"""Run the demo's two edges in Caddy and try their doors.

    CADDY_IMAGE=caddy:…@sha256:… python3 scripts/ci/check_demo_gate.py [repository root]

The hosted demo is open to whoever has its private link and to nobody else: the login page holds
the demo's passwords. A configuration that only parses proves nothing about that, so this starts
both edges with a stand-in behind them and checks what each request is answered. Needs Docker,
with host networking. Standard library only.
"""

from __future__ import annotations

import http.client
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parents[2])
IMAGE = os.environ["CADDY_IMAGE"]
KEY = "gate-check-key_0123456789"
WEB, AUTH, BACKEND, WEB_SHUT, AUTH_SHUT = 18410, 18411, 18412, 18413, 18414
STUB = f"""{{
	admin off
	auto_https off
}}
:{BACKEND} {{
	respond "behind the gate" 200
}}
"""

failures: list[str] = []


def run(name: str, mounts: dict[Path, str], env: dict[str, str]) -> None:
    command = ["docker", "run", "-d", "--rm", "--name", name, "--network", "host"]
    for source, target in mounts.items():
        command += ["-v", f"{source}:{target}:ro"]
    for key, value in env.items():
        command += ["-e", f"{key}={value}"]
    command += [IMAGE, "caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
    subprocess.run(command, check=True, capture_output=True)


def ask(port: int, path: str, method: str = "GET", cookie: str | None = None):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    connection.request(method, path, headers={"Cookie": cookie} if cookie else {})
    answer = connection.getresponse()
    body = answer.read().decode()
    connection.close()
    return answer.status, {name.lower(): value for name, value in answer.getheaders()}, body


def wait_for(port: int) -> None:
    for _ in range(200):
        try:
            ask(port, "/healthz")
            return
        except OSError:
            # A failed connect returns at once: ask the container engine to wait a little.
            subprocess.run(["docker", "events", "--since", "0s", "--until", "0s"], check=False,
                           capture_output=True)  # fmt: skip
    raise SystemExit(f"nothing listens on {port}")


def expect(label: str, got: object, wanted: object) -> None:
    if got != wanted:
        failures.append(f"{label}: {got!r}, expected {wanted!r}")


def check_web() -> None:
    cookie = f"pm_demo_key={KEY}"
    for path in ("/", "/api/ready", "/assets/app.js", "/signed-out", "/?key=wrong", "/?key="):
        expect(f"web {path} without the key", ask(WEB, path)[0], 404)
    expect("web / with a wrong cookie", ask(WEB, "/", cookie="pm_demo_key=wrong")[0], 404)
    expect("web health", ask(WEB, "/healthz")[0], 200)

    status, headers, _ = ask(WEB, f"/projects?key={KEY}")
    expect("web link", status, 303)
    expect(
        "web link leads to the sign-in edge",
        headers.get("location"),
        f"https://auth.example/.well-known/pm-demo-enter?key={KEY}",
    )
    set_cookie = headers.get("set-cookie", "")
    for part in (cookie, "HttpOnly", "Secure", "SameSite=Lax", "Path=/"):
        expect(f"web cookie has {part}", part in set_cookie, True)

    status, headers, _ = ask(WEB, "/", cookie=cookie)
    expect(
        "web / leads to the start page of the demo's project",
        (status, headers.get("location")),
        (302, "/projects/20000000-0000-4000-8000-000000000001"),
    )
    status, _, body = ask(WEB, "/projects/x", cookie=cookie)
    expect("web page with the cookie", (status, body), (200, "the app"))
    status, _, body = ask(WEB, "/api/ready", cookie=cookie)
    expect("web api with the cookie", (status, body), (200, "behind the gate"))
    expect(
        "web back-channel logout stays closed",
        ask(WEB, "/api/auth/backchannel-logout", "POST", cookie)[0],
        404,
    )
    status, headers, _ = ask(WEB, "/signed-out?idp=failed", cookie=cookie)
    expect(
        "signed out leads to the cards",
        (status, headers.get("location")),
        (303, "/api/auth/login?return_to=%2F&fresh=1"),
    )
    for path in ("/", "/?key="):
        expect(f"web {path} with no key set", ask(WEB_SHUT, path, cookie="pm_demo_key=")[0], 404)


def check_auth() -> None:
    cookie = f"pm_demo_key={KEY}"
    realm = "/realms/pm-demo"
    oidc = f"{realm}/protocol/openid-connect"
    login = (f"{oidc}/auth?client_id=pm-web", f"{realm}/login-actions/authenticate",
             "/resources/x/login/css/demo.css", "/.well-known/x")  # fmt: skip
    for path in login:
        expect(f"auth {path} without the key", ask(AUTH, path)[0], 404)
        expect(f"auth {path} with the cookie", ask(AUTH, path, cookie=cookie)[0], 200)
    for method, path in (
        ("POST", f"{oidc}/token"),
        ("POST", f"{oidc}/logout"),
        ("GET", f"{oidc}/certs"),
        ("GET", f"{realm}/.well-known/openid-configuration"),
    ):
        expect(f"auth server call {method} {path}", ask(AUTH, path, method)[0], 200)
    for method, path in (("GET", f"{oidc}/token"), ("GET", f"{oidc}/logout")):
        expect(f"auth {method} {path} without the key", ask(AUTH, path, method)[0], 404)
    for path in ("/realms/master/protocol/openid-connect/auth", "/admin/", "/metrics"):
        expect(f"auth {path} stays closed", ask(AUTH, path, cookie=cookie)[0], 404)

    enter = "/.well-known/pm-demo-enter"
    expect("auth enter with a wrong key", ask(AUTH, f"{enter}?key=wrong")[0], 404)
    status, headers, _ = ask(AUTH, f"{enter}?key={KEY}")
    expect(
        "auth enter leads back to the app",
        (status, headers.get("location")),
        (303, "https://web.example/"),
    )
    set_cookie = headers.get("set-cookie", "")
    for part in (cookie, "HttpOnly", "Secure", "SameSite=Lax"):
        expect(f"auth cookie has {part}", part in set_cookie, True)

    for path in (f"{oidc}/auth", f"{enter}?key="):
        expect(
            f"auth {path} with no key set",
            ask(AUTH_SHUT, path, cookie="pm_demo_key=")[0],
            404,
        )


def main() -> int:
    names = [f"pm-gate-{part}" for part in ("backend", "web", "auth", "web-shut", "auth-shut")]
    with tempfile.TemporaryDirectory() as directory:
        site = Path(directory)
        site.chmod(0o755)
        (site / "index.html").write_text("the app")
        (site / "Caddyfile.stub").write_text(STUB)
        web = {
            ROOT / "infra/edge/Caddyfile": "/etc/caddy/Caddyfile",
            ROOT / "infra/edge/gates/demo": "/etc/caddy/gate",
            site: "/srv",
        }
        auth = {ROOT / "infra/edge/Caddyfile.auth": "/etc/caddy/Caddyfile"}
        upstream = f"127.0.0.1:{BACKEND}"
        web_env = {"API_UPSTREAM": f"http://{upstream}", "DEMO_AUTH_ORIGIN": "https://auth.example"}
        auth_env = {"KEYCLOAK_UPSTREAM": upstream, "DEMO_WEB_ORIGIN": "https://web.example"}
        try:
            run(names[0], {site / "Caddyfile.stub": "/etc/caddy/Caddyfile"}, {})
            run(names[1], web, web_env | {"PORT": str(WEB), "DEMO_ACCESS_KEY": KEY})
            run(names[2], auth, auth_env | {"PORT": str(AUTH), "DEMO_ACCESS_KEY": KEY})
            run(names[3], web, web_env | {"PORT": str(WEB_SHUT)})
            run(names[4], auth, auth_env | {"PORT": str(AUTH_SHUT)})
            for port in (WEB, AUTH, WEB_SHUT, AUTH_SHUT):
                wait_for(port)
            check_web()
            check_auth()
        finally:
            subprocess.run(["docker", "rm", "-f", *names], check=False, capture_output=True)
    for failure in failures:
        print(f"demo gate: {failure}", file=sys.stderr)
    if not failures:
        print("demo gate: closed without the key, open with it")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
