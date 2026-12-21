"""Tests for scripts/ci/fetch_tool.py. No network: the opener is replaced."""

from __future__ import annotations

import contextlib
import hashlib
import io
import sys
import tempfile
import unittest
import urllib.error
from email.message import Message
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts" / "ci"))

import fetch_tool  # noqa: E402

BODY = b"the tool"
DIGEST = hashlib.sha256(BODY).hexdigest()
URL = "https://example.invalid/tool.tar.gz"


def status(code: int, retry_after: str | None = None) -> urllib.error.HTTPError:
    headers = Message()
    if retry_after is not None:
        headers["Retry-After"] = retry_after
    return urllib.error.HTTPError(URL, code, "refused", headers, None)


class FetchTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.output = Path(directory.name) / "cache" / "tool.tar.gz"
        self.waits: list[float] = []
        self.requests = 0

    def fetch(self, *answers: bytes | Exception) -> None:
        remaining = list(answers)

        def opener(url: str, timeout: float):
            self.requests += 1
            answer = remaining.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return io.BytesIO(answer)

        with contextlib.redirect_stdout(io.StringIO()):
            fetch_tool.fetch(URL, DIGEST, self.output, opener=opener, sleep=self.waits.append)

    def test_a_good_download_lands_at_the_output(self):
        self.fetch(BODY)
        self.assertEqual(self.output.read_bytes(), BODY)
        self.assertEqual(self.waits, [])

    def test_throttling_and_outages_are_retried_with_growing_waits(self):
        for failure in (status(403), status(429), status(502), urllib.error.URLError("reset"), TimeoutError()):
            with self.subTest(failure=failure):
                self.output.unlink(missing_ok=True)
                self.waits.clear()
                self.fetch(failure, failure, BODY)
                self.assertEqual(self.waits, [5, 10])

    def test_retry_after_is_honoured_but_bounded(self):
        self.fetch(status(429, "30"), status(429, "86400"), BODY)
        self.assertEqual(self.waits, [30, fetch_tool.MAX_WAIT_SECONDS])

    def test_it_gives_up_after_the_last_attempt(self):
        with self.assertRaises(fetch_tool.FetchError):
            self.fetch(*[status(403)] * fetch_tool.ATTEMPTS)
        self.assertEqual(self.requests, fetch_tool.ATTEMPTS)
        self.assertFalse(self.output.exists())

    def test_a_missing_release_fails_at_once(self):
        with self.assertRaises(fetch_tool.FetchError):
            self.fetch(status(404))
        self.assertEqual(self.requests, 1)

    def test_content_with_the_wrong_checksum_never_reaches_the_output(self):
        with self.assertRaisesRegex(fetch_tool.FetchError, "checksum"):
            self.fetch(*[b"something else"] * fetch_tool.ATTEMPTS)
        self.assertEqual(list(self.output.parent.iterdir()), [])

    def test_a_cached_file_is_verified_and_used_without_a_request(self):
        self.fetch(BODY)
        self.requests = 0
        self.fetch()
        self.assertEqual(self.requests, 0)

    def test_a_tampered_cache_entry_is_replaced(self):
        self.output.parent.mkdir(parents=True)
        self.output.write_bytes(b"tampered")
        self.fetch(BODY)
        self.assertEqual(self.output.read_bytes(), BODY)

    def test_a_tampered_cache_entry_is_not_left_behind_when_the_download_fails(self):
        self.output.parent.mkdir(parents=True)
        self.output.write_bytes(b"tampered")
        with self.assertRaises(fetch_tool.FetchError):
            self.fetch(status(404))
        self.assertFalse(self.output.exists())

    def test_only_https_and_a_full_checksum_are_accepted(self):
        for url, digest in (("http://example.invalid/a", DIGEST), (URL, ""), (URL, "abc")):
            with self.subTest(url=url, digest=digest), self.assertRaises(fetch_tool.FetchError):
                fetch_tool.fetch(url, digest, self.output)


if __name__ == "__main__":
    unittest.main()
