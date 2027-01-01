"""What the demo's commands do when something goes wrong: nothing stays on unsaid."""

from __future__ import annotations

import contextlib
import http.client
import importlib.util
import io
import json
import os
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("render_up", ROOT / "scripts" / "demo" / "render_up.py")
up = importlib.util.module_from_spec(spec)
spec.loader.exec_module(up)
demo = up.demo

FAULTS = (
    TimeoutError("read timed out"),
    http.client.RemoteDisconnected("closed"),
    http.client.IncompleteRead(b""),
    ConnectionResetError(),
)


class Base(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.state = Path(folder.name) / "state.json"
        environment = mock.patch.dict(os.environ, {"DEMO_STATE_FILE": str(self.state)})
        environment.start()
        self.addCleanup(environment.stop)
        self.addCleanup(setattr, demo, "request", demo.request)


class RequestTest(Base):
    def test_every_way_a_call_can_break_is_the_scripts_own_error(self) -> None:
        for fault in FAULTS:
            with mock.patch("urllib.request.urlopen", side_effect=fault):
                with self.assertRaises(demo.DemoError, msg=type(fault).__name__):
                    demo.request("GET", "https://render.invalid/v1/x", "key")

    def test_an_answer_that_is_not_json_is_the_scripts_own_error(self) -> None:
        with mock.patch("urllib.request.urlopen", return_value=io.BytesIO(b"<html>")):
            with self.assertRaises(demo.DemoError):
                demo.request("GET", "https://render.invalid/v1/x", "key")

    def refused(self, body: object) -> str:
        error = urllib.error.HTTPError("u", 400, "no", {}, io.BytesIO(b"echo-of-a-value"))
        with mock.patch("urllib.request.urlopen", side_effect=error):
            with self.assertRaises(demo.DemoError) as raised:
                demo.request("PUT", "https://render.invalid/v1/x", "key", body)
        return str(raised.exception)

    def test_the_text_of_a_refusal_is_not_shown_for_a_call_that_sent_values(self) -> None:
        self.assertNotIn("echo-of-a-value", self.refused({"value": "a-value"}))
        self.assertIn("echo-of-a-value", self.refused(None))


class Fake(up.Plan):
    """The plan's stand-in; `broken` says which calls fail, and how."""

    def __init__(self, broken=lambda method, path: None) -> None:
        self.asked: list[tuple[str, str]] = []
        self.broken = broken
        super().__init__("a-branch")

    def answer(self, method: str, url: str, key: str, body: object = None):
        path = url.split("/v1/", 1)[-1]
        self.asked.append((method, path))
        fault = self.broken(method, path)
        if fault:
            raise fault
        return super().answer(method, url, key, body)

    def run_quietly(self) -> str:
        output = io.StringIO()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            self.run()
        return output.getvalue()


class OffTest(Base):
    def test_off_tries_every_part_whatever_one_of_them_does(self) -> None:
        for fault in (*FAULTS, urllib.error.URLError("no route")):
            asked: list[str] = []

            def urlopen(call, timeout, fault=fault):
                url, method = call.full_url, call.get_method()
                asked.append(f"{method} {url}")
                name = url.split("name=")[-1].split("&")[0]
                if "/projects?" in url:
                    answer = [{"project": {"id": "p", "name": demo.RENDER_PROJECT}}]
                elif "/environments?" in url:
                    ids = [f"srv-{n}" for n in demo.SERVICES]
                    answer = [{"environment": {"id": "e", "name": "demo", "serviceIds": ids,
                                               "databasesIds": ["dpg"]}}]  # fmt: skip
                elif "/services?" in url:
                    answer = [{"service": {"id": f"srv-{name}", "name": name}}]
                elif "/postgres?" in url:
                    answer = [{"postgres": {"id": "dpg", "name": name}}]
                elif url.endswith("srv-pm-demo-api/suspend"):
                    raise fault
                else:
                    return io.BytesIO(b"")
                return io.BytesIO(json.dumps(answer).encode())

            with mock.patch("urllib.request.urlopen", urlopen):
                with contextlib.redirect_stdout(io.StringIO()):
                    with self.assertRaisesRegex(demo.DemoError, "Still running"):
                        demo.switch_off()
            suspended = [line for line in asked if line.startswith("POST") and "/suspend" in line]
            self.assertEqual(len(suspended), len(demo.SERVICES) + 1, type(fault).__name__)


class AfterOffTest(Base):
    def test_a_paused_database_is_resumed_before_it_is_waited_for(self) -> None:
        fake = Fake()
        fake.run_quietly()
        [database] = fake.wanted["databases"]
        fake.made[database["name"]] |= {"suspended": "suspended"}
        answer = fake.answer

        def paused(method: str, url: str, key: str, body: object = None):
            resumed = ("POST", "postgres/<database>/resume") in fake.asked
            out = answer(method, url, key, body)
            if method == "GET" and url.endswith("/postgres/<database>") and not resumed:
                raise AssertionError("waited for a paused database without resuming it")
            return out

        demo.request = paused
        fake.asked = []
        fake.run_quietly()
        self.assertIn(("POST", "postgres/<database>/resume"), fake.asked)


class JobVariableTest(Base):
    def test_every_variable_is_tried_and_what_stays_is_named(self) -> None:
        def broken(method: str, path: str):
            if method == "DELETE" and path.endswith("/FIRST"):
                return demo.DemoError("DELETE answered 500")
            return None

        fake = Fake(broken)
        fake.made["pm-demo-admin"] = {"id": "srv-a", "name": "pm-demo-admin"}
        fake.render.ours.add("srv-a")
        with self.assertRaisesRegex(demo.DemoError, "FIRST") as raised:
            fake.render.job("pm-demo-admin", "true", {"FIRST": "value-one", "SECOND": "value-two"})
        self.assertIn(("DELETE", "services/srv-a/env-vars/SECOND"), fake.asked)
        self.assertNotIn("value-one", str(raised.exception))


class FailedRunTest(Base):
    def main(self, broken) -> tuple[int, str]:
        output = io.StringIO()

        class Broken(Fake):
            def __init__(self, branch: str) -> None:
                super().__init__(broken)

        with mock.patch.object(up, "Up", Broken):
            with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
                code = up.main(["--yes"])
        return code, output.getvalue()

    def test_a_failed_step_says_what_stays_on_its_price_and_how_to_stop_it(self) -> None:
        def broken(method: str, path: str):
            if method == "POST" and path.endswith("/jobs"):
                return demo.DemoError("the job broke")
            return None

        code, output = self.main(broken)
        self.assertEqual(code, 1)
        self.assertIn("pm-demo-keycloak", output)
        self.assertRegex(output, r"about \d+\.\d\d USD a day")
        self.assertIn("python3 scripts/demo/demo.py off", output)

    def test_a_run_that_made_nothing_says_nothing_stays_on(self) -> None:
        code, output = self.main(
            lambda method, path: demo.DemoError("down") if path.startswith("services") else None
        )
        self.assertEqual(code, 1)
        self.assertNotIn("demo.py off", output)

    def test_the_end_of_a_run_asks_to_copy_the_state_file(self) -> None:
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            up.Up.finished(mock.Mock(), "https://web.invalid")
        self.assertIn(str(self.state), output.getvalue())
        self.assertIn("Copy", output.getvalue())


class OneAtATimeTest(Base):
    def test_two_parts_of_one_name_stop_the_run_before_anything_is_made(self) -> None:
        fake = Fake()
        answer = fake.answer

        def twice(method: str, url: str, key: str, body: object = None):
            out = answer(method, url, key, body)
            if method == "GET" and "services?" in url and "name=pm-demo-web&" in url:
                fake.render.ours |= {"one", "two"}
                return [{"service": {"id": i, "name": "pm-demo-web"}} for i in ("one", "two")]
            return out

        demo.request = twice
        with self.assertRaisesRegex(demo.DemoError, "[Tt]wo .*pm-demo-web"):
            fake.run_quietly()
        self.assertEqual([m for m, _ in fake.asked if m != "GET"], [])

    def test_a_second_run_on_this_machine_is_refused_while_one_holds_the_lock(self) -> None:
        for command, module in ((["--yes"], up), (["save"], demo), (["reset"], demo),
                                (["age"], demo), (["key"], demo)):  # fmt: skip
            output = io.StringIO()

            def never(*args: object, **kwargs: object) -> None:
                raise AssertionError("called out")

            with demo.locked(), mock.patch("urllib.request.urlopen", never):
                with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
                    self.assertEqual(module.main(command), 1, command)
            self.assertIn("Another run", output.getvalue())


if __name__ == "__main__":
    unittest.main()
