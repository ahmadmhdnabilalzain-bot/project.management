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
    neon_name = "pm-demo"
    computes: dict[str, str] = {}

    def answer(self, body: object, status: int = 200) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:  # noqa: N802
        url = urlsplit(self.path)
        name = parse_qs(url.query).get("name", [""])[0]
        ours = [f"srv-{n}" for n in demo.SERVICES]
        if url.path == "/render/projects":
            self.answer([{"project": {"id": "prj-1", "name": demo.RENDER_PROJECT}}])
        elif url.path == "/render/environments":
            self.answer([{"environment": {"id": "evm-1", "name": "demo", "serviceIds": ours}}])  # fmt: skip
        elif url.path == "/neon/projects/p1":
            self.answer({"project": {"name": self.neon_name}})
        elif url.path == "/neon/projects/p1/endpoints":
            self.answer({"endpoints": [{"id": k, "current_state": v} for k, v in self.computes.items()]})
        elif url.path == "/render/services":
            state = "suspended" if name in self.suspended else "not_suspended"
            self.answer([{"service": {"id": f"srv-{name}", "name": name, "suspended": state}}])
        elif url.path == "/neon/projects/p1/branches":
            self.answer({"branches": [
                {"id": "br-main", "name": "main"},
                {"id": "br-show", "name": "showing", "parent_id": self.parent_of_showing},
            ]})  # fmt: skip
        elif url.path == "/neon/projects/p1/branches/br-show":
            self.answer({"branch": {"current_state": "ready"}})
        else:
            self.answer({})

    def do_PUT(self) -> None:  # noqa: N802
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.calls.append(("PUT", self.path, body))
        self.answer({})

    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length)) if length else None
        self.calls.append(("POST", self.path, body))
        if "/endpoints/" in self.path:
            self.computes[self.path.split("/")[-2]] = "idle"
        self.answer({}, 202)

    def log_message(self, *args: object) -> None:
        pass


class DemoCommandTest(unittest.TestCase):
    def setUp(self) -> None:
        Vendor.suspended = set()
        Vendor.calls = []
        Vendor.parent_of_showing = "br-main"
        Vendor.neon_name = "pm-demo"
        Vendor.computes = {"ep-main": "active", "ep-showing": "idle"}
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
        absent = mock.patch.object(demo, "DATA_PROGRAM", ROOT / "no-such-program.py")
        absent.start()
        self.addCleanup(absent.stop)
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

    def test_off_suspends_every_part_then_lets_the_databases_sleep(self) -> None:
        code, output = self.run_command("off")
        self.assertEqual(code, 0, output)
        parts = len(demo.SERVICES)
        self.assertEqual(len(self.posted()), parts + 1)
        self.assertTrue(all(path.endswith("/suspend") for path in self.posted()))
        self.assertIn("pm-demo-valkey", self.posted()[parts - 1])  # started first, stopped last
        self.assertEqual(self.posted()[-1], "/neon/projects/p1/endpoints/ep-main/suspend")
        self.assertIn("2 computes idle", output)

    def test_a_service_outside_the_demo_project_is_never_touched(self) -> None:
        with mock.patch.object(demo, "SERVICES", (*demo.SERVICES, "another-app")):
            with mock.patch.object(Vendor, "do_GET", self.project_without_another_app()):
                code, output = self.run_command("off")
        self.assertEqual(code, 1)
        self.assertIn("Nothing is touched outside it", output)
        self.assertEqual(Vendor.calls, [])

    def project_without_another_app(self):
        answer_as_usual = Vendor.do_GET

        def do_get(handler: Vendor) -> None:
            if urlsplit(handler.path).path == "/render/environments":
                environment = {"id": "evm-1", "name": "demo",
                               "serviceIds": [f"srv-{n}" for n in demo.SERVICES if n != "another-app"]}  # fmt: skip
                handler.answer([{"environment": environment}])
            else:
                answer_as_usual(handler)

        return do_get

    def test_another_neon_project_is_refused(self) -> None:
        Vendor.neon_name = "somebody-elses-app"
        code, output = self.run_command("reset")
        self.assertEqual(code, 1)
        self.assertIn("not touched", output)
        self.assertEqual(Vendor.calls, [])

    def test_on_resumes_only_what_is_off_and_then_checks(self) -> None:
        Vendor.suspended = {"pm-demo-worker", "pm-demo-valkey"}
        code, output = self.run_command("on")
        self.assertEqual(code, 0, output)
        self.assertEqual(
            self.posted(),
            ["/render/services/srv-pm-demo-valkey/resume", "/render/services/srv-pm-demo-worker/resume"],
        )
        self.assertIn("ok   sign-in", output)

    def test_reset_restores_the_showing_branch_from_the_prepared_one(self) -> None:
        code, output = self.run_command("reset")
        self.assertEqual(code, 0, output)
        self.assertEqual(
            Vendor.calls,
            [("POST", "/neon/projects/p1/branches/br-show/restore", {"source_branch_id": "br-main"})],
        )

    def test_reset_enters_the_records_again_after_restoring(self) -> None:
        ran: list[list[str]] = []
        with mock.patch.object(demo, "DATA_PROGRAM", Path(__file__)):
            with mock.patch.object(demo, "data_program", lambda *args: ran.append(list(args))):
                with mock.patch.dict(os.environ, {"DEMO_PASSWORD_CONSULTANT": "test-value"}):
                    code, output = self.run_command("reset")
        self.assertEqual(code, 0, output)
        self.assertEqual(ran, [[]])
        self.assertEqual(len(Vendor.calls), 1)

    def test_reset_throws_nothing_away_without_the_passwords(self) -> None:
        with mock.patch.object(demo, "DATA_PROGRAM", Path(__file__)):
            os.environ.pop("DEMO_PASSWORD_CONSULTANT", None)
            code, output = self.run_command("reset")
        self.assertEqual(code, 1)
        self.assertIn("DEMO_PASSWORD", output)
        self.assertEqual(Vendor.calls, [])

    def test_reset_leaves_a_branch_of_another_origin_alone(self) -> None:
        Vendor.parent_of_showing = "br-other"
        code, output = self.run_command("reset")
        self.assertEqual(code, 1)
        self.assertEqual(Vendor.calls, [])
        self.assertIn("not touched", output)

    def test_key_gives_both_edges_the_same_new_key_and_shows_the_link(self) -> None:
        code, output = self.run_command("key")
        self.assertEqual(code, 0, output)
        puts = [(path, body["value"]) for method, path, body in Vendor.calls if method == "PUT"]
        self.assertEqual(
            [path for path, _ in puts],
            [
                "/render/services/srv-pm-demo-auth/env-vars/DEMO_ACCESS_KEY",
                "/render/services/srv-pm-demo-web/env-vars/DEMO_ACCESS_KEY",
            ],
        )
        key = puts[0][1]
        self.assertEqual(puts[1][1], key)
        self.assertGreaterEqual(len(key), 32)
        self.assertRegex(key, r"^[A-Za-z0-9_-]+$")
        self.assertEqual(
            [path for method, path, _ in Vendor.calls if method == "POST"],
            ["/render/services/srv-pm-demo-auth/deploys", "/render/services/srv-pm-demo-web/deploys"],
        )
        self.assertIn(f"/?key={key}", output)

        Vendor.calls = []
        self.assertNotIn(key, self.run_command("key")[1])

    def test_check_sends_the_key_to_the_web_app_and_never_prints_it(self) -> None:
        seen: list[str | None] = []
        answer_as_usual = Vendor.do_GET

        def do_get(handler: Vendor) -> None:
            if handler.path == "/api/ready":
                seen.append(handler.headers.get("Cookie"))
            answer_as_usual(handler)

        os.environ["DEMO_ACCESS_KEY"] = "a-test-value"
        with mock.patch.object(Vendor, "do_GET", do_get):
            code, output = self.run_command("check")
        self.assertEqual(code, 0, output)
        self.assertEqual(seen, ["pm_demo_key=a-test-value"])
        self.assertNotIn("a-test-value", output)

    def test_check_without_the_key_says_what_it_left_out(self) -> None:
        os.environ.pop("DEMO_ACCESS_KEY", None)
        code, output = self.run_command("check")
        self.assertEqual(code, 0, output)
        self.assertIn("API not checked", output)

    def test_a_missing_key_is_named_and_nothing_is_called(self) -> None:
        del os.environ["RENDER_API_KEY"]
        code, output = self.run_command("off")
        self.assertEqual(code, 1)
        self.assertIn("RENDER_API_KEY", output)
        self.assertEqual(Vendor.calls, [])


if __name__ == "__main__":
    unittest.main()
