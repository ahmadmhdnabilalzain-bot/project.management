"""Unit tests for scripts/gen_permission_catalogue.py (fixture trees in temp dirs)."""

from __future__ import annotations

import contextlib
import io
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import gen_permission_catalogue as gen  # noqa: E402

SPEC = """# 01. Platform core

### 3.3 Permission catalogue

| Resource | Actions | Owner | Release | Notes |
| --- | --- | --- | --- | --- |
| `rfi` | `view`, `create`, `respond` | 02 | R1 | |
| `noc` | `view`, `view_fee` | 02 | R1 | |
| `search` | `query` | 01 | R1 | |

#### 3.3.1 Baseline permissions

Every project role below also holds this baseline.

`search:query`, `rfi:view`.

### 3.4 Role templates

#### 3.4.1 Party-type templates

| Resource | Developer | Consultant | Contractor | Subcontractor | Default ABAC |
| --- | --- | --- | --- | --- | --- |
| `rfi` | view | view, respond | view, create, respond | view, create, respond | A1, A2 |

#### 3.4.2 Site-role templates

| Role | Party | Explicit permissions | ABAC scope |
| --- | --- | --- | --- |
| Project manager (PM) | Contractor | `rfi:create` | A1 |
| Foreman | Contractor, Subcontractor | `rfi:create` | A1, A2, A5 (own crew). Per-string additions: `rfi:create` also A9 (own crew) |
| Subcontractor foreman | Subcontractor | Same strings as Foreman | A1 |
| Tenant admin | Host tenant | `rfi:view` | |

#### 3.4.3 Roles added by module specs 04 to 07

| Role | Party | Source | Explicit permissions | ABAC scope |
| --- | --- | --- | --- | --- |
| Platform administrator | Platform staff | 01 (R1) | `rfi:view` | Group (G) |

#### 3.4.4 Grants added to the roles in 3.4.2 by module specs

| Role (3.4.2) | Release | Added explicit permissions |
| --- | --- | --- |
| Foreman, Contractor and Subcontractor | R2 | `rfi:respond` |
| Project manager (PM), Contractor and Tenant admin | R1 | `noc:view`, `noc:view_fee` (PM only) |

- **Foreman conditions are per string.** A9 fails closed until crews exist. Strings the later releases add that act on crew records (`rfi:respond`) carry A9 as well.

### 3.5 Field-sensitivity classes

## 6. Business rules

| ID | Rule | Source |
| --- | --- | --- |
| R-54 | Maker-checker: `rfi:respond` and `noc:view_fee` need a different user from the maker (the `search:query` user is excluded). | 01 |
"""


def make_tree(spec: str) -> Path:
    root = Path(tempfile.mkdtemp())
    modules = root / "docs" / "product" / "modules"
    modules.mkdir(parents=True)
    (modules / "01-platform-core.md").write_text(spec, encoding="utf-8")
    return root


def run_main(args: list[str]) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = gen.main(args)
    return code, out.getvalue(), err.getvalue()


class GenerateTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = make_tree(SPEC)
        self.out = gen.generate(self.root)
        self.catalogue = self.out[str(gen.OUT_DIR / gen.CATALOGUE_OUT)]
        self.roles = self.out[str(gen.OUT_DIR / gen.ROLES_OUT)]

    def test_catalogue_lists_pairs_in_document_order(self) -> None:
        order = [
            "'rfi:view'",
            "'rfi:create'",
            "'rfi:respond'",
            "'noc:view'",
            "'noc:view_fee'",
            "'search:query'",
        ]
        positions = [self.catalogue.index(token) for token in order]
        self.assertEqual(positions, sorted(positions))

    def test_outputs_are_marked_generated(self) -> None:
        for content in self.out.values():
            self.assertIn("DO NOT EDIT", content)

    def test_baseline_is_expanded_into_project_roles_but_not_platform_admin(
        self,
    ) -> None:
        pm = self.roles.split("  foreman: {")[0]
        self.assertIn("'search:query'", pm)
        admin = self.roles.split("  platform_administrator: {")[1]
        self.assertNotIn("'search:query'", admin)

    def test_a_role_may_be_left_without_one_baseline_permission(self) -> None:
        excluded = {"Tenant admin": frozenset({"search:query"})}
        with mock.patch.dict(gen.BASELINE_EXCLUSIONS, excluded, clear=True):
            roles = gen.generate(self.root)[str(gen.OUT_DIR / gen.ROLES_OUT)]

        admin = roles.split("  tenant_admin: {")[1].split("  platform_administrator: {")[0]
        self.assertNotIn("'search:query'", admin)
        self.assertIn("'search:query'", roles.split("  foreman: {")[0])

    def test_added_grants_reach_each_named_role_and_the_pm_only_qualifier_is_honoured(
        self,
    ) -> None:
        pm = self.roles.split("  project_manager: {")[1].split("  foreman: {")[0]
        admin = self.roles.split("  tenant_admin: {")[1].split(
            "  platform_administrator: {"
        )[0]
        self.assertIn("'noc:view_fee'", pm)
        self.assertIn("'noc:view'", admin)
        self.assertNotIn("'noc:view_fee'", admin)

    def test_same_strings_alias_copies_final_grants_including_additions(self) -> None:
        sub = self.roles.split("  subcontractor_foreman: {")[1].split(
            "  tenant_admin: {"
        )[0]
        self.assertIn("'rfi:respond'", sub)

    def test_party_labels_map_to_closed_values(self) -> None:
        self.assertIn("parties: ['contractor', 'subcontractor']", self.roles)
        self.assertIn("parties: ['host_tenant']", self.roles)
        self.assertIn("parties: ['platform_staff']", self.roles)

    def test_abac_codes_are_extracted(self) -> None:
        self.assertIn("abac: ['A1', 'A2', 'A5']", self.roles)

    def test_party_ceilings_are_generated(self) -> None:
        self.assertIn("PARTY_CEILINGS", self.catalogue)
        self.assertIn("'rfi:respond'", self.catalogue.split("consultant:")[1])

    def test_unknown_permission_in_a_role_is_rejected(self) -> None:
        root = make_tree(
            SPEC.replace(
                "| Project manager (PM) | Contractor | `rfi:create` |",
                "| Project manager (PM) | Contractor | `rfi:teleport` |",
            )
        )
        with self.assertRaises(gen.SpecError):
            gen.generate(root)

    def test_unknown_role_in_added_grants_is_rejected(self) -> None:
        root = make_tree(
            SPEC.replace(
                "| Foreman, Contractor and Subcontractor | R2 |", "| Ghost role | R2 |"
            )
        )
        with self.assertRaises(gen.SpecError):
            gen.generate(root)

    def test_unknown_party_label_is_rejected(self) -> None:
        root = make_tree(SPEC.replace("| Contractor, Subcontractor |", "| Martians |"))
        with self.assertRaises(gen.SpecError):
            gen.generate(root)

    def test_duplicate_catalogue_pair_is_rejected(self) -> None:
        root = make_tree(
            SPEC.replace(
                "| `noc` | `view`, `view_fee` |",
                "| `noc` | `view`, `view_fee` |\n| `noc` | `view` |",
            )
        )
        with self.assertRaises(gen.SpecError):
            gen.generate(root)


class ConditionAndSodTests(unittest.TestCase):
    def setUp(self) -> None:
        self.out = gen.generate(make_tree(SPEC))
        self.roles = next(v for k, v in self.out.items() if k.endswith("role-grants.ts"))
        self.catalogue = next(v for k, v in self.out.items() if k.endswith("catalogue.ts"))

    def foreman(self) -> str:
        return self.roles.split("  foreman: {")[1].split("  subcontractor_foreman: {")[0]

    def test_per_string_conditions_come_from_the_abac_cell(self) -> None:
        self.assertIn("'rfi:create': ['A9']", self.foreman())

    def test_prose_note_adds_a9_to_later_release_strings(self) -> None:
        self.assertIn("'rfi:respond': ['A9']", self.foreman())

    def test_aliases_copy_conditions(self) -> None:
        sub = self.roles.split("  subcontractor_foreman: {")[1].split("  tenant_admin: {")[0]
        self.assertIn("'rfi:respond': ['A9']", sub)

    def test_roles_without_per_string_conditions_render_an_empty_map(self) -> None:
        pm = self.roles.split("  project_manager: {")[1].split("  foreman: {")[0]
        self.assertIn("conditions: {},", pm)

    def test_separation_of_duties_excludes_parenthesised_references(self) -> None:
        block = self.catalogue.split("SEPARATION_OF_DUTIES_PERMISSIONS")[1]
        self.assertIn("'noc:view_fee'", block)
        self.assertIn("'rfi:respond'", block)
        self.assertNotIn("'search:query'", block)

    def test_missing_r54_is_a_spec_error(self) -> None:
        with self.assertRaises(gen.SpecError):
            gen.generate(make_tree(SPEC.replace("| R-54 |", "| R-99 |")))

    def test_r54_naming_a_permission_outside_the_catalogue_is_rejected(self) -> None:
        with self.assertRaises(gen.SpecError):
            gen.generate(make_tree(SPEC.replace("`noc:view_fee` need", "`noc:teleport` need")))

    def test_missing_foreman_note_is_a_spec_error(self) -> None:
        spec = SPEC.replace("Foreman conditions are per string", "Something else")
        with self.assertRaises(gen.SpecError):
            gen.generate(make_tree(spec))

    def test_per_string_condition_on_a_permission_the_role_lacks_is_rejected(self) -> None:
        spec = SPEC.replace("`rfi:create` also A9", "`noc:view` also A9")
        with self.assertRaises(gen.SpecError):
            gen.generate(make_tree(spec))

    def test_duplicate_role_id_fails_loudly(self) -> None:
        spec = SPEC.replace(
            "| Tenant admin | Host tenant | `rfi:view` | |",
            "| Tenant admin | Host tenant | `rfi:view` | |\n| Tenant  admin | Host tenant | `rfi:view` | |",
        )
        with self.assertRaises(gen.SpecError):
            gen.generate(make_tree(spec))

    def test_a_note_that_marks_a_for_style_text_is_not_an_a5_condition(self) -> None:
        spec = SPEC.replace(
            "`rfi:create` also A9 (own crew)",
            "`rfi:create` also A9 (own crew). `rfi:create` is an A5-style rule, written out",
        )
        out = gen.generate(make_tree(spec))
        roles = next(v for k, v in out.items() if k.endswith("role-grants.ts"))
        self.assertNotIn("'A5', 'A9'", roles)


class PartyClassTests(unittest.TestCase):
    """Party classes are columns of the 3.4.1 table: any number is accepted (L-038)."""

    OLD_TABLE = (
        "| Resource | Developer | Consultant | Contractor | Subcontractor | Default ABAC |\n"
        "| --- | --- | --- | --- | --- | --- |\n"
        "| `rfi` | view | view, respond | view, create, respond | view, create, respond | A1, A2 |"
    )
    SIX = (
        "| Resource | Developer | Consultant | Contractor | Subcontractor | Financier | Default ABAC |\n"
        "| --- | --- | --- | --- | --- | --- | --- |\n"
        "| `rfi` | view | view, respond | view, create, respond | view, create, respond | view | A1, A2 |"
    )

    def generated(self, spec: str) -> tuple[str, str]:
        out = gen.generate(make_tree(spec))
        return (
            next(v for k, v in out.items() if k.endswith("catalogue.ts")),
            next(v for k, v in out.items() if k.endswith("role-grants.ts")),
        )

    def test_the_fixture_table_is_what_the_replacement_expects(self) -> None:
        self.assertIn(self.OLD_TABLE, SPEC)

    def test_a_synthetic_sixth_column_becomes_a_class_with_its_own_ceiling(self) -> None:
        catalogue, _ = self.generated(SPEC.replace(self.OLD_TABLE, self.SIX))
        self.assertIn("  'subcontractor',\n  'financier',\n] as const;", catalogue)
        self.assertIn("financier: [", catalogue)
        self.assertIn("} as const satisfies Record<PartyClassId, readonly string[]>;", catalogue)
        self.assertNotIn("'developer' | 'consultant'", catalogue)

    def test_a_role_may_name_the_new_class_as_its_party(self) -> None:
        spec = SPEC.replace(self.OLD_TABLE, self.SIX).replace(
            "| Tenant admin | Host tenant | `rfi:view` | |",
            "| Tenant admin | Host tenant | `rfi:view` | |\n| Lender rep | Financier | `rfi:view` | A1 |",
        )
        _, roles = self.generated(spec)
        self.assertIn("parties: ['financier']", roles)

    def test_a_class_ceiling_applies_to_roles_of_the_new_class(self) -> None:
        spec = SPEC.replace(self.OLD_TABLE, self.SIX).replace(
            "| Tenant admin | Host tenant | `rfi:view` | |",
            "| Tenant admin | Host tenant | `rfi:view` | |\n| Lender rep | Financier | `rfi:create` | A1 |",
        )
        with self.assertRaises(gen.SpecError):
            gen.generate(make_tree(spec))

    def test_a_column_that_collides_with_a_reserved_party_is_rejected(self) -> None:
        spec = SPEC.replace(self.OLD_TABLE, self.SIX.replace("Financier", "Any"))
        with self.assertRaises(gen.SpecError):
            gen.generate(make_tree(spec))

    def test_a_table_without_party_columns_is_rejected(self) -> None:
        bare = "| Resource | Default ABAC |\n| --- | --- |\n| `rfi` | A1 |"
        with self.assertRaises(gen.SpecError):
            gen.generate(make_tree(SPEC.replace(self.OLD_TABLE, bare)))


class ScopeAndCeilingTests(unittest.TestCase):
    def render(self, spec: str) -> str:
        return gen.generate(make_tree(spec))[str(gen.OUT_DIR / gen.CATALOGUE_OUT)]

    def test_scope_marks_are_extracted(self) -> None:
        spec = SPEC.replace(
            "| `rfi` | `view`, `create`, `respond` |",
            "| `rfi` | `view`, `create` (T), `respond` (T and project) |",
        ).replace("| `noc` | `view`, `view_fee` |", "| `noc` | `view` (G), `view_fee` (soft) |")
        out = self.render(spec)
        self.assertIn("'rfi:create': 'tenant'", out)
        self.assertIn("'rfi:respond': 'tenant_or_project'", out)
        self.assertIn("'noc:view': 'group'", out)
        self.assertNotIn("'noc:view_fee':", out)
        self.assertNotIn("'rfi:view':", out)

    def test_operator_plane_mark_is_extracted_and_typed(self) -> None:
        spec = SPEC.replace(
            "| `noc` | `view`, `view_fee` |",
            "| `noc` | `view`, `view_fee` (O) |",
        )
        out = self.render(spec)
        self.assertIn("'noc:view_fee': 'operator_plane'", out)
        self.assertNotIn("'noc:view':", out)
        # The generated type admits the new kind, so a typed consumer can switch on it.
        self.assertIn("'tenant' | 'tenant_or_project' | 'group' | 'operator_plane'", out)

    def test_an_unknown_scope_word_is_not_a_scope_mark(self) -> None:
        self.assertIsNone(gen.scope_mark("operator"))
        self.assertEqual(gen.scope_mark("O"), "operator_plane")

    def test_ceiling_resources_list_every_row_even_when_all_parties_get_none(self) -> None:
        spec = SPEC.replace(
            "| `rfi` | view | view, respond | view, create, respond | view, create, respond | A1, A2 |",
            "| `rfi` | view | view, respond | view, create, respond | view, create, respond | A1, A2 |\n"
            "| `search` | none | none | none | none | A1 |",
        )
        out = self.render(spec)
        self.assertIn("PARTY_CEILING_RESOURCES", out)
        self.assertIn("'search'", out.split("PARTY_CEILING_RESOURCES")[1])


class OwnOrganisationProseTests(unittest.TestCase):
    PM_ROW = "| Project manager (PM) | Contractor | `rfi:create` | A1 |"

    def spec_with(self, abac: str) -> str:
        return SPEC.replace(
            self.PM_ROW, f"| Project manager (PM) | Contractor | `rfi:create` | {abac} |"
        )

    def test_own_organisation_prose_without_a2_is_rejected_and_names_the_role(self) -> None:
        for prose in (
            "A1. Own organisation only (S1)",
            "A1, S2 clearance. Own books only",
            "A1, S2 clearance, own legal entity",
            "A1. Own side only",
            "A1. Own-organisation only",
        ):
            with self.subTest(prose=prose):
                with self.assertRaises(gen.SpecError) as caught:
                    gen.generate(make_tree(self.spec_with(prose)))
                self.assertIn("Project manager (PM)", str(caught.exception))
                self.assertIn("A2", str(caught.exception))

    def test_own_organisation_prose_with_a2_generates(self) -> None:
        gen.generate(make_tree(self.spec_with("A1, A2. Own organisation only (S1)")))

    def test_a_per_string_a2_is_read_as_a_condition_on_that_string(self) -> None:
        spec = self.spec_with("A1. Per-string additions: `rfi:create` also A2")

        roles = gen.generate(make_tree(spec))[str(gen.OUT_DIR / gen.ROLES_OUT)]

        pm = roles.split("  project_manager: {")[1].split("  foreman: {")[0]
        self.assertIn("'rfi:create': ['A2']", pm)


    def test_a_per_string_a2_may_limit_a_string_that_3_4_4_grants(self) -> None:
        # `noc:view` reaches the PM only through the 3.4.4 table, read after the role table.
        spec = self.spec_with("A1. Per-string additions: `noc:view` also A2")

        roles = gen.generate(make_tree(spec))[str(gen.OUT_DIR / gen.ROLES_OUT)]

        pm = roles.split("  project_manager: {")[1].split("  foreman: {")[0]
        self.assertIn("'noc:view': ['A2']", pm)


class ConditionsAreHeldTests(unittest.TestCase):
    def role(self, permissions: set[str]) -> "gen.Role":
        return gen.Role(
            name="Timekeeper",
            id="timekeeper",
            parties=[],
            abac=[],
            permissions=permissions,
            conditions={"rfi:view": ["A2"]},
            line=7,
        )

    def test_a_condition_on_a_held_string_passes(self) -> None:
        gen.check_conditions_are_held([self.role({"rfi:view"})])

    def test_a_condition_on_a_string_the_role_lacks_names_the_line_role_and_string(self) -> None:
        with self.assertRaises(gen.SpecError) as caught:
            gen.check_conditions_are_held([self.role({"rfi:create"})])

        for part in ("line 7", "Timekeeper", "rfi:view"):
            self.assertIn(part, str(caught.exception))


class CeilingRuleTests(unittest.TestCase):
    def test_a_grant_above_the_party_ceiling_is_a_hard_error_listing_it(self) -> None:
        spec = SPEC.replace(
            "| Project manager (PM) | Contractor | `rfi:create` |",
            "| Project manager (PM) | Contractor | `rfi:create`, `rfi:view`, `rfi:respond` |",
        ).replace("view, create, respond | view, create, respond |", "view, create | view, create |")
        with self.assertRaises(gen.SpecError) as raised:
            gen.generate(make_tree(spec))
        self.assertIn("rfi:respond", str(raised.exception))
        self.assertIn("3.4.2", str(raised.exception))

    def test_main_exits_2_on_ceiling_violations_and_writes_nothing(self) -> None:
        spec = SPEC.replace("view, create, respond | view, create, respond |", "view, create | view, create |")
        root = make_tree(spec)
        code, _, err = run_main([str(root)])
        self.assertEqual(code, 2)
        self.assertIn("exceed the party ceiling", err)
        self.assertFalse((root / gen.OUT_DIR).exists())

    def test_baseline_permissions_count_as_inside_every_ceiling(self) -> None:
        # `search:query` is baseline; give `search` a 3.4.1 row that lists no party for it.
        spec = SPEC.replace(
            "| `rfi` | view | view, respond |",
            "| `search` | none | none | none | none | A1 |\n| `rfi` | view | view, respond |",
        ).replace("| Project manager (PM) | Contractor | `rfi:create` |", "| Project manager (PM) | Contractor | `rfi:create`, `search:query` |")
        out = gen.generate(make_tree(spec))
        catalogue = out[str(gen.OUT_DIR / gen.CATALOGUE_OUT)]
        self.assertIn("'search:query'", catalogue.split("PARTY_CEILINGS")[1])

    def test_only_listed_four_party_types_are_constrained(self) -> None:
        # Tenant admin (host tenant) holds rfi:view and Platform administrator rfi:view: no ceiling.
        gen.generate(make_tree(SPEC))


class MainTests(unittest.TestCase):
    def test_write_then_check_is_clean_and_edit_is_drift(self) -> None:
        root = make_tree(SPEC)
        self.assertEqual(run_main([str(root)])[0], 0)
        self.assertEqual(run_main([str(root), "--check"])[0], 0)
        target = root / gen.OUT_DIR / gen.CATALOGUE_OUT
        target.write_text(
            target.read_text(encoding="utf-8") + "// manual edit\n", encoding="utf-8"
        )
        code, _, err = run_main([str(root), "--check"])
        self.assertEqual(code, 1)
        self.assertIn(gen.CATALOGUE_OUT, err)

    def test_check_reports_missing_output_as_drift(self) -> None:
        root = make_tree(SPEC)
        self.assertEqual(run_main([str(root), "--check"])[0], 1)

    def test_check_does_not_write(self) -> None:
        root = make_tree(SPEC)
        run_main([str(root), "--check"])
        self.assertFalse((root / gen.OUT_DIR).exists())

    def test_unreadable_spec_exits_2(self) -> None:
        root = Path(tempfile.mkdtemp())
        self.assertEqual(run_main([str(root)])[0], 2)


if __name__ == "__main__":
    unittest.main()
