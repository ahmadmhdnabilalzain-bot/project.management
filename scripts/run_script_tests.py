#!/usr/bin/env python3
"""Run every test of `scripts/tests`, spread over the cores of the machine.

The checks of the demo data run all their rules once for each test, more than a second each. One
process would need longer than the CI job has. Each test still runs exactly once: the parts are cut
from the list that unittest itself finds.

    python3 scripts/run_script_tests.py [--parts N]
"""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
import tempfile
import unittest
from collections.abc import Iterator, Sequence
from pathlib import Path

TESTS = Path(__file__).resolve().parent / "tests"
RAN = re.compile(r"^Ran (\d+) tests? in", re.MULTILINE)


def test_ids(suite: unittest.TestSuite) -> Iterator[str]:
    """The id of every test. A module that cannot be imported is a test that fails, and says why."""
    for item in suite:
        if isinstance(item, unittest.TestSuite):
            yield from test_ids(item)
        elif isinstance(item, unittest.loader._FailedTest):
            yield item.id().rsplit(".", 1)[-1]
        else:
            yield item.id()


def split(ids: Sequence[str], parts: int) -> list[list[str]]:
    """Dealt out like cards, so that the slow tests of one file go to every part."""
    return [part for part in (list(ids[start::parts]) for start in range(parts)) if part]


def run(ids: Sequence[str], parts: int, tests: Path = TESTS) -> int:
    """0 when every part passed and all tests together were run."""
    if not ids:
        print("No tests found.", file=sys.stderr)
        return 1
    started = []
    for part in split(ids, parts):
        log = tempfile.TemporaryFile("w+", encoding="utf-8")
        command = [sys.executable, "-m", "unittest", "-v", *part]
        started.append((subprocess.Popen(command, cwd=tests, stdout=log, stderr=subprocess.STDOUT), log))
    failed, ran = 0, 0
    for number, (process, log) in enumerate(started, 1):
        code = process.wait()
        log.seek(0)
        text = log.read()
        log.close()
        counted = RAN.search(text)
        ran += int(counted[1]) if counted else 0
        failed += code != 0
        print(f"--- part {number} of {len(started)}, exit {code}\n{text}", flush=True)
    print(f"{ran} of {len(ids)} tests ran in {len(started)} parts, {failed} failed.")
    return int(failed > 0 or ran != len(ids))


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--parts", type=int, default=os.cpu_count() or 1)
    parts = max(1, parser.parse_args(argv).parts)
    return run(list(test_ids(unittest.defaultTestLoader.discover(str(TESTS)))), parts)


if __name__ == "__main__":
    sys.exit(main())
