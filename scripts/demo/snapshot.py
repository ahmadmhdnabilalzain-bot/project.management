#!/usr/bin/env python3
"""Fill the demo on this machine with a moved clock, and keep the result as a snapshot.

    python3 scripts/demo/snapshot.py fill     # the story stack, filled day by day
    python3 scripts/demo/snapshot.py take     # its database, files and data key, into .demo-snapshot/
    python3 scripts/demo/snapshot.py restore  # that snapshot, into an empty hosted demo

Why: a record dates itself when it is made, and a signature and the audit chain cover that date, so
no row can be redated afterwards. Instead PostgreSQL, the API, the worker, the identity provider
and the loader run under libfaketime, which moves their clock from about 75 days back to today.
The clock of the machine is never changed. Synthetic data only.

Needs Docker, and faketime on this machine (apt install faketime). Standard library only.
"""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STATE = ROOT / ".story"
CLOCK = STATE / "clock"
OVERLAY = ROOT / "infra" / "story" / "snapshot.yaml"
LIBRARY = "/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1"
# The clock stands here while the stack is set up, before the first record of the story.
START_DAY = -80
CERTIFICATE_DAYS = "120"


def story():
    """scripts/story/run.py, with the demo's sign-ins and the overlay of the moved clock."""
    spec = importlib.util.spec_from_file_location("story_run", ROOT / "scripts" / "story" / "run.py")
    run = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(run)
    os.environ["STORY_CLOCK_DIR"] = str(CLOCK)
    run.use_demo()
    run.COMPOSE.extend(["-f", str(OVERLAY)])
    return run


def clock_environment() -> dict[str, str]:
    return {
        **os.environ,
        "LD_PRELOAD": LIBRARY,
        "FAKETIME_TIMESTAMP_FILE": str(CLOCK / "offset"),
        "FAKETIME_CACHE_DURATION": "1",
        "FAKETIME_FORCE_MONOTONIC_FIX": "0",
        "FAKETIME_DISABLE_SHM": "1",
        "DONT_FAKE_MONOTONIC": "1",
        "FAKETIME_DONT_FAKE_MONOTONIC": "1",
        "DEMO_CLOCK_FILE": str(CLOCK / "offset"),
    }


def build_images(run) -> None:
    """The product's images as they ship (without the overlay), then the ones with the library."""
    overlay = run.COMPOSE.index(str(OVERLAY))
    plain = run.COMPOSE[: overlay - 1] + run.COMPOSE[overlay + 1 :]
    subprocess.run([*plain, "build", "api", "web"], cwd=ROOT, check=True)
    if os.environ.get("SNAPSHOT_IMAGES_BUILT"):
        return
    for name, file in (("pm-ft-api", "api"), ("pm-ft-pg", "postgres"), ("pm-ft-kc", "keycloak"),
                       ("pm-ft-valkey", "valkey")):
        dockerfile = ROOT / "infra" / "story" / "snapshot" / f"{file}.Dockerfile"
        subprocess.run(
            ["docker", "build", "--network", "host", "-t", name, "-f", str(dockerfile),
             str(dockerfile.parent)], check=True)  # fmt: skip


def fill() -> int:
    if not Path(LIBRARY).is_file():
        print("snapshot: install faketime on this machine first.", file=sys.stderr)
        return 1
    run = story()
    started = time.monotonic()
    CLOCK.mkdir(parents=True, exist_ok=True)
    (CLOCK / "offset").write_text(f"{START_DAY}d\n")
    # The certificates of this run must be valid on every day the clock passes.
    plain = run.openssl

    def moved(*args: str, stdin: bytes | None = None) -> bytes:
        words = list(args)
        if "-days" in words:
            words[words.index("-days") + 1] = CERTIFICATE_DAYS
        return subprocess.run(["faketime", "-f", f"{START_DAY - 5}d", "openssl", *words],
                              check=True, input=stdin, capture_output=True).stdout  # fmt: skip

    run.openssl = moved
    compose = run.compose

    def compose_with_library(*args: str, stdin: str | None = None) -> None:
        if args[:1] == ("build",):
            build_images(run)
        else:
            compose(*args, stdin=stdin)

    run.compose = compose_with_library
    try:
        run.up()
    finally:
        run.compose, run.openssl = compose, plain
    (CLOCK / "offset").write_text(f"{START_DAY}d\n")
    run.compose("exec", "-T", "api", "node", "dist/demo-host/seed-records.js")
    program = [sys.executable, str(ROOT / "scripts" / "demo" / "data.py")]
    result = subprocess.run(program, env=clock_environment(), check=False)
    (CLOCK / "offset").write_text("+0\n")
    print(f"Filled in {time.monotonic() - started:.0f} s.")
    return result.returncode


COMMANDS = {"fill": fill}


def main(argv: list[str]) -> int:
    if len(argv) != 1 or argv[0] not in COMMANDS:
        print(__doc__, file=sys.stderr)
        return 2
    return COMMANDS[argv[0]]()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
