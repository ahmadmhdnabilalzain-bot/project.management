#!/usr/bin/env python3
"""Decide which CI job groups a pull request needs, from the files it changes.

CI capacity is limited and most pull requests change only documents, so the
code jobs (lint, typecheck, test, build, CodeQL) are skipped for those. The
decision must FAIL CLOSED: anything uncertain runs everything.

Outputs (written to $GITHUB_OUTPUT as `name=true|false`, and printed):
  code    true unless every changed file is a document: any *.md, or an inert asset
          (.txt, .svg, .png, .pdf and similar) under docs/. YAML and JSON under docs/
          count as code, because prettier checks them, and so does every document a
          test reads (TEST_READ_DOCS). The image jobs run on this flag too
  docker  true if anything under infra/docker/, infra/renderer/ or .github/workflows/ changed
  deps    true if a package.json, pnpm-lock.yaml or pnpm-workspace.yaml changed
  helm    true if the Helm chart, its checks, the Makefile or a workflow changed

Fail-closed rules:
  * Not a pull_request event (push to main, schedule): all flags are true.
  * An empty diff counts as code (a zero-file diff means something is wrong).
  * `git diff` is run with --no-renames, so a file moved out of a code path is
    seen as a deletion there, never hidden as a rename into docs/.
  * Any error exits non-zero. The workflow jobs that depend on this one run
    when it did not succeed (see the `if` conditions in the workflows).

Environment: GITHUB_EVENT_NAME, BASE_SHA (the pull request's base commit) and
GITHUB_OUTPUT. Run it from a checkout that has the base commit (fetch-depth 0).

Exit status: 0 decided, 2 could not decide (missing input or git failure).

Standard library only.
"""

from __future__ import annotations

import os
import subprocess
import sys
from collections.abc import Callable

DOCKER_PREFIXES = ("infra/docker/", "infra/renderer/", ".github/workflows/")
DEPS_FILES = ("package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml")
# helm-check renders the chart with the tools pinned in ci.yml and runs scripts/tests/check_helm*.py
# through the Makefile, so each of these can change its result.
HELM_PREFIXES = ("infra/helm/", ".github/workflows/", "scripts/tests/check_helm")
HELM_FILES = ("Makefile",)
ALL_TRUE = {"code": True, "docker": True, "deps": True, "helm": True}


class ChangesError(Exception):
    """The set of changed files could not be determined."""


# Under docs/, only these file types are inert: no formatter, linter or test reads them.
# Anything else there (for example the YAML and JSON of docs/design/demo-seed/, which
# prettier's `format:check` reads) counts as code, so an unknown file type runs everything.
DOC_ASSET_SUFFIXES = (".txt", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".pdf", ".csv")


# Documents that tests or application code read. Changing one can turn a test red, so it counts
# as code. An entry ending in "/" covers everything below that directory.
# scripts/tests/test_ci_changes.py scans apps/ and packages/ and fails when a path is missing here.
TEST_READ_DOCS = (
    "docs/decisions/0018-observability.md",
    "docs/design/02-document-control.md",
    "docs/design/blocker-register.md",
    "docs/product/modules/01-platform-core.md",
)


def is_test_read_doc(path: str) -> bool:
    return any(path.startswith(entry) if entry.endswith("/") else path == entry for entry in TEST_READ_DOCS)


def is_document(path: str) -> bool:
    """True only for markdown anywhere, or an inert asset under docs/, that no test reads. Unknown types are code."""
    if is_test_read_doc(path):
        return False
    if path.endswith(".md"):
        return True
    return path.startswith("docs/") and path.lower().endswith(DOC_ASSET_SUFFIXES)


def is_deps_file(path: str) -> bool:
    return path.rsplit("/", 1)[-1] in DEPS_FILES


def is_helm_input(path: str) -> bool:
    return path.startswith(HELM_PREFIXES) or path in HELM_FILES


def classify(paths: list[str]) -> dict[str, bool]:
    """Map changed file paths to the job-group flags."""
    if not paths:
        return dict(ALL_TRUE)
    return {
        "code": not all(is_document(p) for p in paths),
        "docker": any(p.startswith(DOCKER_PREFIXES) for p in paths),
        "deps": any(is_deps_file(p) for p in paths),
        "helm": any(is_helm_input(p) for p in paths),
    }


def changed_paths(base_sha: str, run: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run) -> list[str]:
    """Files changed between the base commit and HEAD, renames split into delete + add."""
    try:
        result = run(
            ["git", "diff", "--name-only", "--no-renames", "-z", base_sha, "HEAD"],
            check=True,
            capture_output=True,
            text=True,
        )
    except (subprocess.CalledProcessError, OSError) as exc:
        raise ChangesError(f"git diff against {base_sha!r} failed: {exc}") from exc
    return [p for p in result.stdout.split("\0") if p]


def decide(env: dict[str, str], run: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run) -> dict[str, bool]:
    event = env.get("GITHUB_EVENT_NAME", "")
    if not event:
        raise ChangesError("GITHUB_EVENT_NAME is not set")
    if event != "pull_request":
        return dict(ALL_TRUE)
    base_sha = env.get("BASE_SHA", "")
    if not base_sha:
        raise ChangesError("BASE_SHA is not set for a pull_request event")
    return classify(changed_paths(base_sha, run))


def main() -> int:
    try:
        flags = decide(dict(os.environ))
    except ChangesError as exc:
        print(f"ci-changes: cannot decide: {exc}", file=sys.stderr)
        return 2
    lines = [f"{name}={'true' if value else 'false'}" for name, value in flags.items()]
    print("ci-changes: " + " ".join(lines))
    output_file = os.environ.get("GITHUB_OUTPUT")
    if output_file:
        with open(output_file, "a", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
