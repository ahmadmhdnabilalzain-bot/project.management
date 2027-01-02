#!/usr/bin/env python3
"""Release the master, make a client's copy, bring a release to every copy, build its images.

    python3 scripts/release/run.py release    --version v1.0.0 --code-rollback-safe yes --dry-run
    python3 scripts/release/run.py new-client --version v1.0.0 --slug acme ... --dry-run
    python3 scripts/release/run.py upgrade    --version v1.0.1 --clients clients.yaml --dry-run
    python3 scripts/release/run.py images     --version v1.0.0 --out ../images --dry-run
    python3 scripts/release/run.py drift

`--help` on each command lists its options. Runbook: docs/runbooks/release-and-client-copies.md.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from release.cli import main  # noqa: E402  (the path above has to come first)

if __name__ == "__main__":
    sys.exit(main())
