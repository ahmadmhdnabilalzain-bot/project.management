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

    def created_first(self) -> str:
        return next(body["name"] for method, path, body in self.asked
                    if method == "POST" and path in ("services", "postgres"))  # fmt: skip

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
        self.assertEqual(sorted(fake.made_services()),
                         sorted(s["name"] for s in up.blueprint()["services"]))  # fmt: skip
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

    def test_a_second_run_gives_an_existing_part_the_command_of_the_file(self) -> None:
        fake = Fake()
        self.run_up(fake)
        fake.asked = []
        self.run_up(fake)
        # Nothing differs: nothing is changed.
        self.assertNotIn("PATCH", [method for method, _, _ in fake.asked])
        old = """sh -c 'exec valkey-server --requirepass "$VALKEY_PASSWORD"'"""
        fake.made["pm-demo-valkey"]["serviceDetails"]["envSpecificDetails"] = {"dockerCommand": old}
        fake.asked = []
        output = self.run_up(fake)
        [(path, body)] = [(p, b) for m, p, b in fake.asked if m == "PATCH"]
        self.assertEqual(path, "services/<pm-demo-valkey>")
        wanted = next(s for s in up.blueprint()["services"] if s["name"] == "pm-demo-valkey")
        self.assertEqual(body["serviceDetails"],
                         {"envSpecificDetails": {"dockerCommand": wanted["dockerCommand"]}})
        self.assertIn("command of pm-demo-valkey brought up to date", output)
        order = [(m, p) for m, p, _ in fake.asked]
        self.assertLess(order.index(("PATCH", path)),
                        order.index(("POST", f"{path}/deploys")))

    def test_the_file_store_is_used_only_after_three_good_answers_in_a_row(self) -> None:
        class Waking(Fake):
            answers_of_files = [False, True, False, True, True, True]
            good_before_storage = 0

            def probe(self, url: str) -> bool:
                if "files" not in url:
                    return True
                good = self.answers_of_files.pop(0)
                self.good_before_storage = self.good_before_storage + 1 if good else 0
                return good

            def storage(self, url: str, kept: dict[str, str]) -> None:
                assert self.good_before_storage == 3 and not self.answers_of_files

        with mock.patch.object(demo, "PAUSE_SECONDS", 0):
            self.run_up(Waking())

    def test_an_address_that_never_answers_stops_the_run_with_the_reason(self) -> None:
        class Silent(Fake):
            def probe(self, url: str) -> bool:
                return False

        with mock.patch.object(up, "ANSWER_SECONDS", 0), mock.patch.object(demo, "PAUSE_SECONDS", 0):
            with self.assertRaisesRegex(demo.DemoError, "does not answer 200.*--from"):
                self.run_up(Silent())

    def test_a_run_from_a_step_leaves_what_is_before_it_alone(self) -> None:
        fake = Fake()
        self.run_up(fake)
        fake.asked = []
        with contextlib.redirect_stdout(io.StringIO()):
            fake.run(start="storage")
        posts = [path for method, path, _ in fake.asked if method == "POST"]
        self.assertEqual(
            posts, [f"services/<pm-demo-{name}>/deploys" for name in ("renderer", "worker", "web")]
        )

    def test_a_run_from_a_step_refuses_a_demo_that_is_not_there(self) -> None:
        self.state.write_text(json.dumps({"secrets": up.make_secrets({})}))
        with self.assertRaisesRegex(demo.DemoError, "Run without --from"):
            with contextlib.redirect_stdout(io.StringIO()):
                Fake().run(start="storage")

    def test_only_deploys_the_named_parts_and_touches_nothing_else(self) -> None:
        fake = Fake()
        self.run_up(fake)
        self.state.unlink()
        fake.asked = []
        with contextlib.redirect_stdout(io.StringIO()):
            fake.only(["pm-demo-keycloak", "pm-demo-web"])
        changing = [(method, path) for method, path, _ in fake.asked if method != "GET"]
        self.assertEqual(changing, [("POST", "services/<pm-demo-keycloak>/deploys"),
                                    ("POST", "services/<pm-demo-web>/deploys")])  # fmt: skip
        self.assertFalse(self.state.exists())

    def test_only_refuses_a_part_that_is_unknown_or_missing(self) -> None:
        for name, reason in (("pm-demo-nothing", "Not a part"), ("pm-demo-web", "not there")):
            with self.subTest(name=name), contextlib.redirect_stdout(io.StringIO()):
                with self.assertRaisesRegex(demo.DemoError, reason):
                    Fake().only([name])

    def test_from_takes_a_known_step_only(self) -> None:
        for argv in (["--yes", "--from"], ["--yes", "--from", "nowhere"], ["--plan", "--from", "api"]):
            with self.subTest(argv=argv), contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(up.main(argv), 2)

    def test_the_running_api_is_started_without_the_migration_login(self) -> None:
        [api] = [s for s in up.blueprint()["services"] if s["name"] == "pm-demo-api"]
        self.assertTrue(api["dockerCommand"].startswith("env -u DATABASE_MIGRATION_URL node "))

    def test_no_password_or_key_is_ever_printed_and_the_file_is_the_owners_alone(self) -> None:
        output = self.run_up(Fake())
        kept = json.loads(self.state.read_text())["secrets"]
        for name, value in kept.items():
            if name != "EVENTS_PUBLIC":
                self.assertNotIn(value, output, name)
        self.assertEqual(stat.S_IMODE(self.state.stat().st_mode), 0o600)

    def test_the_first_thing_made_is_the_cheapest(self) -> None:
        fake = Fake()
        self.run_up(fake)
        first = next(s for s in up.blueprint()["services"] if s["name"] == fake.created_first())
        self.assertEqual(up.PRICES[first["plan"]], min(up.PRICES.values()))
        self.assertIn("image", first)

    def test_something_made_outside_our_environment_stops_the_run(self) -> None:
        class Elsewhere(Fake):
            def answer(self, method: str, url: str, key: str, body: object = None):
                answer = super().answer(method, url, key, body)
                if method == "POST" and url.endswith("/services"):
                    answer["service"]["environmentId"] = "somewhere-else"
                return answer

        fake = Elsewhere()
        with self.assertRaisesRegex(demo.DemoError, "outside our environment"):
            self.run_up(fake)
        self.assertEqual(len(fake.made_services()), 1)

    def test_a_deploy_that_answers_without_a_body_is_followed_in_the_list(self) -> None:
        class Accepted(Fake):
            newest = 0

            def answer(self, method: str, url: str, key: str, body: object = None):
                answer = super().answer(method, url, key, body)
                if "/deploys" not in url:
                    return answer
                if method == "POST":
                    self.newest += 1
                    return None
                if url.endswith("?limit=1"):
                    return [{"deploy": {"id": f"dep-{self.newest}"}}] if self.newest else []
                return answer

        fake = Accepted()
        self.run_up(fake)
        followed = [p for m, p, _ in fake.asked if m == "GET" and "/deploys/dep-" in p]
        self.assertEqual(len(followed), len([p for m, p, _ in fake.asked
                                             if m == "POST" and p.endswith("/deploys")]))  # fmt: skip

    def test_a_living_demo_is_never_given_new_passwords(self) -> None:
        fake = Fake()
        self.run_up(fake)
        self.state.unlink()
        fake.asked = []
        with self.assertRaisesRegex(demo.DemoError, "holds no passwords"):
            self.run_up(fake)
        self.assertEqual([m for m, _, _ in fake.asked if m != "GET"], [])
        self.assertFalse(self.state.exists())

    def test_nothing_is_made_without_yes_and_the_price_is_said(self) -> None:
        def never(*args: object, **kwargs: object) -> None:
            raise AssertionError("called out")

        output = io.StringIO()
        with mock.patch("urllib.request.urlopen", never), contextlib.redirect_stdout(output):
            self.assertEqual(up.main([]), 2)
        self.assertIn("about 127 USD a month", output.getvalue())
        self.assertIn("add --yes", output.getvalue())
        self.assertFalse(self.state.exists())

    def test_the_cost_page_says_what_the_script_says(self) -> None:
        _, on, paused, day = up.costs(up.blueprint())
        page = (ROOT / "docs/deployment/demo-cost.md").read_text(encoding="utf-8")
        for figure in (f"about {on:.0f}", f"about {paused:.2f}", f"about {day:.1f}0"):
            self.assertIn(figure, page)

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
