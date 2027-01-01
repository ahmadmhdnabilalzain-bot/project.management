import contextlib
import importlib.util
import io
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "check_image_pins.py"
spec = importlib.util.spec_from_file_location("check_image_pins", SCRIPT)
pins = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pins)

KC = "quay.io/keycloak/keycloak:26.8.4@sha256:" + "a" * 64
CADDY = "caddy:2.11.9-alpine@sha256:" + "b" * 64
VALKEY = "valkey/valkey:9.2.2-alpine@sha256:" + "f" * 64
HARNESS = "apps/api/test/support/infrastructure.ts"
NODE = "node:26.15.1-bookworm-slim@sha256:" + "e" * 64
GOTENBERG = "gotenberg/gotenberg:9.14.0@sha256:" + "f" * 64
OPENBAO = "openbao/openbao:2.7.4@sha256:" + "a" * 64
CLAMAV = "clamav/clamav:1.4.7@sha256:" + "d" * 64


class ImagePinTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.write("infra/docker/docker-compose.yml", f"services:\n  keycloak:\n    image: {KC}\n  valkey:\n    image: {VALKEY}\n  clamav:\n    image: {CLAMAV}\n")
        self.write(HARNESS, f"const VALKEY_IMAGE = '{VALKEY}';\n")
        self.write("infra/render/keycloak/Dockerfile", f"ARG KEYCLOAK_IMAGE={KC}\nFROM ${{KEYCLOAK_IMAGE}}\n")
        self.write(".nvmrc", "26.15.1\n")
        self.write("package.json", '{"engines": {"node": ">=26.15.1 <27"}}')
        self.write("apps/api/Dockerfile", f"FROM {NODE} AS build\nFROM {NODE} AS runtime\n")
        self.write("apps/web/Dockerfile", f"FROM {NODE} AS build\nFROM {CADDY}\n")
        self.write("infra/render/auth-edge/Dockerfile", f"ARG CADDY_IMAGE={CADDY}\n")
        self.write(".github/workflows/ci.yml", f"env:\n  CADDY_IMAGE: {CADDY}\n")
        self.write("infra/renderer/compose.yaml", f"services:\n  renderer:\n    image: {GOTENBERG}\n")
        self.write("render.yaml", f"services:\n  - runtime: image\n    image:\n      url: {GOTENBERG}\n  - image:\n      url: {VALKEY}\n")
        self.write("infra/key-store/compose.yaml", f"services:\n  key-store:\n    image: {OPENBAO}\n")
        self.write("infra/helm/pm-platform/values.yaml", f"keyStore:\n  deploy:\n    image: {OPENBAO}\nvirusScanner:\n  image: {CLAMAV}\nrenderer:\n  image: {GOTENBERG}\n")
        self.write("apps/api/test/support/openbao.ts", f"const OPENBAO_IMAGE = '{OPENBAO}';\n")

    def write(self, relative: str, text: str) -> None:
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def run_check(self) -> tuple[int, str]:
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            status = pins.main([str(self.root)])
        return status, out.getvalue()

    def test_aligned_pins_pass(self) -> None:
        status, output = self.run_check()
        self.assertEqual(status, 0, output)

    def test_a_different_tag_fails_and_names_both_files(self) -> None:
        self.write("infra/render/keycloak/Dockerfile", f"ARG KEYCLOAK_IMAGE={KC.replace('26.8.4', '26.8.2')}\n")
        status, output = self.run_check()
        self.assertEqual(status, 1, output)
        self.assertIn("infra/render/keycloak/Dockerfile", output)
        self.assertIn("infra/docker/docker-compose.yml", output)

    def test_a_different_digest_under_the_same_tag_fails(self) -> None:
        self.write(".github/workflows/ci.yml", f"env:\n  CADDY_IMAGE: {CADDY.replace('b' * 64, 'c' * 64)}\n")
        status, output = self.run_check()
        self.assertEqual(status, 1, output)

    def test_a_pin_without_a_digest_cannot_be_read(self) -> None:
        self.write("apps/web/Dockerfile", f"FROM {NODE} AS build\nFROM caddy:2.11.9-alpine\n")
        status, output = self.run_check()
        self.assertEqual(status, 2, output)
        self.assertIn("apps/web/Dockerfile", output)

    def test_a_missing_file_cannot_be_read(self) -> None:
        (self.root / "infra/render/auth-edge/Dockerfile").unlink()
        status, output = self.run_check()
        self.assertEqual(status, 2, output)

    def test_a_second_copy_of_the_renderer_pin_is_refused(self) -> None:
        self.write("infra/docker/other.yml", f"services:\n  renderer:\n    image: {GOTENBERG}\n")
        status, output = self.run_check()
        self.assertEqual(status, 2, output)
        self.assertIn("infra/docker/other.yml", output)

    def test_an_unlisted_pin_is_refused(self) -> None:
        for relative, text in (
            ("apps/other/Dockerfile", "FROM caddy:2.10.0\n"),
            ("infra/helm/x/values.yaml", "image: quay.io/keycloak/keycloak:25.0.0\n"),
        ):
            with self.subTest(file=relative):
                self.write(relative, text)
                status, output = self.run_check()
                self.assertEqual(status, 2, output)
                self.assertIn(relative, output)
                (self.root / relative).unlink()

    def test_a_test_harness_left_behind_the_dev_stack_fails(self) -> None:
        self.write(HARNESS, f"const VALKEY_IMAGE = '{VALKEY.replace('9.2.2', '9.2.1')}';\n")
        status, output = self.run_check()
        self.assertEqual(status, 1, output)
        self.assertIn(HARNESS, output)
        self.assertIn("infra/docker/docker-compose.yml", output)

    def test_a_second_pin_in_another_test_file_is_refused(self) -> None:
        relative = "apps/api/test/support/other-harness.ts"
        self.write(relative, "new GenericContainer('valkey/valkey:9.2.1-alpine')\n")
        status, output = self.run_check()
        self.assertEqual(status, 2, output)
        self.assertIn(relative, output)
    def test_an_unlisted_pin_with_a_registry_prefix_is_refused(self) -> None:
        digest = "@sha256:" + "d" * 64
        for reference in (
            "docker.io/library/caddy:2.10.0",
            "mirror.gcr.io/library/caddy:2.10.0",
            "registry.example:5000/library/caddy:2.10.0",
            "${MIRROR}/caddy:2.10.0",
            f"caddy{digest}",
            "docker.io/quay.io/keycloak/keycloak:25.0.0",
        ):
            with self.subTest(reference=reference):
                self.write("apps/other/Dockerfile", f"FROM {reference}\n")
                status, output = self.run_check()
                self.assertEqual(status, 2, output)
                self.assertIn("apps/other/Dockerfile", output)

    def test_an_unlisted_pin_in_a_suffixed_dockerfile_is_refused(self) -> None:
        for relative in ("Dockerfile.dev", "apps/web/Dockerfile.dev", "infra/render/auth-edge/Dockerfile.test"):
            with self.subTest(file=relative):
                self.write(relative, "FROM caddy:2.10.0\n")
                status, output = self.run_check()
                self.assertEqual(status, 2, output)
                self.assertIn(relative, output)
                (self.root / relative).unlink()

    def test_a_prefixed_pin_in_a_listed_file_differs_from_the_others(self) -> None:
        self.write("apps/web/Dockerfile", f"FROM {NODE} AS build\nFROM mirror.gcr.io/library/{CADDY}\n")
        status, output = self.run_check()
        self.assertEqual(status, 1, output)

    def test_a_longer_image_name_is_not_a_pin(self) -> None:
        self.write("apps/other/Dockerfile", "FROM example/foocaddy:2.10.0\n")
        status, output = self.run_check()
        self.assertEqual(status, 0, output)

    def test_a_node_version_other_than_nvmrc_fails(self) -> None:
        for version in ("26.14.0", "26.15.10"):
            with self.subTest(nvmrc=version):
                self.write(".nvmrc", f"{version}\n")
                status, output = self.run_check()
                self.assertEqual(status, 1, output)
                self.assertIn(".nvmrc", output)
                self.assertIn("26.15.1", output)

    def test_a_leading_v_in_nvmrc_is_accepted(self) -> None:
        self.write(".nvmrc", "v26.15.1\n")
        status, output = self.run_check()
        self.assertEqual(status, 0, output)

    def test_a_missing_nvmrc_cannot_be_read(self) -> None:
        (self.root / ".nvmrc").unlink()
        status, output = self.run_check()
        self.assertEqual(status, 2, output)

    def test_engines_must_follow_nvmrc(self) -> None:
        for engines in (">=26.14.0 <27", ">=26.15.1", ">=26 <27", "26.x"):
            with self.subTest(engines=engines):
                self.write("package.json", '{"engines": {"node": "%s"}}' % engines)
                status, output = self.run_check()
                self.assertEqual(status, 1, output)
                self.assertIn("package.json", output)

    def test_an_unreadable_engines_value_cannot_be_checked(self) -> None:
        for text in ("{}", "not json", '{"engines": {}}'):
            with self.subTest(text=text):
                self.write("package.json", text)
                status, output = self.run_check()
                self.assertEqual(status, 2, output)

    def test_a_bare_or_non_numeric_tag_is_refused(self) -> None:
        for relative, text in (
            ("apps/api/Dockerfile", f"FROM {NODE} AS build\nFROM node:lts-slim\n"),
            ("apps/api/Dockerfile", f"FROM {NODE} AS build\nFROM node AS runtime\n"),
            ("apps/api/Dockerfile", f"FROM {NODE} AS build\nCOPY --from=node:latest /a /a\n"),
            ("apps/other/Dockerfile", "FROM --platform=linux/amd64 docker.io/library/node:current\n"),
            ("apps/other/Dockerfile", "ARG BASE_IMAGE=caddy:alpine\n"),
            ("infra/x/compose.yml", "services:\n  a:\n    image: \"caddy:latest\"\n"),
            (".github/workflows/x.yml", "env:\n  NODE_IMAGE: node\n"),
        ):
            with self.subTest(text=text):
                path = self.root / relative
                before = path.read_text(encoding="utf-8") if path.exists() else None
                self.write(relative, text)
                status, output = self.run_check()
                self.assertEqual(status, 2, output)
                self.assertIn(relative, output)
                path.unlink() if before is None else self.write(relative, before)

    def test_other_images_and_node_protocol_imports_are_not_pins(self) -> None:
        self.write("apps/other/Dockerfile", "FROM build AS x\nFROM nginx:latest\nRUN node -e \"require('node:fs')\"\n")
        self.write("infra/x/compose.yml", "services:\n  a:\n    image: axllent/mailpit\n    test: node:http\n")
        status, output = self.run_check()
        self.assertEqual(status, 0, output)

    def test_a_floating_tag_in_a_test_file_is_refused(self) -> None:
        relative = "apps/api/test/support/other-harness.ts"
        for text in (
            "new GenericContainer('valkey/valkey:alpine')\n",
            "new GenericContainer(\n  'valkey/valkey',\n)\n",
            "export const CACHE_IMAGE =\n  'docker.io/valkey/valkey:latest';\n",
        ):
            with self.subTest(text=text):
                self.write(relative, text)
                status, output = self.run_check()
                self.assertEqual(status, 2, output)
                self.assertIn(relative, output)

    def test_the_repository_pins_are_aligned(self) -> None:
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            status = pins.main([])
        self.assertEqual(status, 0, out.getvalue())


if __name__ == "__main__":
    unittest.main()
