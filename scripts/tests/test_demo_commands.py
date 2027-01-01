"""The demo's switch, save and reset commands, against a stand-in for Render."""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
import re
import tempfile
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
    """Render's API and the demo's own addresses, with just enough behaviour."""

    suspended: set[str] = set()
    job_status = "succeeded"
    calls: list[tuple[str, str, object]] = []

    def answer(self, body: object, status: int = 200) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:  # noqa: N802
        url = urlsplit(self.path)
        name = parse_qs(url.query).get("name", [""])[0]
        state = "suspended" if name in self.suspended else "not_suspended"
        if url.path == "/render/projects":
            self.answer([{"project": {"id": "prj-1", "name": demo.RENDER_PROJECT}}])
        elif url.path == "/render/environments":
            environment = {"id": "evm-1", "name": "demo",
                           "serviceIds": [f"srv-{n}" for n in demo.SERVICES],
                           "databasesIds": ["dpg-ours"]}  # fmt: skip
            self.answer([{"environment": environment}])
        elif url.path == "/render/services":
            self.answer([{"service": {"id": f"srv-{name}", "name": name, "suspended": state}}])
        elif url.path == "/render/postgres/dpg-ours/connection-info":
            self.answer({"internalConnectionString": "postgresql://owner:owner-test@dpg-ours-a/pm_demo"})
        elif "/jobs/" in url.path:
            self.answer({"id": "job-1", "status": self.job_status})
        elif url.path == "/render/postgres":
            self.answer([{"postgres": {"id": "dpg-ours", "name": name, "suspended": state}}])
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
        self.answer({"id": "job-1"} if self.path.endswith("/jobs") else {}, 202)

    def do_DELETE(self) -> None:  # noqa: N802
        self.calls.append(("DELETE", self.path, None))
        self.answer({})

    def log_message(self, *args: object) -> None:
        pass


class DemoCommandTest(unittest.TestCase):
    def setUp(self) -> None:
        Vendor.suspended = set()
        Vendor.calls = []
        Vendor.job_status = "succeeded"
        server = ThreadingHTTPServer(("127.0.0.1", 0), Vendor)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f"http://127.0.0.1:{server.server_address[1]}"
        folder = tempfile.TemporaryDirectory()  # the run lock lies beside the state file
        self.addCleanup(folder.cleanup)
        environment = {
            "RENDER_API_BASE": f"{base}/render",
            "RENDER_API_KEY": "render-test-value",
            "DEMO_WEB_URL": base,
            "DEMO_AUTH_URL": base,
            "DEMO_FILES_URL": base,
            "NO_PROXY": "127.0.0.1",
            "DEMO_STATE_FILE": str(Path(folder.name) / "no-such-state.json"),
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

    def test_off_suspends_every_part_and_the_database_last(self) -> None:
        code, output = self.run_command("off")
        self.assertEqual(code, 0, output)
        parts = self.posted()
        self.assertEqual(len(parts), len(demo.SERVICES) + 1)
        self.assertTrue(all(path.endswith("/suspend") for path in parts))
        self.assertEqual(parts[-1], "/render/postgres/dpg-ours/suspend")

    def test_every_place_names_the_same_render_project(self) -> None:
        root = Path(__file__).resolve().parents[2]
        blueprint = (root / "render.yaml").read_text(encoding="utf-8")
        listed = blueprint.split("\nprojects:\n", 1)[1].split("environments:", 1)[0]
        self.assertEqual(re.findall(r"- name: (\S+)", listed), [demo.RENDER_PROJECT])
        for place in (
            "render.yaml",
            "scripts/demo/render_up.py",
            "docs/deployment/demo-render-neon.md",
        ):
            text = (root / place).read_text(encoding="utf-8")
            named = set(re.findall(r"mubinflow-project[\w-]*", text))
            with self.subTest(place=place):
                self.assertEqual(named, {demo.RENDER_PROJECT})

    def test_the_demo_switches_off_no_module_that_a_preview_area_needs(self) -> None:
        """A switched-off module takes its whole area away, menu and pages, without a word."""
        root = Path(__file__).resolve().parents[2]
        needed = {
            module
            for area in (root / "apps/web/src/features/showcase").glob("[!_]*/area.ts")
            for module in re.findall(r"moduleId: '([\w-]+)'", area.read_text(encoding="utf-8"))
        }
        blueprint = (root / "render.yaml").read_text(encoding="utf-8")
        values = re.findall(r"- key: MODULES_DISABLED\n\s+value: (.+)", blueprint)
        disabled = {name.strip(" '\"") for value in values for name in value.split(",")}
        self.assertIn("quality", needed)
        self.assertEqual(needed & disabled, set())

    def test_a_service_outside_the_demo_project_is_never_touched(self) -> None:
        with mock.patch.object(demo, "SERVICES", (*demo.SERVICES, "another-app")):
            with mock.patch.object(Vendor, "do_GET", self.project_without_another_app()):
                code, output = self.run_command("off")
        self.assertEqual(code, 1)
        self.assertIn("Nothing is touched outside it", output)
        self.assertFalse([p for p in self.posted() if "another-app" in p])
        self.assertEqual(len(self.posted()), len(demo.SERVICES) + 1)  # every part of ours

    def project_without_another_app(self):
        answer_as_usual = Vendor.do_GET

        def do_get(handler: Vendor) -> None:
            if urlsplit(handler.path).path == "/render/environments":
                environment = {"id": "evm-1", "name": "demo", "databasesIds": ["dpg-ours"],
                               "serviceIds": [f"srv-{n}" for n in demo.SERVICES if n != "another-app"]}  # fmt: skip
                handler.answer([{"environment": environment}])
            else:
                answer_as_usual(handler)

        return do_get

    def test_off_goes_on_past_a_missing_part_and_a_refusal_and_then_fails(self) -> None:
        answer_get, answer_post = Vendor.do_GET, Vendor.do_POST

        def do_get(handler: Vendor) -> None:
            if "name=pm-demo-worker" in handler.path:
                handler.answer([])
            else:
                answer_get(handler)

        def do_post(handler: Vendor) -> None:
            if handler.path.endswith("srv-pm-demo-api/suspend"):
                handler.answer({"message": "refused"}, 500)
            else:
                answer_post(handler)

        with mock.patch.object(Vendor, "do_GET", do_get), mock.patch.object(Vendor, "do_POST", do_post):
            code, output = self.run_command("off")
        self.assertEqual(code, 1, output)
        self.assertIn("not there pm-demo-worker", output)
        self.assertIn("Still running and billed", output)
        self.assertIn("pm-demo-api", output)
        self.assertIn("/render/postgres/dpg-ours/suspend", self.posted())
        self.assertEqual(len(self.posted()), len(demo.SERVICES) - 1)  # all but the two

    def test_off_needs_no_state_file_and_no_readable_one(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            broken = Path(folder) / "state.json"
            broken.write_text("{not json")
            with mock.patch.dict(os.environ, {"DEMO_STATE_FILE": str(broken)}):
                code, output = self.run_command("off")
        self.assertEqual(code, 0, output)

    def test_a_new_key_is_kept_in_the_state_file(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "state.json"
            path.write_text(json.dumps({"secrets": {"DEMO_ACCESS_KEY": "old"}, "people": {}}))
            with mock.patch.dict(os.environ, {"DEMO_STATE_FILE": str(path)}):
                code, output = self.run_command("key")
            kept = json.loads(path.read_text())
        self.assertEqual(code, 0, output)
        [new] = {body["value"] for method, _, body in Vendor.calls if method == "PUT"}
        self.assertEqual(kept["secrets"]["DEMO_ACCESS_KEY"], new)
        self.assertEqual(kept["people"]["DEMO_ACCESS_KEY"], new)

    def test_a_database_outside_the_demo_project_is_never_touched(self) -> None:
        answer_as_usual = Vendor.do_GET

        def do_get(handler: Vendor) -> None:
            if urlsplit(handler.path).path == "/render/postgres":
                other = {"id": "dpg-another", "name": demo.DATABASE, "suspended": "not_suspended"}
                handler.answer([{"postgres": other}])
            else:
                answer_as_usual(handler)

        with mock.patch.object(Vendor, "do_GET", do_get):
            for command in ("off", "save", "reset"):
                code, output = self.run_command(command)
                self.assertEqual(code, 1, output)
                self.assertIn("Nothing is touched outside it", output)
        self.assertFalse([path for path in self.posted() if "dpg-another" in path or "/jobs" in path])

    def test_on_resumes_only_what_is_off_the_database_first(self) -> None:
        Vendor.suspended = {"pm-demo-worker", "pm-demo-db"}
        code, output = self.run_command("on")
        self.assertEqual(code, 0, output)
        self.assertEqual(
            self.posted(),
            ["/render/postgres/dpg-ours/resume", "/render/services/srv-pm-demo-worker/resume"],
        )
        self.assertIn("ok   sign-in", output)

    def test_save_and_reset_are_jobs_made_while_nothing_else_is_connected(self) -> None:
        for command in ("age", "save", "reset"):
            Vendor.calls = []
            code, output = self.run_command(command)
            self.assertEqual(code, 0, output)
            [job] = [body for _, path, body in Vendor.calls if path.endswith("/jobs")]
            self.assertEqual(job, {"startCommand": f"sh /admin/admin.sh {command}"})
            before = self.posted()[: self.posted().index("/render/services/srv-pm-demo-admin/env-vars/DEMO_ADMIN_DATABASE_URL")]
            self.assertEqual(
                sorted(before),
                sorted(f"/render/services/srv-{n}/suspend" for n in demo.DATABASE_USERS),
            )
            resumed = [path for path in self.posted() if path.endswith("/resume")]
            self.assertEqual(resumed, [f"/render/services/srv-{n}/resume" for n in demo.DATABASE_USERS])
            self.assertNotIn("owner-test", output)

    def test_the_owners_address_is_on_the_service_only_while_the_job_is_made(self) -> None:
        code, output = self.run_command("save")
        self.assertEqual(code, 0, output)
        variable = "/render/services/srv-pm-demo-admin/env-vars/DEMO_ADMIN_DATABASE_URL"
        around = [(method, path) for method, path, _ in Vendor.calls if "srv-pm-demo-admin" in path]
        self.assertEqual(
            around,
            [("PUT", variable), ("POST", "/render/services/srv-pm-demo-admin/jobs"), ("DELETE", variable)],
        )

    def test_a_failed_job_still_leaves_the_demo_running(self) -> None:
        Vendor.job_status = "failed"
        code, output = self.run_command("reset")
        self.assertEqual(code, 1, output)
        self.assertIn("read its log in Render", output)
        resumed = [path for path in self.posted() if path.endswith("/resume")]
        self.assertEqual(len(resumed), len(demo.DATABASE_USERS))

    def test_the_rights_a_copy_is_given_are_those_of_the_role_script(self) -> None:
        script = (ROOT / "infra/neon/01-app-roles.sql").read_text(encoding="utf-8")
        granted = re.search(r"GRANT CONNECT ON DATABASE %I TO (pm_app[a-z_, ]+)'", script)
        jobs = (ROOT / "infra/render/admin/admin.sh").read_text(encoding="utf-8")
        self.assertIn(f'APP_CONNECTS="{granted[1]}"', jobs)

    def test_a_reset_refuses_what_does_not_hold_the_demo_and_names_no_password(self) -> None:
        jobs = (ROOT / "infra/render/admin/admin.sh").read_text(encoding="utf-8")
        reset = jobs.split("\nreset)", 1)[1].split(";;", 1)[0]
        self.assertLess(reset.index("is_demo app_prepared"), reset.index("replace app_next app"))
        seed = (ROOT / "infra/render/demo/seed.sql").read_text(encoding="utf-8")
        self.assertIn("'Cedar Plateau (demo)'", seed)
        self.assertIn('[ "$found" = "Cedar Plateau (demo)" ]', jobs)

    def test_the_state_file_gives_the_addresses_and_the_environment_wins(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "state.json"
            path.write_text(json.dumps({"addresses": {"DEMO_WEB_URL": "https://elsewhere.invalid"},
                                        "people": {"DEMO_PASSWORD_CLIENT": "test-value"}}))  # fmt: skip
            with mock.patch.dict(os.environ, {"DEMO_STATE_FILE": str(path)}):
                demo.use_state()
                self.assertNotEqual(os.environ["DEMO_WEB_URL"], "https://elsewhere.invalid")
                self.assertEqual(os.environ["DEMO_PASSWORD_CLIENT"], "test-value")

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

    def test_without_a_key_a_stand_in_is_sent_for_a_proxy_to_replace(self) -> None:
        del os.environ["RENDER_API_KEY"]
        sent: list[str] = []
        answer_as_usual = Vendor.do_GET

        def do_get(handler: Vendor) -> None:
            sent.append(handler.headers.get("Authorization", ""))
            answer_as_usual(handler)

        with mock.patch.object(Vendor, "do_GET", do_get):
            code, output = self.run_command("status")
        self.assertEqual(code, 0, output)
        self.assertEqual(set(sent), {"Bearer added-by-proxy"})


if __name__ == "__main__":
    unittest.main()
