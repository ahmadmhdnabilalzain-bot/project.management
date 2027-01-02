"""Every database role a migration grants to must be provisioned by the role scripts.

Migrations name roles that infrastructure creates (`GRANT ... TO "pm_relay"`, `CREATE POLICY ...
TO "pm_attachment_sweeper"`). If a role is missing, the first pre-deploy migration fails in the
demo (Neon) or in a client's cluster. This test reads the migrations and fails when a `pm_*` role
they mention is not created by `infra/neon/01-app-roles.sql` and by the local-dev
scripts in `infra/docker/postgres/init/`, so a new job role cannot be forgotten again.
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DRIZZLE = ROOT / "apps" / "api" / "drizzle"
# A draft grants to roles exactly as a numbered migration does, so it is checked the same way.
MIGRATIONS = sorted([*DRIZZLE.glob("*.sql"), *DRIZZLE.glob("drafts/*.sql")])
NEON_SCRIPT = ROOT / "infra" / "neon" / "01-app-roles.sql"
LOCAL_SCRIPTS = sorted((ROOT / "infra" / "docker" / "postgres" / "init").glob("*.sql"))

# `GRANT ... TO "pm_x"`, `REVOKE ... FROM pm_x`, `CREATE POLICY ... TO "pm_x"`, `ALTER POLICY ... TO pm_x`.
# A name followed by a dot is a schema (`FROM pm_grants.held_alone(...)`), not a role.
ROLE_REFERENCE = re.compile(r"""\b(?:TO|FROM)\s+"?(pm_[a-z0-9_]+)\b(?!"?\s*\.)""", re.IGNORECASE)
CREATE_ROLE = re.compile(r"""CREATE\s+ROLE\s+"?(pm_[a-z0-9_]+)"?""", re.IGNORECASE)


def roles_in_migrations() -> dict[str, set[str]]:
    found: dict[str, set[str]] = {}
    for path in MIGRATIONS:
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.lstrip().startswith("--"):
                continue
            for role in ROLE_REFERENCE.findall(line):
                found.setdefault(role.lower(), set()).add(path.name)
    return found


def roles_created_by(script: Path) -> set[str]:
    return {role.lower() for role in CREATE_ROLE.findall(script.read_text(encoding="utf-8"))}


class DatabaseRolesAreProvisioned(unittest.TestCase):
    def test_the_migrations_name_at_least_the_known_roles(self) -> None:
        # Guards against a regex that silently matches nothing.
        found = roles_in_migrations()
        for role in ("pm_app", "pm_relay", "pm_attachment_sweeper"):
            self.assertIn(role, found)

    def test_a_schema_is_not_taken_for_a_role(self) -> None:
        self.assertEqual([], ROLE_REFERENCE.findall("SELECT 1 FROM pm_grants.held_alone(x)"))
        self.assertEqual([], ROLE_REFERENCE.findall('SELECT 1 FROM "pm_grants"."heirs"(x)'))
        for line in ('GRANT SELECT ON "t" TO "pm_app";', "REVOKE ALL ON t FROM pm_app, pm_relay;"):
            self.assertEqual(["pm_app"], ROLE_REFERENCE.findall(line))

    def test_every_granted_role_is_created_by_the_demo_script(self) -> None:
        created = roles_created_by(NEON_SCRIPT)
        for role, files in sorted(roles_in_migrations().items()):
            with self.subTest(role=role):
                self.assertIn(
                    role,
                    created,
                    f"{role} is used in {sorted(files)} but infra/neon/01-app-roles.sql does not create it",
                )

    def test_every_granted_role_is_created_by_the_local_script(self) -> None:
        created = set().union(*map(roles_created_by, LOCAL_SCRIPTS))
        for role, files in sorted(roles_in_migrations().items()):
            with self.subTest(role=role):
                self.assertIn(
                    role,
                    created,
                    f"{role} is used in {sorted(files)} but no script in infra/docker/postgres/init/ creates it",
                )

    def test_the_demo_script_creates_job_roles_without_bypassrls(self) -> None:
        text = NEON_SCRIPT.read_text(encoding="utf-8")
        for role in ("pm_relay", "pm_attachment_sweeper"):
            with self.subTest(role=role):
                self.assertRegex(text, rf"CREATE ROLE {role} LOGIN[^']*NOBYPASSRLS")
                # The closing check inspects it for privileged attributes and memberships.
                self.assertIn(f"'{role}'", text.split("DO $check$", 1)[1])


if __name__ == "__main__":
    unittest.main()
