"""render_up.py against a stand-in for Render: what it makes, repeats, refuses and shows."""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("render_up", ROOT / "scripts" / "demo" / "render_up.py")
up = importlib.util.module_from_spec(spec)
spec.loader.exec_module(up)
demo = up.demo


class Fake(up.Plan):
    """The plan's stand-in, which also remembers what it was asked."""

    def __init__(self) -> None:
        self.asked: list[tuple[str, str, object]] = []
        self.deploy_status = "live"
        super().__init__("a-branch")

    def answer(self, method: str, url: str, key: str, body: object = None):
        path = url.split("/v1/", 1)[-1]
        self.asked.append((method, path, body))
        answer = super().answer(method, url, key, body)
        if "/deploys/" in path:
            return {"id": "<id>", "status": self.deploy_status}
        return answer

    def made_services(self) -> list[str]:
        return [body["name"] for method, path, body in self.asked
                if method == "POST" and path == "services"]  # fmt: skip


class RenderUpTest(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.state = Path(folder.name) / "state.json"
        environment = mock.patch.dict(os.environ, {"DEMO_STATE_FILE": str(self.state)})
        environment.start()
        self.addCleanup(environment.stop)
        real = demo.request
        self.addCleanup(setattr, demo, "request", real)

    def run_up(self, fake: Fake) -> str:
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            fake.run()
        return output.getvalue()

    def test_it_makes_every_service_of_the_file_inside_the_project(self) -> None:
        fake = Fake()
        self.run_up(fake)
        self.assertEqual(fake.made_services(), [s["name"] for s in up.blueprint()["services"]])
        for method, path, body in fake.asked:
            if method == "POST" and path in ("services", "postgres"):
                self.assertEqual(body["environmentId"], "<environment>", body["name"])

    def test_the_database_is_private_and_is_reached_by_its_private_address(self) -> None:
        fake = Fake()
        self.run_up(fake)
        [database] = [body for m, path, body in fake.asked if m == "POST" and path == "postgres"]
        self.assertEqual(database["ipAllowList"], [])
        api = next(body for m, path, body in fake.asked
                   if m == "PUT" and path == "services/<pm-demo-api>/env-vars")  # fmt: skip
        values = {item["key"]: item["value"] for item in api}
        self.assertRegex(values["DATABASE_URL"], r"^postgresql://pm_app:[0-9a-f]{48}@<database-host>/app$")
        self.assertEqual(values["VALKEY_URL"].rsplit("@", 1)[1], "pm-demo-valkey:6379")

    def test_a_second_run_makes_nothing_and_keeps_every_password(self) -> None:
        fake = Fake()
        self.run_up(fake)
        first = json.loads(self.state.read_text())["secrets"]
        fake.asked = []
        self.run_up(fake)
        self.assertEqual(fake.made_services(), [])
        self.assertNotIn(("POST", "postgres"), [(m, p) for m, p, _ in fake.asked])
        self.assertEqual(json.loads(self.state.read_text())["secrets"], first)

    def test_no_password_or_key_is_ever_printed_and_the_file_is_the_owners_alone(self) -> None:
        output = self.run_up(Fake())
        kept = json.loads(self.state.read_text())["secrets"]
        for name, value in kept.items():
            if name != "EVENTS_PUBLIC":
                self.assertNotIn(value, output, name)
        self.assertEqual(stat.S_IMODE(self.state.stat().st_mode), 0o600)

    def test_a_job_variable_is_removed_again(self) -> None:
        fake = Fake()
        self.run_up(fake)
        put = [p for m, p, _ in fake.asked if m == "PUT" and "/env-vars/" in p]
        removed = [p for m, p, _ in fake.asked if m == "DELETE"]
        self.assertEqual(sorted(put), sorted(removed))
        self.assertTrue(put)

    def test_the_database_work_comes_before_the_api_and_the_seed_after_it(self) -> None:
        fake = Fake()
        self.run_up(fake)
        order = [body["startCommand"] if path.endswith("/jobs") else path
                 for method, path, body in fake.asked
                 if method == "POST" and (path.endswith("/jobs") or path.endswith("/deploys"))]  # fmt: skip
        api = order.index("services/<pm-demo-api>/deploys")
        self.assertLess(order.index("sh /admin/admin.sh roles"), api)
        self.assertLess(api, order.index("sh /admin/admin.sh seed"))
        self.assertLess(order.index("sh /admin/admin.sh seed"),
                        order.index("services/<pm-demo-keycloak>/deploys"))  # fmt: skip

    def test_a_service_of_that_name_elsewhere_stops_the_run(self) -> None:
        fake = Fake()
        fake.made["pm-demo-web"] = {"id": "srv-somebody-elses", "name": "pm-demo-web"}
        with self.assertRaisesRegex(demo.DemoError, "nothing is touched there"):
            self.run_up(fake)
        self.assertEqual(fake.made_services(), [])

    def test_the_first_failed_deploy_stops_the_run(self) -> None:
        fake = Fake()
        fake.deploy_status = "build_failed"
        with self.assertRaisesRegex(demo.DemoError, "build_failed"):
            self.run_up(fake)
        self.assertEqual(len([p for m, p, _ in fake.asked if m == "POST" and p.endswith("/deploys")]), 1)

    def test_the_plan_writes_nothing_and_calls_nothing(self) -> None:
        def never(*args: object, **kwargs: object) -> None:
            raise AssertionError("the plan called out")

        output = io.StringIO()
        with mock.patch("urllib.request.urlopen", never), contextlib.redirect_stdout(output):
            self.assertEqual(up.main(["--plan"]), 0)
        self.assertIn("nothing was called", output.getvalue())
        self.assertFalse(self.state.exists())


if __name__ == "__main__":
    unittest.main()
