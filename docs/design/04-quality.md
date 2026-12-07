# Design 04: Quality (inspections, NCRs and snagging), R1

- **Status:** Draft, for leader review
- **Implements:** the R1 quality scope of `docs/product/modules/04-quality-hse-and-handover.md` (spec 04): work and material inspection requests, non-conformance reports and snagging
- **Reads with:** spec 01 §3.3 (permission catalogue), §3.2 (ABAC A1 to A9), §6 R-38, R-46, R-54; `docs/product/INTEGRATION_MAP.md` (E-ids, ports P-01 to P-06); ADR-0005, ADR-0007, ADR-0010, ADR-0013 (outbox, as summarised in the brief) and ADR-0014 (PR #43, proposed)
- **Binding inputs:** ledger L-016, L-023, L-026, L-032, L-033 and the leader addenda quoted as L-040 to L-044 (not yet on `main`; PR #52). Where this design leans on them it says so.

This is a technical design, not a spec. It decides how spec 04's R1 quality scope is built. It does not change the spec, the catalogue or the integration map. Anything it needs from them is listed in section 9 as a request. No permission string or event is invented: every `resource:action` below exists in spec 01 §3.3, and every event is an E-id in the integration map.

## 0. Decisions in one page

| # | Decision | Why |
| --- | --- | --- |
| Q-1 | One module `quality` in `apps/api/src/modules/quality/`, split by feature: `inspections`, `ncr`, `snags`, `external-records`. One public entry point (`index.ts`). No other module imports its internals (Std §2). | Std §2 |
| Q-2 | A WIR is one header row plus **one attempt row per submission cycle**. Attempt n is workflow cycle n (ADR-0014). The reference is `WIR-<project>-<seq>` and the displayed form is `WIR-<project>-<seq>-R<n-1>` from the second attempt. | Spec 04 R-6 and spec 01 R-8: resubmission keeps all history and never edits an earlier cycle |
| Q-3 | MIR shares the header and attempt tables with WIR (`kind = material`) and adds a one-to-one `mir_details` row. | Same states, same engine template shape, different fields |
| Q-4 | Checklist answers are rows (`inspection_checklist_items`), not a JSON blob. The forms builder (U-07) supplies the template definition only. | Per-item analytics (spec 04 §11), a database `CHECK` for `N/A needs a reason`, and no dependency on U-07 submission storage |
| Q-5 | Snag pins are **never stored by quality**. A snag holds `location_node_id` and `drawing_pin_id` (spec 02 owns the pin and its carry-forward, glossary C-3, spec 01 R-23). Quality adds only an immutable snapshot of where the pin was when the snag was logged. | One owner for coordinates, survives revisions by construction |
| Q-6 | NCR money lives in its own table `ncr_costs` with party-scope class CON, guarded by a second restrictive policy, not by a masked column. | L-044 / PR #62 ruling: hidden from consultant and client |
| Q-7 | Photo and video annotations are an **overlay** on an unchanged original (a vector layer keyed to the attachment link). The original bytes are never rewritten. | Evidence integrity (ADR-0007, U-18) |
| Q-8 | Separation of duties is enforced in the database transaction that applies the decision, by the workflow engine's `actor_not` constraint and again by a domain guard. Refusal is `403 FORBIDDEN`. | Spec 01 R-54; defence in depth |
| Q-9 | Every API error follows the leader rulings: path id missing or hidden `404 NOT_FOUND`, body id missing or hidden `422 REFERENCE_INVALID`, forbidden on a visible object `403 FORBIDDEN`, schema failure `400 VALIDATION_FAILED`, stale write `409 STALE_VERSION`. | Spec 01 R-38, R-46 |

## 1. Scope

### 1.1 In scope, by spec section and BP id

| Capability | Spec 04 / BP id | Design section |
| --- | --- | --- |
| Work Inspection Requests: scheduling (request a slot, accept or propose another), checklists, results (Approved, Approved with comments, Rejected), comment actions, re-inspection, hold-point release, no-ITP WIRs | §5.2, R-1 to R-9, R-51, R-52, BP-6.2.1 | 2, 3.1, 5, 6 |
| Material Inspection Requests: brand, model and batch checked against the approved submittal | §5.2, R-11, R-13, BP-6.2.2 | 2.4, 3.2 |
| Test certificates and inspection tags from laboratories and third-party inspection agencies, record-only (L-042): uploaded by the main contractor or the consultant against a request | §3.1 (third parties), L-041, L-042 | 2.5 |
| Authority inspections and certificates, recorded by main-contractor users because authorities never log in (L-040). They carry a `handover_prerequisite` flag for the R4 dossier checklist | L-040, L-041 | 2.5 |
| Failed inspection raises an NCR or a blocker linked to the responsible party (L-041) | §5.2 "Raise NCR", L-041 | 2.7, 3.3 |
| Non-Conformance Reports: severity, responsible party, root cause category and narrative, corrective and preventive action, disposition, re-inspection, close-out, back-charge decision or estimated cost | §5.3, R-14 to R-17, BP-6.2.3 | 2.6, 3.3 |
| Snagging and punch lists: floor-plan pins, photo and video annotation, trade assignment, contractor and consultant verification, acceptance, waiver, burn-down input | §5.7, R-44, AC-27 to AC-30, BP-15.2.1 | 2.8, 3.4 |
| Mobile-friendly responsive web (R1): large touch targets, bilingual RTL layout, camera capture | §8 field needs | 7.7, 8 |

### 1.2 Deferred or owned elsewhere

| Item | Where it goes |
| --- | --- |
| ITP templates and instances, hold-point definition, activation (BP-6.1.1) | A sibling design (`docs/design/04-itp.md`, not written yet). This design depends on a small contract from it (section 4.3) and on the table `itp_points`. See open question T-1. |
| Concrete cube sets, slump, MTC, FDT, pile tests (BP-6.3.1 to BP-6.3.4) | A later quality design. Pending owner question 2 of spec 04 §13.1. In R1 the certificates are attachments with role `test_certificate` on a WIR or MIR (record-only, L-042). R-18 to R-23 are not built here. |
| Laboratory and TPI logins | R2 (L-042). The data model already has `source_org_id` so their records can be attributed later without a migration of meaning. |
| E-29 `mir.result_recorded` publication | R3 per the integration map. In R1 the MIR result is recorded and visible, and nothing consumes it. |
| E-32 `ncr.backcharge_requested`, the link to a spec 05 back-charge | R2 (G-24). R1 stores the decision or the estimate. |
| Offline capture | R2 with native apps (spec 04 §13.2 item 4) |
| TOC, DLC, DLP tickets and the final account | R4, and **pending owner question l** (L-042 to L-044: the platform ends at handover). If question l is answered yes, the only quality-side extension is the section 9.4 "R4 optional extension": a `defect` source on NCR and snag-like items logged by the developer's or consultant's team and fixed by the contractor. Nothing in R1 depends on it. |
| Residents, occupants, rentals, facility management, unit QR | Withdrawn by L-042 to L-044 (ADR-0010). Not designed. |
| Hazard and HSE observations | Not quality. Labourers report through the foreman (L-032), in the HSE design. |

### 1.3 Non-goals

- No anonymous access of any kind. A QR on a location or a drawing leads to sign-in (R-55, L-033). Snag and WIR screens may be opened from a location QR only after sign-in and a policy check.
- No offline queue in R1. The API is built idempotent so R2 can replay a queue (section 5.1).

## 2. Data model

### 2.1 Conventions that apply to every table below

- **Tenancy.** Every table has `tenant_id uuid NOT NULL` referencing `tenants`. Row-level security is `ENABLE` plus `FORCE`, with the canonical policy `tenant_isolation` (`FOR ALL`, `USING` and `WITH CHECK` equal to `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid`). This is the only predicate the existing fitness test (`apps/api/test/support/rls-fitness.ts`) accepts. The party layer in 2.2 needs that test extended, in slice S1.
- **Project scope.** Project-scoped tables carry `project_id`. A parent exposes `UNIQUE (tenant_id, project_id, id)`, and every child foreign key is the composite `(tenant_id, project_id, parent_id)`. A row therefore cannot point at a parent in another tenant or another project, even through a bug. References to platform tables (`organisations`, `users`, `lbs_nodes`, `wbs_nodes`, `drawings`, `drawing_pins`, `document_versions`) are composite the same way, so those tables must expose `UNIQUE (tenant_id, id)` (and `(tenant_id, project_id, id)` where project-scoped). That is a dependency on the platform and project-structure slices, listed in section 8.
- **Envelope** (spec 01 §4.1): `id uuid` (opaque, random), `ref`, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version integer NOT NULL DEFAULT 1`, `deleted_at`, `owner_org_id`. All timestamps are `timestamptz` in UTC. The word "version" is never used for the counter (glossary C-14).
- **Soft delete.** Quality records are evidence. They are never hard deleted by users: `deleted_at` is set only for a Draft that was never submitted, with the retention reason "never entered the workflow". Reference uniqueness uses partial unique indexes `WHERE deleted_at IS NULL`, but a deleted draft **keeps its number** (spec 01 §4.3), so the partial index is on the reference **per live row** and the sequence is never reused.
- **Money** is `<name>_minor bigint` plus `currency char(3)` (glossary C-33). Every money column in this design is in `ncr_costs`.
- **Enumerations** are Postgres `text` columns with a `CHECK (... IN (...))`, not native enums, so adding a value is an expand step that needs no `ALTER TYPE`. The TypeScript type is derived from the same Zod schema (Std §3).
- **Language.** User-entered narratives record `language char(2)` (`en` or `ar`). Template-supplied text has `_en` and `_ar` columns. Nothing is machine translated.
- **Audit.** The audit log holds identifiers and hashes only (R-37). No table below stores a value that audit would need to copy.

### 2.2 Party-scope classes

The leader's ruling names the classes TEN, WSH, GRT and PRV, and PR #62 adds CON. The exact definitions are in ADR-0005 Amendment 1, which is not on `main` yet. This design uses the working reading below and marks it **to confirm** (T-2).

| Class | Meaning inside the host tenant | Rule applied to rows |
| --- | --- | --- |
| TEN | Tenant-wide plumbing, no party meaning | Tenant isolation only |
| WSH | Shared by every participant of the project (a shared workspace) | Any project member with the `view` permission and matching A1, A3, A4 |
| GRT | Granted to the owning organisation and to the organisations the record names (assigned, responsible, inspecting) | `owner_org_id`, `counterpart_org_id` or an explicit grant row matches the caller's organisation, **or** the caller holds a project-wide view role (developer representative, consultant resident engineer, main-contractor manager roles) |
| PRV | Private to the owning organisation | `owner_org_id` equals the caller's organisation |
| CON | Contract-scoped commercial data: only the contracting chain (main contractor, and a subcontractor for its own amounts). Hidden from consultant and client | The PRV rule plus a second restrictive policy keyed to the session setting `app.contract_scope` |

The second database layer follows threat-model decision D-05 (accepted in principle): the API sets `app.project_id` and `app.party_org_id` (and `app.contract_scope` where the caller is inside the contracting chain) per transaction, **after** the policy service has made its decision. The application-layer predicate stays the primary control. A GRT or CON table gets one restrictive policy in addition to `tenant_isolation`:

```sql
-- Shape only. The final text is fixed by ADR-0005 Amendment 1 and checked by the extended RLS fitness test.
CREATE POLICY party_scope ON snags AS RESTRICTIVE FOR ALL
  USING (
    nullif(current_setting('app.party_scope', true), '') = 'project'
    OR owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
    OR counterpart_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
  )
  WITH CHECK (
    owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
    OR nullif(current_setting('app.party_scope', true), '') = 'project'
  );
```

A restrictive policy is required because permissive policies are OR-ed together and would let the tenant policy alone satisfy the check.

### 2.3 Numbering, safe under concurrency

Spec 01 §4.3: references are `<TYPE>-<SCOPE>-<SEQ>`, per project and type, gap-free per transaction, never reused, and a rejected draft keeps its number. The platform owns numbering. This design states the contract and the implementation quality needs, so the slice can ship before the platform helper if it must.

```sql
CREATE TABLE record_sequences (
  tenant_id   uuid    NOT NULL,
  project_id  uuid    NOT NULL,
  record_type text    NOT NULL,           -- 'WIR', 'MIR', 'NCR', 'CAPA', 'SNAG', 'XIR'
  last_value  integer NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  PRIMARY KEY (tenant_id, project_id, record_type)
);

-- Called inside the transaction that inserts the record.
INSERT INTO record_sequences (tenant_id, project_id, record_type, last_value)
VALUES ($1, $2, $3, 1)
ON CONFLICT (tenant_id, project_id, record_type)
DO UPDATE SET last_value = record_sequences.last_value + 1
RETURNING last_value;
```

`INSERT ... ON CONFLICT DO UPDATE` takes the row lock, so two concurrent creators of the same type in the same project serialise on the sequence row and never see the same value. Because it runs in the record's own transaction, a rollback also rolls the number back (gap-free per transaction). A draft that is later deleted keeps its row and its number. Contention is one row per project and type and the lock is held for the rest of a short transaction, which is acceptable: creation is a human action, well under 10 per second per project. The numeric part is stored as `seq integer`, and `ref text` is built once by the application from the project code and the type prefix and stored, with `UNIQUE (tenant_id, project_id, ref)`. Tenants may configure prefix and padding, never reset a sequence (spec 01 §4.3). If the platform's `numbering.next(tx, projectId, type)` exists when the slice starts, quality calls it and this table is not created by quality. Type codes `WIR`, `MIR`, `NCR`, `CAPA` and `SNAG` come from spec 04 §4.1. `XIR` for external records is a proposal (section 9.3).

### 2.4 Inspections (WIR and MIR)

```mermaid
erDiagram
    INSPECTION_REQUESTS ||--|{ INSPECTION_ATTEMPTS : "one per submission cycle"
    INSPECTION_REQUESTS ||--o| MIR_DETAILS : "material only"
    INSPECTION_ATTEMPTS ||--|{ INSPECTION_CHECKLIST_ITEMS : answers
    INSPECTION_ATTEMPTS ||--o{ INSPECTION_SLOTS : "booking history"
    INSPECTION_ATTEMPTS ||--o{ WIR_COMMENT_ACTIONS : "from Approved with comments"
    INSPECTION_REQUESTS ||--o{ HOLD_POINT_RELEASES : releases
    INSPECTION_REQUESTS ||--o{ EXTERNAL_INSPECTION_RECORDS : "certificates and tags"
    INSPECTION_REQUESTS }o--o| NCRS : "may raise, or re-inspects"
    INSPECTION_REQUESTS ||--o{ INSPECTION_BLOCKERS : "may raise"
    NCRS ||--|{ NCR_RESPONSES : "one per RCA cycle"
    NCR_RESPONSES ||--o{ NCR_CAPAS : proposes
    NCRS ||--o| NCR_COSTS : "CON class"
    SNAG_LISTS ||--o{ SNAGS : contains
    SNAGS ||--o{ SNAG_STATUS_HISTORY : history
```

#### `inspection_requests` (header, class GRT)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `tenant_id`, `project_id` | uuid NOT NULL | Composite FK to `projects (tenant_id, id)` |
| `kind` | text NOT NULL | `work` or `material` |
| `purpose` | text NOT NULL | `work`, `reinspection` or `material`. `reinspection` requires `ncr_id` |
| `ref`, `seq` | text, integer NOT NULL | `WIR-<project>-<seq>` or `MIR-<project>-<seq>` |
| `discipline_id`, `trade_id` | uuid NOT NULL, uuid NULL | Reference lists (glossary C-15) |
| `wbs_node_id` | uuid NOT NULL | Package or activity the work belongs to |
| `location_node_id` | uuid NOT NULL | Always an `lbs_node` (glossary C-30). The WIR must carry a location (spec 04 §4.3) |
| `drawing_pin_id` | uuid NULL | Spec 02 pin. Required for floor-based work when a sheet exists |
| `drawing_id`, `drawing_revision_id` | uuid NULL | Revision the work was checked against (R-5). Both or neither |
| `itp_point_id` | uuid NULL | Composite FK to `itp_points` (design `04-itp`) |
| `no_itp_reason` | text NULL | R-52: `CHECK (itp_point_id IS NOT NULL OR length(btrim(no_itp_reason)) > 0)` |
| `ncr_id` | uuid NULL | Set on a `reinspection` request |
| `owner_org_id` | uuid NOT NULL | The requester's organisation (drives A2) |
| `counterpart_org_id` | uuid NULL | The inspecting organisation, set at submit from the ITP point or the project's consultant participant |
| `assigned_inspector_id` | uuid NULL | Optional named inspector, for A6 |
| `status` | text NOT NULL | Cached current state (section 3.1). One writer: the state handler, in the engine transaction |
| `current_attempt_no` | integer NOT NULL | Equals the highest `inspection_attempts.attempt_no` |
| `workflow_instance_id` | uuid NULL | Set at first submit |
| envelope | | `created_by`, `row_version`, `deleted_at`, and so on |

Constraints and indexes:

- `UNIQUE (tenant_id, project_id, id)` for composite children.
- `UNIQUE (tenant_id, project_id, ref) WHERE deleted_at IS NULL`.
- `CHECK (kind = 'material' OR purpose IN ('work', 'reinspection'))` and `CHECK ((purpose = 'reinspection') = (ncr_id IS NOT NULL))`.
- Indexes: `(tenant_id, project_id, status)`; `(tenant_id, project_id, location_node_id)`; `(tenant_id, project_id, counterpart_org_id, status)` for the inspector queue; `(tenant_id, project_id, owner_org_id, status)`; `(tenant_id, project_id, itp_point_id)`; one on every foreign key (Std §8).

#### `inspection_attempts` (class GRT, inherits the header's orgs)

One row per submission cycle. Immutable once `result` is set except for `closed_at`.

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `request_id` | uuid | Composite FK to the header |
| `attempt_no` | integer NOT NULL | 1, 2, 3 ... Equals the workflow cycle. `UNIQUE (tenant_id, project_id, request_id, attempt_no)` |
| `state` | text NOT NULL | `draft`, `submitted`, `scheduled`, `returned`, `approved`, `approved_with_comments`, `rejected`, `ncr_raised`, `cancelled` |
| `submitted_by`, `submitted_at` | uuid, timestamptz | SoD input (section 3.1) |
| `requester_notes` | text NULL | Language recorded in `requester_notes_language` |
| `result` | text NULL | `approved`, `approved_with_comments`, `rejected`. `CHECK` that `state` and `result` agree |
| `inspected_by`, `inspected_at` | uuid, timestamptz NULL | SoD: `inspected_by <> submitted_by` as a `CHECK`, and `inspected_by <> created_by` of the header |
| `result_comment` | text NULL | |
| `signature_event_id` | uuid NULL | U-14. A hold-point release requires one |
| `returned_reason` | text NULL | Set when `state = 'returned'` |
| `drawing_revision_stale` | boolean NOT NULL DEFAULT false | Set by the E-09 consumer (section 6.2) |

Indexes: `(tenant_id, project_id, request_id)`, `(tenant_id, project_id, state)`, and a partial index `(tenant_id, project_id, inspected_at) WHERE state IN ('approved', 'approved_with_comments', 'rejected')` for turnaround reports.

The database `CHECK (inspected_by IS NULL OR inspected_by <> submitted_by)` is a second line of defence for the segregation rule (R-8, R-54). The rule itself is in the engine and the domain guard (section 3.1).

#### `inspection_slots` (booking history, append-only, class GRT)

The booking flow (L-041): the contractor requests a slot, the consultant accepts or proposes another time, the inspection takes place.

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `attempt_id` | uuid | Composite FK |
| `kind` | text NOT NULL | `requested`, `accepted`, `proposed`, `confirmed`, `withdrawn`, `completed` |
| `starts_at`, `ends_at` | timestamptz NOT NULL | `CHECK (ends_at > starts_at)` |
| `actor_id`, `actor_org_id`, `at` | | Who and when |

A partial unique index `UNIQUE (tenant_id, project_id, attempt_id) WHERE kind = 'confirmed'` allows at most one confirmed slot per attempt, so two inspectors accepting at once cannot both win; the second `INSERT` fails and becomes `409 INVALID_STATE_TRANSITION`. No `UPDATE` or `DELETE` is granted on this table to the application role. The current slot is the latest row ordered by `at`.

**Visibility.** The booking and the result are visible to the parties involved and their managers only (L-040, L-041). That is the GRT rule: requester organisation, inspecting organisation, the package's subcontractor, plus managers (the project-wide roles in 2.2). A subcontractor of another package, and a consultant discipline outside the request, see nothing and get `404`. The developer's project-wide role sees the record; whether the developer is a "manager" for booking purposes is open question B-1.

#### `inspection_checklist_items` (class GRT)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `attempt_id` | uuid | Composite FK |
| `item_key`, `position` | text, integer | Stable key from the template and display order. `UNIQUE (tenant_id, project_id, attempt_id, item_key)` |
| `text_en`, `text_ar` | text NOT NULL | Snapshot of the template text. Never edited after instantiation |
| `mandatory` | boolean NOT NULL | |
| `template_ref`, `template_version` | uuid, integer | The `form_template` version this was instantiated from (spec 01 U-07) |
| `requester_answer` | text NOT NULL DEFAULT 'unanswered' | `yes`, `no`, `na`, `unanswered` |
| `requester_na_reason` | text NULL | `CHECK (requester_answer <> 'na' OR length(btrim(requester_na_reason)) > 0)` (R-7) |
| `inspector_answer`, `inspector_na_reason`, `inspector_comment` | text | Same shape, filled during the inspection |

R-7 (no submit with an unanswered mandatory item) is enforced twice: by the submit use case, and by a deferred constraint trigger that rejects the `submitted` transition while a mandatory row has `requester_answer = 'unanswered'`. Rows are inserted by the use case that creates the draft attempt, copied from the ITP point's checklist snapshot, or from the discipline's generic checklist when there is no ITP (R-52).

#### `wir_comment_actions` (class GRT)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `attempt_id` | uuid | |
| `text`, `language` | text, char(2) | |
| `owner_org_id`, `owner_user_id` | uuid | Who must act |
| `due_on` | date NOT NULL | |
| `status` | text NOT NULL | `open`, `done`, `accepted`. `done` is the requester's report. `accepted` is the inspector's acceptance |
| `done_at`, `done_by`, `accepted_at`, `accepted_by` | | `CHECK (accepted_by IS NULL OR accepted_by <> done_by)` |

R-51: while any row for an element is `open` or `done`, the next WIR or hold-point inspection for the same element cannot be submitted. "Element" is the pair `(wbs_node_id, location_node_id)`. A partial index `(tenant_id, project_id, status) WHERE status IN ('open', 'done')` serves the check.

#### `mir_details` (one-to-one with a material request, class GRT)

`request_id` is the primary key with a composite FK. Columns: `po_ref`, `delivery_ref` (text, spec 06 references later), `material_submittal_id` (composite FK to the spec 02 submittal, nullable only when `no_mas_reason` is set), `brand`, `model`, `batch_or_heat_no`, `quantity numeric(18,3)`, `uom`, `damage_notes`, `damage_found boolean`. R-11 compares `brand`, `model` and `batch_or_heat_no` to the approved submittal through the public read interface of `documents` (event E-11 keeps a local `approved_material_*` snapshot fresh). A mismatch makes `approved` impossible and leaves `rejected` or "send for MAS revision" (section 3.2). The quarantine flag (R-13) and the goods-receipt gate (R-12) belong to spec 06 in R3 and are not built here.

#### `hold_point_releases` (class GRT)

`id`, `tenant_id`, `project_id`, `request_id`, `attempt_id`, `itp_point_id`, `wbs_node_id`, `released_by`, `released_party_class` (`consultant` or `third_party`), `released_at`, `signature_event_id NOT NULL`. `UNIQUE (tenant_id, project_id, itp_point_id, wbs_node_id)`. The row is the record behind E-28 and behind the `ProgressGate` answer (P-01). It is written in the same transaction as the attempt result.

### 2.5 External records: authority inspections, certificates, laboratory and TPI reports

Authorities never log in (L-040) and laboratories and TPI agencies are record-only in R1 (L-042). Someone on the project records what they issued, with the file attached.

#### `external_inspection_records` (class GRT)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id` | uuid | |
| `ref`, `seq` | text, integer | `XIR-<project>-<seq>` (proposed code, section 9.3) |
| `record_kind` | text NOT NULL | `authority_inspection`, `authority_certificate`, `lab_report`, `tpi_report`, `tpi_tag` |
| `issuer_name` | text NOT NULL | The authority, laboratory or agency, as entered. No account exists for it |
| `source_org_id` | uuid NULL | Reserved for R2 when a laboratory or TPI agency has a login. Null in R1 |
| `reference_no` | text NULL | The issuer's own reference |
| `issued_on` | date NOT NULL | |
| `outcome` | text NOT NULL | `passed`, `failed`, `conditional`, `not_applicable` |
| `request_id` | uuid NULL | The WIR or MIR it supports |
| `wbs_node_id`, `location_node_id` | uuid | Same meaning as on the request |
| `handover_prerequisite` | boolean NOT NULL DEFAULT false | True for authority inspections and certificates required for handover. Read by the R4 dossier checklist (L-041) |
| `recorded_by`, `owner_org_id` | uuid | `owner_org_id` is the recorder's organisation |

An authority inspection or certificate may be recorded only by a user of the main contractor (`CHECK` is not possible across tables, so the use case checks the participant's party type and the policy ABAC A2 enforces it). Laboratory and TPI records may be recorded by the main contractor or the consultant. A subcontractor can attach a certificate to its own request through `attachment:add` but cannot create an authority record. The files go through ADR-0007 with attachment roles `authority_certificate`, `test_certificate` and `inspection_tag`. A `failed` outcome offers, but does not force, an NCR or a blocker (section 3.3).

### 2.6 NCR and CAPA

#### `ncrs` (class GRT)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `NCR-<project>-<seq>` |
| `source_kind` | text NOT NULL | `wir`, `mir`, `lab_test`, `audit`, `observation`, `dlp_ticket`. R1 creates `wir`, `mir`, `audit`. The others are reserved so spec 04 R-54 (R4) needs no migration |
| `source_request_id` | uuid NULL | Composite FK for `wir` and `mir`. For other sources a `record_link` carries the reference |
| `category`, `severity` | text | `severity` in `minor`, `major`, `critical` |
| `description`, `description_language` | text, char(2) | |
| `wbs_node_id`, `location_node_id`, `drawing_pin_id` | uuid | Location is required (spec 04 §4.3) |
| `responsible_org_id` | uuid NOT NULL | The party that must respond. Also `counterpart_org_id` in the party predicate |
| `issuer_org_id`, `raised_by` | uuid | `raised_by` is the person who raised it, input to the close-out rule |
| `disposition` | text NULL | `rework`, `use_as_is`, `repair`, `reject`. Required before `accepted` (R-14) |
| `due_at` | timestamptz | From severity (section 3.3) unless the issuer shortens it with a reason |
| `status` | text NOT NULL | Section 3.3 |
| `backcharge_decision` | text NULL | `none_required`, `estimated`, `linked`. Only `none_required` and `estimated` exist in R1 |
| `backcharge_reason` | text NULL | |
| `workflow_instance_id`, `close_workflow_instance_id` | uuid NULL | See section 4 |
| `closed_at` | timestamptz NULL | After `closed_at` is set the use cases refuse any `UPDATE` except `effectiveness_checked_at` |

The state handler enforces the state machine. A deferred constraint trigger refuses `closed` unless `backcharge_decision IS NOT NULL` when the responsible organisation is a subcontractor of the issuing contractor (R-17). The trigger reads `participants` and is written in the migration and tested.

Indexes: `(tenant_id, project_id, status, severity)`, `(tenant_id, project_id, responsible_org_id, status)`, `(tenant_id, project_id, due_at) WHERE status NOT IN ('closed', 'effectiveness_checked', 'void')` for ageing and escalation, `(tenant_id, project_id, source_request_id)`.

#### `ncr_responses` (class GRT) and `ncr_capas`

`ncr_responses`: `ncr_id`, `cycle_no` (equals the workflow cycle), `root_cause_category` (`material`, `method`, `workmanship`, `design`, `supervision`, `equipment`, `environment`, `documentation`), `root_cause_narrative`, `narrative_language`, `proposed_disposition`, `submitted_by`, `submitted_at`, `decision` (`accepted`, `rejected`, null while open), `decided_by`, `decided_at`, `decision_comment`. R-16: `CHECK (root_cause_category IS NOT NULL AND length(btrim(root_cause_narrative)) >= 10)` is applied on submit by a `CHECK` that only binds rows with `submitted_at IS NOT NULL`.

`ncr_capas`: `response_id` (composite FK), `ref` (`CAPA-<project>-<seq>`), `corrective_action`, `preventive_action`, `owner_user_id`, `owner_org_id`, `due_on`, `effectiveness_check_due_on`, `proposed_by`. The proposer of the CAPA is one of the inputs of the close-out segregation rule (section 3.3).

#### `ncr_costs` (class CON)

`ncr_id` (primary key, composite FK), `estimated_cost_minor bigint NULL CHECK (estimated_cost_minor >= 0)`, `currency char(3) NULL`, `aed_minor bigint NULL`, `decision_reason text NULL`, `decided_by uuid NULL` (the QA/QC manager, R-17), `decided_at`, `back_charge_id uuid NULL` (R2, spec 05). `CHECK ((estimated_cost_minor IS NULL) = (currency IS NULL))`. Policy: the CON restrictive policy from 2.2. The consultant and the developer do not hold `app.contract_scope`, so every query returns zero rows for them even if application code forgets a permission check. The `ncrs` row shows only `backcharge_decision` (the yes-or-no, never the amount).

### 2.7 Blockers

A failed inspection can raise an NCR or a blocker linked to the responsible party (L-041). The brief does not define "blocker". This design reads it as a lightweight, non-numbered obstruction that stops dependent work until a re-inspection passes, without the weight of an NCR (open question B-2).

`inspection_blockers` (class GRT): `id`, `tenant_id`, `project_id`, `request_id`, `attempt_id`, `responsible_org_id` (counterpart), `owner_org_id` (the inspector's organisation), `description`, `description_language`, `wbs_node_id`, `location_node_id`, `status` (`open`, `cleared`), `cleared_by_request_id` (the re-inspection that passed), `cleared_at`. It is published to look-ahead planning as a constraint through the `ConstraintProvider` port P-04 (pull, no new event). A blocker clears automatically when a linked re-inspection attempt is `approved`. It never carries cost. Escalating a blocker into an NCR links the two and keeps both.

### 2.8 Snags

#### `snag_lists` (class WSH)

`id`, `tenant_id`, `project_id`, `name_en`, `name_ar`, `scope_location_node_id` (a building, floor or zone), `status` (`open`, `closed`), `created_by`. `closed` publishes E-36 only from R4. One list per snagging round on a scope; the burn-down chart is per list and per building.

#### `snags` (class GRT)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `snag_list_id` | uuid | |
| `ref`, `seq` | | `SNAG-<project>-<seq>` |
| `title`, `description`, `language` | text | |
| `location_node_id` | uuid NOT NULL | Floor, unit or zone. A pin is not a substitute |
| `drawing_pin_id` | uuid NULL | The live pin, owned by spec 02 |
| `logged_pin_snapshot` | jsonb NULL | `{drawingId, revisionId, x, y}` at the moment of logging. Written once, never updated. Evidence, not source of truth |
| `trade_id` | uuid NOT NULL | |
| `assigned_org_id`, `assignee_user_id` | uuid NULL | Subcontractor and optional named user. `assigned_org_id` is the `counterpart_org_id` of the party predicate |
| `priority` | smallint NOT NULL | 1 (3 days), 2 (7 days), 3 (14 days). Spec 04 §5.7 |
| `criticality` | text NOT NULL DEFAULT 'normal' | `normal` or `critical`. A critical snag blocks a TOC request in R4 (R-45) |
| `status` | text NOT NULL | Section 3.4 |
| `due_on` | date NOT NULL | Computed from priority on the project calendar at assignment |
| `logged_by`, `owner_org_id`, `logged_at` | | `owner_org_id` is the logger's organisation |
| `rectified_by`, `rectified_at`, `verified_by`, `verified_at`, `accepted_by`, `accepted_at` | | |
| `waived_by`, `waived_at`, `waived_reason` | | `CHECK ((waived_by IS NULL) = (waived_reason IS NULL))` |
| `workflow_instance_id` | uuid NULL | |

Indexes: `(tenant_id, project_id, snag_list_id, status)`, `(tenant_id, project_id, location_node_id)`, `(tenant_id, project_id, assigned_org_id, status)`, `(tenant_id, project_id, drawing_pin_id)`, and `(tenant_id, project_id, due_on) WHERE status IN ('open', 'assigned', 'rectified', 'verified')`.

#### `snag_status_history` (class GRT, append-only)

`snag_id`, `from_status`, `to_status`, `at`, `by_user`. It feeds the burn-down chart (open snags by day) without replaying the audit log. `INSERT` and `SELECT` only.

#### Annotations (platform overlay)

`attachment_annotations`: `attachment_link_id`, `layer_no`, `shapes jsonb` (vector shapes in fractions of the image, so they survive resizing), `t_ms integer NULL` (a time code, for video), `author`, `created_at`, `row_version`. The original file is untouched (ADR-0007: versions are immutable); the flattened picture for a report is a derived artefact produced on demand by the processing pipeline. This table belongs to the `documents` module, not to quality, because every record type can be annotated (L-016). If it does not exist when the snag-evidence slice starts, that slice creates it **in the documents module** with only the columns above and the request in section 9.3 is closed by it.

### 2.9 How a snag pin survives revision changes

1. The inspector taps a point on the current sheet. The web client calls spec 02's pin API (permission `drawing_pin:create`) with the drawing id, the current published revision id and the point as fractions (0 to 1) of the sheet, as spec 02 R-32 defines. The call returns `drawing_pin_id`.
2. The snag is created with that `drawing_pin_id` and `location_node_id`. Quality also writes `logged_pin_snapshot` (drawing, revision and fractions) once.
3. When spec 02 publishes a new revision it publishes E-09. Spec 02 (not quality) moves the pin to the same fractions on the new revision, or sets `needs_review` when sheet size or aspect ratio differs (spec 01 R-23, spec 02 R-33).
4. Quality never copies coordinates. To draw a floor plan it asks a public read interface of spec 02, `DrawingPins.listForRecords(recordRefs[])`, for the current position, revision and `needs_review` of each pin in one batched call. A pin flagged `needs_review` shows a badge on the snag, and `drawing_pin:edit` holders confirm or move it.
5. The snapshot lets a report say "logged at this position on revision C" years later, even if the pin has moved.
6. A snag with no sheet (a unit with no plan) has `drawing_pin_id = NULL` and a required `location_node_id`; it is found by location, not by pin.

## 3. State machines, permissions, ABAC and separation of duties

Every transition is permission-gated, audited and published to My Work (section 7). "Scope" uses the ABAC codes of spec 01 §3.2: A1 project, A2 party and organisation, A3 discipline or trade, A4 location, A5 own record, A6 workflow state and assignment, A7 sensitivity. A9 (own crew) is **not** used. It fails closed until crews exist in R2, and no quality string needs it, so an R1 foreman can still fix a snag for his trade (A2, A3, A4).

### 3.1 WIR

```mermaid
stateDiagram-v2
    [*] --> Draft: create
    Draft --> Submitted: submit with requested slot
    Submitted --> Scheduled: slot accepted, or proposed slot confirmed
    Submitted --> Returned: returned as incomplete
    Returned --> Draft: requester corrects, new attempt
    Scheduled --> Approved: result approved
    Scheduled --> ApprovedWithComments: result approved with comments
    Scheduled --> Rejected: result rejected
    ApprovedWithComments --> Approved: all comment actions accepted
    Approved --> Closed: requester closes
    Rejected --> Draft: requester rectifies, new attempt R1, R2
    Rejected --> NCRRaised: inspector raises NCR
    Draft --> Cancelled: requester cancels
    Submitted --> Cancelled: requester cancels
    Scheduled --> Cancelled: requester cancels
    Closed --> [*]
    NCRRaised --> [*]
    Cancelled --> [*]
```

`Inspected` in spec 04 §5.2 is not a stored state: the checklist is saved while `Scheduled`, and the result is one atomic decision. `Cancelled` is a small addition to the spec (open question T-3).

| Transition | Permission | Scope | Rule and check |
| --- | --- | --- | --- |
| Create draft | `wir:create` | A1, A2, A3, A4 | Requester organisation is a contractor or subcontractor participant. A `reinspection` is created from an NCR in `Accepted` or `Rectified` |
| Edit draft, answer requester checklist | `wir:edit` | A1, A2, A5 for drafts | Only in `Draft` or `Returned`; `row_version` checked |
| Submit (with requested slot) | `wir:submit` | A1, A2, A3, A4 | See submit checks below. Starts workflow cycle n |
| Accept slot | `wir:inspect` | A1, A3, A4, A6 | Inspector of the matching discipline and location. Not the submitter (SoD) |
| Propose another slot | `wir:inspect` | same | The requester then confirms with `wir:edit`, or requests a different slot. A proposal needs confirmation, so the contractor is never surprised |
| Confirm proposed slot | `wir:edit` | A1, A2, A5 | Moves to `Scheduled` |
| Return as incomplete | `wir:inspect` | same | Reason required. Workflow outcome `revise_and_resubmit`, clock pauses |
| Record result: approved | `wir:inspect` and `wir:approve` | same | Checklist complete. SoD. Releases the point if it is a Hold Point and the caller also holds `wir:release_hold` |
| Record result: approved with comments | `wir:inspect` and `wir:approve` | same | At least one comment action. Releases a hold point (R-1) |
| Record result: rejected | `wir:inspect` and `wir:reject` | same | Reason required. Blocks the next ITP step (R-6) |
| Close comment action: done | `wir:edit` (interim, section 9.3) | A1, A2 | By the owner of the action |
| Close comment action: accept | `wir:approve` | same as inspect | By the inspector, not the user who marked it done |
| Close the WIR | `wir:close` | A1, A2 | Only from `Approved`, and only with no open or done comment action (R-51) |
| Resubmit | `wir:submit` | A1, A2 | From `Rejected` or `Returned`; opens attempt n+1 with the then-current drawing revision |
| Raise NCR or blocker | `ncr:create` and `ncr:issue` | A1, A2, A4 | From `Rejected`. NCR path ends the WIR (`NCRRaised`) |
| Cancel | `wir:edit` | A1, A2, A5 | Not after a result is recorded |

**Submit checks**, in this order, all inside one transaction. Each failure maps to a problem code in section 5.3.

1. The caller may see the project, WBS node and location (A1, A4). Body ids that are hidden are `REFERENCE_INVALID`.
2. R-52: an ITP point link, or `no_itp_reason`. A no-ITP WIR gets the discipline's generic checklist and can never release a hold point.
3. Hold-point predecessors of the linked point are released (R-5, P-01 data from `hold_point_releases`).
4. The drawing revision is current (R-5): the port `DrawingCurrency.status` (P-03) says so, else `DRAWING_REVISION_SUPERSEDED` with the current revision.
5. R-51: no open or done comment action on the same element.
6. R-7: every mandatory checklist row is answered, and every `na` has a reason.
7. R-9: concrete and waterproofing categories need at least one geotagged photo. The check reads attachment metadata through the documents public interface, which holds the EXIF time and position (E-04 `exif_available`).
8. The requested slot respects the ITP point's `notice_hours`, measured in business time by the calendar service, not by this module.

**Separation of duties (R-8, R-54).** The inspector who records the result cannot be the person who submitted the attempt or created the request, including when acting for someone else. It is enforced three times:

- the workflow template step `inspect` carries `actor_not: ["instance.submitter"]`, which the engine evaluates inside the decision transaction (ADR-0014 D2), including the user a delegate acts for;
- a domain guard in `InspectionService` compares `actor` and `acting_for` against `submitted_by` and `created_by`, so a bug in a template cannot widen it;
- the `CHECK` on `inspection_attempts`.

The refusal is `403 FORBIDDEN`, audited as `quality.sod_refused` with the rule key and ids only. Property-based tests cover every pair of actors, with and without delegation.

**Hold-point release.** A result of `approved` or `approved_with_comments` on a Hold Point needs `wir:release_hold` in the same call and a signature event (U-14). The released party must match the party class named on the ITP point (consultant or third party). The release row and E-28 are written in the same transaction (section 6). A release by the wrong party class is `403 FORBIDDEN`.

### 3.2 MIR

The MIR uses the same header, attempt and slot tables and the same states as the WIR, with these differences.

| Item | Rule |
| --- | --- |
| Create and submit | `mir:create`, `mir:edit`, `mir:submit` by the storekeeper or QA/QC (contractor), A1, A2, A4 |
| Inspect | `mir:inspect`, then `mir:approve` or `mir:reject`. Same SoD |
| MAS check (R-11) | `approved` is refused with `MIR_MAS_MISMATCH` when brand, model or batch differ from the approved submittal. Allowed outcomes are `rejected` or "send for MAS revision" (a returned result carrying a link to the submittal) |
| Close | `mir:close` |
| MTC and quarantine | Out of scope (sections 1.2) |
| E-29 | Not published before R3 |

### 3.3 NCR

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Issued: issue
    Issued --> Acknowledged: responsible party acknowledges
    Acknowledged --> RCAProposed: root cause and CAPA submitted
    RCAProposed --> Acknowledged: RCA or CAPA rejected
    RCAProposed --> Accepted: disposition and CAPA accepted
    Accepted --> Rectified: rectification reported
    Rectified --> ReInspection: re-inspection WIR submitted
    ReInspection --> Rectified: re-inspection failed
    ReInspection --> Closed: re-inspection passed and closed
    Closed --> EffectivenessChecked: effectiveness review done
    Issued --> Void: issuer withdraws with reason
    EffectivenessChecked --> [*]
    Void --> [*]
```

| Transition | Permission | Scope | Rule and check |
| --- | --- | --- | --- |
| Create draft | `ncr:create` | A1, A2, A4 | Source is a rejected WIR or MIR attempt, an audit, or free. Severity, category, location, responsible organisation required |
| Issue | `ncr:issue` | A1, A2 | Numbers the NCR if not yet issued (the number is allocated at draft, so a withdrawn draft keeps it). Notifies the responsible party, and the developer for `major` and `critical`. Publishes E-30 |
| Void | `ncr:issue` | A1, A2 | Only from `Issued`, reason required |
| Acknowledge | `ncr:respond` | A1, A2 (own organisation) | Responsible organisation only. Starts the RCA clock |
| Submit RCA and CAPA | `ncr:respond` | A1, A2 | R-16: category and a narrative of at least one sentence in the responsible party's language. Opens workflow cycle n |
| Accept or reject RCA and CAPA | `ncr:accept_capa` | A1, A4 | The disposition is fixed on acceptance (R-14). Reject returns to `Acknowledged` and opens cycle n+1 on resubmission |
| Report rectified | `ncr:respond` | A1, A2 | Only after `Accepted` |
| Raise re-inspection | `wir:create`, `wir:submit` | A1, A2, A3, A4 | A WIR with purpose `reinspection` and `ncr_id`. NCR moves to `ReInspection` on submit, and back to `Rectified` if the result is `rejected` |
| Close | `ncr:close` | A1, A2 | See close checks |
| Effectiveness check | `ncr:verify` | A1, A3 | Consultant or inspector, after `Closed` |

**Close checks**, inside one transaction:

1. There is a linked re-inspection WIR whose latest attempt is `approved` (or `approved_with_comments` with all actions accepted). Otherwise `NCR_REINSPECTION_REQUIRED`.
2. R-17: if the responsible organisation is a subcontractor, `backcharge_decision` is set (`none_required` with a reason, or `estimated` with `ncr_costs.estimated_cost_minor`). Otherwise `NCR_BACKCHARGE_DECISION_REQUIRED`. The decision is made by the QA/QC manager, who sees and writes `ncr_costs` (CON). The consultant and the developer never see the amount.
3. Separation of duties. The closing user cannot be the user who raised the NCR (the brief) **and** cannot be the user who raised the CAPA (spec 01 R-54). Both are checked, using the stricter reading, with delegation included. The refusal is `403 FORBIDDEN`.

SLAs are product defaults, configurable per project: acknowledge in 2 working days, RCA in 7 days for `minor`, 3 for `major`, 24 hours for `critical`, accept within 3 working days, escalation at due plus 3 days (spec 04 §5.3, R-15). Business time comes from the calendar service.

### 3.4 Snag

```mermaid
stateDiagram-v2
    [*] --> Open: log with pin
    Open --> Assigned: trade assigned
    Assigned --> Rectified: trade rectifies with photo
    Rectified --> Verified: contractor verifies
    Verified --> Accepted: consultant or developer accepts
    Rectified --> Open: verification fails
    Verified --> Open: acceptance fails
    Open --> Waived: developer waives with reason
    Accepted --> [*]
    Waived --> [*]
```

| Transition | Permission | Scope | Rule and check |
| --- | --- | --- | --- |
| Log | `snag:create` | A1, A2, A4 | Developer representative, consultant, contractor. Location required, pin optional. Annotated photo recommended, not required |
| Edit | `snag:edit` | A1, A2, A5 | Only while `Open` or `Assigned`, by the logger's organisation |
| Assign trade or subcontractor | `snag:assign` | A1, A2, A3, A4 | Contractor site engineer. Sets `assigned_org_id`, `trade_id`, due date from priority. Starts the workflow |
| Rectify | `snag:fix` | A1, A2, A3, A4 | The assigned organisation and trade only. R-44: at least one attachment with role `rectification_proof` whose capture time is later than `logged_at`. Capture time is the EXIF time, or the server receipt time when EXIF is missing (E-04). Otherwise `SNAG_RECTIFICATION_PHOTO_REQUIRED` |
| Verify (pass or fail) | `snag:verify` | A1, A3, A4 | Contractor QA/QC. The contractor ceiling does not hold this string today (section 9.3) |
| Accept (pass or fail) | `snag:close` | A1, A4 | Consultant or developer. Pass moves to `Accepted` and updates the burn-down |
| Waive | `snag:close` | A1 | Developer only, reason required, audited. A waived snag stays on the report as waived |

A subcontractor sees only the snags assigned to its organisation and trade (AC-28). The consultant ceiling holds `snag:verify` and `snag:close` but not `snag:fix` (spec 01 §3.4.1 note), so the consultant verifies and accepts and never fixes.

### 3.5 Blockers and comment actions

A blocker is created by `wir:inspect` holders on a `Rejected` attempt (interim, request B in section 9.3), is read by every party that sees the request, and clears by the system when the linked re-inspection is approved. Comment actions follow section 3.1.

## 4. Workflow use (ADR-0014)

Quality registers its record types at boot with `registerRecordType` and never writes engine tables. A decision is an engine call, not a quality endpoint (ADR-0014 D1). The module's `RecordStateHandler` runs inside the engine's transaction and writes the quality tables, so a record and its workflow cannot disagree.

### 4.1 Registrations

| Template key | One instance is | Steps (permission, outcomes) | Cycle means |
| --- | --- | --- | --- |
| `04.wir_inspection` | one WIR header | `inspect`: `wir:inspect`, outcomes `approved`, `approved_with_comments`, `rejected`, `revise_and_resubmit`. Assignee rule: inspector for `discipline = facts.discipline` and location. Constraint `actor_not: ["instance.submitter"]`. Signature required for a hold point. SLA: acknowledge 4 working hours, inspect on or before the requested slot | Attempt n |
| `04.mir_inspection` | one MIR header | `inspect` with `mir:inspect`, same shape | Attempt n |
| `04.ncr_capa` | one NCR | Starts when the RCA is submitted. `accept_capa`: `ncr:accept_capa`, outcomes `approved`, `revise_and_resubmit`. SLA 3 working days | RCA round n |
| `04.ncr_close` (request, section 9.3) | one NCR | `close`: `ncr:close`, outcome `approved`, constraint `actor_not: ["instance.submitter", "step:accept_capa.actor"]`, plus the domain guard against the raiser and the CAPA proposer | 1 |
| `04.snag` | one snag | Stages `rectify` (`snag:fix`), `verify` (`snag:verify`, `revise_and_resubmit` returns it to `Open`), `accept` (`snag:close`) | Round n |

Facts passed to the engine contain ids and small enumerations only (no free text, no personal data, ADR-0014 D1): discipline id, location id, project id, severity, `is_hold_point`, `party_class` of the responsible party.

### 4.2 What the state handler does

For each outcome the handler runs in the engine's transaction: updates the attempt and the header status, writes `hold_point_releases` when needed, creates comment actions, writes `snag_status_history`, calls the audit service, and appends the outbox events of section 6. If any step throws, the decision rolls back. The handler is idempotent (a replayed decision with the same `Idempotency-Key` returns the stored response, ADR-0014 D8).

### 4.3 What quality needs from ITP and the engine

| Need | From | Detail |
| --- | --- | --- |
| Point data | ITP design | `itp_points` with `point_type`, `responsible_party_class`, `notice_hours`, `checklist_snapshot`, `predecessor_point_ids`. Quality reads through a public interface `ItpPoints.get(pointId)` and never joins the ITP tables |
| ProgressGate registration | ITP design, spec 03 | The `ProgressGate` provider (P-01) reads `hold_point_releases` through a quality read interface |
| Start cycle at a named stage | ADR-0014 | NCR rounds start at the RCA stage, not at acknowledgement |
| Module-initiated close with a reason | ADR-0014 | A WIR that becomes `NCRRaised`, a snag that is waived, and a WIR that is cancelled all leave an instance in `awaiting_resubmission` or open. The engine port has only author `withdraw`. Quality needs a system `close(reason)` (open question T-4) |
| Preconditions in the handler | ADR-0014 D1 | The handler may refuse a decision (for example `NCR_REINSPECTION_REQUIRED`). The decision then rolls back with the problem code |
| SoD status code | ADR-0014 D2 | The draft says `409 SEGREGATION_OF_DUTIES`. Spec 01 R-54 and the leader rulings say `403 FORBIDDEN`. This design uses `403`, and ADR-0014 needs to align (open question T-5) |

## 5. API

### 5.1 Conventions

- Base path `/v1/projects/{projectId}/...`, resource-oriented, plural nouns, `camelCase` JSON, RFC 9457 Problem Details with `code` and `requestId` (Std §4, §9). Contracts are defined in `packages/contracts` (`defineRoute`), so the route and the OpenAPI document share one descriptor. Every route declares its `resource:action` (spec 01 R-1); a route without one fails startup.
- List endpoints use keyset pagination (`cursor`, `limit` up to 100) and allow-listed filters and sorts.
- `Idempotency-Key` is required on every `POST` that creates or changes state (ADR-0014 D8). Updates carry `expectedVersion` (the `row_version`), and a mismatch is `409 STALE_VERSION`.
- Errors follow the leader rulings. A path id that is missing or hidden is `404 NOT_FOUND` with the same body in both cases. A body id that is missing or hidden is `422 REFERENCE_INVALID`. A visible object with a forbidden action is `403 FORBIDDEN`. A schema failure is `400 VALIDATION_FAILED`. A business-state conflict, which depends on current server state, is `409`. A semantic input problem inside a valid schema is `422`. Both denials write an audit event.
- Logging: structured JSON with `requestId`, `tenantId`, `userId`, `projectId`, record id and rule key. Never narratives or names (Std §5). Metrics: RED per route, plus counters per rejected rule code, so a spike in `DRAWING_REVISION_SUPERSEDED` is visible.

### 5.2 Routes

| Method and path | Permission | Success | Problem codes |
| --- | --- | --- | --- |
| `GET /inspection-requests` | `wir:view` or `mir:view` | 200 page | `VALIDATION_FAILED` |
| `POST /inspection-requests` | `wir:create` or `mir:create` | 201 draft | `REFERENCE_INVALID`, `ITP_LINK_OR_REASON_REQUIRED`, `VALIDATION_FAILED` |
| `GET /inspection-requests/{id}` | `wir:view` or `mir:view` | 200, with `openStepId` | `NOT_FOUND` |
| `PATCH /inspection-requests/{id}` | `wir:edit` or `mir:edit` | 200 | `STALE_VERSION`, `INVALID_STATE_TRANSITION` |
| `PUT /inspection-requests/{id}/attempts/{n}/checklist` | `wir:edit` (requester) or `wir:inspect` (inspector) | 200 | `CHECKLIST_ITEM_NOT_FOUND`, `STALE_VERSION` |
| `POST /inspection-requests/{id}/submit` | `wir:submit` or `mir:submit` | 200 | `DRAWING_REVISION_SUPERSEDED`, `HOLD_POINT_PREDECESSOR_UNRELEASED`, `OPEN_COMMENT_ACTIONS`, `CHECKLIST_INCOMPLETE`, `NOTICE_PERIOD_NOT_MET`, `GEOTAGGED_PHOTO_REQUIRED`, `ITP_LINK_OR_REASON_REQUIRED` |
| `POST /inspection-requests/{id}/slots` | `wir:submit` (request) or `wir:inspect` (accept, propose) or `wir:edit` (confirm) | 201 | `SLOT_INVALID`, `INVALID_STATE_TRANSITION` |
| `POST /inspection-requests/{id}/cancel` | `wir:edit` | 200 | `INVALID_STATE_TRANSITION` |
| `POST /inspection-requests/{id}/resubmit` | `wir:submit` | 200 | same as submit |
| `POST /workflow/steps/{stepId}/decisions` (engine) | the step's permission | 200 | `FORBIDDEN` (SoD), `MIR_MAS_MISMATCH`, `CHECKLIST_INCOMPLETE`, `STALE_VERSION`, `STEP_NOT_OPEN` |
| `GET` and `POST /inspection-requests/{id}/comment-actions`, `POST .../comment-actions/{actionId}/done` and `/accept` | `wir:view`, `wir:edit`, `wir:approve` | 200, 201 | `FORBIDDEN` (accept by the same user who marked done) |
| `POST /inspection-requests/{id}/ncrs` | `ncr:create`, `ncr:issue` | 201 | `INVALID_STATE_TRANSITION`, `REFERENCE_INVALID` |
| `POST /inspection-requests/{id}/blockers` | `wir:inspect` (interim) | 201 | `INVALID_STATE_TRANSITION` |
| `GET` and `POST /external-inspection-records`, `PATCH .../{id}` | `wir:view`, `wir:create`, `wir:edit` (interim, section 9.3) | 200, 201 | `FORBIDDEN` (a subcontractor recording an authority record), `REFERENCE_INVALID` |
| `GET /ncrs`, `GET /ncrs/{id}`, `POST /ncrs`, `PATCH /ncrs/{id}` | `ncr:view`, `ncr:create`, `ncr:edit` | 200, 201 | `STALE_VERSION`, `INVALID_STATE_TRANSITION` |
| `POST /ncrs/{id}/issue`, `/void`, `/acknowledge`, `/response` (RCA and CAPA), `/rectified`, `/effectiveness` | `ncr:issue`, `ncr:respond`, `ncr:verify` | 200 | `NCR_RCA_INCOMPLETE`, `INVALID_STATE_TRANSITION`, `FORBIDDEN` |
| `POST /ncrs/{id}/close` | `ncr:close` | 200 | `NCR_REINSPECTION_REQUIRED`, `NCR_BACKCHARGE_DECISION_REQUIRED`, `FORBIDDEN` (SoD) |
| `PUT /ncrs/{id}/cost` and `GET /ncrs/{id}/cost` | `ncr:view_cost` and `ncr:edit` | 200 | `NOT_FOUND` for a caller outside the contracting chain (never `403`, the amount's existence is hidden) |
| `GET /snag-lists`, `POST /snag-lists`, `GET /snag-lists/{id}/burndown` | `snag:view`, `snag:create` | 200, 201 | `VALIDATION_FAILED` |
| `GET /snags`, `GET /snags/{id}`, `POST /snags`, `PATCH /snags/{id}` | `snag:view`, `snag:create`, `snag:edit` | 200, 201 | `REFERENCE_INVALID`, `STALE_VERSION` |
| `POST /snags/{id}/assign`, `/rectify`, `/verify`, `/accept`, `/waive` | `snag:assign`, `snag:fix`, `snag:verify`, `snag:close` | 200 | `SNAG_RECTIFICATION_PHOTO_REQUIRED`, `INVALID_STATE_TRANSITION`, `FORBIDDEN` |
| `GET /snags/pins?drawingId=` | `snag:view`, `drawing_pin:view` | 200 | `NOT_FOUND` |
| `GET` and `PUT /attachments/{linkId}/annotations` | `attachment:view` and `attachment:add` | 200 | `STALE_VERSION` |

The snag transitions `/rectify`, `/verify` and `/accept` are thin module routes that call the engine port on the module's side for `04.snag`. Where an engine decision endpoint is the contract (WIR and MIR results, NCR accept, NCR close), the client gets the `openStepId` from the record, so there is one way to decide.

### 5.3 Problem codes added to `packages/contracts`

| Code | Status | Meaning |
| --- | --- | --- |
| `INVALID_STATE_TRANSITION` | 409 | The record is not in a state that allows the action. Body names the state |
| `DRAWING_REVISION_SUPERSEDED` | 409 | The WIR references a superseded revision. Extension member `currentRevisionId` (only when visible to the caller) |
| `HOLD_POINT_PREDECESSOR_UNRELEASED` | 409 | A predecessor hold point of the linked ITP point has no release |
| `OPEN_COMMENT_ACTIONS` | 409 | R-51. Extension member lists the open action ids |
| `CHECKLIST_INCOMPLETE` | 422 | R-7. `errors[]` lists item keys |
| `ITP_LINK_OR_REASON_REQUIRED` | 422 | R-52 |
| `NOTICE_PERIOD_NOT_MET` | 422 | The requested slot is inside the ITP point's notice hours |
| `SLOT_INVALID` | 422 | Past, zero length, or a confirmed slot already exists |
| `GEOTAGGED_PHOTO_REQUIRED` | 422 | R-9 |
| `MIR_MAS_MISMATCH` | 409 | R-11 |
| `NCR_RCA_INCOMPLETE` | 422 | R-16 |
| `NCR_REINSPECTION_REQUIRED` | 409 | Close without a passed re-inspection |
| `NCR_BACKCHARGE_DECISION_REQUIRED` | 409 | R-17 |
| `SNAG_RECTIFICATION_PHOTO_REQUIRED` | 422 | R-44 |
| `CHECKLIST_ITEM_NOT_FOUND` | 404 | The item key is not part of the attempt (a path-like id) |

Existing codes reused: `NOT_FOUND`, `REFERENCE_INVALID`, `FORBIDDEN`, `VALIDATION_FAILED`, `STALE_VERSION`, `IDEMPOTENCY_KEY_REQUIRED`, `STEP_NOT_OPEN` (ADR-0014). No `POLICY_DENIED`.

## 6. Events

All payloads are thin: identifiers, status and small enumerations. A consumer that needs more fetches through the public read interface of the owner (ADR-0013). Events are written to the outbox in the same transaction as the state change. Quality carries no personal data and no money in any event.

### 6.1 Published

| E-id | Event | Emitted when | Payload (as in the integration map) | R1 |
| --- | --- | --- | --- | --- |
| E-27 | `wir.result_recorded.v1` | Result recorded on a WIR attempt | `wir_id`, `itp_point`, `result`, `location`, `wbs_node_id`, `drawing_revision`, `units_approved?` | Yes |
| E-28 | `hold_point.released.v1` | A hold point release row is written | `itp_point_id`, `wbs_node_id`, `released_by_party`, `released_at` | Yes |
| E-29 | `mir.result_recorded.v1` | MIR approved or rejected | per the map | No, R3 |
| E-30 | `ncr.issued.v1` | NCR moves `Draft` to `Issued` | `ncr_id`, `severity`, `responsible_party`, `source_record`, `location` | Yes |
| E-31 | `ncr.closed.v1` | NCR closed | `ncr_id`, `responsible_party`, `backcharge_ref?`, `no_backcharge` | Yes |
| E-32 | `ncr.backcharge_requested.v1` | QA/QC raises the request | per the map | No, R2 |
| E-03 | `work_item.upserted.v1`, `work_item.closed.v1` | Any task opens, moves or closes (section 7.3) | per the map | Yes |
| E-36 | `snag_list.closed.v1` | A snag list closes | per the map | No, R4 |

`units_approved` on E-27 is set only when the WBS node is units-complete (spec 03 R-11). E-31 deliberately carries `no_backcharge` as a boolean and no cost: spec 06 fetches the reason through a quality read interface that needs `ncr:view_cost` semantics, and the consultant and developer fail that check under the CON ruling.

### 6.2 Consumed

| E-id | Event | What quality does |
| --- | --- | --- |
| E-09 | `drawing.revision_published.v1` | Sets `drawing_revision_stale` on open attempts that reference the superseded revision and notifies the inspector. A stale draft cannot be submitted (R-5). Spec 02 moves snag pins, quality does nothing to coordinates |
| E-11 | `submittal.approved.v1` | Refreshes the local approved material snapshot used by the MIR check (R-11) |
| E-04 | `document.ready.v1` | Records capture time and position for attachments so R-9 and R-44 can be checked without reading files |
| E-01, E-72 | `workflow.closed.v1`, `workflow.returned.v1` | Not consumed. The state handler runs in the engine's transaction (ADR-0014 D1) |
| E-02 | `workflow.sla_breached.v1` | Marks the record overdue on lists and ageing views. Escalation is the engine's |
| E-07, E-08 | `participant.status_changed.v1`, `project.status_changed.v1` | A suspended participant cannot start new actions. A closed project is read-only |

Consumers dedupe on `event_id` and are idempotent (Std §11). Poison messages go to the dead-letter path (ADR-0013).

### 6.3 Ports

| Port | Role | Detail |
| --- | --- | --- |
| P-01 `ProgressGate.check` | Provider (hold points) | Answers from `hold_point_releases`. The ITP design registers it |
| P-03 `DrawingCurrency.status` | Consumer | Called at submit (R-5) |
| P-04 `ConstraintProvider` | Provider (hold points, blockers) | Open blockers and unreleased hold points |
| P-06 `AgendaSourceProvider` | Provider | Open NCRs, hold points due, inspections planned, snag counts, filtered to the viewer (section 7.5) |

## 7. Cross-cutting

### 7.1 Attachments (L-016, ADR-0007)

Every record takes attachments through the platform attachment link. Roles used: `checklist_photo`, `inspection_evidence`, `test_certificate`, `inspection_tag`, `authority_certificate`, `ncr_evidence`, `capa_proof`, `snag_photo`, `snag_video`, `rectification_proof`. Attachments inherit the parent's visibility (spec 01 R-17), so an NCR's evidence is as hidden as the NCR. Files are unusable until scanned (R-15). Photos keep EXIF time and position and a server receipt time (ADR-0007), which are the inputs of R-9 and R-44. The original is never modified, and `evidence:view_original` governs downloading it. Annotations are the overlay in 2.8.

### 7.2 Audit (R-37)

Audit entries hold identifiers and hashes only. Quality audit actions, in addition to the engine's `workflow.*` names: `wir.created`, `wir.submitted`, `wir.slot_requested`, `wir.slot_accepted`, `wir.slot_proposed`, `wir.slot_confirmed`, `wir.returned`, `wir.result_recorded`, `wir.hold_point_released`, `wir.cancelled`, `mir.result_recorded`, `external_record.created`, `ncr.drafted`, `ncr.issued`, `ncr.response_submitted`, `ncr.capa_decided`, `ncr.closed`, `ncr.cost_viewed`, `ncr.cost_changed`, `snag.logged`, `snag.assigned`, `snag.rectified`, `snag.verified`, `snag.accepted`, `snag.waived`, `quality.sod_refused`, `quality.denied`. Every entry carries `request_id`, tenant, project, record id, state before and after, actor, `acting_for`, `row_version` and, for decisions, the signature id. A view of an NCR cost writes `ncr.cost_viewed`. Free text is never copied into audit. A failed audit write aborts the transaction.

### 7.3 My Work and notifications

Engine-sourced steps appear in My Work immediately (ADR-0014 D7). Module-sourced tasks are published through E-03 from the module's outbox.

| Record | Work items |
| --- | --- |
| WIR and MIR | Accept or propose a slot (inspector), confirm proposed slot (requester), inspect (inspector), resubmit or correct (requester), close comment actions (owner), accept comment actions (inspector) |
| NCR | Acknowledge, submit RCA and CAPA (responsible party), accept or reject (consultant), report rectified, raise re-inspection, close, effectiveness check |
| Snag | Assign (contractor), rectify (assignee), verify, accept |
| Blocker | Clear by re-inspection (responsible party) |

Notifications go through the hub (U-09): in-app and email in R1, bilingual templates by recipient locale. Mandatory classes (assignments, overdue) cannot be turned off. A late hold-point inspection (over 24 hours) notifies the developer's representative (spec 04 §5.2). Notification bodies carry record references and states, never narratives or cost.

### 7.4 Search fields (U-02)

Indexed, tenant and party-filtered by the same policy as the read: reference, title, description, status, severity, category, discipline, trade, location path (building, floor), responsible organisation, assigned organisation, inspector, `itp_point` reference, hold-point flag, dates. The index carries a language-aware tokenisation for English and Arabic. Cost, root-cause narratives and CAPA text are indexed only for callers who may read them. `search:query` results are filtered per record, so a hidden NCR is not even counted.

### 7.5 Progress-report inputs (spec 03)

Quality offers a read interface and the agenda provider P-06. It does not push to the report. Inputs per project, building and period, filtered to the viewer:

- WIR counts by state, turnaround from submitted to result (median and 90th percentile), rejection rate and reasons, WIRs without an ITP by discipline and subcontractor, hold points open and released.
- NCR counts by severity, status, age band, responsible organisation and root-cause category, escalations.
- Snag counts by trade, location and priority, and the burn-down (open snags per day) from `snag_status_history`.

Cost is never part of these inputs. The government format for the progress report has no verified owner template yet (handover note), so the inputs are published as a neutral read model and the report profile maps them.

### 7.6 Security notes

- Server-side authorisation on every request, object-level, deny by default (Std §7). The `404 NOT_FOUND` rule hides the existence of records from other parties (threat T-02, decision D-04).
- Uploads go only through the documents module. No quality route accepts file bytes.
- Rate limits on list and search endpoints, and a cap on checklist size (200 items) and comment actions (50 per attempt). Every collection is bounded (Std §11).
- A threat-model note for the slice is required before implementation because the design touches multi-tenancy and party scope (Std §7). It covers T-02, D-05, the CON class and the SoD guards.

### 7.7 Frontend and accessibility (R1, mobile-friendly web)

Phone-first responsive screens in `apps/web/src/features/quality/`: inspector queue (list and floor-plan view), WIR form with checklist, slot booking sheet, NCR register and detail with timeline, snag floor-plan view, snag form, trade worklist, verification list. Targets of at least 44 px for gloves, a high-contrast theme for sunlight, camera capture, full RTL layout, every string in the i18n catalogue in English and Arabic (a missing Arabic key fails the locale parity test, spec 01 R-32). Loading, empty and error states with a retry on every view. A route-level code-split chunk per feature, inside the 200 KB route budget. Keyboard operable, with an automated axe check in end-to-end tests. Offline capture is not in R1.

## 8. Slice plan

Each slice is one PR under about 400 changed non-generated lines where possible, merged on green after an independent review with mutation checks. Migration file names are given by the generator in order of merge; the labels below are descriptive. Every migration is forward-only, indexed and constrained, with a rollback note (drop the new tables, or restore the pre-migration backup), and is tested on a copy with realistic data volume.

Dependencies on other slices (from the handover recommendation): tenancy core, audit log, project structure (WBS and locations), policy service, the outbox (ADR-0013), the approval engine (ADR-0014), the documents pipeline (attachments), and spec 02 drawings and pins. A slice that needs one that has not landed is built against its port with a fake and flagged.

| Slice | Content | Migration | Tests (all new behaviour first) |
| --- | --- | --- | --- |
| S1 Foundation | Module skeleton, `record_sequences` (or the platform helper), party-scope session settings and the helper that sets them, extension of the RLS fitness test to accept the reviewed restrictive predicate, problem codes in `packages/contracts`, base conventions | `quality_foundation` | Unit: numbering under concurrency (100 parallel inserts, no duplicate, no gap after rollback). Integration: two-tenant isolation, party-scope visibility matrix. Fitness test self-tests for the new predicate |
| S2 WIR core | `inspection_requests`, `inspection_attempts`, `inspection_checklist_items`, `inspection_slots`, draft, edit, submit checks, booking flow, cancel, queue and detail reads | `quality_inspections_core` | Unit: submit checks R-5, R-7, R-9, R-51, R-52, notice hours (pure functions). Integration: booking race (two accepts), partial unique index, list query counts and `EXPLAIN` evidence. Isolation: subcontractor of another package gets `404` |
| S3 WIR result | Engine registration `04.wir_inspection`, state handler, `hold_point_releases`, `wir_comment_actions`, return, reject, E-27, E-28, work items, SoD | `quality_inspections_results` | Property tests: SoD for every actor pair, with delegation. Mutation check: removing the `actor_not` constraint, the domain guard or the `CHECK` each fails a test. Hold-point release by the wrong party class. R-51 block and unblock. Outbox written in the same transaction (kill after commit, replay) |
| S4 MIR and external records | `mir_details`, MAS check, MIR registration, `external_inspection_records`, record-only certificates, authority records by main contractor only | `quality_material_external` | Unit: MAS mismatch. Policy: subcontractor cannot create an authority record. Integration: attachment roles. E-29 not emitted |
| S5 NCR and CAPA | `ncrs`, `ncr_responses`, `ncr_capas`, `ncr_costs` with the CON policy, `inspection_blockers`, registrations `04.ncr_capa` and `04.ncr_close`, E-30, E-31, escalation | `quality_ncr` | Cost isolation: consultant and developer read zero rows from `ncr_costs` even with a forged permission (database test). SoD close: raiser and CAPA proposer. R-16, R-17. Re-inspection loop. `STALE_VERSION` |
| S6 Snag core | `snag_lists`, `snags`, `snag_status_history`, pin integration through `DrawingPins`, assignment, registration `04.snag`, subcontractor trade scoping | `quality_snags` | AC-27 (pin survives a new revision, tested against the spec 02 fake and then the real interface), AC-28, AC-30. Query-count test on the floor-plan list (no N+1) |
| S7 Snag evidence and reports | R-44 rule, annotation overlay (in `documents` if absent), verify and accept, waive, burn-down read model, report inputs, search indexing, P-06 provider | `quality_snag_evidence` (and documents annotation table) | AC-29, annotation survives a re-render without touching the original (hash unchanged), burn-down correctness from history, search never returns a hidden record |
| W1 to W3 Web | Inspector queue and WIR screens; NCR screens; snag screens (floor plan, form, worklists) | none | Component tests, axe, keyboard pass, RTL and locale parity, one end-to-end journey per slice (request, inspect, raise NCR, snag round trip) |

Test discipline for every slice: injected clock and ids, deterministic data, no sleeps (Std §6). Coverage at or above 80% on the domain and application layers. Integration tests run only in CI (no Docker in the worker container).

## 9. Open questions, catalogue requests and event requests

### 9.1 Questions for the owner (business)

| # | Question |
| --- | --- |
| B-1 | "Visible to the parties involved and their managers only" (L-040, L-041): is the developer's representative a manager for booking and results? This design lets the project-wide developer role see every request (spec 01 §3.4.1 ceiling) but not edit. If the answer is no, the developer would see counts but not slots |
| B-2 | What is a "blocker" exactly (L-041)? This design treats it as a non-numbered stop on dependent work, with no cost, linked to the responsible party and cleared by a passed re-inspection. If it should instead be an NCR with a special severity, section 2.7 collapses into the NCR |
| B-3 | NCR cost is hidden from consultant and client (PR #62). Should the developer at least see "a back-charge exists"? The `backcharge_decision` yes-or-no is currently visible to every party that sees the NCR |

### 9.2 Questions for the leader (technical)

| # | Question |
| --- | --- |
| T-1 | Who designs the ITP (templates, points, activation, hold-point definition)? This design needs the contract in section 4.3 and cannot build slices S2 and S3 without `itp_points`. Recommendation: a sibling design `04-itp` before S2 |
| T-2 | Confirm the party-scope class definitions in 2.2 (TEN, WSH, GRT, PRV, CON) against ADR-0005 Amendment 1, and approve extending the RLS fitness test to accept one reviewed restrictive predicate shape |
| T-3 | `Cancelled` is added to the WIR state machine. Confirm, or ban cancellation after submit |
| T-4 | ADR-0014 needs a system-initiated close with a reason (NCR raised from a rejected WIR, waived snag, cancelled WIR), and a way to start a cycle at a named stage (NCR rounds). Without them quality leaves instances open |
| T-5 | ADR-0014 D2 says `409 SEGREGATION_OF_DUTIES` and D6 says `403 POLICY_DENIED`. Spec 01 R-54 and the leader rulings say `403 FORBIDDEN`, and the handover says there is no `POLICY_DENIED`. This design follows the latter. ADR-0014 needs aligning before the engine is built |
| T-6 | The brief says an NCR close needs a different user from "its raiser" and spec 01 R-54 says "the person who raised the CAPA". This design enforces both. Confirm the stricter reading, and whether a user who only acknowledged the NCR is also excluded |
| T-7 | Forms builder (U-07 basic): this design needs it only for template definitions. Confirm it can version templates and supply `text_en` and `text_ar` (spec 04 §13.2 item 1) |
| T-8 | Is the numbering helper platform-owned and available at S1? If not, quality creates `record_sequences` and the platform adopts it later |
| T-9 | A read interface from spec 02: `DrawingPins.listForRecords(recordRefs[])` returning current position, revision and `needs_review`, batched. Without it the floor-plan view cannot avoid N+1 calls |

### 9.3 Catalogue requests (resource, action; nothing here is used as a permission until added)

The catalogue check treats a backticked `resource:action` as a used name, so each request is written as a resource and an action.

| # | Resource and action | Why | Interim use |
| --- | --- | --- | --- |
| A | resource `wir_comment_action`, action `close` | Closing and accepting comment actions (spec 04 §13.2 item 8 already requests it) | `wir:edit` to mark done, `wir:approve` to accept |
| B | resource `inspection_blocker`, actions `view`, `create`, `clear` | A blocker is not an NCR (L-041) | `wir:inspect` to create, automatic clearing |
| C | resource `external_inspection`, actions `view`, `create`, `edit` | Only the main contractor may record authority inspections and certificates (L-040). Reusing `wir:create` would let a subcontractor ceiling hold it | `wir:view`, `wir:create`, `wir:edit` with an ABAC check on the main-contractor party |
| D | resource `attachment`, action `annotate` | Annotation overlay is not an attachment add (section 2.8) | `attachment:add` |
| E | Ceiling change: add `snag:verify` to the contractor party ceiling and the QA/QC templates | Spec 04 §5.7 has the contractor QA/QC verify, but spec 01 §3.4.1 gives the contractor `snag:fix` and `snag:close`, not `snag:verify` | None. Verification by the contractor cannot be built until this lands |
| F | Ceiling change: contractor QA/QC manager and engineer get `ncr:accept_capa` and `ncr:close` when the contractor is the issuer | Spec 04 §5.3 says the issuer accepts and closes, and the contractor issuer holds neither today | Consultant accepts and closes all NCRs |
| G | Ceiling change: remove `ncr:view_cost` from the developer and consultant ceilings | PR #62 ruling that NCR cost is CON, hidden from consultant and client. The catalogue and spec 04 §3.5 currently show it to them | The CON policy already hides it from them in the database |

New identifiers: template key `04.ncr_close` (integration map §2, request to the leader). Numbering code `XIR` for external records (a proposal, to be checked for uniqueness across specs).

### 9.4 Event and port requests

| # | Request |
| --- | --- |
| EV-1 | No new events are requested for R1. Slot changes, blockers and comment actions reach other modules through My Work (E-03) and the ports, not new events |
| EV-2 | A port for the progress report: `QualityReadPort` (counts and ageing, viewer-filtered), or extend P-06 so spec 03's report profile can read quality counts. Section 7.5 lists the inputs |
| EV-3 | Register the quality provider for P-04 (blockers) alongside hold points |
| EV-4 | Integration map E-29 stays R3. If spec 06 wants MIR results earlier, say so and it is a one-line change |

### 9.5 R4 optional extension, pending owner question l

Only if the owner confirms defects-liability work (defects logged by the developer's or consultant's team and fixed by the contractor, DLC, final account, retention and bond return): add `defect` as an NCR and snag source kind (the column already allows `dlp_ticket`), and a `snag_lists.kind = 'dlp'`. The unit QR, occupant reporting and any anonymous submission stay withdrawn (L-042 to L-044). Nothing in sections 2 to 8 changes for R1 if the answer is no.

### 9.6 Unverified facts and deviations from the brief

- The class definitions in 2.2 are a reading, not a quote (T-2).
- L-040 to L-044 and PR #62 are quoted from the leader's messages. None of them is on `main` yet, so none is checked against its ledger text.
- ADR-0013 is not on `main`. Section 6 relies on the summary in the brief.
- ADR-0014 is Proposed (PR #43). Sections 4 and 5 assume it is accepted as drafted, apart from the points in T-4 and T-5.
- Spec 01 §3.4.1 is read from the copy on `main` at the time of writing. If a spec-edit PR changed the ceilings since, requests E to G need re-checking.
