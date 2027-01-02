"""The administrator's password and token of Keycloak go only where --url says, and safely."""

from __future__ import annotations

import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from keycloak_offline_access import CheckFailed, opener_for, require_safe_url  # noqa: E402


class SafeAddressTests(unittest.TestCase):
    def test_tls_and_this_machine_are_accepted(self) -> None:
        for url in ("https://id.client.example", "http://localhost:8080", "http://127.0.0.1:8080"):
            with self.subTest(url):
                self.assertEqual(require_safe_url(url + "/"), url)

    def test_a_password_in_clear_over_a_network_is_refused(self) -> None:
        for url in (
            "http://id.client.example",
            "http://localhost.client.example",
            "ftp://localhost",
            "id.client.example",
        ):
            with self.subTest(url), self.assertRaises(CheckFailed):
                require_safe_url(url)


class Recorder(BaseHTTPRequestHandler):
    """Notes what reaches it; /moved answers with a redirect to /elsewhere."""

    seen: list[str] = []

    def do_GET(self) -> None:  # noqa: N802 (the name the server calls)
        self.seen.append(self.path)
        if self.path == "/moved":
            self.send_response(302)
            self.send_header("Location", "/elsewhere")
        else:
            self.send_response(200)
        self.end_headers()

    def log_message(self, format: str, *args: object) -> None:
        pass


class ConnectionTests(unittest.TestCase):
    def setUp(self) -> None:
        Recorder.seen = []
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Recorder)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def test_a_redirect_is_not_followed(self) -> None:
        with self.assertRaises(CheckFailed):
            opener_for(self.url).open(self.url + "/moved", timeout=5)
        self.assertEqual(Recorder.seen, ["/moved"])

    def test_this_machine_is_reached_without_the_proxy(self) -> None:
        # Nothing listens on port 9: a request sent to the proxy would fail.
        proxy = {"http_proxy": "http://127.0.0.1:9", "no_proxy": "", "NO_PROXY": ""}
        with mock.patch.dict(os.environ, proxy):
            opener_for(self.url).open(self.url + "/direct", timeout=5)
        self.assertEqual(Recorder.seen, ["/direct"])


if __name__ == "__main__":
    unittest.main()
