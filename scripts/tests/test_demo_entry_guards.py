"""The demo's one-click entry puts passwords into a login page. It must stay in the demo.

These are the checks that keep its theme and its passwords out of a production image, chart or
realm file, and keep the demo's people harmless (L-080).
"""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
THEME = "mubinflow-demo"
THEME_DIR = ROOT / "infra/render/demo/theme" / THEME / "login"
REALM = ROOT / "infra/docker/keycloak/demo/pm-demo-realm.json"
# What the identity provider would otherwise let people change about their own account.
ACCOUNT_ACTIONS = (
    "CONFIGURE_RECOVERY_AUTHN_CODES",
    "CONFIGURE_TOTP",
    "TERMS_AND_CONDITIONS",
    "UPDATE_EMAIL",
    "UPDATE_PASSWORD",
    "UPDATE_PROFILE",
    "VERIFY_EMAIL",
    "VERIFY_PROFILE",
    "delete_account",
    "delete_credential",
    "idp_link",
    "update_user_locale",
    "webauthn-register",
    "webauthn-register-passwordless",
)
# Where the demo is allowed to be spoken of.
DEMO_PLACES = (
    "infra/render/",
    "infra/docker/keycloak/demo/",
    # The overlay under which the browser test walks the demo's entry.
    "infra/story/demo/",
    "scripts/",
    "docs/",
)


def tracked() -> list[str]:
    listed = subprocess.run(
        ["git", "ls-files"], cwd=ROOT, check=True, capture_output=True, text=True
    )
    # A link to a folder is listed too; its files are listed where they are.
    return [path for path in listed.stdout.splitlines() if (ROOT / path).is_file()]


def read(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8", errors="ignore")


def properties() -> dict[str, str]:
    lines = (THEME_DIR / "theme.properties").read_text(encoding="utf-8").splitlines()
    return dict(line.split("=", 1) for line in lines if "=" in line and not line.startswith("#"))


def service(name: str) -> str:
    """The block of one service in the blueprint."""
    blocks = re.split(r"\n\s+- type: ", read("render.yaml"))
    [found] = [block for block in blocks if re.search(rf"\n\s+name: {name}\n\s+runtime:", block)]
    return found


class ThemeStaysInTheDemoTest(unittest.TestCase):
    def test_no_file_outside_the_demo_names_the_theme(self) -> None:
        outside = [
            path
            for path in tracked()
            if not path.startswith(DEMO_PLACES) and THEME in read(path)
        ]
        self.assertEqual(outside, [])

    def test_only_the_demo_image_of_keycloak_takes_the_theme(self) -> None:
        dockerfiles = [path for path in tracked() if path.endswith("Dockerfile")]
        # The folder as a whole or its theme; another file of it, such as the seed, holds neither.
        takes = re.compile(r"infra/render/demo(/theme|/?\s)")
        takers = [path for path in dockerfiles if takes.search(read(path))]
        self.assertEqual(takers, ["infra/render/keycloak/Dockerfile"])

    def test_only_the_demo_blueprint_closes_the_web_app_behind_a_key(self) -> None:
        setters = [
            path
            for path in tracked()
            if "EDGE_GATE" in read(path)
            and not path.startswith(("docs/", "scripts/", "infra/edge/gates/", "infra/story/demo/"))
        ]
        self.assertEqual(sorted(setters), ["apps/web/Dockerfile", "render.yaml"])
        self.assertIn("\nARG EDGE_GATE=none\n", read("apps/web/Dockerfile"))


class PasswordsTest(unittest.TestCase):
    def test_no_password_is_written_in_the_theme_or_the_realm(self) -> None:
        passwords = {k: v for k, v in properties().items() if k.startswith("demoPassword.")}
        for key, value in passwords.items():
            self.assertRegex(value, r"^\$\{env\.DEMO_PASSWORD_[A-Z]+:\}$", key)
        for user in json.loads(REALM.read_text())["users"]:
            for credential in user["credentials"]:
                self.assertRegex(credential["value"], r"^\$\{DEMO_PASSWORD_[A-Z]+\}$")

    def test_each_card_is_a_person_of_the_realm_with_that_persons_password(self) -> None:
        values = properties()
        realm = {
            user["email"]: user["credentials"][0]["value"]
            for user in json.loads(REALM.read_text())["users"]
        }
        cards = values["demoPeople"].split(",")
        self.assertEqual(len(cards), len(realm))
        for who in cards:
            variable = values[f"demoPassword.{who}"].removeprefix("${env.").removesuffix(":}")
            self.assertEqual(realm[values[f"demoEmail.{who}"]], f"${{{variable}}}", who)

    def test_the_people_are_invented_and_none_is_an_administrator(self) -> None:
        for user in json.loads(REALM.read_text())["users"]:
            self.assertTrue(user["email"].endswith(".example.com"), user["email"])
            self.assertEqual(user["username"], user["email"])
            self.assertEqual(set(user) & {"clientRoles", "groups"}, set())
            self.assertTrue(all(role.startswith("party-") for role in user["realmRoles"]))

    def test_each_deployment_generates_the_passwords_and_is_given_its_own_key(self) -> None:
        keycloak = service("pm-demo-keycloak")
        for user in json.loads(REALM.read_text())["users"]:
            variable = user["credentials"][0]["value"].strip("${}")
            self.assertRegex(keycloak, rf"key: {variable}\n\s+generateValue: true", variable)
        for edge in ("pm-demo-web", "pm-demo-auth"):
            self.assertRegex(service(edge), r"key: DEMO_ACCESS_KEY\n\s+sync: false", edge)

    def test_the_people_cannot_change_their_own_account(self) -> None:
        """One account serves every visitor, so it stays as the realm file made it."""
        actions = json.loads(REALM.read_text()).get("requiredActions", [])
        self.assertEqual(sorted(a["alias"] for a in actions), sorted(ACCOUNT_ACTIONS))
        self.assertEqual([a["alias"] for a in actions if a["enabled"] or a["defaultAction"]], [])

    def test_a_required_check_tries_the_doors_of_the_private_link(self) -> None:
        ci = read(".github/workflows/ci.yml")
        [job] = re.findall(r"\n  workflow-lint:\n(.*?)(?=\n  [\w-]+:\n|\n  #)", ci, re.DOTALL)
        self.assertIn("run: python3 scripts/ci/check_demo_gate.py", job)
        self.assertNotIn("continue-on-error", job)

    def test_wrong_passwords_still_lock_an_account(self) -> None:
        self.assertIs(json.loads(REALM.read_text())["bruteForceProtected"], True)


    def test_the_old_product_name_is_nowhere_a_visitor_can_read(self) -> None:
        old = re.compile(r"project management|إدارة المشاريع", re.IGNORECASE)
        places = [ROOT / "infra/render/demo", ROOT / "infra/docker/keycloak", ROOT / "infra/story/realm"]
        for place in places:
            for path in place.rglob("*"):
                if path.suffix in (".ftl", ".properties", ".json", ".html"):
                    with self.subTest(file=str(path.relative_to(ROOT))):
                        self.assertIsNone(old.search(path.read_text(encoding="utf-8")))


    def test_a_changed_stylesheet_of_the_start_page_has_a_new_name(self) -> None:
        """Keycloak serves a theme's files under one address for as long as its database lives,
        and browsers keep them for a month: a changed file needs a new name."""
        theme = ROOT / "infra/render/demo/theme/mubinflow-demo/login"
        properties = (theme / "theme.properties").read_text(encoding="utf-8")
        [name] = re.findall(r"^styles=(\S+)$", properties, re.MULTILINE)
        content = (theme / "resources" / name).read_bytes()
        known = {"css/demo-2.css": "36b60574389d946b"}
        self.assertEqual(hashlib.sha256(content).hexdigest()[:16], known.get(name), name)


if __name__ == "__main__":
    unittest.main()
