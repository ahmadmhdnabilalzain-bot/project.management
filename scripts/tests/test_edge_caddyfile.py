"""Behaviour of the web edge (infra/edge/Caddyfile), served by the pinned Caddy image.

`caddy validate` (CI job images) only proves that the file parses. These tests start
the real Caddy with a small web root and check what a browser would receive.

They need a Docker daemon. Without one they are skipped on a developer machine and FAIL
when CI=true, so a pipeline that lost Docker goes red instead of green.
"""

from __future__ import annotations

import contextlib
import http.client
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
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


class Upstream(BaseHTTPRequestHandler):
    """Stands for the API: takes the whole body in and says how many bytes arrived."""

    def do_PUT(self) -> None:
        expected = int(self.headers.get("Content-Length", "0"))
        received = len(self.rfile.read(expected))
        answer = str(received).encode()
        self.send_response(200 if received == expected else 400)
        self.send_header("Content-Length", str(len(answer)))
        self.end_headers()
        self.wfile.write(answer)

    def log_message(self, format: str, *args: object) -> None:
        pass


def connect_sources(policy: str) -> list[str]:
    """The sources of the policy's connect-src directive."""
    directives = dict(part.split(maxsplit=1) for part in policy.split(";") if part.strip())
    return directives["connect-src"].split()


class WebEdge(unittest.TestCase):
    base_url: str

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

        upstream = ThreadingHTTPServer(("0.0.0.0", 0), Upstream)
        threading.Thread(target=upstream.serve_forever, daemon=True).start()
        cls.addClassCleanup(upstream.server_close)
        cls.addClassCleanup(upstream.shutdown)

        container = docker(
            "run", "--detach", "--rm",
            "--publish", "127.0.0.1::10000",
            "--env", "PORT=10000",
            "--add-host", "host.docker.internal:host-gateway",
            "--env", f"API_UPSTREAM=http://host.docker.internal:{upstream.server_port}",
            "--volume", f"{CADDYFILE}:/etc/caddy/Caddyfile:ro",
            "--volume", f"{site}:/srv:ro",
            caddy_image(),
            "caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile",
        ).stdout.strip()  # fmt: skip
        cls.addClassCleanup(docker, "rm", "--force", container, check=False)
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

    def get(self, path: str) -> tuple[int, str, str]:
        """(status, Cache-Control, body) of a GET."""
        try:
            with OPENER.open(f"{self.base_url}{path}", timeout=5) as response:
                return response.status, response.headers.get("Cache-Control", ""), response.read().decode()
        except urllib.error.HTTPError as error:
            with error:
                return error.code, error.headers.get("Cache-Control", ""), error.read().decode()

    def put(self, path: str, size: int) -> int:
        """The status of an upload. The edge may answer before it has taken the whole body."""
        address = urllib.parse.urlsplit(self.base_url)
        connection = http.client.HTTPConnection(address.netloc, timeout=15)
        try:
            # A broken pipe means the edge stopped reading; its answer is still there to read.
            with contextlib.suppress(BrokenPipeError):
                connection.request("PUT", path, body=b"x" * size)
            return connection.getresponse().status
        finally:
            connection.close()

    def test_only_the_bill_of_a_tender_may_be_large(self) -> None:
        """The API takes up to 8 MiB on this one route (package.contract.ts) and 1 MiB elsewhere."""
        bill = "/api/v1/projects/p1/tenders/t1/boq-items"
        self.assertEqual(self.put(bill, 1_500_000), 200)
        self.assertEqual(self.put(bill, 8 * 1024 * 1024), 200)
        self.assertEqual(self.put(bill, 8 * 1024 * 1024 + 1), 413)
        for path in (
            "/api/v1/projects/p1/tenders/t1/criteria",
            "/api/v1/projects/p1/tenders/t1/boq-items/extra",
            "/api/v1/projects/p1/drawings/t1/boq-items",
        ):
            with self.subTest(path=path):
                self.assertEqual(self.put(path, 900_000), 200)
                self.assertEqual(self.put(path, 1_500_000), 413)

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


if __name__ == "__main__":
    unittest.main()
