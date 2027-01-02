"""The administrator's password of Keycloak goes only over TLS, or to this machine."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from keycloak_offline_access import CheckFailed, require_safe_url  # noqa: E402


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


if __name__ == "__main__":
    unittest.main()
