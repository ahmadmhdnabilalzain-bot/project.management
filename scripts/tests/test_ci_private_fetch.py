"""The `governance` job fetches `main` itself; in a private client copy that needs the token.

The step's script is taken from ci.yml and run against a local Git HTTP server that refuses
anonymous requests, so the test fails when the step stops authenticating.
"""

from __future__ import annotations

import base64
import os
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover - CI installs the dev requirements
    yaml = None

CI = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "ci.yml"
STEP = "Fetch main for the migration draft check"
TOKEN = "test-token"
AUTHORIZATION = "Basic " + base64.b64encode(f"x-access-token:{TOKEN}".encode()).decode()


def git(*args: str, cwd: Path) -> str:
    identity = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"]
    return subprocess.run(["git", *identity, *args], cwd=cwd, check=True, capture_output=True, text=True).stdout


def private_server(root: Path) -> type[BaseHTTPRequestHandler]:
    """A handler that serves the repositories under `root` through `git http-backend`."""

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args: object) -> None:
            pass

        def serve(self) -> None:
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            if self.headers.get("Authorization") != AUTHORIZATION:
                self.send_response(401)
                self.send_header("WWW-Authenticate", 'Basic realm="private"')
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            path, _, query = self.path.partition("?")
            env = {
                **os.environ,
                "GIT_PROJECT_ROOT": str(root),
                "GIT_HTTP_EXPORT_ALL": "1",
                "PATH_INFO": path,
                "QUERY_STRING": query,
                "REQUEST_METHOD": self.command,
                "CONTENT_TYPE": self.headers.get("Content-Type", ""),
                "CONTENT_LENGTH": str(len(body)),
                "HTTP_CONTENT_ENCODING": self.headers.get("Content-Encoding", ""),
                "GIT_PROTOCOL": self.headers.get("Git-Protocol", ""),
            }
            out = subprocess.run(["git", "http-backend"], env=env, input=body, capture_output=True, check=True).stdout
            head, _, payload = out.partition(b"\r\n\r\n")
            headers = dict(line.split(": ", 1) for line in head.decode().split("\r\n"))
            self.send_response(int(headers.pop("Status", "200").split()[0]))
            for name, value in headers.items():
                self.send_header(name, value)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        do_GET = do_POST = serve

    return Handler


@unittest.skipIf(yaml is None, "PyYAML is not installed")
class PrivateFetchTest(unittest.TestCase):
    def setUp(self):
        steps = yaml.safe_load(CI.read_text(encoding="utf-8"))["jobs"]["governance"]["steps"]
        self.step = next(step for step in steps if step.get("name") == STEP)

        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        source, self.work = root / "source", root / "work"
        source.mkdir()
        git("init", "-q", "-b", "main", cwd=source)
        git("commit", "-q", "--allow-empty", "-m", "c", cwd=source)
        self.head = git("rev-parse", "HEAD", cwd=source)
        git("clone", "-q", "--bare", str(source), str(root / "repo.git"), cwd=root)

        server = ThreadingHTTPServer(("127.0.0.1", 0), private_server(root))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.work.mkdir()
        git("init", "-q", cwd=self.work)
        git("remote", "add", "origin", f"http://127.0.0.1:{server.server_address[1]}/repo.git", cwd=self.work)

    def run_step(self, token: str) -> subprocess.CompletedProcess[str]:
        # No proxy and no user configuration: the runner has neither a helper nor a proxy.
        env = {k: v for k, v in os.environ.items() if "proxy" not in k.lower()}
        env.update(self.step["env"], GH_TOKEN=token, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
        return subprocess.run(
            ["bash", "-eo", "pipefail", "-c", self.step["run"]],
            cwd=self.work,
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
        )

    def test_the_step_fetches_main_with_the_job_token_and_stores_nothing(self):
        self.assertEqual(self.step["env"]["GH_TOKEN"], "${{ github.token }}")
        result = self.run_step(TOKEN)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(git("rev-parse", "origin/main", cwd=self.work), self.head)
        self.assertNotIn(TOKEN, (self.work / ".git" / "config").read_text(encoding="utf-8"))

    def test_a_refused_token_fails_the_step(self):
        self.assertNotEqual(self.run_step("wrong").returncode, 0)


if __name__ == "__main__":
    unittest.main()
