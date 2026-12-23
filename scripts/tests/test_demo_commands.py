"""The demo's switch and reset commands, against a stand-in for Render and Neon."""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("demo_commands", ROOT / "scripts" / "demo" / "demo.py")
demo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(demo)


class Vendor(BaseHTTPRequestHandler):
    """Both vendors' APIs and the demo's own addresses, with just enough behaviour."""

    suspended: set[str] = set()
    calls: list[tuple[str, str, object]] = []
    parent_of_showing = "br-main"

    def answer(self, body: object, status: int = 200) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:  # noqa: N802
        url = urlsplit(self.path)
        name = parse_qs(url.query).get("name", [""])[0]
        if url.path == "/render/services":
            state = "suspended" if name in self.suspended else "not_suspended"
            self.answer([{"service": {"id": f"srv-{name}", "name": name, "suspended": state}}])
        elif url.path == "/render/key-value":
            state = "suspended" if name in self.suspended else "available"
            self.answer([{"keyValue": {"id": f"red-{name}", "name": name, "status": state}}])
        elif url.path == "/neon/projects/p1/branches":
            self.answer({"branches": [
                {"id": "br-main", "name": "main"},
                {"id": "br-show", "name": "showing", "parent_id": self.parent_of_showing},
            ]})  # fmt: skip
        elif url.path == "/neon/projects/p1/branches/br-show":
            self.answer({"branch": {"current_state": "ready"}})
        else:
            self.answer({})

    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length)) if length else None
        self.calls.append(("POST", self.path, body))
        self.answer({}, 202)

    def log_message(self, *args: object) -> None:
        pass


class DemoCommandTest(unittest.TestCase):
    def setUp(self) -> None:
        Vendor.suspended = set()
        Vendor.calls = []
        Vendor.parent_of_showing = "br-main"
        server = ThreadingHTTPServer(("127.0.0.1", 0), Vendor)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f"http://127.0.0.1:{server.server_address[1]}"
        environment = {
            "RENDER_API_BASE": f"{base}/render",
            "NEON_API_BASE": f"{base}/neon",
            "RENDER_API_KEY": "render-test-value",
            "NEON_API_KEY": "neon-test-value",
            "NEON_PROJECT_ID": "p1",
            "DEMO_WEB_URL": base,
            "DEMO_AUTH_URL": base,
            "DEMO_FILES_URL": base,
            "NO_PROXY": "127.0.0.1",
        }
        patch = mock.patch.dict(os.environ, environment)
        patch.start()
        self.addCleanup(patch.stop)

    def run_command(self, command: str) -> tuple[int, str]:
        output = io.StringIO()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            code = demo.main([command])
        return code, output.getvalue()

    def posted(self) -> list[str]:
        return [path for _, path, _ in Vendor.calls]

    def test_off_suspends_every_part_and_the_key_value_stores_last(self) -> None:
        code, _ = self.run_command("off")
        self.assertEqual(code, 0)
        self.assertEqual(len(self.posted()), len(demo.SERVICES) + len(demo.KEY_VALUE))
        self.assertTrue(all(path.endswith("/suspend") for path in self.posted()))
        self.assertIn("/key-value/", self.posted()[-1])

    def test_on_resumes_only_what_is_off_and_then_checks(self) -> None:
        Vendor.suspended = {"pm-demo-worker", "pm-demo-valkey"}
        code, output = self.run_command("on")
        self.assertEqual(code, 0, output)
        self.assertEqual(
            self.posted(),
            ["/render/key-value/red-pm-demo-valkey/resume", "/render/services/srv-pm-demo-worker/resume"],
        )
        self.assertIn("ok   sign-in", output)

    def test_reset_restores_the_showing_branch_from_the_prepared_one(self) -> None:
        code, output = self.run_command("reset")
        self.assertEqual(code, 0, output)
        self.assertEqual(
            Vendor.calls,
            [("POST", "/neon/projects/p1/branches/br-show/restore", {"source_branch_id": "br-main"})],
        )

    def test_reset_leaves_a_branch_of_another_origin_alone(self) -> None:
        Vendor.parent_of_showing = "br-other"
        code, output = self.run_command("reset")
        self.assertEqual(code, 1)
        self.assertEqual(Vendor.calls, [])
        self.assertIn("not touched", output)

    def test_a_missing_key_is_named_and_nothing_is_called(self) -> None:
        del os.environ["RENDER_API_KEY"]
        code, output = self.run_command("off")
        self.assertEqual(code, 1)
        self.assertIn("RENDER_API_KEY", output)
        self.assertEqual(Vendor.calls, [])


if __name__ == "__main__":
    unittest.main()
