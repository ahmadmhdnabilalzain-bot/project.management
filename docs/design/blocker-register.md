# Design: cross-party blocker register (platform, R1)

- **Status:** Draft, written by a worker session for the leader, in the same PR as the meetings and daily-logs design (`docs/design/03-meetings-and-daily-logs.md`). Implementers follow it slice by slice (section 10).
- **Home:** spec 01 (platform core). The blocker is a platform entity that every module uses, so it sits below `site`, `documents` and `quality` in the build order (INTEGRATION_MAP §1). The gap analysis item is U-38 (`claude/p1-l041-gap-analysis`, not yet on `main`). U-39 (responsibility matrix) has its own design, `docs/design/responsibility-matrix.md`, which supplies the routing of section 1.2.
- **Decisions it builds on:** ADR-0004, ADR-0005 and its Amendments 1, 2 and 4 (tenancy, table classes, party scope), ADR-0013 (outbox), ADR-0014 (engine, PR #43), ADR-0015 (notifications and My Work, PR #59), ADR-0016 (search, PR #63), ADR-0007 (attachments).
- **Ledger:** L-041 (cross-party blockers, role dashboards, client oversight), L-039 (site status follows the project, commercial values follow the contract), L-042 to L-044 (scope ends at handover, login and record-only parties).
- **Leader rulings applied (2026-12-07):** R1 camelCase JSON, R2 `If-Match` and `rowVersion`, R3 409 only for the concurrent-change family, R4 404 and `REFERENCE_INVALID`, R5 project routes, R6 the platform idempotency store (`docs/api/conventions.md`, PR #71), R7 no money outside CON records, R8 one shared piece per job.
- **Not covered:** the dashboard widgets themselves (the dashboards design owns them, section 6.3 lists what they read), the responsibility matrix itself (`docs/design/responsibility-matrix.md`), cost claims arising from a blocker (spec 05, CON), UI layouts.

**Two main contractors.** Participants do not record who appointed whom, so the proxy for a record-only party is the raiser when it is a main contractor, else the longest appointed. Once participants record it, the appointment decides.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. The main contractor raises, edits, confirms and closes a blocker on their behalf and names the subcontractor as the blocked or blocking party. Nothing is sent to the subcontractor. Where this design has a subcontractor user acting, listing or being notified, read the main contractor. This paragraph prevails over the text below.

## 1. Scope

### 1.1 In scope for R1

| Item | Source |
| --- | --- |
| One entity, `blocker`: "party A cannot do X because party B has not done Y", with a location or activity, the reason, the impact in time, the date needed, an expected clear date and a state | U-38, L-041 |
| The `Blockers` port (`raise`, `resolve`, `canView`, `listForActivity`, `summary`) used by the daily log, meetings, inspections and document-control holds | Leader ruling, R8 |
| A visibility contract with acceptance tests: the blocking and the blocked organisation see the blocker on their own dashboards and in My Work, and the client and consultant see it in project oversight | L-041 |
| An engine template for clearing, escalation along a configurable chain, notifications through the planner | ADR-0014, ADR-0015 |
| A no-price rule on free text, and a structural rule that the entity has no money | L-039, R7 |

### 1.2 Routing and deferred items

**Routing is by matrix with a manual override** (U-39, `docs/design/responsibility-matrix.md`). When a blocker is raised without `blockingOrgId`, the `raise` path asks the matrix for the holding organisation of the trade or work package and zone. If the answer is unambiguous, it pre-fills that organisation. If it is ambiguous or missing, the raise is refused with `BLOCKER_HOLDER_AMBIGUOUS` or `BLOCKER_HOLDER_UNRESOLVED`. A raiser who names `blockingOrgId` is always obeyed, and the `blockingOrgId` field is the same either way. The matrix is read inside the one `raise` path, so there is no second routing path (R8). Editing a matrix row never reassigns an open blocker.

| Item | Why and when |
| --- | --- |
| Link to a `delay_event` and the evidence chain | R2, with spec 03 section 5.5. `source_ref` and the stored times already carry the facts |
| Cost or time claims from a blocker | Spec 05 (CON). The blocker holds `hasCost`, nothing else |
| Delivery and stock blockers fed by the delivery log | Spec 06, R3. `reasonCategory = material` exists, and a person can raise it by hand |
| Chat conversion | ADR-0020 owns the message side. A message can be converted into a blocker through the normal create route |

## 2. Data model

### 2.1 Conventions

Plain plural `snake_case` tables, the common envelope of spec 01 §4.1 (`id`, `tenant_id`, `project_id`, `owner_org_id`, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version`, `deleted_at`), `timestamptz` for instants, `date` for Asia/Dubai calendar dates, `text` with `CHECK` for enums. Every unique index and foreign key starts with `tenant_id` and `project_id`. `ENABLE` and `FORCE ROW LEVEL SECURITY` with the canonical tenant predicate. Migration `NNNN_platform_blockers.sql`, forward-only, with a restore note. The code lives in `apps/api/src/modules/platform/blockers/` and follows Standards §2. JSON uses camelCase, columns use snake_case.

### 2.2 `blockers` (class WSH)

A blocker is **site status** (L-039): who is stopped, by whom, where, since when and until when. It holds time and impact only. There is no money column and no id of a CON record (R7). The fitness test that fails a WSH table with a money column applies (Amendment 4 section 4b).

| Column | Type | Notes |
| --- | --- | --- |
| `ref` | text | `BLK-<project>-<seq>`, from `NumberingService.allocateNumber` (R8). Allocated at raise. Never reused. Unique `(tenant_id, project_id, ref)` |
| `owner_org_id` | uuid | The raising organisation (the envelope column) |
| `blocked_org_id` | uuid | The organisation that cannot proceed |
| `blocking_org_id` | uuid | The responsible organisation. CHECK `blocked_org_id <> blocking_org_id` |
| `proxy_org_id` | uuid NULL | Required when the blocking organisation is a record-only party (an authority, a lab, a master developer, L-040, L-042 to L-044). The participant that maintains that party's records (the main contractor) acts for it. NOT NULL then, enforced by the application from `ParticipantDirectory`, and by a CHECK that `proxy_org_id <> blocking_org_id` |
| `reason_category` | text | CHECK in `preceding_work`, `information_missing`, `approval_pending`, `inspection_pending`, `permit_or_noc`, `material`, `manpower_or_equipment`, `third_party`, `safety_hold`, `other`. No link is intended between `reason_category = 'permit_or_noc'` and `cause_class = 'authority'`: a permit that the contractor failed to apply for is caused by the contractor, and the class follows the blocking participant, not the reason |
| `cause_class` | text | Who caused the delay (L-045, canonical set ruled by the leader). CHECK in `owner`, `consultant`, `main_contractor`, `mep_contractor`, `subcontractor`, `supplier`, `authority`, `neutral`, `unknown`. `owner` covers the owner and the developer, which are one party type. A **blocker** takes it from the blocking participant's party type (the mapping in section 2.2a). `neutral` is never a blocker's class: a blocker always has a blocking organisation (CHECK `cause_class <> 'neutral'`). It is **evidence of cause only**: it never decides who is entitled to time or money. That is decided in the EOT record, never by the blocker |
| `cause_authority_kind` | text NULL | Required when `cause_class = 'authority'` and NULL otherwise (CHECK). CHECK in `municipality`, `civil_defence`, `utility`, `telecom`, `planning_or_free_zone`, `roads_transport`, `security_regulator`, `land_department` (the authority kinds of PARTIES and the lifecycle research, for example a municipality, civil defence or a utility such as DEWA). Derived from the authority participant's `authority_kind` at raise |
| `neutral_cause` | text NULL | NULL unless `cause_class = 'neutral'`, then required (CHECK): `weather`, `force_majeure`, `other`. Present on the column set so a blocker and a delay record share one definition. It is always NULL on a blocker |
| `title_en`, `title_ar` | text | S0, at least one non-blank. Used in work items and notifications |
| `description`, `lang` | text | Free text under the no-price rule (section 2.4) |
| `location_id` | uuid NULL | An `lbs` node |
| `wbs_node_id` | uuid NULL | The affected activity (WBS node of type `activity`) |
| `schedule_activity_id` | uuid NULL | R2, no foreign key |
| | | CHECK `location_id IS NOT NULL OR wbs_node_id IS NOT NULL` |
| `impact_level` | text | `low`, `medium`, `high`, `stopped` |
| `crew_idle_count` | integer NULL | Time impact only |
| `estimated_delay_days` | numeric(4,1) NULL | Time impact only |
| `needed_by` | date | The date the blocked party needs it cleared |
| `expected_clear_date` | date NULL | Set by the blocking organisation |
| `status` | text | `open`, `resolved`, `closed`, `cancelled` |
| `acknowledged_at`, `acknowledged_by` | | The blocking organisation accepted it. Not a state |
| `resolved_at`, `resolved_by`, `resolution_basis` | | `basis` is `blocking_org` or `source_cleared` |
| `closed_at`, `closed_by`, `cancel_reason` | | |
| `escalation_level` | integer | 0 until the engine escalates |
| `has_cost` | boolean | A flag only. A person who sets it is told to record the claim on a CON record in spec 05. Nothing money-related is stored here |
| `source_kind` | text | `daily_log`, `meeting`, `inspection`, `document_hold`, `dashboard`, `manual` |
| `source_ref_type`, `source_ref_id` | text, uuid NULL | The originating record, for traceability. `source_ref_type` is an **allow-list** of non-CON record types, enforced by a CHECK and by the Zod schema: `dsr_section`, `minutes_item`, `meeting_action`, `inspection_request`, `submittal`, `rfi`, `permit`, `drawing_revision`, `hold_point`, `snag`. A CON record type (variation, IPC, EOT claim, subcontract, contract notice, BOQ item) is never on it. The list is one constant in `packages/contracts`, and a fitness test fails the build if any record type that the registry classes as CON appears on it (R7: no CON ids in WSH rows). Test: every CON type is refused with `VALIDATION_FAILED`, and every allow-listed type is accepted |
| `client_id` | uuid NULL | The offline replay id (`(tenant_id, client_id)` unique, conventions section 4.5) |
| `workflow_instance_id` | uuid NULL | Plain id, never a foreign key into engine tables |

Indexes: `(tenant_id, project_id, cause_class, status)`, `(tenant_id, project_id, blocked_org_id, status)`, `(tenant_id, project_id, blocking_org_id, status)`, `(tenant_id, project_id, proxy_org_id, status)` where the proxy is set, `(tenant_id, project_id, location_id)`, `(tenant_id, project_id, wbs_node_id)`, `(tenant_id, project_id, needed_by) WHERE status = 'open'`. A partial unique index makes a source raise convergent:

```sql
CREATE UNIQUE INDEX blockers_open_source_uq
  ON blockers (tenant_id, project_id, source_kind, source_ref_type, source_ref_id, owner_org_id, blocked_org_id, blocking_org_id)
  WHERE source_ref_id IS NOT NULL AND status IN ('open', 'resolved') AND deleted_at IS NULL;
```

Soft delete only for a never-raised draft, which does not exist (a blocker is created raised), so `deleted_at` is not used and a trigger blocks `DELETE` for all roles.

### 2.2a Cause class and the owner's delay view (L-045)

Each blocker and each delay record (the daily-log hindrance, design 03 section 2.4) carries a cause class, so the owner's dashboard shows who caused each delay. The canonical set is `owner`, `consultant`, `main_contractor`, `mep_contractor`, `subcontractor`, `supplier`, `authority`, `neutral`, `unknown`. A `neutral` cause carries `neutral_cause` = `weather`, `force_majeure` or `other`. There is no `mixed` value: concurrent causes are separate rows with overlapping times, and a total by cause class is never summed across classes. Rules:

1. The class is data about the cause. A delay whose cause is `authority` or `neutral` blames no participant and gives nobody a right to time or money. Whether a delay entitles anyone to time is decided in the EOT record (the variations and EOT design, R1), never by the blocker or the hindrance.
2. For a blocker the class is derived at raise from the blocking participant's party type (mapping below, held as one constant in `packages/contracts`). A user may correct it with `blocker:edit` on the blocked side while the blocker is open, with a note (an audited update). It is not free text and cannot become `neutral`.
3. `neutral` appears on delay records that have no blocking organisation, which are the weather and force-majeure hindrances of the daily log. A blocker always has a blocking organisation, so its class is never `neutral`, and a weather stoppage is never raised as a blocker.

| Blocking participant type | `cause_class` |
| --- | --- |
| `developer`, `pmc`, `cost_consultant` (the owner side; PMC and PQS (`cost_consultant`) map to `owner`, leader-confirmed) | `owner` |
| `lead_consultant`, `mep_consultant` (consultant class, consultancy tier, appointed directly by the owner, party catalogue on `main`), `design_subconsultant`, `supervision_consultant` | `consultant` |
| `main_contractor`, `enabling_contractor` | `main_contractor` |
| the MEP contractor type (a contractor the owner appoints directly for the MEP package) | `mep_contractor` |
| `nominated_subcontractor`, `domestic_subcontractor` | `subcontractor` |
| `supplier`, `manpower_agency` | `supplier` |
| `authority` (any kind) | `authority`, with `cause_authority_kind` from its `authority_kind` |
| any other record-only party (laboratory, TPI agency, insurer, bank, master developer) | `unknown`, until a user corrects it |

The owner's view reads `Blockers.summary` (`byCauseClass`, filterable by `neutralCause`) for blockers and `SiteReportInputs.hindrances` (`byCauseClass`) for daily-log delays. Both are viewer scoped.

### 2.2b Subject class: WSH and GRT blockers (R9)

The base table `blockers` holds blockers whose **subject** (the record in `source_ref_type`) is WSH. A blocker whose subject is a GRT record lives in the sibling table `grt_blockers`, with the same columns, class GRT (`record_type = 'blocker'`), and a restrictive policy that carries the subject's grant policy. Each allow-listed source type declares its class once, in the registry that the fitness test reads:

| `source_ref_type` | Subject class | Blocker table |
| --- | --- | --- |
| `dsr_section` | WSH | `blockers` |
| `inspection_request` | WSH | `blockers` |
| `permit` | WSH | `blockers` |
| `hold_point` | WSH | `blockers` |
| `snag` | WSH | `blockers` |
| `submittal` | GRT | `grt_blockers` |
| `rfi` | GRT | `grt_blockers` |
| `drawing_revision` | GRT | `grt_blockers` |
| `minutes_item` | GRT | `grt_blockers` |
| `meeting_action` | GRT | `grt_blockers` |

The classes come from the designs that own the subjects (documents: submittal, RFI and drawing revision GRT, permit WSH; quality: inspection request, hold point and snag WSH; meetings: minutes item and action GRT). A source type with a different class in its owning design must change this table in the same PR.

**Who can read a GRT blocker (leader ruling).** A `grt_blockers` row is readable by the subject's current grantees plus the blocked, blocking, proxy and oversight organisations. It shows the blocker's own fields only: the title, the status, the dates and the parties. Opening the subject itself still needs a grant on the subject, and returns `404 NOT_FOUND` otherwise. The event `record_party_grant.changed.v1` (EV-G, ids only, emitted by the grant service) is accepted, so the blocker's reader set follows the subject's grants.

**How a GRT blocker is protected.** The raiser must hold a grant on the subject, so a subject that the caller cannot see is `422 REFERENCE_INVALID`. At raise the Blockers service writes grants on the blocker through `grantRecordParty`: `copy` to every organisation that holds a grant on the subject, and `addressee` and `copy` to the blocked, blocking and proxy organisations and to the oversight organisations of section 3 (they receive the blocker's S0 title and fields, never the subject's content, which stays under the subject's own policy). A later change to the subject's grants reaches the blocker through a consumer of the tenancy grant-change event (event request in section 11.3). The sibling `grt_blocker_updates` is a family child.

**Reads.** All reads, lists, counts, search hydration and the port go through the view `blockers_all`, a `security_invoker` `UNION ALL` of `blockers` and `grt_blockers`, so each branch applies its own policies as the caller. Writes go to the table that the registry names for the source type. A convergent raise, the unique index and every acceptance test run against both branches. **Consumers of blocker events** (the planner for notifications, search hydration, the dashboards and My Work) read through `blockers_all` and the `Blockers` port, never the base tables `blockers` and `grt_blockers`, so a GRT blocker is always read under its own policies. A fitness test fails the build if a consumer module references either base table.

**Fitness tests.** (1) Every allow-listed source type has a declared class, and the build fails if one does not. (2) The declared class equals the class that the registry records for the subject's table, so a type that moves from WSH to GRT fails until this table changes. (3) A raise for a WSH subject writes only `blockers`, and one for a GRT subject writes only `grt_blockers`, with the grants above. (4) The view `blockers_all` is `security_invoker` (a test reads it as an organisation that holds no grant and gets no `grt_blockers` row).

### 2.3 `blocker_updates` (WSH, append-only)

`blocker_id`, `kind` (`raised`, `acknowledged`, `redated`, `reassigned`, `note`, `escalated`, `resolved`, `closed`, `reopened`, `cancelled`), `note`, `lang`, `status_before`, `status_after`, `clear_date_before`, `clear_date_after`, `blocking_org_before`, `blocking_org_after`, `by_user_id`, `at`. A trigger blocks `UPDATE` and `DELETE`. It is the history that the delay evidence chain reads in R2. Attachments (photos, a drawing mark-up) go on the blocker and on updates through the platform `attachment_link` (L-016). Links to an RFI, a hold point, an inspection request or a minutes item use the platform `record_link`, in both directions.

### 2.4 The no-price rule

A blocker's text cannot hold a price, because a price is commercial (L-039, R7). Two layers:

1. **Structural (the control).** No money column. No id of a CON record. `has_cost` only. A CON record (a variation or an EOT claim, R1, PR #83) links to the blocker from a **CON sibling table** (R9), never through the platform `record_link`, which is WSH.
2. **Text guard (a guard rail, not a control).** The platform money guard is defined in the API conventions (PR #81, section 6.3 `MONEY_IN_TEXT` and section 7.8). This register uses it for its free-text fields, and the token rules below are the rules it must apply here, which the conventions own if they differ. The function `containsMonetaryAmount(text)` requires a **currency token** next to a number. A currency token is a code or symbol (`AED`, `Dhs`, `Dh`, `Dhs.`, `USD`, `EUR`, `$`, `درهم`, `د.إ`) or the words `dirham` and `dirhams`. The number may come before or after the token, in Western or Arabic-Indic digits, with separators and decimals, and may carry a magnitude (`k`, `K`, `m`, `million`, `thousand`) that is part of the number: `AED 50k`, `50k AED`, `Dhs. 5,000`, `5000 dirhams`, `3 million dirhams`, `د.إ ٥٠٠` all match. A bare number, a bare magnitude and a unit do not: `50k lux`, `12K`, `3 million litres`, `clause 5.000.2`, `drawing 4000-12` all pass. A match returns `422 MONEY_IN_TEXT` naming the field, and the message tells the author to put the amount on a CON record and tick `hasCost`. The tokens `Dh`, `Dhs`, `Dhs.` and `$` match on word boundaries (a token must not be part of a longer word), so "Abu Dhabi 2030", "Dhuhr prayer 5" and "Dh" inside a name never match, while "Dh 5", "5 Dhs" and "$5" do. A test table covers each token with a match and a near miss. The guard is shared: `site` (minutes items, decisions, actions, hindrances, notes, comments), `quality` and `documents` call the same function. It cannot catch a price written in words, or one with no currency token. The structural rule is the control, and the guard catches the common mistake. Tests: a table of 60 strings in English and Arabic with the matches and the passes above, and a property test that placing a currency token next to any generated number always matches while the same number with a unit never does.

A **CON record's link to a blocker** (a variation or an EOT claim that arises from it) is stored on the CON side, in a CON sibling table once the CON policy lands (R9), not in the platform `record_link`, which is WSH. The blocker never shows that such a link exists. It holds `has_cost` only, and the person who sets it is sent to the variations and EOT design (R1) to record the claim.

### 2.5 Table registry

| Table | Class | Notes |
| --- | --- | --- |
| `blockers` | WSH | Section 2.2. WSH-subject blockers |
| `grt_blockers` | GRT | Section 2.2b. GRT-subject blockers, with the same columns |
| `grt_blocker_updates` | GRT | Family child of `grt_blockers` |
| `blocker_updates` | WSH | Append-only. Updates of WSH-subject blockers |

### 2.6 A convergent raise must not reveal a hidden blocker

The convergence key is `(project, source kind, source ref, owner organisation, blocked organisation, blocking organisation)`, so a collision can only be with a blocker of the caller's own organisation for the same pair. Within that organisation, location or trade scope (A3, A4) can still hide the existing blocker from the caller. The raise therefore runs in this order, and with no difference in body, status or headers between the paths below. This design makes no claim about timing equality. A constant-time padding rule is not specified, and the caller already needs scope over the source record to reach step 3:

1. Check that the caller may see the source record. A missing or hidden source is `422 REFERENCE_INVALID`.
2. Look for an existing blocker with the key **under the caller's visibility**. If one is found, return it with `200` and `created: false`.
3. Insert. If the insert hits `blockers_open_source_uq`, the existing blocker is one the caller cannot see. The response is then the same `422 REFERENCE_INVALID` for the field `source` that step 1 returns for a hidden source, and the module logs the internal reason `BLOCKER_SOURCE_COLLISION_HIDDEN` (ids only). The caller learns nothing beyond what a hidden source already tells them, and the test compares body, status and headers only.

A test runs the three cases and asserts that the response body, status and headers of step 3 equal those of step 1 for a hidden source, and that a caller with the right scope gets `200` with the id.

## 3. Visibility contract

The database enforces tenant and project (WSH). Party scope is enforced by the policy service and a mandatory repository argument, as in design 03 section 2.2: every repository method takes `BlockerVisibility`, produced only by the policy service, and the fitness test fails the build if any code outside the repository references the `blockers` tables. This is the same accepted trade-off as the daily report family, with the same required fitness test.

| Who | Sees | Why |
| --- | --- | --- |
| The blocked organisation | Every blocker where it is `blocked_org_id` or `owner_org_id`, on its dashboard as "I am stopped", and in My Work | A2 on its own organisation |
| The blocking organisation, or its proxy | Every blocker where it is `blocking_org_id` or `proxy_org_id`, on its dashboard as "I am holding someone", and in My Work as a clearing task | A2 |
| The developer-class and consultant-class parties (client, PMC, PQS, lead and supervision consultants) | Every blocker of the project, in project oversight | Site status is visible up the chain (L-039, L-041) |
| The main contractor | Every blocker of the project | It coordinates the trades (Q-B2) |
| Any other organisation | Nothing. A get returns `404 NOT_FOUND`. Lists, counts, search and notifications omit the row | A subcontractor never sees a blocker between two others |
| A record-only party | Nothing. It never logs in. Its proxy sees and acts | L-040, L-042 to L-044 |

Location scope (A4) and trade (A3) narrow what a user sees inside an organisation exactly as for other records.

**Discipline** (leader ruling of 2026-12-22). A blocker has an optional discipline: the source record's when it has one, else chosen by the raiser from the disciplines they may act in. A blocker without a discipline concerns everyone at its location: a discipline-limited role passes the discipline check for it and is still held to its locations. One with a discipline is seen and raised only by roles of that discipline or without a limit. A role that must be limited and lists no discipline sees nothing (fails closed). The rule lives in the blocker resource alone (`blocker.visibility.ts`); `decide()` is unchanged, and the SQL filter is built from the same check.

### 3.1 Acceptance tests (required in the slice that ships the read side)

| ID | Test |
| --- | --- |
| AC-B1 | Subcontractor S1 raises a blocker against the ceiling subcontractor S2. S1's dashboard list "I am stopped" and S1's My Work contain it. S2's dashboard list "I am holding someone" and S2's My Work contain it |
| AC-B2 | The client and the consultant see the blocker in project oversight with blocking party, blocked party, location, needed-by date, impact and age, and no money field exists in the response |
| AC-B3 | Subcontractor S3, with no part in it, gets `404 NOT_FOUND` on a get. The blocker is absent from every list, count, search result, notification and export S3 can reach |
| AC-B4 | The blocking organisation is a record-only authority (a pending NOC). Its proxy sees the blocker and the clearing task. The authority has no work item and no grant |
| AC-B5 | Resolving moves the clearing task out of the blocking organisation's My Work and puts a confirm task in the raising organisation's. Confirming closes it, and both dashboards drop it |
| AC-B6 | Each free-text field the guard covers refuses an amount with `MONEY_IN_TEXT` and creates or changes no row: `title_en`, `title_ar`, `description`, the `note` of every `blocker_updates` row (acknowledge, re-date, reassign, resolve, confirm, note), `cancel_reason`, the reassign `reason` and the not-ours reason. A test per field, plus a test that `50k lux` is accepted in each |
| AC-B7 | Raising twice from the same source for the same blocking organisation returns the same blocker (convergent), under 20 parallel requests. A collision with a blocker the caller cannot see is indistinguishable from a hidden source (section 2.6) |
| AC-B8 | A user removed from the project or a participant that leaves no longer sees the blocker. Its work items close within the ADR-0015 time |
| AC-B9 | The owner's dashboard read returns the blocker's `causeClass` and, for an authority, its kind. A blocker against a record-only authority has class `authority`, and its kind comes from the participant. A blocker against an MEP contractor has class `mep_contractor`. A blocker can never carry `neutral`, and a hindrance with `neutral` needs a `neutralCause`. Two concurrent causes are two rows. No response field says that the cause entitles anyone to time or money |
| AC-B10 | The assistant (L-048) reads blockers only through `GET /blockers`, `GET /blockers/{blockerId}` and `GET /blockers/summary`, running as the asking user. A blocker the user cannot see is absent from every assistant answer, count and citation. The row caps of section 6.1 hold |

## 4. State machine and permissions

The `blocker` resource is not in the spec 01 permission catalogue. This design requests it (section 11, BR-1) using only **standard actions**, so no new verb is added: `view`, `create`, `edit`, `assign`, `close`. Until the catalogue adopts them this design is not implementable. ABAC conditions are A1 to A9 of spec 01 section 3.2. Written-out rules follow the precedent of `tbt:record_attendance` in spec 01 section 3.4.2.

```mermaid
stateDiagram-v2
    [*] --> Open: raise
    Open --> Open: acknowledge, re-date, reassign, not ours, escalate
    Open --> Resolved: blocking organisation clears, or the source clears
    Resolved --> Closed: raising organisation confirms
    Resolved --> Open: raising organisation says not cleared
    Open --> Cancelled: raiser withdraws with reason
    Closed --> [*]
    Cancelled --> [*]
```

The **blocking-side rule**, written out: the caller's `party_org_id` equals `blocking_org_id` or `proxy_org_id`, and the caller holds the string. The **blocked-side rule**: the caller's `party_org_id` equals `blocked_org_id` or `owner_org_id`. The **raising side** is the organisation that raised the blocker. It is the submitter organisation of the engine instance and the fact `raisingOrgId`, and only it decides the `confirm` step, because only the submitter organisation may resubmit the instance.

**Engine flow.** One instance of `01.blocker` has two serial steps: `clear` (the blocking side) then `confirm` (the raising side). "Not cleared" keeps the same instance: the decision `rejected` at `confirm` is followed by `resubmit` in the same transaction, which opens cycle n+1 at `clear`. Reassigning changes who must act, so it is a system withdrawal of the instance (ADR-0014 D3, reason `reassigned`) followed by a new instance linked to it (`previousInstanceId`). The new instance keeps the raiser as its submitter, whoever reassigns. A closed instance is never reopened. `escalation_level` lives on the blocker, so it survives a new cycle or a new instance, and the engine clocks restart.

| Transition | Permission and ABAC | Guards | Effects |
| --- | --- | --- | --- |
| Raise | `blocker:create` (A1, A2, A4) | Blocked organisation is the caller's own, or the caller's organisation is the main contractor, a consultant-class or a developer-class party acting for it. Both organisations are project participants. A record-only blocking organisation needs a proxy. A location or an activity. `needed_by` today or later. No-price rule. Convergent on the source index | `ref` allocated. Engine instance `01.blocker` started with facts. Grants none (WSH). Work items. Audit. Outbox |
| Acknowledge | `blocker:acknowledge` (blocking-side rule). Naming a clear date with it also needs `blocker:edit` | Status `open` | `acknowledged_at`. Update `acknowledged`. Notification to the blocked side |
| Set or change the clear date | `blocker:edit` (blocking-side rule) | Status `open`. A date later than `needed_by` raises an impact note on the dashboards (it is data, not a block) | Update `redated`. Notification to the blocked side. The progress design reads it for delay alerts |
| Edit description, impact, location | `blocker:edit` (blocked-side rule) | Status `open` | Audited by id. The no-price rule applies |
| Reassign the blocking organisation | `blocker:assign` (A1, A2, held only by roles that see every blocker of the project (section 3): the main contractor PM, the consultant resident engineer and the developer project director) | Status `open`. New organisation is a participant | System withdrawal of the instance (`reassigned`), then `start` of a new instance linked to it, with the new facts and the raiser as submitter. Update `reassigned`. Both organisations notified |
| Resolve | Engine decision `approved` at step `clear`: `blocker:acknowledge` (blocking-side rule, A6 assigned step) | Status `open` | The engine opens `confirm`. Handler sets `resolved`, `resolved_at`, basis `blocking_org`. Confirm task to the raising side |
| Resolve from the source | `Blockers.resolve` by the source module (section 5) | The source condition cleared (a hold released, an RFI answered, an inspection passed) | System withdrawal of the instance (`source_cleared`). The module sets `resolved` with basis `source_cleared` |
| Not ours | Engine decision `rejected` at step `clear` (blocking-side rule) | A reason is required | The instance waits for resubmission and the blocker stays `open`. A holder of `blocker:assign` reassigns it, or the raiser cancels it |
| Confirm cleared | Engine decision `approved` at step `confirm`: `blocker:close` (raising side) | Status `resolved`, basis `blocking_org` | The instance closes. Handler sets `closed`. Update `closed` |
| Confirm not cleared | Engine decision `rejected` at step `confirm`, then `resubmit`, in one transaction: `blocker:close` (raising side) | Status `resolved`, basis `blocking_org`. A note is required | Cycle n+1 of the same instance, back at `clear`. Status `open`, escalation level kept. Update `reopened` |
| Confirm after a source cleared | `blocker:close` (raising side). No open step: the instance closed when the source cleared | Status `resolved`, basis `source_cleared` | Cleared: the module sets `closed`, with no engine call. Not cleared: `start` of a new instance linked to the closed one, status `open`, escalation level kept |
| Cancel | `blocker:close` (blocked-side rule) | Status `open`. A reason is required | `cancelled`. System withdrawal of the instance (`cancelled`). The module audit event records the person |
| Escalate | System (engine timers) | Section 7 | `escalation_level` increments, update `escalated`, notification to the next target. Escalation never resolves anything |

A deemed outcome is never used. A resolved blocker that the raising side does not confirm in 5 working days (product default) raises a reminder and then an escalation notice to the confirmer's organisation lead. It stays `resolved` until a person decides.

## 5. The `Blockers` port

The port is a platform service. Modules call it in their own transaction (`tx`). Every call applies the caller's permission and the visibility contract. JSON examples use camelCase (R1).

| Method | Purpose | Notes |
| --- | --- | --- |
| `raise(tx, input)` | Create a blocker. Returns `{ blockerId, ref, created }` | `input`: `blockedOrgId`, `blockingOrgId?` (the matrix suggests it from `tradeId` or the activity), `tradeId?`, `reasonCategory`, `title`, `description?`, `locationId?`, `wbsNodeId?`, `neededBy`, `impactLevel`, `crewIdleCount?`, `estimatedDelayDays?`, `hasCost?`, `source: { kind, refType?, refId? }`, `clientId?`. Requires `blocker:create`. A repeat with the same source and blocking organisation returns the existing blocker with `created: false` |
| `resolve(tx, input)` | A source module reports that the condition cleared | `input`: `blockerId` or `source`, `note?`. Only a module acting for the source of that blocker may call it. Sets `resolved` with basis `source_cleared`. Never closes it |
| `canView(viewer, blockerIds)` | Batch visibility check | Returns the visible subset. Used by notifications, search hydration and My Work reads (ADR-0015 D5, ADR-0016) |
| `listForActivity(viewer, { wbsNodeId?, locationId?, statuses?, limit })` | Blockers that touch an activity or a location | Returns S0 rows: id, ref, status, blocking and blocked organisation ids, `neededBy`, `impactLevel`. The look-ahead and the agenda read it. At most 100 rows |
| `summary(viewer, { projectId, asOf, filters? })` | Counts for dashboards and the progress report | `{ open, lateAgainstNeededBy, byBlockingOrg[], byLocation[], byCauseClass[], oldestAgeDays }`, with an optional `neutralCause` filter on `byCauseClass`. Counts cover only what the viewer may see (the count query takes the same visibility argument). It is a convenience. The visibility contract in section 3 is the rule, and a dashboard that shows only counts does not meet AC-B1 to AC-B3 |

### 5.1 Sources

| Source | Raises | Clears |
| --- | --- | --- |
| Daily report (`dsr_blocker_links`, design 03) | A user in a daily-log section records a blocker met that day. A hindrance of category `access`, `information` or `third_party` offers "raise a blocker". Source kind `daily_log`, ref the section | A person clears it, or the blocking organisation resolves it. The daily log keeps only its link and the hours lost that day |
| Meeting (minutes item, action) | A user raises a blocker from a minutes item or from an action that names another party. Source kind `meeting`, ref the item key | The blocking organisation resolves it, or the linked action is done and the blocking organisation confirms |
| Inspection attempt (spec 04, PR #74 calls `Blockers.raise`) | A failed or aborted inspection because the area is not ready. Source kind `inspection`, ref the request | The re-inspection request passes, through `resolve` |
| Document-control hold (spec 02) | A required-on-site date reached with a submittal at code C or D, an unanswered critical RFI, or an expired permit. Source kind `document_hold`, ref the record | The record clears, through `resolve` |
| Dashboard | A user raises one by hand from the oversight or package dashboard. Source kind `dashboard` | A person |

## 6. API

Base path `/v1/projects/{projectId}` (R5). JSON is camelCase (R1). Errors are `application/problem+json` with `code` and `requestId`. Every route declares its permission. Lists are keyset-paged, `limit` at most 100, with allow-listed filters. Every `POST` takes `Idempotency-Key` (R6), except the raise: a blocker can be created offline, so its body's required `clientId` stands in for the header (leader ruling of 2026-12-22, PR #243). A repeat by the same user and organisation returns id and ref with `200` and `Idempotent-Replayed: true`, whether or not the caller may view the blocker. The same `clientId` with other content is `422 CLIENT_ID_REUSED` (conventions section 4.5). Every `PATCH` needs `If-Match` and answers with an `ETag` and `rowVersion` (R2). A stale `If-Match` is `409 STALE_VERSION`. A path id or a query id that scopes a read, if missing or hidden, is `404 NOT_FOUND`. A body id that is missing or hidden is `422 REFERENCE_INVALID`, and the two are indistinguishable (R4). Forbidden on a visible object is `403 FORBIDDEN`. Every other business-rule failure is `422` with its own code (R3).

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /blockers` | `blocker:view` | Filters `role` (`blocked`, `blocking`, `all`), `status`, `blockingOrgId`, `blockedOrgId`, `locationId`, `wbsNodeId`, `neededBefore`, `sourceKind`, `late`, `causeClass`, `neutralCause`. Filtered by `BlockerVisibility` |
| `POST /blockers` | `blocker:create` | Body as `raise`. `422 MONEY_IN_TEXT`, `422 REFERENCE_INVALID`, `422 BLOCKER_PROXY_REQUIRED`. A convergent repeat returns `200` with the existing record, only when the caller may view it (section 2.6) |
| `GET /blockers/{blockerId}` | `blocker:view` | `404 NOT_FOUND` if hidden |
| `PATCH /blockers/{blockerId}` | `blocker:edit` | `If-Match`. Which fields a caller may change depends on the side (section 4). `422 BLOCKER_NOT_OPEN` |
| `POST /blockers/{blockerId}:acknowledge` | `blocker:acknowledge` | Blocking-side rule |
| `POST /blockers/{blockerId}:reassign` | `blocker:assign` | Body `blockingOrgId`, `reason`. `422 BLOCKER_NOT_OPEN`. `422 BLOCKER_SOURCE_ALREADY_ASSIGNED` when the new organisation already has an open blocker for the same source (the unique index), with that blocker's id in `params` (every holder of `blocker:assign` sees every project blocker, section 3, so the id discloses nothing) |
| `POST /blockers/{blockerId}:confirm` | `blocker:close` | Body `outcome` (`cleared` or `notCleared`), `note`. Raising side (section 4). The module decides the `confirm` step, or acts alone after a source cleared. `422 BLOCKER_NOT_RESOLVED` |
| `POST /blockers/{blockerId}:cancel` | `blocker:close` | Body `reason`. `422 BLOCKER_NOT_OPEN` |
| `GET /blockers/{blockerId}/updates` | `blocker:view` | The history |
| `GET /blockers/summary` | `blocker:view` | Counts for the caller, as `summary` |
| `POST /workflow/steps/{stepId}/decisions` | The step's permission (`blocker:acknowledge`) | The clearing decision, through the engine route (ADR-0014, R5). The work item carries the `stepId`. This module adds no duplicate endpoint |

Proposed problem codes: `MONEY_IN_TEXT`, `BLOCKER_PROXY_REQUIRED`, `BLOCKER_NOT_OPEN`, `BLOCKER_NOT_RESOLVED`, `BLOCKER_SOURCE_ALREADY_ASSIGNED`. They go into the code catalogue in `packages/contracts`.

**As built in M05-2a, before the workflow engine's routes (P-ENG2).** The life cycle is direct routes, `POST .../blockers/{blockerId}/{acknowledge|resolve|confirm|reopen|escalate}`, each with `If-Match`. Every step needs `Idempotency-Key`: a repeat returns the stored answer, and the same key from another company is `422 IDEMPOTENCY_KEY_REUSED`. The raise takes the header optionally, beside `clientId`. Blockers are site records: the raise and every step are `422 STAGE_GATE_CLOSED` before construction (unless early works are marked) and remain open through handover. The blocking organisation or its proxy acknowledges and resolves (`blocker:acknowledge`), the raising organisation confirms or reopens (`blocker:close`), and the blocked side escalates by hand (`blocker:edit`). See "On the engine" below for what has changed since.

**Reads as built for the screens (M05-4b).** `GET /blockers/{blockerId}` also returns `history` (the rows of `blocker_updates`, each with the writer's company, never a person), `files` (the company that added each attachment), `companies` (the names the answer refers to) and `actions` (the steps this caller may take now; the step route decides again). `GET /blocker-directory` (`blocker:view`) returns the companies, places and activities behind the ids, with whether the caller may raise and where. A company is listed when the caller may name it (only for who may raise or hand over; a company that does not oversee the project: those with a login, and itself) or it stands on a blocker the caller sees; activities follow the same rule. Removed and record-only companies beyond that are not listed, and a raise that names a record-only one the caller could not pick is `422 REFERENCE_INVALID`. A blocker accepts files as record type `blocker` (WSH): read by whoever sees the blocker, added by whoever may raise, until the blocker is closed or cancelled. The separate `GET .../updates` route is not built. `PATCH /blockers/{blockerId}` (`If-Match`, `blocker:edit`, blocked or raising side, open only) changes the title, description, impact, idle crew, delay days and place until the holding company first acts (acknowledges, dates or clears it), and never again after that, also when a reassignment or a reopening takes the act off the row (held by the route and by the trigger `blockers_late_edit`); it writes a `note` row in the history and needs the column grant of migration `M05-4b`; nobody is notified. The list's `locationId` filter includes the places under it, and it takes a `discipline` filter.

**Changes as built (`/redate`, `/cancel`, `/reassign`).** Direct routes like the five above, open blockers only: any other status is `422 BLOCKER_NOT_OPEN`. Re-date (`blocker:edit`, blocking organisation or its proxy) sets the first or a later clear date, today or later; the date it already has is `409 CONFLICT`, like a second acknowledgement. Cancel (`blocker:close`) takes a reason and belongs to the **raising** organisation, not the whole blocked side of section 4. Reassign (`blocker:assign`, and only an organisation that sees every blocker of the project) takes a reason. The new organisation is active on the project and is not the raiser, the blocked or the present one (`422 REFERENCE_INVALID`); a record-only one gets a proxy; `cause_class` follows it; the acknowledgement and the clear date are cleared and the escalation level stays. An open blocker of the new organisation for the same source is `422 BLOCKER_SOURCE_ALREADY_ASSIGNED`, with its id when the caller may see it. `blocker.status_changed.v1` carries `change` (`redated`, `cancelled`, `reassigned`) for these three. The record grants of section 2.2b are not moved: `grt_blockers` does not exist yet, so no blocker has any.

**Counts and the activity list as built.** `GET .../blockers/summary` counts the open blockers the caller may see, narrowed by `role`, `blockingOrgId`, `blockedOrgId`, `locationId`, `discipline`, `wbsNodeId`, `sourceKind` and `causeClass`, and dated today in Dubai. The port's `summary` also takes `asOf`, which moves only lateness and age, not which blockers were open then. No `neutralCause` filter: no blocker has one. The port's `listForActivity` gives open and resolved ones unless a state is named, the most urgent first. It has no route: its readers are other modules.

**On the engine as built.** A raise starts one `01.blocker` instance (`clear`, then `confirm`); the raiser is its submitter, and the company's holders of `blocker:edit` (clear) or `blocker:close` (confirm) at the blocker's place get the step and a work item. `resolve`, `confirm` and `reopen` keep their routes and are recorded as engine decisions; `BlockerWorkflow` writes the blocker in the same transaction, also for a decision taken on the engine's own route. `reopen` is `rejected` at `confirm` followed by `resubmit`, so the engine route refuses that one decision with `409`. "Not ours" (`rejected` at `clear`) is taken on the engine route: the blocker stays open until it is reassigned or cancelled. A cancel withdraws the instance; a reassignment withdraws it and starts a linked one. A person given the role after a step opened has the step resolved again when they act. A blocker raised before this (none outside demo data) has no instance and is written directly. Choices: the same person may clear and confirm (a company that blocks itself); the clocks are 2 and 5 working days with no reminder or escalation targets yet; `escalate` stays a route of this module; the `platform.blocker_stopped` information item is not built.

**Lateness as built.** An hourly job reports each open blocker once, from the day after `needed_by` (Dubai). The blocker row does not change, so the event is its own, `blocker.late.v1`, and not a `status_changed` with a flag: two events of one type cannot share a row version in the outbox. The blocking side (`blocker:edit`) and the blocked and raising organisations (`blocker:close`) are told, class `deadline`. A reopened blocker that was already reported is not reported again.

**Notices as built in M05-2a.** One type, `platform.blocker_raised` (in-app), on `blocker.raised.v1`. It goes to the seated users of the proxy organisation, else of the blocking one, whose own roles hold `blocker:edit` at the blocker's place and discipline, read through the same seat-to-principal mapping as a request. A record-only company therefore never hears; the organisation that keeps it does. A reader's notification shows the blocker only while their seat shows it. Of the status changes, three are notified: a new date (to the blocked and raising organisations, `blocker:close`), a hand-over (to them, and to the new holder) and a withdrawal (to the blocking side). The person who made the change is not told. The former holder of a blocker is not told of the hand-over, since it no longer sees the blocker. The person who raised it is not told, and a delivery that arrives after the blocker left `open` tells nobody. A blocker on a removed location keeps its place's path, for who sees it, who may move it and who is told.

### 6.1 Assistant reads (L-048)

The assistant reads blockers **only through the read API above, running as the asking user** (their session, their permissions, their `BlockerVisibility`). It has no direct database access, no separate index and no service account that sees more.

| Read | Endpoint | Row cap |
| --- | --- | --- |
| List and search by filter | `GET /v1/projects/{projectId}/blockers` | The API maximum is 100 rows per page. The assistant profile asks for at most **50 rows per call** and follows at most 3 cursors, so **at most 150 rows per assistant turn** (product defaults, configurable by the ADR-0008 amendment) |
| One blocker | `GET /v1/projects/{projectId}/blockers/{blockerId}` | 1 row, with its updates through `GET .../updates` (50 rows per call) |
| Counts | `GET /v1/projects/{projectId}/blockers/summary` | Aggregates only, no rows |

The assistant gets S0 and S1 fields only: the same fields the user sees, with free text subject to the no-price rule (a blocker has no money to show). A hidden blocker is absent, never "hidden": the assistant cannot tell that one exists. There is no bulk export route for the assistant, and `GET /blockers` filters are the allow-listed ones. The ADR-0008 Amendment 2 author references this section for the endpoint names and caps.

## 7. Workflow (ADR-0014)

Record type `blocker`, template key `01.blocker` (INTEGRATION_MAP §2 pattern `<spec>.<record_type>`). Facts are ids, enums and flags only: `raisingOrgId`, `blockedOrgId`, `blockingOrgId`, `proxyOrgId`, `reasonCategory`, `impactLevel`, `locationId`, `wbsNodeId`.

| Step | Assignee rule | Permission | Outcomes | SLA and escalation |
| --- | --- | --- | --- | --- |
| `clear` | `role_in_participant`: the project manager and engineers of the blocking organisation (the proxy's, when a proxy is set) with an ABAC filter on `facts.locationId` (A4) | `blocker:acknowledge` | `approved` (cleared), `rejected` (not ours, reason required) | `clear` due in 2 working days (product default, configurable). `escalation`: the blocking organisation's lead, then the main contractor PM, then the consultant and the developer, with a configurable interval. `reminders` before due. Escalation never approves |
| `confirm` | `role_in_participant`: the users of the raising organisation who hold `blocker:close` | `blocker:close` | `approved` (cleared), `rejected` (not cleared, note required) | Due in 5 working days (product default). A reminder, then an escalation notice. Never deemed |

The record state handler runs inside the engine's transaction. It sets `resolved` on `approved` and writes the audit event and the outbox rows. It never calls the engine's write API: the service that handles the request makes the follow-up `resubmit` or `start` call (section 4). Lateness against `needed_by` is a separate, date-based signal: a daily job marks the blocker late when today is after `needed_by` and the blocker is open, publishes the status event, and raises the dashboard flag.

### 7.1 Work items (E-03)

| Source key | Assignee | Created | Closed |
| --- | --- | --- | --- |
| `platform.blocker_clear` | The engine's candidates in the blocking organisation (or its proxy) | Raise, reassign, not cleared | Resolved, cancelled, reassigned |
| `platform.blocker_stopped` | The raiser, and the users of the blocked organisation holding `blocker:close`. Information only: "I am stopped", with the ball in court on the blocking organisation | Raise | Resolved, cancelled |
| `platform.blocker_confirm` | The same users | Resolved | Closed, not cleared, cancelled |

Titles are S0 (`ref` and `title_en` or `title_ar`). The module implements the `WorkItemSource` port (ADR-0015 D2) so a rebuild can restore the rows. Organisation-wide fan-out is capped at 200 users, as for engine candidates.

## 8. Events, notifications, search, audit, attachments

**Events** are thin (ADR-0013 D6): ids, statuses, organisation ids, location and activity ids, dates, enums, `impactLevel`, `hasCost`. No text, no price, no CON id.

| ID | Event | Trigger | Payload | Consumers |
| --- | --- | --- | --- | --- |
| EV-B1 | `blocker.raised.v1` | Raise | `blockerId`, `projectId`, `blockedOrgId`, `blockingOrgId`, `reasonCategory`, `locationId`, `wbsNodeId`, `neededBy`, `impactLevel`, `hasCost`, `causeClass`, `causeAuthorityKind`, `neutralCause` (always null for a blocker), `sourceKind` | Progress design (delay alerts), dashboards, spec 03 agenda |
| EV-B2 | `blocker.status_changed.v1` | Any status change, a re-date, a reassignment, or becoming late | The same ids plus `status`, `expectedClearDate`, `escalationLevel`, `late`, `causeClass`, `neutralCause` | The same, spec 03 R2 delay chain |
| E-03 | `work_item.upserted.v1`, `work_item.closed.v1` | Section 7.1 | As the map | My Work |

EV-B1 and EV-B2 are not in INTEGRATION_MAP. They are requests for its next pass (section 11, EV-B). Consumed: E-02 (`workflow.sla_breached`, escalation notices and the `late` flag), E-07 (a removed participant: open blockers where it is the blocking organisation get a work item for the main contractor to reassign, those it raised stay), E-08 (project closed: read-only).

**Notifications** go only through the ADR-0015 planner. There is no direct send. Classes: a raise notifies the blocking side (`assignment`) and the consultant and client oversight users who opted in (`activity`). A re-date, a reassignment and a resolution notify the blocked side (`outcome`). A reminder, an escalation and a late flag are `deadline`. `safety_hold` raises add `safety_critical` to the safety manager if one is a project member. Notification text carries the reference and the title, never the description. A recipient who cannot view the blocker at send time is suppressed.

**Search (ADR-0016).** The `blocker` type is registered. Indexed text is S0 and S1: `ref`, `title`, `description`. Filter attributes: project, `blockedOrgId`, `blockingOrgId`, `ownerOrgId`, `proxyOrgId`, `causeClass`, `neutralCause`, `locationId`, `wbsNodeId`, `status`, `reasonCategory`, `impactLevel`, `neededBy`, `late`. The `view` policy compiles to those attributes (own organisation, or developer or consultant class, or main contractor), which the policy service declares.

The covered fields are named once, here and in AC-B6: `blockers.title_en`, `blockers.title_ar`, `blockers.description`, `blockers.cancel_reason`, `blocker_updates.note`, and the request fields `reason` (reassign), `note` (resolve, confirm) and `reason` (not ours), which are stored in `blocker_updates.note`.

**Audit** (ids, versions, status and hashes only): `blocker.raised`, `blocker.acknowledged`, `blocker.redated`, `blocker.reassigned`, `blocker.escalated`, `blocker.resolved`, `blocker.reopened`, `blocker.closed`, `blocker.cancelled`.

**Attachments** (L-016): `photo`, `evidence` and `attachment` roles on the blocker and on updates, inheriting the blocker's view permission plus `attachment:add`.

### 8.1 Dashboard and progress-report reads (for the dashboards and progress designs)

The widgets read `GET /blockers` and `GET /blockers/summary` with the caller's visibility, so every list in AC-B1 and AC-B2 comes from the same query.

| Widget (requested names, for the dashboards design) | Reads |
| --- | --- |
| "I am stopped" | `role=blocked`, status `open` or `resolved` |
| "I am holding someone" | `role=blocking`, status `open` |
| Project blockers (client, consultant, main contractor oversight) | `role=all`, with blocking and blocked organisation, location, `neededBy`, age, `late` |

The progress report section 10 (delays and hindrances) reads `summary` and `listForActivity`. Delay alerts consume EV-B2.

## 9. Observability and threats

Logs carry `requestId`, `tenantId`, project and blocker ids, never text. Metrics: `blockers_open`, `blockers_late`, `blockers_raised_total{sourceKind}`, `blockers_escalated_total`, `blockers_resolved_total{basis}`, and a lag gauge for the lateness job. A job that stops raises an alert.

| Threat | Control |
| --- | --- |
| A subcontractor reads a blocker between two other parties | `BlockerVisibility` on every repository method, generated route test, build check on table access, AC-B3 |
| An existence oracle through a duplicate raise or `clientId` | Composite unique keys with `tenant_id`. A convergent raise returns only a record the caller may see, and a hidden collision answers as a hidden source (section 2.6). `404` and `REFERENCE_INVALID` are indistinguishable between missing and hidden |
| A price in free text leaks a commercial value (L-039) | Structural rule, text guard, AC-B6 |
| A record-only party acts or logs in | It never has a login. Only its proxy acts, and the proxy is recorded and audited |
| Escalation used to force an outcome | Escalation notifies and never resolves. Only a blocking-side user or the source can resolve, and only the blocked side can close |

## 10. Slice plan

Each slice is one or more PRs under 400 changed lines of non-generated code, with the migration and tests listed.

| Slice | Scope | Tests |
| --- | --- | --- |
| B1 Table, port and reads | `blockers`, `blocker_updates`, `raise`, `canView`, list and get, `BlockerVisibility`, the no-price guard, numbering | RLS fitness (class, FORCE, composite keys, no money column), AC-B3, AC-B6, AC-B7 (20 parallel raises give one row), the 40-string guard table, query-count test |
| B2 Workflow and work items | `01.blocker` template, handler, `clear`, `confirm`, `cancel`, `reassign`, work items, `WorkItemSource` | AC-B4, AC-B5, record-only proxy, maker rules, escalation order, rebuild equals live |
| B3 Summary, listForActivity, resolve, late job | `summary`, `listForActivity`, source `resolve`, the lateness job, EV-B1, EV-B2 | Counts never exceed what the viewer can list, source resolution withdraws the instance, late flag at the date boundary in Asia/Dubai, AC-B1, AC-B2, AC-B8 |
| B4 Notifications, search, web | Planner templates in English and Arabic, search registration, the web screens and the widget reads | Suppression for a hidden recipient, no description in any notification, search isolation, axe and keyboard checks, RTL |

The reviewer applies mutation checks: drop the `BlockerVisibility` argument, let `blocked_org_id` equal `blocking_org_id`, skip the proxy rule, let escalation approve, count hidden rows in `summary`, remove the source unique index. Each must fail a test.

## 11. Open questions, requests and spec edits

### 11.1 Open questions

| ID | For | Question | Recommendation |
| --- | --- | --- | --- |
| Q-B1 | Leader | Who may raise against whom? | **Decided:** any project participant may raise a blocker if the blocked organisation is its own or if it sits above it (main contractor, consultant, developer class). A record-only blocking party needs a proxy |
| Q-B2 | Owner | Does the main contractor see every blocker of the project? | **Decided:** yes. It coordinates the trades, and a blocker is site status, not money |
| Q-B3 | Leader | When does the responsibility matrix (U-39) land? | **Decided:** it lands in R1 as `docs/design/responsibility-matrix.md`. Routing is by matrix with a manual override (section 1.2), which replaces the earlier "deferred, the raiser picks" answer |
| Q-B4 | Leader | Should an unconfirmed `resolved` blocker ever auto-close? | **Decided:** no. Remind and escalate |

### 11.2 Catalogue requests (spec 01 section 3.3 and 3.4)

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

The leader accepted `blocker:view`, `blocker:create`, `blocker:edit`, `blocker:assign` and `blocker:close` (L-045 message). They go into the spec 01 catalogue follow-up after PR #62, and they do not block this PR.

| ID | Request |
| --- | --- |
| BR-1 | Add the resource `blocker` with the standard actions `view`, `create`, `edit`, `acknowledge`, `assign`, `close`. Owner spec 01, release R1, project scoped. Notes: `edit` and `close` carry the blocking-side and blocked-side rules of section 4 |
| BR-2 | Default holders. `blocker:view`, `blocker:create`, `blocker:edit`: Project manager, Site engineer, Subcontractor PM and Planner (contractor and subcontractor classes), Resident engineer. The company that holds a blocker can always acknowledge and clear it (leader ruling, F-10): `blocker:acknowledge` goes to every holder of `blocker:edit` and to the Developer representative and the Design manager, who also get `blocker:view` and no other right over it. `blocker:create` also: Foreman and Subcontractor foreman (A1, A2, A4), Project director and Developer representative. `blocker:view` only: Quantity surveyor, Read-only auditor. `blocker:assign`: Project manager (Contractor), Resident engineer, Project director. `blocker:close`: Project manager, Site engineer, Subcontractor PM, Resident engineer |
| BR-3 | A written-out rule note on `blocker:edit` and `blocker:close` as in section 4 |

### 11.3 Engine and event requests

| ID | Request |
| --- | --- |
| ER-B1 | **Accepted** by the leader: ADR-0014 gets a system `withdraw` with the reason code `source_cleared` for a module-driven closure |
| EV-G | Request: the tenancy grant functions publish a thin grant-change event (`record_party_grant.changed.v1`: record type, record id, organisation, role, change kind) so `grt_blockers` follows its subject's grants (section 2.2b) |
| EV-B | **Accepted:** EV-B1 `blocker.raised.v1` and EV-B2 `blocker.status_changed.v1` go into INTEGRATION_MAP with the payloads in section 8. Design 03's duplicate EV-7 is retired |

### 11.4 Dependencies

| ID | Dependency |
| --- | --- |
| BD-1 | `NumberingService.allocateNumber` for `BLK` numbers (shared with design 03 D-5) |
| BD-2 | The ADR-0014 engine, ADR-0013 outbox, ADR-0015 planner, the calendar service, `record_link` for non-CON links only (a CON link sits in a CON sibling table, R9), attachments (ADR-0007) |
| BD-3 | The policy service producing `BlockerVisibility` and the `SearchScope` declaration |
| BD-4 | `ParticipantDirectory` with party class, record-only flag and the proxy relation |
| BD-5 | The dashboards design adopts the three widget reads in section 8.1 |

### 11.5 Spec and map edits for the leader's pass

| ID | Edit |
| --- | --- |
| BSE-1 | Spec 01 section 4.2: add the `blocker` entity. Section 3.3: add the resource (BR-1). Section 5.1: list `01.blocker` |
| BSE-2 | INTEGRATION_MAP: add the `Blockers` port, EV-B1, EV-B2, and the template key `01.blocker` |
| BSE-3 | Gap analysis U-38: record that the entity is WSH, has no money, supports a record-only blocking party through a proxy, and that U-39 is a separate design (`docs/design/responsibility-matrix.md`) that routes by matrix with a manual override |
| BSE-4 | Spec 03: the daily-log link and the meeting link are in design 03 (`dsr_blocker_links`, and `record_link` for the minutes item and the action, both non-CON) |
