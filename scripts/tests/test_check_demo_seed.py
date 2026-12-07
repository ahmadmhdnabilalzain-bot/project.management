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
        for host, persona in (("gc-ironbark", "u-faris"), ("nsc-sentinel-vision", "u-lucia"), ("dom-meadowlark-ceilings", "u-karim")):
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

    def test_party_rejects_a_role_not_allowed_for_the_type(self) -> None:
        found = run(lambda d: by_id(d, "personas", "u-lucia").update(role="project_manager"))
        self.assertTrue(any(f.rule == "PARTY" and "project_manager" in f.message for f in found))

    def test_party_rejects_a_persona_on_a_record_only_company(self) -> None:
        found = run(lambda d: by_id(d, "personas", "u-lucia").update(company="auth-building-control", role="inspector"))
        self.assertIn("PARTY", rules(found))

    def test_party_rejects_a_user_company_with_one_persona(self) -> None:
        found = run(lambda d: by_id(d, "personas", "u-karim").update(company="mep-palmcool"))
        self.assertTrue(any(f.rule == "PARTY" and "personas" in f.message for f in found))

    def test_party_rejects_a_user_company_with_too_many_personas(self) -> None:
        def mutate(d):
            for i in range(3):
                d["personas"].append({"id": f"u-extra{i}", "company": "dev-cedar-plateau", "role": "project_director",
                                      "name": f"Extra Person {chr(65 + i)}", "email": f"extra{i}@cedarplateau.example.com"})
        self.assertTrue(any(f.rule == "PARTY" and "needs 2 to 4" in f.message for f in run(mutate)))

    def test_party_rejects_an_access_mode_that_contradicts_the_catalogue(self) -> None:
        found = run(lambda d: by_id(d, "companies", "bank-desert-pearl").update(access_mode="user"))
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
            {"developer", "pmc", "cost_consultant", "escrow_bank", "lead_consultant", "mep_consultant", "design_subconsultant",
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
        found = run(lambda d: by_id(d, "rfis", "rfi-001").update(response_due_day=3))
        self.assertTrue(any(f.rule == "STORY" and "overdue" in f.message for f in found))

    def test_story_requires_an_upcoming_meeting_and_issued_minutes(self) -> None:
        found = run(lambda d: by_id(d, "meetings", "mtg-015").update(status="held", held_day=-1, scheduled_day=-1, minutes_status="draft"))
        self.assertIn("STORY", rules(found))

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


class VariationTests(unittest.TestCase):
    def test_there_are_two_variations_and_a_deviation(self) -> None:
        self.assertEqual(2, len(DOC[VAR]["variations"]))
        self.assertEqual(1, len(DOC[VAR]["deviations"]))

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
                    prov_item(d, VAR, "variations", "var-001").update(delay_responsible=r, neutral_cause=None)
                self.assertEqual([], [f for f in run(other) if f.rule == "SCHEMA"])

    def test_a_neutral_delay_names_its_neutral_cause(self) -> None:
        found = run(lambda d: prov_item(d, VAR, "variations", "var-001").update(neutral_cause=None))
        self.assertTrue(has(found, "PROV-VARIATION", "neutral_cause"))
        found = run(lambda d: prov(d, VAR, "eot_claims")[0].update(neutral_cause="other"))
        self.assertTrue(has(found, "PROV-VARIATION", "agree on who is responsible"))
        found = run(lambda d: prov(d, VAR, "eot_claims")[0].update(neutral_cause="flood"))
        self.assertIn("SCHEMA", rules(found))

    def test_only_a_delay_variation_names_a_responsible_party(self) -> None:
        found = run(lambda d: prov_item(d, VAR, "variations", "var-002").update(delay_responsible="owner"))
        self.assertTrue(has(found, "PROV-VARIATION", "delay_responsible"))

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
        self.assertTrue(has(found, "PROV-ASSISTANT", "VAR-FC-002"))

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


if __name__ == "__main__":
    unittest.main()
