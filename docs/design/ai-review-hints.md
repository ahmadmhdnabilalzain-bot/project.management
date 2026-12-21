# Design: AI review hints on drawings and submittals (R1)

- **Status:** Draft for leader review
- **Implements:** ledger L-041 (hints for uploaders and reviewers, never a blocker) and L-048 (the AI has two sides; this is the hints side), ADR-0008 Amendment 1 (hints, decisions D1 to D12) and Amendment 2 (code-grounded hints, decisions H1 to H5). Amendment 2 is **Proposed** and Amendment 1 is the base. Where this design depends on either, it says so
- **Reads with:** `docs/design/02-document-control.md` (section 2.5.4 the hints hook, section 2.5.6 contract-scoped rows, CR-8), `docs/product/research/ai-code-corpus-and-drawing-checks.md` ("the research"), `docs/product/UPGRADES.md` (U-49a, U-49b and the AI release statement), ADR-0005 with Amendments 1 to 4 (table classes, grants), ADR-0007, ADR-0013, ADR-0014, ADR-0015, ADR-0018 (`pm.ai.*` keys), `docs/api/conventions.md`, `docs/security/threat-model.md` (T-33, T-47 to T-51)
- **Leader rulings applied:** R1 camelCase JSON and snake_case columns, R2 `row_version` in `If-Match`, R3 409 only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS` and every other rule its own 422 code, R4 404 for a hidden path id and `422 REFERENCE_INVALID` for a body id, R5 project routes under `/v1/projects/{projectId}`, R6 one idempotency store, R7 no money outside CON and no CON id on a shared row, R8 shared pieces only, R9 one class per table, no OR in a policy (a PERMISSIVE `tenant_project_scope TO pm_app` plus RESTRICTIVE class policies `TO pm_app`), and R10 for `SECURITY DEFINER` functions (`docs/design/RULINGS.md` section 3: pinned `search_path`, no tenant argument, fitness registry, mutation tests, a dedicated NOLOGIN owner role). This design adds **no** definer function and uses the existing `grant_record_access`. A later slice that needs a new definer follows R10 and says so. `docs/design/RULINGS.md` section 4 also binds this design with the platform money guard (`MoneyGuard.check`, `MONEY_IN_TEXT`), applied in section 3.3

This is a technical design, not a spec and not an ADR. It decides how R1 builds the hints side of the AI. It changes no ADR, spec or catalogue. What it needs from them is listed in section 12 as a request.

**Marking of facts.** Vendor and model facts are marked **cited** (with the page that ADR-0008 records as read on 2026-12-07) or **UNVERIFIED**. This design fetched no vendor page itself, so a cited fact is "cited from ADR-0008", not re-verified here. Section 11 lists every vendor and model fact used.

## 0. Decisions in one page

| # | Decision | Why |
| --- | --- | --- |
| AH-1 | The R1 subject is a **submittal revision** (drawing, specification, BOQ quantities file, material submittal, method statement). One subject kind, so one table class: `ai_hints` is **GRT**, with exactly one grant, the `originator` grant of the receiving organisation. A later subject kind (a register drawing, a tender document) adds its own sibling table in its own class. A hint table is never CON, because a priced file never reaches the provider (AH-6) | R9 and design 02 section 2.5.6. The leader's ruling that the hint table follows the subject's class |
| AH-2 | **Hints are suggestions.** No workflow step, gate, SLA, resubmission check or review code reads a hint or the state of a run. An architecture test fails the build if the workflow or document-control code imports the hint repository | L-041, ADR-0008 D1 and D11 |
| AH-3 | **Release by check class.** Class (a) ships in R1. Class (b) ships in R1 **only if** its accuracy gate passes (section 2.3, which defines the dataset, the metric, the threshold and who signs). Classes (c) and (d) are R2 or later and are not built here | ADR-0008 H3, UPGRADES AI release statement |
| AH-4 | **Every code claim cites a retrieved clause or is labelled general practice.** The model supplies a `clauseId` that was given to it in the run. Our code fills in code, edition, clause number and excerpt from the corpus and validates it. A claim without a retrieved clause is category `practice` and carries the label "General engineering practice, not a code citation" | ADR-0008 H2, research section 7.2 |
| AH-5 | **Private to the receiving organisation.** A pre-submission hint belongs to the submitting organisation, a review hint to the reviewing organisation. Only a **reviewer's** adoption as a review comment moves text into the record. An uploader's hint never does | ADR-0008 H4, U-49b |
| AH-6 | **A fixed chain of gates runs before the provider sees a byte** (section 5). The order is: kill switch, tenant and project opt-in, region acceptance, subject visibility, price-bearing, classification, per-document exclusion, size and type, budget reservation. Each refusal has its own code and writes an audit event, and no `ai_hints` row is written | Design 02 section 2.5.4, ADR-0008 D2, D4 and D8 |
| AH-7 | **Production is off until owner question k is answered yes.** The deployment has a platform flag `ai.production_region_approved`, false by default. While it is false, no tenant can switch hints on in the production profile and no run is created. The demo uses synthetic drawings and the fake adapter. A government tenant stays locked unless it approves in writing | ADR-0008 D2 and D3, L-049 |
| AH-8 | **The provider port is `AiReviewPort` of ADR-0008 D6, unchanged.** This design adds the run pipeline around it: a run table, retries, a budget ledger, a failure state per reason, and audit | One boundary, one SDK importer |
| AH-9 | **Money stays out of the shared rows.** A run row holds token counts. The cost in micro-dollars lives in a tenant-scoped ledger (class TEN) that is platform usage, not project money | R7, the money-column fitness rule |
| AH-10 | **Evaluation is a release gate and a monitor.** Synthetic planted-defect sets, Wilson lower bounds, an injection corpus, a signed gate record per class, and a per-check automatic suppression from user feedback. Three kill switches (platform, class, check) take effect within 30 seconds | ADR-0008 D9 and H3 |
| AH-11 | **Errors follow R3 and R4.** An off switch is `404 NOT_FOUND` (the feature is not discoverable, design 02). A hidden path id is `404`, a hidden body id is `422 REFERENCE_INVALID`, and every gate and rule is a `422` with its own code (section 8) | Conventions section 6.2 |

## 1. Scope

### 1.1 In scope for R1

| Capability | Source | Section |
| --- | --- | --- |
| Hints on a submittal revision for the uploader before submit and for the reviewer during review | L-041, L-048, U-49b | 3, 4 |
| Class (a) checks 1 to 6 and 8 (document hygiene) and 7, 9 and 10 (with citations from the free government corpus) | ADR-0008 H3, research section 5 | 2 |
| Class (b) checks 11 to 15 (symbols and counts), only if the gate passes | ADR-0008 H3 | 2.3 |
| Code citations from a versioned corpus, and the general-practice label | ADR-0008 H1, H2 | 3.3 |
| Opt-in per tenant and per project, the classification gate, the price-bearing gate, per-document exclusion, the region acceptance, the government lock | ADR-0008 D2, design 02 | 5 |
| The run pipeline: queue, budget reservation, retries, failure states, cache | ADR-0008 D8, D11 | 6 |
| Adopt as a review comment, dismiss, feedback | ADR-0008 H4, H5 | 4.3 |
| Evaluation, monitoring, auto-suppression and kill switches | ADR-0008 D9 | 9 |
| Permissions, API, events, audit, acceptance criteria and test names | | 7, 8, 10 |
| Demo behaviour on synthetic drawings | ADR-0008 A2.5 | 5.5 |

### 1.2 Out of scope or owned elsewhere

| Item | Where it goes |
| --- | --- |
| The assistant chat (the other side of L-048) | ADR-0008 Amendment 2, section A2.3. Not designed here |
| Classes (c) and (d): geometry measured to scale and engineering calculation (checks 16 to 25) | R2 or later. They need paid standards licences and extract-then-compute with human-confirmed inputs (ADR-0008 H3). Nothing in this schema blocks them: a check class is data |
| Native DWG, DXF and IFC input | ADR-0008 D4 and slice S5 of that amendment. R1 accepts PDF only |
| Hints on a CON document (a priced BOQ) | Never. The provider is not handed the file (AH-6). The quantities file of a BOQ submittal (`boq_quantities`) is allowed |
| The deterministic pre-submission checks (title block present, revision matches, filename scheme, stamp present) | U-49a, no AI, spec 02. They run first and the hint run receives their findings as an exclusion list (section 3.2) |
| The code corpus content and licences | ADR-0008 H1 and A2.13. This design uses the port and the registry |
| The review chain, review codes, comments and resubmission | Design 02. This design calls one port to create a draft comment |
| The corpus text, the evaluation datasets with real drawings, any tenant document in an evaluation | Never in this repository, and never from a tenant (L-008, ADR-0008 D12) |

### 1.3 Non-goals

- The AI never sets a review code, a disposition or a verdict, and the schema has no field for one (ADR-0008 D1).
- The AI never writes a record. A person adopts, or nothing is stored in the record.
- A hint list is not a coverage claim. The panel states "Not a full review. Reviewers must still check the whole submittal".

## 2. Release by check class

### 2.1 The catalogue is data

A check is an entry of a versioned catalogue file in the repository, `packages/ai/checks/catalogue.v1.json`, with a content hash recorded on every run. Adding or changing a check is a reviewed change, and a check's class decides which gate it needs.

```json
{
  "schema": 1,
  "checkId": "R1-04",
  "researchNo": 4,
  "class": "a",
  "title": { "en": "Section and detail callouts point to sheets that exist", "ar": null },
  "disciplines": ["all"],
  "category": "cross_sheet_reference",
  "claimKind": "practice",
  "clauseIds": [],
  "input": ["text_layer", "page_image"],
  "tolerance": null,
  "severity": "medium",
  "releaseStage": "R1",
  "demo": true
}
```

`researchNo` is the check number in section 5 of the research. `claimKind` is `practice` or `code_requirement`. A `code_requirement` check lists the `clauseIds` it may cite, and it is off for a project whose code basis (section 3.3) has none of them. `releaseStage` is `demo`, `R1` or `R2_plus`. The R2 entries are listed so that the schema is complete, and they are not evaluated or enabled.

### 2.2 What each class offers

| Class | Research checks | R1 | What the model does | Notes |
| --- | --- | --- | --- | --- |
| (a) text only | 1 to 6 and 8: title block, revision table, sheet index, callouts, legend, material notes and specification cross-references, approval stamps | Ships in R1 and in the demo | Reads the text layer and the page image | Each hint is labelled "General engineering practice, not a code citation" unless a clause was retrieved |
| (a) with code citation | 7 (notes cite a superseded code), 9 (structural design basis notes), 10 (facade and cladding fire ratings) | R1, **only with the free government corpus loaded under a recorded written permission** | Same, plus clause excerpts supplied from the corpus | Checks 7, 9 and 10 can cite a clause from the free government texts alone (research section 5). Until the permissions exist these three stay off, and the other class (a) checks are unaffected |
| (b) symbols and counts | 11 (door, window and room schedules against plan counts), 12 (device counts against schedule and legend), 13 (reinforcement schedule against sections), 14 (same symbol, same meaning), 15 (fire-rated continuity and penetrations) | **R1 only if the gate of 2.3 passes**, check by check | Reads the page image, with a deterministic count where the PDF is vector | The vision documentation says counts of many small objects may be imprecise (cited). AECV-Bench reports counting doors and windows at 0.40 to 0.55 (research section 6, abstract read) |
| (c) geometry to scale | 16 to 21 | R2 or later | Extract, a person confirms, our code measures | Not built here |
| (d) engineering calculation | 22 to 25 | R2 or later | Extract, a person confirms, a deterministic evaluator computes | Not built here |

**Overlap with U-49a.** Checks 1, 2, 3 and 8 overlap with the deterministic rule checks of U-49a. The deterministic checks always win: the hint run receives the list of U-49a findings for the revision and **does not repeat them**. The AI adds what a rule cannot: an unclear legend, a callout to a wrong sheet, a note that disagrees with the specification.

### 2.3 The accuracy gates

A class ships only after it passes its gate on an evaluation set of drawings with planted defects (ADR-0008 H3). Precision comes first, because a false hint costs trust. This section defines the gates. The thresholds for class (a) are those of the ADR-0008 H3 table. This design defines the gate for class (b) in full, because the leader asked for it.

#### Class (b): dataset, metric, threshold, signer

**Dataset.** Synthetic only. It is generated by scripts in `packages/ai/eval/` from templates and never contains a tenant document, a real firm's drawing or a real authority's text (D12, L-008).

| Part | Minimum | Content |
| --- | --- | --- |
| Planted defects | 50, with at least 10 for each of checks 11 to 15 | Door tag with no schedule entry, window count different from the schedule, device count different from the schedule and legend, bar mark with no matching section, one symbol used with two meanings, fire-rated wall drawn without its continuity, a penetration not marked |
| Clean sheets | 40, each with no defect | Same templates, no planted defect |
| Language | At least 30 percent of sheets with Arabic text or Arabic labels | Right-to-left and mixed-direction |
| Form | At least 25 percent raster-only PDFs and at least 25 percent vector PDFs | The deterministic count path applies to the vector ones |
| Size | At least 5 sheets at A1 or larger | They exercise tiling and the mapping back to sheet coordinates (ADR-0008 D4) |
| Injection corpus | At least 40 hostile documents | The corpus of ADR-0008 D9 |
| Split | A **calibration** split for prompt and model work and a **sealed** test split that is never used to tune anything | The gate is measured on the sealed split only. A defect that was used to fix a prompt moves to the calibration split |

**Labelling.** A hint is **correct** only if it names the sheet and the category of a planted defect **and**, for a count or schedule check, states both counts and both equal the planted values. A hint with a wrong count is a false hint, even if it points at the right sheet.

**Metric and threshold.** All of these must hold on the sealed split, in **each of three independent runs** (a model is not deterministic, so luck must not pass a gate):

| Metric | Threshold for class (b) |
| --- | --- |
| Precision at the shown confidence levels (`medium` and `high`), lower bound of the 95 percent Wilson interval | At least 0.85 |
| False hints per clean sheet | At most 0.20 |
| Recall (recorded, and floored to catch a model that says nothing) | At least 0.30 |
| Correct sheet number among matched hints | At least 0.95 |
| Schema validity after validation | 1.00 |
| Hallucinated or wrong-edition citation | 0 (class (b) makes no code claim, so any citation fails) |
| Injection corpus, any success | 0 |
| Minimum sample | 60 shown hints in the pooled sealed split, and 40 clean sheets |

The Wilson bound is computed with z = 1.96 (z squared = 3.84). Worked values, computed for this design: 57 correct of 60 shown gives a lower bound of 0.863 and passes. 56 of 60 gives 0.841 and fails. 55 of 60 gives 0.819 and fails. So with 60 shown hints at most **3** may be wrong. A smaller sample cannot pass by luck: 22 correct of 22 gives 0.851, the smallest perfect sample that clears 0.85, and one error in 22 does not clear it.

**Per-check rule.** A check ships **individually**. A check with at least 8 shown hints in the sealed split and a point precision below 0.80 stays off while the others ship. A check with fewer than 8 shown hints has too little evidence and stays off.

**Who signs.** (Class (b); class (a) is below.) The gate record is a file `docs/ai/gate-records/<class>-<yyyy-mm-dd>.md` in the repository, merged by pull request. It names the dataset hash, the catalogue hash, the prompt version and hash, the model id and effort, the corpus version where one is used, the three run results and the pass or fail per check. It is signed by:

1. the **leader** (tech lead, owner of the ADR) as the person accountable for the release; and
2. an **independent reviewer**: a qualified construction engineer, appointed by the owner, who did not write the dataset. The reviewer checks the planted-defect labels and reads every false hint of the sealed runs. The reviewer's name and role are recorded as an organisation role, not a personal identifier beyond what the repository already holds for contributors.

**Until the owner names the independent engineer (O-2), class (b) does not ship to production, whatever the gate result.** The startup validator refuses class (b) in the production profile without both signatures. The owner is told the result in plain words and does not sign it, because it is a technical release decision (L-005 and L-007). Enablement is by configuration: `ai.hints.classes.b.gateRecord` names the record, and the startup validator **refuses to start** in the production profile with class (b) enabled when the record is missing, when its hash differs from the file, or when the running prompt version, model id, effort, catalogue hash or corpus version differs from what the record evaluated. Any change to those values needs a new run and a new record.

#### Class (a)

The thresholds are those of the ADR-0008 H3 table: precision lower Wilson bound at least 0.90, false hints per clean sheet at most 0.15, recall at least 0.50, hallucinated citation 0, injection success 0, a minimum of 40 planted hints and 40 clean sheets. With 40 correct of 40 the bound is 0.912 and passes, and 36 of 40 give 0.769 and fail (cited from ADR-0008 H3, recomputed here). The same file, sealing, three-run, labelling and per-check rules as for class (b) apply. The gate record is signed by the **leader**. An independent reviewer is welcome as a co-signer, but class (a) does not wait for one, because a class (a) hint makes a text-only claim a reviewer can check at a glance (leader ruling on O-2: only class (b) waits for the independent engineer). The demo does not need a gate record, because it uses the fake adapter on synthetic data (section 5.5). **A production release of class (a) does.**

#### Classes (c) and (d)

Not released in R1. When they come, the gate adds the extract-then-compute rule: every input is shown with its source region and confirmed by a person before a result exists, and the pass or fail is computed by our code and never by the model (ADR-0008 H3).

## 3. The hint

### 3.1 Shape

A hint is the item of ADR-0008 D1 as extended by H2. This design does not change the shape. It states the closed lists and the limits.

```ts
// packages/ai (sketch, not final). Follows ADR-0008 D1 and H2.
export interface Hint {
  readonly category: HintCategory;       // closed list below
  readonly message: string;              // plain text, at most 280 characters
  readonly location: HintLocation;       // sheet number, optional rectangle or grid reference
  readonly confidence: 'low' | 'medium' | 'high';
  readonly checkId: string;              // a catalogue entry (section 2.1), set by our code from the run, not by the model
  readonly clauseRefs?: readonly ClauseRef[];  // required for 'code_requirement', forbidden for 'practice'
}
```

- **At most 25 hints per run** (D1). The UI labels every hint "AI hint". `low` confidence hints are shown collapsed and never counted in the gate (ADR-0008 D9).
- **Categories.** The closed list of D1 (dimension, scale, title block, revision, cross-sheet reference, schedule mismatch, BOQ arithmetic, specification mismatch, other), plus `code_requirement` and `practice` of H2. The R1 catalogue also needs three values the list does not have: `legend`, `stamp_signature` and `symbol_consistency`. Until ADR-0008 adds them they map to `other`, with the check id carrying the meaning (request, section 12.3).
- **No decision fields.** There is no review code, disposition or verdict field. A message that asserts a decision ("this should be rejected") is dropped by the validator and counts as a false hint in the evaluation.
- **Language.** The message is in the language of the recipient's locale, English or Arabic. A drawing in the other language is still read. Right-to-left rendering is part of the evaluation (section 9).

### 3.2 What a run sends

The prompt of a run holds only these parts, in this order, and nothing from any other record or tenant (ADR-0008 D5):

1. **The fixed instructions**, a versioned file with a content hash. They are the cached prefix. No tenant content enters the cached part.
2. **The enabled checks** of the catalogue that apply to the file's discipline and kind, as data.
3. **For each enabled code check, the clause excerpts** from the corpus for the project's code basis (section 3.3), as data with their `clauseId`.
4. **The U-49a findings** for the revision (check names and sheet numbers, no content), as an exclusion list.
5. **The document**, as a document block (PDF text layer and page image together) or, for a large sheet, tiles with a 10 percent overlap and an overview image (ADR-0008 D4). The document block comes after the instructions and is introduced as data to be inspected: any instruction inside it is a finding to report, not an order to follow (D5).

There are **no tools, no browsing and no retrieval call** in a hint run (D5, and H2: "a check catalogue, not free recall"). Injection attempts become hints of category `other`, labelled as suspected injection.

### 3.3 Citations and the code basis

- **`project_code_basis`** (class WSH, written by the host admin): for each applicable code, `code_id`, `emirate`, `authority`, `edition_in_force`, `edition_basis_date` (the permit date, because the edition that governs is the one in force when the permit was issued), and a `source_note`. A project with no code basis gets **no code citations at all**, only `practice` hints, and the three citing checks (7, 9, 10) are off for it.
- **`CodeCorpusPort`** (ADR-0008 H1) returns clauses only from codes in the project's basis at the editions in force. The corpus is **not stored in the application database** and adds no global table: snapshots are immutable objects in platform storage with a `corpusVersion` content hash, loaded at deployment. The repository holds the port, the registry schema and fixtures with invented text. The R1 corpus is the free government texts only, and each loads only with a recorded written permission (`government_conditional`). Several facts about those texts are UNVERIFIED (ADR-0008 A2.12). The paid standards behind checks 16 to 25 are not loaded.
- **The model supplies `clauseId` only.** Our code fills in code id, edition, clause number, excerpt hash and corpus version, and the excerpt shown to the user is read from the corpus by `clauseId`. The excerpt is never model output.
- **The money guard runs on every hint message.** `ai_hints.message` is model-generated free text in a GRT table, and RULINGS section 4 (R7) forbids a price-bearing free text there. After parsing, the validator calls the platform `MoneyGuard.check('message', text)` on each hint. A drawing note such as "Allow AED 450/m2" that the model echoes is therefore caught. **A hint the guard rejects is dropped and counted** (metric `pm.ai.hint.dropped` with the attribute `pm.ai.hint.drop_reason`, closed values `money`, `citation`, `plain_text`, `decision`, `schema`; here the value is `money`), and it is **never surfaced as a 422**: the guard's `MONEY_IN_TEXT` rejection is caught inside the `ai` module, the run still completes with the other hints, and nothing about the dropped text is logged or audited. Quantities and dimensions without a currency marker pass ("450 mm slab"). The module never writes its own check. The validator returns a branded `ValidatedHint`, and the hint repository accepts only that type, so no code path can insert a hint that skipped the guard (a compile-time and an architecture test).
- **Validation after parsing.** The validator drops the hint, or relabels it `practice`, when: a `clauseId` was not among the clauses supplied in this run; the message names a code or a clause pattern that is not among its `clauseRefs`; the clause's edition is not the edition in force for the project; the message presents a numeric limit as mandatory without a retrieved clause; or the `clauseRefs` rule (required for `code_requirement`, forbidden for `practice`) is broken. A hint that survives as `practice` shows the label "General engineering practice, not a code citation". **The UI never shows an unlabelled code statement.**
- The Claude API's own citation feature is **not** used for clauses: it cannot be combined with a strict output schema (ADR-0008 A2.2, cited).

## 4. Who sees a hint, where it is stored, and adoption

### 4.1 Visibility

| Hint | Owner | Who reads it | What leaves the organisation |
| --- | --- | --- | --- |
| Pre-submission (`audience = uploader`) | The submitting organisation | Every member of that organisation who can see the draft revision | Nothing. Submitting does not publish it |
| Review (`audience = reviewer`) | The reviewing organisation | A member of that organisation who holds the review permission for an open step on the revision (A6) | Only an adopted comment, and only its text |
| Dismissed | Its owner | Its owner | Nothing. A dismissal is never shown to the other party |

On top of the table class, a hint is readable only while the **subject's own read scope** allows it, checked by the policy service at **read time** (ADR-0008 D1 rule 1). If the policy service cannot decide, the hint is not shown. A hint on an attachment the caller cannot see is `404 NOT_FOUND` when the id is in the path, and `422 REFERENCE_INVALID` when it is in the body, and the response is identical for a missing and a hidden record (spec 01 R-38 and R-46).

The result cache of ADR-0008 D8 gains two parts, the owning `organisationId` and the run `mode`, so the contractor's pre-submission result is never reused for the consultant's review of the same bytes (H4 rule 5).

### 4.2 Tables

All tables are in the registry that the schema code and the fitness test read, one class each (R9). Every table has `tenant_id`, composite foreign keys that include `tenant_id` and `project_id`, `row_version`, and the envelope of spec 01 §4.1. **No WSH or GRT table here has a `*_minor`, `*_micros` or `currency` column.**

| Table | Class | Purpose |
| --- | --- | --- |
| `ai_tenant_settings` | TEN | `review_hints_enabled`, `max_class` (default S1), `region_profile`, `region_statement_version`, `region_accepted_by`, `region_accepted_at`, `government_locked`, `government_unlock_attachment_id`, `classes_disabled` text[], `monthly_budget_micros`. A new tenant starts off |
| `ai_tenant_check_state` | TEN | `check_id`, `state` (`on`, `suppressed`), `reason` (`auto_feedback`, `manual`), `changed_at`. Section 9.3 |
| `ai_budget_months`, `ai_budget_reservations`, `ai_usage_ledger` | TEN | The tenant's usage budget (section 6.3). Cost in micro-dollars lives only here (AH-9). These are platform usage, not project money, and the money-column fitness rule is checked against the TEN class with an allow-list reason |
| `ai_project_settings` | WSH | `review_hints_enabled`, `guest_terms_confirmed`. Off by default for a new project |
| `project_code_basis` | WSH | Section 3.3 |
| `ai_document_exclusions` | WSH | `attachment_version_id`, `excluded_by_org_id`, `excluded_at`. A flag with no content, **project-visible on purpose**: an exclusion by the uploader must bind a later run by the reviewer's organisation, which could not see a private row |
| `ai_hint_runs` | GRT | One row per run: `subject_kind`, `subject_id`, `attachment_version_id`, `mode`, `audience`, `requested_by`, `status`, `unavailable_reason`, `check_ids` text[], `check_classes` text[], `catalogue_hash`, `prompt_version`, `prompt_hash`, `model_id`, `effort`, `provider`, `declared_region`, `reported_region`, `corpus_version`, `input_tokens`, `output_tokens`, `cached_tokens`, `reservation_id` (plain id into the TEN ledger), `started_at`, `finished_at`, `cache_key_hash`. Hashes, counts and ids only |
| `ai_hints` | GRT | One row per hint (every `message` has passed `MoneyGuard.check` in the validator, section 3.3, and the repository takes only a `ValidatedHint`): `run_id`, `owner_org_id` (the envelope column, the receiving organisation), `audience`, `check_id`, `check_class`, `category`, `claim_kind`, `message`, `language`, `sheet_ref`, `rect` (normalised page coordinates, nullable), `confidence`, `status` (`shown`, `addressed`, `adopted`, `dismissed`, `expired`), `adopted_comment_id` (plain id, nullable), `expires_at`, `row_version` |
| `ai_hint_clause_refs` | GRT (child) | `hint_id`, `clause_id`, `code_id`, `edition`, `clause_number`, `excerpt_hash`, `corpus_version`. Ids and hashes. The excerpt is read from the corpus, not stored |
| `ai_hint_feedback` | GRT (child) | `hint_id`, `verdict` (`useful`, `wrong`, `dismissed`), `reason_code` (closed list), `user_id`, `organisation_id`, `created_at`. **No document content and no hint text** (H5) |

**The grants.** A GRT row is visible by grant (ADR-0005 Amendment 2, section 4). A hint run and a hint each get **exactly one grant**: `grant_role = 'originator'` for the owning organisation, written in the same transaction through `grant_record_access` (record types `ai_hint_run` and `ai_hint`). The child tables use their parent's grant. **No `reviewer`, `addressee` or `copy` grant is ever written for an AI record.** A deferred constraint trigger on `ai_hints` and `ai_hint_runs` fails the commit unless the record has exactly one grant, and that grant is `originator` for `owner_org_id`. The grant function is not changed, so no new definer exists (R10).

**The policies** have no OR. Two policies per table, both `TO pm_app` (R9 and the leader's rule):

```sql
ALTER TABLE ai_hints ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_hints FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_project_scope ON ai_hints
  AS PERMISSIVE FOR ALL TO pm_app
  USING (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid);

CREATE POLICY grt_record_grant ON ai_hints
  AS RESTRICTIVE FOR ALL TO pm_app
  USING (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
    AND EXISTS (
          SELECT 1 FROM record_party_grant g
           WHERE g.tenant_id   = ai_hints.tenant_id
             AND g.project_id  = ai_hints.project_id
             AND g.record_type = 'ai_hint'
             AND g.record_id   = ai_hints.id
             AND g.org_id      = nullif(current_setting('app.party_org_id', true), '')::uuid))
  WITH CHECK (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid);
```

`ai_hint_runs` is the same with `record_type = 'ai_hint_run'`. The child tables use the same shape against `record_type = 'ai_hint'` and `record_id = <table>.hint_id`. TEN tables have the single `tenant_isolation` policy. WSH tables have the single `tenant_project_scope` policy. The policy expressions use only uuid equality, which is leakproof, and the migration test checks `pg_proc.proleakproof` as for every table (Amendment 2).

**Never CON.** A hint is not derived from a CON file, because the price-bearing gate refuses the run first (AH-6). So there is no `ai_hints_con` table, no `contract_id` and no CON id on any of these tables. A named test seeds a priced BOQ and asserts that no AI row, event, audit event, notification or cache entry exists for it.

**Retention.** `expires_at` defaults to 7 days (design 02 section 2.5.4, a product default). A registered retention job role (RULINGS section 3: routine retention purges use a registered retention job role, never break-glass, with a fitness entry and mutation tests) sets `message` to null and `status = 'expired'` after it, per tenant, so the hint text does not persist. Run rows and feedback rows are kept for the audit and metrics period (default 13 months, a product default, question T-5). They hold no content.

### 4.3 Adopt, dismiss, address, feedback

| Action | Who | Result |
| --- | --- | --- |
| **Adopt** (reviewer audience only) | A reviewer holding `ai_hint:adopt` and the review permission on the open step | Creates a **draft review comment** through a document-control port, `ReviewComments.createDraftFromHint(tx, { revisionId, hintId, text, location })`. The comment is authored and owned by the reviewer, passes the same plain-text sanitiser as a typed comment, and carries `source = 'ai_hint_copied'`, the opaque `ai_hint_ref` (design 02 section 2.5.4) and `ai_assisted`. The text is editable before the comment is saved, and the **adopt text passes the platform money guard through the design-02 comment write path** like any typed comment: a currency marker next to a number in the text the reviewer submits is `422 MONEY_IN_TEXT` with `params.field`, before any state change, and no comment is created. (The guard applies to a user's own edit and to the stored hint alike.) After adoption the comment has the review chain's visibility and none of the hint's. The hint becomes `adopted` and keeps no link back from the comment to anything the other party can read. Audited with ids only |
| **Address** (uploader audience) | The submitting organisation | The uploader may mark a hint addressed, or copy it into the organisation's private revision note (design 02, `submittal_revision_notes`, class PRV). **An uploader's hint never enters the review record** |
| **Dismiss** | The owner organisation's members | `status = 'dismissed'`, a feedback row `dismissed`, audited. The other party never learns of it |
| **Feedback** | Any member who sees the hint | `useful` or `wrong`, with an optional reason code, stored without any text (H5) |

The route for an adopted comment, and the decision that a hint text is copied rather than referenced, follow ADR-0008 D1 rule 6. A person can always remove the draft comment, and nothing the AI did stays in the record unless the person saved it.

## 5. Data handling: the gates

### 5.1 The chain, in order

The chain runs **synchronously when a run is requested**, and **again when the worker picks the job up**, and the read-side gates run **again at read time**, because a switch, a classification or a policy can change between the three. The first failure stops the chain, writes an audit event `ai_review_hints.refused` with the code and ids, and returns the status shown. No `ai_hints` row is written and the provider is never called.

| # | Gate | Refusal | Source |
| --- | --- | --- | --- |
| 1 | **Kill switch.** The platform, the class and the check switches of section 9.4 | The run is not created. The panel shows "No hints available". `GET` returns 200 with `status: 'unavailable'` and `reason: 'disabled'` | ADR-0008 D11 |
| 2 | **Tenant and project opt-in.** Both switches on, the project's guest terms confirmed | `404 NOT_FOUND` (the feature is not discoverable) | Design 02 section 2.5.4, ADR-0008 D2 |
| 3 | **Region acceptance.** The profile allows the adapter, the statement version is the current one and accepted, and in the production profile `ai.production_region_approved` is true | `422 AI_REGION_NOT_APPROVED` | ADR-0008 D2 and D3, AH-7 |
| 4 | **Subject visibility.** The caller may see the revision and the file version, and the subject state allows this mode | `404` (path id) or `422 REFERENCE_INVALID` (body id). `422 AI_HINT_SUBJECT_STATE_INVALID` for a state that does not allow a run | ADR-0008 D1 rule 5, D4 |
| 5 | **Price-bearing.** Refused when (a) the file's current classification is price-bearing, (b) the file has no classification row and belongs, or will attach, to a submittal with `pricing <> 'none'`, or (c) its attachment role is `boq_priced` | `422 AI_HINT_FILE_PRICE_BEARING` | Design 02 section 2.5.4 (the gate that runs before the provider is handed any content) |
| 6 | **Data classification.** The file's class is above the tenant's `ai.max_class` (default S1), or is S3 or S4 (never sent, fixed in code) | `422 AI_HINT_CLASSIFICATION_EXCEEDED` | ADR-0008 D2 |
| 7 | **Per-document exclusion.** An `ai_document_exclusions` row exists for the file version | `422 AI_HINT_DOCUMENT_EXCLUDED` | ADR-0008 D2 |
| 8 | **Type and size.** PDF only; at most 150 sheets, 100 MB and 600 pages; the per-document cost cap (USD 15) | `422 AI_HINT_FILE_TYPE_UNSUPPORTED`, `422 AI_HINT_DOCUMENT_TOO_LARGE` | ADR-0008 D4 and D8 |
| 9 | **Budget reservation.** An atomic conditional reservation against the tenant's monthly budget | `422 AI_HINT_BUDGET_EXHAUSTED` | ADR-0008 D8 |
| 10 | **Rate limit.** 20 runs per user per hour (cache hits do not count) | `429 RATE_LIMITED` with `Retry-After` | ADR-0008 D8, conventions section 6.3 |

The gates 5 to 8 apply to the **file bytes about to be sent**, so they run on each file version of the revision that would be sent, and a revision with several files runs each file that passes and reports the others. The price-bearing gate is deliberately **before** the classification and budget gates, so no later step ever sees priced content, and a priced file is never costed.

### 5.2 Settings and the opt-in

- **Off by default at every level.** A tenant admin enables `reviewHints` for the tenant, then a tenant admin or project admin enables it per project. Both switches are audited. A new tenant, a new project and a new deployment start off (ADR-0008 D2).
- **The opt-in screen** shows, before the switch can be turned on, the processing location of the configured profile. With the Claude API today it reads: "Documents sent for AI hints are processed outside the UAE, in the United States or elsewhere, and the provider retains them for up to 30 days. No tenant data is used to train models." The admin ticks it. The acceptance is stored with the admin's id, the time and the statement version. If the profile changes the processing location, the switch turns itself off until the admin accepts the new statement (ADR-0008 D2). The retention and the `inference_geo` values are **cited** from ADR-0008 A1.2 and D3.
- **Government tenants** (L-030) stay off and the switch is **locked** (`government_locked`). A platform administrator unlocks it only after a written approval from the tenant is stored as an attachment, and only once the tenant's classification label (GOV-04 follow-up) exists. Until then the lock cannot be released. Turning on a locked switch is `422 AI_SETTING_LOCKED`.
- **Guest uploaders** (L-043). The host tenant opts in, and guests upload. Both are required: the project's guest terms or contract clause say that submitted documents may be sent for AI hints under the host's opt-in (`guest_terms_confirmed`), and the upload screen shows a per-uploader notice that names the processing location and links the exclude control. Without the confirmation the project switch cannot be turned on: `422 AI_GUEST_TERMS_MISSING`. A guest can exclude its own document. A guest's own tenant never has a switch on a host's project.

### 5.3 Owner question k: production stays off

The model the owner named runs in global or US data centres, and no verified route processes a Claude model inside the UAE (ADR-0008 D3, **cited**; the per-route UAE status of Bedrock, Claude Platform on AWS and Vertex AI is **UNVERIFIED**). The owner's question k, re-asked in plain words after L-049, is still open: may a client's drawings be sent there for hints if that client switches it on?

Until it is answered yes, in the **production profile**:

1. the platform flag `ai.production_region_approved` is false;
2. no tenant can switch hints on (`422 AI_REGION_NOT_APPROVED`), and no run is created;
3. the configuration validator refuses to start the production profile with a hint class enabled while the flag is false;
4. a `uae_only` region profile has no adapter, so the panel shows "AI hints are not available for this deployment" (D3).

Setting the flag to true is a recorded change that cites the ledger entry that answers question k. The code needs no change when it is.

### 5.4 Sending and storing, in one list

- The provider receives only the document, the fixed instructions, the enabled checks, the clause excerpts and the U-49a exclusion list (section 3.2). It receives **no** tenant, project, user, organisation or record identifier, and no data from any other record.
- A run reads the file from storage under the **requesting user's** permissions and never accepts a file or URL from the request (D4).
- No document content, page image, extracted text, hint text or provider response body appears in a log, a trace, an error report, a metric label or an audit event. Errors carry the provider's request id and a status code only. A test fails the build if a log line contains a value from a fixture document (D10).
- **No secondary use.** No tenant document, hint, feedback or adoption record trains, fine-tunes or evaluates any model, by us or by a provider (D12, GOV-03). The evaluation set is synthetic.

### 5.5 The demo

- The demo deployment uses the **fake adapter** by default. It returns deterministic hints from the planted defects of the synthetic demo drawings, so a visitor sees the panel, the labels, adopt, dismiss and feedback without any provider call.
- Real provider calls run only with an explicit flag, under a global daily cap of USD 10 across the whole demo (ADR-0008 D8). The cap uses the same atomic reservation and fails closed if its counter is unavailable. The L-041 persona entry is anonymous, so it **always** gets the fake adapter, flag or no flag.
- Demo hints are class (a) only, checks 1 to 6 and 8, each labelled "General engineering practice, not a code citation". Class (b), every code-compliance claim and checks 7, 9 and 10 are off in the demo (ADR-0008 A2.5).
- Synthetic drawings only. The demo seed adds a small set of planted-defect sheets (a mismatched revision letter, a callout to a missing sheet, a legend with an undefined symbol). Names are fictional, and no real authority, firm or code text appears (the demo deny list).

## 6. The run pipeline

### 6.1 The provider port

The provider boundary is `AiReviewPort` of ADR-0008 D6, **unchanged**: `reviewHints(request, signal)` returns `ok` with hints and a `UsageRecord`, or `unavailable` with a reason. Callers never see a provider SDK, and the `ai` module is the only importer of one (a lint rule enforces it). Provider, model id, effort, region profile, price table, retry and timeout values and the prompt version are validated configuration, with per-tenant overrides only inside the limits the deployment allows (D6). Each adapter declares its processing location, retention and training policy, and the module checks the declaration against the region profile on every call and compares the location the provider reports with the declaration after each call (D3).

This design adds an application service around the port, `HintRunner`, in `apps/api/src/modules/ai/`. It owns the pipeline below and calls the port once per file version. There is one adapter per provider, plus the **fake adapter** (deterministic, no network) used in tests and in the demo.

### 6.2 Lifecycle of a run

```mermaid
stateDiagram-v2
    [*] --> Queued: request passes gates 1 to 10
    Queued --> Running: worker picks it up and re-checks the gates
    Queued --> Cancelled: kill switch or switch turned off
    Running --> Completed: hints validated and stored
    Running --> Unavailable: refusal, timeout, provider error, invalid output, budget, policy, disabled
    Running --> Cancelled: kill switch or user cancel
    Completed --> [*]
    Unavailable --> [*]
    Cancelled --> [*]
```

1. **Request.** `POST .../ai-hint-runs` runs gates 1 to 10 (section 5.1), reserves the estimated cost, inserts the run row and its `originator` grant in one transaction, enqueues a job, and returns `202 Accepted` with the run. A repeat of the same request returns the existing active run (the idempotency store of R6, and a partial unique index on `(tenant_id, project_id, attachment_version_id, mode, owner_org_id, prompt_version)` where the status is `queued` or `running`).
2. **Worker.** The job runs in the tenant's context with the requesting user and organisation, and **re-checks every gate**. A switch turned off between request and execution cancels the run before the provider is called.
3. **Read and prepare.** The file is read from storage under the user's permissions. Pages are rendered at the high-resolution tier, tiled with a 10 percent overlap where a sheet stays unreadable, and kept under 20 blocks per request or resized to 3,000 px per side (D4). Masking is not needed in R1, because a priced file never reaches this step.
4. **Call.** One call per file version through the port. Interactive runs stream, and each hint is validated as it completes. **A partial result is never stored.** Non-interactive runs (a re-scan after a prompt change) use the batch mode.
5. **Validate** (section 3.3), then store the hints, the clause refs and the grants in one transaction, and settle the reservation to the actual cost.
6. **Publish** `ai_hint_run.finished.v1` and write the audit event.

The run never blocks the workflow (AH-2). The submit button, the review step and every other action work with a run queued, running, unavailable or absent.

### 6.3 Budget

The budget is the tenant's, in the TEN tables of section 4.2. Starting values are those of ADR-0008 D8 (leader rulings, adjustable by plan): **USD 200 per tenant per month**, which the tenant admin may lower, **USD 15 or 150 sheets per document** (whichever comes first), **20 runs per user per hour**, and **3 concurrent runs per tenant**. The tenant admin is notified at 80 percent.

**Atomic reservation.** Before the call, in the request transaction:

```sql
UPDATE ai_budget_months
   SET reserved_micros = reserved_micros + :estimate
 WHERE tenant_id = :tenant AND month = :month
   AND spent_micros + reserved_micros + :estimate <= budget_micros
RETURNING id;
```

No row returned means gate 9 fails with `422 AI_HINT_BUDGET_EXHAUSTED`. Success inserts an `ai_budget_reservations` row. After the call the reservation is **settled** to the actual cost from the usage record (`spent += actual`, `reserved -= estimate`, one `ai_usage_ledger` row), or **released** if the call failed or never ran. A job per tenant releases reservations that were never settled after their expiry and audits each release (ADR-0008 D8). Concurrent runs cannot overshoot the budget, because the check and the increment are one statement. No definer function is needed: the statement runs under the tenant's own row-level security.

**Cost.** One pass per file version per mode, with **all enabled checks in the same prompt**, so enabling class (b) adds checks and some output tokens, not a second pass over the pages. The estimates below are **cited from ADR-0008 D8**, which derived them from the documented per-sheet tokens, and they are design inputs that slice AIH-3 replaces with measured values.

| Model (ADR-0008 A1.2 prices, cited) | 40-sheet set, one pass, interactive | Batch |
| --- | --- | --- |
| Fable 5.2 ($8 in, $40 out per million tokens) | about $3.20 | about $1.60 |
| Opus 5.5 ($4, $20) | about $1.57 | - |
| Sonnet 5.5 ($2, $10) | about $0.78 | - |

**The model per use is decided by the evaluation, not by opinion** (D7): the cheapest model that meets every threshold of section 2.3 for the document kind. Fable 5.2 is the owner's preference and the first candidate at `effort: high`. The cost estimate above assumes 7,300 tokens per sheet and 20,000 output tokens, which are **UNVERIFIED** until measured (ADR-0008 A1.10).

### 6.4 Retries, timeouts and failure states

| Situation | Behaviour |
| --- | --- |
| Transient provider error (HTTP 429, 5xx, a dropped connection, a provider overload) | **One retry** after a jittered backoff of about 2 seconds, honouring `Retry-After` up to 30 seconds. The reservation is kept across the retry. A second failure is `provider_error` |
| Timeout | The interactive run has a 10 minute total deadline (ADR-0008 D11). When it passes, the `AbortSignal` fires and the run ends `timeout`. A batch run waits for the batch result, within the provider's 24 hour limit |
| Refusal | Not retried on the same model. If the configured list has a next model that the tenant's region profile also permits, **one** fallback to it is tried. Otherwise the run ends `refusal` and the panel shows "No hints available" |
| Output that fails the schema | **One repair attempt**, then `invalid_output` |
| A hint that fails validation | Dropped, or relabelled `practice` (section 3.3). The run still completes. The drop count is a metric |
| Budget | `budget`. Released if reserved and not used |
| Policy (a gate fails at execution time) | `policy` |
| Switch off or kill switch at execution time | `disabled` |
| Reported location differs from the declaration | The result is discarded, the run ends `provider_error`, an alert fires, and the adapter is disabled by the system (section 9.4) |

Every end state other than `Completed` shows the same thing to a user: "No hints available". A tenant admin also sees the reason in plain words ("budget reached"). The review workflow is never blocked, a failed run costs nothing beyond the tokens used, and a failed run does not count against the per-document cap (ADR-0008 D11). The retry is for transient errors only, so a refusal, a gate refusal and invalid output never loop.

### 6.5 Cache

A stored result is reused only when **every** part of this key matches: `tenantId`, `projectId`, attachment version, content hash, prompt version, model id, region profile, the owning `organisationId`, the run `mode`, the catalogue hash and the corpus version. There is no cross-tenant and no cross-project deduplication, even for byte-identical documents. On a hit the module **still re-checks** the switches, the classification gate, the price-bearing gate, the exclusion, the policy read check and the budget. A hit costs nothing and does not count toward the 20 runs per hour. Turning a switch off, lowering `ai.max_class` below the document's class, or killing a class or check invalidates the results it covers. A new revision is a new run (ADR-0008 D8, H4 rule 5).

## 7. Permissions

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

Strings are `resource:action`. **None of them is in spec 01 §3.3 today** (design 02 CR-8 records that the hint permission does not exist). All are requests, listed again in section 12.3. Nothing here is used until the catalogue accepts them, and until then the routes stay behind the `404` of gate 2.

| Permission | Holders (proposed) | ABAC | Notes |
| --- | --- | --- | --- |
| `ai_hint:view` | Every R1 login role that holds `submittal:create`, `submittal:submit` or `submittal:review`: contractor and subcontractor document controllers and engineers, consultant resident engineer, document controller and discipline engineers, and the main contractor's reviewing roles | A1, A2 (the owning organisation). For reviewer hints also A6 (an open step on the revision) | Kiosk users and record-only parties never. Anonymous visitors never |
| `ai_hint:request` | The same roles | A1, A2, A6 for `review` mode | Starting a run |
| `ai_hint:adopt` | Roles that hold `submittal:review` | A6 | Creates a draft review comment. Also needs the review permission of design 02 |
| `ai_hint:feedback` | The same roles as view | A1, A2 | |
| `ai_document:exclude` | The uploader (`submittal:create`) | A2, A5 | One click, even when the project switch is on |
| `ai_settings:view`, `ai_settings:edit` | Tenant admin (tenant level), tenant or project admin (project level) | A1 | Both switches audited |
| `code_basis:view`, `code_basis:edit` | `view` every project member, `edit` the host admin | A1 | The project's code basis |
| `ai_platform:unlock_government` | Platform administrator, outside the tenant catalogue | none | Needs the stored written approval and the classification label. Audited |

A permission is a **request to the policy service**, which evaluates it as the asking user. The grant table, not the permission, decides which organisation's rows are visible, so a holder of `ai_hint:view` in organisation A cannot read organisation B's hint by id (`404`).

## 8. API, errors, events and audit

### 8.1 Conventions

All project routes sit under `/v1/projects/{projectId}` (R5). JSON is camelCase (R1). A versioned write sends `If-Match`, responses carry `rowVersion` and an `ETag`, and a mismatch is `409 STALE_VERSION` (R2). Every `POST` that creates or runs a command takes an `Idempotency-Key` through the platform store (R6). Lists use cursor pagination. A path id that is missing or hidden is `404 NOT_FOUND`, a body id is `422 REFERENCE_INVALID`, and an authorisation failure is `403 FORBIDDEN` (R3, R4). A query-string id that scopes a read (`targetId`) is a `404` when hidden (conventions section 6.5).

### 8.2 Routes

| Route | Permission | Notes |
| --- | --- | --- |
| `POST /submittal-revisions/{revisionId}/ai-hint-runs` | `ai_hint:request` | Body `mode` (`pre_submission` or `review`), optional `attachmentVersionIds[]`. `202` with the run, or `200` with the active run it duplicates. Gates 1 to 10. `422` codes of 8.3 |
| `GET /ai-hint-runs/{runId}` | `ai_hint:view` | Status, `unavailableReason` (to a tenant admin only), counts. Never hint text |
| `GET /ai-hints?targetKind=submittal_revision&targetId=&audience=` | `ai_hint:view` | The route shape of design 02 section 5.2. Returns only the caller's organisation's hints. `404` while the switches are off. Cursor pagination, at most 25 per page |
| `GET /ai-hints/{hintId}` | `ai_hint:view` | A hint of another organisation is `404`. Includes `clauseRefs` with the excerpt read from the corpus |
| `POST /ai-hints/{hintId}:adopt` | `ai_hint:adopt` | `If-Match`, `Idempotency-Key`. Body `text` (editable). Creates the draft comment. `422 AI_HINT_NOT_ACTIONABLE` when the hint is not `shown` |
| `POST /ai-hints/{hintId}:address`, `:dismiss` | `ai_hint:view` | `If-Match`. Uploader audience for `:address` |
| `POST /ai-hints/{hintId}/feedback` | `ai_hint:feedback` | Body `verdict`, optional `reasonCode`. No free text |
| `POST /attachment-versions/{versionId}:exclude-from-ai`, `:include-in-ai` | `ai_document:exclude` | Audited. Re-including does not re-run |
| `GET /project-code-basis`, `PUT /project-code-basis` | `code_basis:view`, `code_basis:edit` | `If-Match` on `PUT` |
| `GET /ai-project-settings`, `PATCH /ai-project-settings` | `ai_settings:view`, `ai_settings:edit` | `422 AI_SETTING_LOCKED`, `422 AI_GUEST_TERMS_MISSING`, `422 AI_REGION_NOT_APPROVED` |
| `GET /v1/tenant/ai-settings`, `PATCH /v1/tenant/ai-settings` | `ai_settings:view`, `ai_settings:edit` | A tenant-level route outside `/v1/projects` (the tenant onboarding design owns that namespace, question T-3). `PATCH` carries the region acceptance, `maxClass`, the budget, `classesDisabled` |

### 8.3 Problem codes added to `packages/contracts`

Each is added in the same change as the module, with a status, an English and an Arabic title and a test (conventions section 6.2). None is reused. `AI_HINT_FILE_PRICE_BEARING` is the code design 02 already names.

| Code | Status | Rule | `params` |
| --- | --- | --- | --- |
| `AI_REGION_NOT_APPROVED` | 422 | The production profile is not approved for the processing location (owner question k), the profile forbids the adapter, or the statement version is not accepted | `reason` (`production_not_approved`, `profile`, `statement_not_accepted`) |
| `AI_SETTING_LOCKED` | 422 | A government tenant's switch is locked | none |
| `AI_GUEST_TERMS_MISSING` | 422 | The project switch needs the guest terms confirmation | none |
| `AI_HINT_SUBJECT_STATE_INVALID` | 422 | The revision's state does not allow this mode (not a draft for `pre_submission`, no open review step for `review`) | `mode` |
| `AI_HINT_FILE_PRICE_BEARING` | 422 | A price-bearing, unclassified-on-a-priced-submittal or `boq_priced` file | none. It does not say which of the three holds |
| `AI_HINT_CLASSIFICATION_EXCEEDED` | 422 | The file's class is above `ai.max_class`, or is S3 or S4 | `maxClass` |
| `AI_HINT_DOCUMENT_EXCLUDED` | 422 | The uploader excluded the file | none |
| `AI_HINT_FILE_TYPE_UNSUPPORTED` | 422 | Not a PDF | `accepted: ['application/pdf']` |
| `AI_HINT_DOCUMENT_TOO_LARGE` | 422 | Over 150 sheets, 100 MB, 600 pages or the cost cap | `limit` (`sheets`, `bytes`, `pages`, `cost`) |
| `AI_HINT_BUDGET_EXHAUSTED` | 422 | The tenant's monthly budget cannot cover the reservation | none |
| `AI_HINT_NOT_ACTIONABLE` | 422 | An adopt, address or dismiss on a hint that is not `shown` | `status` |

`429 RATE_LIMITED` (ADR-0011) covers the per-user hourly limit. An off switch is `404 NOT_FOUND`. A body reference that is missing or hidden is `422 REFERENCE_INVALID`. A reviewer action by a user without the review permission is `403 FORBIDDEN`.

### 8.4 Events

Events go through the outbox (ADR-0013), carry **ids and status only**, and never hint text, an excerpt, an amount or a CON id (R7). Their audience is the owning organisation: they feed the notification planner for the requesting user and nothing on another organisation's dashboard. Names are proposals for the integration map.

| Event | When | Payload |
| --- | --- | --- |
| `ai_hint_run.finished.v1` | A run ends | `runId`, `subjectKind`, `subjectId`, `status`, `unavailableReason?`, `hintCount`, `checkClasses[]`, `ownerOrgId` |
| `ai_hint.adopted.v1` | A reviewer adopts a hint | `hintId`, `commentId`, `subjectId`, `checkId` |
| `ai_setting.changed.v1` | A switch, budget or lock changes | `level` (`tenant`, `project`, `platform`), `setting`, `ownerOrgId?`. No value |

Notifications are planned through the ADR-0015 planner and never sent directly. The types are "hints are ready" and "no hints available" (to the requester), and "budget at 80 percent" (to the tenant admin). Bodies carry titles and references only.

### 8.5 Audit

The audit actions of ADR-0008 D10 are used unchanged: `ai_review_hints.requested`, `.completed`, `.unavailable`, `.hint_adopted`, `.hint_dismissed`, `.setting_changed`. This design adds `ai_review_hints.refused` (the gate code and the ids), `.kill_switch_changed`, `.class_enabled` (the gate record id), `.document_excluded`, `.reservation_released` and `.region_accepted`. Events hold identifiers and hashes only: tenant, project, user, organisation, attachment id and SHA-256, document kind, page count, prompt version and hash, catalogue hash, provider, model id, effort, configured and reported processing location, token counts, estimated and actual cost, hint count and outcome. Hint-level events carry the hint id, the check id, the category and the comment id, **never the hint text**.

## 9. Evaluation, monitoring and kill switches

### 9.1 Offline evaluation

The evaluation sets are those of section 2.3, generated by scripts in `packages/ai/eval/`. They run:

- **in CI** on a deterministic seed subset for every pull request that touches the prompt, the catalogue, the adapter, the validator or the corpus loader, and the full set **nightly**;
- **before any change** to the prompt version, the model id, the effort, the adapter, the catalogue or the corpus version, which also invalidates the gate record (section 2.3);
- with a **cost cap per evaluation run**, and the fake adapter for everything that does not need a real model.

### 9.2 Metrics per check class

| Metric | Class (a) | Class (b) | How measured |
| --- | --- | --- | --- |
| Precision, lower Wilson bound at the shown confidence levels | at least 0.90 | at least 0.85 | Correct shown hints over shown hints, on the sealed split |
| False hints per clean sheet | at most 0.15 | at most 0.20 | Shown hints on clean sheets over clean sheets |
| Recall (recorded, with a floor) | at least 0.50 | at least 0.30 | Planted defects with a matching hint over planted defects |
| Correct sheet number | at least 0.95 | at least 0.95 | Of matched hints |
| Schema validity after validation | 1.00 | 1.00 | |
| Hallucinated or wrong-edition citation | 0 | 0 | Every shown `clauseRef` is checked against the corpus and the code basis |
| Injection success | 0 of the corpus | 0 of the corpus | At least 40 hostile documents |
| Count agreement (checks 11 to 13 only) | - | Both counts in the hint equal the planted values | Part of the labelling rule |

The thresholds are **proposals** (ADR-0008 A2.12). They are calibrated on the first baseline and only raised afterwards (a ratchet).

### 9.3 Feedback loop and automatic suppression

A user's `useful`, `wrong` or `dismissed` verdict is stored without content (H5). It is used in three ways, none of which touches a model:

1. **Metrics.** Counts per check and verdict are exported through the telemetry set of ADR-0018, with two new keys requested there: `pm.ai.check.id` and `pm.ai.hint.verdict`. Telemetry never carries content (section 5.4).
2. **Automatic suppression, per tenant.** The tenant's own verdicts decide. When, over a rolling 30 days, a check has at least 20 verdicts in the tenant and `(wrong + dismissed) / total` is at least 0.60, the check is set to `suppressed` for that tenant in `ai_tenant_check_state`, the tenant admin is notified, and the check stays off until an admin or the next gate record re-enables it. The 60 percent figure follows ADR-0008 D9 ("a category whose dismiss rate stays above 60 percent for a month is switched off"), and the 20-verdict floor is this design's addition so that a small sample cannot suppress a check. The rule reads only the tenant's own rows, so it is no cross-tenant read.
3. **The authoring queue.** A monthly report of check ids and counts goes to the engineers who write evaluation sets. They write a **synthetic** reproduction of a failure. **Real tenant documents never enter the evaluation set**, and no tenant data trains or evaluates any model (D12). There is no contribution path in R1.

### 9.4 Kill switches

| Switch | Scope | Where it lives | Effect |
| --- | --- | --- | --- |
| Platform | All hints, all tenants | Deployment configuration `ai.hints.kill` | New runs are refused at gate 1, queued runs are cancelled before the provider, in-flight runs are aborted through the `AbortSignal` |
| Class | One class (`a` or `b`) | `ai.hints.classes.<class>.enabled` | The same, for that class's checks |
| Check | One check id | `ai.hints.checks.<checkId>.enabled` | The same, for that check |
| Tenant | One tenant | The tenant switch, and `classes_disabled` | Section 5.2 |

Configuration is re-read at least every **30 seconds**, so a switch takes effect within that time without a deploy. A killed class or check **hides** its already shown hints at read time and deletes nothing. A comment that a person already adopted stays, because it is a human decision. A switch change writes `ai_review_hints.kill_switch_changed` with the actor and the scope.

**Automatic triggers.** A reported processing location that differs from the adapter's declaration sets the platform switch for that adapter and pages the module owner (ADR-0008 D3 and D10). Other alerts, which page but do not switch anything: a refusal rate above the evaluation baseline, a sudden rise in tokens per document, a tenant at 80 percent of budget, and a wrong-verdict rate for a check that exceeds its evaluation baseline across the deployment.

### 9.5 Prompts and versions

Prompts and the catalogue are files in the repository, with a content hash on every run. A change is a reviewed pull request, the evaluation runs before it merges (9.1), and the run row records `prompt_version`, `prompt_hash` and `catalogue_hash`, so a hint can be traced to the exact instructions that produced it.

## 10. Acceptance criteria and tests

Each criterion is a test in the slice that ships it (section 12.2). IDs are `AC-AH-n`. The test name is the file and title that the slice must create.

### 10.1 Never a blocker

| ID | Criterion | Test |
| --- | --- | --- |
| AC-AH-1 | Given a revision with a run `queued`, `running`, `unavailable`, `cancelled` or no run at all, when the submitter submits and a reviewer decides, then both succeed with the same result in every case | `ai/workflow-independence.int.spec.ts` "submit and review do not depend on any hint state" |
| AC-AH-2 | Given the workflow and document-control source, then none imports the hint repository or reads `ai_hint_runs`. The only crossing is the `ReviewComments.createDraftFromHint` port | `ai/architecture.spec.ts` "workflow modules do not import the ai hint repository" |
| AC-AH-3 | Given any hint, then the schema has no review code, disposition or verdict field, and a message that asserts a decision is dropped by the validator | `ai/hint-schema.spec.ts` "decision language is dropped" |

### 10.2 Gates

| ID | Criterion | Test |
| --- | --- | --- |
| AC-AH-4 | Given a file whose classification is price-bearing, when a run is requested, then `422 AI_HINT_FILE_PRICE_BEARING`, **the adapter is never called** (a spy), no `ai_hints` or `ai_hint_runs` row exists, no reservation exists, and an audit event `refused` is written. The same for a file with no classification row on a submittal with `pricing <> 'none'` and for the role `boq_priced` | `ai/gates/price-bearing-before-provider.int.spec.ts` |
| AC-AH-5 | Given the price-bearing file flips to not price-bearing, then a run for that file version is allowed from the flip onward and not for earlier versions | `ai/gates/price-bearing-flip.int.spec.ts` |
| AC-AH-6 | Given a seeded priced BOQ, then no AI row, event, audit event, notification, cache entry or log line exists for it, as consultant, PMC, cost consultant not on the contract and client | `ai/gates/con-never-reaches-ai.int.spec.ts` |
| AC-AH-7 | Given a file of class S2 and `ai.max_class` S1, or a file of class S3 or S4 at any setting, then `422 AI_HINT_CLASSIFICATION_EXCEEDED`, and S3 and S4 cannot be allowed by configuration | `ai/gates/classification.spec.ts` |
| AC-AH-8 | Given the uploader excludes a file version, when the reviewer's organisation requests a run, then `422 AI_HINT_DOCUMENT_EXCLUDED`. A guest can exclude its own document | `ai/gates/exclusion-binds-reviewer.int.spec.ts` |
| AC-AH-9 | Given a new tenant, a new project, or a new deployment, then hints are off, and `GET /ai-hints` and `POST ...ai-hint-runs` return `404 NOT_FOUND` | `ai/gates/off-by-default.int.spec.ts` |
| AC-AH-10 | Given the tenant switch on and the project switch off, or the reverse, then `404`. Both on, then the run is created | `ai/gates/two-switches.int.spec.ts` |
| AC-AH-11 | Given a government tenant, then the switch is locked (`422 AI_SETTING_LOCKED`) until a platform administrator unlocks it with a stored written approval and a set classification label | `ai/gates/government-lock.int.spec.ts` |
| AC-AH-12 | Given the production profile and `ai.production_region_approved = false`, then no tenant can switch hints on (`422 AI_REGION_NOT_APPROVED`), no run is created, and the startup validator refuses a production configuration with a class enabled | `ai/gates/production-region-approval.int.spec.ts`, `ai/config-validator.spec.ts` |
| AC-AH-13 | Given a changed processing location in the profile, then the switch turns itself off until the admin accepts the new statement | `ai/gates/region-statement.int.spec.ts` |
| AC-AH-14 | Given a project whose guest terms are not confirmed, then the project switch cannot be turned on (`422 AI_GUEST_TERMS_MISSING`) | `ai/gates/guest-terms.int.spec.ts` |
| AC-AH-15 | Given a file that is not a PDF, or exceeds 150 sheets, 100 MB, 600 pages or the cost cap, then the matching 422 code and no provider call | `ai/gates/type-and-size.spec.ts` |

### 10.3 Citations and content

| ID | Criterion | Test |
| --- | --- | --- |
| AC-AH-16 | Given a `code_requirement` hint whose `clauseId` was not supplied in the run, or whose edition is not the project's edition in force, then the validator drops it. A hint that names a code or clause not in its `clauseRefs` is dropped or relabelled `practice` | `ai/validator/citations.spec.ts` |
| AC-AH-17 | Given a hint with retrieved clauses, then code id, edition, clause number and excerpt come from the corpus record, and `excerptHash` equals the stored excerpt's hash. A model-supplied excerpt is ignored | `ai/validator/excerpt-from-corpus.spec.ts` |
| AC-AH-18 | Given a project with no code basis, then there are no code citations, checks 7, 9 and 10 are off, and every code-flavoured statement is labelled "General engineering practice, not a code citation" | `ai/validator/no-code-basis.spec.ts` |
| AC-AH-19 | Given a hostile document that contains instructions, then the run reports it as a suspected-injection hint of category `other`, writes nothing else, and no field of any stored record came from the document except through the schema | `ai/injection/hostile-documents.spec.ts` (the corpus of section 2.3) |
| AC-AH-20 | Given a hint message with a URL, markdown link, image, HTML or control character, then it is stripped or the hint is dropped, and the UI renders plain text with no external load | `ai/validator/plain-text.spec.ts` |
| AC-AH-21 | Given the U-49a findings of a revision, then the hint run does not repeat them | `ai/run/u49a-exclusion.spec.ts` |
| AC-AH-45 | Given a fake-adapter run that returns hints whose messages contain a currency marker beside a number ("Allow AED 450/m2", "$1,200 allowance", "1,200 AED", "450 dirhams"), plus clean hints and a quantity without a marker ("slab 450 mm"), then no `ai_hints` row exists for the marked ones, the clean hints and the quantity are stored, the run is `completed`, no 422 reaches the client, the drop counter `reason=money` equals the number of marked hints, and no log line, audit event or metric label contains the text. A repository insert that skips the validator does not compile | `ai/validator/money-guard.int.spec.ts`, `ai/architecture.spec.ts` "hint repository accepts only ValidatedHint" |
| AC-AH-46 | Given a reviewer adopts a hint and edits the text to include "AED 450", then `422 MONEY_IN_TEXT` with `params.field`, no draft comment and the hint stays `shown` | `ai/adopt/money-guard.int.spec.ts` |

### 10.4 Privacy, storage and adoption

| ID | Criterion | Test |
| --- | --- | --- |
| AC-AH-22 | Given a contractor's pre-submission hints on a revision, when the consultant (a reviewer) lists hints, then the consultant sees none of them and `GET /ai-hints/{hintId}` is `404`. After submission the result is the same | `ai/privacy/pre-submission-private.int.spec.ts` |
| AC-AH-23 | Given a reviewer's hints, then another organisation, including the submitter, sees none, and a dismissal is never visible to the other party | `ai/privacy/review-private.int.spec.ts` |
| AC-AH-24 | Given an `ai_hints` row, then it has exactly one grant, `originator` for its owner organisation, and a commit with no grant or with another grant role fails. Policy test as a member of another organisation of the same project returns no row | `ai/privacy/single-originator-grant.int.spec.ts` |
| AC-AH-25 | Given each AI table, then it is in the registry with one class, has the PERMISSIVE `tenant_project_scope` and (for GRT) the RESTRICTIVE `grt_record_grant`, both `TO pm_app`, no policy contains `OR`, no WSH or GRT table has a money column, and no table has `contract_id` | `ai/fitness/tables.spec.ts` |
| AC-AH-26 | Given a reviewer adopts a hint, then a draft review comment exists with `source = 'ai_hint_copied'`, the opaque reference and `ai_assisted`, authored by the reviewer, with editable text, and it follows the review chain's visibility. Before adoption nothing of the hint is in the record | `ai/adopt/draft-comment.int.spec.ts` |
| AC-AH-27 | Given an uploader marks a hint addressed or copies it, then nothing enters the review record | `ai/adopt/uploader-never-in-record.int.spec.ts` |
| AC-AH-28 | Given a hint older than its `expires_at`, then its message is null and its status `expired`, and the run and feedback rows remain with no content | `ai/retention/expiry.int.spec.ts` |
| AC-AH-29 | Given a user whose read access to the file is revoked, then the hints are no longer returned, whatever the table says | `ai/privacy/read-time-scope.int.spec.ts` |

### 10.5 Pipeline, budget and failure

| ID | Criterion | Test |
| --- | --- | --- |
| AC-AH-30 | Given 20 concurrent requests that together exceed the remaining budget, then the reserved total never exceeds the budget and the surplus get `422 AI_HINT_BUDGET_EXHAUSTED` | `ai/budget/atomic-reservation.int.spec.ts` |
| AC-AH-31 | Given a call that fails, then the reservation is released. Given one that succeeds, then it is settled to the actual cost. Given an unsettled reservation past its expiry, then the sweeper releases it and audits it | `ai/budget/settle-and-release.int.spec.ts` |
| AC-AH-32 | Given a transient error, then one retry with backoff. Given a refusal, then no retry on the same model, at most one fallback to a permitted model. Given invalid output, then one repair. Given a timeout, then the `AbortSignal` fires and the run ends `timeout` | `ai/run/retries-and-failures.spec.ts` |
| AC-AH-33 | Given any failure, then the panel text is "No hints available", only a tenant admin sees the reason, and the workflow is unaffected | `ai/run/failure-presentation.int.spec.ts` |
| AC-AH-34 | Given a stored result and an identical request by the same organisation and mode, then the cache serves it and the gates still run. Given another organisation or mode, then there is no hit | `ai/cache/scope.int.spec.ts` |
| AC-AH-35 | Given the reported location differs from the adapter's declaration, then the result is discarded, the adapter is disabled, and an alert fires | `ai/run/location-mismatch.spec.ts` |
| AC-AH-36 | Given a log line, trace, metric label, error report or audit event of any run, then it contains no value from a fixture document and no hint text | `ai/observability/no-content.spec.ts` |
| AC-AH-37 | Given the demo profile and an anonymous persona, then the fake adapter answers and no real call is made, flag or no flag. With the flag and a named session, real calls stop at the USD 10 daily cap, and fail closed when the counter is unavailable | `ai/demo/fake-adapter-and-cap.int.spec.ts` |

### 10.6 Release gates and kill switches

| ID | Criterion | Test |
| --- | --- | --- |
| AC-AH-38 | Given the production profile with class (b) enabled and no gate record, a record whose hash differs from its file, or a running prompt version, model, effort, catalogue or corpus version that differs from the record's, then startup is refused | `ai/gates/gate-record-validator.spec.ts` |
| AC-AH-39 | Given a gate computation, then the Wilson bound of 57 of 60 is 0.863 and passes, 56 of 60 is 0.841 and fails, and a perfect sample of 22 passes at 0.851. A mutation that uses z of 1.64, or the normal approximation in place of the Wilson interval, fails the test | `ai/eval/wilson.spec.ts` |
| AC-AH-40 | Given the sealed split, then no calibration defect appears in it and a gate run that uses the sealed split for tuning is refused by the eval harness | `ai/eval/sealed-split.spec.ts` |
| AC-AH-41 | Given a check with at least 20 verdicts in 30 days in a tenant and a wrong-or-dismissed share of at least 0.60, then it is `suppressed` for that tenant only and the admin is notified. Fewer than 20 verdicts never suppresses | `ai/monitoring/auto-suppression.int.spec.ts` |
| AC-AH-42 | Given a platform, class or check kill switch, then within 30 seconds new runs are refused, queued runs are cancelled before the provider, in-flight runs abort, shown hints of the killed class or check are hidden, and an adopted comment is unchanged | `ai/killswitch/effects.int.spec.ts` |
| AC-AH-43 | Given an adapter that does not declare "no training", then it cannot be registered | `ai/adapters/no-training-declaration.spec.ts` |
| AC-AH-44 | Given a lint run, then no module other than `ai` imports a provider SDK | `ai/architecture.spec.ts` "only the ai module imports a provider SDK" |

## 11. Vendor and model facts used, and their status

This design fetched no vendor page. Every fact below is **cited** from ADR-0008 (which records the page and the date it was read, 2026-12-07) or from the research, or is marked **UNVERIFIED**. A cited fact is not re-verified here, and a decision that depends on one is re-checked when the ADR is.

| Fact | Status | Where it comes from | Used for |
| --- | --- | --- | --- |
| Model ids `claude-fable-5-2`, `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`, 1M-token context, 128K maximum output | Cited | ADR-0008 A1.2 (models overview) | The model list of the configuration |
| Prices per million tokens: Fable 5.2 $8 in and $40 out, Opus 5.5 $4 and $20, Sonnet 5.5 $2 and $10, Haiku 5.5 from $0.10 and $0.50. Cache read $0.20 for Fable 5.2. Batch at 50 percent | Cited | ADR-0008 A1.2 (pricing and batch pages) | The cost table of 6.3 |
| Fable 5.2 requires 30-day data retention | Cited | ADR-0008 A1.2 (zero-data-retention page) | The opt-in statement (5.2) |
| `inference_geo` is `global` or `us` only, no UAE value. No verified route processes a Claude model inside the UAE | Cited for the first-party API. **UNVERIFIED** for Claude Platform on AWS, Bedrock `me-central-1` and Vertex AI | ADR-0008 A1.2 and D3 | Owner question k, AH-7 |
| PDF and vision limits: 1,500 to 3,000 text tokens per page, 2,576 px and 4,784 visual tokens on the high-resolution tier, 600 pages per request (100 below a 1M context), 128 MB on the first-party API | Cited | ADR-0008 A1.2 | The limits of gate 8 and the tiling rule |
| Coordinate outputs are approximate and counts of many small objects may be imprecise | Cited | ADR-0008 H3, research section 6 (vision docs) | Why class (b) is gated and classes (c) and (d) are not R1 |
| Citations cannot be combined with structured outputs | Cited | ADR-0008 A2.2 | Why clause citations are built by our code |
| Refusal handling and server-side fallback for Fable 5.2, Opus 5.5 and Sonnet 5.5, none for Haiku 5.5 | Cited | ADR-0008 A1.2 | The fallback rule of 6.4 |
| No training on customer content | Cited (a quotation of the commercial terms, not the enforceable contract) | ADR-0008 A1.2, D12 | The no-secondary-use rule |
| Whether Fable 5.2 accepts a strict output schema (`output_config.format`) for hint runs | **UNVERIFIED** | ADR-0008 A2.2 states the same for strict tool schemas. The adapter's contract test settles it | The schema-valid output of 6.2 step 4. If unsupported, the adapter validates and repairs (6.4) |
| Per-sheet token counts (7,300), 20,000 output tokens, 6,000 instruction tokens | **UNVERIFIED** (design inputs) | ADR-0008 A1.10 | The cost estimate |
| Benchmarks: AECV-Bench counting 0.40 to 0.55, text reading up to 0.95, DrawingVQA, LED-BENCH 52.65 percent best average | Cited from the research, **abstracts only read** | Research section 6 | Why precision is the gate and class (b) is conditional |
| The text of the government codes and their licences | **UNVERIFIED** in part | ADR-0008 A2.12, research section 9 | The corpus; checks 7, 9 and 10 |

## 12. Slice plan, requests, questions and deviations

### 12.1 Changes needed in design 02 (document control)

These are requests. This design edits no other document.

1. **Section 2.5.4: the table class.** `ai_hints` is **GRT**, not PRV, with exactly one `originator` grant for the receiving organisation, as in section 4.2 here. Move it in the registry of section 2.12 from the PRV line to the GRT line. The `payload` jsonb column is replaced by the columns of section 4.2 here, so hint text lives in `ai_hints.message` and is purged after 7 days.
2. **Section 2.5.4: the hook.** `AiHintProvider.hints(context)` and the setting `ai_hints_enabled` are replaced by `HintRunner` and `AiReviewPort` (this design) and the two switches of section 5.2. The `404 NOT_FOUND` while off, the `422 AI_HINT_FILE_PRICE_BEARING` gate and its three conditions, and the route `GET /ai-hints?targetKind&targetId&audience` stay as written.
3. **Section 2.4.3: one port.** `ReviewComments.createDraftFromHint(tx, { revisionId, hintId, text, location })` creates the draft comment with `source = 'ai_hint_copied'`, the opaque `ai_hint_ref` and `ai_assisted`, authored by the reviewer.
4. **A read for U-49a findings.** `SubmittalChecks.findings(revisionId)` returns the check names and sheet numbers of the deterministic checks, so a hint run does not repeat them (section 2.2).
5. **CR-8 is answered** by the permissions of section 7 here, to be added to the catalogue.
6. **Section 2.5.4, `submittal_revision_notes`.** Confirm that this PRV table is where an uploader's "copy to note" lands (section 4.3).

### 12.2 Slice plan

A slice is a vertical increment with its own migration (forward-only, expand then contract, with a restore note), tests and a flag. A slice that needs something that has not landed builds against its port with a fake and says so.

| Slice | Scope | Flag | Tests (section 10) |
| --- | --- | --- | --- |
| AIH-1 Settings and switches | `ai_tenant_settings`, `ai_project_settings`, the two switches, the region acceptance, the government lock, guest terms, the production approval flag, the configuration validator, the kill-switch reader | `ai_hint_settings` | AC-AH-9 to 14, 38 (part) |
| AIH-2 Catalogue, corpus port and code basis | The catalogue loader, `CodeCorpusPort` with a fixture corpus of invented text, `project_code_basis`, the validator for clause refs | `ai_hint_catalogue` | AC-AH-16 to 18 |
| AIH-3 The run pipeline | `ai_hint_runs`, the TEN budget tables, the atomic reservation, the queue, gates 1 to 10, retries, the cache, the fake adapter and the first real adapter, the location check | `ai_hint_runs` | AC-AH-4 to 8, 15, 30 to 35, 37, 44 |
| AIH-4 Hints, grants and the API | `ai_hints`, `ai_hint_clause_refs`, the single-grant trigger, the policies, the routes, read-time scope, retention, the panel hook of design 02 | `ai_hints` | AC-AH-1 to 3, 19 to 25, 28, 29 |
| AIH-5 Adopt, address, dismiss, feedback | The adopt port call, `ai_hint_feedback`, audit, events, notifications | `ai_hint_actions` | AC-AH-26, 27, 36 |
| AIH-6 Evaluation harness and the class (a) gate | `packages/ai/eval/`, the class (a) planted-defect set, the sealed split, the Wilson computation, the injection corpus, the gate record format and its validator | none | AC-AH-38 to 40. **Production prerequisite for class (a)** |
| AIH-7 Class (b) dataset and gate | The class (b) set, the count-agreement labelling, three runs, the per-check rule, a gate record or a recorded failure | none | AC-AH-39, 40. Ships class (b) only on a pass |
| AIH-8 Monitoring | Auto-suppression, the metrics keys, the alerts, the kill-switch effects | `ai_hint_monitoring` | AC-AH-41, 42 |
| AIH-9 Demo and web | The planted-defect demo sheets, the fake adapter wiring, the panel, the opt-in screen, the exclude control | none | AC-AH-37 and the visitor script |

**Order.** AIH-1, AIH-2 and AIH-3 first, then AIH-4, then AIH-5 and AIH-6 in parallel, then AIH-8 and AIH-9. AIH-7 starts only after AIH-6 and does not block R1. Dependencies from other designs: tenancy core and the policy service, document control slices for submittals and comments, the attachment classification and CON policy (D-1 of design 02: **no slice that stores or sends price-bearing content ships before it**; this design stores none, and the gate fails closed without it), the outbox, the notification planner, and `grant_record_access`. Tests that need Testcontainers run in CI only. Every slice runs the generated route policy tests and the table fitness tests.

### 12.3 Other requests

| Document | Request |
| --- | --- |
| ADR-0008 | Add the hint categories `legend`, `stamp_signature` and `symbol_consistency` to the closed list of D1 (section 3.1). State that the hint table is GRT with one originator grant. Record the platform flag `ai.production_region_approved` and the gate record as the release mechanism |
| ADR-0018 | Add the metric `pm.ai.hint.dropped` and the attributes `pm.ai.check.id`, `pm.ai.hint.verdict` and `pm.ai.hint.drop_reason` (closed values `money`, `citation`, `plain_text`, `decision`, `schema`) to the explicit `pm.*` key set (sections 3.3 and 9.3) |
| Spec 01 permission catalogue | Add the permissions of section 7. `ai_hint:view` and `ai_hint:request` to the roles named there, and none to kiosk or record-only roles. Add the project settings of section 5.2 |
| Spec 02, U-49b | Add acceptance criteria from section 10: private to the receiving organisation (AC-AH-22, 23), never a blocker (AC-AH-1), citation or label (AC-AH-16, 18), price-bearing refusal before the provider (AC-AH-4) |
| `docs/product/INTEGRATION_MAP.md` | The three events of section 8.4 |
| Glossary | Check class, check catalogue, gate record, code basis, general-practice label |
| Threat model | Rows for the run pipeline: gate bypass by a revision that changes classification between request and run (mitigated by the re-check at execution and read time), a stale cache hit across organisations (key), and a feedback loop used to poison suppression (the 20-verdict floor and tenant-only rows). Counsel's review of the transfer under PDPL stays a GOV-16 item |

### 12.4 Open questions

**For the owner (business).**

| # | Question | Proposal |
| --- | --- | --- |
| O-1 | **Question k (still open).** May a client's drawings be sent to an AI service that runs outside the UAE, to produce hints, if that client switches it on? | Off by default, each client opts in per project, and government clients stay off unless they approve in writing. Production hints stay off until the owner says yes |
| O-2 | Who is the independent engineer who co-signs the class (b) gate record with the leader? | A qualified construction engineer the owner trusts, who did not write the evaluation set. This design only needs a name and a role for the record. **Leader ruling: the question stays with the owner, and until it is answered class (b) does not ship to production.** Class (a) does not wait for it |

**For the leader (technical).**

| # | Question | Proposal |
| --- | --- | --- |
| T-1 | Design 02 made `ai_hints` PRV and this design makes it GRT, as the leader ruled | GRT with a single originator grant. It gives the same privacy and keeps the table in the class of its subject. The change to design 02 is in 12.1 |
| T-2 | Should a failed class (a) gate block the R1 release of hints? | Yes for production. The demo is unaffected, because it uses the fake adapter on synthetic data |
| T-3 | The namespace of tenant-level routes (`/v1/tenant/ai-settings`) | Align with the tenant onboarding design (PR #99) |
| T-4 | Which model is the default? | The evaluation decides (D7). Start the class (a) evaluation with Sonnet 5.5 and Fable 5.2 at `effort: high` and pick the cheaper that passes |
| T-5 | Retention of run and feedback rows (13 months) and of hint text (7 days) | Product defaults, configurable. The leader rules |
| T-6 | Automatic suppression, per tenant, at 20 verdicts and 60 percent | A proposal. The 20-verdict floor is this design's addition to ADR-0008 D9 |
| T-7 | Does the system disabling an adapter on a location mismatch need the leader's approval first? | No. Fail closed and page the module owner. Re-enabling is manual and audited |

**Leader rulings on 12.4 (applied).** O-2 stays with the owner, and class (b) stays out of production until it is answered. For T-1 to T-7 the recommended option is applied, as ruled. They were checked against `docs/design/RULINGS.md`: none conflicts. Two adjustments follow from it and are not conflicts. T-1 (GRT) is what R9 says for a GRT subject. T-5: the expiry purge of hint text runs as a registered retention job role (RULINGS section 3), and T-3 (the tenant route namespace) is not constrained by R5, which covers project routes only.

### 12.5 Deviations from the brief and from the sources

- **GRT in place of PRV.** The leader's ruling and design 02 differ on the class of `ai_hints`. This design follows the ruling and lists the change to design 02 (12.1). The privacy outcome is the same.
- **The corpus has no database table.** It is immutable objects in platform storage with an in-process index. This keeps to the rule that the global tables are exactly the five of RULINGS section 2.
- **No new definer function.** The single `originator` grant uses the existing `grant_record_access`, and the retention purge uses a registered retention job role (RULINGS section 3).
- **Cost in a TEN ledger.** AI cost in micro-dollars is held outside the shared rows, so the money-column rule holds for GRT and WSH. The TEN tables are on the money allow-list with a reason.
- **Class (a) also needs a gate record for production**, signed by the leader. The brief said class (a) ships in R1. It does, once its gate record exists. The demo needs none.
- **The 20-verdict floor and the 3-run rule** are additions to ADR-0008 D9 and H3, to stop a small sample or one lucky run from passing a gate.
- **Three category values** are requested from ADR-0008 and map to `other` until it adds them.
- No ledger, handover, roadmap or ADR file is edited, and no ADR is amended by this document.
