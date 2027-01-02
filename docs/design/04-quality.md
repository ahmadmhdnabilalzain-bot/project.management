# Design 04: Quality (inspections, NCRs and snagging), R1

- **Status:** Draft, revised after the leader review of f66c078
- **Implements:** the R1 quality scope of `docs/product/modules/04-quality-hse-and-handover.md` (spec 04): work and material inspection requests, non-conformance reports and snagging
- **Reads with:** spec 01 §3.3 (permission catalogue), §3.2 (ABAC A1 to A9), §6 R-38, R-46, R-54; `docs/product/INTEGRATION_MAP.md` (E-ids, ports P-01 to P-06); ADR-0005 with Amendments 2 and 4 (PR #62), ADR-0007, ADR-0010, ADR-0013 (outbox), ADR-0014 (PR #43, proposed), ADR-0015 (PR #59, notifications), ADR-0017 (PR #60, document jobs), `docs/api/conventions.md` (PR #71) and the `Blockers` port in `docs/design/03-meetings-and-daily-logs.md` (PR #79)
- **Binding inputs:** ledger entries L-016, L-023, L-026, L-032, L-033 and L-040 to L-050 (all in `docs/LEDGER.md`), in particular L-040 and L-045 (authorities record-only, authority inspections) and L-048 (AI hints). Where this design leans on them it says so.

This is a technical design, not a spec. It decides how spec 04's R1 quality scope is built. It does not change the spec, the catalogue or the integration map. Anything it needs from them is listed in section 9 as a request. No permission string or event is invented: every `resource:action` below exists in spec 01 §3.3, and every event is an E-id in the integration map.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. The cost rules do not change: the consultant and the client side still read no subcontract cost. This paragraph prevails over the text below.

## 0. Decisions in one page

| # | Decision | Why |
| --- | --- | --- |
| Q-1 | One module `quality` in `apps/api/src/modules/quality/`, split by feature: `inspections`, `ncr`, `snags`, `external-records`. One public entry point (`index.ts`). No other module imports its internals (Std §2). | Std §2 |
| Q-2 | A WIR is one header row plus **one attempt row per submission cycle**. Attempt n is workflow cycle n (ADR-0014). The reference is `WIR-<project>-<seq>` and the displayed form is `WIR-<project>-<seq>-R<n-1>` from the second attempt. | Spec 04 R-6 and spec 01 R-8: resubmission keeps all history and never edits an earlier cycle |
| Q-3 | MIR shares the header and attempt tables with WIR (`kind = material`) and adds a one-to-one `mir_details` row. | Same states, same engine template shape, different fields |
| Q-4 | Checklist answers are rows (`inspection_checklist_items`), not a JSON blob. The forms builder (U-07) supplies the template definition only. | Per-item analytics (spec 04 §11), a database `CHECK` for `N/A needs a reason`, and no dependency on U-07 submission storage |
| Q-5 | Snag pins are **never stored by quality**. A snag holds `location_node_id` and `drawing_pin_id` (spec 02 owns the pin and its carry-forward, glossary C-3, spec 01 R-23). Quality adds only an immutable snapshot of where the pin was when the snag was logged. | One owner for coordinates, survives revisions by construction |
| Q-6 | NCRs follow the split pattern (ADR-0005 Amendment 4b). `ncrs` is class WSH with time effect and no money-derivable column. `ncr_costs` is class CON, carries `contract_id` and is guarded by the `contract_party` policy. | PR #62 rulings, L-039 |
| Q-7 | Photo and video annotations are an **overlay** on an unchanged original (a vector layer keyed to the attachment link). The original bytes are never rewritten. | Evidence integrity (ADR-0007, U-18) |
| Q-8 | Separation of duties is enforced in the database transaction that applies the decision, by the workflow engine's `actor_not` constraint and again by a domain guard. Refusal is `403 FORBIDDEN`. | Spec 01 R-54; defence in depth |
| Q-9 | Errors follow leader rulings R3 and R4: path or scoping-query id missing or hidden `404 NOT_FOUND`, body id missing or hidden `422 REFERENCE_INVALID`, forbidden `403 FORBIDDEN`, schema failure `400 VALIDATION_FAILED`. `409` is only the concurrent-change family. Every other business rule is `422` with its own code. | Spec 01 R-38, R-46, `docs/api/conventions.md` |
| Q-10 | No local copy of a shared piece (R8): numbers from `NumberingService.allocateNumber`, blockers through the `Blockers` port, decisions through the ADR-0014 engine, notifications through the ADR-0015 planner (no direct sends), generated files through ADR-0017 jobs with `commercialScope`. | Leader ruling R8 |

## 1. Scope

### 1.1 In scope, by spec section and BP id

| Capability | Spec 04 / BP id | Design section |
| --- | --- | --- |
| Work Inspection Requests: scheduling (request a slot, accept or propose another), checklists, results (Approved, Approved with comments, Rejected), comment actions, re-inspection, hold-point release, no-ITP WIRs | §5.2, R-1 to R-9, R-51, R-52, BP-6.2.1 | 2, 3.1, 5, 6 |
| Material Inspection Requests: brand, model and batch checked against the approved submittal | §5.2, R-11, R-13, BP-6.2.2 | 2.4, 3.2 |
| Test certificates and inspection tags from laboratories and third-party inspection agencies, record-only (L-042): uploaded by the main contractor or the consultant against a request | §3.1 (third parties), L-041, L-042 | 2.5 |
| Authority inspections on site (municipality, civil defence, the HSE authority such as OSHAD, utilities): authority, type, scheduled date, host, result, uploaded report, authority comments as actions with an owner and a due date, linked re-inspections. Authorities stay record-only (L-040) and the hosting party records them. Visible to everyone on the project, owner included (L-045). Section 2.5.1 | L-040, L-041, L-045 | 2.5.1, 3.6 |
| Authority certificates and the handover-prerequisite flag, recorded by the contractor side because authorities never log in (L-040). They carry a `handover_prerequisite` flag for the R4 dossier checklist | L-040, L-041 | 2.5 |
| Failed inspection raises an NCR, or a blocker through the shared `Blockers` port with a link back to the attempt (L-041) | §5.2 "Raise NCR", L-041 | 2.7, 3.3 |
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
| TOC, DLC, DLP tickets and the final account | R4, and **pending owner question l** (L-042 to L-044: the platform ends at handover). Nothing in the R1 schema anticipates it. If question l is answered yes, section 9.5 describes the extension, which arrives through its own expand migration. |
| Residents, occupants, rentals, facility management, unit QR | Withdrawn by L-042 to L-044 (ADR-0010). Not designed. |
| The blocker register itself | Platform spec 01 (U-38), designed against the `Blockers` port in PR #79. Quality only links to it (section 2.7) |
| Hazard and HSE observations | Not quality. Labourers report through the foreman (L-032), in the HSE design. |

### 1.3 Non-goals

- No anonymous access of any kind. A QR on a location or a drawing leads to sign-in (R-55, L-033). Snag and WIR screens may be opened from a location QR only after sign-in and a policy check.
- No offline queue in R1. The API is built idempotent and `If-Match` protected so R2 can replay a queue (section 5.1).

## 2. Data model

### 2.1 Conventions that apply to every table below

- **Tenancy.** Every table has `tenant_id uuid NOT NULL` referencing `tenants`. Row-level security is `ENABLE` plus `FORCE`, with the canonical policy `tenant_isolation` (`FOR ALL`, `USING` and `WITH CHECK` equal to `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid`). WSH tables add the project equality of Amendment 2. The one CON table adds the restrictive `contract_isolation` policy of Amendment 4 (section 2.2). This module adds no GRT or PRV table and defines no `SECURITY DEFINER` function.
- **Project scope.** Project-scoped tables carry `project_id`. A parent exposes `UNIQUE (tenant_id, project_id, id)`, and every child foreign key is the composite `(tenant_id, project_id, parent_id)`. A row therefore cannot point at a parent in another tenant or another project, even through a bug. References to platform tables (`organisations`, `users`, `lbs_nodes`, `wbs_nodes`, `drawings`, `drawing_pins`, `document_versions`) are composite the same way, so those tables must expose `UNIQUE (tenant_id, id)` (and `(tenant_id, project_id, id)` where project-scoped). That is a dependency on the platform and project-structure slices, listed in section 8.
- **Names.** Database columns and tables are `snake_case`. JSON field names are `camelCase`, matching `@pm/contracts` (R1: `projectId`, `rowVersion`). This document writes columns in `snake_case` and JSON in `camelCase`, and never mixes them in one place.
- **Envelope** (spec 01 §4.1): `id uuid` (opaque, random), `ref`, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version integer NOT NULL DEFAULT 1`, `deleted_at`, `owner_org_id`. Optimistic concurrency is the `row_version` column only (R2, spec 01 R-5, glossary C-14): clients send it in `If-Match`, responses carry `rowVersion` and an `ETag`, and no request body has a version field. All timestamps are `timestamptz` in UTC. The word "version" is never used for the counter (glossary C-14).
- **Soft delete.** Quality records are evidence. They are never hard deleted by users: `deleted_at` is set only for a Draft that was never submitted, with the retention reason "never entered the workflow". Reference uniqueness uses partial unique indexes `WHERE deleted_at IS NULL`, but a deleted draft **keeps its number** (spec 01 §4.3), so the partial index is on the reference **per live row** and the sequence is never reused.
- **Money** is `<name>_minor bigint` plus `currency char(3)` (glossary C-33). Every money column in this design is in `ncr_costs`, a CON table. **No WSH table in this module has a `*_minor` or `currency` column** (the fitness test of Amendment 4 fails the build if one appears). Derived rows obey the same rule (R7): child rows, snapshots, renditions, comments, index rows, events and notifications built from a CON record are CON, or carry no amount.
- **Enumerations** are Postgres `text` columns with a `CHECK (... IN (...))`, not native enums, so adding a value is an expand step that needs no `ALTER TYPE`. The TypeScript type is derived from the same Zod schema (Std §3).
- **Language.** User-entered narratives record `language char(2)` (`en` or `ar`). Template-supplied text has `_en` and `_ar` columns. Nothing is machine translated.
- **Audit.** The audit log holds identifiers and hashes only (R-37). No table below stores a value that audit would need to copy.

### 2.2 Table classes, visibility and the CON row

Classes are those of ADR-0005 Amendments 2 and 4 (PR #62), not a local reading. Every table declares its class in the registry that the schema code and the fitness test read.

| Class | Predicate in the database | Who sees a row inside the project |
| --- | --- | --- |
| TEN | `tenant_id` equals `app.tenant_id` | Tenant plumbing |
| WSH | `tenant_id` and `project_id` equal their session variables | Decided by the policy service and the query predicate (threat T-02), with a generated test per route. Site status (NCRs, WIRs, snags) is WSH and stays visible up the chain (Amendment 4a, spec 01 R-66) |
| CON | WSH predicate plus the restrictive `contract_isolation` policy: the caller's `app.participant_id` has a `contract_party` row on the row's `contract_id`, in both `USING` and `WITH CHECK` | Only participants on that contract |

| Table | Class |
| --- | --- |
| `authority_inspections`, `authority_inspection_actions`, `inspection_requests`, `inspection_attempts`, `inspection_slots`, `inspection_checklist_items`, `wir_comment_actions`, `mir_details`, `hold_point_releases`, `external_inspection_records`, `inspection_blocker_links` | WSH |
| `ncrs`, `ncr_responses`, `ncr_capas`, `ncr_cost_deciders` | WSH |
| `snag_lists`, `snags`, `snag_status_history` | WSH |
| `ncr_costs` | CON (`contract_id NOT NULL`) |

#### Visibility of inspections and bookings (B-1)

The booking and the result are visible to the parties involved and their managers only (L-040, L-041). Because the tables are WSH, this is enforced in the policy service and in one shared query predicate, `visibleInspections(caller)`, used by every list, detail, search and export path (and covered by a generated test per route).

- **Involved parties:** the requester's organisation (`owner_org_id`), the inspecting organisation (`counterpart_org_id`, the consultant or the third party named on the ITP point), and the subcontractor organisation of the request's package.
- **Their managers:** users of those organisations who hold a manager role of that organisation, namely project manager and QA/QC manager (contractor and subcontractor side), resident engineer (consultant side). A manager of an uninvolved organisation sees nothing.
- **The client side** (project director, developer representative) sees the **status and the result** of every WIR and MIR, because site status stays visible up the chain (Amendment 4a), but not the **booking detail**: `inspection_slots` rows (proposals, counter-proposals, requested times) are returned only to involved parties and their managers. The confirmed time is shown to the client side as the scheduled time. This is the decision this design takes for B-1, and the owner is asked to confirm it.
- A caller outside the predicate gets `404` for the record, never `403`.

#### The NCR cost row (CON)

`ncr_costs.contract_id` names the contract under which the responsible party performs: its subcontract when the responsible party is a subcontractor, the main contract when it is the main contractor. The use case resolves it through the contract read port of spec 05 (`Contracts.forParticipant`) and stores it with a composite foreign key `(tenant_id, project_id, contract_id)` to the contract header (class WSH, no amounts, Amendment 4). The policy is the one in Amendment 4:

```sql
CREATE POLICY contract_isolation ON ncr_costs
  AS RESTRICTIVE FOR ALL
  USING (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
    AND EXISTS (
          SELECT 1 FROM contract_party c
           WHERE c.tenant_id      = ncr_costs.tenant_id
             AND c.contract_id    = ncr_costs.contract_id
             AND c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid)
  )
  WITH CHECK (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
    AND EXISTS (
          SELECT 1 FROM contract_party c
           WHERE c.tenant_id      = ncr_costs.tenant_id
             AND c.contract_id    = ncr_costs.contract_id
             AND c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid)
  );
CREATE INDEX ncr_costs_contract_idx ON ncr_costs (tenant_id, contract_id);
```

Consequences, tested in S5b: for an NCR against a subcontractor, the main contractor and the subcontractor see the cost row and the consultant and the client do not; for an NCR against the main contractor, the developer is the `employer` of the main contract, is a party, and therefore sees the cost; the consultant never is a party and never sees it. The permission `ncr:view_cost` stays for the developer and contractor classes, scoped by the contract; the policy is the database enforcement and the permission is the application check.

### 2.3 Numbering

References come from the platform service `NumberingService.allocateNumber` (R8). Quality does not create a sequence table. The call is made inside the transaction that inserts the record, so a rollback also rolls the number back (gap-free per transaction, never reused, a rejected draft keeps its number, spec 01 §4.3). The service serialises per scope and type, so concurrent creators never receive the same value. Quality stores `seq integer` and `ref text` with `UNIQUE (tenant_id, project_id, ref)`. Type codes `WIR`, `MIR`, `NCR`, `CAPA` and `SNAG` come from spec 04 §4.1. `XIR` for external records is a proposal (section 9.3). PR #79 records that the service is still requested as a platform service (its D-5). If it is missing when S1 starts, S1 is blocked rather than shipping a local sequence table (T-8).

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

#### `inspection_requests` (header, class WSH)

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
| `cancel_reason` | text NULL | Why the requester called it off. `CHECK`: only while `status` is `cancelled`. Read by the companies involved, also after an unsent redraft; not by the client side |
| `ncr_id` | uuid NULL | Set on a `reinspection` request |
| `owner_org_id` | uuid NOT NULL | The requester's organisation (drives A2) |
| `counterpart_org_id` | uuid NULL | The inspecting organisation (input of the visibility predicate, section 2.2), set at submit from the ITP point or the project's consultant participant |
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

#### `inspection_attempts` (class WSH)

One row per submission cycle. Immutable once `result` is set except for `closed_at`.

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `request_id` | uuid | Composite FK to the header |
| `attempt_no` | integer NOT NULL | 1, 2, 3 ... Equals the workflow cycle. `UNIQUE (tenant_id, project_id, request_id, attempt_no)` |
| `state` | text NOT NULL | `draft`, `submitted`, `scheduled`, `returned`, `approved`, `approved_with_comments`, `rejected`, `ncr_raised`, `cancelled` |
| `submitted_by`, `submitted_at` | uuid, timestamptz | SoD input (section 3.1) |
| `requester_notes` | text NULL | Language recorded in `requester_notes_language` |
| `result` | text NULL | `approved`, `approved_with_comments`, `rejected`. `CHECK` that `state` and `result` agree |
| `inspected_by`, `inspected_at` | uuid, timestamptz NULL | SoD: `inspected_by <> submitted_by` as a same-row `CHECK`. The header's `created_by` is compared by a trigger and the domain guard, because a `CHECK` cannot span tables |
| `result_comment` | text NULL | |
| `signature_event_id` | uuid NULL | U-14. A hold-point release requires one |
| `returned_reason` | text NULL | Set when `state = 'returned'` |
| `drawing_revision_stale` | boolean NOT NULL DEFAULT false | Set by the E-09 consumer (section 6.2) |

Indexes: `(tenant_id, project_id, request_id)`, `(tenant_id, project_id, state)`, and a partial index `(tenant_id, project_id, inspected_at) WHERE state IN ('approved', 'approved_with_comments', 'rejected')` for turnaround reports.

The same-row `CHECK (inspected_by IS NULL OR inspected_by <> submitted_by)` and a `BEFORE INSERT OR UPDATE` trigger that compares `inspected_by` with the header's `created_by` are the database lines of defence for the segregation rule (R-8, R-54). The rule itself is in the engine and the domain guard (section 3.1).

#### `inspection_slots` (booking history, append-only, class WSH)

The booking flow (L-041): the contractor requests a slot, the consultant accepts or proposes another time, the inspection takes place.

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `attempt_id` | uuid | Composite FK |
| `kind` | text NOT NULL | `requested`, `accepted`, `proposed`, `confirmed`, `withdrawn`, `completed` |
| `starts_at`, `ends_at` | timestamptz NOT NULL | `CHECK (ends_at > starts_at)` |
| `actor_id`, `actor_org_id`, `at` | | Who and when |

A partial unique index `UNIQUE (tenant_id, project_id, attempt_id) WHERE kind = 'confirmed'` allows at most one confirmed slot per attempt, so two inspectors accepting at once cannot both win; the second `INSERT` fails and becomes `422 SLOT_INVALID`. No `UPDATE` or `DELETE` is granted on this table to the application role. The current slot is the latest row ordered by `at`.

**Visibility.** Booking rows follow the predicate in section 2.2: involved parties and their managers only. The client side sees the confirmed time, not the proposals.

#### `inspection_checklist_items` (class WSH)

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

#### `wir_comment_actions` (class WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `attempt_id` | uuid | |
| `text`, `language` | text, char(2) | |
| `owner_org_id`, `owner_user_id` | uuid | Who must act |
| `due_on` | date NOT NULL | |
| `status` | text NOT NULL | `open`, `done`, `accepted`. `done` is the requester's report. `accepted` is the inspector's acceptance |
| `done_at`, `done_by`, `accepted_at`, `accepted_by` | | `CHECK (accepted_by IS NULL OR accepted_by <> done_by)` |

R-51: while any row for an element is `open` or `done`, the next WIR or hold-point inspection for the same element cannot be submitted. "Element" is the pair `(wbs_node_id, location_node_id)`. A partial index `(tenant_id, project_id, status) WHERE status IN ('open', 'done')` serves the check.

#### `mir_details` (one-to-one with a material request, class WSH)

`request_id` is the primary key with a composite FK. Columns: `po_ref`, `delivery_ref` (text, spec 06 references later), `material_submittal_id` (composite FK to the spec 02 submittal, nullable only when `no_mas_reason` is set), `brand`, `model`, `batch_or_heat_no`, `quantity numeric(18,3)`, `uom`, `damage_notes`, `damage_found boolean`. R-11 compares `brand`, `model` and `batch_or_heat_no` to the approved submittal through the public read interface of `documents` (event E-11 keeps a local `approved_material_*` snapshot fresh). A mismatch makes `approved` impossible and leaves `rejected` or "send for MAS revision" (section 3.2). The quarantine flag (R-13) and the goods-receipt gate (R-12) belong to spec 06 in R3 and are not built here.

#### `hold_point_releases` (class WSH)

`id`, `tenant_id`, `project_id`, `request_id`, `attempt_id`, `itp_point_id`, `wbs_node_id`, `released_by`, `released_party_class` (`consultant` or `third_party`), `released_at`, `signature_event_id NOT NULL`. `UNIQUE (tenant_id, project_id, itp_point_id, wbs_node_id)`. The row is the record behind E-28 and behind the `ProgressGate` answer (P-01). It is written in the same transaction as the attempt result.

### 2.5 External records: authority inspections, certificates, laboratory and TPI reports

Authorities never log in (L-040) and laboratories and TPI agencies are record-only in R1 (L-042). Someone on the project records what they issued, with the file attached.

#### `external_inspection_records` (class WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id` | uuid | |
| `ref`, `seq` | text, integer | `XIR-<project>-<seq>` (proposed code, section 9.3) |
| `record_kind` | text NOT NULL | `authority_certificate`, `lab_report`, `tpi_report`, `tpi_tag`. Authority **inspections** are not here, they have their own table (2.5.1) |
| `issuer_name` | text NOT NULL | The authority, laboratory or agency, as entered. No account exists for it |
| `source_org_id` | uuid NULL | Reserved for R2 when a laboratory or TPI agency has a login. Null in R1 |
| `reference_no` | text NULL | The issuer's own reference |
| `issued_on` | date NOT NULL | |
| `outcome` | text NOT NULL | `passed`, `failed`, `conditional`, `not_applicable` |
| `request_id` | uuid NULL | The WIR or MIR it supports |
| `wbs_node_id`, `location_node_id` | uuid | Same meaning as on the request |
| `handover_prerequisite` | boolean NOT NULL DEFAULT false | True for authority inspections and certificates required for handover. Read by the R4 dossier checklist (L-041) |
| `recorded_by`, `owner_org_id` | uuid | `owner_org_id` is the recorder's organisation |

An authority certificate may be recorded only by a user of the main contractor (`CHECK` is not possible across tables, so the use case checks the participant's party type and the policy ABAC A2 enforces it). Laboratory and TPI records may be recorded by the main contractor or the consultant. A subcontractor can attach a certificate to its own request through `attachment:add` but cannot create an authority record. The files go through ADR-0007 with attachment roles `authority_certificate`, `test_certificate` and `inspection_tag`. A `failed` outcome offers, but does not force, an NCR or a blocker (section 3.3).

#### 2.5.1 Authority inspections (L-045)

Municipality, civil defence, the HSE authority (OSHAD in Abu Dhabi) and the utilities inspect on site. Authorities stay record-only with no login (L-040). The party that hosted the inspection records it and uploads the report. Everyone on the project sees the inspection, its report and its comments, **including the owner** (L-045). The class is WSH and the tables hold no money. Unlike WIR bookings (section 2.2), there is **no involved-parties narrowing**: any project member with the view permission sees every row, because the policy service applies A1 only, and a user outside the project gets `404`.

`authority_inspections` (class WSH):

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `XIR-<project>-<seq>` (proposed code, section 9.3), same series as external records |
| `authority_kind` | text NOT NULL | `municipality`, `civil_defence`, `hse_authority`, `utility`, `other`. The specific body (Dubai Municipality, OSHAD, DEWA and so on) is `authority_name`, free entry, no account |
| `authority_name` | text NOT NULL | |
| `inspection_type` | text NOT NULL | For example fire-fighting systems, structural, electrical connection. Free entry in R1, a rule-pack list later |
| `scheduled_at` | timestamptz NOT NULL | The scheduled date and time |
| `host_org_id`, `host_user_id` | uuid NOT NULL | Who hosts the inspection on our side. `host_org_id` is also `owner_org_id`. Any contractor-side party (main contractor or a subcontractor for its package) may host |
| `status` | text NOT NULL | `scheduled`, `held`, `result_recorded`, `cancelled` |
| `result` | text NULL | `passed`, `passed_with_comments`, `failed`, `not_held`. Set with `status = 'result_recorded'` |
| `result_recorded_at`, `result_recorded_by` | | |
| `original_inspection_id` | uuid NULL | Composite self-FK. A re-inspection links to the original. A chain is followed to its root |
| `wbs_node_id`, `location_node_id` | uuid | Same meaning as on a request. The location is required |
| `request_id` | uuid NULL | A WIR or MIR it relates to |
| `handover_prerequisite` | boolean NOT NULL DEFAULT false | Read by the R4 dossier checklist |

`authority_inspection_actions` (class WSH): one row per authority comment. Columns: `inspection_id` (composite FK), `text`, `language`, `owner_org_id`, `owner_user_id`, `due_on date NOT NULL`, `status` (`open`, `done`, `closed`), `done_at`, `done_by`, `closed_at`, `closed_by` (the host, who confirms with the authority), `reinspection_id uuid NULL` (the re-inspection that verified it). `CHECK ((closed_by IS NULL) = (closed_at IS NULL))`. Free text must not carry prices (R7). The report is an attachment with role `authority_report`. A comment action becomes a work item (E-03) for its owner, and overdue actions escalate through the ADR-0014 timers (a template `04.authority_action` request, section 9.3). The report file has no `commercialScope`: it is a WSH attachment.

An unapproved deviation found on site becomes an NCR (`source_kind` `observation` or `audit`, flag `is_unapproved_deviation`), and the NCR raises an entry in the deviation register, which the variations and deviations design owns, through a port (section 3.6).

### 2.6 NCR and CAPA

#### `ncrs` (class WSH, no money-derivable column)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `NCR-<project>-<seq>` |
| `source_kind` | text NOT NULL | `wir`, `mir`, `lab_test`, `audit`, `observation`, `sample_mismatch`. R1 creates `wir`, `mir`, `audit`, `sample_mismatch`. A new kind is an expand migration |
| `source_request_id` | uuid NULL | Composite FK for `wir` and `mir`. For other sources a `record_link` carries the reference |
| `category`, `severity` | text | `severity` in `minor`, `major`, `critical` |
| `description`, `description_language` | text, char(2) | A defect description. **A price, a rate or a cost justification never goes here** (R7). Those belong on the CON row, and the form puts the cost fields on a separate panel visible only to contract parties |
| `wbs_node_id`, `location_node_id`, `drawing_pin_id` | uuid | Location is required (spec 04 §4.3) |
| `causes_delay` | boolean NOT NULL DEFAULT false | The time effect, a WSH fact (L-039) |
| `delay_days_estimate` | smallint NULL | `CHECK (delay_days_estimate >= 0)`. Days, not money |
| `affected_wbs_node_id`, `affected_location_node_id` | uuid NULL | The activity and place whose progress the defect delays. Required when `causes_delay` is true |
| `cost_state` | text NOT NULL DEFAULT 'not_assessed' | `not_assessed`, `none`, `pending_decision`, `decided` (`CHECK` on the four values). It carries no money, no id and no amount, and it is the generalised has-cost flag that R7 allows. `not_assessed`: nobody has resolved a contract for this NCR yet (an NCR issued while only S5 is deployed, and an NCR closed before S5b). S5b is an **R1** slice, so a release that ships NCRs always ships it (section 8). `none`: assessed, and no contract chain applies (the responsible party has no contract and is **not** a subcontractor, for example a supplier). A responsible organisation of party type `subcontractor` with no subcontract on file is **never** `none`: it is `pending_decision` and takes the no-contract decision path (section 3.3a). `pending_decision`: the R-17 back-charge decision is outstanding, because a contract for the responsible organisation exists, or because the responsible organisation is a subcontractor with no subcontract on file. `decided`: a user holding `ncr:decide_cost` recorded the decision. For an NCR with a contract the decision (`none_required` or an estimate) is on the CON row. For an NCR against a subcontractor with no subcontract the decision is `no_contract_basis` on this row and **there is no `ncr_costs` row** (the one exception, section 3.3a) |
| `no_contract_basis` | text NULL | `rework_at_own_cost`, `accepted_as_is`, `rejected`. The recorded decision for an NCR against a subcontractor that has **no subcontract on file**, where no estimate can be recorded because there is no contract to hold it. A WSH column: no money, no id. Written only by `PUT /ncrs/{id}/no-contract-decision`, in the same transaction that sets `cost_state` to `decided`. Null for every other NCR. **Table `CHECK`s:** `CHECK (no_contract_basis IS NULL OR cost_state = 'decided')`, `CHECK (no_contract_basis IS NULL OR NOT has_cost)`, `CHECK ((no_contract_basis IS NULL) = (no_contract_reason IS NULL))`, `CHECK (cost_state <> 'decided' OR cost_decided_by IS NOT NULL)` and `CHECK ((cost_decided_by IS NULL) = (cost_decided_at IS NULL))`. That no `ncr_costs` row exists in this case cannot be a `CHECK` across tables, so the drift test (AC-NC-11) proves it |
| `no_contract_reason` | text NULL | The reason for the no-contract decision. Plain text, guard `MONEY_IN_TEXT` (R7), so no price goes here. Required with `no_contract_basis` |
| `cost_decided_by`, `cost_decided_at` | uuid NULL, timestamptz NULL | Who recorded the cost decision, on **either** path, and when. A user id is not money, so the WSH row may hold it. It lets the close check apply separation of duties without reading the CON row, which a consultant closer cannot read. Rewritten when the decision is replaced |
| `has_cost` | boolean NOT NULL DEFAULT false | True when the back-charge decision is `estimated`, that is, when an estimate exists on the CON row (G-24). A bare flag, never an amount and never an id, written in the transaction that writes the CON row. It lets the NCR register, the dashboards and the consultant see that a cost is recorded without learning the amount. `cost_state` stays the close gate (below). `has_cost` is true only when `cost_state = 'decided'` (`CHECK (NOT has_cost OR cost_state = 'decided')`) |
| `responsible_org_id` | uuid NOT NULL | The party that must respond |
| `issuer_org_id`, `raised_by` | uuid | `raised_by` is the person who raised it, input to the close-out rule |
| `disposition` | text NULL | `rework`, `use_as_is`, `repair`, `reject`. Required before `accepted` (R-14) |
| `due_at` | timestamptz | From severity (section 3.3) unless the issuer shortens it with a reason |
| `status` | text NOT NULL | Section 3.3 |
| `workflow_instance_id`, `close_workflow_instance_id` | uuid NULL | See section 4 |
| `is_unapproved_deviation` | boolean NOT NULL DEFAULT false | The NCR records a deviation from the approved design, specification or method that nobody has approved (L-045). Drives the deviation-register link, section 3.6 |
| `closed_at` | timestamptz NULL | After `closed_at` is set the use cases refuse any `UPDATE` except `effectiveness_checked_at` |

`cost_state` is written only by the NCR service. At issue it resolves the contract from the **responsible organisation**, exactly as section 2.2 does (`Contracts.forParticipant` on the responsible participant, which is the contractor party of its subcontract, or of the main contract when the main contractor is responsible), and sets `pending_decision` when a contract exists **or** when the responsible organisation is a subcontractor with no subcontract (section 3.3a), and `none` otherwise (no contract, not a subcontractor). That is a WSH write and needs no CON read, so it works in the consultant's transaction, which is where most NCRs are raised, even though the consultant is not a party to the subcontract. The `ncr_costs` row is **not** created at issue. It is created lazily, in the transaction of the contract-party user who records the decision (the employer-side recorder, section 2.6), and the same transaction sets `decided`. A consultant transaction never inserts a CON row. A **drift test** proves `cost_state` cannot disagree with `ncr_costs`, **with one exception**: `cost_state = decided` with `no_contract_basis` NOT NULL has no `ncr_costs` row (section 3.3a). It creates NCRs in every state through the service and checks `cost_state` against the existence and decision of the CON row (or, for the exception, against `no_contract_basis`), read through a fixture participant that is a contract party; and a mutation check removes the update in each path and fails the test. The close check (section 3.3) reads `cost_state` on the WSH row, **not** the CON row. This is a deviation from the review wording ("read the CON row through a contract-scoped read port"): the user who closes an NCR is often the consultant, who is not a party to the contract and so can never read the CON row, which would make the check always fail for them. The column is not money-derivable and no definer function is needed. T-10 asks the leader to confirm.

The delay notice (L-039) comes from the WSH row: `causes_delay` or a positive `delay_days_estimate` makes the ADR-0015 planner notify the consultant and the client (section 7.3). E-30 needs one extra thin field for that (EV-5).

The state handler enforces the state machine. Indexes: `(tenant_id, project_id, status, severity)`, `(tenant_id, project_id, responsible_org_id, status)`, `(tenant_id, project_id, due_at) WHERE status NOT IN ('closed', 'effectiveness_checked', 'void')` for ageing and escalation, `(tenant_id, project_id, source_request_id)`, `(tenant_id, project_id, affected_wbs_node_id) WHERE causes_delay`.

#### `ncr_responses` and `ncr_capas` (class WSH)

`ncr_responses`: `ncr_id`, `cycle_no` (equals the workflow cycle), `root_cause_category` (`material`, `method`, `workmanship`, `design`, `supervision`, `equipment`, `environment`, `documentation`), `root_cause_narrative`, `narrative_language`, `proposed_disposition`, `submitted_by`, `submitted_at`, `decision` (`accepted`, `rejected`, null while open), `decided_by`, `decided_at`, `decision_comment`. R-16: `CHECK (root_cause_category IS NOT NULL AND length(btrim(root_cause_narrative)) >= 10)` is applied on submit by a `CHECK` that only binds rows with `submitted_at IS NOT NULL`.

`ncr_capas`: `response_id` (composite FK), `ref` (`CAPA-<project>-<seq>`), `corrective_action`, `preventive_action`, `owner_user_id`, `owner_org_id`, `due_on`, `effectiveness_check_due_on`, `proposed_by`. The proposer of the CAPA is one of the inputs of the close-out segregation rule (section 3.3).

#### `ncr_costs` (class CON)

**No contract means no cost row.** The contract is resolved from the responsible organisation, **not from the raiser**: the consultant usually raises the NCR and has no contract with a subcontractor, yet the subcontractor's contract with the main contractor decides who may record the cost. An NCR whose responsible organisation has no contract at all never gets an `ncr_costs` row. If that organisation is **not** a subcontractor (a supplier, a consultant, anyone for whom `Contracts.forParticipant` returns nothing), its `cost_state` is `none`. If it **is** a subcontractor, its `cost_state` is `pending_decision` and the no-contract decision path of section 3.3a applies. R-17 is refused only while `cost_state` is `pending_decision`.

**S5b is an R1 slice (G-24).** The owner signed off that an NCR on a subcontractor's work closes only with a recorded decision or a recorded estimate, in R1 (`docs/product/r1-scope-signoff.md`, G-24). So the minimal cost record is built in R1, not after it. The contract header and `contract_party` are R1 (they are needed by the variations design), so S5b has no reason to wait for R2. What waits for R2 is only the **link** to a real back-charge: `backcharge_decision = 'linked'`, `back_charge_id`, and E-32. Release R1 does not ship NCRs without S5b. A build that has S5 and not S5b is a development state, and its NCRs cannot be closed against the R1 rule.

**S5b backfill.** A one-off job over NCRs with `not_assessed`: it resolves the contract per NCR. No contract and a responsible organisation that is not a subcontractor gives `none`. No contract and a subcontractor gives `pending_decision` (the no-contract path). A contract on an NCR that is not closed gives `pending_decision`, so R-17 applies to it from then on. A contract on an NCR that was **closed before S5b** stays `not_assessed` for good: it was never recorded, which is different from `none` (not applicable), and a report can list those NCRs for the QA/QC manager. The job is idempotent and audited, and `not_assessed` is never written again after S5b.

Created lazily, in the transaction of the **employer-side** contract-party user who records the decision (never at issue, never in a consultant's transaction, never by the back-charged party), together with the `cost_state` update on the WSH row. The recorder is the main contractor's QA/QC manager for a subcontract, and the developer's representative for the main contract. A PMC records neither: it is not the employer. Columns: `tenant_id`, `project_id`, `ncr_id` (primary key with `tenant_id`, composite FK), **`contract_id uuid NOT NULL`** (composite FK `(tenant_id, project_id, contract_id)` to the contract header, resolved from the responsible organisation), `backcharge_decision text NULL` (`none_required`, `estimated`, `linked`; `linked` only from R2), `no_backcharge_basis text NULL` (`rework_at_own_cost`, `accepted_as_is`, `rejected`: why no cost is charged, required when the decision is `none_required`), `decision_reason text NULL` (the back-charge reason, which can name a price, so it lives here), `estimated_cost_minor bigint NULL CHECK (estimated_cost_minor >= 0)`, `currency char(3) NULL`, `aed_minor bigint NULL`, `decided_by uuid NULL` (the employer-side recorder, R-17), `decided_at`, `back_charge_id uuid NULL` (R2, spec 05), `row_version`. `CHECK ((estimated_cost_minor IS NULL) = (currency IS NULL))`, `CHECK ((backcharge_decision = 'estimated') = (estimated_cost_minor IS NOT NULL))`, `CHECK ((backcharge_decision = 'none_required') = (no_backcharge_basis IS NOT NULL))`. The policy and the consequences are in section 2.2. Anything derived from this row (a cost report, a search row, an export, a notification, an event) is CON or carries no amount (R7).

#### Sample mismatch (L-050)

A site check against an approved sample that does not match raises an NCR with `source_kind = 'sample_mismatch'`. The `ncrs` row carries **no id of the sample record**. The link lives in `ncr_sample_links`, a table of the **same class as the approved-sample record** (R9): the material-samples design (PR #94, §2.2) makes `approved_samples` class WSH, so `ncr_sample_links` is WSH (`tenant_id`, `project_id`, `ncr_id`, `approved_sample_id`, `approved_sample_version_id`, `created_by`, `created_at`, unique on `(tenant_id, project_id, ncr_id)`, both ids validated through the samples port, no foreign key across modules). If the sample record were GRT, the link table would be GRT and carry its grant policy, and a GRT or CON id would still never sit on the WSH `ncrs` row. The mismatch may instead become a specification deviation through `DeviationRegister.raise` (PR #83) when the departure is a change somebody should approve rather than a defect to correct. **The consultant chooses** between an NCR and a deviation. A site user who finds a mismatch records it as an NCR draft, and the consultant either issues it or converts it into a deviation, never both for one finding (a link in `record_link` prevents a duplicate). The request to the samples design is in section 9.4 (EV-9).

### 2.7 Blockers

A failed inspection can raise an NCR or a blocker linked to the responsible party (L-041). The blocker entity, its register, its permissions and its events belong to platform spec 01 (U-38), through the `Blockers` port that PR #79 designs (`Blockers.raise`, `summary`, `listForActivity`, `canView`). Quality creates no blocker table and no blocker permission.

`inspection_blocker_links` (class WSH): `id`, `tenant_id`, `project_id`, `request_id`, `attempt_id`, `blocker_id uuid NOT NULL` (owned by spec 01, **no foreign key**, validated through the port), `created_by`, `created_at`. `UNIQUE (tenant_id, project_id, attempt_id, blocker_id)`. The link stores only the attempt id, never the blocker's description, party or status, so the two cannot disagree. Raising is `Blockers.raise(tx, ...)` inside the inspection transaction, with the responsible party, affected activity and location as the port requires, and the returned id stored in the link. Whether a blocker clears when a re-inspection passes is a register rule (spec 01 U-38), and quality only tells the register, through the link and `record_link`, which re-inspection relates to it. Until the port and its permission (CR-5 in PR #79) exist, the "raise blocker" action is hidden and a failed inspection offers only the NCR.

### 2.8 Snags

#### `snag_lists` (class WSH)

`id`, `tenant_id`, `project_id`, `name_en`, `name_ar`, `scope_location_node_id` (a building, floor or zone), `status` (`open`, `closed`), `created_by`. `closed` publishes E-36 only from R4. There is no list kind: a defects-period list, if question l is answered yes, is a later expand migration. One list per snagging round on a scope; the burn-down chart is per list and per building.

#### `snags` (class WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `snag_list_id` | uuid | |
| `ref`, `seq` | | `SNAG-<project>-<seq>` |
| `title`, `description`, `language` | text | |
| `location_node_id` | uuid NOT NULL | Floor, unit or zone. A pin is not a substitute |
| `drawing_pin_id` | uuid NULL | The live pin, owned by spec 02 |
| `logged_pin_snapshot` | jsonb NULL | `{drawingId, revisionId, x, y}` at the moment of logging. Written once, never updated. Evidence, not source of truth |
| `trade_id` | uuid NOT NULL | |
| `assigned_org_id`, `assignee_user_id` | uuid NULL | Subcontractor and optional named user. `assigned_org_id` feeds the subcontractor scope of the policy service (AC-28) |
| `priority` | smallint NOT NULL | 1 (3 days), 2 (7 days), 3 (14 days). Spec 04 §5.7 |
| `criticality` | text NOT NULL DEFAULT 'normal' | `normal` or `critical`. A critical snag blocks a TOC request in R4 (R-45) |
| `status` | text NOT NULL | Section 3.4 |
| `due_on` | date NOT NULL | Computed from priority on the project calendar at assignment |
| `logged_by`, `owner_org_id`, `logged_at` | | `owner_org_id` is the logger's organisation |
| `rectified_by`, `rectified_at`, `verified_by`, `verified_at`, `accepted_by`, `accepted_at` | | |
| `waived_by`, `waived_at`, `waived_reason` | | `CHECK ((waived_by IS NULL) = (waived_reason IS NULL))` |
| `workflow_instance_id` | uuid NULL | |

Indexes: `(tenant_id, project_id, snag_list_id, status)`, `(tenant_id, project_id, location_node_id)`, `(tenant_id, project_id, assigned_org_id, status)`, `(tenant_id, project_id, drawing_pin_id)`, and `(tenant_id, project_id, due_on) WHERE status IN ('open', 'assigned', 'rectified', 'verified')`.

#### `snag_status_history` (class WSH, append-only)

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
| Raise NCR | `ncr:create` and `ncr:issue` | A1, A2, A4 | From `Rejected`. NCR path ends the WIR (`NCRRaised`) |
| Raise blocker | the blocker creation permission of spec 01 U-38 (CR-5 in PR #79, not yet in the catalogue) | A1, A4 | Through `Blockers.raise`. Link stored, no blocker data copied. Hidden until the permission exists |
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
2. R-17, **in R1** (G-24): **close is refused only while `ncrs.cost_state` is `pending_decision`**, with `422 NCR_BACKCHARGE_DECISION_REQUIRED`. An NCR whose responsible organisation is a subcontractor is `pending_decision` from issue, because its subcontract resolves **or because it has none (section 3.3a)**. The rule is met by **one of two records**: a **decision** that no cost is charged (`none_required`, with a basis of `rework_at_own_cost`, `accepted_as_is` or `rejected`, and a reason), or an **estimate** (`estimated`, with `estimatedCostMinor` and `currency`). `decided` and `none` do not block. **The back-charged party never records its own decision.** It is written on `ncr_costs` (CON) by a user holding `ncr:decide_cost` of the party in the contract's `employer` role: the main contractor's QA/QC manager when a subcontractor is responsible under its subcontract, and the developer's representative when the main contractor is responsible under the main contract. Only the contract's employer records the decision; a PMC acting for the developer does not. The same transaction sets `cost_state` to `decided` and `has_cost` to true for an estimate. The closer reads the state, so a consultant who is not a party to the contract can still close, and never sees the amount. **Locks and order.** `POST /ncrs/{id}/close`, `PUT /ncrs/{id}/cost` and `PUT /ncrs/{id}/no-contract-decision` each take the lock on the `ncrs` row `SELECT ... FOR UPDATE` **first**, then on the `ncr_costs` row (when one exists), and **re-read `status` and `cost_state` after the lock**. The order is always `ncrs` then `ncr_costs`, so the three cannot deadlock. A cost write that finds the NCR closed or void is `422 NCR_NOT_OPEN`. A close that finds `cost_state` has gone back to `pending_decision` while it waited (a concurrent change) is `422 NCR_BACKCHARGE_DECISION_REQUIRED`. `RULINGS.md` has no NCR lock ruling today, so this paragraph is the rule until the leader adds one (PR description, open point).

**`not_assessed` is never trusted at close**: from S5b, if the close finds `not_assessed` (a gap the backfill missed), it resolves the contract first (section 2.6) and then applies the rule, so the rule cannot be bypassed.
3. Separation of duties. The closing user cannot be the user who raised the NCR (the brief), cannot be the user who raised the CAPA (spec 01 R-54), and **cannot be anyone in the decider history of this NCR**: every user who recorded or replaced the cost decision, not only the current `cost_decided_by`. The history is the small WSH table **`ncr_cost_deciders`** (`ncr_id`, `user_id`, `path` of `contract` or `no_contract`, `decided_at`, class WSH, insert-only: a trigger refuses `UPDATE` and `DELETE`). A row is written **in the same transaction** as each record or replacement of the decision, on both paths, so the close check reads it under the `ncrs` lock without reading the CON row. It is chosen over reading the `ncr.*decision_recorded` audit events because the check must be transactional and indexed, and an audit read is neither. A replacement by a different user stays allowed, and that user joins the history. All checks use the stricter reading, with delegation included: a closer who acts for, or under the authority of, anyone in the history is refused. The refusal is `403 FORBIDDEN`. The mirror rule is on the decision: **the decider cannot be the NCR's raiser** (`403 FORBIDDEN`), on both paths, **with delegation included under the same stricter reading**: a delegate acting for the raiser, or the raiser acting for another, cannot decide.

SLAs are product defaults, configurable per project: acknowledge in 2 working days, RCA in 7 days for `minor`, 3 for `major`, 24 hours for `critical`, accept within 3 working days, escalation at due plus 3 days (spec 04 §5.3, R-15). Business time comes from the calendar service.

#### 3.3a The R1 close rule for an NCR on a subcontractor's work (G-24)

The owner signed off: "In R1, an NCR on a subcontractor's work closes with either a 'no back-charge' decision or a recorded estimated cost. The link to a real back-charge record starts in R2." The rule applies **in R1**. It does not wait for the R2 back-charge account.

| Part | R1 | R2 |
| --- | --- | --- |
| The decision (`none_required` with a basis) | Yes | Yes |
| The estimate (`estimated`, an amount and a currency) | Yes. It is a CON record on the subcontract (`ncr_costs`, section 2.2) | Yes |
| The NCR row | WSH. It carries `cost_state` (the gate) and `has_cost` (the flag), and no amount | Same |
| The link to a back-charge (`linked`, `back_charge_id`, E-32) | No | Yes (spec 05) |

Acceptance criteria. AC-NC numbers are local to this design. Each is testable, and S5b carries them (section 8).

- **AC-NC-1. Pending at issue.** The consultant issues an NCR whose responsible organisation is a domestic subcontractor with a subcontract on file. The NCR is `pending_decision` and `has_cost` is false. No `ncr_costs` row exists, and the consultant's transaction inserted no CON row.
- **AC-NC-2. Close refused with neither.** A closer (the consultant, with the re-inspection passed) closes that NCR. The answer is `422` with code `NCR_BACKCHARGE_DECISION_REQUIRED`, the NCR stays in `ReInspection`, and the problem body holds no amount and no contract id. A test asserts that the status is not 409 and not 403.
- **AC-NC-3. Close after a decision.** The main contractor's QA/QC manager (holding `ncr:decide_cost`) records `none_required` with basis `accepted_as_is` and a reason. `cost_state` becomes `decided`, `has_cost` stays false, and the consultant's close now succeeds with `200`. The same holds for the bases `rework_at_own_cost` and `rejected`.
- **AC-NC-4. Close after an estimate.** The same recorder records `estimated` with an amount and a currency. `cost_state` is `decided`, `has_cost` is true, the close succeeds, and E-31 carries `cost_state` and no amount and no CON id.
- **AC-NC-5. The back-charged party cannot decide for itself.** A user of the responsible subcontractor calls `PUT /ncrs/{id}/cost`. The answer is `403 FORBIDDEN`, and no row is written.
- **AC-NC-6. Who sees the money.** The consultant, the PMC and the developer read zero `ncr_costs` rows for a subcontractor's NCR and get `404` on `GET /ncrs/{id}/cost`, even with a forged permission (database test). They do see `has_cost` and `cost_state` on the NCR. The main contractor and the subcontractor see the cost row.
- **AC-NC-7. NCR against the main contractor.** The same rule holds: close is refused while `pending_decision`, the developer's representative records the decision, and the main contractor's own user is refused with `403 FORBIDDEN`.
- **AC-NC-8. No contract, not a subcontractor.** An NCR whose responsible organisation has no contract and is not a subcontractor (a supplier) is `none` at issue and closes without a decision. `PUT /ncrs/{id}/cost` on it is `422 NCR_HAS_NO_CONTRACT`.
- **AC-NC-9. Input rules.** `PUT /ncrs/{id}/cost` without `If-Match` is `428 PRECONDITION_REQUIRED`. A stale `If-Match` is `409 STALE_VERSION`. A closed or void NCR is `422 NCR_NOT_OPEN`. A `none_required` without a basis, an `estimated` without an amount or currency, a negative amount and an unknown currency are each `400 VALIDATION_FAILED`.
- **AC-NC-10. Change before close.** While the NCR is open the recorder may replace the decision. Changing `estimated` to `none_required` sets `has_cost` to false in the same transaction, and the old and new decisions are audited as hashes (`ncr.cost_changed`), salted with a random value that only the cost row holds, so that no amount can be guessed from the log. After close the same call is `422 NCR_NOT_OPEN`. The no-contract decision (AC-NC-14) is replaceable on the same terms, and each replacement writes `ncr.no_contract_decision_recorded` again with the previous basis as a hash.
- **AC-NC-11. No drift.** A property test creates NCRs in every state, through both paths, and checks four things. (a) `has_cost` equals "an `ncr_costs` row exists with decision `estimated`". (b) `cost_state` agrees with the row. (c) **The one exception:** `cost_state = decided` with `no_contract_basis` NOT NULL has **no** `ncr_costs` row, and `no_contract_basis` is NOT NULL **only** in that case. (d) `cost_decided_by` is set exactly when `cost_state = decided`. A mutation that drops the `has_cost` write from one path, or writes a cost row on the no-contract path, fails it. The table `CHECK`s of section 2.6 are tested by direct inserts that must fail.
- **AC-NC-12. No bypass at close.** An NCR left `not_assessed` by a missed backfill is resolved at close, then the rule applies. A mutation that lets `not_assessed` pass the close check fails.
- **AC-NC-13. No money in the register.** The NCR register and its export (`commercialScope: none`), search, events and notifications contain no amount, no `*Minor` key and no `ncr_costs` id. A response-schema test fails any WSH NCR endpoint with a key ending in `Minor`.
- **AC-NC-14. A subcontractor with no subcontract on file.** An NCR against an organisation of party type `subcontractor` with no contract is `pending_decision` at issue and **cannot close freely**: close is `422 NCR_BACKCHARGE_DECISION_REQUIRED` until a recorded decision exists. No estimate is possible, because there is no contract to hold it (`PUT .../cost` is `422 NCR_HAS_NO_CONTRACT`). The decision is `PUT /ncrs/{id}/no-contract-decision` with a `noContractBasis` of `rework_at_own_cost`, `accepted_as_is` or `rejected` and a **required `decisionReason`** (plain text, `MONEY_IN_TEXT` applies, so a price in it is `422 MONEY_IN_TEXT`; a missing one is `400 VALIDATION_FAILED`). Cases, each a test:
  - **The decider.** A user of the organisation that appointed the subcontractor (`participant.appointed_by`) who holds `ncr:decide_cost` decides. Where the appointer is the developer or the host (a nominated subcontractor), a user of that organisation with `ncr:decide_cost` decides. `cost_state` becomes `decided`, `has_cost` is false, no `ncr_costs` row exists, `cost_decided_by` is set, and the close succeeds.
  - **No appointer.** A subcontractor with no `appointed_by` gives `422 NCR_APPOINTER_UNKNOWN`. The NCR stays `pending_decision`.
  - **A consultant who is not the appointer** (including the one who raised the NCR) is refused with `403 FORBIDDEN`. So is the subcontractor's own user.
  - **The raiser.** A user who raised the NCR and is otherwise entitled to decide is refused with `403 FORBIDDEN`.
  - **The closer.** The user who recorded the decision is refused with `403 FORBIDDEN` when they try to close the NCR. A different closer succeeds.
  - **Audit.** Each record or replacement writes `ncr.no_contract_decision_recorded` (ids, basis and actor only, no reason text) in the same transaction, and a failed audit write fails the call. The NCR is also audited at issue (`ncr.subcontractor_without_contract`, ids only) and listed in the QA/QC manager's "NCRs with no contract to charge" view.
  - **A subcontract created later.** When a subcontract for the responsible organisation is created while the NCR is open, the decision is **superseded**: the contracts event wakes a consumer that takes the locks of section 3.3, clears `no_contract_basis`, `no_contract_reason`, `cost_decided_by` and `cost_decided_at`, returns `cost_state` to `pending_decision`, and writes `ncr.no_contract_decision_superseded` (ids and the old basis as a hash). A closed NCR keeps its decision. The event is request EV-10 (section 9.4).
  - **Mutation.** A mutation that lets this NCR close with `pending_decision`, or that skips the decider, raiser or closer rule, fails the test.
- **AC-NC-15. Lock order and the races.** Two-transaction integration tests run on the same NCR in both start orders. Close against `PUT .../cost`: case A, the cost write commits first, so the close sees `decided` and succeeds. Case B, the close commits first, so the cost write is `422 NCR_NOT_OPEN` and writes nothing. **Close against `PUT .../no-contract-decision`:** case C, the decision commits first, so the close succeeds. Case D, the close commits first, so the decision is `422 NCR_NOT_OPEN`. Case E, a subcontract is created (the decision is superseded) while a close waits, so the close re-reads and is `422 NCR_BACKCHARGE_DECISION_REQUIRED`. No case deadlocks, and a query log assertion shows `ncrs` is always locked before `ncr_costs`. A mutation that locks `ncr_costs` first, or skips the re-read, fails the test.
- **AC-NC-16. Separation of duties on both paths.** On the contract path, a user who raised the NCR and holds `ncr:decide_cost` is refused with `403 FORBIDDEN` when they record the cost decision, and the user who recorded it is refused with `403 FORBIDDEN` when they close the NCR. The same two rules hold on the no-contract path (AC-NC-14). Cases, each a test on both paths:
  - **Delegation on the decision.** A delegate acting for the raiser cannot decide (`403 FORBIDDEN`). The raiser acting as the delegate of another decider cannot decide either.
  - **Decider history.** User A decides. User B replaces the decision (allowed). A tries to close and gets `403 FORBIDDEN`. B also gets `403 FORBIDDEN`. A third user C closes and succeeds. `ncr_cost_deciders` holds A and B, written in the same transaction as each decision.
  - **Delegation on the close.** A closer who acts for A or B is refused with `403 FORBIDDEN`.
  - **Where the check reads.** The close check reads `ncr_cost_deciders` and `ncrs`, never the CON row, so a consultant closer is checked without reading the money. A failed insert into `ncr_cost_deciders` fails the decision. A mutation that removes the raiser check, the history check or the delegation reading fails the test, and so does one that writes the history in another transaction.

**Seed records.** `ncr-301` to `ncr-304` are in the `ncrs` list of `docs/design/demo-seed/22-provisional-quality.yaml`. They replaced the single earlier NCR, which `u-dina` had raised and so could not have decided. The records are:

| Seed id | Story | Fields |
| --- | --- | --- |
| `ncr-301` | **The G-24 story.** Raised from the failed `wir-203` (L9 waterproofing, wet areas) against `dom-tidemark-wp`, **open and `pending_decision`**. Dina Karlsson (`u-dina`, `gc-ironbark`, QA/QC engineer) records the decision live in the demo, and Ibrahim Novak (`u-ibrahim`, resident engineer) then closes it. He holds `ncr:close` (resident engineer role) and is neither the raiser nor the CAPA proposer, so the separation-of-duties check in close check 3 passes. Dina (`u-dina`) recorded the decision, so she is neither the raiser (`u-salma`) nor the closer (`u-ibrahim`) | `source: wir-203`, `raised_by: u-salma` (the inspector of `wir-203`, who holds `ncr:create` and `ncr:issue`), `responsible: dom-tidemark-wp`, `severity: major`, `status: rectified`, `reinspection: passed`, `cost_state: pending_decision`, `has_cost: false` |
| `ncr-302` | A **closed** NCR with an estimate, so the closed state and `has_cost` show | `responsible: dom-meadowlark-ceilings`, `status: closed`, `cost_state: decided`, `has_cost: true`, `backcharge_decision: estimated`. Its cost row in `ncr_costs` holds an invented `estimated_cost_aed: 18500` |
| `ncr-303` | A **closed** NCR with a no-back-charge decision | `responsible: dom-glasswing-facade`, `status: closed`, `cost_state: decided`, `has_cost: false`, `backcharge_decision: none_required`, `no_backcharge_basis: rework_at_own_cost` (its cost row in `ncr_costs` holds the decision and no amount) |
| `ncr-304` | An NCR with **no contract** (a supplier) | `responsible: sup-copperleaf-pipes`, `status: issued`, `cost_state: none` |

The cost rows are in the `ncr_costs` list beside the NCRs, in the same file, until the money file (`05-money-and-permits.yaml`) takes that list. Their keys are:

| Cost row key | `ncr` | `contract` | Content |
| --- | --- | --- | --- |
| `ncrc-302` | `ncr-302` | `con-meadowlark` | `backcharge_decision: estimated`, `estimated_cost_aed: 18500` |
| `ncrc-303` | `ncr-303` | `con-glasswing` | `backcharge_decision: none_required`, `no_backcharge_basis: rework_at_own_cost`, no amount |

`ncr-301` has no cost row until the demo user records the decision, and `ncr-304` never has one.

The contract ids come from `05-money-and-permits.yaml` (`con-tidemark`, `con-meadowlark`, `con-glasswing`). Every cost row is visible to the contract parties only, so the consultant and developer personas read none. The seed checker (`scripts/check_demo_seed.py`) enforces these rules, each with a test in `scripts/tests/` that feeds a violating seed and expects failure: an NCR with `has_cost: true` has exactly one cost row with decision `estimated`. An NCR with `cost_state: pending_decision` has none. An NCR with `cost_state: decided` and no `no_contract_basis` has exactly one cost row. **The exception:** an NCR with `no_contract_basis` set is `cost_state: decided`, has **no** cost row and has `has_cost: false`, and `no_contract_basis` is set on no other NCR. Every `decided` NCR names a `cost_decided_by` persona who is neither its `raised_by` nor its closer. On the contract path the decider belongs to the contract's employer. On the no-contract path the decider belongs to the organisation that appointed the subcontractor. The decider holds the role `developer_representative` on the developer's side and `qa_qc_manager` or `qa_qc_engineer` on a contractor's. An NCR names the contract on file for the responsible party. A closed NCR has a passed re-inspection and a closer who did not raise it, and a `none_required` row states its basis.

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

A blocker is raised through the shared `Blockers` port (section 2.7) by a user holding the blocker permission of spec 01 U-38, on a `Rejected` attempt. Quality keeps the link and nothing else. Comment actions follow section 3.1.

### 3.6 Authority inspections and the deviation register (L-045)

| Transition | Permission | Scope | Rule |
| --- | --- | --- | --- |
| Record (scheduled) | resource `external_inspection`, action `create` (request C, interim `wir:create`) | A1, A2 (contractor-side host) | Host organisation and user required. Re-inspection needs `original_inspection_id` |
| Edit, cancel | `external_inspection` `edit` (interim `wir:edit`) | A1, A2, A5 | Host only, until a result is recorded |
| Mark held, record result, upload report | same | same | `result` needs the report attachment unless `not_held`. Audited |
| Raise a comment action, mark done, close | same | A1, A2 | The owner marks done, the host closes. Closing needs a different user from the one who marked it done |
| View | `wir:view` (interim, request C adds `external_inspection` `view`) | A1 only | Every project member, owner included |

A `failed` or `passed_with_comments` result offers an NCR or a re-inspection. A re-inspection is a new row linked to the original.

**Deviations.** An NCR with `is_unapproved_deviation` set calls the port `DeviationRegister.raise(tx, {ncrId, locationId, wbsNodeId, severity})` inside the NCR's transaction. The port and the register belong to the variations and deviations design (not yet written, T-11). Quality stores only the returned id in `ncr_deviation_links` (class WSH): `tenant_id`, `project_id`, `ncr_id`, `deviation_id` (no foreign key, validated through the port), `created_at`, unique on `(tenant_id, project_id, ncr_id)`. No amount crosses the port: the register's own CON rows hold any money, and the NCR cost row stays CON (section 2.2). Until the port exists the flag is stored and the link is raised later by a retry job that reads the flag.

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

- Base path `/v1/projects/{projectId}/...` for every route in this table, **including engine decisions** (R5), resource-oriented, plural nouns, `camelCase` JSON, RFC 9457 Problem Details with `code` and `requestId` (Std §4, §9). Contracts are defined in `packages/contracts` (`defineRoute`), so the route and the OpenAPI document share one descriptor. Paths below omit the prefix. Every route declares its `resource:action` (spec 01 R-1); a route without one fails startup.
- List endpoints use keyset pagination (`cursor`, `limit` up to 100) and allow-listed filters and sorts.
- **Idempotency** follows the platform store (`docs/api/conventions.md` §4, R6). `Idempotency-Key` is required on every `POST` that creates or changes state. The scope is `(tenant_id, user_id, key)` with the tenant-scoped user, the fingerprint is method, route template and body hash (a different fingerprint is `422 IDEMPOTENCY_KEY_REUSED`), only `2xx` responses are stored and replayed, and the order is authenticate, authorise, replay lookup, state checks. A concurrent duplicate waits under a bounded lock timeout and then gets `409 IDEMPOTENCY_IN_PROGRESS` with `Retry-After`.
- **Concurrency.** `PATCH`, `PUT` and `DELETE` of a versioned record need `If-Match` with the `ETag` (the `row_version`). A missing header is `428 PRECONDITION_REQUIRED`, a stale one is `409 STALE_VERSION`. Responses carry `rowVersion` and `ETag`. There are no version fields in request bodies (R2).
- **Errors** follow R3 and R4. A path id, or an id in a query string that scopes a read, that is missing or hidden is `404 NOT_FOUND` with the same body in both cases, and there are no `FOO_NOT_FOUND` variants. A body id that is missing or hidden is `422 REFERENCE_INVALID`, including an unknown checklist `itemKey`. A visible object with a forbidden action is `403 FORBIDDEN`. A schema failure is `400 VALIDATION_FAILED`. `409` is only `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`. Every other business rule, state conflicts and duplicates included, is `422` with its own stable code. Both denials write an audit event.
- Logging: structured JSON with `requestId`, `tenantId`, `userId`, `projectId`, record id and rule key. Never narratives or names (Std §5). Metrics: RED per route, plus counters per rejected rule code, so a spike in `DRAWING_REVISION_SUPERSEDED` is visible.

### 5.2 Routes

| Method and path | Permission | Success | Problem codes |
| --- | --- | --- | --- |
| `GET /inspection-requests` | `wir:view` or `mir:view` | 200 page | `VALIDATION_FAILED` |
| `POST /inspection-requests` | `wir:create` or `mir:create` | 201 draft | `REFERENCE_INVALID`, `ITP_LINK_OR_REASON_REQUIRED`, `VALIDATION_FAILED` |
| `GET /inspection-requests/{id}` | `wir:view` or `mir:view` | 200, with `openStepId` | `NOT_FOUND` |
| `PATCH /inspection-requests/{id}` | `wir:edit` or `mir:edit` | 200 | `STALE_VERSION`, `PRECONDITION_REQUIRED`, `WIR_ALREADY_DECIDED`, `INSPECTION_NOT_EDITABLE` |
| `PUT /inspection-requests/{id}/attempts/{n}/checklist` | `wir:edit` (requester) or `wir:inspect` (inspector) | 200 | `REFERENCE_INVALID`, `STALE_VERSION` |
| `POST /inspection-requests/{id}/submit` | `wir:submit` or `mir:submit` | 200 | `DRAWING_REVISION_SUPERSEDED`, `HOLD_POINT_PREDECESSOR_UNRELEASED`, `OPEN_COMMENT_ACTIONS`, `CHECKLIST_INCOMPLETE`, `NOTICE_PERIOD_NOT_MET`, `GEOTAGGED_PHOTO_REQUIRED`, `ITP_LINK_OR_REASON_REQUIRED` |
| `POST /inspection-requests/{id}/slots` | `wir:submit` (request) or `wir:inspect` (accept, propose) or `wir:edit` (confirm) | 201 | `SLOT_INVALID`, `INSPECTION_NOT_BOOKABLE` |
| `POST /inspection-requests/{id}/cancel` | `wir:edit` | 200 | `WIR_ALREADY_DECIDED` |
| `POST /inspection-requests/{id}/resubmit` | `wir:submit` | 200 | same as submit |
| `POST /workflow/steps/{stepId}/decisions` (engine, full path `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions`) | the step's permission | 200 | `FORBIDDEN` (SoD), `MIR_MAS_MISMATCH`, `CHECKLIST_INCOMPLETE`, `STALE_VERSION`, `STEP_NOT_OPEN` |
| `GET` and `POST /inspection-requests/{id}/comment-actions`, `POST .../comment-actions/{actionId}/done` and `/accept` | `wir:view`, `wir:edit`, `wir:approve` | 200, 201 | `FORBIDDEN` (accept by the same user who marked done) |
| `POST /inspection-requests/{id}/ncrs` | `ncr:create`, `ncr:issue` | 201 | `WIR_NOT_REJECTED`, `REFERENCE_INVALID` |
| `POST /inspection-requests/{id}/blockers` | the blocker creation permission of spec 01 (CR-5, PR #79) | 201 | `REFERENCE_INVALID`, `WIR_NOT_REJECTED`. Calls `Blockers.raise` and stores the link |
| `GET` and `POST /authority-inspections`, `PATCH .../{id}`, `POST .../{id}/result`, `POST .../{id}/actions`, `POST .../{id}/actions/{actionId}/done` and `/close` | `wir:view`, then `external_inspection` actions (interim `wir:create`, `wir:edit`) | 200, 201 | `FORBIDDEN`, `REFERENCE_INVALID`, `AUTHORITY_INSPECTION_NOT_OPEN`, `AUTHORITY_ACTION_NOT_OPEN`, `AUTHORITY_REPORT_REQUIRED` |
| `GET` and `POST /external-inspection-records`, `PATCH .../{id}` | `wir:view`, `wir:create`, `wir:edit` (interim, section 9.3) | 200, 201 | `FORBIDDEN` (a subcontractor recording an authority record), `REFERENCE_INVALID` |
| `GET /ncrs`, `GET /ncrs/{id}`, `POST /ncrs`, `PATCH /ncrs/{id}` | `ncr:view`, `ncr:create`, `ncr:edit` | 200, 201 | `STALE_VERSION`, `NCR_NOT_OPEN` |
| `POST /ncrs/{id}/issue`, `/void`, `/acknowledge`, `/response` (RCA and CAPA), `/rectified`, `/effectiveness` | `ncr:issue`, `ncr:respond`, `ncr:verify` | 200 | `NCR_RCA_INCOMPLETE`, `NCR_NOT_DRAFT`, `NCR_NOT_ISSUED`, `NCR_NOT_ACKNOWLEDGED`, `NCR_NOT_ACCEPTED`, `NCR_NOT_CLOSED`, `FORBIDDEN` |
| `POST /ncrs/{id}/close` | `ncr:close` | 200 | `NCR_REINSPECTION_REQUIRED`, `NCR_BACKCHARGE_DECISION_REQUIRED` (422, G-24), `FORBIDDEN` (SoD) |
| `PUT /ncrs/{id}/no-contract-decision` | `ncr:decide_cost` | 200 | Only for an NCR against a subcontractor with no subcontract on file (G-24). Body `noContractBasis` (`rework_at_own_cost`, `accepted_as_is`, `rejected`) and `decisionReason` only. The response carries `rowVersion` and an ETag, and the client sends the ETag in `If-Match` (R2). Errors: `428 PRECONDITION_REQUIRED`, `409 STALE_VERSION`, `NCR_NOT_OPEN` (422), `NCR_NOT_SUBCONTRACTOR` (422, the responsible organisation is not a subcontractor), `NCR_HAS_CONTRACT` (422, a subcontract resolves, so the cost route applies), `NCR_APPOINTER_UNKNOWN` (422, no `appointed_by`), `MONEY_IN_TEXT` (422), `NOT_FOUND`, `FORBIDDEN` (403: not a user of the appointer, the back-charged party, or the NCR's raiser), `VALIDATION_FAILED` (400). Built in S5b (R1) |
| `PUT /ncrs/{id}/cost` and `GET /ncrs/{id}/cost` | `GET`: `ncr:view_cost`. `PUT`: `ncr:decide_cost` | 200 | The responses carry `rowVersion` and an ETag, and the client sends the ETag in `If-Match` (R2). `NOT_FOUND` for a caller outside the contracting chain (never `403`, the amount's existence is hidden). The body is `backchargeDecision`, `noBackchargeBasis`, `decisionReason`, `estimatedCostMinor` and `currency` only: **no `contractId`**, the contract is resolved server-side from the responsible organisation, and the body carries **no record id**, so `REFERENCE_INVALID` cannot occur. `PUT` also: `STALE_VERSION` (409), `PRECONDITION_REQUIRED` (428, `If-Match` missing), `NCR_NOT_OPEN` (422, the NCR is closed or void), `NCR_HAS_NO_CONTRACT` (422, no contract resolves), `FORBIDDEN` (403, the caller is the back-charged party or the NCR's raiser), `VALIDATION_FAILED` (400, including an unknown currency code, a `none_required` without `noBackchargeBasis`, and an `estimated` without an estimate). Built in S5b (R1) |
| `GET /snag-lists`, `POST /snag-lists`, `GET /snag-lists/{id}/burndown` | `snag:view`, `snag:create` | 200, 201 | `VALIDATION_FAILED` |
| `GET /snags`, `GET /snags/{id}`, `POST /snags`, `PATCH /snags/{id}` | `snag:view`, `snag:create`, `snag:edit` | 200, 201 | `SNAG_NOT_EDITABLE`, `REFERENCE_INVALID`, `STALE_VERSION` |
| `POST /snags/{id}/assign`, `/rectify`, `/verify`, `/accept`, `/waive` | `snag:assign`, `snag:fix`, `snag:verify`, `snag:close` | 200 | `SNAG_RECTIFICATION_PHOTO_REQUIRED`, `SNAG_NOT_OPEN`, `SNAG_NOT_ASSIGNED`, `SNAG_NOT_RECTIFIED`, `SNAG_NOT_VERIFIED`, `FORBIDDEN` |
| `GET /snags/pins?drawingId=` | `snag:view`, `drawing_pin:view` | 200 | `NOT_FOUND` |
| `GET` and `PUT /attachments/{linkId}/annotations` | `attachment:view` and `attachment:add` | 200 | `STALE_VERSION` |

The snag transitions `/rectify`, `/verify` and `/accept` are thin module routes that call the engine port on the module's side for `04.snag`. Where an engine decision endpoint is the contract (WIR and MIR results, NCR accept, NCR close), the client gets the `openStepId` from the record, so there is one way to decide.

### 5.3 Problem codes added to `packages/contracts`

All are `422` with the code as the top-level `code`, per R3 and `docs/api/conventions.md` §6.2 (one specific code per rule, never a generic state code). Each is added to `PROBLEM_CODES` with an English and an Arabic title and a test. Extension members are `camelCase`.

| Code | Meaning |
| --- | --- |
| `INSPECTION_NOT_EDITABLE` | An edit to a WIR or MIR that is not in `Draft` or `Returned` and has **no result** (for example `Submitted` or `Scheduled`). **Precedence:** once the attempt has a result, `WIR_ALREADY_DECIDED` wins |
| `INSPECTION_NOT_BOOKABLE` | A slot action on a request that is not `Submitted` or has a confirmed slot |
| `WIR_ALREADY_DECIDED` | A cancel or an edit once the attempt has a result recorded. Wins over `INSPECTION_NOT_EDITABLE` |
| `WIR_NOT_REJECTED` | Raising an NCR or a blocker from a WIR attempt that is not `Rejected` |
| `AUTHORITY_INSPECTION_NOT_OPEN` | A change to an authority inspection that is cancelled or already has its result and report |
| `AUTHORITY_ACTION_NOT_OPEN` | Marking done or closing an authority comment action out of order |
| `NCR_HAS_NO_CONTRACT` | A cost estimate or cost decision (`PUT .../cost`) on an NCR whose responsible organisation has no contract. For a subcontractor the caller uses `PUT .../no-contract-decision` |
| `NCR_HAS_CONTRACT` | `PUT .../no-contract-decision` on an NCR whose responsible organisation has a contract |
| `NCR_NOT_SUBCONTRACTOR` | `PUT .../no-contract-decision` on an NCR whose responsible organisation is not a subcontractor (a supplier, the main contractor) |
| `NCR_APPOINTER_UNKNOWN` | `PUT .../no-contract-decision` on an NCR whose subcontractor has no appointing organisation (`appointed_by`). The NCR stays `pending_decision` |
| `NCR_NOT_OPEN` | A change to an NCR that is `Closed`, `EffectivenessChecked` or `Void`, including `PUT .../cost` |
| `NCR_NOT_DRAFT` | Issuing an NCR that is not a draft |
| `NCR_NOT_ISSUED` | Acknowledging or voiding an NCR that is not `Issued` |
| `NCR_NOT_ACKNOWLEDGED` | Submitting RCA and CAPA before acknowledgement |
| `NCR_NOT_ACCEPTED` | Reporting rectification before the RCA and CAPA are accepted |
| `NCR_NOT_CLOSED` | An effectiveness check on an NCR that is not `Closed` |
| `SNAG_NOT_EDITABLE` | An edit to a snag past `Assigned` |
| `SNAG_NOT_OPEN` | Assigning or waiving a snag that is not `Open` |
| `SNAG_NOT_ASSIGNED` | Rectifying a snag that is not `Assigned` |
| `SNAG_NOT_RECTIFIED` | Verifying a snag that is not `Rectified` |
| `SNAG_NOT_VERIFIED` | Accepting a snag that is not `Verified` |
| `DRAWING_REVISION_SUPERSEDED` | The WIR references a superseded revision. Extension member `currentRevisionId` (only when visible to the caller) |
| `HOLD_POINT_PREDECESSOR_UNRELEASED` | A predecessor hold point of the linked ITP point has no release |
| `OPEN_COMMENT_ACTIONS` | R-51. Extension member lists the open action ids |
| `CHECKLIST_INCOMPLETE` | R-7. `errors[]` lists item keys |
| `ITP_LINK_OR_REASON_REQUIRED` | R-52 |
| `NOTICE_PERIOD_NOT_MET` | The requested slot is inside the ITP point's notice hours |
| `SLOT_INVALID` | Past, zero length, or a confirmed slot already exists |
| `GEOTAGGED_PHOTO_REQUIRED` | R-9 |
| `MIR_MAS_MISMATCH` | R-11 |
| `NCR_RCA_INCOMPLETE` | R-16 |
| `NCR_REINSPECTION_REQUIRED` | Close without a passed re-inspection |
| `NCR_BACKCHARGE_DECISION_REQUIRED` | R-17 (G-24, R1): close while `cost_state` is `pending_decision`, that is, an NCR on a subcontractor's work with neither a decision nor an estimate recorded. Status **422**, never 409 (R3). The problem body carries no amount and no contract id |
| `SNAG_RECTIFICATION_PHOTO_REQUIRED` | R-44 |
| `AUTHORITY_REPORT_REQUIRED` | A result other than `not_held` was recorded without the uploaded report |

Existing codes reused: `NOT_FOUND` (404), `REFERENCE_INVALID` (422), `FORBIDDEN` (403), `VALIDATION_FAILED` (400), `PRECONDITION_REQUIRED` (428), `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS` (409), `IDEMPOTENCY_KEY_REUSED` (422). There is no generic `CONFLICT`, `BUSINESS_RULE_VIOLATION` or `POLICY_DENIED`.

## 6. Events

All payloads are thin: identifiers, status and small enumerations. A consumer that needs more fetches through the public read interface of the owner (ADR-0013). Events are written to the outbox in the same transaction as the state change. Quality carries no personal data and no money in any event.

### 6.1 Published

| E-id | Event | Emitted when | Payload (as in the integration map) | R1 |
| --- | --- | --- | --- | --- |
| E-27 | `wir.result_recorded.v1` | Result recorded on a WIR attempt | `wir_id`, `itp_point`, `result`, `location`, `wbs_node_id`, `drawing_revision`, `units_approved?` | Yes |
| E-28 | `hold_point.released.v1` | A hold point release row is written | `itp_point_id`, `wbs_node_id`, `released_by_party`, `released_at` | Yes |
| E-29 | `mir.result_recorded.v1` | MIR approved or rejected | per the map | No, R3 |
| E-30 | `ncr.issued.v1` | NCR moves `Draft` to `Issued` | `ncr_id`, `severity`, `responsible_party`, `source_record`, `location`, plus `causes_delay` (EV-5). No amount and no id of any CON row | Yes |
| E-31 | `ncr.closed.v1` | NCR closed | `ncr_id`, `responsible_party`, `cost_state` (a value, never an amount). No `backcharge_ref`, no amount, no CON id (R7, EV-6) | Yes |
| E-32 | `ncr.backcharge_requested.v1` | QA/QC raises the request | per the map | No, R2 |
| E-03 | `work_item.upserted.v1`, `work_item.closed.v1` | Any task opens, moves or closes (section 7.3) | per the map | Yes |
| E-36 | `snag_list.closed.v1` | A snag list closes | per the map | No, R4 |

`units_approved` on E-27 is set only when the WBS node is units-complete (spec 03 R-11). E-31 carries `cost_state` only (`pending_decision` is refused at close, so `none` or `decided`; `not_assessed` only on an NCR closed before S5b). A consumer that needs the decision or the amount (spec 06 scorecard, spec 05 back-charge in R2) fetches it through a contract-scoped read interface, which returns nothing to a caller who is not a party to the contract.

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
| P-04 `ConstraintProvider` | Provider (hold points) | Unreleased hold points. Blockers reach look-ahead through the register's own provider |
| `Blockers.raise`, `Blockers.canView` | Consumer (platform, requested in PR #79) | Raising a blocker from a failed inspection and checking it may be shown |
| `NumberingService.allocateNumber` | Consumer (platform) | Section 2.3 |
| `Contracts.forParticipant` | Consumer (spec 05 / platform contract header) | Port contract: input a participant id and the role `contractor`, output `contractId` or null. It **resolves from the WSH contract header only** (the header names its `employer` and `contractor` participants, no amount) and **never reads `contract_party` (CON)**, so the consultant's transaction never reads CON. Not an authorisation check |
| P-06 `AgendaSourceProvider` | Provider | Open NCRs, hold points due, inspections planned, snag counts, filtered to the viewer (section 7.5) |

## 7. Cross-cutting

### 7.1 Attachments (L-016, ADR-0007)

Every record takes attachments through the platform attachment link. Roles used: `checklist_photo`, `inspection_evidence`, `authority_report`, `test_certificate`, `inspection_tag`, `authority_certificate`, `ncr_evidence`, `capa_proof`, `snag_photo`, `snag_video`, `rectification_proof`. Attachments inherit the parent's visibility (spec 01 R-17), so an NCR's evidence is as hidden as the NCR. Files are unusable until scanned (R-15). Photos keep EXIF time and position and a server receipt time (ADR-0007), which are the inputs of R-9 and R-44. The original is never modified, and `evidence:view_original` governs downloading it. Annotations are the overlay in 2.8.

### 7.2 Audit (R-37)

Audit entries hold identifiers and hashes only. Quality audit actions, in addition to the engine's `workflow.*` names: `wir.created`, `wir.submitted`, `wir.slot_requested`, `wir.slot_accepted`, `wir.slot_proposed`, `wir.slot_confirmed`, `wir.returned`, `wir.result_recorded`, `wir.hold_point_released`, `wir.cancelled`, `mir.result_recorded`, `external_record.created`, `authority_inspection.recorded`, `authority_inspection.result_recorded`, `authority_inspection.action_closed`, `deviation.raised`, `ncr.drafted`, `ncr.issued`, `ncr.response_submitted`, `ncr.capa_decided`, `ncr.closed`, `ncr.cost_viewed`, `ncr.cost_changed`, `ncr.subcontractor_without_contract`, `ncr.no_contract_decision_recorded`, `ncr.no_contract_decision_superseded`, `snag.logged`, `snag.assigned`, `snag.rectified`, `snag.verified`, `snag.accepted`, `snag.waived`, `quality.sod_refused`, `quality.denied`. Every entry carries `request_id`, tenant, project, record id, state before and after, actor, `acting_for`, `row_version` and, for decisions, the signature id. A view of an NCR cost writes `ncr.cost_viewed`. Free text is never copied into audit. A failed audit write aborts the transaction.

### 7.3 My Work and notifications

Engine-sourced steps appear in My Work immediately (ADR-0014 D7). Module-sourced tasks are published through E-03 from the module's outbox.

| Record | Work items |
| --- | --- |
| WIR and MIR | Accept or propose a slot (inspector), confirm proposed slot (requester), inspect (inspector), resubmit or correct (requester), close comment actions (owner), accept comment actions (inspector) |
| NCR | Acknowledge, submit RCA and CAPA (responsible party), accept or reject (consultant), report rectified, raise re-inspection, close, effectiveness check |
| Snag | Assign (contractor), rectify (assignee), verify, accept |

Notifications are planned by the ADR-0015 planner from the outbox events above. Quality sends nothing directly and has no send call (ADR-0015: no public send API). The planner applies `canView` per recipient. In-app and email in R1, bilingual templates by recipient locale. **Delay notice (L-039):** E-30 with `causes_delay` true makes the planner notify the consultant and the client, because the time effect is WSH. The payload and the text never contain an amount. Mandatory classes (assignments, overdue) cannot be turned off. A late hold-point inspection (over 24 hours) notifies the developer's representative (spec 04 §5.2). Notification bodies carry record references and states, never narratives or cost.

### 7.4 Search fields (U-02)

Indexed through the platform search path, filtered by the same policy as the read: reference, title, description, status, severity, category, discipline, trade, location path (building, floor), responsible organisation, assigned organisation, inspector, `itp_point` reference, hold-point flag, `causesDelay`, dates. English and Arabic tokenisation. **No CON content is indexed in the WSH index** (R7): the cost, the back-charge reason and the decision never enter a snippet. A cost search, if built, uses a separate CON index whose rows carry `contract_id` and are filtered through the policy service (Amendment 4c). `search:query` results are filtered per record, so a hidden record is not even counted.

### 7.5 Progress-report inputs (spec 03)

Quality offers a read interface and the agenda provider P-06. It does not push to the report. Inputs per project, building and period, filtered to the viewer:

- WIR counts by state, turnaround from submitted to result (median and 90th percentile), rejection rate and reasons, WIRs without an ITP by discipline and subcontractor, hold points open and released.
- NCR counts by severity, status, age band, responsible organisation and root-cause category, escalations, and the delay view (NCRs with `causes_delay`, estimated delay days, affected activity), which flows up to the consultant and the client.
- Inspection results, **internal (WIR, MIR) and authority**, for the owner's dashboard (#76): counts by result, authority and type, first-time pass rate, open authority comment actions and their age, upcoming authority inspections. Authority inspections are WSH and visible to all, so these inputs carry no viewer filtering beyond the project.
- Snag counts by trade, location and priority, and the burn-down (open snags per day) from `snag_status_history`.

Cost is never part of these inputs. Registers, certificates and exports are ADR-0017 document jobs. NCR and snag registers declare `commercialScope: none` and so can never contain a CON row. A back-charge or cost report would declare `commercialScope: contract` and is itself CON. The government format for the progress report has no verified owner template yet (handover note), so the inputs are published as a neutral read model and the report profile maps them.

### 7.6 Security notes

- Server-side authorisation on every request, object-level, deny by default (Std §7). The `404 NOT_FOUND` rule hides the existence of records from other parties (threat T-02, decision D-04).
- Uploads go only through the documents module. No quality route accepts file bytes.
- Rate limits on list and search endpoints, and a cap on checklist size (200 items) and comment actions (50 per attempt). Every collection is bounded (Std §11).
- A threat-model note for the slice is required before implementation because the design touches multi-tenancy and party scope (Std §7). It covers T-02, D-05, the CON class and the SoD guards.

### 7.6a AI review hints (L-048, ADR-0008 Amendment 1)

A WIR or MIR may carry AI review hints **only through the hint port of the `ai` module** (the `reviewHints` capability of ADR-0008 Amendment 1). Quality never calls a model and stores no hint.

- **Hints are not quality data.** The `ai` module owns the derived record. Its read scope is exactly that of the source attachment, evaluated by the policy service at read time and failing closed (ADR-0008 D1). Quality adds no table, no column and no event for hints.
- **They never decide.** The result decision (`wir:approve`, `wir:reject`, `mir:approve`, `mir:reject`, and the engine decision schema) has **no field for a hint**, so a hint cannot set a WIR or MIR result, a checklist answer, a disposition or a hold-point release. Hints never set an NCR severity either.
- **They never block.** None of the submit checks (section 3.1) calls the port or reads a hint. A submission succeeds with the port down, with a hint present, and with a hint that asserts a problem. A test per slice asserts this (S2, S3).
- **Labelled and adopted by a human.** The UI shows "AI hint" on every hint. The requester sees hints on the request's attachments before submitting and the inspector sees them during the inspection (ADR-0008 D1). A person may **adopt** a hint, which copies its text into a normal comment authored by that user (a requester note, an inspector comment on a checklist item, or a comment action), with an audit entry that records AI assistance and the user, never the hint text as a decision.
- **Private until adopted (L-048).** A hint is private to the organisation that received it, meaning the uploader's organisation before submission or the reviewing organisation during review. The other party never sees it unless a person adopts it as a review comment. Quality never copies, forwards or notifies a hint, and the planner sends none (ADR-0015).
- **Coverage.** ADR-0008 Amendment 1 lists four document kinds: drawing sets, specifications, BOQs and material submittals. A WIR's checklist photos and a MIR's delivery documents are not one of them. So R1 hints on a request are limited to the kinds the amendment covers (for example the drawing extract or the approved material submittal attached to it), and anything wider is request EV-8.
- **Contract scope.** A hint on a CON source (none exists on a WIR) follows the CON rules of ADR-0008 D1. Quality attaches no CON record to a hint.

### 7.7 Frontend and accessibility (R1, mobile-friendly web)

Phone-first responsive screens in `apps/web/src/features/quality/`: inspector queue (list and floor-plan view), WIR form with checklist, slot booking sheet, NCR register and detail with timeline, snag floor-plan view, snag form, trade worklist, verification list. Targets of at least 44 px for gloves, a high-contrast theme for sunlight, camera capture, full RTL layout, every string in the i18n catalogue in English and Arabic (a missing Arabic key fails the locale parity test, spec 01 R-32). Loading, empty and error states with a retry on every view. A route-level code-split chunk per feature, inside the 200 KB route budget. Keyboard operable, with an automated axe check in end-to-end tests. Offline capture is not in R1.

## 8. Slice plan

Each slice is one PR under about 400 changed non-generated lines where possible, merged on green after an independent review with mutation checks. Migration file names are given by the generator in order of merge; the labels below are descriptive. Every migration is forward-only, indexed and constrained, with a rollback note (drop the new tables, or restore the pre-migration backup), and is tested on a copy with realistic data volume.

Dependencies on other slices (from the handover recommendation): tenancy core, audit log, project structure (WBS and locations), policy service, the outbox (ADR-0013), the approval engine (ADR-0014), the notification planner (ADR-0015), document jobs (ADR-0017), the `Blockers` port, `NumberingService`, the contract header and `contract_party` (needed by S5), the documents pipeline (attachments), and spec 02 drawings and pins. A slice that needs one that has not landed is built against its port with a fake and flagged.

| Slice | Content | Migration | Tests (all new behaviour first) |
| --- | --- | --- | --- |
| S1 Foundation | Module skeleton, the registry entries for every table (class WSH, and CON for `ncr_costs`), the shared `visibleInspections` predicate, problem codes in `packages/contracts`, calls to `NumberingService.allocateNumber` behind a port with a fake | `quality_foundation` (empty tables are added by the slices that need them) | Unit: the visibility predicate against the party matrix. Integration: two-tenant isolation. The generated route-by-route policy test. Blocked until `NumberingService` exists (T-8) |
| S2 WIR core | `inspection_requests`, `inspection_attempts`, `inspection_checklist_items`, `inspection_slots`, draft, edit, submit checks, booking flow, cancel, queue and detail reads | `quality_inspections_core` | Unit: submit checks R-5, R-7, R-9, R-51, R-52, notice hours (pure functions). Submit succeeds with the hint port down and with a hint present. Integration: booking race (two accepts), partial unique index, list query counts and `EXPLAIN` evidence. Isolation: subcontractor of another package gets `404` |
| S3 WIR result | Engine registration `04.wir_inspection`, state handler, `hold_point_releases`, `wir_comment_actions`, return, reject, E-27, E-28, work items, SoD | `quality_inspections_results` | Property tests: SoD for every actor pair, with delegation. A hint on the request never changes the decision, and the decision schema has no hint field. Mutation check: removing the `actor_not` constraint, the domain guard or the `CHECK` each fails a test. Hold-point release by the wrong party class. R-51 block and unblock. Outbox written in the same transaction (kill after commit, replay) |
| S4 MIR and external records | `mir_details`, MAS check, MIR registration, `external_inspection_records`, record-only certificates, `authority_inspections` and `authority_inspection_actions` (host records, report upload, comment actions, re-inspection chain), authority certificates by the contractor side only | `quality_material_external` | Unit: MAS mismatch. Policy: a consultant or developer user cannot create an authority record, every project member can read one, a user of another project gets `404`, a result without a report is refused, a re-inspection chain resolves to its root. Integration: attachment roles. E-29 not emitted |
| S5 NCR and CAPA | `ncrs` (WSH, time effect, `cost_state` and `has_cost`, `not_assessed` until S5b), `ncr_responses`, `ncr_capas`, `inspection_blocker_links`, registrations `04.ncr_capa` and `04.ncr_close`, E-30, E-31, escalation, delay notice, `is_unapproved_deviation` and `ncr_deviation_links` through the `DeviationRegister` port (fake until it exists) | `quality_ncr` | Drift test for `cost_state`. Every NCR is `not_assessed`. **R-17 and AC-10 are not met in S5 alone**, they are met from S5b, which is an R1 slice and ships in the same release. |
| S5b NCR cost capture (**R1**, right after S5, needs the contract header and `contract_party`) | `ncr_costs` (CON, `contract_id`, `contract_isolation` policy), the cost routes, `cost_state` resolution at issue (`pending_decision` or `none`, from the responsible organisation's contract), lazy creation of the cost row by the contract-party user, `decided`, the backfill job | `quality_ncr_costs` | **AC-NC-1 to AC-NC-16 (section 3.3a), AC-10 and R-17:** a consultant-raised NCR against a subcontractor becomes `pending_decision` at issue, and close is refused with `NCR_BACKCHARGE_DECISION_REQUIRED` until the employer-side recorder records the decision (the main contractor's QA/QC manager for a subcontract, the developer's representative for the main contract), and a test proves the back-charged party's own user is refused with `403 FORBIDDEN`; the consultant's transaction never inserts a CON row; the backfill leaves a pre-S5b closed NCR `not_assessed`. The registry lists `ncr_cost_deciders` as WSH. **Cost isolation by actor:** the consultant reads zero `ncr_costs` rows and gets `404` on the cost route, even with a forged permission (database-level test); a developer who is `employer` on the main contract and is responsible-party NCR against the main contractor **sees** the cost; a developer on a subcontract it is not party to does not; the subcontractor sees its own contract's cost. Fitness: no `*_minor` or `currency` column on `ncrs`, `cost_state` cannot drift from `ncr_costs` (**the one exception:** `cost_state = decided` with `no_contract_basis` NOT NULL has no `ncr_costs` row, and `no_contract_basis` is NOT NULL only then, backed by the table `CHECK`s of section 2.6), no `SECURITY DEFINER` function, `contract_id` on `ncr_costs`, policy in both `USING` and `WITH CHECK`. SoD close: raiser, CAPA proposer and every user in the decider history (AC-NC-16). R-16, R-17 with a consultant closer. Re-inspection loop. `STALE_VERSION` through `If-Match` |
| S6 Snag core | `snag_lists`, `snags`, `snag_status_history`, pin integration through `DrawingPins`, assignment, registration `04.snag`, subcontractor trade scoping | `quality_snags` | AC-27 (pin survives a new revision, tested against the spec 02 fake and then the real interface), AC-28, AC-30. Query-count test on the floor-plan list (no N+1) |
| S7 Snag evidence and reports | R-44 rule, annotation overlay (in `documents` if absent), verify and accept, waive, burn-down read model, report inputs, search indexing (no CON content in the WSH index), P-06 provider, register jobs with `commercialScope: none` | `quality_snag_evidence` (and documents annotation table) | AC-29, annotation survives a re-render without touching the original (hash unchanged), burn-down correctness from history, search never returns a hidden record or a cost, an NCR register export contains no CON row |
| W1 to W3 Web | Inspector queue and WIR screens; NCR screens; snag screens (floor plan, form, worklists) | none | Component tests, axe, keyboard pass, RTL and locale parity, one end-to-end journey per slice (request, inspect, raise NCR, snag round trip) |

Test discipline for every slice: injected clock and ids, deterministic data, no sleeps (Std §6). Coverage at or above 80% on the domain and application layers. Integration tests run in CI (in a cloud container, Docker runs only when started by hand).

## 9. Open questions, catalogue requests and event requests

### 9.1 Questions for the owner (business)

| # | Question |
| --- | --- |
| B-1 | Visibility of inspections: this design lets involved parties and their managers see bookings, and lets the client side (project director, developer representative) see status, result and the confirmed time but not proposals (section 2.2). Is that right, or should the client side not see inspections at all? |
| B-3 | NCR cost is contract-scoped (PR #62). The NCR shows `cost_state`. Should the consultant also see that a cost estimate exists, or only that a time effect exists? The design shows `cost_state` to everyone who sees the NCR |

### 9.2 Questions for the leader (technical)

| # | Question |
| --- | --- |
| T-1 | Who designs the ITP (templates, points, activation, hold-point definition)? This design needs the contract in section 4.3 and cannot build slices S2 and S3 without `itp_points`. Recommendation: a sibling design `04-itp` before S2 |
| T-3 | `Cancelled` is added to the WIR state machine. Confirm, or ban cancellation after submit |
| T-4 | ADR-0014 needs a system-initiated close with a reason (NCR raised from a rejected WIR, waived snag, cancelled WIR), and a way to start a cycle at a named stage (NCR rounds). Without them quality leaves instances open |
| T-5 | ADR-0014 D2 says `409 SEGREGATION_OF_DUTIES` and D6 says `403 POLICY_DENIED`. Under R3 and spec 01 R-54 the right answer is `403 FORBIDDEN`, and there is no `POLICY_DENIED`. ADR-0014 needs aligning before the engine is built |
| T-6 | The brief says an NCR close needs a different user from "its raiser" and spec 01 R-54 says "the person who raised the CAPA". This design enforces both. Confirm, and say whether a user who only acknowledged the NCR is also excluded |
| T-7 | Forms builder (U-07 basic): this design needs it only for template definitions. Confirm it can version templates and supply `text_en` and `text_ar` (spec 04 §13.2 item 1) |
| T-8 | `NumberingService.allocateNumber` is still a request in PR #79 (D-5). S1 is blocked until it exists. Confirm that, rather than a local sequence table. The same applies to `Contracts.forParticipant`, which must be header-only (T-10) |
| T-9 | A read interface from spec 02: `DrawingPins.listForRecords(recordRefs[])` returning current position, revision and `needs_review`, batched. Without it the floor-plan view cannot avoid N+1 calls |
| T-10 | `Contracts.forParticipant` resolves from the WSH contract header only and never reads `contract_party`, so the contract header must carry its two contracting participant ids (no amounts). Please confirm that header shape. The close check reads the tri-state WSH column `cost_state`, not the CON row, because a consultant closer is not a contract party and could never read the row (section 2.6). This differs from the review wording. Confirm. Also: R1 needs the contract header and `contract_party` (Amendment 4) before S5b, although spec 05 contracts are R2. Which slice provides them in R1? S5 no longer depends on it (cost capture is deferred and `cost_state` stays `none`). |
| T-12 | **Ruled by the leader on #139.** An NCR against a subcontractor with no subcontract on file does not close freely. It needs a recorded decision (rework, accept as is or reject), or `422 NCR_BACKCHARGE_DECISION_REQUIRED` (AC-NC-14). Closed question |
| T-11 | Who owns `DeviationRegister.raise` and its payload? L-045 gives it to a new variations and deviations design session. Quality needs only the call, the returned id and a thin read, and sends no money. Confirm that and the port name |

### 9.3 Catalogue requests (resource, action; nothing here is used as a permission until added)

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

The catalogue check treats a backticked `resource:action` as a used name, so each request is written as a resource and an action.

| # | Resource and action | Why | Interim use |
| --- | --- | --- | --- |
| A | resource `wir_comment_action`, action `close` | Closing and accepting comment actions (spec 04 §13.2 item 8 already requests it) | `wir:edit` to mark done, `wir:approve` to accept |
| C | resource `external_inspection`, actions `view`, `create`, `edit` | Authority inspections are recorded by the hosting contractor-side party whose scope is inspected, authority certificates only by the main contractor, never by consultant or developer (L-040, L-045), and every project member views inspections. Reusing `wir:create` would let the wrong ceilings hold it | `wir:view`, `wir:create`, `wir:edit` with an ABAC check on the main-contractor party |
| D | resource `attachment`, action `annotate` | Annotation overlay is not an attachment add (section 2.8) | `attachment:add` |
| E | Ceiling change: add `snag:verify` to the contractor party ceiling and the QA/QC templates | Spec 04 §5.7 has the contractor QA/QC verify, but spec 01 §3.4.1 gives the contractor `snag:fix` and `snag:close`, not `snag:verify` | None. Verification by the contractor cannot be built until this lands |
| F | Ceiling change: contractor QA/QC manager and engineer get `ncr:accept_capa` and `ncr:close` when the contractor is the issuer | Spec 04 §5.3 says the issuer accepts and closes, and the contractor issuer holds neither today | Consultant accepts and closes all NCRs |
| H | **Superseded by I.** The developer class no longer needs `ncr:edit` to record the back-charge decision | Recording the decision now needs `ncr:decide_cost` (I) | None |
| I | resource `ncr`, action `decide_cost` (new). Held by the contractor QA/QC manager and engineer, and by the developer representative, never by the consultant class or the subcontractor class. Scoped by A2 and by the contract's `employer` role (contract path) or the subcontractor's appointer (no-contract path) | It records the back-charge decision or estimate (R-17, G-24) and carries the separation-of-duties rules: the decider is not the raiser and the closer is not the decider. Leader ruling on #139. The P-CAT worker lands it | None. Recording a decision waits for this |
| G | Ceiling change: remove `ncr:view_cost` from the **consultant class and the Resident engineer role only** | PR #62 (Amendment 4b). The developer and contractor classes keep `ncr:view_cost`, scoped by the contract | The CON policy already hides the row from the consultant in the database |

The earlier blocker permission request is dropped: they are spec 01's (CR-5 in PR #79). New identifiers: template keys `04.ncr_close` and `04.authority_action` (overdue escalation of authority comment actions) (integration map §2, request to the leader). Numbering code `XIR` for external records (a proposal, to be checked for uniqueness across specs).

### 9.4 Event and port requests

| # | Request |
| --- | --- |
| EV-1 | No new events for slot changes, blockers or comment actions. They reach other modules through My Work (E-03) and the ports |
| EV-2 | A port for the progress report: `QualityReadPort` (counts, ageing and the delay view, viewer-filtered), or extend P-06 so spec 03's report profile can read quality counts. Section 7.5 lists the inputs |
| EV-3 | Blockers are registered with the register's own `ConstraintProvider` implementation (P-04), not by quality |
| EV-4 | Integration map E-29 stays R3. If spec 06 wants MIR results earlier, say so |
| EV-5 | Add the boolean `causes_delay` to the E-30 payload so the ADR-0015 planner can notify the consultant and the client (L-039). Thin, no amount |
| EV-7 | The owner's dashboard (#76) consumes inspection results. Preferred route is the read interface in EV-2. If it needs a push, request one event for a recorded result (internal or authority) with ids and result only, no new event is invented here |
| EV-8 | ADR-0008 Amendment 1 covers four document kinds. Extend `reviewHints` to the attachments of a WIR and a MIR (checklist photos, delivery notes) only if the owner wants it (L-048). Until then hints on a request cover only the kinds already listed |
| EV-9 | To the material-samples design (PR #94): a port `ApprovedSamples.get(sampleId)` readable by quality for the link in section 2.6 (reference and version, no CON data), and a note that an NCR with `source_kind = 'sample_mismatch'` links to an approved sample through a link table of the sample record's class. The consultant chooses between an NCR and a deviation |
| EV-10 | An event from the contracts module when a contract or its `contract_party` list is created or changed, thin (`contractId`, `contractKind`, `partyOrgIds`). Quality consumes it to supersede a no-contract decision on an open NCR (AC-NC-14) |
| EV-6 | Replace `backcharge_ref?` and `no_backcharge` in the E-31 payload by `cost_state` (`none`, `decided` or, for an NCR closed before S5b, `not_assessed`, R7). Consumers fetch the decision through a contract-scoped read interface |

### 9.5 R4 optional extension, pending owner question l

Only if the owner confirms defects-liability work (defects logged by the developer's or consultant's team and fixed by the contractor, DLC, final account, retention and bond return): add a defect source to NCRs and a defects-period snag list kind, each through its own expand migration, and a DLP ticket design. The unit QR, occupant reporting and any anonymous submission stay withdrawn (L-042 to L-044). Nothing in the R1 schema changes if the answer is no.

### 9.6 Unverified facts and deviations from the brief

- L-045 to L-050 are in `docs/LEDGER.md` (#86). For authority inspections only, the host is any contractor-side participant whose scope is being inspected (for example the MEP contractor for a civil defence MEP inspection), as the leader confirmed. For permits, NOCs and certificates the L-040 rule still holds: the main contractor uploads them.
- ADR-0005 Amendments 2 and 4 are read from PR #62, which is not merged. If its text changes, section 2.2 follows.
- L-040 to L-044 are now in `docs/LEDGER.md` and the citations in this design follow them. Section and line quotes were not re-checked entry by entry.
- ADR-0014 (PR #43), ADR-0015 (PR #59), ADR-0017 (PR #60), `docs/api/conventions.md` (PR #71) and the `Blockers` port (PR #79) are unmerged. Sections 4, 5 and 7 assume them as drafted, apart from T-4 and T-5.
- The contract header and `contract_party` tables, the `Contracts.forParticipant` port and `NumberingService` are assumed, not read (T-8, T-10).
- Spec 01 §3.4.1 is read from `main` at the time of writing. If a spec-edit PR changed the ceilings, requests E to G need re-checking.
- Additions to the spec: a `Cancelled` WIR state, the `XIR` code and the `04.ncr_close` key.
