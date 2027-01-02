# Design: Material samples and installed-material checks (R1)

- **Status:** Draft, written by a worker session for the leader, revised after the leader review of PR #94 and the leader's final ruling on publication (PR #69 is receiving the same ruling). Implementers follow it slice by slice (section 11).
- **Spec:** `docs/product/modules/02-document-control-and-approvals.md` (submittals, §5.3), `docs/product/modules/04-quality-hse-and-handover.md` (MIR, NCR). Where this design and a spec differ, section 12.3 lists the edits needed.
- **Builds on (these own the names this design uses):**
  - the document control design (PR #69, `docs/design/02-document-control.md`): submittal kind `material_sample`, photo roles `sample_submitted` and `sample_approved` on the GRT submittal revision, the kind-flagged `onClosed` hook, and the submittal's own `ref` as the stable sample reference;
  - the variations and deviations design (PR #83, sections 4.1, 4.2a and 5.4): source kind `sample_mismatch`, the link `approved_sample_revision_id`, and rule R-DEV-5;
  - the quality design (PR #82): MIR and NCR, rule R-11;
  - the dashboards design (PR #76), `docs/api/conventions.md`, ADR-0005 with Amendments 2 and 4, ADR-0007, ADR-0013, ADR-0014, ADR-0015, ADR-0017.
- **Ledger:** L-050 is the source. It is quoted below, and it is not on `main` until PR #86 merges. L-039 (money follows the contract, site status follows the project), L-041, L-045, L-016 and L-026 apply.
- **Owner instruction L-050 (verbatim, 2026-12-07):** "Even samples on site, whether for tiles, for plumbing or anything, usually there are samples submitted for every subcontractor. Their pictures need to be attached, the approved ones, and even the submitted ones. Whatever submissions are received will be uploaded. Depending on which party is responsible, they upload it, and the references remain there. Once approved, whatever is approved will show for the client on his side of the app. Later he may go randomly and check on site, and find a different material fixed. So he should be able to know such details."
- **Leader rulings applied (2026-12-07):** R1 camelCase JSON, snake_case columns. R2 `row_version` in `If-Match`, `rowVersion` and an `ETag` in responses, `409 STALE_VERSION`. R3 409 only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`, every other rule is 422 with its own code. R4 a missing or hidden id in the path or a scoping query is `404 NOT_FOUND`, in the body `422 REFERENCE_INVALID`, authorisation failures `403 FORBIDDEN`. R5 routes under `/v1/projects/{projectId}`. R6 one platform idempotency store. R7 CON-derived data is CON, and WSH and GRT rows carry no amounts and no CON ids. R8 shared pieces only. R9 one class per table, derived rows in a sibling table, no `OR` in policies. No temporary fallbacks (CLAUDE.md).
- **Not covered:** UI layouts (section 7.6 lists the screens), the signature and stamp format (signatures design), the engine internals (ADR-0014), a machine comparison of photos, and supplier logins, which no release has (L-061).

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 0. Decisions in one page

| # | Decision | Why |
| --- | --- | --- |
| MS-1 | A sample is a submittal of kind **`material_sample`**, with the photo roles `sample_submitted` and `sample_approved` on the **GRT submittal revision**, and the **submittal's own `ref`** as the stable sample reference (no separate reference field and no scheme of its own). Everything about the review (chain, codes, comments, markups, actions, steps) stays on the GRT submittal and is never shown to anyone outside its grants. | L-041, R8, one engine |
| MS-2 | The client side sees approved samples through a **deliberate publication** into a WSH register: `approved_samples` (stable identity) and `approved_sample_versions` (one per approved revision, append-only). When a `material_sample` submittal closes with outcome A or B, the kind-flagged `onClosed` hook of document control calls the port `MaterialSamples.publishApproved`, which this module owns. It writes an **allow-listed field set** and **publication links** to that revision's `sample_submitted` document versions. `sample_approved` files are published one by one by `publishFile` after the consultant confirms each. **No comment, markup, action or step history is published.** Before approval nothing is published, and pending photos stay behind the GRT grant. | The register is WSH, so the whole project, client side included, sees approved samples, like the sample room on site |
| MS-3 | The **publication links** are the one sanctioned exception to R9-GRT (no GRT file linked to a WSH row). They are listed in the fitness registry as publication links, are **insert-only**, are created only by the publication port, and **every publication is audited**. A `sample_approved` file is published only after its own "no price visible" confirmation and **only when the consultant confirms it**, never on upload. For `sample_submitted` photos, **the consultant's final approving step is the confirmation**. A published file can be **taken down** by an insert-only retraction row that every read path honours. | The owner wants the approved and the submitted pictures to show, and a link that cannot be undone would keep a mistaken photo public for ever |
| MS-4 | The submittal's `ref` is the **label reference**. It never changes through any revision. A different material is a **new sample** that `replaces` the old one. | "The references remain there" |
| MS-5 | **Custody is an append-only event log** (`sample_custody_events`, WSH) with a cached current place on the register row. | History matters when a sample goes missing |
| MS-6 | The installed-material check is **the finder's evidence row** (`material_checks`, WSH). A "differs" **raises a `sample_mismatch` deviation at once** through `DeviationRegister.raise` (PR #83), and the row stores the `deviation_id` and mirrors the deviation's status. The deviation owns assessment, status and closure. | PR #83 section 4.2a and R-DEV-5: a mismatch is never closed by "no action" |
| MS-7 | **This module creates no deviation row, no NCR row and no triage state.** | R8, ADR-0004 |
| MS-8 | **Nothing here stores money.** The register shows a BOQ item **code**, never an amount, a rate or a contract id. Conditions text and every free text pass the money guard. | L-039, R7 |
| MS-9 | Every notification goes through the ADR-0015 planner. This module registers types and has no send call. | ADR-0015, R8 |
| MS-10 | A delivery is checked against the approved sample by the existing MIR rule R-11 (`MIR_MAS_MISMATCH`), extended to a `material_sample` submittal. This module supplies the approved facts through a read port. | One comparison rule, no new code |

## 1. Scope

### 1.1 In scope for R1

| Area | What R1 builds |
| --- | --- |
| Sample submittal | Kind `material_sample`: material, specification section, BOQ item code, manufacturer and model, supplier, the submitting and the responsible organisation, intended-use areas, photos of the physical sample, datasheet and test certificates as attachments |
| Review | The chain, codes A to D, comment actions and the resubmission gate of document control, unchanged |
| Publication | At approval (A or B): the allow-listed facts and links to the submitted and approved photos, into the WSH register |
| Approved-sample register | Versions, areas, the consultant's seal tag reference, supersession and withdrawal |
| Physical custody | Where the approved sample is kept, the holder, the label with a QR, the history of moves |
| The gallery | By system, category and area, with photos, specification references and approval dates, for the whole project including the client side. No money |
| Installed-material check | "Matches" or "differs", with location, photo and note. A "differs" raises a `sample_mismatch` deviation |
| MIR link | Compare a delivery to the approved sample with rule R-11 |
| Dashboards, My Work, notifications, search, QR | One widget, work items, planner types, search fields and a label QR target |
| Demo seed | Three approved samples (tiles, sanitary fittings, a light fixture) and one mismatch found by the client |

### 1.2 Deferred

| Item | When and why |
| --- | --- |
| Publishing datasheets and test certificates | Open question OQ-S1. A supplier document can carry a price (R7) |
| A priced sample (unit rate, quotation) | Never in this module. A rate belongs to a contract record (spec 05, R2) |
| Linking `boq_item_ref` to a BOQ item id | R2, with spec 05. R1 stores the code as text |
| Offline capture of a check on a walk | R2 |
| Drawing pins on a check | Deferred. R1 locates a check by LBS node and a note |
| A project setting that makes a sample-linked MIR mandatory for a category | OQ-S3 |
| Retained samples in the handover dossier | R4, with the close-out dossier (spec 04) |
| An AI comparison of a site photo with the approved photo | Out. L-048 covers document hints only, and AI residency is open (owner question k) |

### 1.3 Non-goals

No second review engine, numbering allocator, notification sender or blocker table. No deviation, NCR or triage table here. No stock (spec 06, R3).

## 2. Data model

### 2.1 Conventions

Section 2.1 of the document control design applies unchanged: the common envelope, composite foreign keys starting with `tenant_id`, `text` plus `CHECK` for enums, UTC instants, `title_en` and `title_ar`, the guests-are-organisation-rows rule (L-043), forward-only migrations with an index for every foreign key and a restore note. This design adds the module `samples` (and a small `material-checks` sub-module) under `apps/api/src/modules/`, each with an `index.ts` as its one public entry (Standards §2).

**Money.** No table here has a `*_minor` or `currency` column, and the fitness test of Amendment 4b applies. A person's free text (`note`, `place_text`, material names, `boq_item_ref`, `location_note`, the approval conditions) passes the platform money guard that refuses a figure with a currency marker with `422 MONEY_IN_TEXT`. That guard and its code are owned by the API conventions (§6.3, per the leader) and reused by PR #83. **Photos** can show a price tag or a quotation, and a guard cannot read a picture, so see the uploader rule in section 7.1.

### 2.2 Table registry (one class each, R9)

| Table | Class | Owner of rows | Notes |
| --- | --- | --- | --- |
| `sample_details` | GRT child of `submittal` | Submitting organisation | 1:1 with a `material_sample` submittal. Stable facts, the replacement pointer |
| `sample_revision_details` | GRT child of `submittal_revision` | Submitting organisation | 1:1 with a revision. The facts as submitted |
| `sample_usage_locations` | GRT child of `submittal` | Submitting organisation | Intended-use LBS nodes |
| `approved_samples` | WSH | Responsible organisation | The published register row, stable identity |
| `approved_sample_versions` | WSH | Responsible organisation | One per approved revision, append-only. Holds the publication links |
| `approved_sample_areas` | WSH | Responsible organisation | Where the sample applies, a sibling of the usage rows |
| `approved_sample_publication_retractions` | WSH | Consultant | Insert-only takedown of a published file, written by a definer (section 2.4) |
| `sample_approved_photo_confirmations` | GRT child of `submittal_revision` | Uploading organisation | Insert-only "no price visible" confirmation per `sample_approved` upload (section 2.4) |
| `sample_custody_events` | WSH | Holding organisation | Append-only |
| `material_checks` | WSH | Checking organisation | The finder's evidence row |

No CON and no PRV table, so no policy has an `OR`. **A WSH row never has a foreign key to a GRT row**: a referential check bypasses row security and would reveal whether the hidden row exists. `approved_samples.submittal_id` and `approved_sample_versions.source_revision_id` are **GRT ids held on a WSH row**, as plain uuids with **no foreign key**, validated by the publication port at write time. A non-grantee who holds such an id from the register gets `404 NOT_FOUND` on every GRT route that takes it (`GET /material-samples/{submittalId}` and the revision routes). `material_checks.deviation_id` is a plain uuid too (another module's table), resolved through the port. The only foreign keys are GRT to GRT inside the submittal family, WSH to WSH inside this module, and composite keys to platform tables (organisations, LBS nodes). Two tables are added to the registry: `sample_approved_photo_confirmations` (GRT child of `submittal_revision`, insert-only, section 2.4) and `approved_sample_publication_retractions` (WSH, insert-only, section 2.4).

**R10 details for both definer functions** (`mirror_deviation_status` in section 2.6, and the retraction writer in section 2.4). Each is a `SECURITY DEFINER` function owned by its **own dedicated NOLOGIN role**. (1) The role is given `SELECT` through **`TO <role>` policies** on every table the function reads, and each such policy has **only the tenant and project predicates** (no party predicate, no `OR`). (2) `search_path` is **pinned** in the function definition. (3) `EXECUTE` is **revoked from `PUBLIC`** and granted to `pm_app` only. (4) The function takes **no tenant or project argument**: it reads both from the transaction settings, so a caller cannot name another tenant. (5) The function is **registered in the fitness registry**, and **mutation tests** prove each point (grant `EXECUTE` to `PUBLIC`, add a tenant argument, drop the pinned `search_path`, or widen a `TO` policy, and the build fails). This follows `docs/design/RULINGS.md` §3 (R10, on the leader branch until it merges). For the mirror definer, the `UPDATE` policy `TO` its role is the one stated on the `deviation_status` row in section 2.6.

### 2.3 The sample submittal (GRT)

**`submittals`** (document control §2.4.1) carries kind `material_sample` and `pricing = 'none'`. For this kind: `contract_id IS NULL`, `wbs_node_id` is the trade package, `discipline_id` drives reviewer assignment (A3), and `spec_section` is required. **Its own `ref`**, allocated at first submit through `NumberingService` as for any submittal, is the stable sample reference, and revisions keep it.

**`sample_details`** (GRT child of `submittal`, primary key `(tenant_id, submittal_id)`, composite foreign key to `submittals (tenant_id, project_id, id)`).

| Column | Type | Notes |
| --- | --- | --- |
| `category_code` | text NOT NULL | A tenant reference list `material_category` (tiles, sanitary ware, light fittings, paint, flooring, ironmongery and so on). Open list, so no `CHECK` |
| `system_code` | text NOT NULL | A reference list `sample_system` that groups the gallery: `architectural_finishes`, `plumbing_sanitary`, `electrical_lighting`, `hvac`, `fire_and_life_safety`, `facade`, `external_works`, `other` |
| `sample_kind` | text NOT NULL | `physical_sample`, `mock_up`, `finish_board` |
| `responsible_org_id` | uuid NOT NULL | The organisation contractually responsible for supplying and installing the material. Composite FK to `organisations` |
| `applies_project_wide` | boolean NOT NULL DEFAULT false | True means no usage rows (invariant below) |
| `related_mas_submittal_id` | uuid NULL | The MAS this sample belongs to, when there is one. Composite FK to `submittals` |
| `replaces_submittal_id` | uuid NULL | The earlier sample this one replaces (section 3.3). Composite FK to `submittals`, GRT to GRT |

**`sample_revision_details`** (GRT child of `submittal_revision`, 1:1). The facts **as submitted in that revision**, locked at `submitted` like the revision (document control §2.4.1).

| Column | Type | Notes |
| --- | --- | --- |
| `material_name_en`, `material_name_ar` | text | At least one non-blank (CHECK) |
| `manufacturer`, `model_ref` | text NOT NULL | The brand and the model, series or finish code |
| `colour_finish`, `supplier_name`, `country_of_origin` | text NULL | `supplier_name` is text in R1 because suppliers are records kept by the main contractor, with no users (L-061) |
| `boq_item_ref` | text NULL | The BOQ item **code**, for example "B-5.3.2". Never a rate or an amount. R2 adds `boq_item_id` |
| `test_certificate_expected` | boolean NOT NULL DEFAULT false | The submitter says the specification asks for one. A missing certificate is a reviewer comment, not a hard stop |
| `photos_price_free_confirmed` | boolean NOT NULL | The submitter confirms that no photo shows a price. Must be true at submit (section 7.1) |

The submitting organisation is `submittals.submitting_org_id` (the subcontractor, or the main contractor). The **responsible** organisation can differ: the main contractor may submit the plumbing sample for its subcontractor. Rule **R-SMP-1**: the submitting organisation is the responsible organisation, or an organisation above it in the appointment chain (`appointed_by_participant_id`, the walk of document control §2.13.3). Otherwise submit is refused with `422 SAMPLE_SUBMITTER_NOT_RESPONSIBLE`.

**`sample_usage_locations`** (GRT child of `submittal`): `location_node_id` (an LBS node, composite FK), unique per pair. Invariant: **either `applies_project_wide` or at least one row**, checked at submit and by the publication port (a `CHECK` cannot span tables).

**Attachments** (ADR-0007, L-016), on the GRT submittal revision, with the roles of PR #69: `sample_submitted` (photos or files of the physical sample **as submitted**, one or more), `sample_approved` (photos of the tagged, approved sample, **insert-only and pinned to the approved revision**, attached by the responsible organisation or the consultant after the decision), and the existing `datasheet`, `test_report` and `compliance_statement`. Where the physical sample was received before approval is the existing `sample_log` of `submittal_revisions`.

**Required at submit**, using the required-field check of document control §2.5.1 (`VALIDATION_FAILED` naming the field): `spec_section`; the details complete; at least one `sample_submitted` file in state `ready` (E-04); a `datasheet` unless `sample_kind` is `mock_up` or `finish_board`; `photos_price_free_confirmed = true`; the usage invariant; and the R-SMP-1 check. When `replaces_submittal_id` is set, section 3.3 applies. Images are one-page documents for markup and comment anchors (assumption A-S1).

### 2.4 The published register (WSH)

```mermaid
erDiagram
    SUBMITTALS ||--o| SAMPLE_DETAILS : "kind material_sample, GRT"
    SUBMITTALS ||--o{ SAMPLE_USAGE_LOCATIONS : "intended use, GRT"
    SUBMITTALS ||..o| APPROVED_SAMPLES : "publication, by id only"
    APPROVED_SAMPLES ||--|{ APPROVED_SAMPLE_VERSIONS : "one per approved revision"
    APPROVED_SAMPLES ||--o{ APPROVED_SAMPLE_AREAS : "where it applies"
    APPROVED_SAMPLES ||--o{ SAMPLE_CUSTODY_EVENTS : "where it is kept"
    APPROVED_SAMPLES ||--o{ MATERIAL_CHECKS : "site walks"
    MATERIAL_CHECKS }o..o| DEVIATIONS : "deviation_id, no FK"
```

**`approved_samples`** (class WSH): the stable identity, created by the publication port at the first approval.

| Column | Type | Notes |
| --- | --- | --- |
| `submittal_id` | uuid NOT NULL | The source submittal. **No foreign key** (section 2.2). `UNIQUE (tenant_id, project_id, submittal_id)` |
| `ref` | text NOT NULL | Copy of the submittal's `ref`, written once. The label reference. `UNIQUE (tenant_id, project_id, ref)` |
| `title_en`, `title_ar` | text | From the first approved revision's material name. Stable |
| `category_code`, `system_code` | text | As approved |
| `discipline_id` | uuid | For routing the consultant's tag and withdrawal (A3) |
| `responsible_org_id` | uuid NOT NULL | The party a mismatch is raised against. Drives the A2 check on custody edits |
| `applies_project_wide` | boolean | |
| `status` | text NOT NULL | `current`, `superseded`, `withdrawn` (section 3.3) |
| `current_version_id` | uuid NOT NULL | The latest approved version. Maintained only by the publication port |
| `replaces_sample_id`, `superseded_by_sample_id` | uuid NULL | WSH to WSH foreign keys. Written together in one transaction |
| `custody_state`, `custody_place_text`, `custody_holder_org_id`, `custody_recorded_at` | | **A cache** of the last custody event. One writer: the custody service |
| `withdrawn_reason`, `withdrawn_at`, `withdrawn_by` | | Set on withdrawal. The reason passes the money guard |

Indexes: `(tenant_id, project_id, status, system_code)`, `(tenant_id, project_id, responsible_org_id, status)`, `(tenant_id, project_id, discipline_id)`, one on each foreign key.

**`approved_sample_versions`** (class WSH, append-only apart from the write-once tag): one row per approved submittal revision, so a re-approval keeps the earlier version.

| Column | Type | Notes |
| --- | --- | --- |
| `approved_sample_id`, `version_no` | uuid, integer | `version_no` counts approved versions, from 1. Unique per sample |
| `source_revision_id`, `source_revision_no` | uuid, integer | The approved submittal revision. Plain values, **no foreign key**. `source_revision_id` is what a deviation links as `approvedSampleRevisionId` |
| `outcome` | text NOT NULL | `approved` or `approved_with_comments` (the semantic of document control §2.4.5) |
| `outcome_letter` | text NOT NULL | The project letter at the time (snapshot) |
| `approved_at` | timestamptz NOT NULL | The final decision time |
| `approved_by_org_id` | uuid NOT NULL | The organisation of the final approving step |
| `conditions_text` | text NULL | The conditions the approver chose to publish, under the money guard. Required for `approved_with_comments`, optional for `approved` (request DC-4, section 12.2) |
| `manufacturer`, `model_ref`, `colour_finish`, `supplier_name`, `country_of_origin`, `boq_item_ref`, `spec_section`, `material_name_en`, `material_name_ar` | text | **Snapshot** of the approved facts, copied by the port from `sample_revision_details`. The check and the MIR compare against this, never against the mutable submittal |
| `seal_tag_ref` | text NULL | The consultant's stamp or seal tag reference on the physical sample, for example "AF-RE-2026-0412". **Write-once**: a trigger allows NULL to a value once. Recorded by `approved_sample:tag` after approval |
| `seal_tag_recorded_by`, `seal_tag_recorded_at` | uuid, timestamptz | |

**The allow-list.** The publication port copies **only these fields** and nothing else: `ref`, the title and material name, `manufacturer`, `model_ref`, the approval date, the approving organisation, the outcome and letter, the conditions text, and, **added beyond the leader's list so the gallery can group and show specification references (to confirm, OQ-S6)**: `category_code`, `system_code`, `spec_section`, `boq_item_ref` (a code), `colour_finish`, `supplier_name`, `country_of_origin`, the responsible organisation and the usage areas. Review comments, markups, comment actions, review steps, step history, datasheets and test reports are **never** published. A unit test enumerates the columns of the published tables and fails if one is outside the allow-list.

**Publication links** are the attachment links on `approved_sample_versions` (record type `approved_sample_version`) with role `sample_submitted` or `sample_approved`, pointing at the **same document versions** as the GRT revision's links (content-addressed blobs, ADR-0007, no copy). They are the sanctioned exception to R9-GRT: (1) they are listed in the fitness registry as **publication links**, a category that allows a WSH link to a document version whose owning record is GRT, and only for these two roles; (2) they are **insert-only** (a trigger refuses UPDATE and DELETE for every role); (3) only the publication port creates them, and it checks that the parent submittal revision closed with outcome A or B and that the link role is in the list; (4) **each publication is audited** (`approved_sample.published`, with the document version ids and hashes).

**What is published when.** At approval the port publishes the revision's `sample_submitted` photos (the chain, including the main contractor and the consultant, has reviewed them, and the submitter confirmed `photos_price_free_confirmed`). A `sample_approved` photo is attached to the GRT revision **after** the decision and is **never published on upload**. Each such upload carries its own **"no price visible" confirmation**, stored in **`sample_approved_photo_confirmations`** (GRT child of `submittal_revision`, insert-only: `document_version_id`, `confirmed_by`, `confirmed_at`, `no_price_visible = true`, audited as `approved_sample.photo_confirmed`, the same way as `photos_price_free_confirmed`). The file is published only when **the consultant confirms it in the seal-tag step** (section 5.2): the step lists the uploaded files, the consultant looks at each and ticks the ones to publish, and a file without an upload confirmation cannot be ticked. Until then it stays behind the GRT grant.

**Takedown without breaking insert-only.** A mistaken published photo is retracted by inserting a row in **`approved_sample_publication_retractions`** (class WSH, insert-only: `publication_link_id`, `retracted_by`, `retracted_at`, `reason` under the money guard). The row is written only by a **definer function owned by a dedicated NOLOGIN role** for a user holding `approved_sample:retract` (the consultant class), under R10: the owner role, a `TO` policy that grants the insert to that role only, registration in the fitness registry, and mutation tests. **Every read path honours it**: the register card and list thumbnails (the next published photo is used), signed URLs and renditions (`404 NOT_FOUND` for a retracted file), the QR card, search, exports and the W42 widget. The link row and the underlying GRT file are untouched, and the retraction is audited (`approved_sample.publication_retracted`). **A retracted document version cannot be republished**: any new link for it is refused with `422 SAMPLE_PHOTO_RETRACTED`, and a fresh upload (a new document version with its own confirmation) is needed. A viewer reads a published photo only through the register, as a web rendition without metadata.

**`approved_sample_areas`** (class WSH): `approved_sample_id`, `location_node_id`, unique per pair. Copied from the usage rows at the first approval, and changed afterwards only through `PUT /approved-samples/{approvedSampleId}/areas` (`approved_sample:edit`, `If-Match`, audited as `approved_sample.areas_changed`), so a sample can cover another floor without a new submittal.

### 2.5 Custody

**`sample_custody_events`** (class WSH, append-only, UPDATE and DELETE blocked for all roles by trigger):

| Column | Type | Notes |
| --- | --- | --- |
| `approved_sample_id`, `seq` | uuid, integer | `seq` assigned under the register row lock, unique per sample |
| `event_kind` | text NOT NULL | `recorded`, `moved`, `loaned`, `returned`, `consumed_in_works`, `disposed`, `lost` |
| `place_kind` | text NULL | `sample_room`, `sample_board`, `site_office`, `consultant_office`, `client_office`, `supplier`, `other`. NULL for `consumed_in_works`, `disposed`, `lost` |
| `place_text` | text NULL | For example "Sample room SR-1, shelf B2". Required when `place_kind` is set. Money guard |
| `place_location_node_id` | uuid NULL | LBS node of the room or board |
| `holder_org_id` | uuid NOT NULL | Who holds it now |
| `note`, `lang` | text | |
| `recorded_by`, `recorded_at` | uuid, timestamptz | Server time |

The publication port seeds the first event from the latest `sample_log` entry of the approved revision (`recorded`, the place copied, the holder the responsible organisation). With no entry it writes none and opens the work item of section 6.4. The reference never depends on the revision, so **custody and the label stay valid through every revision**.

### 2.6 The installed-material check

**`material_checks`** (class WSH). One row per observation on a site walk. It is the **finder's evidence**. The deviation (class WSH, PR #83) owns what happens next.

| Column | Type | Notes |
| --- | --- | --- |
| `ref` | text | `MCK-{PROJ}-{SEQ:4}`, allocated through `NumberingService` (record type `material_check`, per project) |
| `approved_sample_id`, `approved_sample_version_id` | uuid NOT NULL | The sample and the version that was **current when the check was made**. Composite foreign keys, WSH to WSH |
| `location_node_id` | uuid NOT NULL | Where the material was seen, an LBS node (glossary C-30) |
| `location_note` | text NULL | For example "Corridor, east end". Money guard |
| `result` | text NOT NULL | `matches` or `differs` |
| `differs_aspects` | text[] NULL | Subset of `manufacturer`, `model`, `colour_finish`, `size_or_dimension`, `quality_or_grade`, `other` (`CHECK (differs_aspects <@ ARRAY[...])`). Required and non-empty when `differs`, NULL when `matches` |
| `note`, `note_lang` | text | Required (at least 10 non-blank characters) when `differs`. Money guard |
| `checked_by_user_id`, `checked_by_participant_id`, `checked_by_org_id` | uuid | The person on the walk. The participant matters because one user can hold two participants on a project (dashboards §7.3) |
| `checked_at` | timestamptz NOT NULL | Server time |
| `responsible_org_id`, `discipline_id` | uuid | Copied from the sample at creation, immutable |
| `deviation_id` | uuid NULL | Set for `differs` in the same transaction. **No foreign key**. `CHECK ((result = 'differs') = (deviation_id IS NOT NULL))` |
| `deviation_status` | text NULL | A **mirror** of the deviation's status, using PR #83's names verbatim (`raised`, `under_assessment`, `awaiting_owner`, `accepted`, `rejected`, `ratified_as_variation`, `closed`, `withdrawn`, `superseded`), in a `CHECK`. **Written only by a definer function owned by a dedicated NOLOGIN role** (`mirror_deviation_status`), called by the consumer of `deviation.status_changed.v1`. Under R10 the role owns the function, a `TO` policy allows the `UPDATE` of this column to that role only, the function is registered in the fitness registry, and a mutation test proves that `pm_app` cannot write the column. The deviation is the source of truth |

Photos are attachment links on this row (a WSH parent, so an ordinary link), role `installed_photo`, **at least one required**, in state `ready`. Capture time and position, where the device supplies them, come from the document metadata (E-04). PR #83 §4.2a attaches `as_found` files to the deviation row, so the creating transaction attaches the same uploaded file a second time under the deviation, as that record's own link (assumption A-S2).

**Evidence is immutable.** A trigger refuses UPDATE of every column except `deviation_status`, which only the definer role of section 2.6 may change, and refuses DELETE for every role. **A wrong "matches" is corrected by a new check. A wrong "differs" is withdrawn through the deviation** (PR #83 `withdraw`, by its raiser before assessment), and the mirror shows `withdrawn`. There is no void and no consultant dismissal, because PR #83 states that a mismatch is never closed by "no action". Indexes: `(tenant_id, project_id, approved_sample_id, checked_at DESC)`, a **non-unique** index `(tenant_id, project_id, deviation_id)` (several checks can share one deviation), a partial index `(tenant_id, project_id, deviation_status) WHERE result = 'differs'`.

### 2.7 Who sees what

| Viewer | Sees |
| --- | --- |
| The whole project, **client side included** (developer, PMC, cost consultant), consultants, main contractor, subcontractors | The WSH register: approved samples, their versions, the published photos, areas, custody, checks, with `approved_sample:view` and `material_check:view`. Like the sample room on site |
| The submitting organisation, and the chain organisations as their steps open | In addition, the GRT submittal: drafts, review, comments, markups, actions, steps, datasheets, all photos |
| Everyone else, **including the client side, before approval and for anything unpublished** | Nothing of the submittal. `404 NOT_FOUND` for `/material-samples/{submittalId}`, its revisions and its files |
| Record-only parties | Nothing (L-040) |

**Ruling (leader).** The register is readable by every company active on the project, without limit by trade or place; the sample's submittal keeps its own walls. A suspended company reads and writes nothing.

Because the register is WSH, the isolation inside one project is the policy service and one shared predicate per table (`visibleApprovedSamples`, `visibleMaterialChecks`), used by every list, detail, facet, search, export and widget path, with a generated test per route (the pattern of the quality design §2.2). The predicate here is the permission and the project: the register is meant to be seen by the whole project.

### 2.8 Policies (sketch, the tenancy slice owns the exact text)

```sql
-- WSH: approved_samples, approved_sample_versions, approved_sample_areas,
-- sample_custody_events, material_checks
ALTER TABLE approved_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE approved_samples FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON approved_samples
  USING (tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
     AND project_id = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK (tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
          AND project_id = nullif(current_setting('app.project_id', true), '')::uuid);

-- GRT children: sample_details, sample_revision_details, sample_usage_locations
CREATE POLICY grant_scope ON sample_details AS RESTRICTIVE
  USING (EXISTS (SELECT 1 FROM record_party_grant g
                 WHERE g.tenant_id = sample_details.tenant_id
                   AND g.record_type = 'submittal'
                   AND g.record_id = sample_details.submittal_id
                   AND g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));
```

No policy has an `OR` (R9). Every body id (`replacesSubmittalId`, `relatedMasSubmittalId`, `approvedSampleId` in a check) is resolved through the caller's visibility first, and a hidden one answers `422 REFERENCE_INVALID` with the same body and timing as a missing one. A caller outside the predicate gets `404 NOT_FOUND` for a record, never `403` (R4).

## 3. State machines and rules

### 3.1 The sample submittal

The state machine, transitions, permissions, concurrency rules, the stamp, the resubmission gate with `RESUBMISSION_ACTIONS_OPEN`, recall and withdraw are those of document control §3.3 and §3.1 unchanged. A revision after any code is a new revision of the same submittal, so **the `ref` never changes**. The chain is the one of `review_chain_settings` for the kind: submitter (the subcontractor when present), main contractor, consultant, and the optional client step that a project can switch on (document control §2.4.6, spec 02 §5.3 "MAS for finishes: contractor to consultant to developer"). The client side sees an **approved** sample through publication whether or not that optional step is on. No new template and no new engine request.

### 3.2 The publication hook

The kind-flagged `onClosed` hook of document control (§4.4) calls `MaterialSamples.publishApproved(tx, input)` for kind `material_sample`, inside the engine transaction. The port is owned here and is idempotent on `(submittalId, revisionNo)`. When the instance closes with `decisive_outcome` approved (A) or approved with comments (B), it:

1. Validates that the submittal is a visible `material_sample` and that the revision closed A or B (else it refuses, and the engine decision rolls back).
2. Creates `approved_samples` on the first approval (status `current`) or locks the row, then inserts the next `approved_sample_versions` row with the allow-listed snapshot, the letter and the conditions text. Sets `current_version_id`.
3. On the first approval, copies the usage rows to `approved_sample_areas` (or sets `applies_project_wide`).
4. Creates the **publication links** to the revision's `sample_submitted` document versions only, **one audited publication per file**. **The consultant's final approving step is the confirmation** of these photos (the consultant has reviewed them, and the submitter confirmed `photos_price_free_confirmed`). `sample_approved` files are not published here (section 2.4).
5. Seeds the first custody event from the latest `sample_log` entry (section 2.5).
6. If the submittal has `replaces_submittal_id`, applies the supersession of section 3.3 in the same transaction.
7. Opens the work items of section 6.4, writes the audit events, and publishes `approved_sample.published.v1` (E-11 `submittal.approved.v1` with `kind = 'material_sample'` is produced by document control as usual).

For a **rejected (D)**, **returned (C)** or **withdrawn** outcome nothing is published, and the register is unchanged. **A later rejection ends the approval** (leader's ruling). After A or B a material sample takes a new revision. Until that revision is answered, and when it is sent back (C), the earlier approval stands. When it is approved, it becomes the next version, and its places, system, category and responsible company replace those of the entry. When it is rejected (D), the entry becomes `withdrawn` with no typed reason (`ended_by_revision_id` names the rejected revision, and the API says `endedByRejection`); a still later approval makes it `current` again. A draft opened after an approval is thrown away with `POST /submittals/{id}/discard-revision`; a submittal once approved is never withdrawn. A sample superseded by another, or withdrawn by the consultant, takes no further revision into review. If any step fails, the engine decision rolls back (ADR-0014).

### 3.3 Register status, replacement and withdrawal

```mermaid
stateDiagram-v2
    [*] --> current: published at approval (A or B)
    current --> current: a later revision approved, a new version
    current --> superseded: a replacing sample is approved
    current --> withdrawn: consultant withdraws with a reason
    superseded --> [*]
    withdrawn --> [*]
```

**Replacement.** The **new** sample's `sample_details.replaces_submittal_id` points at the **old** submittal (GRT to GRT). The direction and the write order are fixed: the new draft is written with the pointer and **no change to anything of the old sample**. The old register row stays `current` while the new one is in review. Only the publication port of the new sample writes the old register row (`status = 'superseded'`, `superseded_by_sample_id`, and the new row's `replaces_sample_id`), in the same transaction as the new approval. A rejected, withdrawn or never-approved replacement leaves the old sample untouched. At create the pointer is accepted only if the target submittal is visible to the caller and its register row is `current`, else `422 REFERENCE_INVALID` (hidden or missing) or `422 APPROVED_SAMPLE_NOT_CURRENT`. The old label keeps resolving, and its QR page says "Superseded by `<ref>`".

**Withdrawal.** Consultant: `approved_sample:withdraw` with A3, a reason of at least 10 non-blank characters, `If-Match`. Sets `withdrawn`, publishes `approved_sample.status_changed.v1`, and notifies through the planner. A withdrawn approval cannot return: a fresh submittal is the way back. Withdrawal does **not** unpublish the already published photos and facts (they are history, the record shows "withdrawn"). Open mismatch deviations stay open.

**Overlap warning.** When a new sample is submitted for the same `system_code` and `category_code` as a `current` register row with intersecting areas (or project-wide), and `replacesSubmittalId` is not set, submit succeeds with a `warnings` member naming the overlapping references. It does not block, because two samples for one category and area can be legitimate.

### 3.4 Custody

Anyone with `approved_sample:edit` whose organisation is the responsible organisation, the holder or the consultant (A2) appends events through `POST /approved-samples/{approvedSampleId}/custody-events`. Guards: `place_kind` and `place_text` together; an event after `consumed_in_works`, `disposed` or `lost` is `422 CUSTODY_CLOSED`. The cache on the register row is updated in the same transaction under the row lock, so concurrent events cannot interleave. The label is an ADR-0017 document job with the `ref`, the material title, the category and a QR code. It shows **nothing that changes with a revision**, so it never needs reprinting after a re-approval.

### 3.5 The installed-material check

```mermaid
flowchart TD
    A[Participant on a walk picks a sample, a location and a photo] --> B{Result}
    B -->|matches| C[Check row recorded, terminal]
    B -->|differs| D[Same transaction: DeviationRegister.raise sample_mismatch]
    D --> E[Check row stores deviation_id]
    E --> F[Consultant assesses on the deviation, PR 83]
    F --> G[Accepted with conditions, then conditions closed]
    F --> H[Linked NCR, then NCR closed]
    G --> I[Deviation closed, mirror shows closed]
    H --> I
```

| Step | Who and permission | ABAC | Guards | Effects |
| --- | --- | --- | --- | --- |
| Create a check | Any participant with `material_check:create` | A1, A4 (the location must be one the caller may see) | The sample is visible, else `404`, and `current`, else `422 APPROVED_SAMPLE_NOT_CURRENT` naming `currentSampleId`. At least one `installed_photo` ready, else `422 MATERIAL_CHECK_PHOTO_REQUIRED`. For `differs`: aspects and a note, else `422 MATERIAL_CHECK_DIFFERENCE_REQUIRED`, and the caller must be allowed to raise a `sample_mismatch` deviation (section 8.1), else `403 FORBIDDEN` with nothing written | One transaction: the check row, the number, the audit event, the outbox event, and for `differs` the port call and the stored `deviation_id` |
| Assess, decide, require rework, close | Consultant, owner side and contractor, on the **deviation** | As PR #83 | R-DEV-5: closure needs a linked NCR or `accepted_with_conditions` with its conditions closed | Owned by PR #83. Nothing here |
| Mirror the status | The module, on `deviation.status_changed.v1`, through the definer function of section 2.6 | n/a | Matches `deviation_id` through the **non-unique** index `(tenant_id, project_id, deviation_id)`: one deviation can have several check rows, and one statement updates all of them. Idempotent on `event_id` | Updates `deviation_status` only |

A check is insert-only, so there is no `If-Match` on it. **`deviation_id` is not unique on `material_checks`.** PR #83's `DeviationRegister.raise` returns `created = false` and the same id when a second finder reports the same sample revision, clause and location while the deviation is open, so a second `differs` at that place creates **a second check row with the same `deviation_id` and no second deviation**, and its transaction must not fail. The second finder's photo stays on its own check row and is also attached to the existing deviation as `as_found` through the deviation port. A repeat after the deviation is `closed` creates a new deviation (PR #83 idempotency key, request VR-2, section 12.2, accepted).

## 4. How the engine is used

There is no new record type, template or engine request. Kind `material_sample` is the submittal record type with the template `02.submittal_review` and the six hooks of document control §4.4. Its kind-flagged `onClosed` calls the publication port of section 3.2. The decision form of the final step gains one optional text, `publishedConditions` (request DC-4): the conditions the approver chooses to publish, required for code B, under the money guard, and refused with `422 MONEY_IN_TEXT` otherwise. The seal tag is **not** part of the decision form: the consultant puts the tag on the physical sample after the decision and records it on the published version (section 5.2), and a work item reminds them. The check has no engine instance: its single decision is the deviation's, on PR #83's template `05.deviation`.

## 5. API

Base path `/v1/projects/{projectId}` (R5). Bodies are Zod schemas in `@pm/contracts`. JSON is camelCase (R1). Every mutation takes `If-Match` and every create or transition takes `Idempotency-Key` (R2, R6). Responses carry `rowVersion` and an `ETag`. Lists are cursor lists (`limit` default 50, maximum 200, explicit filters, a fixed sort allow-list). Each record carries `actions`, the transitions the caller may perform now. The API refuses to start if a route lacks a declared permission.

### 5.1 Sample submittals (GRT, for the chain)

The lifecycle routes are document control's (`POST /submittals/{id}:submit` and the rest). These are the sample-specific ones.

| Method and path | Permission | Notes |
| --- | --- | --- |
| `POST /material-samples` | `submittal:create` | Creates the draft submittal (kind `material_sample`) with `sample_details`, the first `sample_revision_details` and the usage rows atomically. Body `{disciplineId, wbsNodeId, specSection, handlerUserId, subcontractorOrgId?, details, revisionDetails, usageLocationNodeIds[], appliesProjectWide, replacesSubmittalId?}`. `REFERENCE_INVALID`, `MONEY_IN_TEXT`, `APPROVED_SAMPLE_NOT_CURRENT` |
| `GET /material-samples/{submittalId}` | `submittal:view` | The submittal with its details. **`404 NOT_FOUND` for anyone without a grant, the client side included** |
| `PATCH /material-samples/{submittalId}` and `PATCH .../revisions/{n}` | `submittal:edit` | Draft only. `If-Match` |
| `PUT /material-samples/{submittalId}/usage-locations` | `submittal:edit` | Draft only |
| `POST /submittals/{submittalId}/revisions/{n}/sample-log` | `submittal:edit` | A `{description, receivedOn, location}` entry |
| `POST /submittals/{submittalId}:submit` | `submittal:submit` | Adds `SAMPLE_SUBMITTER_NOT_RESPONSIBLE`, the required fields of section 2.3 and the `warnings` member of section 3.3 |

### 5.2 The published register, custody, tag and withdrawal (WSH)

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /approved-samples` | `approved_sample:view` | Filters `systemCode`, `categoryCode`, `status` (default `current`), `locationNodeId` with `locationMode` (`at` or `applicable`, section 7.3), `responsibleOrgId`, `q`. Each row: `ref`, titles, category, system, the current version summary (approval date, outcome and letter, manufacturer, model, specification section, approving organisation), a thumbnail of the first published photo, custody place, and the count of open mismatches |
| `GET /approved-samples/facets` | `approved_sample:view` | Counts by system, category and top-level area over the rows the caller may see. Fields are named `count`, never `total` (dashboards §2.1) |
| `GET /approved-samples/{approvedSampleId}` | `approved_sample:view` | The full card: every version with its facts, conditions text, seal tag and published photos (signed URLs, web renditions), areas, custody, the replacement chain |
| `PATCH /approved-samples/{approvedSampleId}/versions/{versionNo}` | `approved_sample:tag` | The **seal-tag and publication step**. Body `{sealTagRef?, publishDocumentVersionIds[]}`. `sealTagRef` is write-once (`SEAL_TAG_ALREADY_RECORDED`, `MONEY_IN_TEXT`). Each id in `publishDocumentVersionIds` must be an uploaded `sample_approved` file of that revision that has its upload confirmation, else `422 APPROVED_PHOTO_NOT_CONFIRMED`, and an id that is missing or hidden is `422 REFERENCE_INVALID`. The service then calls `MaterialSamples.publishFile` for each file in the same transaction. `If-Match` |
| `POST /approved-samples/{approvedSampleId}/publications/{publicationLinkId}:retract` | `approved_sample:retract` | `{reason}`. Calls the definer function of section 2.4. `If-Match`. A path id that is missing or hidden is `404` |
| `PUT /approved-samples/{approvedSampleId}/areas` | `approved_sample:edit` | `{locationNodeIds[], appliesProjectWide}`. `If-Match`. At least one area or project-wide, else `VALIDATION_FAILED` |
| `GET`, `POST /approved-samples/{approvedSampleId}/custody-events` | `approved_sample:view`, `approved_sample:edit` | `CUSTODY_CLOSED`, `MONEY_IN_TEXT`, `REFERENCE_INVALID` |
| `POST /approved-samples/{approvedSampleId}:withdraw` | `approved_sample:withdraw` | `{reason}`. `If-Match`. `APPROVED_SAMPLE_NOT_CURRENT` |
| `GET /approved-samples/{approvedSampleId}/label` | `approved_sample:view` | An ADR-0017 document job (conventions §8.2): the label PDF with the reference, title, category and a QR |
| `GET /approved-samples/{approvedSampleId}/checks` | `material_check:view` | The checks against this sample, newest first, with the mirrored deviation status |

Approved photos are attached to the **GRT revision** with the generic attachment routes of ADR-0007 (`attachment:add` plus `approved_sample:edit`), role `sample_approved`, as the insert-only exception of request DC-3. The upload body carries `noPriceVisibleConfirmed: true` (anything else is `VALIDATION_FAILED`), which is stored in `sample_approved_photo_confirmations` and audited. **Upload does not publish.** The consultant publishes the file in the seal-tag step above. A published photo is read only through the register, and a retracted one answers `404`.

### 5.3 Installed-material checks

| Method and path | Permission | Notes |
| --- | --- | --- |
| `POST /material-checks` | `material_check:create` | Body `{approvedSampleId, locationNodeId, locationNote?, result, differsAspects?, note?, noteLang?, photoDocumentVersionIds[], severity?}`. `severity` (`minor`, `major`, `critical`) goes to the deviation for a `differs`, default `major`. A body id that is missing or hidden is `422 REFERENCE_INVALID`. `APPROVED_SAMPLE_NOT_CURRENT`, `MATERIAL_CHECK_PHOTO_REQUIRED`, `MATERIAL_CHECK_DIFFERENCE_REQUIRED`, `ATTACHMENT_NOT_READY`, `MONEY_IN_TEXT`, `FORBIDDEN` |
| `GET /material-checks`, `GET /material-checks/{materialCheckId}` | `material_check:view` | Filters `result`, `approvedSampleId`, `locationNodeId`, `checkedByMe`, `deviationStatus` |

Assessment, rework, withdrawal of a wrong report and closure are the routes of the deviation (PR #83 §11.3). This module has no triage route.

### 5.4 Errors

All business rules are `422` with their own top-level `code` (R3), registered in `PROBLEM_CODES` with English and Arabic titles. Extension members are camelCase and carry ids only.

| Code | Status | When |
| --- | --- | --- |
| `SAMPLE_SUBMITTER_NOT_RESPONSIBLE` | 422 | R-SMP-1 |
| `APPROVED_SAMPLE_NOT_CURRENT` | 422 | A check, a replacement pointer or a withdrawal on a sample that is not `current`. Extension `currentSampleId` when visible |
| `SEAL_TAG_ALREADY_RECORDED` | 422 | A second tag on a version |
| `SAMPLE_PHOTO_RETRACTED` | 422 | A publication link for a document version that was retracted. A new upload is needed |
| `APPROVED_PHOTO_NOT_CONFIRMED` | 422 | Publishing a `sample_approved` file that has no stored "no price visible" confirmation, or is not an uploaded file of that revision |
| `CUSTODY_CLOSED` | 422 | An event after `consumed_in_works`, `disposed` or `lost` |
| `MATERIAL_CHECK_PHOTO_REQUIRED` | 422 | A check without a ready `installed_photo` |
| `MATERIAL_CHECK_DIFFERENCE_REQUIRED` | 422 | `differs` without aspects or a note |

Reused: `REFERENCE_INVALID`, `NOT_FOUND`, `FORBIDDEN`, `VALIDATION_FAILED`, `STALE_VERSION`, `IDEMPOTENCY_IN_PROGRESS`, `IDEMPOTENCY_KEY_REUSED`, `RESUBMISSION_ACTIONS_OPEN`, `STAMP_NOT_CONFIGURED`, `ROUTE_UNRESOLVED`, `ROUTE_AMBIGUOUS`, `MONEY_IN_TEXT`, `ATTACHMENT_NOT_READY`, and the `DEVIATION_*` codes of PR #83 which the port call passes through. There is no `CONFLICT`, `ALREADY_EXISTS`, `INVALID_STATE_TRANSITION`, `BUSINESS_RULE_VIOLATION` or `POLICY_DENIED`.

## 6. Events, ports, notifications and work items

### 6.1 Events produced (ADR-0013, thin)

Ids, versions and status codes only. No note, name or amount, no CON id (R7). Written to the outbox in the producing transaction. Event ids are assigned in the integration-map edit (request EV-S1).

| Event | Trigger | Thin payload | Consumers |
| --- | --- | --- | --- |
| E-11 `submittal.approved.v1` with `kind = 'material_sample'` | Approval (document control produces it) | As PR #69 | Spec 04 and spec 06 consumers |
| `approved_sample.published.v1` | A version is published (first or later) | `approvedSampleId`, `ref`, `versionNo`, `systemCode`, `categoryCode`, `responsibleOrgId` | Planner (type `approved_sample.listed`), dashboards cache (W42), search |
| `approved_sample.status_changed.v1` | Superseded or withdrawn | `approvedSampleId`, `ref`, `status`, `supersededBySampleId?` | Planner, dashboards, search |
| `material_check.recorded.v1` | A check is created | `materialCheckId`, `approvedSampleId`, `result`, `locationNodeId`, `deviationId?` | Dashboards, search |
| `work_item.upserted.v1`, `work_item.closed.v1` (E-03) | Section 6.4 | Per the catalogue | My Work |

### 6.2 Events consumed

| Event | Producer | What this module does |
| --- | --- | --- |
| E-04 `document.ready.v1` | Documents | Marks photos ready |
| `deviation.status_changed.v1` | Deviation register (PR #83 §9.1) | Updates `material_checks.deviation_status` for the matching `deviation_id`. Idempotent on `event_id`. Never changes a deviation |
| E-07 `participant.status_changed.v1` | Tenancy | A suspended participant cannot create checks (the policy service refuses) |
| E-08 `project.status_changed.v1` | Projects | On closed the register and the checks are read-only |

### 6.3 Ports

| Port | Direction | Contract |
| --- | --- | --- |
| `MaterialSamples.publishApproved(tx, input)` | **Provided** to document control | The publication of section 3.2, **called by the kind-flagged `onClosed` hook of document control** on outcome A or B. Idempotent. Runs in the engine's transaction. Writes only this module's WSH rows and the `sample_submitted` publication links, and audits each publication |
| `MaterialSamples.publishFile(tx, input)` | **Provided** (one name, `publishFile`) | Publishes one confirmed `sample_approved` file. **Its only caller is this module's own seal-tag step** (`PATCH .../versions/{versionNo}`), never document control and never an upload. Checks the upload confirmation, that the document version was never retracted (else `SAMPLE_PHOTO_RETRACTED`), the parent outcome and the role, then writes the insert-only link and the audit event |
| `DeviationRegister.raise(tx, input)` | **Required** (PR #83 §9.3) | Called inside the check transaction for `differs`. Input: `sourceKind = 'sample_mismatch'`, `sourceRecordId` = the sample's `submittal_id`, `sourceRevisionNo` and `approvedSampleRevisionId` from the version row, `specSectionRef` from the version, `severity`, `category` (`material_substitution` when the aspects include manufacturer or model, else `finish_or_appearance`), `wbsNodeId`, `locationId`, `disciplineId`, `hasCost: false`. It takes the raiser from the caller's context, writes only its WSH row and links, and returns `{deviationId, created}`. No amount crosses |
| `ApprovedSamples.approvedFacts(tx, approvedSampleId)` | **Provided** to the quality module | The current version's `manufacturer`, `modelRef`, `colourFinish` and `ref`, under the caller's scope. MIR applies its R-11 comparison to them (request QR-2) |
| `ApprovedSamples.forLocation(viewer, locationNodeId)` | **Provided** | The `current` samples applicable at a node (section 7.3) |
| `ApprovedSamples.get(sampleId)` | **Provided** to the quality module | The reference, the current version number and id, the status and the responsible organisation of one approved sample, under the caller's scope. No CON data (the register has none). Quality uses it to validate the ids of its `ncr_sample_links` row (quality §2.6, request EV-9). Quality's link table is class WSH, the same class as `approved_samples`, as quality §2.6 says |
| `Inspections.mirsForSample(viewer, approvedSampleId)` | **Required** from quality (request QR-2) | MIRs linked to this sample, with result, for the card |
| `NumberingService.allocateNumber` | Required | Record type `material_check`. The submittal `ref` is document control's |
| `WorkflowEngine`, `WorkItemSource`, `registerNotificationType`, `AuditService.record`, `PolicyService`, `CalendarService`, `DocumentsService`, `OutboxPublisher`, `DocumentJobs.submit` | Required | As in document control §5.3 |

### 6.4 Work items (My Work, ADR-0015 `WorkItemSource`, source `samples.<type>`)

| Item | Assignee | Opens | Closes | Due |
| --- | --- | --- | --- | --- |
| Record custody and attach approved photos | Responsible organisation's QA/QC and document controller. **If the responsible organisation is not a grantee of the closed revision** (a main contractor submitted for its subcontractor), the **submitter** attaches the approved photos and the item goes to the submitter instead | At approval, when there is no custody event or no `sample_approved` photo on the approved revision | A custody event and at least one `sample_approved` upload with its confirmation exist | 3 working days |
| Confirm the approved photos for publication | Resident engineer of the approving consultant | When an `sample_approved` upload with its confirmation exists and is not published | Each confirmed file is published or left out by the consultant | 3 working days |
| Record the seal tag | Resident engineer of the approving consultant | At approval | `seal_tag_ref` set | 3 working days |

Due dates come only from the calendar service. An item past its due date is overdue at read time, and a periodic job publishes `work_item.upserted` once when it turns overdue (document control §4.6). The assessment of a mismatch is a work item of the deviation's engine step (PR #83).

### 6.5 Notifications (ADR-0015 planner)

This module has no send call. It registers these types at boot with `registerNotificationType` (none is `commercial`), and the planner applies `canView` per recipient and per-user preferences. Bodies carry references, states and a link, never a note.

| Type | Triggered by | Audience hint | Class |
| --- | --- | --- | --- |
| `approved_sample.listed` | `approved_sample.published.v1` | Client side (developer, PMC, cost consultant), consultants of the discipline, the responsible organisation, the main contractor | In-app, daily email digest by default |
| `approved_sample.status_changed` | `approved_sample.status_changed.v1` | The same, plus anyone with an open mismatch on it | In-app and email |

A mismatch is announced by the deviation module's own types (PR #83 §9.4), so a "differs" is not notified twice. A static check fails the build if this module imports a mail, push or socket client.

## 7. Cross-cutting

### 7.1 Attachments and the "no price in photos" rule (L-016, ADR-0007, L-039)

Files live in the documents module only (R-40). Photos of the sample live on the GRT submittal revision, and the **only** way a WSH row reaches them is a publication link (section 2.4). Roles: `sample_submitted`, `sample_approved` (PR #69), `datasheet`, `test_report`, `compliance_statement`, and `installed_photo` on a check (new, request ADR7-1). A sample submittal has `pricing = 'none'`, so the CON file rules of document control §2.5.6 never trigger. The attachments `grt_` sibling table (links for GRT parents, R9) is a **hard prerequisite** of MS-1 and MS-2 (section 11).

**Risk.** A photo can show a price tag, a supplier quotation on the sample, or a rate on a packing label, and no database guard sees it, and the register shows photos to the whole project. Publication links are insert-only, so the design needs both a gate before publication and a takedown after it. The controls: (1) the **uploader rule**: each `sample_submitted` set carries `photos_price_free_confirmed` at submit, and **every `sample_approved` upload carries its own "no price visible" confirmation**, stored and audited; (2) the main contractor and consultant reviewers see every submitted photo before approval and can return the sample with code C for a visible price; (3) **a `sample_approved` file is published only when the consultant confirms it in the seal-tag step**, never on upload, one audited publication per file, and datasheets and test reports never are; (4) **takedown**: the consultant can retract a published file with an insert-only retraction row, honoured by every read path, so a photo that shows a quotation can be removed without breaking insert-only; (5) the web renditions the register serves have metadata (EXIF position, device) removed, and an original is downloadable only with `document:download`. A price that still gets through is a human error, bounded by the retraction and traceable through the audit log, and it is not detected automatically in R1.

### 7.2 Audit

Identifiers and hashes only (spec 01 R-37). Action names: `submittal.submitted` (document control), `approved_sample.published` (one per file and one per version, with document version ids and hashes), `approved_sample.superseded`, `approved_sample.withdrawn`, `approved_sample.tag_recorded`, `approved_sample.areas_changed`, `approved_sample.custody_recorded`, `approved_sample.label_printed`, `material_check.recorded`. A failed audit write fails the command (Standards §4).

### 7.3 The site-walk read and the label QR

`GET /approved-samples?locationNodeId=X&locationMode=applicable` returns the `current` samples whose areas are the node **or an ancestor** of it, plus project-wide samples:

```sql
SELECT s.*
FROM approved_samples s
WHERE s.tenant_id = $1 AND s.project_id = $2 AND s.status = 'current'
  AND (s.applies_project_wide
       OR EXISTS (SELECT 1
                  FROM approved_sample_areas a
                  JOIN lbs_nodes n ON n.tenant_id = a.tenant_id AND n.id = a.location_node_id
                  WHERE a.tenant_id = s.tenant_id AND a.approved_sample_id = s.id
                    AND starts_with($3, n.path)));   -- $3 is the path of node X
```

This is a query, so the `OR` is allowed (R9 bans it in policies). The ancestor test uses `starts_with` and never `LIKE`, because the project rule is that path queries use the leakproof function under row security. The node path column is named in the project-structure slice. `locationMode=at` returns only exact matches.

**QR.** The platform owns `qr_tokens` and the resolver (ADR-0010 D2). This module registers the target kind `approved_sample` and implements `describe(target, principal)`: `current` returns the card, `superseded` returns "Superseded by `<ref>`" with the date, `withdrawn` returns "Withdrawn". The adapter runs only after the resolver has authenticated the user and the policy service has allowed `qr_code:scan` and `approved_sample:view`. A denial returns the uniform not-valid response and no data. A label QR never opens an anonymous page (L-033).

### 7.4 Search (U-02)

A search document per approved sample version and per check, written in the same transaction, filtered per record by the caller's view check (`search:query`). Indexed for a sample: `ref`, titles, category, system, manufacturer, model, colour and finish, specification section, BOQ item code, area names, status, seal tag reference, custody place, conditions text. For a check: reference, sample reference, location path, result, aspects, deviation status. **Excluded:** check notes (free text, found by id only), and everything on the GRT submittal (the document control search rules apply to it). Nothing indexed can hold money.

### 7.5 Dashboards (PR #76)

**One** widget. The mismatch half of the owner's question is answered by W40 "Specification deviations" of PR #83, which already shows open deviations by source and severity.

| Widget | Shows | Data class | Requires | Release |
| --- | --- | --- | --- | --- |
| **W42 Approved samples** | Count of current samples by system, the latest approved samples with a thumbnail, reference, approval date and specification section, and the number of open `sample_mismatch` deviations on them (through the deviation module, scoped to the viewer) | L, a live read of the register | `approved_sample:view` | R1 |

**ID check.** PR #76 defines W01 to W39. PR #83 asks for W40 and W41. **W42 collides with neither.** The leader places W42 in PARTIES.md (request DR-1), and PR #83's owner is asked to add a `sourceKind` facet to W40 so "sample mismatches" is one click on the owner's dashboard. W42 has no field named `total*` and every count is scoped to the viewer (dashboards §2.1, §3.5). Placement (dashboards §2.4): `developer`, `pmc`, `cost_consultant`, `lead_consultant`, `supervision_consultant`, `design_subconsultant`, `main_contractor`; the client oversight dashboard (dashboards §2.6) gets it too.

### 7.6 Screens (for the web slices, mobile first)

- **Site walk (mobile):** pick the location (or scan a label), see the applicable samples with photos, tap one, take a photo, press "Matches" or "Differs" (aspects as tick boxes, a note), send. A "differs" opens the deviation and shows its reference.
- **Gallery:** cards grouped by system, filter by area and category, a sample page with photos, specification section, manufacturer and model, approval date and outcome, conditions, seal tag, where it is kept, and the checks made against it with their deviation status.
- **Sample submittal wizard (contractor):** material details, usage areas, photos with the no-price confirmation, attachments, submit. Review uses the review workspace of document control.

### 7.7 Security notes (STRIDE, short)

| Threat | Control |
| --- | --- |
| Review content, pending photos or datasheets reach the client | Publication copies an allow-listed field set and links only to the approved revision's two photo roles. A unit test enumerates published columns. The submittal and its revision answer `404` to a non-grantee. Tests AC-MS-4, 5, 23 |
| A publication link used to widen access | Insert-only, created only by the port, roles and parent outcome checked, each audited, listed in the fitness registry. A mutation check removes the role check |
| A price reaches the whole project | No money columns, the money guard, no datasheet publication, the uploader rule and reviewer check of section 7.1. A BOQ code is shown, an amount never (L-039). Test AC-MS-17 |
| Forged or mistaken check | Authenticated participant, server time, immutable evidence, photos hashed by ADR-0007, a wrong "differs" is withdrawn on the deviation, per-user rate limit (conventions §8.4) |
| A client creates a deviation without the right | The check transaction runs the port under the finder's own permissions. Without `deviation:create` for `sample_mismatch` the whole command is `403` |
| Location leak through photos | EXIF stripped from served renditions. Originals need `document:download` |
| Repudiation | Audit event with actor, time, document hashes and the deviation id |

## 8. Permissions and catalogue requests

No permission string is used before it exists. Every name below is in the spec 01 §3.3 catalogue or a request (section 8.2).

### 8.1 What each role does

| Role (party) | Does | Permissions |
| --- | --- | --- |
| Site engineer, document controller (contractor, subcontractor) | Creates and submits samples, records custody, attaches approved photos, records a check | `submittal:create`, `edit`, `submit`, `view`; `approved_sample:view`, `edit`; `material_check:view`, `create` |
| Contractor project manager, QA/QC | Views, records checks, custody | `approved_sample:view`, `edit`; `material_check:view`, `create` |
| Resident engineer, discipline reviewer (consultant) | Reviews and approves, records the seal tag, withdraws an approval, assesses mismatches on the deviation | `submittal:review`, `approve`, `reject`; `approved_sample:view`, `edit`, `tag`, `withdraw`, `retract`; `material_check:view`, `create`; `deviation:*` per PR #83 |
| Project director, developer representative (developer), PMC representative | Read the register, record checks on a walk, raise a `sample_mismatch` deviation | `approved_sample:view`; `material_check:view`, `create`; `deviation:create` for `sample_mismatch` only (PR #83 §13) |
| Cost consultant (PQS) | Reads the register, may record a check | `approved_sample:view`; `material_check:view`, `create`; `deviation:create` for `sample_mismatch` only |
| Labourer, kiosk user | Nothing. Labourers report through their foreman (L-032) | none |

A subcontractor who finds a mismatch has `deviation:create` limited to `sample_mismatch`, **as PR #83 (merged) now gives the subcontractor class** (domestic and nominated subcontractors, including a foreman), together with the owner side and the consultant and contractor classes. Any other source kind is `403 FORBIDDEN` for them. The catalogue follow-up for spec 01 is request VR-1 in section 8.2.

### 8.2 Catalogue requests for the spec 01 edit

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

| ID | Request | Interim |
| --- | --- | --- |
| CR-S1 | New resource `approved_sample` with actions `view`, `edit`, `tag`, `withdraw`, `retract`, release R1. `view` for every class that logs in, `edit` for the contractor, subcontractor and consultant classes, `tag`, `withdraw` and `retract` for the consultant class only | None. The register slices wait |
| CR-S2 | New resource `material_check` with actions `view`, `create`, release R1. `create` for every class that logs in | None. The check slice waits |
| CR-S3 | `qr_code` target kind `approved_sample` (ADR-0010 D2) | The label prints without a QR until it lands |
| CR-S4 | ADR-0007 role registry: `installed_photo` | None |
| CR-S5 | Numbering record type `material_check`, prefix `MCK` (check for a collision with other prefixes in the integration map) | None |

## 9. Acceptance criteria and tests

Every slice runs T-common of document control §8: the registry lists each new table with one class and `FORCE` on, the cross-tenant matrix ST-02, the cross-party matrix ST-05, hidden-record route tests (path id `404 NOT_FOUND`, body id `422 REFERENCE_INVALID`, visible forbidden `403 FORBIDDEN`, the same body and timing for hidden and missing), the migration test with a restore note, and audit atomicity. Integration tests run in CI only (this container has no Docker).

| ID | Given, when, then |
| --- | --- |
| AC-MS-1 | **Submit rules.** A draft without a ready `sample_submitted` file, without `photos_price_free_confirmed`, without a datasheet (kind `physical_sample`), or without a usage location while not project-wide is refused with `VALIDATION_FAILED` naming the field. A `mock_up` without a datasheet passes |
| AC-MS-2 | **Responsible organisation.** A subcontractor submits for its own scope: allowed. The main contractor submits for its subcontractor: allowed. A sibling subcontractor submits for another: `SAMPLE_SUBMITTER_NOT_RESPONSIBLE` |
| AC-MS-3 | **Same engine and publication.** A sample goes submitter, main contractor, consultant. On approval, in the decision transaction, the register row and version exist with the allow-listed snapshot, the areas are copied, the `sample_submitted` publication links exist (each audited), the first custody event is seeded and the work items are open. A forced failure in the publication port rolls the decision back (mutation test: remove the port call and the test fails) |
| AC-MS-4 | **Nothing before approval, nothing beyond the allow-list.** Before approval no register row, no publication link and no audit publication exist, and the developer representative and the PMC get `404` for the submittal. After approval a test enumerates every column of the published tables and fails if one is outside the allow-list, and a fixture comment, markup, action, step and datasheet are unreachable through every register route |
| AC-MS-5 | **Client sees approved.** After approval, the developer representative, PMC and cost consultant see the sample through the register: facts, specification section, approval date, outcome and letter, conditions, seal tag, custody, areas and the published photos. A rejected or returned revision publishes nothing |
| AC-MS-6 | **Stable reference.** A sample approved at revision 0 and again at revision 1 keeps its `ref` and label. The card shows two versions, each with its facts, conditions and published photos, and version 1's publication links are unchanged |
| AC-MS-7 | **Replacement.** A new sample with `replacesSubmittalId` leaves the old register row `current` until the new one is approved, then `superseded` in the same transaction, written only by the port. A replacement of a non-current sample is `APPROVED_SAMPLE_NOT_CURRENT`. A rejected or withdrawn replacement leaves the old sample `current`. Scanning the old label shows "Superseded by" |
| AC-MS-8 | **A later rejection ends the approval.** A rejected later revision of an approved sample leaves the entry no longer current and publishes nothing. Owed: built with revising after an approval (section 12.5) |
| AC-MS-9 | **Seal tag.** The consultant records the tag once per version. A second attempt is `SEAL_TAG_ALREADY_RECORDED`. A contractor gets `403` |
| AC-MS-10 | **Custody.** Events append with a place. Concurrent events get distinct `seq`. The cache equals the last event (drift test, and a mutation check that removes the cache update). An event after `disposed` is `CUSTODY_CLOSED`. UPDATE and DELETE are refused for every role |
| AC-MS-11 | **Gallery filters and facets.** Filters return the right rows. Facet counts equal the rows the caller may see, and no unpublished sample is counted (aggregate-leak test with a pending sample in the project) |
| AC-MS-12 | **Site walk.** A sample approved for "Level 12" is returned at a unit on Level 12 and not on Level 13. A project-wide sample is returned everywhere. `locationMode=at` returns exact matches only |
| AC-MS-13 | **Check, matches.** A client creates a `matches` check with a photo: a `MCK` reference, no deviation, one audit event. Without a photo: `MATERIAL_CHECK_PHOTO_REQUIRED` |
| AC-MS-14 | **Check, differs raises the deviation.** A client creates a `differs` check with aspects, a note and a photo: in the same transaction `DeviationRegister.raise` is called once with `sourceKind = 'sample_mismatch'`, the sample's `submittalId`, the version's revision number and `approvedSampleRevisionId`, and no amount, and the check stores the `deviation_id`. Without aspects or a note: `MATERIAL_CHECK_DIFFERENCE_REQUIRED`. A caller without `deviation:create` for `sample_mismatch` gets `403` and no row is written |
| AC-MS-15 | **No "no action", no triage here.** The module has no dismissal route and no state that closes a mismatch. The mirror moves only on `deviation.status_changed.v1`. A deviation that PR #83 refuses to close without a linked NCR or accepted conditions (R-DEV-5) stays `under_assessment` in the mirror |
| AC-MS-16 | **Mirror and replay.** Replaying the same status event changes nothing. An unknown `deviation_id` is ignored and logged. The mirror never writes to the deviation |
| AC-MS-17 | **No money.** The fitness test finds no money column in any table of this design. The money guard refuses a price in a note, a place, a BOQ item code or the conditions text. As the cost consultant, no endpoint, search result, export, notification, work item or widget returns an amount or a CON id. A sample whose `boq_item_ref` belongs to a subcontract BOQ shows the code and nothing else (L-039) |
| AC-MS-18 | **Evidence is immutable.** An UPDATE of any column of a check except `deviation_status` is refused by the trigger for every role. Only the definer function of its dedicated NOLOGIN role may set `deviation_status` (mutation test: grant `UPDATE` on the column to `pm_app`, or drop the `TO` policy, and the test fails). DELETE is refused |
| AC-MS-19 | **Not current.** A check against a superseded or withdrawn sample is `APPROVED_SAMPLE_NOT_CURRENT` and names the replacement |
| AC-MS-20 | **Hidden sample.** A caller from another project, or a record-only party, asking for a sample gets `404 NOT_FOUND`. A check body naming it: `422 REFERENCE_INVALID`, the same body and timing as a missing id |
| AC-MS-21 | **MIR.** With a MIR linked to an approved sample, `approvedFacts` feeds the R-11 comparison, and a differing brand or model makes `approved` impossible with `MIR_MAS_MISMATCH` (quality code) |
| AC-MS-22 | **Notifications only through the planner.** The static check finds no direct send. Each registered type renders in English and Arabic. A recipient who cannot view the sample gets nothing. A "differs" produces no notification from this module |
| AC-MS-23 | **Published photos for a non-grantee.** The developer representative (not a grantee of the submittal) opens the published `sample_submitted` and `sample_approved` photos **through the register** and gets `404` for `GET /material-samples/{submittalId}`, for the revision and for every unpublished file of it (a datasheet, a test report, a photo of a pending revision). **(a) An uploaded `sample_approved` file with its confirmation but not yet confirmed by the consultant is not served** (`404`) and is not in the register. **(b) A `sample_approved` file without an upload confirmation cannot be published** (`APPROVED_PHOTO_NOT_CONFIRMED`). **(c)** After the consultant confirms it in the seal-tag step it is readable through the register and an audit publication exists. **(d) A retracted file returns `404`** (and republishing the same document version is `SAMPLE_PHOTO_RETRACTED`) on the card, the list thumbnail (the next published photo is used), the signed URL, the QR card, search and the W42 widget, the link row and the GRT file are unchanged, and a retraction audit event exists. A caller without `approved_sample:retract` cannot retract (`403`), and `pm_app` cannot insert a retraction directly (mutation test). The served rendition has no EXIF position (a fixture image with GPS data). An original needs `document:download`, so a viewer without it gets `403`. After withdrawal of the sample the published photos stay readable and the card shows "withdrawn" |
| AC-MS-24 | **Publication links are the only exception.** The fitness test finds exactly one WSH-to-GRT file path, the publication links, insert-only, in the two roles. A mutation that adds a third role, lets a link be updated or deleted, creates a link for a revision that closed C or D, or lets `publishFile` run from an upload instead of the seal-tag step, fails the build |
| AC-MS-25 | **`ApprovedSamples.get`.** For a visible sample it returns the reference, the status, the responsible organisation, the current version number and the **current version id**, and nothing else. A hidden or unknown id returns `404 NOT_FOUND`. A sample id from another project returns `404` (it is project-scoped). The response and the table it reads hold no CON data (a test inspects the columns) |
| AC-MS-26 | **QR.** The label QR of a current sample opens the card for a permitted user. Signed out it reveals nothing. Superseded and withdrawn show their status. Unknown, malformed and revoked tokens give one uniform response |
| AC-MS-27 | **Dashboard.** W42 renders per section 7.5, is absent (`404`) for a caller without the permission, and has scoped counts with no `total*` field |
| AC-MS-28 | **Uploader rule.** Submit with `photos_price_free_confirmed = false` is refused. The confirmation is stored with the revision and the submitter's identity |
| AC-MS-29 | **Second finder, same place.** A first `differs` at a location raises one deviation. While it is open, a second `differs` at the same sample revision and location creates a second `material_checks` row with the same `deviation_id` and **no second deviation**, returns `201`, keeps its own photo and note, and attaches the photo to the existing deviation as `as_found` through the port. One status event updates both rows. After the deviation is `closed`, a repeat creates a new deviation. A mutation that makes `deviation_id` unique fails this test |

Named mutation checks for the independent reviewer: remove the publication port call (AC-MS-3); add a column outside the allow-list to a published table (AC-MS-4); drop the immutability trigger on `material_checks` (AC-MS-18); grant `pm_app` write access to `deviation_status` (AC-MS-18); write the old sample's status at draft time instead of at approval (AC-MS-7); allow a publication link for outcome C, or publish a `sample_approved` file on upload (AC-MS-24); let `pm_app` insert a retraction, or skip the retraction check in one read path (AC-MS-23); drop `starts_with` for a prefix `LIKE` (AC-MS-12, leakproof lint); call the deviation port outside the check transaction (AC-MS-14).

## 10. Demo seed

The demo project is the synthetic "Larkspur Heights Tower" of `docs/design/demo-seed/` (on PR #82, until it merges). This design adds one file, `15-provisional-material-samples.yaml` (slots 06, 12 and 13 belong to the organisation, responsibility and emergency files), and asks for the schema and the checker to learn two new top-level keys (`material_samples`, `material_checks`) in slice MS-7. Everything is fictional, dates are whole-day offsets from the clone day, and no price appears (L-039). The deviation belongs to PR #83's seed (`deviations`), and the check refers to it by id. The `ref` is the submittal's own reference, with the type code of document control.

```yaml
# Material samples (kind material_sample): three approved and published, two in review.
material_samples:
  - id: 'smp-001'
    ref: 'SUB-LH-SMP-0001'
    title: 'Porcelain floor tile 600x600, matt grey'
    category: 'tiles'
    system: 'architectural_finishes'
    manufacturer: 'Quarrybank Tiles'
    supplier_company: 'sup-coral-boards'
    model_ref: 'DC-P600-MG'
    spec_section: '09 30 13'
    boq_item_ref: 'B-9.3.1'
    responsible_company: 'gc-ironbark'
    submitted_by: 'u-dina'
    status: 'approved'
    approved_by_company: 'lead-alder-finch'
    approved_day: -48
    review_code: 'A'
    seal_tag_ref: 'AF-RE-0412'
    areas: ['L1 to L10 apartments, wet areas']
    custody:
      place_kind: 'sample_room'
      place_text: 'Sample room SR-1, shelf B2'
      holder_company: 'gc-ironbark'
    published_photos: ['sample_submitted, 3 views', 'sample_approved, tagged sample']
  - id: 'smp-002'
    ref: 'SUB-LH-SMP-0002'
    title: 'Wall-hung WC and basin set, white'
    category: 'sanitary_ware'
    system: 'plumbing_sanitary'
    manufacturer: 'Porcelle Sanitary'
    model_ref: 'MS-WH-200'
    spec_section: '22 40 00'
    boq_item_ref: 'B-22.4.2'
    responsible_company: 'dom-palmcool-mep'
    submitted_by: 'u-tomas'
    status: 'approved'
    approved_by_company: 'lead-alder-finch'
    approved_day: -30
    review_code: 'B'
    conditions_text: 'Concealed cistern access panel to be 300 mm square, as agreed on site.'
    seal_tag_ref: 'AF-RE-0431'
    areas: ['L1 to L10 apartments, bathrooms']
    custody:
      place_kind: 'sample_board'
      place_text: 'Sanitary board, site office, panel 3'
      holder_company: 'dom-palmcool-mep'
    published_photos: ['sample_submitted, 2 views', 'sample_approved, tagged sample']
  - id: 'smp-003'
    ref: 'SUB-LH-SMP-0003'
    title: 'Recessed LED downlight, 3000 K, 90 mm cut-out'
    category: 'light_fittings'
    system: 'electrical_lighting'
    manufacturer: 'Halcyon Luminaires'
    model_ref: 'LL-DL90-30'
    spec_section: '26 51 00'
    boq_item_ref: 'B-26.5.4'
    responsible_company: 'dom-palmcool-mep'
    submitted_by: 'u-tomas'
    status: 'approved'
    approved_by_company: 'lead-alder-finch'
    approved_day: -22
    review_code: 'A'
    seal_tag_ref: 'AF-RE-0447'
    areas: ['L1 to L3 corridors']
    custody:
      place_kind: 'sample_board'
      place_text: 'Lighting board, site office, panel 1'
      holder_company: 'dom-palmcool-mep'
    published_photos: ['sample_submitted, 2 views', 'sample_approved, tagged sample']
  - id: 'smp-004'
    ref: null
    title: 'Ceramic basin mixer, brushed nickel'
    category: 'sanitary_ware'
    system: 'plumbing_sanitary'
    manufacturer: 'Porcelle Sanitary'
    model_ref: 'MS-MX-31'
    spec_section: '22 40 00'
    boq_item_ref: 'B-22.4.3'
    responsible_company: 'dom-palmcool-mep'
    submitted_by: 'u-tomas'
    status: 'in_review'
    submitted_day: -3
    note: 'Not published. Invisible to the client personas and absent from the register until approved.'
  - id: 'smp-005'
    ref: null
    title: 'Porcelain wall tile 300x600, white satin'
    category: 'tiles'
    system: 'architectural_finishes'
    manufacturer: 'Quarrybank Tiles'
    model_ref: 'DC-W36-WS'
    spec_section: '09 30 13'
    boq_item_ref: 'B-9.3.2'
    responsible_company: 'gc-ironbark'
    submitted_by: 'u-dina'
    status: 'in_review'
    submitted_day: -4
    note: 'The tile the lead consultant approves in demo story DS-4.'
# One mismatch found by the client on a walk. The deviation is PR 83's record.
material_checks:
  - id: 'mck-001'
    number: 'MCK-LH-0001'
    sample: 'smp-003'
    approved_version: 1
    location: 'L2 corridor, east end'
    checked_by: 'u-nadia'
    checked_day: -1
    result: 'differs'
    differs_aspects: ['manufacturer', 'model']
    note: 'Fitting in the ceiling has a different brand and a cooler light than the board sample.'
    deviation:
      source_kind: 'sample_mismatch'
      status: 'raised'
      severity: 'major'
```

The seed gives the register three systems (finishes, plumbing, lighting). The plumbing set was approved with comments (code B) with a published condition, so it shows the conditions text and, on the chain side, the comment actions of document control. Two samples are still in review and are not in the register, so the client personas cannot see them. The wall tile is the one the lead consultant approves in demo story DS-4. The mismatch is one the client persona `u-nadia` found on a walk, and its deviation waits for the consultant `u-ibrahim` to assess on PR #83's screen. Demo photos are generated placeholder images, never real product photos, with no brand logos and no price anywhere.

## 11. Slice plan

Each slice is one PR (Standards §14), with a forward-only migration, tests first and T-common. Prerequisites (not built here): the tenancy core and grant functions, the audit log, `@pm/policy`, the documents module, **the attachments `grt_` sibling table** (links for GRT parents, R9, a **hard prerequisite of MS-1 and MS-2** because the photos live on the GRT revision), the engine, the calendar service, the outbox, `NumberingService`, LBS tables with a node path, document control slices DC-3 (submittal core), DC-4 (actions and the gate) and DC-5 (chain settings and the kind-flagged `onClosed` hook), and, for MS-5, the deviation register with source kind `sample_mismatch` (PR #83 slices).

| Slice | Content | Migrations | Tests beyond T-common |
| --- | --- | --- | --- |
| MS-0 Foundations | Module skeletons, problem codes in `@pm/contracts`, registry entries including the publication-link category, the role `installed_photo`, numbering registration of `material_check`, catalogue requests CR-S1 to CR-S5 landed in spec 01, DC-2 to DC-4 landed in document control | none | Catalogue check: every permission used exists. Problem-code catalogue test |
| MS-1 Sample submittal | `sample_details`, `sample_revision_details`, `sample_usage_locations`, the facade routes, the submit rules, the sample-log route | `ms_sample_submittal` | AC-MS-1, 2, 28. Kind registered. Needs the attachments `grt_` sibling |
| MS-2 Publication | `approved_samples`, versions, areas, the publication port with its links, supersession, withdrawal, work items, events | `ms_publication` | AC-MS-3, 4, 5, 6, 7, 8, 24. Rollback and mutation checks. Allow-list column test |
| MS-3 Custody, tag, approved photos, label | `sample_custody_events`, the cache, `sample_approved_photo_confirmations`, the seal-tag and publication step with `publishFile`, `approved_sample_publication_retractions` with its definer function and role, the label job | `ms_custody` | AC-MS-9, 10, 23, 24 |
| MS-4 Register reads, search, QR, W42 | Lists, facets, the card, `forLocation`, search documents, the QR adapter, W42 | `ms_register_search` | AC-MS-11, 12, 26, 27. Aggregate-leak suite entry |
| MS-5 Installed-material check | `material_checks`, create, the immutability trigger, the `DeviationRegister.raise` call, the mirror consumer, events | `ms_material_checks` | AC-MS-13 to 16, 18, 19, 20, 22, 29 |
| MS-6 MIR link | `approvedFacts`, the card's MIR list through the quality port | none | AC-MS-21, 25, with the quality module's slice |
| MS-7 Demo seed and acceptance run | `15-provisional-material-samples.yaml`, schema and checker extension, the demo story through the UI | none | The demo story end to end. AC-MS-17 across the seeded data |

MS-3 and MS-4 can run in parallel after MS-2. MS-5 cannot ship before the deviation register's `sample_mismatch` support exists, so the slice order is the control and there is no flag and no stand-in for it.

## 12. Open questions, requests and deviations

### 12.1 Questions

| ID | Question | Proposed answer in this design | Who |
| --- | --- | --- | --- |
| OQ-S1 | May datasheets and test certificates be published to the project? | Not in R1 (they can carry a price). A later explicit publication action with a reviewer confirmation that the file has no prices | Owner, then leader |
| OQ-S2 | Notify the client side of every approved sample, or a daily digest? | A daily digest by default. Each user can change it | Leader |
| OQ-S3 | Should a MIR for certain categories be impossible without a sample link? | Not in R1. A project setting in R2 | Leader |
| OQ-S5 | After handover, do the physical samples matter (the defects period)? | Custody stays recordable until `disposed`. Nothing blocks handover. R4 lists retained samples in the dossier | Owner (with question l) |
| OQ-S6 | The leader's allow-list names ref, title, material, manufacturer and model, approval date, approving organisation, outcome and conditions. The gallery also needs category, system, specification section, BOQ item code, colour and finish, supplier name, country of origin, the responsible organisation and the areas. May they be published? | Yes, listed in section 2.4. None is review content or money | Leader |

### 12.2 Requests to other designs and specs

| ID | To | Request |
| --- | --- | --- |
| DC-2 | Document control (PR #69) | **Withdrawn, moot.** There is no grant and no grant widening. Document control's kind-flagged `onClosed` hook calls `MaterialSamples.publishApproved` (owned here) on outcome A or B |
| DC-3 | Document control and ADR-0007 | **Accepted by the leader.** Allow insert-only links with role `sample_approved` on an approved (closed) revision despite the revision lock, each with a stored "no price visible" confirmation. **Use the single port name `MaterialSamples.publishFile`** (DC-3's earlier `publishApprovedFile` is dropped): document control does **not** call it, because only this module's seal-tag step does. State the `sample_log` use and that images are one-page documents for markup |
| DC-4 | Document control | **Open request.** An optional `publishedConditions` text on the decision form of the final step for kind `material_sample`, required for code B, under the money guard |
| DC-5 | Document control (#69 §2.5.1a, delta to its `publishFile` wording) | `MaterialSamples.publishApproved` publishes the allow-listed fields and the links to the revision's **`sample_submitted`** photos only. `sample_approved` links are published one by one by `MaterialSamples.publishFile`, called **only from this module's seal-tag step**, never by document control and never on upload. State the retraction rule (`SAMPLE_PHOTO_RETRACTED`) next to it |
| VR-1 | Spec 01 catalogue (PR #83 is merged and does the deviation side) | Catalogue follow-up: record `deviation:create` limited to `sample_mismatch` for the subcontractor class in the spec 01 §3.3 ceilings, as PR #83 §13 states |
| VR-2 | Variations and deviations (PR #83) | **Accepted by the leader.** For `sample_mismatch`, make the idempotency key `(source_record_id, source_revision_no, spec_section_ref, location_node_id)` and let a repeat after the deviation is `closed` create a new one. Add a `sourceKind` facet to W40 |
| QR-2 | Quality (PR #82) | Extend R-11 (`MIR_MAS_MISMATCH`) so a MIR may link an approved sample and the comparison reads `ApprovedSamples.approvedFacts`. Provide `Inspections.mirsForSample`. No new error code |
| QR-3 | Quality (PR #82 §2.6, EV-9) | Quality §2.6 lets a site user record a mismatch as an NCR draft that the consultant issues or converts to a deviation. By the leader's ruling a "differs" here raises the `sample_mismatch` deviation at once (PR #83 §4.2a), which ends in a linked NCR or accepted conditions. Align quality §2.6 so a mismatch NCR comes from the deviation's linked NCR, and keep `ncr_sample_links` (WSH) reading ids through `ApprovedSamples.get`. Never both an NCR draft and a deviation for one finding |
| DR-1 | Dashboards (PR #76) and PARTIES | Add W42 (section 7.5) |
| ADR7-1 | ADR-0007 | Add the **publication link** category (the one exception to R9-GRT: insert-only, port-created, two roles, audited, with an upload confirmation for `sample_approved` and the consultant's confirmation before publication), the **retraction** table and its read-path rule, the role `installed_photo`, EXIF stripping on served renditions, and the `grt_` attachment-link sibling |
| EV-S1 | Integration map | Add the events of section 6.1 and the prefix `MCK-`. E-10 and E-11 `kind` gain `material_sample` (already EV-4 of PR #69) |
| SP-1 | Spec 01 §3.3 | Add the resources of CR-S1 and CR-S2 |

### 12.3 Spec edits this design needs (for the leader's spec-edit pass)

| Spec location | Edit |
| --- | --- |
| Spec 02 §4.1 | Add entities `sample_detail`, `approved_sample`, `approved_sample_version`, `sample_custody_event` and `material_check` |
| Spec 02 §5.3 | State that a material sample is a submittal kind with an optional client step, that approval publishes an allow-listed record to the project, and the custody and seal-tag rules |
| Spec 02 §3.2 | Map `approved_sample` and `material_check` to the new catalogue resources |
| Spec 02 §12 | Add AC-MS-1 to AC-MS-29 as acceptance criteria |
| Spec 04 §5 | MIR rule R-11 covers an approved sample |
| `docs/product/UPGRADES.md` | One upgrade row for material samples and the installed-material check, release R1, owner L-050 |

### 12.4 Assumptions, unverified facts and deviations

- **A-S1.** Markup layers and comment anchors work on an image treated as a one-page document. Document control §2.4.2 describes pages and fractions, so this holds if the documents module reports one page for an image. To confirm with the documents design.
- **A-S2.** The documents module lets one uploaded file be attached to two records by the same uploader (here the WSH check and the WSH deviation as its `as_found` evidence). If it cannot, the finder uploads twice, which is a UI cost and not a design change.
- **A-S3.** `lbs_nodes` has a path column that supports `starts_with` ancestor tests. The exact name is the project-structure slice's.
- **A-S4.** The attachments `grt_` sibling exists before MS-1 and MS-2 (the leader names it a hard prerequisite). Its wording in the ADR-0007 amendment was not readable by this worker.
- **A-S5.** PR #69 §2.5.1a (on main) has the kind flag `publish_on_approval` on `submittal_kind_settings` and the `onClosed` hook that calls `MaterialSamples.publishApproved`. Its wording still says that call publishes links to the `sample_approved` photos, which this design changes (delta request DC-5). **R10** is applied as `docs/design/RULINGS.md` §3 states it (a definer owned by a dedicated NOLOGIN role, `TO` policies with only the tenant and project predicates, pinned `search_path`, no tenant argument, EXECUTE revoked from PUBLIC, registered in the fitness registry, mutation tests).
- **Practice is not independently verified.** The workflow (sample submitted, approved, tagged, kept on a board, later compared on site) follows the owner's words in L-050 and L-045, spec 02 §5.3 and PR #69 and #83. This design makes no regulatory claim and cites no UAE standard.
- **Changes since the first revision of this PR.** (1) Uses PR #69's kind `material_sample` and photo roles, and the submittal's own `ref`, instead of kind `sample`, its own scheme and its own roles. (2) The WSH register is kept as a **deliberate publication** with an allow-list and insert-only, audited publication links, and the generic grant hook is not used. (3) A mismatch is PR #83's `sample_mismatch` deviation raised at once, and consultant triage, the no-action dismissal, the void, the fallback, `Ncrs.raiseFromObservation`, `MIR_SAMPLE_MISMATCH`, `sample_delivery_checks` and widget W43 are removed.
- **Names.** Event ids, the `MCK` prefix and W42 are proposals to confirm against the integration map and PARTIES. W42 does not collide with PR #76 (W01 to W39) or PR #83 (W40, W41).

### 12.5 Owed after the register slice

- **An ended approval that had replaced another.** The replaced entry stays `superseded`; the rejection does not bring it back.
- **Saying so on the screen.** The register screens show the withdrawal without the words "a later revision was rejected" until they read `endedByRejection`.
- **Overlap warning** (section 3.3). Submit does not yet name the current approvals that overlap.
- **A narrower later replacement.** Two replacements of one approval, approved one after the other, leave only the later one current. If the later one applies to fewer places than the one then standing, both stay current, because no place may lose its approval.
