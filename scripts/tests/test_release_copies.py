"""`new-client`, `upgrade` and `drift` against throwaway repositories."""

from __future__ import annotations

import io
import json
import tempfile
import unittest
from unittest import mock
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

from release_world import World, no_gh, v

from release import github, upgrade
from release.cli import main, read_clients
from release.drift import base_release, drifted
from release.errors import ReleaseError
from release.git import Repository, redact
from release.upgrade import Outcome

try:
    import yaml
except ImportError:  # pragma: no cover - CI installs it from requirements-dev.txt
    yaml = None


class Copies(World):
    def setUp(self) -> None:
        super().setUp()
        self.release("v1.0.0")

    def patch(self, version: str = "v1.0.1", text: str = "fixed\n") -> None:
        self.on_branch("release/1.0")
        self.commit("fix: the bug", {"app/shared.txt": text}, branch="release/1.0")
        self.release(version)

    def edit_and_tag(self, copy_url: str, tag: str) -> None:
        """A change of shared code, with a release tag of the copy's own over it."""
        copy = self.clone(copy_url)
        self.commit("edit", {"app/shared.txt": "ours\n"}, repository=copy)
        copy.run("tag", "--force", tag)
        copy.run("push", "--quiet", "--force", "origin", f"refs/tags/{tag}")

    def merge_upgrade(self, copy_url: str, version: str) -> None:
        """What a person does with the pull request: a merge commit into main."""
        copy = self.clone(copy_url)
        copy.run("merge", "--quiet", "--no-ff", "-m", "merge", f"origin/upgrade/{version}")
        copy.run("push", "--quiet", "origin", "HEAD:main")
        copy.run("push", "--quiet", "origin", "--delete", f"upgrade/{version}")


class NewClientTests(Copies):
    def test_the_copy_holds_the_release_its_tag_and_the_client_folder(self) -> None:
        copy = self.clone(self.new_client("v1.0.0", disabled=("tendering", "blockers")))

        self.assertEqual(drifted(copy, "v1.0.0", "HEAD"), [])
        self.assertEqual(str(base_release(copy, "HEAD")), "v1.0.0")
        modules = json.loads((copy.path / "client/modules.json").read_text())
        self.assertEqual(modules["disabled"], ["blockers", "tendering"])
        settings = json.loads((copy.path / "client/settings.json").read_text())
        self.assertEqual(settings["client"]["displayName"]["ar"], "أكمي")
        self.assertIn('createdFrom: "v1.0.0"', (copy.path / "client/manifest.yaml").read_text())

    def test_work_that_is_not_released_does_not_reach_the_copy(self) -> None:
        self.commit("feat: tomorrow", {"app/new.txt": "x\n"})
        copy = self.clone(self.new_client("v1.0.0"))
        self.assertFalse((copy.path / "app/new.txt").exists())

    def test_with_every_module_on_there_is_no_module_list(self) -> None:
        copy = self.clone(self.new_client("v1.0.0", disabled=()))
        self.assertFalse((copy.path / "client/modules.json").exists())

    def test_a_dry_run_pushes_nothing(self) -> None:
        target = self.new_client("v1.0.0", dry_run=True)
        self.assertEqual(self.refs(target), {})

    def test_a_refused_client_folder_pushes_nothing(self) -> None:
        target = self.bare("acme")
        with self.assertRaisesRegex(ReleaseError, "no such module"):
            self.new_client("v1.0.0", target=target, refuse="no such module")
        self.assertEqual(self.refs(target), {})

    def test_a_target_that_holds_something_is_left_alone(self) -> None:
        target = self.new_client("v1.0.0")
        before = self.refs(target)
        with self.assertRaisesRegex(ReleaseError, "not empty"):
            self.new_client("v1.0.0", target=target)
        self.assertEqual(self.refs(target), before)

    def test_the_master_is_never_the_target(self) -> None:
        with self.assertRaisesRegex(ReleaseError, "master itself"):
            self.new_client("v1.0.0", target=self.master)

    def test_a_version_that_was_not_released_is_refused(self) -> None:
        with self.assertRaisesRegex(ReleaseError, "no release v1.9.0"):
            self.new_client("v1.9.0")


class PrivacyTests(unittest.TestCase):
    URL = "git@github.com:owner/acme.git"

    def test_a_public_repository_is_never_a_copy(self) -> None:
        with self.assertRaisesRegex(ReleaseError, "not private"):
            github.require_private(self.URL, lambda _: "false\n")
        github.require_private(self.URL, lambda _: "true\n")
        github.require_private(tempfile.gettempdir(), no_gh)

    def test_an_address_whose_visibility_cannot_be_asked_is_refused(self) -> None:
        for url in ("git@my-alias:owner/acme.git", "https://example.com/acme.git"):
            with self.subTest(url), self.assertRaisesRegex(ReleaseError, "cannot tell"):
                github.require_private(url, no_gh)

    def test_a_token_in_an_address_is_never_shown(self) -> None:
        self.assertEqual(redact("https://user:abc123@github.com/o/r"), "https://***@github.com/o/r")
        self.assertEqual(redact("https://u:pa@zz@host/x.git"), "https://***@host/x.git")


class UpgradeTests(Copies):
    def test_a_fix_reaches_every_copy_as_a_branch_with_a_merge_commit(self) -> None:
        first = self.new_client("v1.0.0", slug="acme")
        second = self.new_client("v1.0.0", slug="beta", disabled=())
        before = [self.refs(url)["refs/heads/main"] for url in (first, second)]
        self.patch()

        results = self.upgrade("v1.0.1", first, second)

        self.assertEqual([r.outcome for r in results], [Outcome.OPENED, Outcome.OPENED])
        for url, main in zip((first, second), before, strict=True):
            self.assertEqual(self.refs(url)["refs/heads/main"], main, "main is a person's to merge")
            copy = self.clone(url)
            parents = copy.run("log", "-1", "--format=%P", "origin/upgrade/v1.0.1").split()
            self.assertEqual(parents, [main, copy.run("rev-parse", "v1.0.1^{commit}")])
            self.assertEqual(copy.read("origin/upgrade/v1.0.1", "app/shared.txt"), "fixed")
            self.assertEqual(drifted(copy, "v1.0.1", "origin/upgrade/v1.0.1"), [])
            self.assertIsNotNone(copy.read("origin/upgrade/v1.0.1", "client/settings.json"))

    def test_the_pull_request_lists_everything_since_the_release_the_copy_is_on(self) -> None:
        copy = self.new_client("v1.0.0")
        self.commit("feat: a table", {"apps/api/drizzle/meta/_journal.json": self.journal("0000_start", "0001_a")})
        self.release("v1.1.0", new_settings=("FROM_1_1",))
        self.commit("feat: more", {"app/new.txt": "x\n"})
        self.release("v1.2.0", new_settings=("FROM_1_2",))

        with mock.patch.object(upgrade.github, "open_pull_request", return_value="url") as opened:
            self.upgrade("v1.2.0", copy)

        body = opened.call_args.args[3]
        self.assertIn("- New migrations: 0001_a\n", body)
        self.assertIn("- New settings: FROM_1_1, FROM_1_2\n", body)

    def older_line_patch(self) -> None:
        """A 1.0 patch with a setting of its own, released after 1.1."""
        self.on_branch("release/1.0")
        self.commit("fix: the bug", {"app/shared.txt": "fixed\n"}, branch="release/1.0")
        self.release("v1.0.1", new_settings=("FROM_1_0_1",))
        self.on_branch("main")

    def settings_listed(self, version: str, copy: str) -> str:
        with mock.patch.object(upgrade.github, "open_pull_request", return_value="url") as opened:
            self.upgrade(version, copy)
        body = opened.call_args.args[3]
        return body.split("- New settings: ")[1].split("\n")[0]

    def minor(self, version: str, setting: str, name: str) -> None:
        self.commit(f"feat: {name}", {f"app/{name}.txt": "x\n"})
        self.release(version, new_settings=(setting,))

    def test_a_setting_of_an_older_line_patch_merged_to_main_is_listed(self) -> None:
        self.minor("v1.1.0", "FROM_1_1", "more")
        copy = self.new_client("v1.1.0")
        self.older_line_patch()
        self.author.run("merge", "--quiet", "--no-ff", "-m", "merge: 1.0", "origin/release/1.0")
        self.minor("v1.2.0", "FROM_1_2", "most")

        self.assertEqual(self.settings_listed("v1.2.0", copy), "FROM_1_0_1, FROM_1_2")

    def test_a_setting_of_an_older_line_patch_carried_by_cherry_pick_is_listed(self) -> None:
        self.minor("v1.1.0", "FROM_1_1", "more")
        copy = self.new_client("v1.1.0")
        self.older_line_patch()
        self.author.run("cherry-pick", "origin/release/1.0")
        self.minor("v1.2.0", "FROM_1_2", "most")

        self.assertEqual(self.settings_listed("v1.2.0", copy), "FROM_1_0_1, FROM_1_2")

    def test_a_setting_the_copys_release_already_carries_is_not_listed_again(self) -> None:
        self.older_line_patch()
        self.author.run("cherry-pick", "origin/release/1.0")
        self.minor("v1.1.0", "FROM_1_1", "more")
        copy = self.new_client("v1.1.0")
        self.minor("v1.2.0", "FROM_1_2", "most")

        self.assertEqual(self.settings_listed("v1.2.0", copy), "FROM_1_2")

    def test_running_it_again_changes_nothing_before_and_after_the_merge(self) -> None:
        copy = self.new_client("v1.0.0")
        self.patch()
        self.upgrade("v1.0.1", copy)
        self.assertEqual(self.upgrade("v1.0.1", copy)[0].outcome, Outcome.WAITING)
        self.merge_upgrade(copy, "v1.0.1")
        self.assertEqual(self.upgrade("v1.0.1", copy)[0].outcome, Outcome.UP_TO_DATE)

    def test_the_next_minor_replaces_a_fix_that_main_made_differently(self) -> None:
        copy = self.new_client("v1.0.0")
        self.patch()
        self.upgrade("v1.0.1", copy)
        self.merge_upgrade(copy, "v1.0.1")
        fix = self.refs(self.master)["refs/heads/release/1.0"]
        self.on_branch("main")
        self.commit("fix: on main", {"app/shared.txt": "fixed another way\n"})
        self.release("v1.1.0", carried=(fix,))

        (result,) = self.upgrade("v1.1.0", copy)

        self.assertEqual(result.outcome, Outcome.OPENED, result.detail)
        merged = self.clone(copy)
        self.assertEqual(merged.read("origin/upgrade/v1.1.0", "app/shared.txt"), "fixed another way")
        self.assertEqual(drifted(merged, "v1.1.0", "origin/upgrade/v1.1.0"), [])

    def test_a_copy_on_a_newer_line_is_reported_as_needing_its_own_patch(self) -> None:
        old = self.new_client("v1.0.0", slug="acme")
        self.commit("feat: more", {"app/new.txt": "x\n"})
        self.release("v1.1.0")
        newer = self.new_client("v1.1.0", slug="beta")
        self.patch()

        results = self.upgrade("v1.0.1", old, newer)

        self.assertEqual([r.outcome for r in results], [Outcome.OPENED, Outcome.NEEDS_ITS_OWN_PATCH])
        self.assertTrue(results[1].outcome.needs_a_person)

    def test_a_dry_run_pushes_nothing(self) -> None:
        copy = self.new_client("v1.0.0")
        self.patch()
        before = self.refs(copy)
        (result,) = self.upgrade("v1.0.1", copy, dry_run=True)
        self.assertEqual(result.outcome, Outcome.WOULD_OPEN)
        self.assertEqual(self.refs(copy), before)

    def test_a_login_in_the_address_of_a_copy_is_never_shown(self) -> None:
        url = "https://someone:hunter2@example.invalid/acme.git"
        clients = [upgrade.Client(url, url)]
        self.release("v1.0.1")

        (result,) = upgrade.upgrade_all(
            clients, self.master, v("v1.0.1"), self.work(), self.publisher(), no_gh
        )

        self.assertEqual(result.client, "https://***@example.invalid/acme.git")
        self.assertNotIn("hunter2", "\n".join([*self.said, result.detail]))

    def test_a_copy_that_changed_shared_code_is_refused_and_the_others_still_get_the_fix(self) -> None:
        edited = self.new_client("v1.0.0", slug="acme")
        clean = self.new_client("v1.0.0", slug="beta")
        self.commit("edit", {"app/shared.txt": "ours\n"}, repository=self.clone(edited))
        self.patch()

        results = self.upgrade("v1.0.1", edited, clean)

        self.assertEqual([r.outcome for r in results], [Outcome.FAILED, Outcome.OPENED])
        self.assertIn("app/shared.txt", results[0].detail)
        self.assertNotIn("refs/heads/upgrade/v1.0.1", self.refs(edited))

    def test_tags_made_in_the_copy_do_not_hide_its_changes(self) -> None:
        # Moved, and invented: either would make the edit look like part of a release.
        for slug, tag in (("acme", "v1.0.0"), ("beta", "v1.0.9")):
            with self.subTest(tag):
                url = self.new_client("v1.0.0", slug=slug)
                self.edit_and_tag(url, tag)
                if not self.refs(self.master).get("refs/tags/v1.0.1"):
                    self.patch()
                (result,) = self.upgrade("v1.0.1", url)
                self.assertEqual(result.outcome, Outcome.FAILED, result.detail)
                self.assertIn("app/shared.txt", result.detail)

    def test_a_copy_below_the_lowest_version_is_told_which_to_take_first(self) -> None:
        copy = self.new_client("v1.0.0")
        self.commit("feat: more", {"app/new.txt": "x\n"})
        self.release("v1.1.0")
        self.release("v2.0.0", min_upgrade_from=v("v1.1.0"))
        (result,) = self.upgrade("v2.0.0", copy)
        self.assertEqual(result.outcome, Outcome.FAILED)
        self.assertIn("upgrade it to v1.1.0 first", result.detail)

    def test_the_guide_of_the_folder_follows_the_release(self) -> None:
        copy = self.new_client("v1.0.0")
        self.on_branch("release/1.0")
        self.commit("docs: the guide", {"client/README.md": "new guide\n"}, branch="release/1.0")
        self.release("v1.0.1")
        self.upgrade("v1.0.1", copy)
        self.assertEqual(self.clone(copy).read("origin/upgrade/v1.0.1", "client/README.md"), "new guide")


class CommandTests(Copies):
    def run_command(self, *arguments: str) -> tuple[int, str]:
        said = io.StringIO()
        with redirect_stdout(said), redirect_stderr(said):
            code = main(list(arguments))
        return code, said.getvalue()

    def test_drift_passes_on_a_copy_that_changed_only_its_folder(self) -> None:
        copy = self.clone(self.new_client("v1.0.0"))
        code, said = self.run_command("drift", "--repo", str(copy.path))
        self.assertEqual((code, said), (0, "drift: OK, only client/ differs from v1.0.0\n"))

    def test_drift_against_the_master_ignores_what_the_copy_tagged(self) -> None:
        url = self.new_client("v1.0.0")
        self.edit_and_tag(url, "v1.0.9")
        copy = self.clone(url)
        # Alone, the copy can vouch for itself; the operations repository cannot be told that.
        self.assertEqual(self.run_command("drift", "--repo", str(copy.path))[0], 0)
        code, said = self.run_command("drift", "--repo", str(copy.path), "--master", self.master)
        self.assertEqual(code, 1)
        self.assertIn("app/shared.txt", said)

    def test_drift_has_nothing_to_check_in_the_master(self) -> None:
        code, said = self.run_command("drift", "--repo", str(self.clone(self.master).path))
        self.assertEqual((code, said), (0, "drift: this is not a client's copy, nothing to check\n"))

    def test_drift_fails_a_copy_that_removed_its_manifest(self) -> None:
        copy = self.clone(self.new_client("v1.0.0"))
        arguments = ("drift", "--repo", str(copy.path))
        (copy.path / "client/manifest.yaml").unlink()
        uncommitted = self.run_command(*arguments)
        self.commit("edit", {"app/shared.txt": "ours\n"}, repository=copy)

        for code, said in (uncommitted, self.run_command(*arguments)):
            self.assertEqual(code, 1, said)
            self.assertIn("client/manifest.yaml was removed", said)

    def test_drift_does_not_guess_from_a_history_that_was_not_fetched(self) -> None:
        url = self.new_client("v1.0.0")
        copy = self.clone(url)
        copy.run("rm", "--quiet", "client/manifest.yaml")
        self.commit("edit", {"app/shared.txt": "ours\n"}, repository=copy)
        shallow = Repository.clone(f"file://{url}", self.work() / "shallow", "--depth=1")

        code, said = self.run_command("drift", "--repo", str(shallow.path))

        self.assertEqual(code, 1, said)
        self.assertIn("full history", said)

    def test_drift_from_the_operations_side_expects_a_copy(self) -> None:
        copy = self.clone(self.master)
        code, said = self.run_command("drift", "--repo", str(copy.path), "--master", self.master)
        self.assertEqual(code, 1)
        self.assertIn("is not a client's copy", said)

    def test_the_command_shows_no_login_either(self) -> None:
        url = "https://someone:hunter2@example.invalid/acme.git"
        self.release("v1.0.1")
        code, said = self.run_command(
            "upgrade", "--master", self.master, "--version", "v1.0.1", "--dry-run", "--copy", url
        )
        self.assertEqual(code, 1, said)
        self.assertNotIn("hunter2", said)

    def test_upgrade_reports_each_copy_and_fails_when_one_is_not_reached(self) -> None:
        copy = self.new_client("v1.0.0")
        self.patch()
        arguments = ("upgrade", "--master", self.master, "--version", "v1.0.1", "--dry-run")
        code, said = self.run_command(*arguments, "--copy", copy)
        self.assertEqual(code, 0)
        self.assertIn("would open a pull request", said)
        code, said = self.run_command(*arguments, "--copy", str(self.root / "absent.git"))
        self.assertEqual(code, 1)
        self.assertIn("failed", said)


@unittest.skipIf(yaml is None, "PyYAML is not installed")
class ClientsFileTests(World):
    def read(self, text: str) -> list:
        path = Path(self.root) / "clients.yaml"
        path.write_text(text, encoding="utf-8")
        return read_clients(path)

    def test_it_lists_each_client_and_its_repository(self) -> None:
        (entry,) = self.read("clients:\n  - name: acme\n    repository: /tmp/acme.git\n")
        self.assertEqual((entry.name, entry.repository), ("acme", "/tmp/acme.git"))

    def test_a_file_that_would_reach_nobody_is_an_error(self) -> None:
        for text in ("clients: []\n", "clients:\n  - name: acme\n", "[]\n", "clients: [\n"):
            with self.subTest(text), self.assertRaises(ReleaseError):
                self.read(text)


if __name__ == "__main__":
    unittest.main()
