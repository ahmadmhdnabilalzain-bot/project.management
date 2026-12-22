"""Tests for scripts/ci/fetch_tool.py. No network: the opener is replaced."""

from __future__ import annotations

import contextlib
import hashlib
import io
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock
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


class Response(io.BytesIO):
    """A response body with headers; by default it declares its own true length."""

    def __init__(self, body: bytes, length: int | None = -1):
        super().__init__(body)
        self.headers = Message()
        if length is not None:
            self.headers["Content-Length"] = str(len(body) if length == -1 else length)


class FetchTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.output = Path(directory.name) / "cache" / "tool.tar.gz"
        self.waits: list[float] = []
        self.requests = 0

    def fetch(self, *answers: bytes | Response | Exception) -> None:
        remaining = list(answers)

        def opener(url: str, timeout: float):
            self.requests += 1
            answer = remaining.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return Response(answer) if isinstance(answer, bytes) else answer

        self.log = io.StringIO()
        with contextlib.redirect_stdout(self.log):
            fetch_tool.fetch(URL, DIGEST, self.output, opener=opener, sleep=self.waits.append)

    def test_a_good_download_lands_at_the_output(self):
        self.fetch(BODY)
        self.assertEqual(self.output.read_bytes(), BODY)
        self.assertEqual(self.waits, [])

    def test_throttling_and_outages_are_retried_with_growing_waits(self):
        for failure in (status(403), status(408), status(429), status(502), urllib.error.URLError("reset"), TimeoutError()):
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
            self.fetch(*[status(403)] * 5)
        self.assertEqual(self.requests, 5)
        self.assertEqual(self.waits, [5, 10, 20, 40])
        self.assertFalse(self.output.exists())

    def test_a_missing_release_fails_at_once(self):
        with self.assertRaises(fetch_tool.FetchError):
            self.fetch(status(404))
        self.assertEqual(self.requests, 1)

    def test_content_with_the_wrong_checksum_fails_at_once_and_names_both_digests(self):
        other = b"something else"
        for length in (-1, None):
            with self.subTest(content_length=length):
                self.requests = 0
                with self.assertRaises(fetch_tool.FetchError) as caught:
                    self.fetch(Response(other, length), BODY)
                self.assertEqual(self.requests, 1)
                self.assertIn(DIGEST, str(caught.exception))
                self.assertIn(hashlib.sha256(other).hexdigest(), str(caught.exception))
                self.assertEqual(list(self.output.parent.iterdir()), [])

    def test_a_truncated_body_is_retried(self):
        self.fetch(Response(BODY[:3], len(BODY)), BODY)
        self.assertEqual(self.requests, 2)
        self.assertEqual(self.output.read_bytes(), BODY)

    def test_the_command_exits_with_1_when_the_file_is_not_in_place(self):
        errors = io.StringIO()
        with mock.patch.object(fetch_tool, "fetch", side_effect=fetch_tool.FetchError("no")):
            with contextlib.redirect_stderr(errors):
                code = fetch_tool.main(["--url", URL, "--sha256", DIGEST, "--output", str(self.output)])
        self.assertEqual(code, 1)
        self.assertIn("FAILED", errors.getvalue())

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
        self.assertIn("::warning::the cached tool.tar.gz", self.log.getvalue())

    def test_a_tampered_cache_entry_is_not_left_behind_when_the_download_fails(self):
        self.output.parent.mkdir(parents=True)
        self.output.write_bytes(b"tampered")
        with self.assertRaises(fetch_tool.FetchError):
            self.fetch(status(404))
        self.assertFalse(self.output.exists())

    def test_only_https_and_a_full_checksum_are_accepted(self):
        def opener(url: str, timeout: float):
            self.fail(f"a refused request was made: {url}")

        cases = (
            ("http://example.invalid/a", DIGEST, "not an https URL"),
            (URL, "", "64 lowercase hex"),
            (URL, "abc", "64 lowercase hex"),
        )
        for url, digest, message in cases:
            with self.subTest(url=url, digest=digest), self.assertRaisesRegex(fetch_tool.FetchError, message):
                fetch_tool.fetch(url, digest, self.output, opener=opener, sleep=lambda _: None)


if __name__ == "__main__":
    unittest.main()
