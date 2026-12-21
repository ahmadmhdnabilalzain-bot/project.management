"""Unit tests for scripts/ci_changes.py. The git call is replaced by a fake runner."""

from __future__ import annotations

import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import ci_changes  # noqa: E402

SOURCE_SUFFIXES = (".ts", ".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs")
SKIPPED_DIRS = {"node_modules", "dist", "build", "coverage", ".turbo"}
# Comments and string literals, in one pass, so that neither is found inside the other.
TOKENS = re.compile(
    r"""//[^\n]*|/\*.*?\*/|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`""",
    re.DOTALL,
)
# A repository document named by a literal: "docs/..." or "../../docs/...".
DOC_LITERAL = re.compile(r"^(?:\.{1,2}/)*(docs/.*)$", re.DOTALL)


def doc_paths_read(source: str) -> list[str]:
    """Documents named by string literals. "docs" on its own is returned as is: the path
    is then assembled from parts and cannot be checked. A template is cut to its directory."""
    found = []
    for token in TOKENS.findall(source):
        if token.startswith(("//", "/*")):
            continue
        literal = token[1:-1]
        if literal == "docs":
            found.append(literal)
        elif match := DOC_LITERAL.match(literal):
            path = match.group(1)
            if "${" in path:
                path = path.split("${", 1)[0].rsplit("/", 1)[0] + "/"
            found.append(path)
    return found


def docs_read_by_code() -> dict[str, list[str]]:
    """{document path: [files naming it]} over apps/ and packages/."""
    found: dict[str, list[str]] = {}
    for top in ("apps", "packages"):
        for directory, subdirectories, files in (ROOT / top).walk():
            subdirectories[:] = [d for d in subdirectories if d not in SKIPPED_DIRS]
            for name in files:
                if name.endswith(SOURCE_SUFFIXES):
                    file = directory / name
                    for path in doc_paths_read(file.read_text(encoding="utf-8")):
                        found.setdefault(path, []).append(str(file.relative_to(ROOT)))
    return found


def fake_git(paths: list[str]):
    def run(command, **_kwargs):
        stdout = "\0".join(paths) + ("\0" if paths else "")
        return subprocess.CompletedProcess(command, 0, stdout=stdout, stderr="")

    return run


def failing_git(command, **_kwargs):
    raise subprocess.CalledProcessError(128, command)


PR_ENV = {"GITHUB_EVENT_NAME": "pull_request", "BASE_SHA": "abc123"}


class ClassifyTests(unittest.TestCase):
    def test_docs_only_pr_needs_no_code_jobs(self):
        flags = ci_changes.classify(["docs/product/VISION.md", "docs/decisions/0012.md"])
        self.assertEqual(flags, {"code": False, "docker": False, "deps": False, "helm": False})

    def test_markdown_outside_docs_counts_as_a_document(self):
        self.assertFalse(ci_changes.classify(["README.md", "apps/api/README.md"])["code"])

    def test_a_non_document_file_makes_it_a_code_pr(self):
        self.assertTrue(ci_changes.classify(["docs/a.md", "apps/api/src/main.ts"])["code"])

    def test_yaml_and_json_under_docs_are_code_because_prettier_reads_them(self):
        for path in ("docs/design/demo-seed/01-project.yaml", "docs/design/demo-seed/seed.schema.json", "docs/x.yml"):
            with self.subTest(path=path):
                self.assertTrue(ci_changes.classify([path])["code"])

    def test_an_unknown_file_type_or_no_extension_under_docs_is_code(self):
        self.assertTrue(ci_changes.classify(["docs/Makefile"])["code"])
        self.assertTrue(ci_changes.classify(["docs/tool.sh"])["code"])
        self.assertTrue(ci_changes.classify(["docs/design/demo-seed/deny-list"])["code"])

    def test_inert_assets_under_docs_are_documents(self):
        for path in ("docs/a.png", "docs/design/demo-seed/deny-list.txt", "docs/spec.PDF", "docs/img/a b.svg"):
            with self.subTest(path=path):
                self.assertFalse(ci_changes.classify([path])["code"])

    def test_an_inert_asset_outside_docs_is_code(self):
        self.assertTrue(ci_changes.classify(["apps/web/public/logo.svg"])["code"])

    def test_docs_yaml_mixed_with_markdown_runs_code_jobs(self):
        self.assertTrue(ci_changes.classify(["docs/a.md", "docs/design/demo-seed/02-parties.yaml"])["code"])

    def test_non_markdown_file_under_docs_is_still_a_document(self):
        self.assertFalse(ci_changes.classify(["docs/diagrams/flow.svg"])["code"])

    def test_scripts_and_makefile_are_code(self):
        self.assertTrue(ci_changes.classify(["Makefile"])["code"])
        self.assertTrue(ci_changes.classify(["scripts/check_governance.py"])["code"])

    def test_empty_diff_fails_closed_to_everything(self):
        self.assertEqual(ci_changes.classify([]), {"code": True, "docker": True, "deps": True, "helm": True})

    def test_docker_flag_for_compose_and_workflows(self):
        self.assertTrue(ci_changes.classify(["infra/docker/docker-compose.yml"])["docker"])
        self.assertTrue(ci_changes.classify([".github/workflows/ci.yml"])["docker"])
        self.assertFalse(ci_changes.classify([".github/dependabot.yml"])["docker"])
        self.assertFalse(ci_changes.classify(["infra/other/x.tf"])["docker"])

    def test_helm_flag_for_chart_makefile_checks_and_workflows(self):
        for path in (
            "infra/helm/pm-platform/values.yaml",
            "infra/helm/pm-platform/templates/web-deployment.yaml",
            "Makefile",
            "scripts/tests/check_helm_chart.py",
            ".github/workflows/ci.yml",
        ):
            with self.subTest(path=path):
                self.assertTrue(ci_changes.classify([path])["helm"])

    def test_helm_flag_is_off_for_unrelated_changes(self):
        for path in ("apps/api/src/main.ts", "docs/x.md", "infra/docker/docker-compose.yml", "infra/render/render.yaml", "scripts/check_governance.py"):
            with self.subTest(path=path):
                self.assertFalse(ci_changes.classify([path])["helm"])

    def test_chart_only_pr_runs_helm_check(self):
        # A chart-only change is not a document, so `code` is true as well; helm must be true.
        flags = ci_changes.classify(["infra/helm/pm-platform/Chart.yaml"])
        self.assertTrue(flags["helm"])
        self.assertFalse(flags["docker"])

    def test_deps_flag_for_manifests_at_any_depth(self):
        for path in ("package.json", "apps/api/package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"):
            with self.subTest(path=path):
                self.assertTrue(ci_changes.classify([path])["deps"])
        self.assertFalse(ci_changes.classify(["apps/api/src/package.json.ts"])["deps"])

    def test_lockfile_only_pr_is_code_and_deps(self):
        flags = ci_changes.classify(["pnpm-lock.yaml"])
        self.assertTrue(flags["code"])
        self.assertTrue(flags["deps"])


class CompositeActionTests(unittest.TestCase):
    def test_a_change_to_a_composite_action_runs_the_jobs_that_use_it(self):
        flags = ci_changes.classify([".github/actions/fetch-tool/action.yml"])
        self.assertTrue(flags["code"] and flags["docker"] and flags["helm"])


class TestReadDocsTests(unittest.TestCase):
    """A document that a test reads must count as code, or a docs-only PR turns main red."""

    def test_every_document_read_by_apps_or_packages_counts_as_code(self):
        found = docs_read_by_code()
        for path, files in found.items():
            with self.subTest(path=path, read_by=files):
                self.assertNotEqual(path, "docs", "write the document path as one literal, so it can be checked")
                probe = path + "any.md" if path.endswith("/") else path
                self.assertFalse(
                    ci_changes.is_document(probe),
                    f"add {path} to TEST_READ_DOCS in scripts/ci_changes.py",
                )

    def test_the_scan_finds_the_known_reader_and_every_entry_is_still_read(self):
        found = docs_read_by_code()
        self.assertEqual(set(ci_changes.TEST_READ_DOCS) - set(found), set(), "stale TEST_READ_DOCS entry")

    def test_every_entry_exists(self):
        for entry in ci_changes.TEST_READ_DOCS:
            with self.subTest(entry=entry):
                self.assertTrue((ROOT / entry).exists())

    def test_a_docs_only_change_to_a_read_document_runs_the_code_jobs(self):
        self.assertTrue(ci_changes.classify(["docs/decisions/0018-observability.md"])["code"])
        self.assertFalse(ci_changes.classify(["docs/decisions/0017-other.md"])["code"])

    def test_the_scanner_reads_literals_and_ignores_comments(self):
        source = """
        // see `docs/a.md`
        /* and "docs/b.md" */
        const url = 'https://example.invalid//x'; read("../../docs/c.md");
        read(`docs/design/${name}.yaml`); join(root, 'docs', 'd.md'); route('/api/docs/');
        """
        self.assertEqual(doc_paths_read(source), ["docs/c.md", "docs/design/", "docs"])


class DecideTests(unittest.TestCase):
    def test_push_runs_everything(self):
        flags = ci_changes.decide({"GITHUB_EVENT_NAME": "push"}, run=failing_git)
        self.assertEqual(flags, {"code": True, "docker": True, "deps": True, "helm": True})

    def test_schedule_runs_everything(self):
        flags = ci_changes.decide({"GITHUB_EVENT_NAME": "schedule"}, run=failing_git)
        self.assertTrue(all(flags.values()))

    def test_pull_request_uses_the_diff(self):
        flags = ci_changes.decide(PR_ENV, run=fake_git(["docs/x.md"]))
        self.assertEqual(flags, {"code": False, "docker": False, "deps": False, "helm": False})

    def test_renames_are_split_so_a_code_file_moved_into_docs_still_counts(self):
        # With --no-renames git reports both the deleted code path and the new docs path.
        flags = ci_changes.decide(PR_ENV, run=fake_git(["apps/api/src/a.ts", "docs/a.ts.md"]))
        self.assertTrue(flags["code"])

    def test_missing_event_name_is_an_error(self):
        with self.assertRaises(ci_changes.ChangesError):
            ci_changes.decide({}, run=fake_git([]))

    def test_pull_request_without_base_sha_is_an_error(self):
        with self.assertRaises(ci_changes.ChangesError):
            ci_changes.decide({"GITHUB_EVENT_NAME": "pull_request"}, run=fake_git([]))

    def test_git_failure_is_an_error_not_an_empty_diff(self):
        with self.assertRaises(ci_changes.ChangesError):
            ci_changes.decide(PR_ENV, run=failing_git)

    def test_git_is_called_with_no_renames_and_nul_separation(self):
        seen = {}

        def run(command, **kwargs):
            seen["command"] = command
            return subprocess.CompletedProcess(command, 0, stdout="docs/a.md\0", stderr="")

        ci_changes.decide(PR_ENV, run=run)
        self.assertIn("--no-renames", seen["command"])
        self.assertIn("-z", seen["command"])
        self.assertEqual(seen["command"][-2:], ["abc123", "HEAD"])


class NulSeparatedPathsTests(unittest.TestCase):
    """`git diff -z` output: paths separated by NUL, never by whitespace or newlines."""

    def test_several_paths_are_split_on_nul_only(self):
        paths = ["docs/a.md", "apps/api/src/main.ts", "README.md"]
        self.assertEqual(ci_changes.changed_paths("abc123", run=fake_git(paths)), paths)

    def test_names_with_spaces_stay_whole(self):
        paths = ["docs/meeting notes/plan v2.md", "apps/web/src/My Component.tsx", "docs/ a leading space.md"]
        self.assertEqual(ci_changes.changed_paths("abc123", run=fake_git(paths)), paths)

    def test_a_newline_inside_a_name_does_not_split_it(self):
        paths = ["docs/odd\nname.md"]
        self.assertEqual(ci_changes.changed_paths("abc123", run=fake_git(paths)), paths)

    def test_trailing_nul_and_empty_chunks_are_dropped(self):
        run = lambda command, **_kwargs: subprocess.CompletedProcess(command, 0, stdout="docs/a.md\0\0docs/b.md\0", stderr="")
        self.assertEqual(ci_changes.changed_paths("abc123", run=run), ["docs/a.md", "docs/b.md"])

    def test_no_output_means_no_paths_and_then_fails_closed(self):
        self.assertEqual(ci_changes.changed_paths("abc123", run=fake_git([])), [])
        self.assertEqual(
            ci_changes.decide(PR_ENV, run=fake_git([])), {"code": True, "docker": True, "deps": True, "helm": True}
        )

    def test_docs_only_with_spaces_skips_code(self):
        flags = ci_changes.decide(PR_ENV, run=fake_git(["docs/product/Release Plan.md", "docs/decisions/0012 hosting.md"]))
        self.assertEqual(flags, {"code": False, "docker": False, "deps": False, "helm": False})

    def test_docs_and_code_mix_with_spaces_runs_code(self):
        flags = ci_changes.decide(PR_ENV, run=fake_git(["docs/Release Plan.md", "apps/web/src/My Component.tsx"]))
        self.assertTrue(flags["code"])
        self.assertFalse(flags["deps"])

    def test_mixed_docs_code_deps_and_docker_set_every_flag(self):
        paths = [
            "docs/a b.md",
            "apps/my app/package.json",
            "infra/docker/keycloak/import/realm file.json",
            "infra/helm/pm-platform/values for demo.yaml",
        ]
        flags = ci_changes.decide(PR_ENV, run=fake_git(paths))
        self.assertEqual(flags, {"code": True, "docker": True, "deps": True, "helm": True})

    def test_a_manifest_in_a_directory_with_spaces_is_a_deps_change(self):
        self.assertTrue(ci_changes.classify(["apps/my app/pnpm-lock.yaml"])["deps"])


if __name__ == "__main__":
    unittest.main()
