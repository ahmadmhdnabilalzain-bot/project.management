#!/usr/bin/env python3
"""Put a pinned tool download at a path, or fail.

The file at --output is only ever one whose SHA-256 matches. A file already there (a cache
hit) is verified like a download, and replaced when it does not match.

A release host that throttles parallel jobs answers 403 or 429, so those are retried, with
408, server errors, network errors and a body shorter than its Content-Length, a bounded
number of times. Any other HTTP status fails at once. So does complete content with the wrong
checksum (or a mismatch with no Content-Length to tell): that is not the pinned release, and a
later attempt that matches would hide it.

    python3 scripts/ci/fetch_tool.py --url https://... --sha256 <64 hex> --output <path>

Exit status: 0 the verified file is in place, 1 otherwise. Standard library only.
"""

from __future__ import annotations

import argparse
import hashlib
import http.client
import re
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path

ATTEMPTS = 5
FIRST_WAIT_SECONDS = 5
MAX_WAIT_SECONDS = 60
REQUEST_TIMEOUT_SECONDS = 60
RETRIED_STATUSES = frozenset({403, 408, 429})
SHA256 = re.compile(r"[0-9a-f]{64}")


class FetchError(Exception):
    """The verified file could not be put in place."""


class ShortRead(FetchError):
    """The connection ended before the declared length arrived. Worth another attempt."""


def digest(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def retry_after(error: Exception) -> int:
    value = error.headers.get("Retry-After", "") if isinstance(error, urllib.error.HTTPError) else ""
    return int(value) if value.isdigit() else 0


def download(url: str, sha256: str, partial: Path, opener: Callable) -> None:
    with opener(url, timeout=REQUEST_TIMEOUT_SECONDS) as response, partial.open("wb") as file:
        declared = response.headers.get("Content-Length", "")
        while chunk := response.read(1 << 20):
            file.write(chunk)
    received = partial.stat().st_size
    if declared.isdigit() and received < int(declared):
        raise ShortRead(f"short read: {received} of {declared} bytes")
    actual = digest(partial)
    if actual != sha256:
        raise FetchError(f"checksum mismatch for {url}: expected {sha256}, got {actual}")


def fetch(
    url: str,
    sha256: str,
    output: Path,
    *,
    opener: Callable = urllib.request.urlopen,
    sleep: Callable[[float], None] = time.sleep,
) -> None:
    if not url.startswith("https://"):
        raise FetchError(f"not an https URL: {url}")
    if not SHA256.fullmatch(sha256):
        raise FetchError("the pinned SHA-256 must be 64 lowercase hex characters")
    if output.exists():
        actual = digest(output)
        if actual == sha256:
            print(f"verified the cached {output.name}")
            return
        print(f"::warning::the cached {output.name} does not match its checksum (got {actual}); downloading again")
        output.unlink()

    output.parent.mkdir(parents=True, exist_ok=True)
    partial = output.with_name(output.name + ".part")
    wait = FIRST_WAIT_SECONDS
    try:
        for attempt in range(1, ATTEMPTS + 1):
            try:
                download(url, sha256, partial, opener)
                partial.replace(output)
                print(f"downloaded and verified {output.name}")
                return
            except urllib.error.HTTPError as error:
                if error.code not in RETRIED_STATUSES and error.code < 500:
                    raise FetchError(f"{url} answered HTTP {error.code}") from error
                failure: Exception = error
            except (OSError, http.client.HTTPException, ShortRead) as error:
                failure = error
            if attempt == ATTEMPTS:
                raise FetchError(f"gave up on {url} after {ATTEMPTS} attempts: {failure}") from failure
            pause = min(max(wait, retry_after(failure)), MAX_WAIT_SECONDS)
            print(f"attempt {attempt}/{ATTEMPTS} failed ({failure}); retrying in {pause}s")
            sleep(pause)
            wait *= 2
    finally:
        partial.unlink(missing_ok=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fetch a pinned tool download.")
    parser.add_argument("--url", required=True)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--output", required=True, type=Path)
    arguments = parser.parse_args(argv)
    try:
        fetch(arguments.url, arguments.sha256, arguments.output)
    except (FetchError, OSError) as error:
        print(f"fetch_tool: FAILED: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
