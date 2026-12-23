"""Unit tests for scripts/check_demo_seed.py.

Every rule is pinned twice: the shipped dataset must pass it, and a bad fixture
(the shipped dataset with one deliberate defect) must be rejected by that rule
and no other structural rule.
"""

from __future__ import annotations

import copy
import io
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import check_demo_seed as cds  # noqa: E402

SEED_DIR = cds.DEFAULT_DIR
DOC = cds.load_seed(SEED_DIR)
SCHEMA = cds.load_schema(SEED_DIR / cds.SCHEMA_FILE)
DENY = cds.load_deny_list(SEED_DIR / cds.DENY_FILE)


def run(mutate=None, schema_mutate=None, deny=None) -> list[cds.Finding]:
    """Check a mutated deep copy of the shipped dataset."""
    doc = copy.deepcopy(DOC)
    schema = copy.deepcopy(SCHEMA)
    if mutate:
        mutate(doc)
    if schema_mutate:
        schema_mutate(schema)
    return cds.check_seed(doc, schema, DENY if deny is None else deny)


def mutated(mutate) -> dict:
    doc = copy.deepcopy(DOC)
    mutate(doc)
    return doc


def rules(findings: list[cds.Finding]) -> set[str]:
    return {f.rule for f in findings}


def by_id(doc: dict, collection: str, ident: str) -> dict:
    return next(item for item in doc[collection] if item["id"] == ident)


class ShippedDatasetTests(unittest.TestCase):
    def test_shipped_dataset_passes_every_rule(self) -> None:
        self.assertEqual([], run())

    def test_cli_succeeds_on_the_shipped_dataset(self) -> None:
        out = io.StringIO()
        with redirect_stdout(out):
            self.assertEqual(0, cds.main([]))
        self.assertIn("OK:", out.getvalue())

    def test_cli_exits_2_when_the_directory_is_missing(self) -> None:
        err = io.StringIO()
        with redirect_stderr(err):
            self.assertEqual(2, cds.main(["--dir", "/nonexistent/demo-seed"]))
        self.assertIn("ERROR", err.getvalue())

    def test_cli_exits_1_and_names_the_rule_on_a_bad_dataset(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp)
            for file in SEED_DIR.iterdir():
                (target / file.name).write_text(file.read_text(encoding="utf-8"), encoding="utf-8")
            parties = target / "02-parties.yaml"
            parties.write_text(parties.read_text(encoding="utf-8").replace("Ironbark Contracting LLC", "Emaar Contracting"), encoding="utf-8")
            out, err = io.StringIO(), io.StringIO()
            with redirect_stdout(out), redirect_stderr(err):
                self.assertEqual(1, cds.main(["--dir", str(target)]))
        self.assertIn("DENY:", out.getvalue())

    def test_a_key_defined_in_two_files_is_refused(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp)
            (target / "a.yaml").write_text("companies: []\n", encoding="utf-8")
            (target / "b.yaml").write_text("companies: []\n", encoding="utf-8")
            with self.assertRaises(cds.SeedError):
                cds.load_seed(target)


class YamlReaderTests(unittest.TestCase):
    def test_reader_matches_pyyaml_on_every_dataset_file(self) -> None:
        try:
            import yaml  # type: ignore[import-not-found]
        except ImportError:
            self.skipTest("PyYAML is not installed (CI does not install it)")
        for file in sorted(SEED_DIR.glob("*.yaml")):
            text = file.read_text(encoding="utf-8")
            self.assertEqual(yaml.safe_load(text), cds.parse_yaml(text, file.name), file.name)

    def test_block_and_flow_structures(self) -> None:
        text = (
            "# comment\n"
            "a: 1 # trailing\n"
            "b:\n"
            "  - x: 1\n"
            "    y: [1, two, null]\n"
            "  - { k: \"v # not a comment\", n: -2.5, t: true }\n"
            "c:\n"
            "  d: 'it''s'\n"
            "  e: []\n"
        )
        self.assertEqual(
            {
                "a": 1,
                "b": [{"x": 1, "y": [1, "two", None]}, {"k": "v # not a comment", "n": -2.5, "t": True}],
                "c": {"d": "it's", "e": []},
            },
            cds.parse_yaml(text),
        )

    def test_bad_input_is_refused_with_a_location(self) -> None:
        bad = {
            "tab": "a:\n\tb: 1\n",
            "duplicate key": "a: 1\na: 2\n",
            "unquoted colon": "a: some text: more\n",
            "unterminated quote": 'a: "open\n',
            "unclosed flow": "a: [1, 2\n",
            "anchor": "a: &x 1\n",
            "empty": "# only a comment\n",
            "stray indent": "a: 1\n  b: 2\n",
        }
        for name, text in bad.items():
            with self.subTest(name), self.assertRaises(cds.SeedError) as ctx:
                cds.parse_yaml(text, "t.yaml")
            self.assertIn("t.yaml", str(ctx.exception))


class SchemaValidatorTests(unittest.TestCase):
    def test_supported_keywords(self) -> None:
        schema = {
            "type": "object", "required": ["n"], "additionalProperties": False,
            "properties": {"n": {"type": "integer", "minimum": 1, "maximum": 3},
                           "s": {"type": "string", "pattern": "^a", "maxLength": 3},
                           "l": {"type": "array", "items": {"enum": [1, 2]}, "minItems": 1, "uniqueItems": True}},
        }
        self.assertEqual([], cds.validate_schema({"n": 2, "s": "ab", "l": [1, 2]}, schema))
        for bad in ({}, {"n": 0}, {"n": True}, {"n": 2, "s": "bcd"}, {"n": 2, "s": "abcd"},
                    {"n": 2, "l": []}, {"n": 2, "l": [3]}, {"n": 2, "l": [1, 1]}, {"n": 2, "x": 1}):
            with self.subTest(bad):
                self.assertTrue(cds.validate_schema(bad, schema))

    def test_unsupported_keyword_is_an_error_not_silently_ignored(self) -> None:
        findings = cds.validate_schema({}, {"type": "object", "oneOf": []})
        self.assertIn("unsupported schema keyword", findings[0].message)

    def test_unresolvable_ref_is_an_error(self) -> None:
        self.assertTrue(cds.validate_schema(1, {"$ref": "#/$defs/nope"}, {"$defs": {}}))


class RuleTests(unittest.TestCase):
    # SCHEMA ---------------------------------------------------------------
    def test_schema_rejects_a_missing_field(self) -> None:
        self.assertIn("SCHEMA", rules(run(lambda d: d["rfis"][0].pop("subject"))))

    def test_schema_rejects_a_phone_field(self) -> None:
        self.assertIn("SCHEMA", rules(run(lambda d: d["personas"][0].update(phone="+971 50 000 0000"))))

    def test_schema_rejects_an_unknown_party_type(self) -> None:
        self.assertIn("SCHEMA", rules(run(lambda d: d["companies"][0].update(party_type="wizard"))))

    def test_schema_rejects_a_role_that_is_not_in_the_enum(self) -> None:
        self.assertIn("SCHEMA", rules(run(lambda d: d["personas"][0].update(role="tenant_admin"))))

    # SYNC -----------------------------------------------------------------
    def test_sync_rejects_a_party_enum_that_drifted_from_the_catalogue(self) -> None:
        found = run(schema_mutate=lambda s: s["$defs"]["party_type"]["enum"].remove("fm_operator"))
        self.assertIn("SYNC", rules(found))

    def test_sync_rejects_a_role_enum_that_drifted(self) -> None:
        found = run(schema_mutate=lambda s: s["$defs"]["role"]["enum"].append("super_admin"))
        self.assertIn("SYNC", rules(found))

    # UNIQUE ---------------------------------------------------------------
    def test_unique_rejects_a_duplicate_id_across_collections(self) -> None:
        self.assertIn("UNIQUE", rules(run(lambda d: d["rfis"][0].update(id="sub-001"))))

    def test_unique_rejects_a_duplicate_nested_id(self) -> None:
        def mutate(d):
            d["submittals"][6]["comment_actions"][1]["id"] = d["submittals"][6]["comment_actions"][0]["id"]
        self.assertIn("UNIQUE", rules(run(mutate)))

    def test_unique_rejects_a_duplicate_short_code(self) -> None:
        self.assertIn("UNIQUE", rules(run(lambda d: d["companies"][1].update(short_code=d["companies"][0]["short_code"]))))

    def test_unique_rejects_a_duplicate_email(self) -> None:
        self.assertIn("UNIQUE", rules(run(lambda d: d["personas"][1].update(email=d["personas"][0]["email"]))))

    # REF ------------------------------------------------------------------
    def test_ref_rejects_an_unknown_company(self) -> None:
        self.assertIn("REF", rules(run(lambda d: d["rfis"][0].update(addressed_company="no-such-company"))))

    def test_ref_rejects_an_unknown_persona(self) -> None:
        self.assertIn("REF", rules(run(lambda d: d["tasks"][0].update(assignee="u-nobody"))))

    def test_ref_rejects_an_attendee_that_does_not_exist(self) -> None:
        self.assertIn("REF", rules(run(lambda d: d["meetings"][0]["attendees"].append("u-ghost"))))

    def test_ref_rejects_a_dangling_record_reference(self) -> None:
        self.assertIn("REF", rules(run(lambda d: d["tasks"][0].update(linked_ref="rfis:rfi-999"))))

    def test_ref_rejects_an_unknown_collection_in_a_record_reference(self) -> None:
        self.assertIn("REF", rules(run(lambda d: d["blockers"][0].update(blocked_ref="widgets:wp-ceilings"))))

    def test_ref_rejects_a_missing_meeting_origin(self) -> None:
        self.assertIn("REF", rules(run(lambda d: d["actions"][0].update(origin_meeting="mtg-999"))))

    # EMAIL ----------------------------------------------------------------
    def test_email_rejects_a_real_domain_in_free_text(self) -> None:
        found = run(lambda d: d["actions"][0].update(title="Send the report to bob.smith@gmail.com"))
        self.assertIn("EMAIL", rules(found))

    def test_email_allows_example_com_subdomains_in_text(self) -> None:
        found = run(lambda d: d["actions"][0].update(title="Send the report to ops@team.example.com"))
        self.assertNotIn("EMAIL", rules(found))

    def test_email_rejects_a_lookalike_domain(self) -> None:
        found = run(lambda d: d["actions"][0].update(title="Mail ops@notexample.com"))
        self.assertIn("EMAIL", rules(found))

    def test_persona_email_on_a_real_domain_is_refused(self) -> None:
        self.assertTrue(rules(run(lambda d: d["personas"][0].update(email="sami@gmail.com"))) & {"SCHEMA", "EMAIL"})

    # DENY -----------------------------------------------------------------
    def test_deny_rejects_a_real_company_name(self) -> None:
        self.assertIn("DENY", rules(run(lambda d: d["companies"][0].update(name="Emaar Construction"))))

    def test_deny_is_case_insensitive_and_covers_any_field(self) -> None:
        self.assertIn("DENY", rules(run(lambda d: d["rfis"][0].update(subject="Query from ALDAR site team"))))

    def test_short_common_names_match_whole_words_only(self) -> None:
        # "word:" entries (Turner, Mace, Foster, Jacobs, SOM) must not fire inside other words.
        for text in ("Turnerless fence", "Macey Gray lane", "Fosterage of ideas", "Jacobsen detail", "Some custom item"):
            with self.subTest(text):
                self.assertNotIn("DENY", rules(run(lambda d, x=text: d["rfis"][0].update(subject=x))))
        for text in ("Turner site visit", "Contact Mace today", "Mace.", "a (Foster) note"):
            with self.subTest(text):
                self.assertIn("DENY", rules(run(lambda d, x=text: d["rfis"][0].update(subject=x))))

    def test_long_names_match_inside_a_word(self) -> None:
        self.assertIn("DENY", rules(run(lambda d: d["rfis"][0].update(subject="Aldarian tower"))))

    def test_deny_matches_multi_word_names_across_spacing(self) -> None:
        self.assertIn("DENY", rules(run(lambda d: d["companies"][0].update(name="Dubai   Properties Group"))))

    def test_deny_list_is_loaded_from_the_dataset_folder_and_is_not_empty(self) -> None:
        for name in ("Emaar", "Aldar", "word: Turner", "Arcadis", "Mott MacDonald", "ADNOC", "Imdaad", "Tristar"):
            self.assertTrue(any(name.lower() in entry.lower() for entry in DENY), name)

    # DENY: evasions found in the leader's review of PR #68 ----------------
    def _denied(self, text: str) -> bool:
        return "DENY" in rules(run(lambda d: d["rfis"][0].update(subject=text)))

    def test_deny_catches_a_zero_width_space(self) -> None:
        found = run(lambda d: d["rfis"][0].update(subject="Em\u200baar"))
        self.assertIn("DENY", rules(found))
        self.assertIn("TEXT", rules(found))  # the format character is refused on its own as well

    def test_deny_catches_other_invisible_and_bidi_characters(self) -> None:
        for char in ("\u200c", "\u200d", "\u200e", "\u2060", "\u2063", "\ufeff", "\u00ad", "\u202e"):
            with self.subTest(hex(ord(char))):
                self.assertTrue(self._denied(f"Em{char}aar"))

    def test_deny_catches_cyrillic_homoglyphs(self) -> None:
        self.assertTrue(self._denied("\u0415m\u0430\u0430r"))  # Cyrillic E, a, a
        self.assertTrue(self._denied("Dubai \u0420roperties"))  # Cyrillic R looks like P: folds to "p"
        self.assertTrue(self._denied("\u0410ld\u0430r"))

    def test_deny_catches_greek_homoglyphs(self) -> None:
        self.assertTrue(self._denied("\u0395m\u03b1\u03b1r"))  # Greek capital epsilon, alpha

    def test_deny_catches_fullwidth_and_compatibility_letters(self) -> None:
        self.assertTrue(self._denied("\uff25\uff4d\uff41\uff41\uff52"))  # fullwidth "Emaar"
        self.assertTrue(self._denied("\u2130maar"))  # script capital E

    def test_deny_catches_run_together_words(self) -> None:
        self.assertTrue(self._denied("EmaarProperties"))
        self.assertTrue(self._denied("DubaiPropertiesLLC"))
        self.assertTrue(self._denied("TurnerAndTownsend"))

    def test_deny_catches_spacing_and_punctuation_inside_a_name(self) -> None:
        for text in ("E.m.a.a.r", "E m a a r", "E-m-a-a-r", "Dubai-Properties", "Mott_MacDonald", "Al-Habtoor group"):
            with self.subTest(text):
                self.assertTrue(self._denied(text))

    def test_deny_catches_accents_and_combining_marks(self) -> None:
        self.assertTrue(self._denied("\u00c9maar"))
        self.assertTrue(self._denied("Ema\u0301ar"))

    def test_deny_catches_arabic_script_names_with_marks(self) -> None:
        self.assertTrue(self._denied("\u0625\u0639\u0645\u0627\u0631"))  # Emaar
        self.assertTrue(self._denied("\u0625\u064e\u0639\u0645\u0627\u0631"))  # with a vowel mark
        self.assertTrue(self._denied("\u0627\u0644\u062f\u0627\u0631 \u0627\u0644\u0639\u0642\u0627\u0631\u064a\u0629"))  # Aldar ...

    def test_deny_covers_the_widened_list(self) -> None:
        for name in ("Arcadis", "Mott MacDonald", "Jacobs", "Brookfield", "Al Habtoor", "ADNOC", "SEWA", "FEWA", "EWEC",
                     "DEWA", "Laing O'Rourke", "Imdaad", "Tristar", "Select Group"):
            with self.subTest(name):
                self.assertTrue(self._denied(f"Prepared with {name}"))

    def test_fold_is_idempotent_and_leaves_plain_text_alone(self) -> None:
        self.assertEqual("falcon crest", cds.fold("Falcon Crest"))
        self.assertEqual(cds.fold(cds.fold("\u0415m\u200baar")), cds.fold("\u0415m\u200baar"))

    def test_company_names_must_be_unique_after_folding(self) -> None:
        for variant in ("CEDAR PLATEAU DEVELOPMENTS LLC", "Cedar  Plateau-Developments LLC", "C\u0435dar Plateau Developments LLC"):
            with self.subTest(variant):
                def mutate(d, v=variant):
                    by_id(d, "companies", "pmc-northgate")["name"] = v
                self.assertIn("UNIQUE", rules(run(mutate)))

    # HOST (L-043) ---------------------------------------------------------
    def test_host_must_be_a_developer_or_consultant(self) -> None:
        for host, persona in (("gc-ironbark", "u-faris"), ("nsc-sentinel-vision", "u-tomas"), ("dom-meadowlark-ceilings", "u-dina")):
            with self.subTest(host):
                found = run(lambda d, h=host, p=persona: d["project"].update(host_company=h, host_persona=p))
                self.assertTrue(any(f.rule == "PARTY" and "host" in f.path for f in found))

    def test_host_may_be_the_lead_consultant(self) -> None:
        found = run(lambda d: d["project"].update(host_company="lead-alder-finch", host_persona="u-anouk"))
        self.assertEqual([], found)

    def test_host_persona_must_belong_to_the_host_company(self) -> None:
        found = run(lambda d: d["project"].update(host_persona="u-anouk"))
        self.assertTrue(any(f.rule == "PARTY" and "host_persona" in f.path for f in found))

    def test_host_persona_must_hold_a_host_level_role_never_a_site_role(self) -> None:
        found = run(lambda d: d["project"].update(host_persona="u-nadia"))  # developer representative
        self.assertTrue(any(f.rule == "PARTY" and "host-level project role" in f.message for f in found))

    def test_host_references_must_resolve(self) -> None:
        self.assertIn("REF", rules(run(lambda d: d["project"].update(host_company="nobody"))))
        self.assertIn("REF", rules(run(lambda d: d["project"].update(host_persona="u-nobody"))))

    def test_host_fields_are_required_by_the_schema(self) -> None:
        self.assertIn("SCHEMA", rules(run(lambda d: d["project"].pop("host_company"))))

    # TEXT -----------------------------------------------------------------
    def test_text_rejects_html(self) -> None:
        self.assertIn("TEXT", rules(run(lambda d: d["rfis"][0].update(subject="<script>alert(1)</script>"))))

    def test_text_rejects_a_bidi_override(self) -> None:
        self.assertIn("TEXT", rules(run(lambda d: d["rfis"][0].update(subject="Safe \u202eevil"))))

    def test_text_rejects_a_control_character(self) -> None:
        self.assertIn("TEXT", rules(run(lambda d: d["rfis"][0].update(subject="bad\x07bell"))))

    # PARTY ----------------------------------------------------------------
    def test_party_requires_every_r1_type(self) -> None:
        def mutate(d):
            by_id(d, "companies", "sup-keystone")["party_type"] = "supplier"
            by_id(d, "companies", "sup-keystone")["access_mode"] = "record"
            for persona in [p for p in d["personas"] if p["company"] == "sup-keystone"]:
                persona["company"] = "gc-ironbark"
        found = run(mutate)
        self.assertTrue(any(f.rule == "PARTY" and "supervision_consultant" in f.message for f in found))

    def test_money_rejects_a_claim_amount_in_story_text(self) -> None:
        for text in ("The claim of AED 6,600,000 is late.", "claim 6600000 submitted"):
            with self.subTest(text):
                found = run(lambda d, t=text: d["blockers"][0].update(title=t))
                self.assertTrue(has(found, "MONEY", "payment claim amount"))
        self.assertEqual([], run(lambda d: d["blockers"][0].update(title="Area 16,600,000 is not an amount")))

    def test_script_rejects_a_step_the_persona_may_not_take(self) -> None:
        found = run(lambda d: d["demo_stories"][1]["steps"][0].update(persona="u-moussa"))
        self.assertTrue(has(found, "SCRIPT", "u-moussa does not hold submittal:create"))

    def test_script_rejects_an_unknown_persona_permission_and_role(self) -> None:
        for change, message in (({"persona": "u-nobody"}, "unknown persona"), ({"permission": "cake:bake"}, "not in the permission catalogue")):
            with self.subTest(message):
                self.assertTrue(has(run(lambda d, c=change: d["demo_stories"][0]["steps"][0].update(c)), "SCRIPT", message))
        found = run(lambda d: by_id(d, "personas", "u-nadia").update(extra_roles=["chief_of_cake"]))
        self.assertTrue(has(found, "SCRIPT", "not a role in spec 01"))

    def test_script_needs_the_extra_role_that_gives_the_tender_story_its_permission(self) -> None:
        def approve_without_the_role(d: dict) -> None:
            by_id(d, "personas", "u-nadia").pop("extra_roles")
            by_id(d, "demo_stories", "DS-10")["steps"][3].update(permission="tender_award:approve")

        found = run(approve_without_the_role)
        self.assertTrue(has(found, "SCRIPT", "u-nadia does not hold tender_award:approve"))

    def test_script_needs_every_story_once(self) -> None:
        found = run(lambda d: d["demo_stories"].pop())
        self.assertTrue(has(found, "SCRIPT", "exactly once"))

    def test_party_rejects_a_login_for_a_subcontractor(self) -> None:
        found = run(lambda d: by_id(d, "companies", "dom-meadowlark-ceilings").update(access_mode="user"))
        self.assertTrue(any(f.rule == "PARTY" and "'record'" in f.message for f in found))

    def test_org_chart_keeps_subcontractor_positions_but_no_other_record_company(self) -> None:
        self.assertEqual([], run(lambda d: None))
        found = run(lambda d: d["provisional_organisation"]["positions"][0].update(company="auth-civil-defence", persona=None))
        self.assertTrue(has(found, "PROV-ORG", "no organisation chart"))

    def test_party_applies_the_role_rules_to_extra_roles(self) -> None:
        for extra in ("tenant_admin", "timekeeper_hr"):
            with self.subTest(extra):
                found = run(lambda d, r=extra: by_id(d, "personas", "u-nadia").update(extra_roles=[r]))
                self.assertTrue(has(found, "PARTY", f"role '{extra}' is not allowed"))

    def test_party_keeps_the_tender_runner_role_to_consultants(self) -> None:
        for persona in ("u-sami", "u-tariq"):  # developer, PMC (developer class)
            with self.subTest(persona):
                found = run(lambda d, p=persona: by_id(d, "personas", p).update(extra_roles=["tender_runner"]))
                self.assertTrue(has(found, "PARTY", "role 'tender_runner' is not allowed"))

    def test_script_checks_the_permission_of_every_scripted_observer(self) -> None:
        found = run(lambda d: d["provisional_attendance"]["scenario"]["steps"][5].update(observer="u-tomas"))
        self.assertTrue(has(found, "SCRIPT", "u-tomas does not hold attendance_event:view"))

    def test_money_rejects_a_claim_amount_written_with_a_scale(self) -> None:
        amount = next(p["amount_aed"] for p in DOC["payments"] if p["amount_aed"] == 6600000)
        self.assertEqual(6600000, amount)
        for text in ("AED 6.6 million", "6.6 million dirhams", "AED 6.6m", "Dh 6600k", "6600 thousand", "6.60 mn", "AED 6,600k", "6,600 thousand"):
            with self.subTest(text):
                found = run(lambda d, s=text: d["rfis"][0].update(subject=f"Claim of {s}"))
                self.assertTrue(has(found, "MONEY", "payment claim amount"))

    def test_money_does_not_read_lengths_or_other_sums_as_claims(self) -> None:
        for text in ("Run 6.6 m of cable tray", "Ceiling height 2.4 m", "AED 7.9 million", "6600 kg of steel"):
            with self.subTest(text):
                found = run(lambda d, s=text: d["rfis"][0].update(subject=s))
                self.assertFalse(has(found, "MONEY", "payment claim amount"))

    def test_party_rejects_a_role_not_allowed_for_the_type(self) -> None:
        found = run(lambda d: by_id(d, "personas", "u-yusuf").update(role="project_manager"))
        self.assertTrue(any(f.rule == "PARTY" and "project_manager" in f.message for f in found))

    def test_party_rejects_a_role_without_the_discipline_or_location_it_needs(self) -> None:
        for field in ("disciplines", "locations"):
            found = run(lambda d: by_id(d, "personas", "u-ibrahim")["conditions"].pop(field))
            self.assertTrue(any(f.rule == "PARTY" and field in f.message for f in found), field)

    def test_party_rejects_a_condition_on_a_role_that_has_none(self) -> None:
        found = run(lambda d: by_id(d, "personas", "u-faris").update(conditions={"locations": "all"}))
        self.assertIn("PARTY", rules(found))

    def test_party_counts_the_conditions_an_extra_role_needs(self) -> None:
        found = run(lambda d: by_id(d, "personas", "u-faris").update(extra_roles=["foreman"]))
        self.assertTrue(any(f.rule == "PARTY" and "locations" in f.message for f in found))

    def test_party_rejects_a_persona_on_a_record_only_company(self) -> None:
        found = run(lambda d: by_id(d, "personas", "u-yusuf").update(company="nsc-sentinel-vision"))
        self.assertIn("PARTY", rules(found))

    def test_party_rejects_a_user_company_with_one_persona(self) -> None:
        found = run(lambda d: by_id(d, "personas", "u-tomas").update(company="gc-ironbark"))
        self.assertTrue(any(f.rule == "PARTY" and "personas" in f.message for f in found))

    def test_party_rejects_a_user_company_with_too_many_personas(self) -> None:
        def mutate(d):
            for i in range(3):
                d["personas"].append({"id": f"u-extra{i}", "company": "dev-cedar-plateau", "role": "project_director",
                                      "name": f"Extra Person {chr(65 + i)}", "email": f"extra{i}@cedarplateau.example.com"})
        self.assertTrue(any(f.rule == "PARTY" and "needs 2 to 4" in f.message for f in run(mutate)))

    def test_party_rejects_an_access_mode_that_contradicts_the_catalogue(self) -> None:
        found = run(lambda d: by_id(d, "companies", "auth-civil-defence").update(access_mode="user"))
        self.assertIn("PARTY", rules(found))

    def test_party_rejects_a_later_release_type_with_personas(self) -> None:
        # supplier is release R3: in the demo it must stay record-only.
        found = run(lambda d: by_id(d, "companies", "sup-sandridge-steel").update(access_mode="user"))
        self.assertIn("PARTY", rules(found))

    def test_party_requires_an_authority_kind(self) -> None:
        found = run(lambda d: by_id(d, "companies", "auth-civil-defence").pop("authority_kind"))
        self.assertIn("PARTY", rules(found))

    def test_catalogue_table_is_internally_consistent(self) -> None:
        self.assertEqual(
            {"developer", "pmc", "cost_consultant", "lead_consultant", "mep_consultant", "design_subconsultant",
             "supervision_consultant", "main_contractor", "nominated_subcontractor", "domestic_subcontractor",
             "testing_lab", "authority"},
            cds.R1_TYPES,
        )
        for role, types in cds.ROLE_TYPES.items():
            for party_type in types:
                self.assertIn(party_type, cds.PARTY_CATALOGUE, role)

    # STORY ----------------------------------------------------------------
    def test_story_requires_progress_near_55_percent(self) -> None:
        self.assertIn("STORY", rules(run(lambda d: d["project"].update(progress_pct=80.0))))

    def test_story_requires_work_packages_to_add_up_to_the_progress(self) -> None:
        self.assertIn("STORY", rules(run(lambda d: by_id(d, "work_packages", "wp-facade").update(actual_pct=100))))

    def test_story_requires_weights_summing_to_100(self) -> None:
        self.assertIn("STORY", rules(run(lambda d: by_id(d, "work_packages", "wp-facade").update(weight=40))))

    def test_story_requires_every_submittal_state(self) -> None:
        found = run(lambda d: by_id(d, "submittals", "sub-011").update(status="review_c"))
        self.assertTrue(any(f.rule == "STORY" and "review state" in f.message for f in found))

    def test_story_requires_open_actions_blocking_the_b_submittal(self) -> None:
        def mutate(d):
            sub = by_id(d, "submittals", "sub-007")
            for action in sub["comment_actions"]:
                action["status"] = "closed"
            sub["resubmission_blocked"] = False
        self.assertTrue(any(f.rule == "STORY" and "approved with comments" in f.message for f in run(mutate)))

    def test_story_rejects_a_blocked_flag_without_open_actions(self) -> None:
        found = run(lambda d: by_id(d, "submittals", "sub-006").update(resubmission_blocked=True))
        self.assertIn("STORY", rules(found))

    def test_story_requires_an_overdue_open_rfi(self) -> None:
        def mutate(d):
            for rfi in d["rfis"]:
                if rfi["status"] == "open":
                    rfi["response_due_day"] = 3
        found = run(mutate)
        self.assertTrue(any(f.rule == "STORY" and "overdue" in f.message for f in found))

    def test_story_requires_an_upcoming_meeting_and_issued_minutes(self) -> None:
        def mutate(d):
            for meeting in d["meetings"]:
                if meeting["status"] == "scheduled":
                    meeting.update(status="held", held_day=-1, scheduled_day=-1, minutes_status="draft")
        self.assertIn("STORY", rules(run(mutate)))

    def test_story_requires_a_booked_and_a_completed_inspection(self) -> None:
        def mutate(d):
            for w in d["inspections"]:
                if w["status"] == "scheduled":
                    w.update(status="submitted", scheduled_day=None)
        self.assertTrue(any(f.rule == "STORY" and "booked" in f.message for f in run(mutate)))

    def test_story_requires_exactly_one_late_delivery(self) -> None:
        def mutate(d):
            by_id(d, "deliveries", "dl-003").update(status="late", expected_day=-2)
        self.assertTrue(any(f.rule == "STORY" and "exactly one late" in f.message for f in run(mutate)))

    def test_story_requires_exactly_one_slipping_milestone(self) -> None:
        found = run(lambda d: by_id(d, "milestones", "ms-mep-first-fix").update(status="slipping", forecast_day=90))
        self.assertTrue(any(f.rule == "STORY" and "exactly one slipping" in f.message for f in found))

    def test_story_requires_a_slip_to_match_the_forecast(self) -> None:
        found = run(lambda d: by_id(d, "milestones", "ms-enclosure").update(forecast_day=by_id(DOC, "milestones", "ms-enclosure")["baseline_day"]))
        self.assertIn("STORY", rules(found))

    def test_story_requires_the_handover_milestone_on_the_handover_date(self) -> None:
        found = run(lambda d: d["project"].update(handover_day=500))
        self.assertTrue(any(f.rule == "STORY" and "handover" in f.message for f in found))

    def test_story_requires_a_cross_party_blocker_on_the_nominated_subcontractor(self) -> None:
        def mutate(d):
            for b in d["blockers"]:
                if b["blocked_company"] == "nsc-sentinel-vision":
                    b["status"] = "resolved"
        self.assertTrue(any(f.rule == "STORY" and "nominated subcontractor" in f.message for f in run(mutate)))

    def test_story_rejects_a_blocker_inside_one_company(self) -> None:
        found = run(lambda d: by_id(d, "blockers", "blk-002").update(blocking_company="dom-meadowlark-ceilings"))
        self.assertIn("STORY", rules(found))

    def test_story_rejects_dates_that_contradict_the_status(self) -> None:
        found = run(lambda d: by_id(d, "milestones", "ms-topping-out").update(actual_day=None))
        self.assertIn("STORY", rules(found))

    # MONEY (L-039) --------------------------------------------------------
    def test_money_rejects_a_cost_consultant_role_on_a_domestic_subcontract(self) -> None:
        found = run(lambda d: by_id(d, "contracts", "con-meadowlark")["contract_roles"].append({"company": "qs-brasswell", "role": "pqs"}))
        self.assertTrue(any(f.rule == "MONEY" and "con-meadowlark" in f.message for f in found))

    def test_money_rejects_any_extra_role_on_the_nominated_subcontract_and_supply_order(self) -> None:
        for contract in ("con-sentinel", "con-tidewater"):
            with self.subTest(contract):
                found = run(lambda d, c=contract: by_id(d, "contracts", c)["contract_roles"].append({"company": "pmc-northgate", "role": "pmc"}))
                self.assertIn("MONEY", rules(found))

    def test_money_rejects_a_client_side_party_on_a_subcontract(self) -> None:
        found = run(lambda d: by_id(d, "contracts", "con-meadowlark").update(parties=["dev-cedar-plateau", "dom-meadowlark-ceilings"]))
        self.assertIn("MONEY", rules(found))

    def test_money_rejects_a_main_contract_between_the_wrong_parties(self) -> None:
        found = run(lambda d: by_id(d, "contracts", "con-main").update(parties=["gc-ironbark", "dom-meadowlark-ceilings"]))
        self.assertIn("MONEY", rules(found))

    def test_money_still_allows_the_main_contract_roles(self) -> None:
        roles = by_id(DOC, "contracts", "con-main")["contract_roles"]
        self.assertEqual({"pmc", "pqs", "engineer"}, {r["role"] for r in roles})
        self.assertEqual([], run())

    # Early exit -----------------------------------------------------------
    def test_structural_errors_stop_the_run_before_the_story_rules(self) -> None:
        found = run(lambda d: d["rfis"][0].pop("subject"))
        self.assertEqual({"SCHEMA"}, rules(found))


def prov(doc: dict, section: str, collection: str) -> list[dict]:
    return doc[section][collection]


def prov_item(doc: dict, section: str, collection: str, ident: str) -> dict:
    return next(item for item in doc[section][collection] if item["id"] == ident)


def has(findings: list[cds.Finding], rule: str, fragment: str = "") -> bool:
    return any(f.rule == rule and fragment in f.path + " " + f.message for f in findings)


ORG, DOCS, APPR, TENDER, VAR, ASSIST = (
    "provisional_organisation", "provisional_staff_documents", "provisional_approvals",
    "provisional_tender", "provisional_variations", "provisional_assistant",
)


class LetterTests(unittest.TestCase):
    def test_a_letter_goes_between_different_companies(self) -> None:
        found = run(lambda d: d["provisional_letters"][0].update(to_company=d["provisional_letters"][0]["from_company"]))
        self.assertTrue(has(found, "PROV-LETTERS", "different companies"))

    def test_an_action_comes_from_a_line_of_the_minutes(self) -> None:
        found = run(lambda d: d["provisional_action_follow_up"][0].update(item=99))
        self.assertTrue(has(found, "PROV-LETTERS", "line of the minutes"))

    def test_an_action_number_is_used_once(self) -> None:
        found = run(lambda d: d["provisional_action_follow_up"][0].update(code="ACT-LH-101"))
        self.assertTrue(has(found, "PROV-LETTERS", "used once"))

    def test_a_send_passes_on_the_answer_of_an_answered_submittal(self) -> None:
        for change in ({"submittal": "sub-009"}, {"answer_code": "D"}, {"answered_day": -40}):
            found = run(lambda d: d["provisional_subcontractor_sends"][0].update(change))
            self.assertTrue(has(found, "PROV-LETTERS", "answer"), change)

    def test_a_send_goes_to_an_invented_address(self) -> None:
        found = run(lambda d: d["provisional_subcontractor_sends"][0].update(contact_email="a@real.test"))
        self.assertTrue(has(found, "PROV-LETTERS", "example.com"))


class ReferenceProjectTests(unittest.TestCase):
    """The G+10 reference project has the full party set (L-045)."""

    def test_the_shipped_party_set_is_complete(self) -> None:
        self.assertEqual([], cds.check_reference_set(DOC))
        systems = {c["system"] for c in DOC["companies"] if "system" in c}
        self.assertEqual(cds.REFERENCE_SYSTEMS | {"ceilings"}, systems)

    def test_a_missing_mep_consultant_is_refused(self) -> None:
        found = run(lambda d: by_id(d, "companies", "mepc-cobalt-grove").update(party_type="design_subconsultant"))
        self.assertTrue(has(found, "PARTY", "MEP consultant"))

    def test_the_owner_appoints_the_mep_consultant_directly(self) -> None:
        found = run(lambda d: by_id(d, "companies", "mepc-cobalt-grove").update(appointed_by="lead-alder-finch"))
        self.assertTrue(has(found, "PARTY", "owner appoints the MEP consultant"))

    def test_the_mep_contractor_must_be_appointed_by_the_owner(self) -> None:
        found = run(lambda d: by_id(d, "companies", "mep-palmcool").update(appointed_by="gc-ironbark"))
        self.assertTrue(has(found, "PARTY", "appointed directly by the owner"))

    def test_every_system_needs_a_subcontractor(self) -> None:
        found = run(lambda d: by_id(d, "companies", "dom-emberline-fire").update(system="ceilings"))
        self.assertTrue(has(found, "PARTY", "'fire'"))

    def test_a_subcontractor_is_appointed_by_a_contractor(self) -> None:
        found = run(lambda d: by_id(d, "companies", "dom-quillon-hvac").update(appointed_by="pmc-northgate"))
        self.assertTrue(has(found, "PARTY", "appointed by a main contractor"))

    def test_a_system_on_a_non_subcontractor_is_refused(self) -> None:
        found = run(lambda d: by_id(d, "companies", "gc-ironbark").update(system="facade"))
        self.assertTrue(has(found, "PARTY", "only a subcontractor has a system"))


class OpeningStageTests(unittest.TestCase):
    """The demo joins under way: without its opening move the stage gate refuses every story."""

    def test_the_demo_project_opens_at_construction(self) -> None:
        self.assertEqual("construction", DOC["project"]["opening"]["stage"])

    def test_an_opening_is_required(self) -> None:
        self.assertIn("SCHEMA", rules(run(lambda d: d["project"].pop("opening"))))

    def test_the_evidence_must_be_the_main_contract(self) -> None:
        def mutate(doc: dict) -> None:
            other = next(c for c in doc["contracts"] if c["kind"] != "main_contract")
            doc["project"]["opening"]["contract"] = other["id"]

        self.assertEqual({"STAGE"}, rules(run(mutate)))

    def test_the_opening_falls_between_the_start_and_today(self) -> None:
        for day in (DOC["project"]["start_day"] - 1, 1):
            found = run(lambda d, day=day: d["project"]["opening"].update(day=day))
            self.assertEqual({"STAGE"}, rules(found), day)


class IdentifierTests(unittest.TestCase):
    def test_a_realistic_emirates_id_is_refused_anywhere(self) -> None:
        found = run(lambda d: by_id(d, "rfis", "rfi-001").update(subject="Check ID 784-1990-1234567-1 on the permit"))
        self.assertTrue(has(found, "IDENT", "Emirates ID"))

    def test_a_long_digit_run_is_refused(self) -> None:
        found = run(lambda d: by_id(d, "rfis", "rfi-001").update(subject="Account 123456789012 is wrong"))
        self.assertTrue(has(found, "IDENT", "9 or more digits"))

    def test_a_document_number_without_the_999_prefix_is_refused(self) -> None:
        found = run(lambda d: prov(d, DOCS, "staff_documents")[0].update(number="PP-0001"))
        self.assertTrue(has(found, "IDENT", "999-CODE"))

    def test_an_approval_reference_and_an_officer_reference_need_the_prefix(self) -> None:
        found = run(lambda d: prov(d, APPR, "approvals")[0].update(reference="BP-2024-0001"))
        self.assertTrue(has(found, "IDENT", "reference"))
        found = run(lambda d: prov(d, APPR, "authority_inspections")[0].update(authority_officer_ref="Officer 17"))
        self.assertTrue(has(found, "IDENT", "authority_officer_ref"))


class OrganisationTests(unittest.TestCase):
    def test_a_position_naming_a_missing_persona_is_a_reference_error(self) -> None:
        found = run(lambda d: prov(d, ORG, "positions")[1].update(persona="u-ghost"))
        self.assertTrue(has(found, "REF", "persona"))

    def test_a_persona_link_must_be_the_same_person(self) -> None:
        found = run(lambda d: prov_item(d, ORG, "positions", "pos-dev-director").update(person="Someone Else"))
        self.assertTrue(has(found, "PROV-ORG", "same person"))

    def test_a_persona_must_be_on_the_chart(self) -> None:
        found = run(lambda d: prov_item(d, ORG, "positions", "pos-dev-director").update(persona=None, person="Sami Al-Rahmani"))
        self.assertTrue(has(found, "PROV-ORG", "u-sami"))

    def test_a_position_reports_within_its_company(self) -> None:
        found = run(lambda d: prov_item(d, ORG, "positions", "pos-dev-pm").update(reports_to="pos-pmc-director"))
        self.assertTrue(has(found, "PROV-ORG", "same company"))

    def test_a_reporting_cycle_is_refused(self) -> None:
        found = run(lambda d: prov_item(d, ORG, "positions", "pos-dev-sponsor").update(reports_to="pos-dev-pm"))
        self.assertTrue(has(found, "PROV-ORG", "cycle"))

    def test_a_company_needs_exactly_one_top_position(self) -> None:
        found = run(lambda d: prov_item(d, ORG, "positions", "pos-dev-finance").update(reports_to=None))
        self.assertTrue(has(found, "PROV-ORG", "exactly one top position"))

    def test_too_few_positions_or_workers_are_refused(self) -> None:
        doc = copy.deepcopy(DOC)
        del prov(doc, ORG, "workers")[20:]
        self.assertTrue(has(cds.check_prov_org(doc), "PROV-ORG", "worker records"))
        doc = copy.deepcopy(DOC)
        del prov(doc, ORG, "positions")[30:]
        self.assertTrue(has(cds.check_prov_org(doc), "PROV-ORG", "key positions"))

    def test_a_worker_for_a_record_only_company_is_refused(self) -> None:
        found = run(lambda d: prov(d, ORG, "workers")[0].update(company="sup-sandridge-steel"))
        self.assertTrue(has(found, "PROV-ORG", "contractor or subcontractor"))

    def test_a_person_name_is_used_once(self) -> None:
        found = run(lambda d: prov(d, ORG, "workers")[0].update(person=prov(d, ORG, "workers")[1]["person"]))
        self.assertTrue(has(found, "UNIQUE", "person name"))


class StaffDocumentTests(unittest.TestCase):
    def test_the_expiry_spread_is_about_ten_and_fifteen_percent(self) -> None:
        for kind in ("staff_documents", "company_documents"):
            items = DOC[DOCS][kind]
            expired = sum(i["compliance"] == "expired" for i in items) / len(items)
            soon = sum(i["compliance"] == "expiring_30" for i in items) / len(items)
            self.assertTrue(0.08 <= expired <= 0.12 and 0.12 <= soon <= 0.18, (kind, expired, soon))

    def test_compliance_must_match_the_expiry_day(self) -> None:
        found = run(lambda d: prov(d, DOCS, "staff_documents")[0].update(expiry_day=-5, compliance="valid"))
        self.assertTrue(has(found, "PROV-DOCS", "does not match expiry_day"))

    def test_every_document_valid_breaks_the_spread(self) -> None:
        def all_valid(d: dict) -> None:
            for item in prov(d, DOCS, "staff_documents"):
                item.update(expiry_day=400, compliance="valid")
        found = run(all_valid)
        self.assertTrue(has(found, "PROV-DOCS", "expired"))
        self.assertTrue(has(found, "PROV-DOCS", "within 30 days"))

    def test_an_unknown_document_code_is_refused(self) -> None:
        found = run(lambda d: prov(d, DOCS, "staff_documents")[0].update(type="P-MAGIC"))
        self.assertTrue(has(found, "PROV-DOCS", "document code"))

    def test_staff_documents_stay_with_the_employer(self) -> None:
        found = run(lambda d: prov(d, DOCS, "staff_documents")[0].update(company="gc-ironbark"))
        self.assertTrue(has(found, "PROV-DOCS", "holder's employer"))
        self.assertTrue(all(d["visibility"] == "employer_only" for d in DOC[DOCS]["staff_documents"]))
        found = run(lambda d: prov(d, DOCS, "staff_documents")[0].update(visibility="project"))
        self.assertIn("SCHEMA", rules(found))

    def test_a_duplicate_document_number_is_refused(self) -> None:
        found = run(lambda d: prov(d, DOCS, "staff_documents")[1].update(number=prov(d, DOCS, "staff_documents")[0]["number"]))
        self.assertTrue(has(found, "PROV-DOCS", "already used"))

    def test_every_user_company_has_a_trade_licence(self) -> None:
        found = run(lambda d: prov(d, DOCS, "company_documents").__setitem__(slice(None), [c for c in prov(d, DOCS, "company_documents") if c["type"] != "O-TRADE"]))
        self.assertTrue(has(found, "PROV-DOCS", "trade licence"))

    def test_the_pro_case_needs_an_expiring_document_of_the_same_company(self) -> None:
        case = DOC[DOCS]["pro_cases"][0]
        self.assertEqual("in_progress", case["status"])
        valid = next(x for x in DOC[DOCS]["staff_documents"] if x["compliance"] == "valid" and x["company"] == case["company"])
        found = run(lambda d: prov(d, DOCS, "pro_cases")[0].update(document=valid["id"]))
        self.assertTrue(has(found, "PROV-DOCS", "expiring or expired"))
        other = next(x for x in DOC[DOCS]["staff_documents"] if x["compliance"] != "valid" and x["company"] != case["company"])
        found = run(lambda d: prov(d, DOCS, "pro_cases")[0].update(document=other["id"]))
        self.assertTrue(has(found, "PROV-DOCS", "same company"))

    def test_company_documents_are_private_to_the_company(self) -> None:
        self.assertTrue(all(d["visibility"] == "employer_only" for d in DOC[DOCS]["company_documents"]))
        found = run(lambda d: prov(d, DOCS, "company_documents")[0].update(visibility="project"))
        self.assertIn("SCHEMA", rules(found))
        found = run(lambda d: prov(d, DOCS, "company_documents")[0].pop("visibility"))
        self.assertIn("SCHEMA", rules(found))

    def test_pro_steps_run_in_order(self) -> None:
        found = run(lambda d: prov(d, DOCS, "pro_cases")[0]["steps"].reverse())
        self.assertTrue(has(found, "PROV-DOCS", "in order"))

    def test_the_pro_case_must_exist(self) -> None:
        def finished(d: dict) -> None:
            case = prov(d, DOCS, "pro_cases")[0]
            case["status"] = "done"
            for step in case["steps"]:
                step["status"] = "done"
        self.assertTrue(has(run(finished), "PROV-DOCS", "PRO case"))


class ApprovalTrailTests(unittest.TestCase):
    def test_a_design_approval_is_obtained_by_the_consultant(self) -> None:
        found = run(lambda d: prov_item(d, APPR, "approvals", "apr-001").update(applicant_company="gc-ironbark"))
        self.assertTrue(has(found, "PROV-APPROVAL", "consultant"))

    def test_a_permit_is_requested_by_the_contractor(self) -> None:
        found = run(lambda d: prov_item(d, APPR, "approvals", "apr-005").update(applicant_role="consultant", applicant_company="lead-alder-finch"))
        self.assertTrue(has(found, "PROV-APPROVAL", "contractor"))

    def test_the_authority_must_be_an_authority(self) -> None:
        found = run(lambda d: prov_item(d, APPR, "approvals", "apr-001").update(authority_company="sup-keystone"))
        self.assertTrue(has(found, "PROV-APPROVAL", "must be an authority"))

    def test_a_prerequisite_is_decided_first(self) -> None:
        found = run(lambda d: prov_item(d, APPR, "approvals", "apr-001").update(decided_day=-500))
        self.assertTrue(has(found, "PROV-APPROVAL", "must be approved before"))

    def test_design_approvals_precede_the_permit_and_inspections(self) -> None:
        found = run(lambda d: prov_item(d, APPR, "approvals", "apr-005").update(submitted_day=-880))
        self.assertTrue(has(found, "PROV-APPROVAL", "before any permit"))

    def test_the_inspection_request_is_stamped_by_both_sides(self) -> None:
        found = run(lambda d: prov_item(d, APPR, "approvals", "apr-009").update(stamped_by=["u-dina"]))
        self.assertTrue(has(found, "PROV-APPROVAL", "stamped"))

    def test_the_trail_needs_every_register_item(self) -> None:
        found = run(lambda d: prov_item(d, APPR, "approvals", "apr-007").update(register_id="DXB-27"))
        self.assertTrue(has(found, "PROV-APPROVAL", "DXB-26"))

    def test_there_are_two_authority_inspections_one_passed_one_failed(self) -> None:
        found = run(lambda d: prov_item(d, APPR, "authority_inspections", "ai-002").update(outcome="pass", comments=[]))
        self.assertTrue(has(found, "PROV-APPROVAL", "one passed and one failed"))

    def test_a_failed_inspection_carries_comments_and_a_passed_one_does_not(self) -> None:
        found = run(lambda d: prov_item(d, APPR, "authority_inspections", "ai-002").update(comments=[]))
        self.assertTrue(has(found, "PROV-APPROVAL", "carries the authority"))
        found = run(lambda d: prov_item(d, APPR, "authority_inspections", "ai-001").update(comments=[{"id": "aic-009", "text": "Late comment", "owner": "u-dina", "due_day": 3, "status": "open"}]))
        self.assertTrue(has(found, "PROV-APPROVAL", "no open comments"))

    def test_a_failed_inspection_belongs_to_a_failed_approval(self) -> None:
        found = run(lambda d: prov_item(d, APPR, "approvals", "apr-010").update(status="approved"))
        self.assertTrue(has(found, "PROV-APPROVAL", "failed approval"))

    def test_a_comment_owner_must_exist(self) -> None:
        def ghost(d: dict) -> None:
            prov_item(d, APPR, "authority_inspections", "ai-002")["comments"][0]["owner"] = "u-ghost"
        self.assertTrue(has(run(ghost), "REF", "owner"))

    def test_no_authority_inspection_is_booked_for_the_future(self) -> None:
        self.assertTrue(all(i["inspected_day"] <= 0 for i in DOC[APPR]["authority_inspections"]))


class TenderTests(unittest.TestCase):
    def test_bids_open_only_after_the_deadline(self) -> None:
        found = run(lambda d: d[TENDER]["tender"].update(bids_opened_day=d[TENDER]["tender"]["bid_deadline_day"] - 1))
        self.assertTrue(has(found, "PROV-TENDER", "after the deadline"))

    def test_the_award_precedes_the_project_start(self) -> None:
        found = run(lambda d: d[TENDER]["tender"].update(award_day=d["project"]["start_day"] + 5))
        self.assertTrue(has(found, "PROV-TENDER", "dates run in order"))

    def test_there_are_three_bidders(self) -> None:
        found = run(lambda d: d[TENDER]["tender"]["bidders"].pop())
        self.assertIn("SCHEMA", rules(found))

    def test_weights_add_up(self) -> None:
        found = run(lambda d: d[TENDER]["tender"].update(commercial_weight=30))
        self.assertTrue(has(found, "PROV-TENDER", "add up to 100"))

    def test_a_score_must_follow_the_weights_and_the_prices(self) -> None:
        found = run(lambda d: d[TENDER]["tender"]["bidders"][1].update(total_score=99.0))
        self.assertTrue(has(found, "PROV-TENDER", "total score"))
        found = run(lambda d: d[TENDER]["tender"]["bidders"][2].update(commercial_score=100.0))
        self.assertTrue(has(found, "PROV-TENDER", "commercial score"))

    def test_the_ranks_follow_the_scores(self) -> None:
        def swap(d: dict) -> None:
            bidders = d[TENDER]["tender"]["bidders"]
            bidders[1]["rank"], bidders[2]["rank"] = 2, 1
        self.assertTrue(has(run(swap), "PROV-TENDER", "rank"))

    def test_a_non_compliant_bid_is_not_scored(self) -> None:
        found = run(lambda d: d[TENDER]["tender"]["bidders"][0].update(total_score=70.0))
        self.assertTrue(has(found, "PROV-TENDER", "not scored"))

    def test_the_award_follows_the_recommendation_and_the_price(self) -> None:
        found = run(lambda d: d[TENDER]["tender"]["recommendation"].update(bidder="bid-dunemark"))
        self.assertTrue(has(found, "PROV-TENDER", "recommends the top-ranked"))
        found = run(lambda d: d[TENDER]["tender"]["award"].update(price_aed=83000000))
        self.assertTrue(has(found, "PROV-TENDER", "awarded price"))

    def test_the_contract_value_equals_the_awarded_price(self) -> None:
        found = run(lambda d: by_id(d, "contracts", "con-main").update(amount_aed=85000000))
        self.assertTrue(has(found, "PROV-TENDER", "contract value"))

    def test_a_losing_bidder_never_joins_the_project(self) -> None:
        found = run(lambda d: d[TENDER]["tender"]["bidders"][2].update(company="gc-ironbark"))
        self.assertTrue(has(found, "PROV-TENDER", "losing bidders never join"))
        found = run(lambda d: d[TENDER]["tender"]["bidders"][0].update(name="Palmcool Building Services LLC"))
        self.assertTrue(has(found, "PROV-TENDER", "not a company of the project"))

    def test_the_owner_decides_and_the_tender_consultant_recommends(self) -> None:
        found = run(lambda d: d[TENDER]["tender"]["owner_decision"].update(decided_by="u-faris"))
        self.assertTrue(has(found, "PROV-TENDER", "the owner decides"))
        found = run(lambda d: d[TENDER]["tender"]["recommendation"].update(recommended_by="u-faris"))
        self.assertTrue(has(found, "PROV-TENDER", "consultant running the tender"))

    def test_the_winning_programme_matches_the_project_timeline(self) -> None:
        self.assertEqual(22, DOC[TENDER]["tender"]["bidders"][1]["programme_months"])
        found = run(lambda d: d[TENDER]["tender"]["bidders"][1].update(programme_months=31))
        self.assertTrue(has(found, "PROV-TENDER", "project timeline"))
        found = run(lambda d: d["project"].update(handover_day=420))
        self.assertTrue(has(found, "PROV-TENDER", "project timeline"))

    def test_an_addendum_is_issued_while_the_tender_is_open(self) -> None:
        found = run(lambda d: d[TENDER]["tender"]["addenda"][0].update(day=d[TENDER]["tender"]["bid_deadline_day"] + 3))
        self.assertTrue(has(found, "PROV-TENDER", "addenda"))


class CalendarTests(unittest.TestCase):
    def assert_calendar(self, mutate, fragment: str, rule: str = "PROV-CALENDAR") -> None:
        found = run(mutate)
        self.assertTrue(has(found, rule, fragment), [str(f) for f in found])

    @staticmethod
    def meeting(doc: dict) -> dict:
        return prov_item(doc, "provisional_calendar", "meetings", "mtg-016")

    @staticmethod
    def tender(doc: dict) -> dict:
        return prov_item(doc, "provisional_calendar", "open_tenders", "tnd-002")

    def test_the_section_is_required(self) -> None:
        self.assert_calendar(lambda d: d.pop("provisional_calendar"), "provisional_calendar", "SCHEMA")

    def test_calendar_meetings_obey_the_meeting_rules(self) -> None:
        self.assert_calendar(lambda d: self.meeting(d).update(chair="u-nobody"), "u-nobody", "REF")
        self.assert_calendar(lambda d: self.meeting(d)["attendees"].append("u-nobody"), "u-nobody", "REF")
        self.assert_calendar(lambda d: self.meeting(d).update(held_day=-1), "held_day", "STORY")
        self.assert_calendar(lambda d: self.meeting(d).update(id="mtg-015"), "mtg-015", "UNIQUE")
        self.assert_calendar(lambda d: self.meeting(d).update(chair="u-reema"), "chair attends")
        self.assert_calendar(lambda d: self.meeting(d).update(scheduled_day=-3), "in the future")

    def test_the_unshared_meeting_never_reaches_the_viewer(self) -> None:
        for persona in ("u-ibrahim", "u-salma"):
            with self.subTest(persona):
                self.assert_calendar(lambda d, p=persona: self.meeting(d)["attendees"].append(p), "never reaches")
        self.assert_calendar(lambda d: self.meeting(d).update(chair="u-dina", attendees=["u-dina"]), "u-tomas attends")

    def test_the_viewer_keeps_an_upcoming_meeting(self) -> None:
        def mutate(d):
            for meeting in d["meetings"]:
                if meeting["status"] == "scheduled" and "u-ibrahim" in meeting["attendees"]:
                    meeting["attendees"].remove("u-ibrahim")
        self.assert_calendar(mutate, "needs an upcoming meeting")

    def test_the_inspections_of_the_month_view(self) -> None:
        self.assert_calendar(lambda d: by_id(d, "inspections", "wir-204").update(scheduled_day=-2), "upcoming day")
        self.assert_calendar(lambda d: by_id(d, "inspections", "mir-301").update(status="submitted", scheduled_day=None), "material inspection")
        self.assert_calendar(lambda d: by_id(d, "inspections", "wir-206").update(status="scheduled", scheduled_day=9), "unscheduled")
        visit = lambda d: prov_item(d, APPR, "authority_inspections", "ai-002")
        self.assert_calendar(lambda d: visit(d).update(scheduled_day=20), "booked ahead")
        self.assert_calendar(lambda d: visit(d)["attended_by"].remove("u-ibrahim"), "failed authority visit")

    def test_the_open_tender_resolves_and_its_dates_are_in_order(self) -> None:
        self.assert_calendar(lambda d: self.tender(d).update(runner="u-nobody"), "u-nobody", "REF")
        self.assert_calendar(lambda d: self.tender(d).update(employer_company="dev-nobody"), "dev-nobody", "REF")
        for change in ({"bid_deadline_day": 6}, {"clarification_deadline_day": -1}, {"issued_day": 2}):
            with self.subTest(change):
                self.assert_calendar(lambda d, c=change: self.tender(d).update(c), "both still ahead")

    def test_the_kind_is_allowed_during_construction_and_hidden_from_the_owner_side(self) -> None:
        self.assert_calendar(lambda d: self.tender(d).update(kind="main_contract"), "cannot be created during construction")
        self.assert_calendar(lambda d: self.tender(d).update(kind="mep_contract"), "only a subcontract tender")
        self.assert_calendar(lambda d: d["project"].update(start_day=30), "project in construction")

    def test_the_parent_is_the_main_contract(self) -> None:
        self.assert_calendar(lambda d: self.tender(d).update(parent_contract="con-nothing"), "con-nothing", "REF")
        other = next(c["id"] for c in DOC["contracts"] if c["kind"] != "main_contract")
        self.assert_calendar(lambda d: self.tender(d).update(parent_contract=other), "parent is a main contract")

    def test_the_main_contractor_employs_and_runs(self) -> None:
        for company in ("dev-cedar-plateau", "mep-palmcool"):  # the client; a main contractor outside the parent contract
            with self.subTest(company):
                self.assert_calendar(lambda d, c=company: self.tender(d).update(employer_company=c), "employer is the main contractor")
        for company in ("dev-cedar-plateau", "pmc-northgate", "lead-alder-finch", "sup-keystone"):
            with self.subTest(company):
                self.assert_calendar(lambda d, c=company: self.tender(d).update(run_by_company=c), "can see it")
        for persona in ("u-sami", "u-anouk", "u-dina"):
            with self.subTest(persona):
                self.assert_calendar(lambda d, p=persona: self.tender(d).update(runner=p), "holds tender_runner")

    def test_no_other_record_names_the_tender(self) -> None:
        self.assert_calendar(lambda d: by_id(d, "tasks", "tsk-001").update(title="Comment on tnd-002"), "may learn of")
        self.assert_calendar(lambda d: by_id(d, "meetings", "mtg-015").update(title=self.tender(d)["title"]), "may learn of")

    def test_invited_firms_are_new_and_distinct(self) -> None:
        for name in ("Keystone Site Supervision", "Wrenmoor Builders LLC"):
            with self.subTest(name):
                self.assert_calendar(lambda d, n=name: self.tender(d)["invited_bidders"][0].update(name=n), "invited firm is new")
        self.assert_calendar(lambda d: self.tender(d)["invited_bidders"][1].update(name="Juniper Shade Landscaping LLC"), "invited once")
        self.assert_calendar(lambda d: self.tender(d)["invited_bidders"].append({"id": "inv-004", "name": "Fennel Court Gardens LLC"}),
                             "two or three")

    def test_the_other_persona_sees_the_visit_they_attended_and_nothing_booked_by_others(self) -> None:
        visit = lambda d, i: prov_item(d, APPR, "authority_inspections", i)
        self.assert_calendar(lambda d: visit(d, "ai-002")["attended_by"].remove("u-tomas"), "attended the failed visit")
        self.assert_calendar(lambda d: visit(d, "ai-001")["attended_by"].append("u-tomas"), "that others booked")
        self.assert_calendar(lambda d: by_id(d, "inspections", "wir-204").update(requested_by="u-tomas"), "that others booked")

    def test_the_tender_carries_no_money(self) -> None:
        self.assert_calendar(lambda d: self.tender(d).update(title="Landscape works, AED 900000"), "no money")
        self.assert_calendar(lambda d: self.tender(d).update(scope_label="AED 900000"), "no money")
        self.assert_calendar(lambda d: self.tender(d).update(estimate_aed=900000), "estimate_aed", "SCHEMA")


class VariationTests(unittest.TestCase):
    def test_there_are_two_variations_and_a_deviation(self) -> None:
        self.assertEqual(2, len(DOC[VAR]["variations"]))
        self.assertEqual(2, len(DOC[VAR]["deviations"]))

    def test_the_cost_flag_matches_the_commercial_record(self) -> None:
        found = run(lambda d: prov_item(d, VAR, "variations", "var-001").update(has_cost=False))
        self.assertTrue(has(found, "PROV-VARIATION", "has_cost"))
        found = run(lambda d: prov(d, VAR, "variation_commercial").pop())
        self.assertTrue(has(found, "PROV-VARIATION", "has_cost"))

    def test_money_stays_out_of_the_visible_record_and_in_the_commercial_one(self) -> None:
        found = run(lambda d: prov_item(d, VAR, "variations", "var-001").update(title="Dewatering for AED 162000"))
        self.assertTrue(has(found, "PROV-VARIATION", "no money in text"))
        found = run(lambda d: prov(d, VAR, "variation_commercial")[0].update(visible_to="project"))
        self.assertIn("SCHEMA", rules(found))
        self.assertTrue(all("quoted_aed" not in v for v in DOC[VAR]["variations"]))

    def test_the_approved_value_exists_only_for_an_approved_variation(self) -> None:
        found = run(lambda d: prov(d, VAR, "variation_commercial")[1].update(approved_aed=1000000))
        self.assertTrue(has(found, "PROV-VARIATION", "approved value"))

    def test_a_variation_awaiting_the_owner_has_the_owner_step(self) -> None:
        found = run(lambda d: prov_item(d, VAR, "variations", "var-002").update(owner_approval_required=False))
        self.assertTrue(has(found, "PROV-VARIATION", "awaiting the owner"))
        found = run(lambda d: prov_item(d, VAR, "variations", "var-001").update(status="under_assessment"))
        self.assertTrue(has(found, "PROV-VARIATION", "heavy-rain"))

    def test_assessed_days_are_not_more_than_claimed(self) -> None:
        found = run(lambda d: prov_item(d, VAR, "variations", "var-001").update(time_effect_days_assessed=5))
        self.assertTrue(has(found, "PROV-VARIATION", "assessed days"))

    def test_the_eot_claim_matches_the_variation(self) -> None:
        found = run(lambda d: prov(d, VAR, "eot_claims")[0].update(days_decided=2))
        self.assertTrue(has(found, "PROV-VARIATION", "granted days match"))

    def test_a_major_deviation_reaches_the_owner(self) -> None:
        found = run(lambda d: prov(d, VAR, "deviations")[0].update(owner_approval_required=False))
        self.assertTrue(has(found, "PROV-VARIATION", "reaches the owner"))

    def test_a_deviation_source_must_resolve(self) -> None:
        found = run(lambda d: prov(d, VAR, "deviations")[0].update(source="submittals:sub-999"))
        self.assertTrue(has(found, "REF", "source"))

    def test_the_delay_cause_comes_from_the_canonical_set(self) -> None:
        found = run(lambda d: prov(d, VAR, "eot_claims")[0].update(responsible="mixed"))
        self.assertIn("SCHEMA", rules(found))
        for responsible in ("owner", "consultant", "main_contractor", "mep_contractor", "subcontractor", "supplier", "authority", "unknown"):
            with self.subTest(responsible):
                def other(d: dict, r: str = responsible) -> None:
                    prov(d, VAR, "eot_claims")[0].update(responsible=r, neutral_cause=None)
                    prov_item(d, VAR, "variations", "var-001").update(responsible=r, neutral_cause=None)
                self.assertEqual([], [f for f in run(other) if f.rule == "SCHEMA"])

    def test_a_neutral_delay_names_its_neutral_cause(self) -> None:
        found = run(lambda d: prov_item(d, VAR, "variations", "var-001").update(neutral_cause=None))
        self.assertTrue(has(found, "PROV-VARIATION", "neutral_cause"))
        found = run(lambda d: prov(d, VAR, "eot_claims")[0].update(neutral_cause="other"))
        self.assertTrue(has(found, "PROV-VARIATION", "agree on who is responsible"))
        found = run(lambda d: prov(d, VAR, "eot_claims")[0].update(neutral_cause="flood"))
        self.assertIn("SCHEMA", rules(found))

    def test_only_a_delay_variation_names_a_responsible_party(self) -> None:
        found = run(lambda d: prov_item(d, VAR, "variations", "var-002").update(responsible="owner"))
        self.assertTrue(has(found, "PROV-VARIATION", "responsible"))

    def test_a_variation_is_on_the_main_contract(self) -> None:
        found = run(lambda d: prov_item(d, VAR, "variations", "var-001").update(contract="con-meadowlark"))
        self.assertTrue(has(found, "PROV-VARIATION", "main contract"))


class AssistantTests(unittest.TestCase):
    def test_there_are_five_questions_and_one_says_nothing_is_recorded(self) -> None:
        questions = DOC[ASSIST]["questions"]
        self.assertEqual(5, len(questions))
        self.assertEqual(1, sum(q["answer_kind"] == "nothing_recorded" for q in questions))

    def test_an_expected_answer_must_match_what_the_query_returns(self) -> None:
        found = run(lambda d: prov_item(d, ASSIST, "questions", "aq-001").update(expected_ids=["wir-204"]))
        self.assertTrue(has(found, "PROV-ASSISTANT", "query returns"))

    def test_a_data_change_that_breaks_an_answer_is_caught(self) -> None:
        found = run(lambda d: by_id(d, "inspections", "wir-205").update(scheduled_day=40))
        self.assertTrue(has(found, "PROV-ASSISTANT", "aq-001") or has(found, "PROV-ASSISTANT", "questions[0]"))

    def test_an_empty_result_must_be_an_honest_nothing_recorded(self) -> None:
        found = run(lambda d: prov_item(d, ASSIST, "questions", "aq-005").update(expected_answer="Yes, one is booked on day 3."))
        self.assertTrue(has(found, "PROV-ASSISTANT", "nothing is recorded"))

    def test_nothing_recorded_must_match_an_empty_result(self) -> None:
        found = run(lambda d: prov_item(d, ASSIST, "questions", "aq-001").update(answer_kind="nothing_recorded"))
        self.assertTrue(has(found, "PROV-ASSISTANT", "nothing_recorded"))

    def test_a_new_authority_inspection_next_week_breaks_the_empty_answer(self) -> None:
        def book(d: dict) -> None:
            prov_item(d, APPR, "authority_inspections", "ai-002").update(scheduled_day=3)
        self.assertTrue(has(run(book), "PROV-ASSISTANT", "query returns"))

    def test_an_answer_names_the_records_and_carries_no_money(self) -> None:
        found = run(lambda d: prov_item(d, ASSIST, "questions", "aq-004").update(expected_answer="Yes, there is one, worth AED 1260000."))
        self.assertTrue(has(found, "PROV-ASSISTANT", "no money"))
        self.assertTrue(has(found, "PROV-ASSISTANT", "VAR-LH-002"))

    def test_a_long_list_states_its_count(self) -> None:
        found = run(lambda d: prov_item(d, ASSIST, "questions", "aq-003").update(expected_answer="Several documents expire soon."))
        self.assertTrue(has(found, "PROV-ASSISTANT", "count"))

    def test_staff_documents_are_limited_to_the_askers_company(self) -> None:
        found = run(lambda d: prov_item(d, ASSIST, "questions", "aq-003").update(asker="u-reema"))
        self.assertTrue(has(found, "PROV-ASSISTANT", "private to the employer"))

    def test_an_unknown_collection_is_refused(self) -> None:
        found = run(lambda d: prov_item(d, ASSIST, "questions", "aq-001")["query"].update(collection="ghosts"))
        self.assertTrue(has(found, "PROV-ASSISTANT", "unknown collection"))

    def test_the_query_operators(self) -> None:
        item = {"n": 5}
        self.assertTrue(cds._matches(item, {"field": "n", "op": "gte", "value": 5}))
        self.assertFalse(cds._matches(item, {"field": "n", "op": "lte", "value": 4}))
        self.assertFalse(cds._matches({"n": "x"}, {"field": "n", "op": "gte", "value": 1}))
        self.assertFalse(cds._matches({"n": True}, {"field": "n", "op": "gte", "value": 0}))


PROG, APPSET, HAND, DEC, SMP, HINT, CHAT, QUAL, ATT = (
    "provisional_programme", "provisional_approved_sets", "provisional_handover", "provisional_decisions",
    "provisional_material_samples", "provisional_ai_hints", "provisional_chat", "provisional_quality", "provisional_attendance",
)
DAILY = "provisional_daily_reports"


class ProgrammeTests(unittest.TestCase):
    def test_exactly_three_activities_are_late_today(self) -> None:
        late = {a["activity"] for a in DOC[PROG]["alerts"]}
        self.assertEqual({"bla-008", "bla-018", "bla-019"}, late)

    def test_a_late_activity_that_catches_up_breaks_the_flags(self) -> None:
        def catch_up(d: dict) -> None:
            prov_item(d, PROG, "activities", "bla-008").update(progress_pct=100, actual_finish_day=-1)
        found = run(catch_up)
        self.assertTrue(has(found, "PROV-PROGRAMME", "late-activity flags"))

    def test_a_flag_is_not_invented(self) -> None:
        found = run(lambda d: prov_item(d, PROG, "alerts", "pal-003").update(days_late=9))
        self.assertTrue(has(found, "PROV-PROGRAMME", "late-activity flags"))

    def test_too_many_late_activities_are_refused(self) -> None:
        def slip(d: dict) -> None:
            prov_item(d, PROG, "activities", "bla-020").update(planned_start_day=-3)
        self.assertTrue(has(run(slip), "PROV-PROGRAMME", "two or three"))

    def test_weights_of_a_package_sum_to_100(self) -> None:
        found = run(lambda d: prov_item(d, PROG, "activities", "bla-010").update(weight_pct=45))
        self.assertTrue(has(found, "PROV-PROGRAMME", "sum to"))

    def test_weighted_progress_equals_the_packages_actual_percentage(self) -> None:
        found = run(lambda d: prov_item(d, PROG, "activities", "bla-011").update(progress_pct=60))
        self.assertTrue(has(found, "PROV-PROGRAMME", "weighted activities"))

    def test_every_package_has_an_activity(self) -> None:
        def drop(d: dict) -> None:
            gone = {a["id"] for a in d[PROG]["activities"] if a["work_package"] == "wp-external"}
            d[PROG]["activities"] = [a for a in d[PROG]["activities"] if a["id"] not in gone]
            for activity in d[PROG]["activities"]:
                activity["predecessors"] = [p for p in activity["predecessors"] if p["activity"] not in gone]
        self.assertTrue(has(run(drop), "PROV-PROGRAMME", "has no activity"))

    def test_a_milestone_activity_finishes_on_the_milestone_day(self) -> None:
        found = run(lambda d: prov_item(d, PROG, "activities", "bla-009").update(planned_finish_day=15))
        self.assertTrue(has(found, "PROV-PROGRAMME", "milestone"))

    def test_actual_dates_follow_progress(self) -> None:
        found = run(lambda d: prov_item(d, PROG, "activities", "bla-012").update(actual_start_day=-1))
        self.assertTrue(has(found, "PROV-PROGRAMME", "actual start"))

    def test_the_baseline_is_loaded_by_the_planner_and_approved_before_the_lock(self) -> None:
        found = run(lambda d: d[PROG]["baseline"].update(loaded_by="u-faris"))
        self.assertTrue(has(found, "PROV-PROGRAMME", "planner"))
        found = run(lambda d: d[PROG]["baseline"].update(approved_day=-400))
        self.assertTrue(has(found, "PROV-PROGRAMME", "days run in order"))

    def test_a_package_planned_at_zero_has_no_started_activity(self) -> None:
        found = run(lambda d: prov_item(d, PROG, "activities", "bla-023").update(planned_start_day=-5, planned_finish_day=0))
        self.assertTrue(has(found, "PROV-PROGRAMME", "planned at 0%"))

    def test_planned_progress_follows_the_activity_dates(self) -> None:
        found = run(lambda d: prov_item(d, PROG, "activities", "bla-021").update(planned_start_day=-9))
        self.assertTrue(has(found, "PROV-PROGRAMME", "is planned at"))

    def test_a_logic_link_cannot_contradict_the_planned_dates(self) -> None:
        def backwards(d: dict) -> None:
            prov_item(d, PROG, "activities", "bla-002")["predecessors"] = [{"activity": "bla-023", "type": "FS", "lag_days": 0}]
        self.assertTrue(has(run(backwards), "PROV-PROGRAMME", "contradicts the planned dates"))

    def test_logic_links_form_no_loop(self) -> None:
        def loop(d: dict) -> None:
            for one, other in (("bla-001", "bla-002"), ("bla-002", "bla-001")):
                prov_item(d, PROG, "activities", one)["predecessors"] = [{"activity": other, "type": "SS", "lag_days": 0}]
        self.assertTrue(has(run(loop), "PROV-PROGRAMME", "form a loop"))

    def test_references_must_resolve(self) -> None:
        found = run(lambda d: prov_item(d, PROG, "activities", "bla-001").update(milestone="ms-nope"))
        self.assertTrue(has(found, "REF", "milestone"))


class ProgrammeSuccessorTests(unittest.TestCase):
    def test_every_unfinished_activity_leads_on_to_another(self) -> None:
        def cut(d: dict) -> None:
            for activity in d["provisional_programme"]["activities"]:
                activity["predecessors"] = [p for p in activity["predecessors"] if p["activity"] != "bla-059"]
        self.assertTrue(has(run(cut), "PROV-PROGRAMME", "nothing follows"))


class DailyReportTests(unittest.TestCase):
    def report(self, d: dict, day: int) -> dict:
        return next(r for r in d[DAILY]["reports"] if r["day"] == day)

    def broken(self, mutate, needle: str) -> None:
        self.assertTrue(has(run(mutate), "PROV-DAILY", needle), needle)

    def test_a_report_for_today_and_each_of_thirty_days(self) -> None:
        self.broken(lambda d: d[DAILY]["reports"].pop(), "one report for today")

    def test_no_report_shows_more_people_than_are_deployed(self) -> None:
        self.broken(lambda d: self.report(d, -9)["manpower"][0].update(count=99), "more people")

    def test_the_people_on_site_are_within_those_deployed(self) -> None:
        self.broken(lambda d: d[DAILY]["on_site"][0].update(present=400), "deployed people present")

    def test_todays_report_shows_those_present(self) -> None:
        self.broken(lambda d: self.report(d, 0)["manpower"][0].update(count=0), "those present")

    def test_stood_down_plant_works_no_hours(self) -> None:
        self.broken(lambda d: self.report(d, -1)["equipment"][0].update(state="stood_down", hours=3), "no hours")

    def test_plant_with_an_expired_certificate_is_stood_down(self) -> None:
        self.broken(lambda d: d[DAILY]["equipment"][0].update(certificate_expiry_day=-1), "stood down")

    def test_work_names_an_activity_under_way_that_day(self) -> None:
        self.broken(lambda d: self.report(d, -1)["work"][0].update(activity="bla-023"), "not under way")

    def test_work_does_not_start_before_the_activity_did(self) -> None:
        def early(d: dict) -> None:
            self.report(d, -30)["work"][0].update(activity="bla-057")
        self.broken(early, "not under way")

    def test_a_report_shows_at_least_those_at_a_toolbox_talk(self) -> None:
        def fewer(d: dict) -> None:
            for row in self.report(d, -9)["manpower"]:
                row["count"] = 0
        self.broken(fewer, "toolbox talk")

    def test_a_named_delivery_arrived_that_day(self) -> None:
        def move(d: dict) -> None:
            self.report(d, -10)["deliveries"][0]["delivery"] = "dl-006"
        self.broken(move, "arrived that day")

    def test_a_returned_report_says_why(self) -> None:
        self.broken(lambda d: self.report(d, -6).update(return_note=None), "says why")


class ApprovedSetTests(unittest.TestCase):
    def test_a_set_repeats_its_approvals_reference_and_day(self) -> None:
        found = run(lambda d: prov_item(d, APPSET, "sets", "bset-001").update(authority_reference="999-PRM-0999"))
        self.assertTrue(has(found, "PROV-APPROVED-SET", "reference"))
        found = run(lambda d: prov_item(d, APPSET, "sets", "bset-001").update(stamp_day=-500))
        self.assertTrue(has(found, "PROV-APPROVED-SET", "stamp day"))

    def test_the_reference_is_a_fake_999_number(self) -> None:
        found = run(lambda d: prov_item(d, APPSET, "sets", "bset-001").update(authority_reference="PRM-0005"))
        self.assertIn("SCHEMA", rules(found))

    def test_an_item_matches_the_register_drawing(self) -> None:
        found = run(lambda d: prov_item(d, APPSET, "items", "bsi-002").update(register_document="doc-str-301"))
        self.assertTrue(has(found, "PROV-APPROVED-SET", "register drawing") or has(found, "PROV-APPROVED-SET", "discipline"))
        found = run(lambda d: prov_item(d, APPSET, "items", "bsi-001").update(register_document="doc-spec-095100"))
        self.assertTrue(has(found, "PROV-APPROVED-SET", "register_document"))

    def test_a_shop_drawing_cites_an_item(self) -> None:
        found = run(lambda d: d[APPSET].update(baseline_links=[]))
        self.assertIn("SCHEMA", rules(found))  # the schema already requires one link
        found = run(lambda d: prov_item(d, APPSET, "baseline_links", "sbl-001").update(submittal="sub-006"))
        self.assertTrue(has(found, "PROV-APPROVED-SET", "shop drawing"))

    def test_only_a_current_item_can_be_cited(self) -> None:
        found = run(lambda d: prov_item(d, APPSET, "items", "bsi-002").update(status="superseded"))
        self.assertTrue(has(found, "PROV-APPROVED-SET", "current item"))

    def test_the_consultant_freezes_the_set(self) -> None:
        found = run(lambda d: prov_item(d, APPSET, "sets", "bset-001").update(frozen_by="u-faris"))
        self.assertTrue(has(found, "PROV-APPROVED-SET", "consultant freezes"))

    def test_an_unknown_approval_is_refused(self) -> None:
        found = run(lambda d: prov_item(d, APPSET, "sets", "bset-001").update(approval="apr-999"))
        self.assertTrue(has(found, "REF", "approval"))


class HandoverTests(unittest.TestCase):
    def test_the_meter_reads_70_50_percent_with_28_blockers(self) -> None:
        self.assertEqual(7050, DOC[HAND]["expected_meter"]["readiness_bp"])
        self.assertEqual(28, DOC[HAND]["expected_meter"]["blocking_count"])
        self.assertEqual(40, len(DOC[HAND]["items"]))

    def test_the_meter_is_recomputed_with_exact_fractions(self) -> None:
        meter = cds._meter(DOC[HAND], 290)
        self.assertEqual({"readiness_bp": 7050, "blocking_count": 28, "waived_units": 1, "days_to_handover": 290}, meter)

    def test_an_item_that_changes_state_moves_the_meter(self) -> None:
        found = run(lambda d: prov_item(d, HAND, "items", "clo-005").update(status="returned"))
        self.assertTrue(has(found, "PROV-HANDOVER", "readiness_bp"))

    def test_a_meter_of_100_needs_nothing_unmet(self) -> None:
        handover = copy.deepcopy(DOC[HAND])
        for item in handover["items"]:
            item["status"], item["note"] = "accepted", None
        handover["meter_inputs"]["authority"].update(met=12)
        handover["meter_inputs"]["quality"].update(hold_points_released=50, critical_snags_accepted=10)
        meter = cds._meter(handover, 290)
        self.assertEqual((10000, 0), (meter["readiness_bp"], meter["blocking_count"]))
        handover["items"][0]["status"] = "in_review"
        self.assertLess(cds._meter(handover, 290)["readiness_bp"], 10000)  # one unmet unit among many gives at most 9999

    def test_an_unverified_authority_list_adds_a_blocking_unit(self) -> None:
        handover = copy.deepcopy(DOC[HAND])
        handover["meter_inputs"]["authority"].update(coverage="partial")
        self.assertEqual(29, cds._meter(handover, 290)["blocking_count"])

    def test_a_scope_with_no_quality_units_renormalises(self) -> None:
        handover = copy.deepcopy(DOC[HAND])
        handover["meter_inputs"]["quality"].update(hold_points_total=0, hold_points_released=0, critical_snags_total=0, critical_snags_accepted=0)
        # authority 9/12 and package 21/40, weights 3000 and 4000: floor(10000 * (2250 + 2100) / 7000) = 6214
        self.assertEqual(6214, cds._meter(handover, 290)["readiness_bp"])

    def test_the_weights_sum_to_10000(self) -> None:
        found = run(lambda d: d[HAND]["settings"]["weights_bp"].update(package=3000))
        self.assertTrue(has(found, "PROV-HANDOVER", "weights"))

    def test_every_category_and_three_provider_groups_appear(self) -> None:
        def drop_keys(d: dict) -> None:
            d[HAND]["items"] = [i for i in d[HAND]["items"] if i["category"] != "keys"]
        self.assertTrue(has(run(drop_keys), "PROV-HANDOVER", "every category"))
        found = run(lambda d: [i.update(provider_company="gc-ironbark", via_company=None) for i in d[HAND]["items"] if i["provider_company"] == "dom-quillon-hvac"])
        self.assertTrue(has(found, "PROV-HANDOVER", "providers"))

    def test_a_subcontractors_item_goes_through_a_main_contractor(self) -> None:
        found = run(lambda d: prov_item(d, HAND, "items", "clo-027").update(via_company=None))
        self.assertTrue(has(found, "PROV-HANDOVER", "main contractor"))
        found = run(lambda d: prov_item(d, HAND, "items", "clo-001").update(via_company="gc-ironbark"))
        self.assertTrue(has(found, "PROV-HANDOVER", "forwarding"))

    def test_a_waiver_carries_its_reason(self) -> None:
        found = run(lambda d: prov_item(d, HAND, "items", "clo-014").update(note=None))
        self.assertTrue(has(found, "PROV-HANDOVER", "waived item"))

    def test_the_certificate_is_issued_by_the_engineer(self) -> None:
        found = run(lambda d: d[HAND]["toc"].update(issuer_company="pmc-northgate"))
        self.assertTrue(has(found, "PROV-HANDOVER", "engineer"))

    def test_sectional_handover_is_off(self) -> None:
        found = run(lambda d: d[HAND]["settings"].update(sectional_handover=True))
        self.assertTrue(has(found, "PROV-HANDOVER", "sectional"))

    def test_the_countdown_follows_the_project(self) -> None:
        def move(d: dict) -> None:
            d["project"]["handover_day"] = 300
            by_id(d, "milestones", "ms-handover").update(baseline_day=300, forecast_day=300)
        found = run(move)
        self.assertTrue(has(found, "PROV-HANDOVER", "days_to_handover"))


class DecisionTests(unittest.TestCase):
    def test_there_is_one_overdue_decision_with_its_blocker_and_one_decided_with_a_sample(self) -> None:
        overdue = [d for d in DOC[DEC]["decisions"] if d["overdue_since_day"] is not None]
        self.assertEqual(["dec-001"], [d["id"] for d in overdue])
        self.assertEqual("blk-006", overdue[0]["blocker"])
        decided = prov_item(DOC, DEC, "decisions", "dec-002")
        self.assertEqual("smp-002", decided["options"][0]["approved_sample"])

    def test_a_decision_is_addressed_to_the_owner_side(self) -> None:
        found = run(lambda d: prov_item(d, DEC, "decisions", "dec-001").update(addressed_company="lead-alder-finch"))
        self.assertTrue(has(found, "PROV-DECISIONS", "owner side"))

    def test_an_overdue_decision_has_its_blocker(self) -> None:
        found = run(lambda d: prov_item(d, DEC, "decisions", "dec-001").update(blocker=None))
        self.assertTrue(has(found, "PROV-DECISIONS", "blocker"))
        found = run(lambda d: by_id(d, "blockers", "blk-006").update(blocking_company="lead-alder-finch"))
        self.assertTrue(has(found, "PROV-DECISIONS", "blocker"))

    def test_a_decision_that_is_not_late_has_no_blocker(self) -> None:
        found = run(lambda d: prov_item(d, DEC, "decisions", "dec-001").update(due_day=10))
        self.assertTrue(has(found, "PROV-DECISIONS", "overdue"))

    def test_a_decided_decision_selects_an_option_and_records_its_lateness(self) -> None:
        found = run(lambda d: prov_item(d, DEC, "decisions", "dec-002").update(selected_option=7))
        self.assertTrue(has(found, "PROV-DECISIONS", "selects one of its options"))
        found = run(lambda d: prov_item(d, DEC, "decisions", "dec-002").update(decided_late_working_days=3))
        self.assertTrue(has(found, "PROV-DECISIONS", "lateness"))
        found = run(lambda d: prov_item(d, DEC, "decisions", "dec-001").update(selected_option=1))
        self.assertTrue(has(found, "PROV-DECISIONS", "only a decided"))

    def test_the_owner_side_decides(self) -> None:
        found = run(lambda d: prov_item(d, DEC, "decisions", "dec-002").update(decided_by="u-faris"))
        self.assertTrue(has(found, "PROV-DECISIONS", "addressed owner-side"))

    def test_an_option_names_an_approved_published_sample(self) -> None:
        found = run(lambda d: prov_item(d, DEC, "decisions", "dec-002")["options"][0].update(approved_sample="smp-004"))
        self.assertTrue(has(found, "PROV-DECISIONS", "approved, published sample"))
        found = run(lambda d: prov_item(d, DEC, "decisions", "dec-002")["options"][0].update(approved_sample="smp-999"))
        self.assertTrue(has(found, "REF", "approved_sample"))

    def test_a_manual_due_date_needs_a_reason(self) -> None:
        found = run(lambda d: prov_item(d, DEC, "decisions", "dec-001").update(due_reason_code=None))
        self.assertTrue(has(found, "PROV-DECISIONS", "reason code"))

    def test_a_decision_carries_no_money(self) -> None:
        found = run(lambda d: prov_item(d, DEC, "decisions", "dec-001").update(late_effect_text="A delay costs AED 90000."))
        self.assertTrue(has(found, "PROV-DECISIONS", "no money"))

    def test_a_blocker_waits_on_a_decision_that_exists(self) -> None:
        found = run(lambda d: by_id(d, "blockers", "blk-006").update(blocking_ref="decisions:dec-999"))
        self.assertTrue(has(found, "REF", "blocking_ref"))

    def test_the_brief_goes_to_the_owner_side_only(self) -> None:
        found = run(lambda d: d[DEC]["owner_brief"]["recipients"].append("u-tomas"))
        self.assertTrue(has(found, "PROV-DECISIONS", "owner side only"))

    def test_the_brief_counts_are_recomputed_from_the_dataset(self) -> None:
        found = run(lambda d: by_id(d, "blockers", "blk-004").update(status="resolved"))
        self.assertTrue(has(found, "PROV-DECISIONS", "open_blockers"))
        found = run(lambda d: by_id(d, "inspections", "wir-205").update(scheduled_day=30))
        self.assertTrue(has(found, "PROV-DECISIONS", "upcoming_inspections"))
        found = run(lambda d: prov_item(d, "provisional_variations", "variations", "var-002").update(status="under_assessment", awaiting_owner_since_day=None))
        self.assertTrue(has(found, "PROV-DECISIONS", "approvals_waiting"))
        found = run(lambda d: d[DEC]["owner_brief"]["expected_brief"].update(latest_minutes="mtg-013"))
        self.assertTrue(has(found, "PROV-DECISIONS", "latest_minutes"))


class MaterialSampleTests(unittest.TestCase):
    def test_three_approved_samples_and_two_in_review(self) -> None:
        statuses = sorted(s["status"] for s in DOC[SMP]["samples"])
        self.assertEqual(["approved", "approved", "approved", "in_review", "in_review"], statuses)

    def test_an_approved_sample_shows_both_photo_sets(self) -> None:
        def drop(d: dict) -> None:
            s = prov_item(d, SMP, "samples", "smp-001")
            s["photos"] = [p for p in s["photos"] if p["kind"] != "as_approved"]
        self.assertTrue(has(run(drop), "PROV-SAMPLES", "photos as submitted and photos as approved"))

    def test_photos_are_placeholders_of_their_own_sample(self) -> None:
        found = run(lambda d: prov_item(d, SMP, "samples", "smp-001")["photos"][0].update(file_ref="placeholder:smp-002:submitted:1"))
        self.assertTrue(has(found, "PROV-SAMPLES", "placeholder"))
        found = run(lambda d: prov_item(d, SMP, "samples", "smp-001")["photos"][0].update(file_ref="https://photos.example.com/tile.jpg"))
        self.assertIn("SCHEMA", rules(found))

    def test_the_sample_in_review_is_hidden(self) -> None:
        found = run(lambda d: prov_item(d, SMP, "samples", "smp-004").update(published=True))
        self.assertTrue(has(found, "PROV-SAMPLES", "in review is not published"))

    def test_an_mep_sample_is_reviewed_by_the_mep_consultant(self) -> None:
        found = run(lambda d: prov_item(d, SMP, "samples", "smp-002").update(reviewer_company="lead-alder-finch"))
        self.assertTrue(has(found, "PROV-SAMPLES", "MEP consultant"))
        found = run(lambda d: prov_item(d, SMP, "samples", "smp-001").update(reviewer_company="mepc-cobalt-grove"))
        self.assertTrue(has(found, "PROV-SAMPLES", "lead consultant"))

    def test_a_published_condition_exists_for_approval_with_comments(self) -> None:
        found = run(lambda d: prov_item(d, SMP, "samples", "smp-002").update(conditions_text=None))
        self.assertTrue(has(found, "PROV-SAMPLES", "published condition"))

    def test_a_sample_is_submitted_by_the_responsible_company(self) -> None:
        found = run(lambda d: prov_item(d, SMP, "samples", "smp-001").update(submitted_by="u-tomas"))
        self.assertTrue(has(found, "PROV-SAMPLES", "responsible company"))

    def test_the_client_check_names_what_differs(self) -> None:
        found = run(lambda d: prov_item(d, SMP, "checks", "mck-001").update(differs_aspects=[]))
        self.assertTrue(has(found, "PROV-SAMPLES", "mismatch"))
        found = run(lambda d: prov_item(d, SMP, "checks", "mck-001").update(result="matches"))
        self.assertTrue(has(found, "PROV-SAMPLES", "mismatch"))

    def test_the_client_walks_the_site(self) -> None:
        found = run(lambda d: prov_item(d, SMP, "checks", "mck-001").update(checked_by="u-dina"))
        self.assertTrue(has(found, "PROV-SAMPLES", "client"))

    def test_a_sample_carries_no_price(self) -> None:
        found = run(lambda d: prov_item(d, SMP, "samples", "smp-002").update(conditions_text="Supply at AED 450 each."))
        self.assertTrue(has(found, "PROV-SAMPLES", "no money"))


class HintSheetTests(unittest.TestCase):
    def test_three_planted_defects_and_one_clean_sheet(self) -> None:
        self.assertEqual(3, len(DOC[HINT]["expected_hints"]))
        self.assertEqual(1, sum(s["planted_defect"] is None for s in DOC[HINT]["sheets"]))

    def test_the_hints_are_recomputed_from_the_sheet(self) -> None:
        hints = cds._sheet_hints(prov_item(DOC, HINT, "sheets", "ahs-001"))
        self.assertEqual({("R1-02", "revision_mismatch", "title_block")}, hints)
        self.assertEqual(set(), cds._sheet_hints(prov_item(DOC, HINT, "sheets", "ahs-004")))

    def test_fixing_a_planted_defect_breaks_the_expected_hint(self) -> None:
        found = run(lambda d: prov_item(d, HINT, "sheets", "ahs-001").update(title_block_revision="D"))
        self.assertTrue(has(found, "PROV-HINTS", "planted defect") or has(found, "PROV-HINTS", "expected_hints"))

    def test_a_defect_on_the_clean_sheet_is_refused(self) -> None:
        found = run(lambda d: prov_item(d, HINT, "sheets", "ahs-004").update(symbols_used=["rebar_t20", "rebar_t12", "stud"]))
        self.assertTrue(has(found, "PROV-HINTS", "planted"))

    def test_a_missing_hint_is_refused(self) -> None:
        def drop(d: dict) -> None:
            d[HINT]["expected_hints"] = d[HINT]["expected_hints"][:2]
        self.assertTrue(has(run(drop), "PROV-HINTS", "expected_hints"))

    def test_the_demo_runs_class_a_only_and_cites_no_code(self) -> None:
        found = run(lambda d: d[HINT]["demo"].update(class_b_enabled=True))
        self.assertTrue(has(found, "PROV-HINTS", "class (a)"))
        found = run(lambda d: prov_item(d, HINT, "expected_hints", "ah-001").update(message="NFPA 72 requires the revision to match."))
        self.assertTrue(has(found, "PROV-HINTS", "cites no code"))

    def test_an_expected_hint_comes_from_an_enabled_check(self) -> None:
        def narrow(d: dict) -> None:
            d[HINT]["demo"]["checks_enabled"] = [c for c in d[HINT]["demo"]["checks_enabled"] if c != "R1-05"]
        found = run(narrow)
        self.assertTrue(has(found, "PROV-HINTS", "class (a) checks 1 to 6 and 8"))

    def test_a_sheet_lists_itself_in_its_index(self) -> None:
        found = run(lambda d: prov_item(d, HINT, "sheets", "ahs-004").update(sheet_index=["PLT-STR-104"]))
        self.assertTrue(has(found, "PROV-HINTS", "lists the sheet itself"))


class ChatTests(unittest.TestCase):
    def test_the_demo_has_a_thread_and_a_channel_under_the_owners_rule(self) -> None:
        self.assertEqual("L-055 j", DOC[CHAT]["reach_rule"]["decided_by_owner"])
        self.assertEqual((15, 5), (len(DOC[CHAT]["threads"]), len(DOC[CHAT]["channels"])))

    def test_the_reach_rule_is_the_one_of_rulings_8(self) -> None:
        found = run(lambda d: d[CHAT]["reach_rule"].update(may_start_with_client_side="anyone"))
        self.assertIn("SCHEMA", rules(found))

    def test_only_a_consultant_or_the_client_side_starts_a_conversation_with_the_client(self) -> None:
        found = run(lambda d: prov_item(d, CHAT, "channels", "chn-001").update(started_by="u-faris"))
        self.assertTrue(has(found, "PROV-CHAT", "only a consultant or the client side"))

    def test_a_subcontractor_has_no_login_so_is_in_no_conversation(self) -> None:
        def add_sub(d: dict) -> None:
            d["personas"].append({"id": "u-sub", "company": "nsc-sentinel-vision", "name": "Extra Person"})
            channel = prov_item(d, CHAT, "channels", "chn-001")
            channel["members"].append("u-sub")
            channel["messages"][0]["author"] = "u-sub"

        found = cds.check_prov_chat(mutated(add_sub))
        self.assertTrue(has(found, "PROV-CHAT", "never a member"))
        self.assertTrue(has(found, "PROV-CHAT", "writes no message"))

    def test_an_author_can_see_the_record(self) -> None:
        found = run(lambda d: prov_item(d, CHAT, "threads", "thr-001")["messages"][0].update(author="u-dina"))
        self.assertTrue(has(found, "PROV-CHAT", "can see the record"))

    def test_an_author_is_a_member_of_the_channel(self) -> None:
        found = run(lambda d: prov_item(d, CHAT, "channels", "chn-001")["messages"][0].update(author="u-sami"))
        self.assertTrue(has(found, "PROV-CHAT", "member of the channel"))

    def test_a_member_satisfies_the_membership_rule(self) -> None:
        found = run(lambda d: prov_item(d, CHAT, "channels", "chn-001")["members"].append("u-ines"))
        self.assertTrue(has(found, "PROV-CHAT", "membership rule"))

    def test_a_record_party_type_is_never_a_member_rule(self) -> None:
        found = run(lambda d: prov_item(d, CHAT, "channels", "chn-001")["membership_rule"]["party_types"].append("authority"))
        self.assertTrue(has(found, "PROV-CHAT", "platform-user"))

    def test_a_message_carries_no_money(self) -> None:
        found = run(lambda d: prov_item(d, CHAT, "threads", "thr-001")["messages"][0].update(body="The change is AED 12000."))
        self.assertTrue(has(found, "PROV-CHAT", "no money"))

    def test_messages_run_oldest_first(self) -> None:
        found = run(lambda d: prov_item(d, CHAT, "threads", "thr-001")["messages"][0].update(sent_day=-1))
        self.assertTrue(has(found, "PROV-CHAT", "oldest first"))

    def test_a_thread_is_on_a_supported_record(self) -> None:
        found = run(lambda d: prov_item(d, CHAT, "threads", "thr-001").update(record="contracts:con-main"))
        self.assertTrue(has(found, "PROV-CHAT", "holders are known"))

    def test_a_member_of_a_thread_can_see_the_record(self) -> None:
        found = run(lambda d: prov_item(d, CHAT, "threads", "thr-001")["members"].append("u-dina"))
        self.assertTrue(has(found, "PROV-CHAT", "can see the record"))

    def test_a_contractor_does_not_start_a_thread_that_includes_the_client(self) -> None:
        found = run(lambda d: prov_item(d, CHAT, "threads", "thr-008")["messages"][0].update(author="u-faris"))
        self.assertTrue(has(found, "PROV-CHAT", "starts a conversation that includes the client side"))


class AgreementTests(unittest.TestCase):
    """Old faults that passed the checker when put back."""

    def assert_broken(self, mutate, rule: str, message: str) -> None:
        found = run(mutate)
        self.assertTrue(has(found, rule, message), found)

    def test_the_inspector_holds_the_right_to_inspect(self) -> None:
        for ident, permission in (("wir-204", "wir:inspect"), ("mir-301", "mir:inspect")):
            with self.subTest(ident):
                self.assert_broken(lambda d, i=ident: by_id(d, "inspections", i).update(inspector="u-corin"), "INSPECTOR", permission)

    def test_orders_and_deliveries_follow_the_appointment(self) -> None:
        self.assert_broken(lambda d: by_id(d, "contracts", "con-tidewater").update(parties=["gc-ironbark", "sup-tidewater-electrical"]),
                           "SUPPLY", "supply order")
        self.assert_broken(lambda d: by_id(d, "deliveries", "dl-002").update(buyer_company="gc-ironbark"), "SUPPLY", "buyer")
        self.assert_broken(lambda d: by_id(d, "deliveries", "dl-004").update(supplier_company="sup-tidewater-electrical"),
                           "SUPPLY", "not electrical")
        self.assert_broken(lambda d: prov_item(d, "provisional_responsibility", "rows", "rr-007").update(organisation="gc-ironbark"),
                           "SUPPLY", "escalated")

    def test_the_engineer_of_the_contract_reviews(self) -> None:
        self.assert_broken(lambda d: by_id(d, "submittals", "sub-014").update(reviewer_company="sup-keystone"), "REVIEWER", "engineer")

    def test_nothing_is_dated_before_what_it_depends_on(self) -> None:
        def approval(ident, **change):
            return lambda d: prov_item(d, "provisional_approvals", "approvals", ident).update(**change)

        def ncr(ident, day):
            return lambda d: prov_item(d, "provisional_quality", "ncrs", ident).update(raised_day=day)

        self.assert_broken(approval("apr-004", submitted_day=-900), "EVENT-ORDER", "prerequisite")
        self.assert_broken(approval("apr-007", submitted_day=-342), "EVENT-ORDER", "completion")
        self.assert_broken(ncr("ncr-301", -6), "EVENT-ORDER", "inspection that failed")
        self.assert_broken(ncr("ncr-304", -12), "EVENT-ORDER", "arrived")
        self.assert_broken(lambda d: d["provisional_site_weather"]["manual_entries"][0].update(temperature_max_c=10.0), "EVENT-ORDER", "maximum")
        self.assert_broken(lambda d: by_id(d, "actions", "act-102").update(due_day=3), "EVENT-ORDER", "books an inspection")
        for ident, period in (("pay-001", "Month 17"), ("pay-003", "Month 4")):
            with self.subTest(ident):
                self.assert_broken(lambda d, i=ident, p=period: by_id(d, "payments", i).update(period=p), "EVENT-ORDER", "month")

    def test_a_raised_deviation_exists(self) -> None:
        def drop(d: dict) -> None:
            section = d["provisional_variations"]
            section["deviations"] = [v for v in section["deviations"] if v["id"] != "dev-002"]

        self.assert_broken(drop, "DEVIATION-LINK", "none points")

    def test_no_two_records_share_a_number(self) -> None:
        for collection, first, second, field in (("submittals", "sub-001", "sub-002", "number"), ("inspections", "wir-201", "wir-202", "number"),
                                                 ("actions", "act-103", "act-102", "code")):
            with self.subTest(collection):
                self.assert_broken(lambda d, c=collection, a=first, b=second, f=field: by_id(d, c, b).update({f: by_id(d, c, a)[f]}),
                                   "RECORD-CODE", "already the number")


class ConsistencyTests(unittest.TestCase):
    """Each case puts back data that the demo once held and that contradicted another record."""

    def assert_broken(self, mutate, rule: str, message: str) -> None:
        found = run(mutate)
        self.assertTrue(has(found, rule, message), found)

    def test_no_text_names_a_floor_the_building_does_not_have(self) -> None:
        self.assert_broken(lambda d: prov_item(d, SMP, "samples", "smp-003").update(areas=["L12 to L14 corridors"]), "FLOORS", "above L10")

    def test_no_text_speaks_in_seed_day_numbers(self) -> None:
        self.assert_broken(lambda d: prov_item(d, ASSIST, "questions", "aq-004").update(expected_answer="VAR-LH-002, since day -6."), "DAY-TEXT", "day N")
        self.assert_broken(lambda d: prov_item(d, ASSIST, "questions", "aq-004").update(expected_answer="VAR-LH-002, since {day:-6}."), "DAY-TEXT", "placeholder")

    def test_there_is_one_project_code(self) -> None:
        self.assert_broken(lambda d: by_id(d, "rfis", "rfi-002").update(number="RFI-FC-036"), "RECORD-CODE", "project code")
        self.assert_broken(lambda d: by_id(d, "documents", "doc-mom-014").update(number="MOM-WPM-014"), "RECORD-CODE", "project code")

    def test_numbers_rise_with_the_dates(self) -> None:
        def swap(d: dict) -> None:
            by_id(d, "rfis", "rfi-001")["number"], by_id(d, "rfis", "rfi-003")["number"] = "RFI-LH-031", "RFI-LH-029"

        self.assert_broken(swap, "RECORD-CODE", "rise with the dates")

    def test_a_material_is_not_received_before_its_approval(self) -> None:
        def receive(d: dict) -> None:
            delivery = by_id(d, "deliveries", "dl-001")
            delivery.update(status="received", received_day=-1, delivery_note_no="DN-CB-1042")
            delivery["lines"][0].update(line_state="received", received_qty=1200)

        self.assert_broken(receive, "DELIVERY", "before its submittal is approved")

    def test_a_finished_activity_is_not_inspected_again(self) -> None:
        self.assert_broken(lambda d: by_id(d, "inspections", "wir-201").update(activity="bla-004"), "INSPECTION-TIMING", "already finished")
        self.assert_broken(lambda d: by_id(d, "inspections", "wir-201").pop("activity"), "INSPECTION-TIMING", "names the programme activity")

    def test_work_not_finished_is_not_commissioned_or_drawn_as_built(self) -> None:
        for ident in ("clo-001", "clo-019"):
            with self.subTest(ident):
                self.assert_broken(lambda d, i=ident: prov_item(d, HAND, "items", i).update(status="accepted"), "CLOSEOUT-TIMING", "finished")

    def test_a_story_decides_only_a_record_that_waits(self) -> None:
        def step(story: str, number: int, **change):
            return lambda d: by_id(d, "demo_stories", story)["steps"][number].update(change)

        self.assert_broken(step("DS-4", 0, record="material_samples:smp-001"), "STORY-RECORD", "waits for this person's company")
        self.assert_broken(step("DS-4", 0, record="material_samples:smp-099"), "STORY-RECORD", "not a record")
        self.assert_broken(lambda d: by_id(d, "demo_stories", "DS-4")["steps"][0].pop("record"), "STORY-RECORD", "waits for this person's company")
        self.assert_broken(step("DS-10", 0, permission="tender_evaluation:score"), "STORY-RECORD", "being evaluated")
        self.assert_broken(step("DS-17", 0, record="ncrs:ncr-302"), "STORY-RECORD", "not yet decided")

    def test_minutes_are_quoted_only_after_their_meeting(self) -> None:
        self.assert_broken(lambda d: prov_item(d, CHAT, "channels", "chn-001")["messages"][-1].update(body="As agreed in meeting 15, we will."), "MINUTES", "before it was held")


class QualityTests(unittest.TestCase):
    def test_four_ncrs_show_every_cost_state(self) -> None:
        story = ("ncr-301", "ncr-302", "ncr-303", "ncr-304")
        states = {n["id"]: (n["cost_state"], n["has_cost"]) for n in DOC[QUAL]["ncrs"] if n["id"] in story}
        self.assertEqual({"ncr-301": ("pending_decision", False), "ncr-302": ("decided", True),
                          "ncr-303": ("decided", False), "ncr-304": ("none", False)}, states)

    def test_the_g24_story_is_an_open_pending_ncr_from_the_failed_inspection(self) -> None:
        ncr = prov_item(DOC, QUAL, "ncrs", "ncr-301")
        self.assertEqual(("inspections:wir-203", "dom-tidemark-wp", "u-salma"), (ncr["source"], ncr["responsible_company"], ncr["raised_by"]))
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-301").update(source="inspections:wir-202"))
        self.assertTrue(has(found, "PROV-QUALITY", "G-24 story"))
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-301").update(status="closed", closed_day=-1, closed_by="u-ibrahim"))
        self.assertTrue(has(found, "PROV-QUALITY", "G-24 story"))
        self.assertTrue(has(found, "PROV-QUALITY", "close is refused while the cost decision is pending"))
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-301").update(reinspection=None))
        self.assertTrue(has(found, "PROV-QUALITY", "G-24 story"))

    # Rule (a): has_cost is true exactly when one estimate row exists.
    def test_a_has_cost_needs_exactly_one_estimate_row(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-303").update(has_cost=True))
        self.assertTrue(has(found, "PROV-QUALITY", "exactly one cost row with the decision estimated"))
        found = run(lambda d: prov(d, QUAL, "ncr_costs").pop(0))
        self.assertTrue(has(found, "PROV-QUALITY", "exactly one cost row with the decision estimated"))
        found = run(lambda d: prov(d, QUAL, "ncr_costs").append({**prov_item(d, QUAL, "ncr_costs", "ncrc-302"), "id": "ncrc-399"}))
        self.assertTrue(has(found, "PROV-QUALITY", "exactly one cost row with the decision estimated"))

    def test_a_an_estimate_row_means_has_cost(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-302").update(has_cost=False))
        self.assertTrue(has(found, "PROV-QUALITY", "has_cost true"))

    # Rule (b): a pending decision has no cost row.
    def test_b_a_pending_decision_has_no_cost_row(self) -> None:
        def add(d: dict) -> None:
            prov(d, QUAL, "ncr_costs").append({"id": "ncrc-301", "ncr": "ncr-301", "contract": "con-tidemark", "backcharge_decision": "none_required",
                                               "no_backcharge_basis": None, "estimated_cost_aed": None, "visible_to": "contract_parties_only"})
        self.assertTrue(has(run(add), "PROV-QUALITY", "pending a decision has no cost row"))

    # Rule (c): a decided NCR without a no-contract basis has exactly one cost row.
    def test_c_a_decided_ncr_has_exactly_one_cost_row(self) -> None:
        found = run(lambda d: prov(d, QUAL, "ncr_costs").pop(1))
        self.assertTrue(has(found, "PROV-QUALITY", "exactly one cost row"))
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-301").update(cost_state="decided", cost_decided_by="u-dina"))
        self.assertTrue(has(found, "PROV-QUALITY", "exactly one cost row"))
        found = run(lambda d: prov(d, QUAL, "ncr_costs").append({**prov_item(d, QUAL, "ncr_costs", "ncrc-303"), "id": "ncrc-398"}))
        self.assertTrue(has(found, "PROV-QUALITY", "exactly one cost row"))

    # Rule (d): the no-contract path is decided, with no cost row and no cost.
    def test_d_a_no_contract_basis_implies_decided_without_a_cost_row(self) -> None:
        def no_contract(d: dict, **extra: object) -> None:
            by_id(d, "contracts", "con-tidemark")["parties"][1] = "dom-glasswing-facade"  # no subcontract on file
            ncr = prov_item(d, QUAL, "ncrs", "ncr-301")
            ncr.update(contract=None, cost_state="decided", cost_decided_by="u-dina",
                       no_contract_basis="rework_at_own_cost", no_contract_reason="No subcontract is on file for this work.")
            ncr.update(extra)
        self.assertEqual([], [f for f in run(no_contract) if f.rule == "PROV-QUALITY" and ("ncrs[0]." in f.path)])
        found = run(lambda d: no_contract(d, cost_decided_by="u-anouk"))
        self.assertTrue(has(found, "PROV-QUALITY", "appointed the responsible subcontractor"))
        found = run(lambda d: no_contract(d, cost_state="pending_decision", cost_decided_by=None))
        self.assertTrue(has(found, "PROV-QUALITY", "implies decided, no cost row and has_cost false"))
        found = run(lambda d: no_contract(d, has_cost=True))
        self.assertTrue(has(found, "PROV-QUALITY", "implies decided, no cost row and has_cost false"))

        def with_row(d: dict) -> None:
            no_contract(d)
            prov(d, QUAL, "ncr_costs").append({"id": "ncrc-301", "ncr": "ncr-301", "contract": "con-tidemark", "backcharge_decision": "none_required",
                                               "no_backcharge_basis": None, "estimated_cost_aed": None, "visible_to": "contract_parties_only"})
        self.assertTrue(has(run(with_row), "PROV-QUALITY", "implies decided, no cost row and has_cost false"))

    def test_d_the_basis_is_on_no_other_ncr(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-302").update(no_contract_basis="rejected", no_contract_reason="x"))
        self.assertTrue(has(found, "PROV-QUALITY", "implies decided, no cost row and has_cost false"))
        self.assertTrue(has(found, "PROV-QUALITY", "no subcontract on file"))
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-304").update(no_contract_basis="rejected", no_contract_reason="x"))
        self.assertTrue(has(found, "PROV-QUALITY", "no subcontract on file"))
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-301").update(no_contract_reason="A reason without a basis."))
        self.assertTrue(has(found, "PROV-QUALITY", "set together"))

    # Rule (e): every decided NCR names a decider who neither raised nor closed it.
    def test_e_a_decided_ncr_names_its_decider(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-302").update(cost_decided_by=None))
        self.assertTrue(has(found, "PROV-QUALITY", "cost_decided_by is set exactly when"))
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-301").update(cost_decided_by="u-dina"))
        self.assertTrue(has(found, "PROV-QUALITY", "cost_decided_by is set exactly when"))

    def test_e_the_decider_is_not_the_raiser_or_the_closer(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-302").update(cost_decided_by="u-salma"))
        self.assertTrue(has(found, "PROV-QUALITY", "neither the person who raised"))
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-302").update(closed_by="u-dina"))
        self.assertTrue(has(found, "PROV-QUALITY", "neither the person who raised"))

    def test_the_decider_belongs_to_the_organisation_that_appointed_the_subcontractor(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-302").update(cost_decided_by="u-anouk"))
        self.assertTrue(has(found, "PROV-QUALITY", "belongs to the contract's employer"))

    # ncr-302 moved to another contract and responsible party, to reach the other decider paths.
    @staticmethod
    def _on_contract(d: dict, contract: str, responsible: str, decider: str) -> None:
        prov_item(d, QUAL, "ncrs", "ncr-302").update(contract=contract, responsible_company=responsible, cost_decided_by=decider)
        prov_item(d, QUAL, "ncr_costs", "ncrc-302").update(contract=contract)

    def _decider_findings(self, change) -> list[str]:
        return [f.message for f in run(change) if f.path.endswith("ncrs[1].cost_decided_by")]

    def test_on_a_main_contract_the_developer_or_its_pmc_decides(self) -> None:
        for decider in ("u-nadia", "u-mei"):
            found = self._decider_findings(lambda d: self._on_contract(d, "con-main", "gc-ironbark", decider))
            self.assertEqual([], found, decider)
        found = self._decider_findings(lambda d: self._on_contract(d, "con-main", "gc-ironbark", "u-dina"))
        self.assertIn("belongs to the contract's employer", found[0])
        found = self._decider_findings(lambda d: self._on_contract(d, "con-main", "gc-ironbark", "u-sami"))
        self.assertEqual(["the cost decider of a developer holds the role developer_representative"], found)

    def test_on_a_nominated_subcontract_the_employer_decides_not_the_appointer(self) -> None:
        def employer_qa(d: dict) -> None:
            by_id(d, "personas", "u-reema")["role"] = "qa_qc_manager"
            self._on_contract(d, "con-sentinel", "nsc-sentinel-vision", "u-reema")
        self.assertEqual([], self._decider_findings(employer_qa))
        found = self._decider_findings(lambda d: self._on_contract(d, "con-sentinel", "nsc-sentinel-vision", "u-nadia"))
        self.assertIn("belongs to the contract's employer", found[0])

    def test_the_decider_holds_a_role_that_may_decide(self) -> None:
        for decider in ("u-moussa", "u-faris"):
            found = self._decider_findings(lambda d: prov_item(d, QUAL, "ncrs", "ncr-302").update(cost_decided_by=decider))
            self.assertEqual(["the cost decider of a main_contractor holds the role qa_qc_manager or qa_qc_engineer"], found, decider)

    def test_a_cost_row_finding_names_the_row_and_its_place_in_the_list(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncr_costs", "ncrc-303").update(contract="con-meadowlark"))
        at = [f for f in found if f.path == "$.provisional_quality.ncr_costs[1].contract"]
        self.assertEqual(["cost row ncrc-303 is on the contract of its NCR"], [f.message for f in at])

    def test_the_raiser_does_not_close_the_ncr(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-303").update(closed_by="u-salma"))
        self.assertTrue(has(found, "PROV-QUALITY", "does not close it"))

    def test_a_closed_ncr_has_a_passed_reinspection(self) -> None:
        for result in (None, "failed"):
            found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-302").update(reinspection=result))
            self.assertTrue(has(found, "PROV-QUALITY", "only after a passed re-inspection"), result)

    def test_a_no_back_charge_decision_states_its_basis(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncr_costs", "ncrc-303").update(no_backcharge_basis=None))
        self.assertTrue(has(found, "PROV-QUALITY", "states its basis"))

    def test_an_ncr_names_the_contract_on_file(self) -> None:
        def claim_none(d: dict) -> None:
            prov_item(d, QUAL, "ncrs", "ncr-301").update(contract=None, cost_state="decided", cost_decided_by="u-dina",
                                                         no_contract_basis="rejected", no_contract_reason="Claimed without a subcontract.")
        found = run(claim_none)
        self.assertTrue(has(found, "PROV-QUALITY", "no subcontract on file"))
        self.assertTrue(has(found, "PROV-QUALITY", "so the NCR names it"))

    def test_the_contract_and_the_cost_state_agree(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-301").update(contract=None, cost_state="none"))
        self.assertTrue(has(found, "PROV-QUALITY", "no subcontract is never none"))
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-304").update(cost_state="pending_decision"))
        self.assertTrue(has(found, "PROV-QUALITY", "not on a subcontractor is none"))
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-301").update(contract="con-lead"))
        self.assertTrue(has(found, "PROV-QUALITY", "subcontractor's subcontract"))

    def test_a_cost_row_is_the_contract_parties_alone(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncr_costs", "ncrc-302").update(contract="con-glasswing"))
        self.assertTrue(has(found, "PROV-QUALITY", "cost row ncrc-302 is on the contract of its NCR"))
        self.assertTrue(has(found, "PROV-QUALITY", "cost row ncrc-302: only the parties of the contract"))
        found = run(lambda d: prov_item(d, QUAL, "ncr_costs", "ncrc-302").update(visible_to="project"))
        self.assertIn("SCHEMA", rules(found))

    def test_an_estimate_carries_an_amount_and_a_decision_carries_none(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncr_costs", "ncrc-302").update(estimated_cost_aed=None))
        self.assertTrue(has(found, "PROV-QUALITY", "carries an amount"))
        found = run(lambda d: prov_item(d, QUAL, "ncr_costs", "ncrc-303").update(estimated_cost_aed=500))
        self.assertTrue(has(found, "PROV-QUALITY", "carries an amount"))

    def test_the_ncr_carries_no_cost_text(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-301").update(description="Rework will be a back-charge of AED 8000."))
        self.assertTrue(has(found, "PROV-QUALITY", "price"))

    def test_a_closed_ncr_cannot_be_pending_and_has_a_closer(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-302").update(closed_by=None))
        self.assertTrue(has(found, "PROV-QUALITY", "closing day and a closer"))
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-302").update(cost_state="pending_decision", has_cost=False, cost_decided_by=None))
        self.assertTrue(has(found, "PROV-QUALITY", "close is refused"))

    def test_a_delaying_ncr_names_the_package_it_delays(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-301").update(affected_work_package=None))
        self.assertTrue(has(found, "PROV-QUALITY", "delay estimate"))

    def test_the_references_resolve(self) -> None:
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-301").update(source="inspections:wir-999"))
        self.assertTrue(has(found, "REF", "source"))
        found = run(lambda d: prov_item(d, QUAL, "ncrs", "ncr-302").update(closed_by="u-nobody"))
        self.assertTrue(has(found, "REF", "closed_by"))


class DocumentExchangeTests(unittest.TestCase):
    def broken(self, collection: str, index: int, message: str, **change: object) -> None:
        with self.subTest(message):
            found = run(lambda d: d["provisional_document_exchange"][collection][index].update(change))
            self.assertTrue(has(found, "PROV-EXCHANGE", message), message)

    def missing(self, collection: str, index: int, message: str) -> None:
        found = run(lambda d: d["provisional_document_exchange"][collection].pop(index))
        self.assertTrue(has(found, "PROV-EXCHANGE", message), message)

    def test_a_stamp_belongs_to_its_company_and_signatories(self) -> None:
        self.broken("stamps", 0, "holds stamp:apply", signatories=["u-anouk"])
        self.broken("stamps", 0, "company with users", company="nsc-sentinel-vision")
        self.broken("stamps", 2, "one active stamp", purpose="submission")
        self.broken("stamp_applications", 0, "a signatory applies", applied_by="u-anouk")
        self.broken("stamp_applications", 0, "needs submittal:submit", applied_by="u-anouk")
        self.broken("stamp_applications", 1, "the review stamp of the contractor company", stamp="stp-002")

    def test_a_stamp_agrees_with_its_submittal(self) -> None:
        self.broken("stamp_applications", 2, "carries the review code", outcome_letter="A")
        self.broken("stamp_applications", 1, "forward outcome", outcome_letter="C")
        self.broken("stamp_applications", 0, "day of submission", day=-12)
        self.broken("stamp_applications", 0, "submittal's revision", revision=0)
        self.broken("stamp_applications", 2, "after the submission", day=-14)
        self.broken("stamp_applications", 2, "not in the future", day=1)

    def test_a_subcontracted_submittal_needs_both_contractor_stamps(self) -> None:
        self.missing("stamp_applications", 1, "needs a forwarding stamp")
        self.broken("stamp_applications", 1, "the review comes after the forward", day=-11)

    def test_a_transmittal_number_is_well_formed_unique_and_dated_in_order(self) -> None:
        self.broken("transmittals", 0, "unique TMT", ref="TM-1")
        self.broken("transmittals", 1, "unique TMT", ref="TMT-LH-0012")
        self.broken("transmittals", 0, "numbers follow the issue date", ref="TMT-LH-0029")

    def test_a_transmittal_goes_between_companies_with_users(self) -> None:
        self.broken("transmittals", 1, "no transmittal to its own sender", to_companies=["mep-palmcool"])
        self.broken("transmittals", 3, "not a company with users", to_companies=["nsc-sentinel-vision"])

    def test_an_automatic_transmittal_has_one_trigger_and_recipient(self) -> None:
        self.broken("transmittals", 1, "automatic transmittal for one trigger", issued_by="u-priya")
        self.broken("transmittals", 1, "automatic transmittal for one trigger", to_companies=["lead-alder-finch", "gc-ironbark"])
        self.broken("transmittals", 3, "with no trigger", trigger="submit")
        self.broken("transmittals", 3, "transmittal:send", issued_by="u-anouk")

    def test_a_transmittal_agrees_with_what_it_carries(self) -> None:
        self.broken("transmittals", 0, "another revision", items=[{"record": "documents:doc-arc-rcp-210", "revision": "C"}])
        self.broken("transmittals", 0, "published drawing", items=[{"record": "documents:doc-elv-cctv-301", "revision": "B"}])
        self.broken("transmittals", 0, "its owner issues it", from_company="mep-palmcool")
        self.broken("transmittals", 0, "was not yet issued", issued_day=-30)
        self.broken("transmittals", 0, "is for_construction", purpose="for_record")
        self.broken("transmittals", 1, "another revision", items=[{"record": "submittals:sub-007", "revision": "0"}])
        self.broken("transmittals", 1, "between the submitting company and the reviewer", to_companies=["gc-ironbark"])
        self.broken("transmittals", 1, "a forward is for_approval", purpose="for_record")
        self.broken("transmittals", 2, "a return is for_information", purpose="for_record")
        self.broken("transmittals", 2, "day of the review stamp", issued_day=-8)

    def test_every_stamped_hand_off_has_its_transmittal(self) -> None:
        self.missing("transmittals", 1, "every stamped hand-off")
        self.missing("transmittals", 2, "every stamped hand-off")

class PreSubmissionTests(unittest.TestCase):
    def broken(self, collection: str, message: str, **change: object) -> None:
        with self.subTest(message):
            found = run(lambda d: d["provisional_pre_submission"][collection][0].update(change))
            self.assertTrue(has(found, "PROV-PRESUBMIT", message))

    def test_a_specification_submittal_names_an_indexed_section(self) -> None:
        self.broken("specification_submittals", "SPEC_SECTION_UNKNOWN", section_no="99 99 99")
        self.broken("spec_sections", "unique", section_no="09 51 00")

    def test_numbers_parties_and_preparer(self) -> None:
        self.broken("specification_submittals", "submittal numbers are unique", number="SUB-LH-MAS-016")
        self.broken("specification_submittals", "a consultant reviews", reviewer_company="gc-ironbark")
        self.broken("precheck_drafts", "holds submittal:create", prepared_by="u-anouk")

    def test_the_draft_really_is_blocked(self) -> None:
        def all_warn(doc: dict) -> None:
            for row in doc["provisional_pre_submission"]["precheck_settings"]:
                row["severity"] = "warn"

        self.assertTrue(has(run(all_warn), "PROV-PRESUBMIT", "at least one blocking check"))
        wrong = [{"check_key": "title_block_present", "result": "fail", "detail_code": "REVISION_UNEXPECTED", "run_kind": "dry_run", "run_day": -1}]
        self.broken("precheck_drafts", "belongs to another check", results=wrong)


class DeliveryTests(unittest.TestCase):
    def found(self, mutate, message: str) -> None:
        with self.subTest(message):
            self.assertTrue(has(run(mutate), "DELIVERY", message), message)

    def line(self, delivery: str, message: str, **change: object) -> None:
        self.found(lambda d: by_id(d, "deliveries", delivery)["lines"][0].update(change), message)

    def row(self, collection: str, identifier: str, message: str, **change: object) -> None:
        self.found(lambda d: by_id(d, collection, identifier).update(change), message)

    def test_a_delivery_agrees_with_its_lines(self) -> None:
        self.row("deliveries", "dl-004", "has its note number", delivery_note_no=None)
        self.row("deliveries", "dl-004", "sum of its lines", quantity=400)
        self.line("dl-002", "not yet received", received_qty=1)
        self.line("dl-001", "unknown submittal", submittal="sub-999")
        self.line("dl-001", "has no inspection yet", mir="mir-301")

    def test_a_line_state_follows_its_inspection(self) -> None:
        self.line("dl-006", "nothing is inspected into stock", submittal=None)
        self.line("dl-005", "material inspection that says so", mir="mir-303")
        self.line("dl-006", "material inspection that says so", mir="wir-201")
        self.line("dl-006", "only an approved material", submittal="sub-015")
        self.row("inspections", "mir-303", "after receipt", scheduled_day=-9)

    def test_a_balance_holds_only_what_the_lines_say(self) -> None:
        self.row("site_stock", "bal-002", "lines in that state", awaiting_inspection=0)
        self.row("site_stock", "bal-002", "approved material", submittal="sub-015")
        self.row("site_stock", "bal-003", "one balance per holder", submittal="sub-012")
        self.found(lambda d: d["site_stock"].pop(1), "has a balance")
        self.row("site_stock", "bal-001", "sum of its ledger", on_hand=9100)

    def test_the_ledger_follows_the_rules(self) -> None:
        self.row("site_stock_ledger", "stl-001", "stock waits", day=-8)
        self.row("site_stock_ledger", "stl-001", "accepted quantity", qty_delta=11000)
        self.row("site_stock_ledger", "stl-002", "below zero", qty_delta=-13000)
        self.row("site_stock_ledger", "stl-002", "not in the future", day=1)
        self.row("site_stock_ledger", "stl-002", "unknown balance", balance="bal-999")
        self.row("site_stock_ledger", "stl-002", "holds site_stock:issue", actor="u-dina")
        self.row("site_stock_ledger", "stl-002", "for a package", package_ref=None)
        self.row("site_stock_ledger", "stl-004", "a kind and a reason", reason="short")
        self.found(lambda d: d["site_stock_ledger"].append(dict(d["site_stock_ledger"][0], id="stl-009")), "received once")
        self.found(lambda d: d["site_stock_ledger"].pop(0), "has its receipt")


class ResponsibilityTests(unittest.TestCase):
    def test_rows_must_match_parties_seats_and_packages(self) -> None:
        for change, message in (({"work_package": "wp-nowhere"}, "unknown wp-nowhere"), ({"seat": "pos-gc-pm"}, "is not a seat of")):
            with self.subTest(message):
                found = run(lambda d, c=change: d["provisional_responsibility"]["rows"][0].update(c))
                self.assertTrue(has(found, "PROV-RESPONSIBILITY", message))

    def test_one_active_row_per_scope(self) -> None:
        found = run(lambda d: d["provisional_responsibility"]["rows"][-1].update(status="active", seat="pos-meadowlark-ceilings-pm"))
        self.assertTrue(has(found, "PROV-RESPONSIBILITY", "one active row"))

    def test_a_seeded_blocker_agrees_with_the_matrix(self) -> None:
        found = run(lambda d: by_id(d, "blockers", "blk-001").update(blocking_company="mep-palmcool"))
        self.assertTrue(has(found, "PROV-RESPONSIBILITY", "the matrix gives wp-ceilings"))


class EmergencyTests(unittest.TestCase):
    def entry(self, d: dict, kind: str) -> dict:
        return next(e for e in d["provisional_emergency"]["entries"] if e["entry_kind"] == kind)

    def test_no_number_in_the_seed_can_ring(self) -> None:
        for number in ("+971 50 123 4567", "+971501234567", "00971 4 123 4567", "+971 00 123"):
            with self.subTest(number):
                found = run(lambda d, n=number: self.entry(d, "position").update(phone=n))
                self.assertTrue(has(found, "PROV-EMERGENCY", "+971 00 000 NNNN"))
        found = run(lambda d: d["rfis"][0].update(subject="Call +971 50 123 4567"))
        self.assertTrue(has(found, "PROV-EMERGENCY", "could ring"))
        ringing = ("050 123 4567", "04 123 4567", "0501234567", "+971 (50) 123 4567", "00 971 50 123 4567", "+971.50.123.4567",
                   "+971 (0) 50 123 4567", "971 50 123 4567", "Gate 12 050-123-4567", "\u0660\u0665\u0660 123 4567", "+44 20 7946 0958")
        for number in ringing:
            with self.subTest(number):
                found = run(lambda d, n=number: d["rfis"][0].update(subject=f"Call {n}"))
                self.assertTrue(has(found, "PROV-EMERGENCY", "could ring"))

    def test_the_guard_leaves_ordinary_numbers_alone(self) -> None:
        for text in ("Call 997", "+971 00 000 0101", "AED 6,600,000", "Ref 999-PRM-0005", "Levels 07 to 09", "Issued 2026-12-07"):
            with self.subTest(text):
                found = run(lambda d, s=text: d["rfis"][0].update(subject=s))
                self.assertFalse(has(found, "PROV-EMERGENCY", "could ring"))

    def test_the_employer_of_a_named_contact_is_a_company(self) -> None:
        found = run(lambda d: self.entry(d, "named_contact").update(employer="nope"))
        self.assertTrue(has(found, "PROV-EMERGENCY", "not a company"))

    def test_every_poster_text_has_its_arabic(self) -> None:
        found = run(lambda d: self.entry(d, "position").pop("role_label_ar"))
        self.assertTrue(has(found, "PROV-EMERGENCY", "come together"))

    def test_an_entry_carries_exactly_the_fields_of_its_kind(self) -> None:
        found = run(lambda d: self.entry(d, "external").update(phone="+971 00 000 0999"))
        self.assertTrue(has(found, "PROV-EMERGENCY", "has exactly"))

    def test_the_lists_and_the_public_numbers_are_complete(self) -> None:
        def drop_list(d: dict) -> None:
            section = d["provisional_emergency"]
            section["entries"] = [e for e in section["entries"] if e["emergency_kind"] != "security"]
        self.assertTrue(has(run(drop_list), "PROV-EMERGENCY", "each of the lists"))
        found = run(lambda d: d["provisional_emergency"]["public_numbers"][0].update(phone="112"))
        self.assertTrue(has(found, "PROV-EMERGENCY", "police 999"))
        found = run(lambda d: self.entry(d, "position").update(position="pos-mep-pm"))
        self.assertTrue(has(found, "PROV-EMERGENCY", "main contractor"))

    def test_a_named_contact_is_a_person_of_their_own(self) -> None:
        found = run(lambda d: self.entry(d, "named_contact").update(contact_name="Faris Delacroix"))
        self.assertTrue(has(found, "UNIQUE", "already used"))


class AttendanceTests(unittest.TestCase):
    def test_three_devices_and_eight_steps(self) -> None:
        self.assertEqual(3, len(DOC[ATT]["devices"]))
        self.assertEqual(8, len(DOC[ATT]["scenario"]["steps"]))
        self.assertEqual(20260801, DOC[ATT]["random_seed"])

    def test_headcounts_come_from_the_40_workers(self) -> None:
        self.assertEqual([("gc-ironbark", 10), ("mep-palmcool", 6), (None, 24)], [(r["company"], r["deployed"]) for r in DOC[ATT]["expected_headcounts"]])
        found = run(lambda d: d[ATT]["expected_headcounts"][0].update(deployed=11))
        self.assertTrue(has(found, "PROV-ATTENDANCE", "expected_headcounts"))
        found = run(lambda d: d["provisional_organisation"]["workers"][-1].update(company="gc-ironbark"))
        self.assertTrue(has(found, "PROV-ATTENDANCE", "expected_headcounts"))

    def test_the_steps_run_in_the_order_of_the_design(self) -> None:
        def swap(d: dict) -> None:
            steps = d[ATT]["scenario"]["steps"]
            steps[0]["kind"], steps[1]["kind"] = steps[1]["kind"], steps[0]["kind"]
        self.assertTrue(has(run(swap), "PROV-ATTENDANCE", "order of design"))

    def test_the_flags_are_those_of_the_design(self) -> None:
        found = run(lambda d: d[ATT]["scenario"]["steps"][3].update(flag="OTHER_FLAG"))
        self.assertTrue(has(found, "PROV-ATTENDANCE", "CLOCK_SKEW"))

    def test_the_skewed_kiosk_queues_one_event_per_review_worker(self) -> None:
        found = run(lambda d: d[ATT]["scenario"]["steps"][3].update(count=5))
        self.assertTrue(has(found, "PROV-ATTENDANCE", "one event per review-queue worker"))

    def test_the_device_behaviours_match_the_steps(self) -> None:
        found = run(lambda d: d[ATT]["devices"][0].update(behaviour="clock_skew"))
        self.assertTrue(has(found, "PROV-ATTENDANCE", "behaves"))

    def test_only_the_csv_terminal_is_not_simulated(self) -> None:
        found = run(lambda d: d[ATT]["devices"][2].update(simulated=True))
        self.assertTrue(has(found, "PROV-ATTENDANCE", "simulated"))

    def test_the_headcount_and_filter_steps_are_watched_by_the_right_side(self) -> None:
        found = run(lambda d: d[ATT]["scenario"]["steps"][4].update(observer="u-faris"))
        self.assertTrue(has(found, "PROV-ATTENDANCE", "developer persona"))
        found = run(lambda d: d[ATT]["scenario"]["steps"][5].update(observer="u-nadia"))
        self.assertTrue(has(found, "PROV-ATTENDANCE", "contractor persona"))

    def test_no_biometric_field_exists(self) -> None:
        doc = copy.deepcopy(DOC)
        doc[ATT]["devices"][0]["face_template"] = "x"
        self.assertTrue(has(cds.check_prov_attendance(doc), "PROV-ATTENDANCE", "biometric"))

    def test_the_demo_banner_stays(self) -> None:
        found = run(lambda d: d[ATT].update(banner_stays=False))
        self.assertTrue(has(found, "PROV-ATTENDANCE", "banner"))

    def test_the_scenario_references_resolve(self) -> None:
        found = run(lambda d: d[ATT]["scenario"].update(velocity_worker="wrk-999"))
        self.assertTrue(has(found, "REF", "velocity_worker"))
        found = run(lambda d: d[ATT]["scenario"]["steps"][2].update(device="att-dvc-009"))
        self.assertTrue(has(found, "REF", "device"))


class QualityRegisterTests(unittest.TestCase):
    def expect(self, mutate, rule: str = "PROV-REGISTER") -> None:
        self.assertIn(rule, rules(run(mutate)))

    def register(self, doc: dict) -> dict:
        return doc["provisional_quality_register"]

    def test_an_open_inspection_has_no_outcome(self) -> None:
        self.expect(lambda d: next(w for w in self.register(d)["inspections"] if w["status"] == "scheduled").update(outcome="pass"))

    def test_a_failed_item_must_be_on_the_checklist(self) -> None:
        self.expect(lambda d: next(w for w in self.register(d)["inspections"] if w["failed_items"])["failed_items"].append(99))

    def test_every_ncr_has_one_story(self) -> None:
        self.expect(lambda d: self.register(d)["ncr_details"].pop())

    def test_a_low_cube_names_an_ncr(self) -> None:
        self.expect(lambda d: next(p for p in self.register(d)["pours"] if p["ncr"]).update(ncr=None))

    def test_no_pour_of_the_frame_lies_after_topping_out(self) -> None:
        self.expect(lambda d: next(p for p in self.register(d)["pours"] if p["element"] == "L10 slab").update(cast_day=-30))

    def test_no_slab_is_poured_after_topping_out(self) -> None:
        self.expect(lambda d: next(p for p in self.register(d)["pours"] if p["element"] == "Roof plant plinths").update(element="Roof plant slab"))

    def test_a_booked_slot_has_its_hour(self) -> None:
        self.expect(lambda d: next(w for w in self.register(d)["inspections"] if w["status"] == "scheduled").update(booked_time=None))

    def test_no_material_inspection_before_its_submittal_is_approved(self) -> None:
        self.expect(lambda d: next(w for w in self.register(d)["inspections"] if w["submittal"] == "submittals:sub-019").update(requested_day=-99))

    def test_no_material_inspection_of_a_submittal_without_approval(self) -> None:
        self.expect(lambda d: next(w for w in self.register(d)["inspections"] if w["submittal"]).update(submittal="submittals:sub-025"))

    def test_a_snag_pin_lies_in_its_room(self) -> None:
        self.expect(lambda d: self.register(d)["snags"][0].update(x=0, y=0))


class SafetyTests(unittest.TestCase):
    def permit(self, doc: dict, status: str, kind: str | None = None) -> dict:
        return next(p for p in doc["provisional_safety"]["permits"]
                    if p["status"] == status and (kind is None or p["type"] == kind))

    def expect(self, mutate) -> None:
        self.assertIn("PROV-SAFETY", rules(run(mutate)))

    def test_some_permits_are_in_force_at_every_hour_of_a_day(self) -> None:
        def end_the_round_the_clock_one(doc: dict) -> None:
            next(p for p in doc["provisional_safety"]["permits"] if p["id"] == "ptw-025").update(valid_hours=12)

        self.expect(end_the_round_the_clock_one)

    def test_work_in_the_dark_is_lit(self) -> None:
        def unlit(doc: dict) -> None:
            next(p for p in doc["provisional_safety"]["permits"] if p["id"] == "ptw-040")["controls"].remove("ct-light")

        self.expect(unlit)

    def test_an_active_permit_is_valid_today(self) -> None:
        self.expect(lambda d: self.permit(d, "active").update(start_day=-9, valid_hours=10))

    def test_a_requested_permit_has_no_issuer(self) -> None:
        self.expect(lambda d: self.permit(d, "requested").update(issued_by="u-salma"))

    def test_only_the_contractors_safety_officer_issues(self) -> None:
        self.expect(lambda d: self.permit(d, "active").update(issued_by="u-salma"))

    def test_the_talks_of_a_day_stay_within_the_people_on_site(self) -> None:
        self.expect(lambda d: d["provisional_safety"]["toolbox_talks"][0].update(attendees=60))

    def test_a_refusal_gives_its_reason(self) -> None:
        self.expect(lambda d: self.permit(d, "rejected").update(note=None))

    def test_a_confined_space_has_a_standby(self) -> None:
        self.expect(lambda d: self.permit(d, "active", "confined_space").update(team=[{"role": "entrant", "trade": "plumber", "count": 2}]))

    def test_no_incident_is_older_than_the_last_lost_time_injury(self) -> None:
        self.expect(lambda d: d["provisional_safety"]["incidents"][0].update(day=-400))

    def test_an_incident_with_open_actions_is_not_closed(self) -> None:
        self.expect(lambda d: d["provisional_safety"]["incidents"][-1].update(status="closed"))


SYSTEMS = "provisional_systems"


def registered(doc: dict) -> dict:
    """The first specified submission that the submittal register also holds."""
    numbers = {s["number"] for s in doc["submittals"]}
    return next(sub for system in doc[SYSTEMS] for sub in system["submissions"] if sub["number"] in numbers)


class NamedProductTests(unittest.TestCase):
    def test_a_maker_is_on_a_vendor_list_of_the_systems(self) -> None:
        self.assertTrue(has(run(lambda d: d["provisional_material_samples"]["samples"][0].update(manufacturer="Nobody Works")), "PROV-PRODUCTS", "Nobody Works"))

    def test_a_section_belongs_to_the_index_of_the_systems(self) -> None:
        self.assertTrue(has(run(lambda d: d["provisional_material_samples"]["samples"][0].update(spec_section="99 00 00")), "PROV-PRODUCTS", "99 00"))


class SpecifiedSystemTests(unittest.TestCase):
    def assert_finding(self, fragment: str, mutate) -> None:
        self.assertTrue(has(run(mutate), "PROV-SYSTEMS", fragment), fragment)

    def test_a_submission_agrees_with_the_register(self) -> None:
        self.assert_finding("in the register", lambda d: registered(d)["revisions"][-1].update(submitted_day=-2000, review_due_day=-1986))
        self.assert_finding("in the register", lambda d: registered(d).update(title="Another title"))

    def test_every_submittal_and_drawing_a_system_names_is_in_the_register(self) -> None:
        self.assert_finding("not in the register", lambda d: d["submittals"].remove(next(s for s in d["submittals"] if s["number"] == registered(d)["number"])))
        self.assert_finding("does not exist", lambda d: d[SYSTEMS][0]["links"]["drawings"].append("MEP-XX-999"))

    def test_the_review_happens_in_order(self) -> None:
        rev = lambda d: d[SYSTEMS][0]["submissions"][0]["revisions"][0]
        self.assert_finding("before the submission", lambda d: rev(d).update(reviewed_day=rev(d)["submitted_day"] - 1))
        self.assert_finding("does not fit", lambda d: rev(d).update(review_code="A"))
        self.assert_finding("go together", lambda d: rev(d).update(stamped_day=None))
        self.assert_finding("earlier revision", lambda d: d[SYSTEMS][0]["submissions"][0]["revisions"][1].update(submitted_day=-500))

    def test_clauses_links_and_engineer_resolve(self) -> None:
        self.assert_finding("does not have", lambda d: d[SYSTEMS][0]["submissions"][0]["revisions"][0]["values"][0].update(clause="9.9"))
        self.assert_finding("does not exist", lambda d: d[SYSTEMS][0]["links"]["rfis"].append("rfi-999"))
        self.assert_finding("reviewing company", lambda d: d[SYSTEMS][0].update(engineer="u-faris"))
        self.assert_finding("used twice", lambda d: d[SYSTEMS][0]["requirements"][1].update(clause="2.1"))

    def test_the_stages_come_before_the_work(self) -> None:
        self.assert_finding("before the tender", lambda d: d["provisional_stages"]["design"]["packages"][0].update(approved_day=0))
        self.assert_finding("tender period", lambda d: d["provisional_stages"]["tender"]["clarifications"][0].update(asked_day=0))

    def test_the_plant_figures_follow_the_facts_of_the_tower(self) -> None:
        data = {}
        run(data.update)
        systems = {s["id"]: s for s in data[SYSTEMS]}

        def asked(system: str, unit: str) -> list:
            return [r["value"] for r in systems[system]["requirements"] if r.get("unit") == unit]

        self.assertEqual(asked("sys-transformers", "kVA"), [1000])
        self.assertEqual(asked("sys-generator", "kVA"), [350])
        self.assertIn(1600, asked("sys-mdb", "A"))
        self.assertEqual(asked("sys-chillers", "units") + asked("sys-chillers", "kW"), [2, 240])
        self.assertEqual(asked("sys-chilled-water", "°C"), [6, 12])
        self.assertEqual(asked("sys-fire-pumps", "L/s") + asked("sys-fire-pumps", "kW"), [47, 75, 2.2])
        self.assertIn(9.5, asked("sys-fire-pumps", "bar"))


if __name__ == "__main__":
    unittest.main()
