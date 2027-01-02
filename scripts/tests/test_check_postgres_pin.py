"""Unit tests for scripts/check_postgres_pin.py (fixture trees in temp dirs)."""

from __future__ import annotations

import contextlib
import io
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import check_postgres_pin as cpp  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parent.parent.parent

COMPOSE = """services:
  postgres:
    image: postgres:{tag}{digest}
  valkey:
    image: valkey/valkey:9.2.1-alpine
"""
TEST = "export const POSTGRES_IMAGE = '{image}';\n"
ADMIN = "FROM postgres:{tag}{digest} AS os-fixes\nFROM os-fixes AS runtime\n"
DIGEST = "@sha256:" + "a" * 64
OTHER_DIGEST = "@sha256:" + "b" * 64


def build_tree(
    root: Path, compose_tag="18.7-alpine", digest=DIGEST, test_image="postgres:18.7-alpine",
    admin_tag=None, admin_digest=None,
) -> None:
    (root / "infra/docker").mkdir(parents=True)
    (root / "apps/api/test/support").mkdir(parents=True)
    (root / cpp.COMPOSE_FILE).write_text(COMPOSE.format(tag=compose_tag, digest=digest), encoding="utf-8")
    (root / cpp.TEST_FILE).write_text(TEST.format(image=test_image), encoding="utf-8")
    (root / "infra/render/admin").mkdir(parents=True)
    admin = ADMIN.format(
        tag=compose_tag if admin_tag is None else admin_tag,
        digest=digest if admin_digest is None else admin_digest,
    )
    (root / "infra/render/admin/Dockerfile").write_text(admin, encoding="utf-8")


def run_main(root: Path) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = cpp.main([str(root)])
    return code, out.getvalue(), err.getvalue()


class PostgresPinTests(unittest.TestCase):
    def tree(self, **kwargs) -> Path:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        build_tree(root, **kwargs)
        return root

    def test_equal_tags_pass(self):
        code, out, _ = run_main(self.tree())
        self.assertEqual(code, 0)
        self.assertIn("postgres:18.7-alpine", out)

    def test_digest_suffix_is_ignored(self):
        root = self.tree(digest="@sha256:" + "a" * 64)
        self.assertEqual(run_main(root)[0], 0)

    def test_a_deployed_image_with_another_digest_fails_and_names_both_files(self):
        code, _, err = run_main(self.tree(admin_digest=OTHER_DIGEST))
        self.assertEqual(code, 1)
        self.assertIn("infra/render/admin/Dockerfile", err)
        self.assertIn(cpp.COMPOSE_FILE, err)

    def test_a_deployed_image_with_another_tag_fails(self):
        self.assertEqual(run_main(self.tree(admin_tag="18.6-alpine"))[0], 1)

    def test_a_further_postgres_stage_without_a_digest_is_refused(self):
        for line in (
            "FROM postgres:18.7-alpine AS extra",
            "FROM --platform=linux/amd64 postgres:18.7-alpine",
            "from docker.io/library/postgres",
        ):
            with self.subTest(line):
                root = self.tree()
                with (root / cpp.ADMIN_FILE).open("a", encoding="utf-8") as file:
                    file.write(line + "\n")
                code, _, err = run_main(root)
                self.assertEqual(code, 2)
                self.assertIn("without a digest", err)

    def test_every_postgres_stage_in_any_spelling_is_compared(self):
        for line in (
            "FROM --platform=linux/amd64 postgres:18.6-alpine" + DIGEST,
            "FROM docker.io/library/postgres:18.7-alpine" + OTHER_DIGEST,
            "from postgres:18.7-alpine" + OTHER_DIGEST,
        ):
            with self.subTest(line):
                root = self.tree()
                with (root / cpp.ADMIN_FILE).open("a", encoding="utf-8") as file:
                    file.write(line + "\n")
                code, _, err = run_main(root)
                self.assertEqual(code, 1)
                self.assertIn(cpp.ADMIN_FILE, err)

    def test_the_same_image_under_its_long_name_passes(self):
        root = self.tree()
        with (root / cpp.ADMIN_FILE).open("a", encoding="utf-8") as file:
            file.write("FROM docker.io/library/postgres:18.7-alpine" + DIGEST + " AS again\n")
        self.assertEqual(run_main(root)[0], 0)

    def test_a_deployed_image_without_a_digest_cannot_be_checked(self):
        self.assertEqual(run_main(self.tree(admin_digest=""))[0], 2)
        self.assertEqual(run_main(self.tree(digest=""))[0], 2)

    def test_a_deployed_image_with_no_postgres_stage_cannot_be_checked(self):
        # Another registry is not recognised: the check must say so, never pass it.
        root = self.tree()
        (root / cpp.ADMIN_FILE).write_text("FROM mirror.example/postgres:18.7-alpine\n", encoding="utf-8")
        code, _, err = run_main(root)
        self.assertEqual(code, 2)
        self.assertIn(f"no postgres image pin found in {cpp.ADMIN_FILE}", err)

    def test_the_other_names_of_docker_hub_are_compared_too(self):
        for registry in ("registry-1.docker.io", "index.docker.io"):
            with self.subTest(registry):
                root = self.tree()
                with (root / cpp.ADMIN_FILE).open("a", encoding="utf-8") as file:
                    file.write(f"FROM {registry}/library/postgres:18.6-alpine{DIGEST}\n")
                self.assertEqual(run_main(root)[0], 1)

    def test_different_major_fails_and_names_both_files(self):
        code, _, err = run_main(self.tree(compose_tag="19.0-alpine"))
        self.assertEqual(code, 1)
        self.assertIn("postgres:19.0-alpine", err)
        self.assertIn("postgres:18.7-alpine", err)

    def test_different_minor_fails(self):
        self.assertEqual(run_main(self.tree(test_image="postgres:18.6-alpine"))[0], 1)

    def test_missing_file_is_exit_2(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assertEqual(run_main(Path(directory))[0], 2)

    def test_no_pin_in_compose_is_exit_2(self):
        root = self.tree()
        (root / cpp.COMPOSE_FILE).write_text("services: {}\n", encoding="utf-8")
        self.assertEqual(run_main(root)[0], 2)

    def test_two_distinct_pins_in_one_file_is_exit_2(self):
        root = self.tree()
        text = (root / cpp.COMPOSE_FILE).read_text(encoding="utf-8")
        (root / cpp.COMPOSE_FILE).write_text(text + "  other:\n    image: postgres:17-alpine\n", encoding="utf-8")
        self.assertEqual(run_main(root)[0], 2)


    def test_a_second_pin_in_another_test_file_is_exit_2(self):
        root = self.tree()
        (root / "apps/api/test/support/other-harness.ts").write_text(
            "new PostgreSqlContainer('postgres:17.2-alpine')\n", encoding="utf-8"
        )
        code, _out, err = run_main(root)
        self.assertEqual(code, 2)
        self.assertIn("apps/api/test/support/other-harness.ts", err)

    def test_importing_the_constant_elsewhere_is_fine(self):
        root = self.tree()
        (root / "apps/api/test/support/other-harness.ts").write_text(
            "import { POSTGRES_IMAGE } from './postgres-image.js';\n", encoding="utf-8"
        )
        self.assertEqual(run_main(root)[0], 0)


class RealRepoTests(unittest.TestCase):
    def test_the_repository_pins_agree(self):
        self.assertEqual(cpp.main([str(REPO_ROOT)]), 0)


if __name__ == "__main__":
    unittest.main()
