"""The demo's switch, save and reset commands, against a stand-in for Render and the database."""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
import re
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
        self.answer({}, 202)

    def log_message(self, *args: object) -> None:
        pass


class DemoCommandTest(unittest.TestCase):
    def setUp(self) -> None:
        Vendor.suspended = set()
        Vendor.calls = []
        server = ThreadingHTTPServer(("127.0.0.1", 0), Vendor)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f"http://127.0.0.1:{server.server_address[1]}"
        environment = {
            "RENDER_API_BASE": f"{base}/render",
            "RENDER_API_KEY": "render-test-value",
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
        # The database: what exists in it, and what was run on it.
        self.databases = {"pm_demo", "app", "keycloak", "app_prepared", "keycloak_prepared"}
        self.sql: list[str] = []
        database = mock.patch.object(demo, "psql", self.fake_psql)
        database.start()
        self.addCleanup(database.stop)

    def fake_psql(self, sql: str) -> str:
        if sql.startswith("SELECT datname"):
            return "\n".join(sorted(self.databases))
        self.sql.append(sql)
        # Copies are only taken while nothing is connected: every user was suspended first.
        suspended = [path.split("/")[-2] for path in self.posted() if path.endswith("/suspend")]
        self.assertEqual(sorted(suspended), sorted(f"srv-{n}" for n in demo.DATABASE_USERS))
        return ""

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
                environment = {"id": "evm-1", "name": "demo", "databasesIds": ["dpg-ours"],
                               "serviceIds": [f"srv-{n}" for n in demo.SERVICES if n != "another-app"]}  # fmt: skip
                handler.answer([{"environment": environment}])
            else:
                answer_as_usual(handler)

        return do_get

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
        self.assertEqual((Vendor.calls, self.sql), ([], []))

    def test_on_resumes_only_what_is_off_the_database_first(self) -> None:
        Vendor.suspended = {"pm-demo-worker", "pm-demo-db"}
        code, output = self.run_command("on")
        self.assertEqual(code, 0, output)
        self.assertEqual(
            self.posted(),
            ["/render/postgres/dpg-ours/resume", "/render/services/srv-pm-demo-worker/resume"],
        )
        self.assertIn("ok   sign-in", output)

    def test_save_copies_each_database_aside_and_resumes_what_it_stopped(self) -> None:
        code, output = self.run_command("save")
        self.assertEqual(code, 0, output)
        self.assertEqual(len(self.sql), 2)
        self.assertIn("CREATE DATABASE app_prepared TEMPLATE app OWNER pm_migrator;", self.sql[0])
        self.assertIn("CREATE DATABASE keycloak_prepared TEMPLATE keycloak OWNER keycloak;", self.sql[1])
        self.assertNotIn("GRANT CONNECT", "".join(self.sql))  # nobody signs in to a copy
        resumed = [path for path in self.posted() if path.endswith("/resume")]
        self.assertEqual(resumed, [f"/render/services/srv-{n}/resume" for n in demo.DATABASE_USERS])

    def test_reset_replaces_each_database_by_its_copy_and_gives_the_rights_again(self) -> None:
        code, output = self.run_command("reset")
        self.assertEqual(code, 0, output)
        self.assertIn("DROP DATABASE IF EXISTS app WITH (FORCE);", self.sql[0])
        self.assertIn("CREATE DATABASE app TEMPLATE app_prepared OWNER pm_migrator;", self.sql[0])
        self.assertIn("GRANT CONNECT ON DATABASE app TO CURRENT_USER, pm_app,", self.sql[0])
        self.assertIn("GRANT CONNECT ON DATABASE keycloak TO CURRENT_USER, keycloak;", self.sql[1])
        for sql in self.sql:  # the prepared state is only ever read
            self.assertNotRegex(sql, r"DROP DATABASE IF EXISTS \w+_prepared")

    def test_reset_throws_nothing_away_without_a_prepared_state(self) -> None:
        self.databases.remove("keycloak_prepared")
        code, output = self.run_command("reset")
        self.assertEqual(code, 1)
        self.assertIn("demo.py save", output)
        self.assertEqual((Vendor.calls, self.sql), ([], []))

    def test_a_copy_that_fails_still_leaves_the_demo_running(self) -> None:
        def refuse(sql: str) -> str:
            if sql.startswith("SELECT datname"):
                return "\n".join(sorted(self.databases))
            raise demo.DemoError("The database refused.")

        with mock.patch.object(demo, "psql", refuse):
            code, output = self.run_command("reset")
        self.assertEqual(code, 1, output)
        resumed = [path for path in self.posted() if path.endswith("/resume")]
        self.assertEqual(len(resumed), len(demo.DATABASE_USERS))

    def test_the_rights_it_gives_again_are_those_of_the_role_scripts(self) -> None:
        script = (ROOT / "infra/neon/01-app-roles.sql").read_text(encoding="utf-8")
        granted = re.search(r"GRANT CONNECT ON DATABASE %I TO (pm_app[a-z_, ]+)'", script)
        self.assertEqual(tuple(granted[1].split(", ")), demo.DATABASES["app"][1])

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
