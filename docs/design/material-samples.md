# Design: Material samples and installed-material checks (R1)

- **Status:** Draft, written by a worker session for the leader. Implementers follow it slice by slice (section 11).
- **Spec:** `docs/product/modules/02-document-control-and-approvals.md` (submittals, §5.3), `docs/product/modules/04-quality-hse-and-handover.md` (MIR, NCR). Where this design and a spec differ, section 12.3 lists the edits needed. Until they land, this design is the intended behaviour.
- **Builds on (read these first):**
  - the document control design (PR #69, `docs/design/02-document-control.md`): the review chain, the stamp, the resubmission gate and the table classes. This design adds a submittal **kind**, not a second engine;
  - the quality design (`docs/design/04-quality.md`, follow-up in PR #82): MIR, NCR, the `Blockers` and numbering rules;
  - the variations and deviations design (PR #83): the `DeviationRegister.raise` port;
  - the dashboards design (PR #76): widget model and the aggregate rules;
  - `docs/api/conventions.md` (PR #71) and the cross-party blocker register (`docs/design/blocker-register.md`);
  - ADR-0005 with Amendments 2 and 4 (PR #62, table classes), ADR-0007 (attachments), ADR-0013 (outbox), ADR-0014 (engine, PR #43), ADR-0015 (notifications, PR #59), ADR-0017 (document jobs, PR #60).
- **Ledger:** L-050 is the source of this design. It is quoted below, and it is not on `main` until PR #86 merges. L-039 (money follows the contract, site status follows the project), L-041 (review chain, role dashboards, client oversight) and L-045 (the owner's dashboard, deviations) are the rulings it applies. L-016 (attachments on every record) and L-026 (RBAC plus ABAC) apply as everywhere.
- **Owner instruction L-050 (verbatim, 2026-12-07):** "Even samples on site, whether for tiles, for plumbing or anything, usually there are samples submitted for every subcontractor. Their pictures need to be attached, the approved ones, and even the submitted ones. Whatever submissions are received will be uploaded. Depending on which party is responsible, they upload it, and the references remain there. Once approved, whatever is approved will show for the client on his side of the app. Later he may go randomly and check on site, and find a different material fixed. So he should be able to know such details."
- **Leader rulings applied (2026-12-07):** R1 camelCase JSON and snake_case columns. R2 `row_version` in `If-Match`, `rowVersion` and an `ETag` in responses, `409 STALE_VERSION`. R3 409 only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`, every other rule is 422 with its own code. R4 a missing or hidden id in the path or a scoping query is `404 NOT_FOUND`, in the body `422 REFERENCE_INVALID`, authorisation failures `403 FORBIDDEN`. R5 routes under `/v1/projects/{projectId}`. R6 one platform idempotency store. R7 CON-derived data is CON, and WSH and GRT rows carry no amounts and no CON ids. R8 shared pieces only. R9 one class per table, derived rows in a sibling table, no `OR` in policies.
- **Not covered:** UI layouts (the web slices follow the screens in section 7.7), the signature and stamp format (the signatures design owns it), the engine internals (ADR-0014), a machine-vision comparison of photos (section 1.3), supplier logins (R3, `supplier` is a later release).

## 0. Decisions in one page

| # | Decision | Why |
| --- | --- | --- |
| MS-1 | A sample is a **submittal of kind `sample`**. It uses the document control engine, chain, stamp, markup, comment actions and resubmission gate unchanged. The only additions are one 1:1 detail table, one table of intended-use areas, three required-field rules and a handler for the approval. | L-050, L-041 ("the same engine handles drawings, specifications, BOQs and material submittals"), R8 |
| MS-2 | An approved sample is a **separate WSH register row** (`approved_samples`) with append-only **versions** (`approved_sample_versions`), created by the approval handler inside the engine transaction. The client side reads this row, not the submittal. | The submittal is class GRT and the client is not a grantee unless the chain names it. Site status is WSH (L-039). The document control design does the same with `drawings` (WSH) over `drawing_revisions` (GRT). R9: derived rows live in a sibling table |
| MS-3 | **Only approved facts and approved photos are promoted** to the gallery. Submitted photos of a sample that was never approved, review comments and markups stay on the GRT submittal. Datasheets and test certificates are not promoted in R1. | The owner wants the client to see what was approved. A datasheet or a quotation can carry a price, and WSH rows carry no money (R7) |
| MS-4 | The sample's reference, `ref` (for example `SUB-LAR-SMP-0007`), is the **label reference**. It is allocated once by `NumberingService`, never changes through any revision, and is printed on the physical label with a QR code. A different material is a **new sample** that `replaces` the old one. | "The references remain there." R8: no second allocator |
| MS-5 | **Custody is an append-only event log** (`sample_custody_events`). The current place is the last event, cached on the register row by the one service that writes events. | History matters when a sample goes missing |
| MS-6 | The **installed-material check** is one WSH record (`material_checks`) with result `matches` or `differs`, written by any project participant on a site walk. A `differs` row is the observation. The consultant **triages** it to a specification deviation, an NCR or no action. | L-050, L-045 |
| MS-7 | Triage calls two ports, `DeviationRegister.raise` (PR #83) and a new `Ncrs.raiseFromObservation` (a request to the quality design). **This module creates no deviation and no NCR row of its own.** It stores the returned ids and consumes the closing events to mark the check `resolved`. | R8, ADR-0004: other modules are reached through ports and events only |
| MS-8 | Nothing here stores money. Unit rates and BOQ prices live in CON records only (R7). The BOQ item appears as a text **code**, never a rate, and the gallery never joins a CON table. | L-039, R7 |
| MS-9 | Every notification goes through the ADR-0015 planner. This module registers types and publishes thin events. It has no send call. | ADR-0015, R8 |
| MS-10 | The MIR gets a sample link through a port (`ApprovedSamples.compare`), so a delivery can be checked against the approved sample as it is today checked against the MAS (spec 04 R-11). | The owner's "different material fixed" often starts at the delivery |

## 1. Scope

### 1.1 In scope for R1

| Area | What R1 builds |
| --- | --- |
| Sample submittal | Kind `sample`: material, specification section, BOQ item code, manufacturer and model, supplier, submitting and responsible organisations, intended-use areas, photos of the physical sample, datasheet and test certificates as attachments |
| Review | The default chain of document control: submitter (subcontractor when present), main contractor, consultant, and the client for the systems the project lists (default: architectural finishes). Review codes A to D, comment actions and the resubmission gate |
| Approved-sample register | The projection, versions, areas, approved photos, the consultant's seal tag reference, supersession and withdrawal |
| Physical custody | Where the approved sample is kept (sample room or board), the holder, the label, and the history of moves |
| The client's gallery | By system, category and area, with photos, specification references and approval dates. Read by the client side, the consultants and the parties with a scope for it. No money |
| Installed-material check | `matches` or `differs`, with location, a photo and a note. Triage to a deviation or an NCR. Resolution when they close |
| MIR link | Compare a delivery to the approved sample through a port |
| Dashboards, My Work, notifications, search, QR | Two widgets, work items, planner types, search fields and a label QR target |
| Demo seed | Three approved samples (tiles, sanitary fittings, a light fixture) and one mismatch found by the client |

### 1.2 Deferred

| Item | When and why |
| --- | --- |
| Promoting datasheets and test certificates to the gallery | Open question OQ-S1. Risk: a supplier document may carry a price (R7) |
| A priced sample (unit rate, quotation) | Never in this module. A rate belongs to a contract record (spec 05, R2) |
| Linking `boq_item_ref` to a BOQ item id | R2, with spec 05. R1 stores the item code as text |
| Supplier login and a supplier uploading its own samples | R3. In R1 the contractor or subcontractor submits for the supplier |
| Offline capture of a check on a site walk | R2, with the offline spike. R1 is mobile web and online |
| Drawing pins on a check | Deferred. R1 locates a check by LBS node and a note, so no pin carry-forward is needed |
| A project setting that makes a sample-linked MIR mandatory for a category | OQ-S3 |
| Retained samples in the handover dossier | R4, with the close-out dossier (spec 04) |
| An AI comparison of a site photo with the approved photo | Out. L-048 covers document hints only, and AI residency is open (owner question k) |

### 1.3 Non-goals

- No second review engine, no second numbering allocator, no private notification sender, no private blocker table.
- No deviation or NCR table here. This module links to them.
- No inventory or stock. A sample is a reference object, not a stock line (spec 06, R3).

## 2. Data model

### 2.1 Conventions

Everything in section 2.1 of the document control design applies unchanged: the common envelope (`id`, `tenant_id`, `project_id`, `owner_org_id`, the audit columns, `row_version`, `deleted_at`, `ref`), composite foreign keys that start with `tenant_id`, `text` plus `CHECK` for enums, `uuid` ids, UTC instants, `title_en` and `title_ar`, the guests-are-organisation-rows rule (L-043), forward-only migrations with an index for every foreign key and a restore note. This module lives in two NestJS modules, `samples` (submittal kind, approved register, custody) and `material-checks`, under `apps/api/src/modules/`, each with an `index.ts` as its one public entry (Standards §2).

**Money.** No table in this design has a `*_minor` or `currency` column. The fitness test that fails a WSH table with a money column (Amendment 4b) applies to all of them. Free text fields that a person types (`note`, `place_text`, material names, `boq_item_ref`) pass the `MONEY_IN_TEXT` guard that PR #83 defines (a figure with a currency marker is refused with `422 MONEY_IN_TEXT`).

**Rows in the database use the same ids and numbers everywhere.** `ref` on `approved_samples` is a copy of the submittal's `ref`, written once, so the gallery never joins the GRT table to show a reference.

### 2.2 Table registry (one class each, R9)

| Table | Class | Owner of rows | Notes |
| --- | --- | --- | --- |
| `sample_details` | GRT, child of `submittal` | Submitting organisation | 1:1 with a submittal of kind `sample` |
| `sample_usage_locations` | GRT, child of `submittal` | Submitting organisation | Intended-use LBS nodes |
| `approved_samples` | WSH | Responsible organisation | The register row, stable identity |
| `approved_sample_versions` | WSH | Responsible organisation | One per approved submittal revision, append-only |
| `approved_sample_areas` | WSH | Responsible organisation | Sibling of the usage rows, copied at approval |
| `sample_custody_events` | WSH | Holding organisation | Append-only |
| `sample_delivery_checks` | WSH | Inspecting organisation | Written through a port by the MIR module |
| `material_checks` | WSH | Checking organisation | The installed-material check and its triage |

No CON, PRV or mixed table. The document control tables this design touches (`submittals`, `submittal_revisions`, `submittal_review_steps`, `review_comments` and the rest) keep their classes from that design.

The `WSH` predicate is the one of Amendment 2: `tenant_id` equals `app.tenant_id` and `project_id` equals `app.project_id`. Who may see a WSH row inside the project is decided by the policy service and one shared query predicate per table (section 2.8), with a generated test per route, the same pattern as the quality design (§2.2, B-1).

### 2.3 The sample submittal

**`submittals`** (document control §2.4.1) gains kind `sample` in its `CHECK`. For this kind: `pricing = 'none'`, `contract_id IS NULL`, `wbs_node_id` is the trade package, `discipline_id` drives reviewer assignment (A3), `spec_section` is required, and the numbering type code is `SMP`, so the reference is `SUB-{PROJ}-SMP-{SEQ:4}`. All other columns behave as there.

**`sample_details`** (GRT child of `submittal`). Primary key `(tenant_id, submittal_id)` with the composite foreign key to `submittals (tenant_id, project_id, id)`.

| Column | Type | Notes |
| --- | --- | --- |
| `material_name_en`, `material_name_ar` | text | At least one non-blank (CHECK), for example "Porcelain floor tile 600x600, matt grey" |
| `category_code` | text NOT NULL | A tenant reference list `material_category` (tiles, sanitary ware, light fittings, paint, flooring, ironmongery and so on). Open list, so no `CHECK` |
| `system_code` | text NOT NULL | A reference list `sample_system` used to group the gallery: `architectural_finishes`, `plumbing_sanitary`, `electrical_lighting`, `hvac`, `fire_and_life_safety`, `facade`, `external_works`, `other` |
| `sample_kind` | text NOT NULL | `physical_sample`, `mock_up`, `finish_board` |
| `manufacturer` | text NOT NULL | The brand as submitted |
| `model_ref` | text NOT NULL | Model, series, colour or finish code |
| `colour_finish` | text NULL | |
| `supplier_name` | text NULL | Text in R1 because `supplier` is a later party (R3) |
| `country_of_origin` | text NULL | As on a MAS |
| `boq_item_ref` | text NULL | The tender BOQ **item code**, for example "B-5.3.2". Never a rate or an amount. `MONEY_IN_TEXT` applies. R2 adds `boq_item_id` |
| `responsible_org_id` | uuid NOT NULL | The organisation contractually responsible for supplying and installing the material. Composite FK to `organisations` |
| `applies_project_wide` | boolean NOT NULL DEFAULT false | True means no usage rows. See the invariant below |
| `related_mas_submittal_id` | uuid NULL | The MAS this sample belongs to, when there is one. Composite FK to `submittals` |
| `replaces_sample_id` | uuid NULL | The current approved sample this one replaces (section 3.3). Composite FK to `approved_samples` |
| `test_certificate_expected` | boolean NOT NULL DEFAULT false | The submitter says the specification asks for one. A missing certificate is a reviewer comment, not a hard stop |

The submitting organisation is `submittals.submitting_org_id` (the subcontractor, or the main contractor). The **responsible** organisation can differ: the main contractor may submit the plumbing sample for its subcontractor. Rule **R-SMP-1**: the submitting organisation is the responsible organisation, or an organisation above it in the appointment chain (`appointed_by_participant_id`, the same walk as document control §2.13.3). Otherwise submit is refused with `422 SAMPLE_SUBMITTER_NOT_RESPONSIBLE`. The responsible organisation is the party an NCR is raised against (section 3.5).

**`sample_usage_locations`** (GRT child of `submittal`): `submittal_id`, `location_node_id` (an LBS node, composite FK). Unique per pair. The invariant is **either `applies_project_wide` or at least one usage row**, checked at submit and again by the approval handler (a `CHECK` cannot span tables).

**Attachments** (ADR-0007, L-016). Roles on the submittal revision, existing in document control §7.1: `sample_photo` (photos of the physical sample **as submitted**, one or more, an image file), `datasheet`, `test_report`, `compliance_statement`. This design adds the roles `approved_sample_photo` and `installed_photo` (section 2.4 and 2.6) to the ADR-0007 role registry. The `sample_log` of `submittal_revisions` (document control §2.4.1) holds where the physical sample was received, as `{description, received_on, location}` entries, and is used as is. Reviewers open a photo as a one-page document, so the markup layers and comment anchors of document control apply to images (assumption A-S1, section 12.4).

**Required at submit**, added to the required-fields table of document control §2.5.1 (the spec edit is in section 12.3): `sample_details` complete; `spec_section`; at least one `sample_photo` in state `ready` (E-04), else `422 SAMPLE_PHOTO_REQUIRED`; a `datasheet` unless `sample_kind` is `mock_up` or `finish_board`; the usage-location invariant; and the R-SMP-1 check. The replacement check of section 3.3 applies when `replaces_sample_id` is set.

### 2.4 The approved-sample register

```mermaid
erDiagram
    SUBMITTALS ||--o| SAMPLE_DETAILS : "kind sample"
    SUBMITTALS ||--o{ SAMPLE_USAGE_LOCATIONS : "intended use"
    SUBMITTALS ||--o| APPROVED_SAMPLES : "approval creates"
    APPROVED_SAMPLES ||--|{ APPROVED_SAMPLE_VERSIONS : "one per approved revision"
    APPROVED_SAMPLES ||--o{ APPROVED_SAMPLE_AREAS : "where it applies"
    APPROVED_SAMPLES ||--o{ SAMPLE_CUSTODY_EVENTS : "where it is kept"
    APPROVED_SAMPLES ||--o{ SAMPLE_DELIVERY_CHECKS : "MIR comparisons"
    APPROVED_SAMPLES ||--o{ MATERIAL_CHECKS : "site walks"
    MATERIAL_CHECKS }o--o| NCR_OR_DEVIATION : "triage, by id through ports"
```

**`approved_samples`** (class WSH): the stable identity. One row per sample submittal that has ever been approved, created by the approval handler (section 3.2).

| Column | Type | Notes |
| --- | --- | --- |
| `sample_submittal_id` | uuid NOT NULL | The source submittal. No cross-class foreign key is relied on for visibility: the gallery never reads the submittal |
| `ref` | text NOT NULL | Copy of the submittal `ref`. The label reference (MS-4). `UNIQUE (tenant_id, project_id, ref)` and `UNIQUE (tenant_id, project_id, sample_submittal_id)` |
| `title_en`, `title_ar` | text | From `material_name_*` at the first approval. Stable |
| `category_code`, `system_code` | text | As approved. Stable |
| `discipline_id` | uuid | For A3 scoping and for the triager |
| `responsible_org_id` | uuid NOT NULL | The party an NCR is raised against. Drives A2 |
| `applies_project_wide` | boolean | |
| `status` | text NOT NULL | `current`, `superseded`, `withdrawn` (section 3.3) |
| `current_version_id` | uuid NOT NULL | The latest approved version. Maintained only by the handler |
| `replaces_sample_id`, `superseded_by_sample_id` | uuid NULL | The replacement chain. Written together in one transaction |
| `custody_state`, `custody_place_text`, `custody_holder_org_id`, `custody_recorded_at` | text, text, uuid, timestamptz NULL | **A cache** of the last custody event. One writer: the custody service, in the transaction that appends the event |
| `withdrawn_reason`, `withdrawn_at`, `withdrawn_by` | | Set on withdrawal. The reason passes `MONEY_IN_TEXT` |

Indexes: `(tenant_id, project_id, status, system_code)`, `(tenant_id, project_id, responsible_org_id, status)`, `(tenant_id, project_id, discipline_id)`, one on each foreign key.

**`approved_sample_versions`** (class WSH, append-only apart from the write-once tag): one row per approved submittal revision, so a re-approval after a change keeps the earlier version.

| Column | Type | Notes |
| --- | --- | --- |
| `approved_sample_id`, `version_no` | uuid, integer | `version_no` counts approved versions of this sample, from 1. Unique per sample |
| `source_revision_no` | integer NOT NULL | The submittal revision that was approved |
| `approval_code` | text NOT NULL | `approved` or `approved_with_comments` (the **semantic**, as in document control §2.4.5) |
| `approval_code_letter` | text NOT NULL | The project letter at the time (snapshot) |
| `approved_at` | timestamptz NOT NULL | The engine decision time of the final step |
| `approved_by_org_id` | uuid NOT NULL | The organisation of the final approving step |
| `manufacturer`, `model_ref`, `colour_finish`, `supplier_name`, `country_of_origin`, `boq_item_ref`, `spec_section` | text | **Snapshot** of the approved facts. The installed-material check and the MIR compare against this, never against the mutable submittal |
| `seal_tag_ref` | text NULL | The consultant's stamp or seal tag reference on the physical sample, for example "AF-RE-2026-0412". **Write-once**: a trigger allows setting it from NULL, and refuses a change afterwards. It passes `MONEY_IN_TEXT` |
| `seal_tag_recorded_by`, `seal_tag_recorded_at` | uuid, timestamptz | |

Photos are attachment links on this row (`record_type = 'approved_sample_version'`): role `approved_sample_photo` (photos of the tagged, approved sample, attached by the responsible organisation or the consultant) and role `as_submitted_photo` (links to the `sample_photo` files of the approved revision, **created by the handler at approval**, so the gallery has pictures from day one). Linking a document version a second time costs no copy (content-addressed blobs, ADR-0007). **This link is the promotion step of MS-3**: only photos of an approved revision are ever linked to a WSH row. The gallery serves the web rendition with metadata (EXIF position, device) removed, and the original stays behind the GRT grant.

**`approved_sample_areas`** (class WSH): `approved_sample_id`, `location_node_id`. Copied from `sample_usage_locations` at the first approval, and changed afterwards only through `PUT /approved-samples/{id}/areas` (`approved_sample:edit`, `If-Match`, audited as `approved_sample.areas_changed`), so a sample can be extended to another floor without a new submittal. Unique per pair.

**`sample_custody_events`** (class WSH, append-only, UPDATE and DELETE blocked for all roles by trigger):

| Column | Type | Notes |
| --- | --- | --- |
| `approved_sample_id`, `seq` | uuid, integer | `seq` assigned under the register row lock, unique per sample |
| `event_kind` | text NOT NULL | `recorded`, `moved`, `loaned`, `returned`, `consumed_in_works`, `disposed`, `lost` |
| `place_kind` | text NULL | `sample_room`, `sample_board`, `site_office`, `consultant_office`, `client_office`, `supplier`, `other`. NULL for `consumed_in_works`, `disposed` and `lost` |
| `place_text` | text NULL | Free text such as "Sample room SR-1, shelf B2". Required when `place_kind` is set. `MONEY_IN_TEXT` |
| `place_location_node_id` | uuid NULL | LBS node of the room or board |
| `holder_org_id` | uuid NOT NULL | Who holds it now |
| `note`, `lang` | text, text | |
| `recorded_by`, `recorded_at` | uuid, timestamptz | Server time |

The first event is seeded by the approval handler from the latest `sample_log` entry of the approved revision (event kind `recorded`, the place copied, `holder_org_id` the responsible organisation). Where there is no entry, the handler writes no event and opens the work item of section 6.4.

### 2.5 Who sees the gallery (and what it never shows)

The gallery reads `approved_samples`, its versions, areas, custody cache and photo links. Those rows contain **approved facts only**. Nothing about a pending, returned or rejected submittal, no comment, no markup, no review step, no datasheet and no price is reachable from them.

| Viewer | Sees |
| --- | --- |
| Client side: developer (owner), PMC, cost consultant (PQS) | Every sample of the project, with the permissions `approved_sample:view` and `material_check:view`. No A3 or A4 narrowing for the developer class |
| Consultants (lead, supervision, design sub-consultants) | Every sample for the lead and supervision consultant. A design sub-consultant sees its own discipline (A3) |
| Main contractor | Every sample of the project, because it is responsible for the works of its subcontractors |
| Subcontractor | Samples where `responsible_org_id` is its own organisation, or its discipline scope matches (A2, A3). A sample of an unrelated trade is a hidden row (`404 NOT_FOUND`) |
| Record-only parties (authority, laboratory, escrow bank and so on) | Nothing. They hold no login in R1 (L-040) |

Because the rows are class WSH, the isolation between parties inside one project comes from the policy service and the shared predicate `visibleApprovedSamples(caller)`, used by every list, detail, facet, search, export and widget path. Section 9 lists the generated test per route that proves it.

### 2.6 The installed-material check

**`material_checks`** (class WSH). One row per observation on a walk.

| Column | Type | Notes |
| --- | --- | --- |
| `ref` | text | `MCK-{PROJ}-{SEQ:4}`, allocated at creation through `NumberingService` (record type `material_check`, scope per project) |
| `approved_sample_id`, `approved_sample_version_id` | uuid NOT NULL | The sample and the version that was **current when the check was made**. Composite foreign keys |
| `location_node_id` | uuid NOT NULL | Where the installed material was seen, always an LBS node (glossary C-30) |
| `location_note` | text NULL | For example "Corridor, next to the lift lobby". `MONEY_IN_TEXT` |
| `result` | text NOT NULL | `matches` or `differs` |
| `differs_aspects` | text[] NULL | Subset of `manufacturer`, `model`, `colour_finish`, `size_or_dimension`, `quality_or_grade`, `other`. `CHECK (differs_aspects <@ ARRAY[...])`. Required and non-empty when `result = 'differs'`, and NULL when `matches` (a `CHECK` on the pair) |
| `note`, `note_lang` | text, text | Required (at least 10 non-blank characters) when `differs`. `MONEY_IN_TEXT` |
| `checked_by_user_id`, `checked_by_participant_id`, `checked_by_org_id` | uuid | The person on the walk. The participant matters because one user can hold two participants on a project (dashboards §7.3) |
| `checked_at` | timestamptz NOT NULL | Server time |
| `responsible_org_id`, `discipline_id` | uuid | Copied from the sample at creation, immutable. Inputs of the visibility predicate and of the NCR's responsible party |
| `state` | text NOT NULL | Section 3.5: `recorded`, `open`, `triaged`, `dismissed`, `resolved`, `void` |
| `triage_decision` | text NULL | `deviation`, `ncr`, `no_action` |
| `triage_reason` | text NULL | For `no_action`: `approved_equivalent`, `within_tolerance`, `wrong_sample_selected`, `other` (a `CHECK`) |
| `triage_note` | text NULL | Required for `no_action` with reason `other`. `MONEY_IN_TEXT` |
| `triaged_by`, `triaged_at` | uuid, timestamptz NULL | |
| `deviation_id`, `ncr_id` | uuid NULL | Ids returned by the ports. **No foreign key** (other modules' tables, validated through their ports). At most one is set (`CHECK`) |
| `triage_due_at` | timestamptz NULL | From the calendar service when the check becomes `open` (default 2 working days, a product default, configurable per project) |
| `resolved_at` | timestamptz NULL | |
| `void_reason`, `voided_by`, `voided_at` | | |

Photos are attachment links on this row, role `installed_photo`, **at least one required** (`422 MATERIAL_CHECK_PHOTO_REQUIRED`), in state `ready`. Capture time and position, where the device supplies them, are read from the document metadata (E-04) and are not stored here.

**Evidence is immutable.** A trigger refuses UPDATE of `approved_sample_id`, `approved_sample_version_id`, `location_node_id`, `result`, `differs_aspects`, `note`, `checked_by_*`, `checked_at`, `responsible_org_id` and `discipline_id` once the row exists, and refuses DELETE for every role. Attached photos are write-once links. A wrong entry is **voided** (state `void`, with a reason, by the author within the first hour or by a consultant with `material_check:triage`), never edited, and the person records a new check. Index: a partial index `(tenant_id, project_id, triage_due_at) WHERE state = 'open'` for the triage queue and the owner widget, and `(tenant_id, project_id, approved_sample_id, checked_at DESC)`.

### 2.7 The MIR link

**`sample_delivery_checks`** (class WSH): `approved_sample_id`, `approved_sample_version_id`, `mir_request_id` (plain uuid, no foreign key: the quality module owns the table), `mir_attempt_no`, `result` (`match`, `differs`), `differing_aspects` (`manufacturer`, `model_ref`), `recorded_by`, `recorded_at`. Unique on `(tenant_id, project_id, mir_request_id, mir_attempt_no)`, so the quality module's call is idempotent. Written only through the port `ApprovedSamples.recordDeliveryCheck` (section 6.3). It holds ids, a result and aspect names, nothing from a delivery note or an order, so no money.

### 2.8 Policies and predicates (sketch, the tenancy slice owns the exact text)

```sql
-- WSH tables: approved_samples, approved_sample_versions, approved_sample_areas,
-- sample_custody_events, sample_delivery_checks, material_checks
ALTER TABLE approved_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE approved_samples FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON approved_samples
  USING (tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
     AND project_id = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK (tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
          AND project_id = nullif(current_setting('app.project_id', true), '')::uuid);

-- GRT child: sample_details, sample_usage_locations (parent record type 'submittal')
CREATE POLICY grant_scope ON sample_details AS RESTRICTIVE FOR SELECT
  USING (EXISTS (SELECT 1 FROM record_party_grant g
                 WHERE g.tenant_id = sample_details.tenant_id
                   AND g.record_type = 'submittal'
                   AND g.record_id = sample_details.submittal_id
                   AND g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));
```

There is no `OR` in any policy (R9). The party-level predicate for WSH rows, `visibleApprovedSamples(caller)` and `visibleMaterialChecks(caller)`, is one function per table in the module's repository layer, applied by every query:

- **Approved samples:** the caller holds `approved_sample:view` and one of: the caller's party class is `developer`, or the caller is a lead or supervision consultant or the main contractor (project-wide), or `responsible_org_id` equals the caller's organisation, or the caller's discipline list matches `discipline_id` (A3).
- **Material checks:** the same, plus the checker always sees their own checks.

A caller outside the predicate gets `404 NOT_FOUND` for a record, never `403` (R4, the same rule as the quality design). Foreign-key checks bypass row security, so every body id (`approvedSampleId`, `replacesSampleId`, `relatedMasSubmittalId`) is resolved through the caller's visibility first and a hidden one answers `422 REFERENCE_INVALID` with the same body and timing as a missing one.

## 3. State machines and rules

### 3.1 The sample submittal

The state machine, the transitions, the permissions and the concurrency rules are those of document control §3.3 and §3.1 unchanged: `draft`, `submitted`, `in_review`, `returned`, `rejected`, `approved`, `approved_with_comments`, `withdrawn`, the resubmission gate with `RESUBMISSION_ACTIONS_OPEN`, the company stamp at submit, recall and withdraw. A revision after any code is a new revision of the same submittal, so **the reference never changes** (Q-8 of document control). What this design adds to **submit** is the list in section 2.3 and these chain facts:

- `facts.chain.client` is true when `sample_details.system_code` is in the project setting `client_review_systems` (default `architectural_finishes`, spec 02 §5.3: "MAS for finishes: contractor to consultant to developer for sample finishes"). The `client_approval` step of the seeded template (document control §4.2) then runs for the client representative with `submittal:approve`. For every other system the chain stops at the consultant, and the client sees the sample **once it is approved**, through the gallery.
- No new template and no new engine request. Kind `sample` uses `02.submittal_review`.

### 3.2 The approval handler

Document control §4.4 defines the `onClosed` hook, and this design adds the branch for `kind = 'sample'` to it. It runs inside the engine's transaction, is idempotent on `(sample_submittal_id, source_revision_no)`, and writes through the module's own repositories.

When the instance closes with `decisive_outcome` approved (A) or approved with comments (B):

1. If no `approved_samples` row exists for the submittal, create it (identity columns from `sample_details`, `status = 'current'`). Otherwise lock it (`SELECT ... FOR UPDATE`).
2. Insert `approved_sample_versions` with the next `version_no`, the snapshot of the facts, the letter snapshot, and the approving organisation. Set `current_version_id`.
3. On the first approval, copy the usage rows to `approved_sample_areas`.
4. Link the `sample_photo` files of the approved revision to the version row with role `as_submitted_photo`.
5. Seed the first custody event from the latest `sample_log` entry (section 2.4).
6. If `replaces_sample_id` is set, apply the supersession of section 3.3 in the same transaction.
7. Open the work items of section 6.4, write the audit events `approved_sample.listed` (or `approved_sample.version_added`) and publish the event of section 6.1 through the outbox.

When the instance ends **rejected (D)**, **returned (C)** or **withdrawn**, the handler does nothing to the register. A rejected later revision of an already approved sample does **not** unapprove it: the earlier version stays current until the consultant withdraws it (section 3.3).

If any step fails, the engine decision rolls back (ADR-0014: a handler failure rolls the decision back). A named test proves it (section 9).

### 3.3 Approved-sample status

```mermaid
stateDiagram-v2
    [*] --> current: approval handler
    current --> superseded: a replacing sample is approved
    current --> withdrawn: consultant withdraws with a reason
    superseded --> [*]
    withdrawn --> [*]
```

| Transition | Who and permission | Guards | Effects |
| --- | --- | --- | --- |
| Replace (create the new sample) | Submitter: `submittal:create` with `replacesSampleId` | The target is visible and `current`, else `422 REFERENCE_INVALID` or `422 APPROVED_SAMPLE_NOT_CURRENT` | The new submittal runs the normal chain. The old sample stays `current` until the new one is approved |
| `current` to `superseded` | The approval handler of the replacing sample | Same transaction as the approval | Sets `status = 'superseded'` and `superseded_by_sample_id`, publishes `approved_sample.status_changed.v1`. The old label keeps resolving, and its QR page says "Superseded by SUB-LAR-SMP-0031" |
| `current` to `withdrawn` | Consultant: `approved_sample:withdraw`, with A3 | A reason of at least 10 non-blank characters | Sets the reason and the actor, publishes the status event, and notifies the responsible organisation and the client side through the planner. Open checks against it stay open and show "sample withdrawn" |

A sample cannot be un-withdrawn. A fresh submittal is the way back. **Overlap warning:** when a new sample is submitted for the same `system_code` and `category_code` as a `current` sample whose areas intersect the new usage rows (or project-wide), and `replacesSampleId` is not set, the submit succeeds with a `warnings` member naming the overlapping approved sample ids. It does not block, because two samples for one category and area can be legitimate (two tile ranges for two apartment types).

### 3.4 Custody

Any holder with `approved_sample:edit` appends events: `POST /approved-samples/{id}/custody-events`. Guards: the sample is `current` or `superseded` (custody of a withdrawn sample can still be recorded, so a recall can be tracked); `place_kind` and `place_text` together; an event after `consumed_in_works`, `disposed` or `lost` is refused with `422 CUSTODY_CLOSED`. The cache columns on `approved_samples` are updated in the same transaction, under the register row lock, so two concurrent events cannot interleave (`seq` is assigned under that lock). The label for the physical sample is an ADR-0017 document job (`GET /approved-samples/{id}/label`) with the reference, the material title, the category and the QR code. The label shows **nothing that changes with a version**, so it never needs reprinting after a re-approval.

### 3.5 The installed-material check and its triage

```mermaid
stateDiagram-v2
    [*] --> recorded: result matches
    [*] --> open: result differs
    open --> triaged: consultant raises a deviation or an NCR
    open --> dismissed: consultant, no action, with a reason
    triaged --> resolved: the deviation or the NCR closes
    recorded --> void: author or consultant, with a reason
    open --> void: author or consultant, with a reason
    recorded --> [*]
    dismissed --> [*]
    resolved --> [*]
    void --> [*]
```

| Transition | Who and permission | ABAC | Guards | Effects |
| --- | --- | --- | --- | --- |
| Create (`matches` or `differs`) | Any participant with `material_check:create`: the client side, consultants, contractors, subcontractors | A1, A2, A4 (the location must be one the caller may see) | The sample is visible to the caller and `current`, else `404` or `422 APPROVED_SAMPLE_NOT_CURRENT` (the response names the current replacement id when the caller may see it). At least one `installed_photo` ready, else `422 MATERIAL_CHECK_PHOTO_REQUIRED`. For `differs`: aspects and a note, else `422 MATERIAL_CHECK_DIFFERENCE_REQUIRED`. Allocates `ref` | A `matches` row is `recorded` and terminal. A `differs` row is `open`, with `triage_due_at`. One transaction writes the row, the number, the audit event, the outbox event and the work item for the triagers |
| Triage to a deviation | Consultant: `material_check:triage`, `deviation:create` | A1, A3 (discipline of the sample) | State `open`, else `422 MATERIAL_CHECK_ALREADY_TRIAGED`. Calls `DeviationRegister.raise` (section 6.3) in the same transaction | Stores `deviation_id`, state `triaged`, publishes `material_check.triaged.v1`, notifies through the planner |
| Triage to an NCR | Consultant: `material_check:triage`, `ncr:create`, `ncr:issue` | A1, A3 | Same state guard. The body gives `severity` (`minor`, `major`, `critical`) and `isUnapprovedDeviation`. Calls `Ncrs.raiseFromObservation` (section 6.3), which creates and issues the NCR in this transaction, against `responsible_org_id` | Stores `ncr_id`, state `triaged`. A caller without the NCR permissions gets `403 FORBIDDEN`, and nothing is written |
| Dismiss (no action) | Consultant: `material_check:triage` | A1, A3 | A reason from the list, and a note when the reason is `other` | State `dismissed`. The checker is told through the planner. The record stays as evidence |
| Resolve | The module, on `ncr.closed.v1` (E-31) or `deviation.status_changed.v1` with a closed or accepted outcome | n/a | Matches the stored id | State `resolved`, `resolved_at`, publishes `material_check.resolved.v1` |
| Void | The author within one hour, or a consultant with `material_check:triage` | A1 | A reason. State `recorded` or `open` only, else `422 MATERIAL_CHECK_NOT_VOIDABLE` | State `void`. The photos and the row stay |

Two triagers cannot both win: every transition takes `If-Match`, and a stale one is `409 STALE_VERSION`. Resolving never reopens a check. If the NCR is reopened later, that is the quality module's history. A check overdue for triage (`triage_due_at` passed) is listed on the owner widget, shown on the sample, and escalated to the consultant's project manager by the planner (a mandatory class, like an overdue NCR response).

## 4. How the engine is used

There is no new record type, template, hook or engine request. Kind `sample` is registered with the submittal record type in the existing list (document control §4.1), uses the template `02.submittal_review`, and reuses all six hooks. The `onClosed` hook gains the sample branch of section 3.2. The decision form of the final step (`formData`, document control §3.3) is unchanged: the seal tag reference is **not** part of the decision, because the consultant puts the tag on the physical sample after the decision. It is recorded afterwards on the version row (section 5, `:record-tag`), and a work item reminds them (section 6.4).

The material check has no engine instance. It has one decision (triage) by one role, with no chain, no cycles and no SLA beyond a due date, the same shape as a snag, so the module state machine with the calendar service and `WorkItemSource` is enough. If the owner later wants a client sign-off on a triage outcome, a template `02.material_check_triage` can be registered without changing the data model.

## 5. API

Base path `/v1/projects/{projectId}` (R5). Request and response bodies are Zod schemas in `@pm/contracts`. JSON is camelCase (R1). Every mutation takes `If-Match` and every create or transition takes `Idempotency-Key` (R2, R6). Responses carry `rowVersion` and an `ETag`. Lists are cursor lists with `limit` default 50 and maximum 200, explicit filters and a fixed sort allow-list (conventions §2, §3). Each record response carries `actions`, the transitions the caller may perform now, from the policy service. The API refuses to start if a route lacks a declared permission.

### 5.1 Sample submittals

The lifecycle routes are the document control routes. These are the sample-specific ones.

| Method and path | Permission | Notes |
| --- | --- | --- |
| `POST /sample-submittals` | `submittal:create` | Creates the draft submittal and its `sample_details` atomically. Body `{titleEn?, titleAr?, disciplineId, wbsNodeId, specSection, handlerUserId, subcontractorOrgId?, details: {...section 2.3 fields}, usageLocationNodeIds[], appliesProjectWide, replacesSampleId?}`. `REFERENCE_INVALID`, `MONEY_IN_TEXT`, `APPROVED_SAMPLE_NOT_CURRENT` |
| `GET /sample-submittals/{submittalId}` | `submittal:view` | The submittal with its details and usage rows. `404 NOT_FOUND` when the caller has no grant |
| `PATCH /sample-submittals/{submittalId}` | `submittal:edit` | Draft revision only. `If-Match` |
| `PUT /sample-submittals/{submittalId}/usage-locations` | `submittal:edit` | Replaces the set. Draft only |
| `POST /submittals/{submittalId}/revisions/{n}/sample-log` | `submittal:edit` | Adds a `{description, receivedOn, location}` entry (where the physical sample was received) |
| `GET /submittals?kind=sample` | `submittal:view` | The register view of document control, with `include=sample` adding the details |
| `POST /submittals/{submittalId}:submit` and the other transitions | as document control | Adds `SAMPLE_PHOTO_REQUIRED`, `SAMPLE_SUBMITTER_NOT_RESPONSIBLE`, and the `warnings` member of section 3.3 |

### 5.2 Approved samples (the gallery)

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /approved-samples` | `approved_sample:view` | Filters `systemCode`, `categoryCode`, `status` (default `current`), `locationNodeId` with `locationMode` (`at` or `applicable`, section 7.3), `responsibleOrgId`, `q`. Each row: `ref`, titles, category, system, current version summary (approval date, letter, manufacturer, model, specification section), a thumbnail of the first photo, custody place, check counts |
| `GET /approved-samples/facets` | `approved_sample:view` | Counts by system, category and top-level area, **over the rows the caller may see**. Field names are `count`, never `total` (dashboards §2.1) |
| `GET /approved-samples/{approvedSampleId}` | `approved_sample:view` | Full detail: identity, versions, areas, photos with signed URLs, seal tag, custody cache, replacement chain |
| `GET /approved-samples/{approvedSampleId}/versions` | `approved_sample:view` | The history. Each version has its own photos and tag |
| `PATCH /approved-samples/{approvedSampleId}/versions/{versionNo}` | `approved_sample:tag` | `{sealTagRef}`, write-once. `If-Match`. `422 SEAL_TAG_ALREADY_RECORDED`, `MONEY_IN_TEXT` |
| `PUT /approved-samples/{approvedSampleId}/areas` | `approved_sample:edit` | `{locationNodeIds[], appliesProjectWide}`. `If-Match`. At least one area or project-wide, else `VALIDATION_FAILED` |
| `GET`, `POST /approved-samples/{approvedSampleId}/custody-events` | `approved_sample:view`, `approved_sample:edit` | `422 CUSTODY_CLOSED`, `MONEY_IN_TEXT`, `REFERENCE_INVALID` |
| `POST /approved-samples/{approvedSampleId}:withdraw` | `approved_sample:withdraw` | `{reason}`. `If-Match`. `422 APPROVED_SAMPLE_NOT_CURRENT` when already superseded or withdrawn |
| `GET /approved-samples/{approvedSampleId}/label` | `approved_sample:view` | An ADR-0017 document job (the async pattern of conventions §8.2). The label PDF has the reference, title, category and a QR |
| `GET /approved-samples/{approvedSampleId}/checks` | `material_check:view` | The checks against this sample, newest first |

Gallery photos use the generic attachment routes of ADR-0007 (`attachment:add`, plus `approved_sample:edit`), with `recordType = approved_sample_version` and role `approved_sample_photo`. Reading a photo needs `approved_sample:view` plus `document:view` on the parent, as for any record.

### 5.3 Installed-material checks

| Method and path | Permission | Notes |
| --- | --- | --- |
| `POST /material-checks` | `material_check:create` | Body `{approvedSampleId, locationNodeId, locationNote?, result, differsAspects?, note?, noteLang?, photoDocumentVersionIds[]}`. A body id that is missing or hidden is `422 REFERENCE_INVALID`. `APPROVED_SAMPLE_NOT_CURRENT`, `MATERIAL_CHECK_PHOTO_REQUIRED`, `MATERIAL_CHECK_DIFFERENCE_REQUIRED`, `ATTACHMENT_NOT_READY`, `MONEY_IN_TEXT` |
| `GET /material-checks` | `material_check:view` | Filters `state`, `result`, `approvedSampleId`, `locationNodeId`, `checkedByMe`, `overdue` |
| `GET /material-checks/{materialCheckId}` | `material_check:view` | |
| `POST /material-checks/{materialCheckId}:triage` | `material_check:triage` | Body `{decision, severity?, isUnapprovedDeviation?, reason?, note?}`. `MATERIAL_CHECK_ALREADY_TRIAGED`, `FORBIDDEN` (missing `deviation:create` or `ncr:create` and `ncr:issue`), `STALE_VERSION` |
| `POST /material-checks/{materialCheckId}:void` | `material_check:create` (author, one hour) or `material_check:triage` | Body `{reason}`. `MATERIAL_CHECK_NOT_VOIDABLE` |

### 5.4 Errors

All business rules are `422` with their own top-level `code` (R3), registered in `PROBLEM_CODES` of `@pm/contracts` with an English and an Arabic title and a test. Extension members are camelCase and carry ids only.

| Code | Status | When |
| --- | --- | --- |
| `SAMPLE_PHOTO_REQUIRED` | 422 | Submit without a ready `sample_photo` |
| `SAMPLE_SUBMITTER_NOT_RESPONSIBLE` | 422 | R-SMP-1 |
| `APPROVED_SAMPLE_NOT_CURRENT` | 422 | A check, a replacement or a withdrawal on a superseded or withdrawn sample. Extension `currentSampleId` when visible |
| `SEAL_TAG_ALREADY_RECORDED` | 422 | A second tag on a version |
| `CUSTODY_CLOSED` | 422 | An event after `consumed_in_works`, `disposed` or `lost` |
| `MATERIAL_CHECK_PHOTO_REQUIRED` | 422 | A check without a ready `installed_photo` |
| `MATERIAL_CHECK_DIFFERENCE_REQUIRED` | 422 | `differs` without aspects or a note |
| `MATERIAL_CHECK_ALREADY_TRIAGED` | 422 | Triage or dismissal of a check that is not `open` |
| `MATERIAL_CHECK_NOT_VOIDABLE` | 422 | Void of a check that is triaged, dismissed, resolved or void, or past the author's hour |
| `TRIAGE_TARGET_UNAVAILABLE` | 422 | Triage to a deviation or an NCR before the receiving module's port is registered. The extension `target` names which one |

Reused codes: `REFERENCE_INVALID`, `NOT_FOUND`, `FORBIDDEN`, `VALIDATION_FAILED`, `STALE_VERSION`, `IDEMPOTENCY_IN_PROGRESS`, `IDEMPOTENCY_KEY_REUSED`, `RESUBMISSION_ACTIONS_OPEN`, `STAMP_NOT_CONFIGURED`, `ROUTE_UNRESOLVED`, `ROUTE_AMBIGUOUS`, `MONEY_IN_TEXT` (PR #83), `ATTACHMENT_NOT_READY`. There is no `CONFLICT`, `ALREADY_EXISTS`, `INVALID_STATE_TRANSITION`, `BUSINESS_RULE_VIOLATION` or `POLICY_DENIED`.

## 6. Events, ports, notifications and work items

### 6.1 Events produced (ADR-0013, thin)

Payloads are ids, versions and status codes. No note, no name, no amount, no CON id (R7). Written to the outbox in the producing transaction, at-least-once, consumers idempotent on `event_id`. The event ids are assigned in the integration-map edit (request EV-S1).

| Event | Trigger | Thin payload | Consumers |
| --- | --- | --- | --- |
| `approved_sample.listed.v1` | First approval | `approvedSampleId`, `ref`, `systemCode`, `categoryCode`, `disciplineId`, `responsibleOrgId` | Planner, dashboards cache (W42), search |
| `approved_sample.version_added.v1` | Re-approval | `approvedSampleId`, `versionNo` | Planner, search |
| `approved_sample.status_changed.v1` | Superseded or withdrawn | `approvedSampleId`, `status`, `supersededBySampleId?` | Planner, dashboards, search |
| `material_check.recorded.v1` | Create | `materialCheckId`, `approvedSampleId`, `result`, `locationNodeId`, `responsibleOrgId` | Planner, dashboards (W43), search |
| `material_check.triaged.v1` | Triage or dismissal | `materialCheckId`, `decision` | Planner, dashboards |
| `material_check.resolved.v1` | Resolve | `materialCheckId` | Planner, dashboards |
| `work_item.upserted.v1`, `work_item.closed.v1` (E-03) | Section 6.4 | Per the catalogue | My Work |

Document control's E-10 and E-11 carry `kind = 'sample'` (the extension EV-4 of that design already widens `kind`).

### 6.2 Events consumed

| Event | Producer | What this module does |
| --- | --- | --- |
| E-04 `document.ready.v1` | Documents | Marks photos ready, so a submit or a check can proceed |
| E-31 `ncr.closed.v1` | Quality | Finds the check with this `ncr_id` (a unique index) and resolves it |
| `deviation.status_changed.v1` | Deviation register (PR #83) | On `closed` or `accepted`, finds the check with this `deviation_id` and resolves it |
| E-07 `participant.status_changed.v1` | Tenancy | A suspended participant cannot create checks (the policy service refuses), and open triage items go to reassignment through the work item store |
| E-08 `project.status_changed.v1` | Projects | On closed the register and the checks are read-only |

Consumers dedupe on `event_id` and are idempotent. A poison message goes to the dead-letter path (ADR-0013).

### 6.3 Ports

| Port | Direction | Contract |
| --- | --- | --- |
| `DeviationRegister.raise(tx, input)` | Required (PR #83 §9.3) | Called by the triage. Input: `sourceKind = 'installed_material_mismatch'` (a request to PR #83, section 12.2; until it is added the fallback is `substitution_request`), `sourceRecordId` = the check id, `specSectionRef` and `baselineItemIds` from the approved version's specification section and its baseline links, `severity`, `category` (`material_substitution` when the aspects include manufacturer or model, else `finish_or_appearance`), `wbsNodeId`, `locationId`, `disciplineId`, `hasCost: false`. Idempotent on the source key, so a retry returns the same id. No amount crosses |
| `Ncrs.raiseFromObservation(tx, input)` | Required (a **request** to the quality design, section 12.2) | Creates and issues an NCR in the caller's transaction and under the caller's permissions (`ncr:create`, `ncr:issue`). Input: `sourceKind = 'observation'`, `sourceRecordType = 'material_check'`, `sourceRecordId`, `severity`, `category = 'material'`, `description` (system text built from the sample reference, the aspects and the note), `responsibleOrgId`, `locationNodeId`, `wbsNodeId`, `isUnapprovedDeviation`, `causesDelay: false`. Returns `{ncrId}`. When `isUnapprovedDeviation` is true the quality module raises the deviation itself (quality §3.6), so this module does not call both |
| `ApprovedSamples.compare(tx, {approvedSampleId, manufacturer, model})` | **Provided** to the MIR module | Returns `{result: 'match' or 'differs' or 'not_current', differing: [...], versionId}`. Comparison is on the approved version snapshot, after trimming, case folding and collapsing spaces. It runs under the caller's scope, and a hidden sample answers like a missing one |
| `ApprovedSamples.recordDeliveryCheck(tx, input)` | **Provided** to the MIR module | Inserts a `sample_delivery_checks` row, idempotent on `(mirRequestId, mirAttemptNo)` |
| `ApprovedSamples.forLocation(viewer, locationNodeId)` | **Provided** | The samples applicable at a node. The site-walk read of section 7.3 |
| `MaterialChecks.summary(viewer, projectId)` | **Provided** to dashboards | Counts and rows for W43, under the viewer's scope |
| `NumberingService.allocateNumber` | Required | Record type `material_check`. The submittal numbering is document control's |
| `WorkflowEngine`, `WorkItemSource`, `registerNotificationType`, `AuditService.record`, `PolicyService`, `CalendarService`, `DocumentsService`, `OutboxPublisher`, `DocumentJobs.submit` | Required | As in document control §5.3 |

### 6.4 Work items (My Work, ADR-0015 `WorkItemSource`, source `samples.<type>`)

| Item | Assignee | Opens | Closes | Due |
| --- | --- | --- | --- | --- |
| Record custody and attach approved photos | Responsible organisation's QA/QC and document controller | At approval, when there is no custody event or no `approved_sample_photo` | A custody event and at least one approved photo exist | 3 working days |
| Record the seal tag | Resident engineer of the approving consultant | At approval | `seal_tag_ref` set | 3 working days |
| Triage a mismatch | Consultant reviewers with `material_check:triage` and the discipline | A `differs` check is created | Triaged or dismissed | `triage_due_at` |
| Follow the NCR or deviation | The checker (information item) | Triage | The check resolves | None |

An item past its due date is overdue at read time and a periodic job publishes `work_item.upserted` once when it turns overdue (the pattern of document control §4.6). Due dates come only from the calendar service.

### 6.5 Notifications (ADR-0015 planner)

This module has no send call. It registers these types at boot with `registerNotificationType` (none is `commercial`), and publishes the events above. The planner applies `canView` per recipient and per-user preferences. Bodies carry references, states and a link, never a note.

| Type | Event | Audience hint | Class |
| --- | --- | --- | --- |
| `approved_sample.listed` | `approved_sample.listed.v1`, `.version_added.v1` | Client side (developer, PMC, cost consultant), consultants of the discipline, the responsible organisation, and the main contractor | Default in-app, daily email digest |
| `approved_sample.status_changed` | `approved_sample.status_changed.v1` | The same, plus anyone with an open check on it | In-app and email |
| `material_check.differs_recorded` | `material_check.recorded.v1` with `differs` | Consultant triagers of the discipline, the responsible organisation's project manager, PMC, the checker (receipt) | Mandatory for the triagers |
| `material_check.triage_overdue` | Overdue job | The consultant's project manager | Mandatory |
| `material_check.triaged` | `material_check.triaged.v1` | The checker, the responsible organisation, the client side if they did not check | In-app and email |
| `material_check.resolved` | `material_check.resolved.v1` | The checker, the client side | In-app |

A static check fails the build if this module imports a mail, push or socket client, the same rule as the other modules.

## 7. Cross-cutting

### 7.1 Attachments (L-016, ADR-0007)

Files live in the documents module only (R-40): no file column in this module, enforced by the static and schema checks of document control §7.1. Roles used here: `sample_photo`, `datasheet`, `test_report`, `compliance_statement` (existing), and new `approved_sample_photo`, `as_submitted_photo`, `installed_photo`. `price_bearing` is false on every link here, and a sample submittal has `pricing = 'none'`, so the CON file rules of document control §2.5.6 never trigger. A check photo is a web-sized image that passes the ADR-0007 scan before it counts as ready. EXIF metadata is stripped from every derived rendition the gallery serves.

### 7.2 Audit

Identifiers and hashes only (spec 01 R-37). Action names: `sample.submitted` (document control), `approved_sample.listed`, `approved_sample.version_added`, `approved_sample.superseded`, `approved_sample.withdrawn`, `approved_sample.tag_recorded`, `approved_sample.areas_changed`, `approved_sample.custody_recorded`, `approved_sample.label_printed`, `material_check.recorded`, `material_check.triaged`, `material_check.dismissed`, `material_check.voided`, `material_check.resolved`, `sample_delivery_check.recorded`. A denied read of a hidden sample or check writes nothing beyond the standard access log. A failed audit write fails the command (Standards §4).

### 7.3 The site-walk read and the label QR

A participant on a walk needs the samples that apply where they stand. `GET /approved-samples?locationNodeId=X&locationMode=applicable` returns the `current` samples whose areas are the node **or an ancestor** of it, plus project-wide samples:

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

This is a query, not a policy, so the `OR` is allowed (R9 bans it in policies). The ancestor test uses `starts_with` and never `LIKE`, because the project rule is that path queries use the leakproof function under row security. The column that holds the node path is named in the project-structure slice.

`locationMode=at` returns only the samples whose area is exactly X.

**QR.** The platform owns `qr_tokens` and the resolver (ADR-0010 D2). This module registers the target kind `approved_sample` and implements `describe(target, principal)`: `current` returns the sample card, `superseded` returns "Superseded by `<ref>`" with the date, `withdrawn` returns "Withdrawn". The adapter runs only after the resolver has authenticated the user and the policy service has allowed `qr_code:scan` and `approved_sample:view`. A denial returns the uniform not-valid response and no sample data. A QR on a label never opens an anonymous page (L-033).

### 7.4 Search (U-02)

A search document per approved sample and per check, written in the same transaction, filtered per record by the caller's view check (`search:query`). Indexed: for a sample, reference, titles (EN and AR), category, system, manufacturer, model, colour and finish, specification section, BOQ item code, area names, status, seal tag reference, custody place. For a check, reference, sample reference, location path, result, aspects, state. **Excluded:** notes of checks are not indexed (free text a person typed, searched by id only), pending and rejected submittals (the document control search rules apply to them), and datasheets and certificates. Nothing indexed can hold money.

### 7.5 Dashboards (PR #76)

Two thin widgets, both class WSH, no money, registered with the dashboards registry at boot. IDs W42 and W43 follow W40 and W41 of PR #83, and the leader places them in PARTIES.md (request DR-1, section 12.2).

| Widget | Shows | Data class | Requires | Release |
| --- | --- | --- | --- | --- |
| **W42 Approved samples** | Count of current samples by system, and the latest approved samples with a thumbnail, reference, approval date and the specification section | L (live read through the module's public read) | `approved_sample:view` | R1 |
| **W43 Material mismatches** | Open mismatches (`state = open`), the oldest age in working days, overdue for triage, and the list with sample reference, location path, aspects, age and triage state. Each row links to the check | L, from the partial index | `material_check:view` | R1 |

Result schemas have no field named `total*` and every count is scoped to the viewer (dashboards §2.1, §3.5). Default placements (dashboards §2.4): W42 and W43 on `developer` and `pmc`; W42 on `cost_consultant`; W42 and W43 on `lead_consultant` and `supervision_consultant`; W43 on `main_contractor`, `nominated_subcontractor` and `domestic_subcontractor` (their own responsible scope, A2); W42 on `design_subconsultant` (own discipline). The client oversight dashboard (dashboards §2.6) gains both, so "I walked the site and found a different material" and "what did we approve" are one click from the first page. The aggregate-leak suite of dashboards §10.2 includes both widgets (section 9).

### 7.6 Security notes (STRIDE, short)

| Threat | Control |
| --- | --- |
| Pending or rejected sample photos reach the client | Promotion links only photos of an approved revision. The gallery reads WSH rows that never reference the GRT submittal. Test AC-MS-4 |
| A price reaches the gallery | No money columns, `MONEY_IN_TEXT` on free text, no datasheet promotion, `boq_item_ref` is a code. Test AC-MS-17 |
| Forged or mistaken check | Authenticated participant only, server time, immutable evidence, photos hashed by ADR-0007, void with a reason, per-user rate limit (the platform limit with the 429 headers of conventions §8.4) |
| A check on a hidden sample reveals it exists | A hidden sample answers `404`, a hidden body id `422 REFERENCE_INVALID`, with the same body and timing as a missing one |
| A client creates an NCR without the right | Triage needs `ncr:create` and `ncr:issue` held by the **triager**. The create action never calls the port |
| Location leak through photos | EXIF stripped from served renditions. Originals stay behind the grant |
| Repudiation of a triage | Audit event with actor, time and decision. The ports return ids that stay on the row |

### 7.7 Screens (for the web slices, mobile first)

- **Site walk (mobile):** pick the location (or scan a label), see the applicable samples with photos, tap one, take a photo, press "Matches" or "Differs" (aspects as tick boxes, a note), send. One screen, three taps for a match.
- **Gallery:** cards grouped by system, filter by area and category, a sample page with photos, specification section, manufacturer and model, approval date and letter, seal tag, where it is kept, and the checks made against it.
- **Triage queue (consultant):** open mismatches, oldest first, each with the sample photos beside the installed photos, three buttons: deviation, NCR, no action.
- **Sample submittal wizard (contractor):** material details, usage areas, photos, attachments, submit. It uses the review workspace of document control for the review.

## 8. Permissions and catalogue requests

No permission string is invented for use. Every name below is either in the spec 01 §3.3 catalogue or a request to add one (section 8.2), and a request is not used as a permission until it lands. Until a request lands, the interim column applies.

### 8.1 What each role does

| Role (party) | Does | Permissions |
| --- | --- | --- |
| Site engineer, document controller (contractor, subcontractor) | Creates and submits samples, records custody, attaches approved photos, records a check | `submittal:create`, `edit`, `submit`; `approved_sample:view`, `edit`; `material_check:view`, `create` |
| QA/QC manager (contractor) | The same, and records custody | as above |
| Contractor project manager | Views, records checks | `approved_sample:view`; `material_check:view`, `create` |
| Resident engineer, discipline reviewer (consultant) | Reviews and approves the sample, records the seal tag, triages, withdraws | `submittal:review`, `approve`, `reject`; `approved_sample:view`, `tag`, `withdraw`; `material_check:view`, `create`, `triage` |
| Project director, developer representative (developer), PMC representative | Reads the gallery, records checks on a walk, approves a finish when the chain names them | `approved_sample:view`; `material_check:view`, `create`; `submittal:approve` on the `client_approval` step |
| Cost consultant (PQS) | Reads the gallery and the checks | `approved_sample:view`; `material_check:view` |
| Labourer, kiosk user | Nothing. Labourers report through their foreman (L-032) | none |

The party class ceilings (spec 01 §3.4.1, PARTIES): `developer` class gets `approved_sample:view`, `material_check:view`, `create`; `consultant` class gets all of both resources; `contractor` class gets `approved_sample:view`, `edit`, `material_check:view`, `create`; `subcontractor` class the same on its own scope; record-only classes get nothing.

### 8.2 Catalogue requests for the spec 01 edit

| ID | Request | Interim |
| --- | --- | --- |
| CR-S1 | New resource `approved_sample` with actions `view`, `edit`, `tag`, `withdraw`, release R1, ceilings as in 8.1. `tag` and `withdraw` stay off the contractor and subcontractor classes | None. `submittal:view` cannot serve, because the client is not a grantee of a submittal. The gallery slice waits for this request |
| CR-S2 | New resource `material_check` with actions `view`, `create`, `triage`, release R1. `create` for every class that logs in, `triage` for the consultant class only | None. The slice waits |
| CR-S3 | `qr_code` target kind `approved_sample` (ADR-0010 D2 register) | The label prints without a QR until it lands |
| CR-S4 | ADR-0007 role registry: `approved_sample_photo`, `as_submitted_photo`, `installed_photo` | None |
| CR-S5 | Numbering record type `material_check`, prefix `MCK` (check for a collision with other prefixes in the integration map) | None |

## 9. Acceptance criteria and tests

Every slice runs the common test set of document control §8 (T-common): the registry lists every new table with one class and `FORCE` on, the cross-tenant matrix ST-02, the cross-party matrix ST-05 on the WSH and GRT tables, hidden-record route tests (path id `404 NOT_FOUND`, body id `422 REFERENCE_INVALID`, visible forbidden `403 FORBIDDEN`, the same body and timing for hidden and missing), the migration test with a restore note, and audit atomicity. Integration tests run in CI only (this container has no Docker).

| ID | Given, when, then |
| --- | --- |
| AC-MS-1 | **Submit rules.** A sample draft without a ready `sample_photo` is refused with `SAMPLE_PHOTO_REQUIRED`. Without a datasheet (kind `physical_sample`) it is refused naming the field. A mock-up without a datasheet passes. Without a usage location and not project-wide it is refused |
| AC-MS-2 | **Responsible organisation.** A subcontractor submits for its own scope: allowed. The main contractor submits for its subcontractor: allowed. A sibling subcontractor submits for another: `SAMPLE_SUBMITTER_NOT_RESPONSIBLE` |
| AC-MS-3 | **Same engine.** A sample goes submitter, main contractor, consultant, and an approval creates one register row, one version, the areas, the as-submitted photo links and a seeded custody event, all in the decision transaction. A forced failure in the handler rolls the decision back and leaves no row (mutation test: remove the handler call and the test fails) |
| AC-MS-4 | **No leak of pending or rejected.** A sample in review, returned or rejected has no `approved_samples` row. As the developer representative and the PMC (when the chain does not name them), `GET /approved-samples` lists none of its photos, and `GET /sample-submittals/{id}` is `404 NOT_FOUND` for them (no grant) |
| AC-MS-5 | **Client sees approved.** After approval, the developer representative, the PMC and the cost consultant see the sample, its photos, specification section, manufacturer, model, approval date and letter. The review comments and markups are not reachable |
| AC-MS-6 | **Stable reference.** A sample approved at revision 0, changed and approved again at revision 1 keeps the same `ref` and label. The register has two versions, the current one is version 2, and version 1 and its photos remain readable |
| AC-MS-7 | **Replacement.** A new sample with `replacesSampleId` leaves the old one `current` until approved, then `superseded` in the same transaction. Scanning the old label shows "Superseded by". A replacement of a non-current sample is `APPROVED_SAMPLE_NOT_CURRENT`. A rejected replacement leaves the old sample `current` |
| AC-MS-8 | **Later rejection does not unapprove.** A rejected revision 1 of an approved sample leaves version 1 current |
| AC-MS-9 | **Seal tag.** The consultant records the tag once. A second attempt is `SEAL_TAG_ALREADY_RECORDED`. A contractor cannot record it (`403`) |
| AC-MS-10 | **Custody.** Events append with a place. Concurrent events get distinct `seq`. The cache equals the last event (drift test: create events through the service, compare, and remove the cache update in a mutation check). An event after `disposed` is `CUSTODY_CLOSED`. UPDATE and DELETE of events are refused for every role |
| AC-MS-11 | **Gallery filters and facets.** Filters by system, category and area return the right rows. Facet counts equal the number of rows the caller may see (aggregate-leak test: a subcontractor's counts exclude an unrelated trade's sample) |
| AC-MS-12 | **Site walk.** A sample approved for "Level 12" is returned at a unit on Level 12, not at Level 13. A project-wide sample is returned everywhere. `locationMode=at` returns only exact matches |
| AC-MS-13 | **Check, matches.** A client creates a `matches` check with a photo: state `recorded`, a `MCK` reference, one audit event. Without a photo: `MATERIAL_CHECK_PHOTO_REQUIRED` |
| AC-MS-14 | **Check, differs.** A client creates a `differs` check with aspects and a note: state `open`, a work item for the consultant triagers, a planner notification to them and to the responsible organisation's project manager, W43 shows it. Without aspects or a note: `MATERIAL_CHECK_DIFFERENCE_REQUIRED` |
| AC-MS-15 | **Triage.** The consultant triages to a deviation: `DeviationRegister.raise` is called once with `sourceRecordId` = the check id and no amount, and a retry returns the same deviation id. To an NCR: `Ncrs.raiseFromObservation` creates an NCR against the responsible organisation. A consultant without `ncr:issue` gets `403` and no row changes. A second triage is `MATERIAL_CHECK_ALREADY_TRIAGED`. Two concurrent triages: one wins and the other gets `409 STALE_VERSION`. Before a receiving port is registered, triage to it is `422 TRIAGE_TARGET_UNAVAILABLE` and `no_action` still works |
| AC-MS-16 | **Resolve.** `ncr.closed.v1` or a closed deviation event moves the linked check to `resolved`. Replaying the event changes nothing |
| AC-MS-17 | **No money.** The fitness test finds no money column in any table of this design. `MONEY_IN_TEXT` refuses a price in a note, a place or a BOQ item code. As the cost consultant, no endpoint, search result, export, notification, work item or widget of this module returns an amount or a CON id |
| AC-MS-18 | **Evidence is immutable.** An UPDATE of `result`, `note` or the sample version on a check is refused by the trigger for every role. A void keeps the row and its photos. Only the author within one hour, or a consultant, may void |
| AC-MS-19 | **Not current.** A check against a superseded or withdrawn sample is `APPROVED_SAMPLE_NOT_CURRENT` and names the replacement when visible |
| AC-MS-20 | **Hidden sample.** A subcontractor asks for an unrelated trade's sample: `404 NOT_FOUND`. A check body naming it: `422 REFERENCE_INVALID`, the same body and timing as a missing id |
| AC-MS-21 | **MIR.** With a MIR linked to a sample, `compare` returns `differs` when the manufacturer or model differs after normalisation, and the quality module refuses `approved` (`MIR_SAMPLE_MISMATCH`, a quality code requested in section 12.2). `recordDeliveryCheck` is idempotent per attempt |
| AC-MS-22 | **Notifications only through the planner.** The static check finds no direct send in this module. Each registered type renders in English and Arabic. A recipient who cannot view the check gets no notification |
| AC-MS-23 | **Photo privacy.** The web rendition served by the gallery has no EXIF position. The original is `403` for a viewer without the grant |
| AC-MS-24 | **QR.** The label QR of a current sample opens the card for a permitted user. Signed out, it reveals nothing. Superseded and withdrawn show their status. Unknown, malformed and revoked tokens give one uniform response |
| AC-MS-25 | **Dashboards.** W42 and W43 render for the developer, PMC, consultants and contractors per section 7.5, absent for a caller without the permission (`404`), with scoped counts and no `total*` field |

Named mutation checks for the independent reviewer: remove the `approved_samples` creation from the handler (AC-MS-3 fails); remove the photo-promotion filter so a rejected revision's photos link (AC-MS-4 fails); drop the immutability trigger on `material_checks` (AC-MS-18 fails); make triage call both ports (AC-MS-15 fails); drop `starts_with` for a prefix `LIKE` (AC-MS-12 fails the leakproof lint).

## 10. Demo seed

The demo project is the synthetic "Larkspur Heights Tower" of `docs/design/demo-seed/` (on PR #82, until it merges). This design adds one file, `06-material-samples.yaml`, and asks for the schema and checker to learn two new top-level keys (`material_samples`, `material_checks`) and the new role ids used below, in the same slice (MS-8). Everything is fictional, dates are whole-day offsets from the clone day, and no price appears (the deny-list rule and L-039 hold).

```yaml
# Approved samples, one sample in review, and one mismatch found by the client.
material_samples:
  - id: 'smp-001'
    number: 'SUB-LH-SMP-0001'
    title: 'Porcelain floor tile 600x600, matt grey'
    category: 'tiles'
    system: 'architectural_finishes'
    manufacturer: 'Dunmore Ceramics'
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
    areas: ['L12 to L20 apartments, wet areas']
    custody:
      place_kind: 'sample_room'
      place_text: 'Sample room SR-1, shelf B2'
      holder_company: 'gc-ironbark'
    photos: ['as submitted, 3 views', 'tagged sample']
  - id: 'smp-002'
    number: 'SUB-LH-SMP-0002'
    title: 'Wall-hung WC and basin set, white'
    category: 'sanitary_ware'
    system: 'plumbing_sanitary'
    manufacturer: 'Meadow Sanitaryware'
    model_ref: 'MS-WH-200'
    spec_section: '22 40 00'
    boq_item_ref: 'B-22.4.2'
    responsible_company: 'dom-palmcool-mep'
    submitted_by: 'u-tomas'
    status: 'approved'
    approved_by_company: 'lead-alder-finch'
    approved_day: -30
    review_code: 'B'
    seal_tag_ref: 'AF-RE-0431'
    areas: ['L12 to L20 apartments, bathrooms']
    custody:
      place_kind: 'sample_board'
      place_text: 'Sanitary board, site office, panel 3'
      holder_company: 'dom-palmcool-mep'
    photos: ['as submitted, 2 views', 'tagged sample']
  - id: 'smp-003'
    number: 'SUB-LH-SMP-0003'
    title: 'Recessed LED downlight, 3000 K, 90 mm cut-out'
    category: 'light_fittings'
    system: 'electrical_lighting'
    manufacturer: 'Larkfield Lighting'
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
    areas: ['L12 to L14 corridors']
    custody:
      place_kind: 'sample_board'
      place_text: 'Lighting board, site office, panel 1'
      holder_company: 'dom-palmcool-mep'
    photos: ['as submitted, 2 views', 'tagged sample']
  - id: 'smp-004'
    number: 'SUB-LH-SMP-0004'
    title: 'Ceramic basin mixer, brushed nickel'
    category: 'sanitary_ware'
    system: 'plumbing_sanitary'
    manufacturer: 'Meadow Sanitaryware'
    model_ref: 'MS-MX-31'
    spec_section: '22 40 00'
    boq_item_ref: 'B-22.4.3'
    responsible_company: 'dom-palmcool-mep'
    submitted_by: 'u-tomas'
    status: 'in_review'
    submitted_day: -3
    note: 'Shows that a pending sample is not visible to the client until approved.'
material_checks:
  - id: 'mck-001'
    number: 'MCK-LH-0001'
    sample: 'smp-003'
    location: 'L12 corridor, east end'
    checked_by: 'u-nadia'
    checked_day: -1
    result: 'differs'
    differs_aspects: ['manufacturer', 'model']
    note: 'Fitting in the ceiling has a different brand and a cooler light than the board sample.'
    state: 'open'
    triage_due_day: 1
```

The seed gives the gallery three systems (finishes, plumbing, lighting). The plumbing set was approved with comments (code B), so it also shows the comment actions of document control. A fourth sample is still in review and must stay invisible to the client personas. The mismatch is one the client persona `u-nadia` found on a walk, waiting for the consultant `u-ibrahim` to triage. In the demo, `u-nadia` opens the gallery on L12, taps the light fitting sample, takes a photo and presses "Differs", and then `u-ibrahim` opens the triage queue. Photos in the demo are generated placeholder images, never real product photos (no brand logos), and the company names stay fictional.

## 11. Slice plan

Each slice is one PR (Standards §14), with a forward-only migration, tests first, and the T-common test set. Prerequisites (not built here): the tenancy core and grant functions, the audit log, `@pm/policy`, the documents module, the engine with one real template end to end, the calendar service, the outbox, `NumberingService`, LBS tables with a node path, and document control slices DC-3 (submittal core), DC-4 (actions and the gate) and DC-5 (chain settings and kinds).

| Slice | Content | Migrations | Tests beyond T-common |
| --- | --- | --- | --- |
| MS-0 Foundations | Module skeletons, problem codes in `@pm/contracts`, registry entries, the new attachment roles, numbering registration of `material_check`, catalogue requests CR-S1 to CR-S5 landed in spec 01 | none | Catalogue check: every permission used exists. Problem-code catalogue test |
| MS-1 Sample submittal | Kind `sample`, `sample_details`, `sample_usage_locations`, facade routes, submit rules, `chain.client` fact, sample-log route | `ms_sample_submittal` | AC-MS-1, AC-MS-2. Kind registered in the engine. Required-field mapping |
| MS-2 Approved register | `approved_samples`, versions, areas, the `onClosed` branch, supersession, withdrawal, work items, events | `ms_approved_register` | AC-MS-3, 4, 5, 6, 7, 8. Handler rollback and mutation checks. Write-once tag trigger |
| MS-3 Custody, tag, photos, label | `sample_custody_events`, cache, `:record-tag`, gallery photo roles, label job | `ms_custody` | AC-MS-9, AC-MS-10, AC-MS-23 |
| MS-4 Gallery reads, search, QR, widget W42 | Lists, facets, detail, `forLocation`, search documents, QR adapter, W42 | `ms_gallery_search` | AC-MS-11, 12, 24, 25 (W42). Aggregate-leak suite entry |
| MS-5 Installed-material check | `material_checks`, create, void, the immutability trigger, work items, planner types, events | `ms_material_checks` | AC-MS-13, 14, 18, 19, 20, 22 |
| MS-6 Triage and resolution | Triage routes, the two ports with null implementations until the other modules ship, the resolve consumers, W43 | none | AC-MS-15, 16, 25 (W43). Idempotent port calls. Consumer replay |
| MS-7 MIR link | `sample_delivery_checks`, `compare` and `recordDeliveryCheck` ports | `ms_delivery_checks` | AC-MS-21, with the quality module's slice |
| MS-8 Demo seed and acceptance run | `06-material-samples.yaml`, schema and checker extension, the demo story run through the UI | none | The demo story end to end. AC-MS-17 across the seeded data |

MS-4 and MS-5 can run in parallel after MS-2. MS-6 needs the quality module's `Ncrs.raiseFromObservation` and the deviation register, and ships with null ports before them (the triage to `no_action` and the data model still work).

## 12. Open questions, requests and deviations

### 12.1 Questions

| ID | Question | Proposed answer in this design | Who |
| --- | --- | --- | --- |
| OQ-S1 | May datasheets and test certificates be shown to the client in the gallery? | Not in R1 (they can carry a price). A later explicit "publish to gallery" action by the consultant, with a confirmation that the file has no prices | Owner, then leader |
| OQ-S2 | Should the client be notified of every approved sample, or only in a daily digest? | A daily digest by default, immediate for the client's own review step. Each user can change it | Leader |
| OQ-S3 | Should a MIR for certain categories be impossible without a sample link? | Not in R1. The port exists, a project setting can require it in R2 | Leader |
| OQ-S4 | Does a subcontractor see the approved samples of other trades? | No: own responsibility and discipline only. The main contractor sees all | Leader |
| OQ-S5 | After handover, do the physical samples matter (the defects period)? | Custody stays recordable until `disposed`. Nothing blocks handover. The handover dossier lists retained samples in R4 | Owner (with question l) |
| OQ-S6 | Is "matches" a claim the owner wants an approval for? | No. It is an observation with a photo. Only a mismatch needs a decision | Owner |

### 12.2 Requests to other designs and specs

| ID | To | Request |
| --- | --- | --- |
| VR-1 | Variations and deviations design (PR #83) | Add source kind `installed_material_mismatch` to `DeviationRegister.raise` (the check id is the source record). Until then `substitution_request` is the fallback |
| QR-1 | Quality design (`04-quality.md`, PR #82) | Enable NCR `source_kind = 'observation'` in R1 (the design lists it but creates only `wir`, `mir`, `audit`), with a `record_link` to a `material_check`, and expose `Ncrs.raiseFromObservation(tx, input)` of section 6.3 (create and issue in the caller's transaction) |
| QR-2 | Quality design | Add `approved_sample_id` to `mir_details`, call `ApprovedSamples.compare` at submit and `recordDeliveryCheck` at the result, add `MIR_SAMPLE_MISMATCH` (422), and keep the R-11 MAS comparison as is. Both comparisons apply when both links exist |
| DC-1 | Document control design (PR #69) | Add kind `sample` (code `SMP`) to §2.4.1 and §2.5.1, the sample branch of `onClosed` (§4.4), the roles of section 7.1, and the note that images are one-page documents for markup |
| DR-1 | Dashboards design (PR #76) and PARTIES | Add W42 and W43 and their default placements (section 7.5) |
| ADR7-1 | ADR-0007 | Add the roles `approved_sample_photo`, `as_submitted_photo`, `installed_photo`, and state that served renditions strip EXIF |
| EV-S1 | Integration map | Add the events of section 6.1 and the identifier `MCK-`, and extend E-10 and E-11 `kind` with `sample` |
| SP-1 | Spec 02 §5.3 and §4.1 | State that a material sample is a submittal kind with the optional client step for the project's listed systems. Add the approved-sample register and the installed-material check as spec 02 entities (the module is `samples`) |
| SP-2 | Spec 04 §5 | Add the installed-material observation as an NCR source and the MIR sample link |
| SP-3 | Spec 01 §3.3 | Add the resources of CR-S1 and CR-S2 |

### 12.3 Spec edits this design needs (for the leader's spec-edit pass)

| Spec location | Edit |
| --- | --- |
| Spec 02 §4.1 | Add entities `sample_detail`, `approved_sample`, `approved_sample_version`, `sample_custody_event`, `material_check`, `sample_delivery_check` and the submittal kind `sample` |
| Spec 02 §5.3 | Add the sample chain (client step for listed systems) and the approval projection |
| Spec 02 §3.2 | Map `approved_sample` and `material_check` to the new catalogue resources |
| Spec 02 §12 | Add acceptance criteria AC-MS-1 to AC-MS-25 as spec acceptance criteria |
| Spec 04 §5 | The NCR source `observation` and the MIR sample link |
| `docs/product/UPGRADES.md` | One upgrade row for material samples and the installed-material check, release R1, owner L-050 |

### 12.4 Assumptions, unverified facts and deviations from the brief

- **A-S1.** Markup layers and comment anchors work on an image treated as a one-page document. Document control §2.4.2 describes pages and fractions, so this holds if the documents module reports one page for an image. To confirm with the documents design.
- **A-S2.** The documents module can link the same document version to a second record (content-addressed blobs, ADR-0007 summary). The promotion in section 2.4 depends on it.
- **A-S3.** `lbs_nodes` has a path column that supports `starts_with` ancestor tests (the rule in the handover for subtree queries). The exact column name is the project-structure slice's.
- **Practice is not independently verified.** The workflow (sample submitted to the consultant, approved, tagged, kept on a board, later compared on site) follows the owner's words in L-050 and L-045, spec 02 §5.3 ("MAS for finishes: contractor to consultant to developer") and the lifecycle research on the leader branch. This design makes no regulatory claim and cites no UAE standard. No authority requirement about samples was checked, so none is encoded.
- **Deviation from the brief.** The brief says "samples are a submittal type in that engine". They are, but the **client-side gallery is a separate WSH register**, not a view over the GRT submittal. A view cannot work, because the client is not a grantee of a submittal unless the chain names it, and giving every client side a grant on every sample submittal would expose pending photos and review comments. The sibling-table pattern is the one document control already uses for drawings.
- **Deviation from the brief.** The brief names "specification deviation (PR #83) or an NCR (PR #82)" as triage targets. Both are reached through ports, and the NCR port and a new deviation source kind are requests (QR-1, VR-1). Decision: until a port is available, triage to that target is refused with `422 TRIAGE_TARGET_UNAVAILABLE` (listed in section 5.4), and `no_action` and the whole data model still work, so the slice can ship early and the rollout is staged without a temporary fallback in the code.
- **Names.** Event ids, the `MCK` prefix and widget ids W42 and W43 are proposals to be confirmed against the integration map and PARTIES (their pages are on other PRs).
