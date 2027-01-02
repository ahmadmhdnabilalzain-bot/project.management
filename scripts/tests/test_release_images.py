"""The images of one commit and the list of parts inside each. Docker and Trivy are stand-ins."""

from __future__ import annotations

import io
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from release import images  # noqa: E402
from release.errors import ReleaseError  # noqa: E402
from release.publish import Publisher  # noqa: E402
from release.versions import Version  # noqa: E402

VERSION = Version.parse("v1.2.3")
PARTS = {"bomFormat": "CycloneDX", "components": [{"name": "openssl", "version": "3.0.1"}]}


class Tools:
    """Records what was asked of docker and Trivy, and answers as they would."""

    def __init__(self, sbom: object = PARTS, fail: str = "") -> None:
        self.fail = fail
        self.calls: list[list[str]] = []
        self.environments: list[dict[str, str]] = []
        self.sbom = sbom
        self.context: list[str] = []
        self.context_commit = ""

    def __call__(self, command: list[str], environment: dict[str, str]) -> str:
        self.calls.append(command)
        self.environments.append(environment)
        if self.fail and any(word.endswith(self.fail) for word in command):
            raise ReleaseError(f"{self.fail} failed")
        if command[:3] == ["docker", "buildx", "bake"]:
            context = Path(next(w for w in command if w.startswith("*.context=")).split("=", 1)[1])
            self.context = sorted(p.name for p in context.iterdir() if p.name != ".git")
            self.context_commit = subprocess.run(
                ["git", "-C", str(context), "rev-parse", "HEAD"], check=True, capture_output=True, text=True
            ).stdout.strip()
        if "--output" in command:
            Path(command[command.index("--output") + 1]).write_text(json.dumps(self.sbom))
        if command[1:3] == ["image", "inspect"]:
            return f"sha256:{command[-1].split(':')[0]}\n"
        return "the scan's report\n" if command[0] == "bash" else ""


class ImagesTests(unittest.TestCase):
    def setUp(self) -> None:
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.checkout = Path(scratch.name) / "checkout"
        self.out = Path(scratch.name) / "out"
        self.checkout.mkdir()
        self.git("init", "-q", "-b", "main")
        (self.checkout / "file").write_text("one")
        self.git("add", "file")
        self.git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "one")
        self.commit = self.git("rev-parse", "HEAD")
        self.git("tag", "v1.2.3")
        self.said: list[str] = []

    def git(self, *arguments: str) -> str:
        return subprocess.run(
            ["git", "-C", str(self.checkout), *arguments], check=True, capture_output=True, text=True
        ).stdout.strip()

    def build(
        self, tools: Tools, dry_run: bool = False, overrides: tuple[Path, ...] = (),
        version: Version = VERSION, candidate: bool = False,
    ) -> None:  # fmt: skip
        request = images.ImagesRequest(self.checkout, version, self.out, overrides, candidate)
        images.build(request, Publisher(dry_run, self.said.append), tools)

    def save(self, name: str, text: str) -> str:
        path = self.checkout / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        self.git("add", name)
        self.git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", name)
        return self.git("rev-parse", "HEAD")

    def record(self) -> dict:
        return json.loads((self.out / "images.json").read_text())

    def test_the_version_is_the_tag_of_the_checkout(self) -> None:
        tools = Tools()
        with self.assertRaisesRegex(ReleaseError, "not tagged v1.2.4"):
            self.build(tools, version=Version.parse("v1.2.4"))
        self.save("file", "two")
        with self.assertRaisesRegex(ReleaseError, "not tagged v1.2.3"):
            self.build(tools)
        self.assertEqual(tools.calls, [])

    def test_a_candidate_is_a_commit_before_its_tag(self) -> None:
        tools = Tools()
        with self.assertRaisesRegex(ReleaseError, "already released"):
            self.build(tools, candidate=True)
        with self.assertRaisesRegex(ReleaseError, "is v1.2.3"):
            self.build(tools, version=Version.parse("v1.3.0"), candidate=True)
        self.save("file", "two")
        with self.assertRaisesRegex(ReleaseError, "already released"):
            self.build(tools, candidate=True)
        self.assertEqual(tools.calls, [])
        self.build(tools, version=Version.parse("v1.3.0"), candidate=True)
        self.assertEqual(self.record()["version"], "v1.3.0")

    def test_the_images_of_a_copy_bear_the_client_s_name(self) -> None:
        self.save("client/manifest.yaml", 'client: "acme"\n')
        tools = Tools()
        self.build(tools)
        self.assertIn("api.tags=pm-acme-api:v1.2.3", tools.calls[0])
        self.assertEqual(self.record()["client"], "acme")
        self.assertEqual(self.record()["images"][0]["tag"], "pm-acme-api:v1.2.3")

    def test_the_master_s_images_name_no_client(self) -> None:
        self.build(Tools())
        self.assertIsNone(self.record()["client"])

    def test_a_copy_is_built_at_its_release_and_with_the_shared_files_of_it(self) -> None:
        self.save("client/manifest.yaml", 'client: "acme"\n')
        with self.assertRaisesRegex(ReleaseError, "made from v1.2.3"):
            self.build(Tools(), version=Version.parse("v1.3.0"))
        with self.assertRaisesRegex(ReleaseError, "only a master"):
            self.build(Tools(), version=Version.parse("v1.3.0"), candidate=True)
        self.save("file", "changed in the copy")
        with self.assertRaisesRegex(ReleaseError, "shared files differ"):
            self.build(Tools())

    def test_client_images_are_scanned_and_a_finding_leaves_no_record(self) -> None:
        tools = Tools()
        self.build(tools)
        scan = next(c for c in tools.calls if c[0] == "bash")
        self.assertEqual(scan[-4:], [f"pm-{name}:v1.2.3" for name in images.IMAGES])
        self.assertTrue(any(c[-1].endswith("check_trivyignore.py") for c in tools.calls))
        for failing in ("scan_images.sh", "check_trivyignore.py"):
            with self.subTest(failing):
                with self.assertRaises(ReleaseError):
                    self.build(Tools(fail=failing))
                self.assertFalse((self.out / "images.json").exists())

    def test_the_scan_s_report_is_shown(self) -> None:
        self.build(Tools())
        self.assertIn("the scan's report", "\n".join(self.said))

    def test_the_recorded_commit_is_the_one_built_when_head_moves_meanwhile(self) -> None:
        tools = Tools()

        def say(line: str) -> None:
            if line.startswith("make "):
                self.save("later", "committed while the build ran")

        request = images.ImagesRequest(self.checkout, VERSION, self.out)
        images.build(request, Publisher(False, say), tools)
        self.assertEqual(tools.context_commit, self.commit)
        self.assertEqual(self.record()["commit"], self.commit)

    def test_the_four_product_images_are_built_for_production(self) -> None:
        tools = Tools()
        self.build(tools)
        bake = tools.calls[0]
        self.assertEqual(bake[:3], ["docker", "buildx", "bake"])
        self.assertEqual(bake[-4:], ["api", "web", "auth-edge", "keycloak"])
        self.assertIn("web.args.VITE_DEPLOYMENT_PROFILE=production", bake)
        self.assertIn("api.tags=pm-api:v1.2.3", bake)
        self.assertEqual(tools.environments[0]["APP_VERSION"], "v1.2.3")
        self.assertEqual(tools.environments[0]["APP_COMMIT"], self.commit)

    def test_an_override_file_comes_after_the_repository_s_own(self) -> None:
        tools = Tools()
        self.build(tools, overrides=(Path("/mirror.hcl"),))
        bake = tools.calls[0]
        files = [bake[i + 1] for i, word in enumerate(bake) if word == "--file"]
        context = next(word for word in bake if word.startswith("*.context=")).split("=", 1)[1]
        self.assertEqual(files, [f"{context}/scripts/ci/docker-bake.hcl", "/mirror.hcl"])
        # Bake refuses a folder outside the one it runs in unless it is named.
        self.assertIn(f"fs.read={context}", bake)

    def test_the_images_are_built_from_the_commit_alone(self) -> None:
        # Ignored files do not make a checkout dirty, and would still travel into an image.
        (self.checkout / ".git" / "info" / "exclude").write_text("local.log\n")
        (self.checkout / "local.log").write_text("a note of this machine")
        tools = Tools()
        self.build(tools)
        self.assertEqual(tools.context, ["file"])
        self.assertEqual(tools.context_commit, self.commit)
        self.assertNotIn(f"*.context={self.checkout.resolve()}", tools.calls[0])

    def test_the_keycloak_image_is_the_product_s_and_not_the_demo_s(self) -> None:
        tools = Tools()
        self.build(tools)
        self.assertIn("keycloak.target=runtime", tools.calls[0])

    def test_each_image_is_recorded_with_its_id_and_its_parts(self) -> None:
        self.build(Tools())
        record = json.loads((self.out / "images.json").read_text())
        self.assertEqual((record["version"], record["commit"]), ("v1.2.3", self.commit))
        self.assertEqual([i["name"] for i in record["images"]], ["api", "web", "auth-edge", "keycloak"])
        first = record["images"][0]
        self.assertEqual(first["id"], "sha256:pm-api")
        self.assertEqual(first["sbom"], "sbom-api.cdx.json")
        self.assertEqual(first["sbomSha256"], images.digest(self.out / "sbom-api.cdx.json"))
        self.assertEqual(first["components"], 1)

    def test_a_list_of_no_parts_is_refused_and_no_record_is_left(self) -> None:
        for sbom in ({"bomFormat": "CycloneDX", "components": []}, {"components": [{}]}, []):
            with self.subTest(sbom=sbom):
                with self.assertRaisesRegex(ReleaseError, "lists no parts"):
                    self.build(Tools(sbom))
                self.assertFalse((self.out / "images.json").exists())

    def test_an_earlier_record_does_not_survive_a_failed_build(self) -> None:
        self.build(Tools())
        with self.assertRaises(ReleaseError):
            self.build(Tools(sbom=[]))
        self.assertFalse((self.out / "images.json").exists())

    def test_a_checkout_with_changes_of_its_own_is_refused(self) -> None:
        for name in ("file", "untracked"):
            with self.subTest(name):
                (self.checkout / name).write_text("two")
                tools = Tools()
                with self.assertRaisesRegex(ReleaseError, "uncommitted"):
                    self.build(tools)
                self.assertEqual(tools.calls, [])
                self.git("checkout", "-q", "--", "file")

    def test_output_inside_the_checkout_would_make_it_dirty(self) -> None:
        self.out = self.checkout / "out"
        with self.assertRaisesRegex(ReleaseError, "outside the checkout"):
            self.build(Tools())

    def test_a_dry_run_builds_and_writes_nothing(self) -> None:
        tools = Tools()
        self.build(tools, dry_run=True)
        self.assertEqual(tools.calls, [])
        self.assertFalse(self.out.exists())
        self.assertIn("docker buildx bake", "\n".join(self.said))
        self.assertEqual(sum("--format cyclonedx" in line for line in self.said), 4)


class KeycloakImageTests(unittest.TestCase):
    """The stage a client gets holds no demo realm, no demo login page and imports nothing."""

    def test_only_the_last_stage_holds_the_demo(self) -> None:
        path = Path(__file__).resolve().parents[2] / "infra" / "render" / "keycloak" / "Dockerfile"
        lines = [line for line in path.read_text(encoding="utf-8").split("\n") if not line.startswith("#")]
        product, demo = "\n".join(lines).split("FROM runtime AS demo\n")
        self.assertIn("AS runtime", product)
        self.assertNotRegex(product, r"demo/|--import-realm|data/import")
        self.assertIn('CMD ["start", "--optimized"]', product)
        self.assertIn("pm-demo-realm.json", demo)
        self.assertIn("--import-realm", demo)
        self.assertNotIn("\nFROM ", demo)


class RunToolTests(unittest.TestCase):
    def test_a_failing_tool_is_a_release_error_that_names_it(self) -> None:
        with self.assertRaisesRegex(ReleaseError, "false failed with status 1"):
            images.run_tool(["false"], {})

    def test_what_a_failing_tool_printed_is_not_lost(self) -> None:
        seen = io.StringIO()
        with redirect_stdout(seen), self.assertRaises(ReleaseError):
            images.run_tool(["sh", "-c", "echo CVE-0000-0000; exit 1"], {})
        self.assertIn("CVE-0000-0000", seen.getvalue())

    def test_a_missing_tool_is_a_release_error(self) -> None:
        with self.assertRaisesRegex(ReleaseError, "cannot run no-such-tool"):
            images.run_tool(["no-such-tool"], {})


if __name__ == "__main__":
    unittest.main()
