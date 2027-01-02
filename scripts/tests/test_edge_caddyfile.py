"""Behaviour of the web edge (infra/edge/Caddyfile), served by the pinned Caddy image.

`caddy validate` (CI job images) only proves that the file parses. These tests start
the real Caddy with a small web root and check what a browser would receive.

They need a Docker daemon. Without one they are skipped on a developer machine and FAIL
when CI=true, so a pipeline that lost Docker goes red instead of green.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
CADDYFILE = REPO / "infra" / "edge" / "Caddyfile"
WEB_DOCKERFILE = REPO / "apps" / "web" / "Dockerfile"

IN_CI = os.environ.get("CI", "").lower() == "true"
SHELL = "<!doctype html><title>shell</title>"
SCRIPT = "export const built = true;\n"
IMMUTABLE = "public, max-age=31536000, immutable"
# The request must reach the local container, never an HTTP proxy from the environment.
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def docker(*args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(["docker", *args], capture_output=True, text=True, check=False)
    if check and result.returncode != 0:
        raise AssertionError(f"docker {' '.join(args)} failed:\n{result.stderr}")
    return result


def require_docker() -> None:
    if shutil.which("docker") and docker("info", check=False).returncode == 0:
        return
    message = "no Docker daemon: the edge behaviour cannot be checked"
    if IN_CI:
        raise AssertionError(message)
    raise unittest.SkipTest(message)


def caddy_image() -> str:
    """The exact image the web edge ships (scripts/check_image_pins.py keeps the other pins equal)."""
    match = re.search(r"^FROM (caddy:\S+)", WEB_DOCKERFILE.read_text("utf-8"), re.MULTILINE)
    assert match, f"no CADDY_IMAGE pin in {WEB_DOCKERFILE}"
    return match.group(1)


def connect_sources(policy: str) -> list[str]:
    """The sources of the policy's connect-src directive."""
    directives = dict(part.split(maxsplit=1) for part in policy.split(";") if part.strip())
    return directives["connect-src"].split()


class WebEdge(unittest.TestCase):
    base_url: str
    container: str

    @classmethod
    def setUpClass(cls) -> None:
        require_docker()
        root = tempfile.TemporaryDirectory()
        cls.addClassCleanup(root.cleanup)
        site = Path(root.name)
        (site / "assets" / "nested").mkdir(parents=True)
        (site / "index.html").write_text(SHELL, encoding="utf-8")
        (site / "assets" / "app-1a2b3c.js").write_text(SCRIPT, encoding="utf-8")
        site.chmod(0o755)

        container = docker(
            "run", "--detach", "--rm",
            "--publish", "127.0.0.1::10000",
            "--env", "PORT=10000",
            "--env", "API_UPSTREAM=api.invalid:3000",
            "--volume", f"{CADDYFILE}:/etc/caddy/Caddyfile:ro",
            "--volume", f"{site}:/srv:ro",
            caddy_image(),
            "caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile",
        ).stdout.strip()  # fmt: skip
        cls.addClassCleanup(docker, "rm", "--force", container, check=False)
        cls.container = container
        address = docker("port", container, "10000/tcp").stdout.splitlines()[0]
        cls.base_url = f"http://{address}"

        deadline = time.monotonic() + 30
        while True:
            try:
                OPENER.open(f"{cls.base_url}/healthz", timeout=2).close()
                return
            except OSError:
                if time.monotonic() > deadline:
                    logs = docker("logs", container, check=False)
                    raise AssertionError(f"Caddy did not start:\n{logs.stderr}") from None
                time.sleep(0.2)

    def get(self, path: str, headers: dict[str, str] | None = None) -> tuple[int, str, str]:
        """(status, Cache-Control, body) of a GET."""
        try:
            with OPENER.open(
                urllib.request.Request(f"{self.base_url}{path}", headers=headers or {}), timeout=5
            ) as response:
                return response.status, response.headers.get("Cache-Control", ""), response.read().decode()
        except urllib.error.HTTPError as error:
            with error:
                return error.code, error.headers.get("Cache-Control", ""), error.read().decode()

    def test_existing_asset_is_immutable(self) -> None:
        self.assertEqual(self.get("/assets/app-1a2b3c.js"), (200, IMMUTABLE, SCRIPT))

    def test_missing_asset_is_404_and_not_cached(self) -> None:
        for path in ("/assets/app-old.js", "/assets/nested/gone.css", "/assets/", "/assets/nested/"):
            with self.subTest(path=path):
                status, cache_control, body = self.get(path)
                self.assertEqual(status, 404)
                self.assertEqual(cache_control, "no-store")
                self.assertNotIn("shell", body)

    def test_deep_link_returns_the_app_shell(self) -> None:
        for path in ("/", "/index.html", "/projects/42/drawings", "/assets"):
            with self.subTest(path=path):
                self.assertEqual(self.get(path), (200, "no-cache", SHELL))

    def test_security_headers_stay_on_every_static_response(self) -> None:
        for path in ("/", "/assets/app-1a2b3c.js", "/assets/app-old.js"):
            with self.subTest(path=path):
                try:
                    response = OPENER.open(f"{self.base_url}{path}", timeout=5)
                except urllib.error.HTTPError as error:
                    response = error
                with response:
                    self.assertEqual(response.headers.get("X-Content-Type-Options"), "nosniff")
                    policy = response.headers.get("Content-Security-Policy", "")
                    self.assertIn("default-src 'none'", policy)
                    # Sign-in runs on the server. With no storage origin configured, the
                    # page calls its own origin only.
                    self.assertEqual(connect_sources(policy), ["'self'"])
                    self.assertIn("form-action 'self';", policy)

    def test_the_code_of_a_scanned_print_is_not_logged(self) -> None:
        token = "SyntheticScanToken0000"
        self.assertEqual(self.get(f"/q/{token}")[0], 200)
        # Signing in takes the address along. With no API to reach, the edge logs an error.
        referer = {"Referer": f"{self.base_url}/q/{token}"}
        status = self.get(f"/api/auth/login?return_to=%2Fq%2F{token}", referer)[0]
        self.assertEqual(status, 502)
        time.sleep(1)
        logs = docker("logs", self.container)
        written = logs.stdout + logs.stderr
        self.assertIn("/api/auth/login", written)
        self.assertNotIn(token, written)


if __name__ == "__main__":
    unittest.main()
