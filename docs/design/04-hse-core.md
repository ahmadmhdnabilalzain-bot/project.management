# Design 04: HSE core (permits to work, toolbox talks, inductions, observations, inspections), R1

- **Status:** Draft, for leader review
- **Implements:** the R1 HSE core of `docs/product/modules/04-quality-hse-and-handover.md` (spec 04): permits to work (BP-7.1.1), the midday break and heat-stress logs (BP-7.2.1, BP-7.2.2), toolbox talks and inductions (BP-7.3.1), safety observations (BP-7.3.2), and HSE inspections and checklists. Incidents and KPIs are `docs/design/04-hse-incidents.md` (PR #91).
- **Reads with:** the quality design (`docs/design/04-quality.md`, merged), the incidents design (PR #91), the staff and company documents design (PR #93, `person_induction_state`), the forms builder (`docs/design/forms-builder.md`), the dashboards design (`docs/design/dashboards-and-reports.md`), the authority approvals and inspections design (`docs/design/authority-approvals-and-inspections.md`), the blocker register (`docs/design/blocker-register.md`), `docs/api/conventions.md`, ADR-0005 Amendments 2 and 4, ADR-0014, ADR-0015, ADR-0017, ledger L-032, L-033, L-040, L-045, L-047, L-048.

This is a technical design, not a spec. It changes no spec, catalogue or integration-map file. Every `resource:action` below exists in spec 01 §3.3. Every event is an E-id of the integration map. Anything missing is a request in section 10.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 0. Decisions in one page

| # | Decision | Why |
| --- | --- | --- |
| HC-1 | One module `hse` is shared with the incidents design. This design adds the features `permits`, `talks`, `inductions`, `observations`, `inspections` and `weather-rules` under `apps/api/src/modules/hse/`. One public entry point, no deep imports. | Std §2, incidents H-1 |
| HC-2 | Almost every table is class WSH. Two tables that name a person by id are class GRT: `induction_results` and `tbt_attendance` (and the small sibling `observation_reporters`). No table is PRV. Personal medical data is not part of this design. | R9, spec 04 §3.5 |
| HC-3 | No table stores a person's name, an ID number or a phone number. A person is a `worker_id` or a `user_id`. Names are read through the staff design's person read interface at display time. | Spec 04 §3.5, R-37 |
| HC-4 | Every decision that is an approval runs on the ADR-0014 engine (`04.ptw`, `04.ptw_renewal`). Suspension, closure and expiry are module commands, not approvals. Expiry is a system sweep with an injected clock, not a deemed outcome. | ADR-0014 D5, spec 04 R-26 |
| HC-5 | A permit carries a validity window, a location (an `lbs` node) and an activity (a `wbs` node). Dependent work sees it through P-04 and E-34. | L-045 style linking, spec 04 §4.1 |
| HC-6 | Prerequisite checks (isolation, hot work, gas test, rescue plan, rigging plan, weather) are evaluated by one pure function over structured facts. Check results are stored as a snapshot at issue and at every renewal. | Testable, auditable, R-24 |
| HC-7 | HSE checklists reuse the forms builder. Quality stores the permit-specific facts (readings, team, validity) in its own tables. Only the free checklist answers live in form submissions. | Forms builder FU-7 |
| HC-8 | Toolbox-talk attendance recorded by the presenter is `presenter_asserted` and needs no co-sign (leader ruling). It counts as talk attendance and never as safety-critical roster evidence. | Spec 04 R-32, R-33 |
| HC-9 | Labourers have no login and no device. The foreman raises the observation for the crew (L-032). There is no kiosk or QR hazard reporting. | L-032, L-033 |
| HC-10 | An observation can be raised to an NCR (quality design) or to a blocker through `Blockers.raise`, and can be handed to an incident through the incidents design. HSE stores only a link in each case. | R8 |
| HC-11 | Free text on every WSH table passes `MoneyGuard.check` before any state change. | Conventions §7.8 |
| HC-12 | Errors follow R3 and R4: `404` for a hidden path id, `422 REFERENCE_INVALID` for a hidden body id, `409` only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`, every other rule its own `422` code, a refusal for a person is `403 FORBIDDEN`. JSON is camelCase, concurrency is `If-Match` with `row_version`, routes are under `/v1/projects/{projectId}`. | Leader rulings |

## 1. Scope

### 1.1 In scope for R1

| Capability | Spec 04 reference | Section |
| --- | --- | --- |
| Permits to work: six types, request, checks, issue, authorise, daily renewal, suspend, close, expiry, conflicts, team list, isolation and hot-work checks, gas test readings | BP-7.1.1, §5.5, R-24 to R-28 | 2.2, 3.1, 4 |
| Midday-break schedule, exemptions, daily compliance check | BP-7.2.1, R-29, R-30 | 2.6, 3.4 |
| Heat-stress and weather log | BP-7.2.2, R-31 | 2.6 |
| Toolbox talks and presenter-recorded attendance | BP-7.3.1, R-32, R-34 | 2.3, 3.2 |
| Site inductions and the induction state that the staff design reads | BP-7.3.1, R-33, E-35 | 2.4, 3.3 |
| Safety observations raised by foremen, assignment, closure with a photo, raise to NCR or blocker | BP-7.3.2, R-35, L-032 | 2.5, 3.5 |
| HSE inspections and checklists on the forms builder | spec 04 §8.2 screen list, forms builder FU-7 | 2.7, 3.6 |
| HSE widgets for the dashboards and the HSE section of the live progress report | W09, W10, spec 03 | 7.4 |

### 1.2 Owned elsewhere or deferred

| Item | Where |
| --- | --- |
| Incidents, notifications to authorities, investigations, KPIs and man-hours | Incidents design (PR #91) |
| Authority HSE visits (the health and safety authority inspecting the site) | Authority design §2.6, `authority_kind = hse_authority`, inspection type `hse_site`. No table here |
| Staff documents, competency certificates, the person status projection | Staff design (PR #93) |
| Competency-blocking permits (U-21) | R2. R1 shows a warning from `person_competency_flag` and never blocks (R-25) |
| Kiosk and scanner sign-on for toolbox talks and inductions | R2 (ADR-0010 D6) |
| Multilingual content beyond English and Arabic (U-11) | R2 |
| Offline capture | R2 |
| Sustainability, waste and environment logs | R4 |
| Personal medical data, heat-stress illness cases for a named worker | PRV, not in this design. A heat entry carries counts and readings only |

### 1.3 Non-goals

No anonymous access. A QR on a location leads to sign-in (R-55, L-033). No machine decision about safety: no rule here auto-approves a permit, auto-closes an observation or computes a deadline as a legal fact.

## 2. Data model

### 2.1 Conventions

- **One class per table (R9).** TEN, WSH, GRT, PRV or CON, one each. The registry lists every table below.
- **Policies.** Each table has a PERMISSIVE `tenant_project_scope` policy `TO pm_app`: `tenant_id` and `project_id` equal their session variables (a TEN table uses the tenant equality only). Each class adds RESTRICTIVE policies `TO pm_app`: none for WSH, the grant semi-join of ADR-0005 Amendment 2 for GRT. **No policy contains `OR`.** `ENABLE` and `FORCE` row-level security on every table.
- **Composite foreign keys.** A parent exposes `UNIQUE (tenant_id, project_id, id)`. Every child key is `(tenant_id, project_id, parent_id)`. References to platform tables (`organisations`, `users`, `workers`, `location_nodes`, `wbs_nodes`, `documents`) are composite the same way.
- **Envelope.** `id uuid`, `ref`, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version integer NOT NULL DEFAULT 1`, `deleted_at`, `owner_org_id`. All timestamps are `timestamptz` in UTC. Enumerations are `text` with a `CHECK`. Partial unique indexes use `WHERE deleted_at IS NULL`. A deleted draft keeps its number.
- **Numbering** comes from `NumberingService.allocateNumber`, in the record's own transaction. Codes: `PTW-<project>-<type>-<seq>` (spec 04), `TBT-`, `IND-`, `OBS-`, `HINS-` (HSE inspection, proposed) and `MDB-<project>-<year>`. The type codes `HINS` and any new code are checked for uniqueness across specs (section 10).
- **No money.** No table has a `*_minor` or `currency` column. A cost of a hazard goes through the incidents design's CON sibling, not here.
- **Free text.** Every text field of a WSH or GRT table passes `MoneyGuard.check(field, text)` and never holds a name or an ID number (the form warns). The guard rejects with `422 MONEY_IN_TEXT` before any state change.
- **Definers.** This design adds no `SECURITY DEFINER` function (R10). **The platform grant function is the only writer of grant rows.** Every GRT table here registers its `record_type` in the grant registry: `induction_result`, `tbt_attendance`, `ptw_team_member`, `observation_reporter` and `hse_inspection_form`.
- **One grantee set (HQ-T2).** `induction_results`, `tbt_attendance` and `observation_reporters` use the same grantees as the staff design's `person_induction_state` (staff design §2.5): the employer organisation of the person, the host, and the contracting chain. `ptw_team_members` adds the permit's holder and issuer organisations. `hse_inspection_forms` has the inspector's and the reviewer's organisations.

### 2.2 Permits to work

```mermaid
erDiagram
    PTW_TYPES ||--o{ PTW_PERMITS : "defines"
    PTW_PERMITS ||--o{ PTW_TEAM_MEMBERS : "names"
    PTW_PERMITS ||--o{ PTW_CHECKS : "snapshots"
    PTW_PERMITS ||--o{ PTW_READINGS : "gas and isolation"
    PTW_PERMITS ||--o{ PTW_RENEWALS : "daily"
    PTW_PERMITS ||--o{ PTW_STATUS_HISTORY : "history"
    PTW_PERMITS ||--o{ PTW_CONFLICT_ACKS : "acknowledged"
```

| Table | Class | Holds |
| --- | --- | --- |
| `ptw_types` | TEN | The six types per tenant with seeded defaults. Required fields, signature count, default validity, renewal interval, prerequisite check keys, lead time. Versioned by `template_version`. A tenant may tighten, never loosen below the seed |
| `ptw_incompatibilities` | TEN | The pairs of types that conflict in one zone and time (R-27). Configuration |
| `ptw_permits` | WSH | The permit |
| `ptw_team_members` | GRT | A person on a permit by id, with employer and trade ids and the induction result. No name. A sibling of the WSH permit, section 2.2 |
| `ptw_checks` | WSH | The prerequisite results at each issue and renewal (a snapshot) |
| `ptw_readings` | WSH | Gas-test readings, isolation and energisation records |
| `ptw_renewals` | WSH | Daily renewals |
| `ptw_conflict_acks` | WSH | A conflict warning and the issuer's reason |
| `ptw_status_history` | WSH, append-only | Every status change, for dashboards and the audit view |

#### `ptw_types` (TEN)

`id`, `tenant_id`, `type_key` (`hot_works`, `confined_space`, `work_at_height`, `deep_excavation`, `lifting`, `live_electrical`), `name_en`, `name_ar`, `two_role boolean` (issue and authorise are separate), `default_valid_hours`, `max_valid_days` (default 1, R-26: the cap of **each validity period**), `max_total_days integer NULL` (an optional **lifetime cap** counted from the permit's original `valid_from`, null means none), `renewal_window_hours integer NOT NULL DEFAULT 12` (a product default: the permit becomes renewable this long before its `valid_to`), `renewal_required boolean`, `lead_time_hours` (previous day for lifting and deep excavation, a **product default**, not a legal value), `check_keys text[]` (the prerequisites of 4.1), `required_attachment_roles text[]`, `template_version`, `form_template_id` (forms builder checklist), `status`. A type is a spec 04 §5.5 list, not a statutory list.

#### `ptw_permits` (WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `PTW-<project>-<type>-<seq>` |
| `type_id`, `type_template_version` | uuid, integer | The type version the permit was requested on |
| `location_node_id` | uuid NOT NULL | Always an `lbs` node (C-30). Required |
| `wbs_node_id` | uuid NOT NULL | The activity or package the work belongs to |
| `drawing_pin_id` | uuid NULL | Optional pin (spec 02) |
| `description`, `description_language` | text, char(2) | Work description. No names |
| `valid_from`, `valid_to` | timestamptz NOT NULL | `CHECK (valid_to > valid_from)`. The expiry is `valid_to` |
| `holder_org_id`, `holder_user_id` | uuid | The permit holder, a user (a foreman or engineer). `holder_org_id` equals `owner_org_id` |
| `issuer_user_id`, `authoriser_user_id` | uuid NULL | Set at the signatures |
| `status` | text NOT NULL | Section 3.1: `requested`, `pending_checks`, `issued`, `authorised`, `active`, `renewal_due`, `suspended`, `expired`, `rejected`, `closed` |
| `workflow_instance_id` | uuid NULL | Template `04.ptw` |
| `rams_document_id`, `rigging_plan_document_id`, `rescue_plan_document_id` | uuid NULL | Attachment links as role-tagged references. Required by the check keys of 4.1 |
| `suspended_reason`, `suspended_by`, `suspended_at`, `suspended_from` | | Required together (`CHECK`). `suspended_from` is `active` or `renewal_due`, the status a lift returns to |
| `closed_at`, `closed_by`, `handback_note` | | The close record |
| `stop_condition_hit` | boolean NOT NULL DEFAULT false | Set by the weather rule (R-28) |

Indexes: `(tenant_id, project_id, status)`, `(tenant_id, project_id, location_node_id, status)`, `(tenant_id, project_id, valid_to) WHERE status NOT IN ('expired','closed')` for the expiry and renewal-window sweeps (every non-terminal status, `suspended` included) and the board, `(tenant_id, project_id, holder_org_id, status)`. `UNIQUE (tenant_id, project_id, ref) WHERE deleted_at IS NULL`.

#### `ptw_team_members` (GRT, sibling of the WSH permit)

`permit_id` (composite FK to the WSH permit), `subject_kind` (`user` or `worker`), `user_id`, `worker_id` (exactly one, `CHECK (num_nonnulls(user_id, worker_id) = 1)`), `employer_org_id`, `trade_id`, `role_on_permit` (`team`, `fire_watch`, `rigger`, `signaller`, `entrant`, `standby`, `crane_operator`), `induction_ok boolean NOT NULL`, `induction_checked_at`. **No name column.** The row is GRT because it names a person and holds the induction result (R9, staff design §2.5). Grantees: the HQ-T2 set plus the permit's holder and issuer organisations. The worker core is in R1 (staff design §14), so the named-person fields of spec 04 R-24 and G-26 are replaced by ids.

**Only the aggregate is WSH (leader review ruling B1).** The WSH `ptw_checks` row for `team_listed` carries the aggregate result and a detail code `induction_invalid` (never a name or a person id). A permit board, the issuer's queue and the dashboards read the WSH aggregate, and only a grantee reads the team rows.

**The induction check (HQ-T6).** There is no `StaffReadiness` port. The check reads HSE's own GRT `induction_results` **under the caller's grants**: for each team member it looks for a `passed` result whose `valid_until` is not past. A member whose result is not visible to the caller, or is missing, or is expired, counts as `induction_invalid` and fails closed. R-33: a member with `induction_ok = false` cannot be marked authorised, and the permit cannot be issued while one is on the list. Competency warnings (right to work, role certificates) wait for R2 (U-21), and there is no `competency_warning` column in R1.

#### `ptw_checks` (WSH)

`permit_id`, `phase` (`request`, `issue`, `renewal`), `renewal_id` NULL, `check_key`, `passed boolean`, `detail_code` (an enumerated reason, never free text), `evaluated_at`, `rule_version` (`ptw_types.template_version`). One row per key per phase. Inserted by the evaluator in the transaction that moves the status. It is the snapshot spec 04 §5.5 calls "Check results snapshot".

#### `ptw_readings` (WSH)

`permit_id`, `renewal_id` NULL, `kind` (`oxygen`, `flammable`, `hydrogen_sulphide`, `carbon_monoxide`, `isolation_confirmed`, `energisation_approved`, `hot_work_area_cleared`), `value numeric(10,3) NULL`, `unit`, `instrument_ref text NULL`, `taken_at`, `taken_by uuid`, `within_limit boolean NOT NULL`, **computed by the server** from the value and the limit, never sent by the client. The limit is the **project's own configured limit** (`project_hse_limits`, WSH, below), never a hard-coded value. A reading belongs to the place it was taken at: once a permit has one, its location is not changed (`PTW_PLACE_HAS_READINGS`) and another place needs a new permit. If no limit is configured, `within_limit` cannot be true and the check fails with `LIMIT_NOT_CONFIGURED` (R-31 style: the product never shows a threshold without a cited source). Attachments with role `gas_test_reading` and `isolation_certificate` back the entries.

`project_hse_limits` (WSH): `limit_key` (for example `gas.oxygen.min`), `value numeric`, `unit`, `source_note text NOT NULL` (who set it and from what document), `set_by`, `set_at`. The platform ships the mechanism with no values (spec 04 §7 seeding policy for UNVERIFIED rules).

#### Renewals, conflicts, history

- `ptw_renewals` (WSH): `permit_id`, `renewal_date` (the **Asia/Dubai business date** at the time of renewal, computed from the server clock, never the client's date), `period_start timestamptz NOT NULL` (the permit's previous `valid_to`, so periods are contiguous with no gap), `valid_to timestamptz NOT NULL` (the permit's new validity end), `conditions_confirmed boolean`, `holder_user_id`, `renewed_by`, `signature_event_id`, `workflow_instance_id`. `UNIQUE (tenant_id, project_id, permit_id, renewal_date)`, so one renewal per business day. **A renewal updates `ptw_permits.valid_to` to its `valid_to` in the same transaction.**
  - **Period cap.** `valid_to` minus `period_start` is at most the type's `max_valid_days`. It is measured per period, so a default one-day type can be renewed on day 2, day 3 and later. A longer request is refused with `PTW_VALIDITY_EXCEEDED`.
  - **Lifetime cap.** When the type has `max_total_days`, the new `valid_to` minus the permit's original `valid_from` is at most that many days, otherwise `PTW_TOTAL_VALIDITY_EXCEEDED`.
  - **Timing.** A renewal is accepted only while the permit is `RenewalDue` and only **before** `valid_to` (section 3.1). Otherwise `PTW_NOT_RENEWAL_DUE` or `PTW_PAST_VALIDITY`.
- `ptw_conflict_acks` (WSH): `permit_id`, `conflicting_permit_id`, `reason_code`, `reason_note`, `acknowledged_by`, `acknowledged_at`. The reason is mandatory (R-27).
- `ptw_status_history` (WSH, append-only): `permit_id`, `from_status`, `to_status`, `at`, `by_user` (null for the system), `cause` (`user`, `expiry`, `weather`). `INSERT` and `SELECT` only.

### 2.3 Toolbox talks

| Table | Class | Holds |
| --- | --- | --- |
| `tbt_topics` | TEN | The topic library, one row per topic and `content_version`, with `language` (`en` or `ar` in R1). Organisation-owned libraries are a later release |
| `tbt_sessions` | WSH | One talk: topic, content version, language, date, `location_node_id`, presenter (a user), status, attendee count |
| `tbt_attendance` | GRT | One row per person attending |

`tbt_sessions` (WSH): `id`, `ref` (`TBT-<project>-<seq>`), `topic_id`, `content_version`, `language`, `held_on`, `location_node_id`, `presenter_user_id NOT NULL`, `status` (`planned`, `closed`), `attendee_count integer` (a count maintained by the service, never a person), `outdoor boolean` and `planned_start`, `planned_end` (the midday check input, 3.4). A talk can be `closed` only with a presenter and at least one attendee (R-32).

`tbt_attendance` (GRT): `session_id`, `subject_kind`, `user_id`, `worker_id` (one), `employer_org_id`, `assurance text NOT NULL` with `CHECK (assurance IN ('presenter_asserted'))` in R1 (the other values arrive with devices in R2 by an expand migration), `recorded_by`, `recorded_at`. `UNIQUE (tenant_id, project_id, session_id, user_id, worker_id)` with the nulls treated as equal. **The presenter's own record is the author in the audit entry.** Grants are written by the platform grant function for the single grantee set of section 2.1 (the employer, the host and the contracting chain), with the presenter's organisation as originator.

R-34 (language warning) is a read-time check against the person's preferred language in the staff design: the response carries `languageGap` (a count), never a name.

### 2.4 Inductions

| Table | Class | Holds |
| --- | --- | --- |
| `induction_sessions` | WSH | The session: content version, language, date, location, presenter, validity days |
| `induction_results` | GRT | One row per person: result and expiry |

`induction_sessions` (WSH): `ref` (`IND-<project>-<seq>`), `content_version`, `language`, `held_on`, `location_node_id NULL`, `presenter_user_id`, `valid_for_days` (a **project setting**, not a legal value), `status`.

`induction_results` (GRT): `session_id`, `subject_kind`, `user_id`, `worker_id` (one), `employer_org_id`, `result` (`passed`, `failed`, `attended`), `valid_until date NULL` (set from the session date plus `valid_for_days` when `passed`), `recorded_by`, `recorded_at`, `assurance` (`presenter_asserted` in R1). Same single grantee set as `tbt_attendance` and as the staff design's `person_induction_state` (section 2.1), so a reader of the state can read its source. A person who is `failed` has no `valid_until`.

**How the staff design reads it.** The staff design's `person_induction_state` (GRT, PR #93) is written by the consumer of E-35 `induction.status_changed`, through that design's registered definer `refresh_person_site_status`. HSE therefore **emits E-35 and writes nothing in the staff tables**. The payload carries ids and status only (section 6.1). HSE reads only its own `induction_results`, under the caller's grants (section 2.2). Nothing here depends on a staff-readiness port.

### 2.5 Safety observations

`observations` (WSH): `id`, `ref` (`OBS-<project>-<seq>`), `obs_type` (`unsafe_act`, `unsafe_condition`, `good_practice`), `category` (a catalogue key), `risk_rating` (`low`, `medium`, `high`), `location_node_id NOT NULL`, `drawing_pin_id NULL`, `wbs_node_id NULL`, `description`, `description_language`, `raised_by` (a **user**, always the foreman or other staff, never a labourer), `reported_on_behalf boolean`, `assignee_org_id`, `assignee_user_id NULL`, `action_text`, `due_at`, `status`, `closed_at`, `closed_by`, `source` (`manual` or `hse_inspection`, default `manual`), `source_inspection_id uuid NULL` (composite FK to `hse_inspections`, set only when `source = 'hse_inspection'`, `CHECK ((source = 'hse_inspection') = (source_inspection_id IS NOT NULL))`), `raised_to_kind` (`none`, `ncr`, `blocker`, `incident`) and a link table below, `workflow_instance_id NULL`. `CHECK (obs_type <> 'unsafe_condition' OR risk_rating IS NOT NULL)`.

`observation_reporters` (GRT, sibling, R9): `observation_id`, `subject_kind` (`worker` or `crew`), `worker_id`, `crew_id` NULL (A9, R2), `employer_org_id`. The labourer or crew the foreman reports for. It is a sibling because a worker id on a WSH row would let any project member see who was named. Same grants as `tbt_attendance`. Absent for most observations.

`observation_links` (WSH): `observation_id`, `link_kind` (`ncr`, `blocker`, `incident`, `inspection`), `target_id uuid NULL` (a plain id with no foreign key across modules, validated through the owner's port, set for `ncr`, `blocker` and `incident`), `inspection_id uuid NULL` (composite FK to the WSH `hse_inspections`, set for `inspection`), `created_by`, `created_at`. `CHECK ((link_kind = 'inspection') = (inspection_id IS NOT NULL) AND (link_kind = 'inspection') <> (target_id IS NOT NULL))`. `UNIQUE (tenant_id, project_id, observation_id, link_kind)`. The link holds ids only, never the target's text or status.

Indexes: `(tenant_id, project_id, status, risk_rating)`, `(tenant_id, project_id, assignee_org_id, status)`, `(tenant_id, project_id, due_at) WHERE status IN ('open','assigned')`, `(tenant_id, project_id, location_node_id)`.

### 2.6 Midday break and heat stress

- `midday_schedules` (WSH, one per project and year): `ref` (`MDB-<project>-<year>`), `year`, `rule_pack_version`, `window_start_month_day`, `window_end_month_day`, `ban_start_time`, `ban_end_time` (from the rule pack `hse.midday_break`, spec 04 UAE-1, section 9), `status`, `confirmed_by`, `confirmed_at` (yearly confirmation).
- `midday_exemptions` (WSH): `schedule_id`, `exempt_date`, `location_node_id`, `basis_key` (a key from the rule pack's allowed list), `work_description`, `controls text[]` (shade, water, shorter shifts), `status` (`requested`, `approved`, `expired`, `rejected`), `requested_by`, `approved_by`, `approved_at`. **One day only, and the HSE manager approves: both are product policy, not MoHRE rules** (R-30). `CHECK` that `basis_key` is set.
- `midday_checks` (WSH): `schedule_id`, `check_date`, `location_node_id`, `outdoor_work_planned boolean`, `exemption_id NULL`, `outcome` (`compliant`, `alert_raised`, `exempt`), `alerted_at`. A system job writes one row per day and location with outdoor work, **before the window starts**.
- `heat_logs` (WSH): `ref` (`HEAT-<project>-<date>-<seq>`), `logged_at`, `location_node_id`, `source` (`manual`, `weather_feed`, `sensor` in R4), `dry_bulb_c`, `humidity_pct`, `heat_index_c`, `twl` (any reading, at least one, R-31), `controls_active text[]`, `rest_break_count`, `hydration_point_count`, `weather_observation_id NULL` (the E-19 observation it came from). **No worker name and no illness case**: a case for a named worker is health data and PRV, outside this design.

Thresholds: the product shows **no** heat band without a cited source (R-31). R1 stores readings and the project's own limits in `project_hse_limits`. The numeric TWL, WBGT and heat-index bands are UNVERIFIED (spec 04 UAE-3, section 9).

### 2.7 HSE inspections and checklists

`hse_inspections` (WSH, **no foreign key to the forms builder and no counts**): `id`, `ref` (`HINS-<project>-<seq>`, proposed), `inspection_kind` (`daily_site`, `scaffold`, `excavation`, `lifting_gear`, `housekeeping`, `fire_safety`, `permit_audit`, `other`), `location_node_id NOT NULL`, `inspector_user_id`, `inspected_on`, `status` (`draft`, `submitted`, `reviewed`), `reviewed_by`, `reviewed_at`, `row_version`. It says that an inspection happened, where, by whom and its status, and nothing from the answers.

`hse_inspection_forms` (**GRT**, sibling, R9): `inspection_id` (composite FK to the WSH row), `form_template_id`, `template_version`, `form_submission_id` (the link to the forms builder's GRT `form_submission`), `items_total`, `items_failed` (counts derived from the forms design's answer index, never edited), `inspector_org_id`, `reviewer_org_id`. Grantees: the inspector's and the reviewer's organisations. This settles the question with forms FU-7: a WSH row may not point at a GRT submission or show counts derived from the GRT index, so the link and the counts live in the GRT sibling, and the dashboards read counts through the forms design's reporting port with the viewer's own grants.

The checklist answers live in the forms builder, not here. A **failed item can be raised as an observation** by the inspector: a use case that creates the observation with `source = 'hse_inspection'` and `source_inspection_id`, and an `observation_links` row with `link_kind = 'inspection'` and the inspection id only. The failed item stays in the forms design's GRT answer index, reached through the GRT `hse_inspection_forms` row, so no item key sits on a WSH row. Authority HSE visits are not here: they are the authority design's `authority_inspections` (section 1.2).

### 2.8 Table registry

| Table | Class |
| --- | --- |
| `ptw_types`, `ptw_incompatibilities`, `tbt_topics` | TEN |
| `ptw_permits`, `ptw_checks`, `ptw_readings`, `project_hse_limits`, `ptw_renewals`, `ptw_conflict_acks`, `ptw_status_history` | WSH |
| `tbt_sessions`, `induction_sessions` | WSH |
| `observations`, `observation_links`, `midday_schedules`, `midday_exemptions`, `midday_checks`, `heat_logs`, `hse_inspections` | WSH |
| `tbt_attendance`, `induction_results`, `observation_reporters`, `ptw_team_members`, `hse_inspection_forms` | GRT |

A fitness test fails the build if: a WSH table has a `*_minor` or `currency` column; a WSH or GRT table has a column that names a person (`name`, `emirates_id`, `passport`, `phone`, `photo`); a policy contains `OR`; a table lacks a class; a WSH table references a GRT table; or a `SECURITY DEFINER` function exists in this module.

## 3. State machines, permissions and separation of duties

ABAC codes are those of spec 01 §3.2. A9 (own crew) is not used: it fails closed until crews exist in R2, and no string below needs it, so an R1 foreman can still raise observations and run talks (A1, A2, A4).

### 3.1 Permit to work

```mermaid
stateDiagram-v2
    [*] --> Requested: holder requests
    Requested --> PendingChecks: system runs checks
    PendingChecks --> Rejected: checks fail or issuer rejects
    PendingChecks --> Issued: issuer signs
    Issued --> Authorised: authoriser signs, two-role types
    Authorised --> Active: holder accepts conditions
    Issued --> Active: holder accepts, one-role types
    Active --> RenewalDue: valid_to minus renewal window
    RenewalDue --> Active: renewal signed after re-check, before valid_to
    RenewalDue --> Expired: valid_to reached
    Active --> Suspended: suspend or weather stop
    RenewalDue --> Suspended: suspend or weather stop
    Suspended --> Active: lifted, before valid_to
    Suspended --> RenewalDue: lifted in the renewal window
    Suspended --> Expired: valid_to reached
    Active --> Closed: holder hands back, issuer closes
    RenewalDue --> Closed: holder hands back, issuer closes
    Active --> Expired: valid_to reached, sweep lag
    Rejected --> Requested: holder resubmits, cycle n+1
    Rejected --> Expired: not resubmitted by valid_to
    Requested --> Expired: valid_to reached
    PendingChecks --> Expired: valid_to reached
    Expired --> [*]
    Closed --> [*]
```

| Transition | Permission | Scope | Rule and check |
| --- | --- | --- | --- |
| Request | `ptw:create`, `ptw:submit` | A1, A2, A4 | Holder is a contractor or subcontractor user. Location and activity required. The lead time of the type is respected in business time (the calendar service). Team list by ids, with the induction check of 4.2 |
| Edit a draft request | `ptw:edit` | A1, A2, A5 | `Requested` only |
| Run checks | system | | The evaluator of 4.1 writes `ptw_checks` rows and moves to `PendingChecks`. It never signs |
| Issue | `ptw:issue` | A1, A4, A6 | All checks passed. The issuer must be authorised for the type (a role attribute of the permit issuer). **Issuer is not the holder** (SoD, 3.1.1). Conflicts acknowledged (`ptw_conflict_acks`) |
| Reject | `ptw:issue` | same | Reason required. **A rejected permit is not terminal:** the holder resubmits with `ptw:submit` (`Rejected` to `Requested`, workflow cycle n+1, the instance is `awaiting_resubmission` meanwhile). A rejected permit that is not resubmitted by its `valid_to` is swept to `Expired` and its instance is withdrawn by the system, so no orphan instance stays in My Work |
| Authorise | `ptw:authorise` | A1, A4, A6 | Two-role types only. **Authoriser is not the issuer and not the holder** (spec 04 §3.4) |
| Accept conditions, start work | `ptw:edit` | A1, A2 | The holder confirms conditions. Moves to `Active` |
| Renew | `ptw:renew` | A1, A4, A6 | **Contractor class only: the subcontractor class holds no `ptw:renew` and no `ptw:close`** (spec 01 §3.4.1), so a subcontractor holder requests, edits and submits, and its contractor issuer renews and closes. The permit is `RenewalDue` from `valid_to` minus `renewal_window_hours` (default 12). **A renewal is accepted only in `RenewalDue` and only before `valid_to`**: earlier it is `PTW_NOT_RENEWAL_DUE`, at or after `valid_to` it is `PTW_PAST_VALIDITY`. The renewal day is the Asia/Dubai business date and the new `valid_to` updates the permit (section 2.2). The checks of 4.1 run again, and gas test or weather is re-read for confined space and lifting. The issuer renews with the holder. A renewal that fails a check is refused |
| Suspend | `ptw:suspend` | A1, A4 | HSE officer, HSE manager or the consultant HSE adviser. From `Active` or `RenewalDue`. Reason required. Immediate. The status it came from is stored for the lift |
| Lift suspension | `ptw:suspend` | A1, A4 | **Not the user who suspended it**, and the checks run again. **Refused with `PTW_PAST_VALIDITY` (422) when `valid_to` has passed**: a suspended permit expires like any other. Returns to `Active`, or to `RenewalDue` inside the renewal window |
| Close | `ptw:close` | A1, A4 | The issuer, after the holder's handback and a "site left safe" confirmation |
| Expire | system | | A sweep moves to `Expired` **every non-terminal permit whose `valid_to` is past**: `requested`, `pending_checks`, `rejected`, `issued`, `authorised`, `active`, `renewal_due` and `suspended` (R-26). `ptw_status_history.cause = 'expiry'`. For a permit with an open, awaiting or suspended instance the same transaction calls the engine's `systemWithdraw` with reason `expired`. A second sweep, `Active` to `RenewalDue` at `valid_to` minus `renewal_window_hours`, runs on the same schedule |
| Weather stop | system | | A recorded weather condition configured as a stop condition for the location moves an `Active` or `RenewalDue` permit to `Suspended` with `cause = 'weather'` (a weather stop only suspends, it never withdraws the instance), and notifies the HSE officer (R-28). Lifting the weather suspension is a person's act |

#### 3.1.1 Separation of duties

| Rule | Where it is enforced |
| --- | --- |
| Issuer is not the holder, for every type | Engine `actor_not: ["instance.submitter"]` on the `issue` step, domain guard, `CHECK (issuer_user_id IS NULL OR issuer_user_id <> holder_user_id)` |
| Authoriser is not the issuer and not the holder (two-role types) | Engine `actor_not: ["step:issue.actor", "instance.submitter"]`, domain guard, `CHECK` |
| Suspension lifted by a different user from the suspender | Domain guard, audited |
| Renewal signed by the issuer of the permit **or another authorised issuer**, never the holder alone | Template constraint |

The refusal is `403 FORBIDDEN`, audited as `hse.sod_refused` with the rule key and ids only. The "issuer is not the holder" rule is an addition to spec 04 §3.4, which names only issuer and authoriser. It is the usual intent of a permit system. Open question HQ-T3. A delegate cannot launder a maker into a checker (ADR-0014 D2).

#### 3.1.2 Lock order and races

Every module command (suspend, lift, close, weather stop, accept, renew) and the expiry sweep takes `SELECT ... FOR UPDATE` on the **permit row first**, then the workflow instance (through the module's `lockRecord` hook, ADR-0014 D8 lock order), and **re-checks the status after the lock**, so a decision that lost a race gets its own `422` code and not a silent success. The sweep locks one permit at a time in `id` order and skips a row it cannot lock without waiting. Race tests in H3: suspend against authorise, expiry against renew, weather stop against accept, and two renewals on the same business day. Exactly one wins in each, and the loser gets `PTW_NOT_ACTIVE`, `PTW_NOT_ISSUED` or `STEP_NOT_OPEN` as the case is.

#### 3.1.3 As built in M08-1a (rulings of the review)

Where this differs from the tables above, this section holds.

- **Stops.** A stopped permit is not closed. The consultant or the client side may put their own stop
  on one a contractor stopped, and then only that side lifts it. Another contractor may stop a
  contractor's permit, and the stopping company or a consultant lifts it.
- **A consultant's or the client side's stop stands until it is lifted** (`stop_stands`, written by
  the database alone). The end of the permit's time does not lift it: the permit stays suspended,
  the sweep leaves it, it keeps holding back the kind of work at the place, and a lift after the end
  writes it as expired. A contractor's own stop ends with its permit.
- **An issued or authorised permit can be stopped** before it is taken over. Lifting gives it back
  as it was.
- **A stop holds back the kind of work.** While a stop of the consultant or the client side stands,
  no other permit of that type is sent or goes to work in an overlapping place, whoever holds it,
  and no accepted overlap gets round it (`PTW_STOP_STANDS`, and `ptw_permit_stop_holds` in the
  database). A renewal of a permit already running is not held back: that permit can be stopped
  itself. Lifting such a stop is not held back by another one.
- **Renewal** takes two people and needs no engine step in this slice: the holder's side asks for the
  period (`POST …/renewal-request`, `ptw:edit`), and a person who neither asked nor holds the permit
  approves the same period (`POST …/renew`, `ptw:renew`).
- **Longest life.** Each type has `maxTotalDays`, 7 for all six, counted from `valid_from`. This is a
  product default, not a legal value. After it a new permit is asked for
  (`PTW_TOTAL_VALIDITY_EXCEEDED`).
- **Gas limits.** The project's limits are set by the safety role (`ptw:suspend`, whole project) of a
  company that hosts the project (`PUT …/hse-limits`). A contractor's authoriser may set only
  stricter ones, for that company's own permits (`PUT …/hse-limits/own`). Readings and checks use the
  stricter of the two.

### 3.2 Toolbox talk

| Transition | Permission | Scope | Rule |
| --- | --- | --- | --- |
| Plan | `tbt:create` | A1, A2, A4 | Topic, language, location, date, whether outdoor and the planned time (midday check) |
| Record attendance | `tbt:record_attendance` | A1, A2, A4 | The presenter records attendance by worker or user id. `assurance = 'presenter_asserted'`, **no co-sign** (leader ruling). A person who is not deployed on the project is refused with `422 REFERENCE_INVALID` (hidden or missing id) |
| Close | `tbt:edit` | A1, A2 | Needs a presenter and at least one attendee (R-32). `closed` is final except a correction by a new attendance row with a reason |
| View the sheet | `tbt:view_attendance` | A1, A2 (grants) | Who attended. Counts need only `tbt:view` |

A talk's attendance counts as talk attendance and **never as safety-critical roster evidence** (R-33). The presenter is the author in the audit entry.

### 3.3 Induction

| Transition | Permission | Scope | Rule |
| --- | --- | --- | --- |
| Plan a session | `tbt:create` | A1, A2, A4 | `tbt` covers toolbox talks and inductions (catalogue note) |
| Record results | `tbt:record_attendance` | A1, A2 | Per person: `passed`, `failed`, `attended`. `valid_until` is the session date plus the project's `valid_for_days`. Emits E-35 per change |
| Expire | system | | A daily job emits E-35 with status `expired` when `valid_until` passes |
| Read validity | HSE's own `induction_results` | | Read under the caller's grants by the permit check (section 2.2). No staff-readiness port |

R-33 for a permit: a person without a valid induction cannot be shown as authorised on a team list. Until devices ship in R2 (ADR-0010 D3) the evidence of an induction is presenter-asserted, and a permit's team-list rule accepts it in R1 (R-33 is about R2 rosters). Open question HQ-T4.

### 3.4 Midday break

| Transition | Permission | Scope | Rule |
| --- | --- | --- | --- |
| Confirm the yearly schedule | `midday_schedule:manage` | A1 | HSE manager. Dates and hours come from the rule pack (`Rules.resolve`, ADR-0006), never from code. Yearly confirmation task |
| Request an exemption | `midday_schedule:manage` | A1, A4 | Basis from the rule pack's allowed list, work, location, controls |
| Approve an exemption | `midday_schedule:approve` | A1 | HSE manager. **Product policy: approver and one-day validity are not MoHRE rules** (R-30). Invalid basis is refused with `MIDDAY_EXEMPTION_BASIS_INVALID` |
| Daily check | system | | Runs before the window starts. Any outdoor toolbox talk or permit validity planned in the window without a valid exemption raises an alert to the HSE officer and the project manager (R-29). R1 has no person-hour log table, so that input is out until timekeeping exists (R3) |

### 3.5 Observation

```mermaid
stateDiagram-v2
    [*] --> Open: foreman raises
    Open --> Assigned: assignee set
    Assigned --> ActionDone: assignee reports done with photo
    ActionDone --> Closed: HSE officer closes
    ActionDone --> Assigned: closure refused
    Open --> Raised: raised to NCR, blocker or incident
    Assigned --> Raised: raised
    Closed --> [*]
    Raised --> [*]
```

| Transition | Permission | Scope | Rule |
| --- | --- | --- | --- |
| Raise | `hse_observation:create` | A1, A2, A4 | A user raises it. A foreman raises for a crew and may set `reported_on_behalf` and a reporter row. **The audit entry names the foreman as author.** No kiosk, no QR, no labourer login (L-032, L-033) |
| Edit | `hse_observation:edit` | A1, A2, A5 | While `Open` |
| Assign | `hse_observation:assign` | A1, A2, A4 | HSE officer or contractor. A High-risk Unsafe Condition gets a due date of at most 24 hours (R-35, product default, configurable) and notifies the responsible foreman and the HSE officer |
| Report done | `hse_observation:edit` | A1, A2 | The assignee. Needs a photo of the corrected condition: `OBSERVATION_PHOTO_REQUIRED` |
| Close | `hse_observation:close` | A1, A2, A4 | HSE officer. **Not the user who recorded done and not the assignee** (a person does not close their own corrective action) |
| Raise to an NCR | `ncr:create`, `ncr:issue` | A1, A2, A4 | Through the quality design's use case. NCR `source_kind` is `observation`. HSE stores an `observation_links` row |
| Raise to a blocker | the blocker creation permission of spec 01 U-38 | A1, A4 | `Blockers.raise` with `reasonCategory = safety_hold` and `source.kind = 'manual'` (the register's list has no `observation`, request R-3). HSE stores only the link |
| Hand to an incident | `incident:create` | A1, A2 | An observation that turns out to be an injury or near miss is handed to the incidents design's use case, which creates the incident. HSE stores the link. The observation never becomes the incident |

### 3.6 HSE inspection

| Transition | Permission | Scope | Rule |
| --- | --- | --- | --- |
| Start from a template | `form_submission:create` | A1, A4 | HSE officer or adviser. Template from `form_template:view` |
| Submit | `form_submission:submit` | A1 | Mandatory items answered (the forms builder enforces it) |
| Review | `form_submission:approve` | A1, A2 | HSE manager or consultant HSE adviser. Not the inspector |
| Raise a failed item as an observation | `hse_observation:create` | A1, A2, A4 | Optional, per failed item |

## 4. Prerequisite checks and the permit-holder interface

### 4.1 The evaluator

One pure function `evaluatePtwChecks(type, facts, now)` returns a list of `{ checkKey, passed, detailCode }`. It has no I/O. Facts are ids, booleans and numbers gathered by the use case. The keys and the types that use them:

| Check key | Types | Passes when |
| --- | --- | --- |
| `rams_attached` | all | A method statement or risk assessment is attached with the role `rams` (R-24) |
| `team_listed` | all | At least one team member, and every member has `induction_ok` (the WSH aggregate reports `induction_invalid` without a name) |
| `isolation_confirmed` | live electrical, hot works near energised plant | An `isolation_confirmed` or `energisation_approved` reading exists with an isolation certificate attached (R-24) |
| `hot_work_area_cleared` | hot works | A `hot_work_area_cleared` reading is recorded, a team member with role `fire_watch` is listed, and the combustible-clearance item of the checklist is `yes` |
| `gas_test_within_limit` | confined space | Every required gas reading is within the **project's configured limit** and recent enough (project setting `gas.max_age_minutes`). With no configured limit it fails with `LIMIT_NOT_CONFIGURED` |
| `rescue_plan_attached` | confined space | A rescue plan is attached and a `standby` person is listed |
| `rigging_plan_attached` | lifting | A rigging plan is attached, a `rigger` and a `signaller` are listed. The crane inspection certificate check is R2 (U-21) |
| `weather_ok` | lifting, work at height, confined space | No stop condition is recorded for the location (E-19 and the project's configured limits). With no limit configured, the check is `not_applicable`, never passed silently |
| `excavation_shoring_plan` | deep excavation | A shoring or excavation plan is attached |
| `fall_protection_plan` | work at height | A fall protection plan or the checklist item is answered |
| `no_conflict` | all | No incompatible permit overlaps in the same zone and time, or the conflict is acknowledged (R-27) |

The numbers (maximum age of a reading, limits) are **project configuration**, not statutory values. See section 9 for the UNVERIFIED statutory side. A type lists the keys it needs in `check_keys`, so adding a check is data plus one pure function, with a test.

### 4.2 Reading a person's induction (HQ-T6)

There is no `StaffReadiness` port in R1. The permit check reads HSE's own GRT `induction_results` under the caller's grants (section 2.2) and stores only the boolean on the GRT team row and the aggregate on the WSH `ptw_checks` row. Competency and right-to-work warnings wait for R2 (U-21), when the staff design's competency projection becomes the input. A missing or invisible result fails closed.

## 5. Workflow use (ADR-0014)

| Template key | One instance is | Steps | Cycle means |
| --- | --- | --- | --- |
| `04.ptw` | one permit | `issue`: `ptw:issue`, constraint `actor_not: ["instance.submitter"]`, signature required, outcomes `approved`, `rejected`, `revise_and_resubmit`. `authorise`: `ptw:authorise`, `when: facts.two_role = true`, constraint `actor_not: ["step:issue.actor", "instance.submitter"]`, signature required. SLA: issue 2 working hours, authorise same day (spec 04 §5.5, product defaults) | Request n (a rejected request resubmitted) |
| `04.ptw_renewal` | one renewal | `renew`: `ptw:renew`, `actor_not: ["instance.submitter"]` when the holder is the submitter, signature required | One renewal day |
| `04.observation` (request) | one observation | `verify_closure`, started **when the assignee reports done**, so `instance.submitter` is the user who recorded done: `hse_observation:close`, `actor_not: ["instance.submitter"]`, outcomes `approved`, `revise_and_resubmit`. The engine has no assignee step, so the second rule, closer is not `assignee_user_id`, is a domain guard with a mutation test | Round n |

Suspension, lifting, close and expiry are module commands with their own audit actions, not engine decisions. Facts passed to the engine are ids and small enumerations: project, location, type key, `two_role`, `party_class` of the holder. No free text, no personal data. The module's `RecordStateHandler` runs in the engine's transaction, writes the permit tables and `ptw_status_history`, and publishes E-34 in the outbox. A permit that expires or is suspended by the system is a direct write by the system actor in a module transaction, never an engine step, and uses no deemed outcome (ADR-0014 D5 reserves deemed outcomes for approvals that time out, which a validity end is not).

**Needs from ADR-0014 (HQ-T5).** There is no new engine primitive. ADR-0014 already has `systemWithdraw(tx, {instanceId, reasonCode})` (closes the instance as `withdrawn`, `closedBy = system`, audited, owning module only) and a `when` conditional step. The one narrow amendment requested: add the reason codes `expired` and `superseded` to its closed list (today it has `source_cleared`). The module calls it in its own transaction **after** `lockRecord` (the lock order of section 3.1.2). The leader's earlier wording, `withdraw` with `actor: system`, is `systemWithdraw` in the ADR as merged.

## 6. Events, ports and API

### 6.1 Events

Thin: ids, statuses and small enumerations. No name, no medical value, no amount.

| E-id | Event | Emitted when | Payload | R1 |
| --- | --- | --- | --- | --- |
| E-34 | `ptw.status_changed.v1` | A permit is issued, authorised, activated, renewed, suspended, expired or closed | `ptw_id`, `type`, `location`, `status`, `valid_to`, `plant_refs[]` (empty in R1) | Yes |
| E-35 | `induction.status_changed.v1` | A result is recorded, or expires | `worker_ref`, `site`, `valid_to`, `status`. The staff design consumes it with a person kind and id (`worker_ref` carries `subjectKind` and the id, request E-1) | Yes |
| E-03 | `work_item.upserted.v1`, `work_item.closed.v1` | A task opens, moves or closes (section 7.1) | per the map | Yes |

Consumed: E-19 `weather.observed.v1` (heat log source, weather stop condition), E-06 `rule_pack.published.v1` (midday break), E-04 `document.ready.v1` (attachments usable only after scanning, EXIF time for the observation photo), E-07 and E-08 (suspended participants, closed projects), E-02 (overdue marking). Consumers dedupe on `event_id`. No event carries a CON id. E-33 is the incidents design's.

### 6.2 Ports

| Port | Role | Detail |
| --- | --- | --- |
| P-04 `ConstraintProvider` | Provider | Active and issued permits by location and window, and unreleased hold points are the quality design's. Blockers reach look-ahead through the register |
| `Blockers.raise`, `Blockers.canView` | Consumer (PR #79) | Raising a blocker from an observation |
| `NumberingService.allocateNumber` | Consumer | Section 2.1 |
| `Rules.resolve` | Consumer (ADR-0006) | Midday break key `hse.midday_break` |
| `Ptw` | Provider (HSE port, named here to avoid a clash) | The permit read interface the look-ahead provider (P-04) and the dashboards use: status, validity, location and activity of permits. **HSE does not provide the `Permits` port of the authority design**, which is the design 02 authority-permit port (`statusFor(permitId)`, E-16) and has nothing to do with a permit to work |
| `Ncrs.createFromObservation` | Consumer (quality design) | Section 3.5. A use case of the quality module, with `source_kind = 'observation'` |
| `Incidents.createFromObservation` | Consumer (incidents design, requested) | Section 3.5 |
| `HseReadPort` | Provider (dashboards, spec 03) | Extends the incidents design's port with permits, observations, talks and inductions (section 7.4) |
| P-06 `AgendaSourceProvider` | Provider | Open observations, expiring permits and talks this week, filtered to the viewer |
| `MoneyGuard.check` | Consumer (platform) | Every free-text field |

### 6.3 API

Base `/v1/projects/{projectId}/`. Camel-case JSON, `Idempotency-Key` on unsafe `POST`s (conventions §4, scope `(tenant_id, user_id, key)`, only `2xx` stored), `If-Match` with `ETag` on `PATCH`, `PUT` and `DELETE` (a stale value is `409 STALE_VERSION`, a missing header `428 PRECONDITION_REQUIRED`), keyset pagination with `limit` up to 100. Both denials (hidden and forbidden) write an audit event.

| Method and path | Permission | Success | Problem codes |
| --- | --- | --- | --- |
| `GET /ptw-types` | `ptw:view` | 200 | |
| `GET`, `POST /ptws`, `GET`, `PATCH /ptws/{id}` | `ptw:view`, `ptw:create`, `ptw:edit` | 200, 201 | `REFERENCE_INVALID`, `PTW_LEAD_TIME_NOT_MET`, `PTW_NOT_EDITABLE`, `MONEY_IN_TEXT` |
| `POST /ptws/{id}/team-members`, `DELETE .../{memberId}` | `ptw:edit` | 201, 204 | `REFERENCE_INVALID`, `PTW_NOT_EDITABLE` |
| `PUT /ptws/{id}/readings` | `ptw:edit` | 200 | `LIMIT_NOT_CONFIGURED`, `PTW_NOT_EDITABLE` |
| `POST /ptws/{id}/submit` | `ptw:submit` | 200 | `PTW_PREREQUISITE_UNMET` (with `params.missing` as check keys), `PTW_TEAM_INDUCTION_INVALID` |
| `POST /workflow/steps/{stepId}/decisions` (engine, under the project) | `ptw:issue`, `ptw:authorise`, `ptw:renew` | 200 | `FORBIDDEN` (SoD), `PTW_PREREQUISITE_UNMET`, `PTW_CONFLICT_ACK_REQUIRED`, `PTW_NOT_RENEWAL_DUE`, `PTW_PAST_VALIDITY`, `PTW_VALIDITY_EXCEEDED`, `PTW_TOTAL_VALIDITY_EXCEEDED`, `STEP_NOT_OPEN`, `STALE_VERSION` |
| `POST /ptws/{id}/conflict-acks` | `ptw:issue` | 201 | `PTW_NOT_PENDING_CHECKS` |
| `POST /ptws/{id}/resubmit` | `ptw:submit` | 200 | `PTW_NOT_REJECTED`, `PTW_PREREQUISITE_UNMET` |
| `POST /ptws/{id}/accept` | `ptw:edit` | 200 | `PTW_NOT_ISSUED` |
| `POST /ptws/{id}/suspend`, `/lift-suspension` | `ptw:suspend` | 200 | `PTW_NOT_ACTIVE`, `PTW_NOT_SUSPENDED`, `PTW_PAST_VALIDITY` (a lift after `valid_to`), `FORBIDDEN` (the suspender lifting) |
| `POST /ptws/{id}/close` | `ptw:close` | 200 | `PTW_NOT_ACTIVE`, `FORBIDDEN` |
| `GET /ptw-board?locationId=` | `ptw:view` | 200 | `NOT_FOUND` (a scoping id) |
| `GET`, `POST /tbt-sessions`, `PATCH`, `POST .../{id}/attendance`, `POST .../{id}/close` | `tbt:view`, `tbt:create`, `tbt:edit`, `tbt:record_attendance` | 200, 201 | `TBT_NO_PRESENTER`, `TBT_NO_ATTENDEES`, `REFERENCE_INVALID`, `TBT_ALREADY_CLOSED` |
| `GET .../tbt-sessions/{id}/attendance` | `tbt:view_attendance` | 200 | `FORBIDDEN` (403) without `tbt:view_attendance`. With it, the rows that RLS allows (a grantee sees its own rows), never `404` for a missing grant |
| `GET`, `POST /induction-sessions`, `POST .../{id}/results` | `tbt:view`, `tbt:create`, `tbt:record_attendance` | 200, 201 | `REFERENCE_INVALID`, `INDUCTION_SESSION_CLOSED` |
| `GET`, `POST /observations`, `PATCH /observations/{id}` | `hse_observation:view`, `hse_observation:create`, `hse_observation:edit` | 200, 201 | `REFERENCE_INVALID`, `OBSERVATION_NOT_OPEN`, `MONEY_IN_TEXT` |
| `POST /observations/{id}/assign`, `/done`, `/close` | `hse_observation:assign`, `hse_observation:edit`, `hse_observation:close` | 200 | `OBSERVATION_PHOTO_REQUIRED`, `OBSERVATION_NOT_ASSIGNED`, `OBSERVATION_NOT_DONE`, `FORBIDDEN` (closing one's own action) |
| `POST /observations/{id}/raise-ncr`, `/raise-blocker`, `/hand-to-incident` | `ncr:create` and `ncr:issue`, the blocker permission, `incident:create` | 201 | `OBSERVATION_ALREADY_RAISED`, `REFERENCE_INVALID`, `FORBIDDEN` |
| `GET`, `PUT /midday-schedules/{year}`, `POST /midday-exemptions`, `POST .../{id}/approve`, `GET /midday-checks` | `midday_schedule:manage`, `midday_schedule:approve` | 200, 201 | `MIDDAY_EXEMPTION_BASIS_INVALID`, `MIDDAY_SCHEDULE_NOT_CONFIRMED` |
| `GET`, `POST /heat-logs` | `heat_log:view`, `heat_log:create` | 200, 201 | `HEAT_READING_REQUIRED`, `REFERENCE_INVALID` |
| `GET`, `POST /hse-inspections`, `POST .../{id}/submit`, `POST .../{id}/review` | `form_submission:create`, `form_submission:submit`, `form_submission:approve` | 200, 201 | `REFERENCE_INVALID`, `HSE_INSPECTION_NOT_SUBMITTED`, `FORBIDDEN` (the inspector reviewing) |
| `GET /hse/summary` | `hsekpi:view` | 200 | |

A hidden or missing record in a path is `404 NOT_FOUND`. A body id (location, wbs node, worker, attachment, template) that is missing or hidden is `422 REFERENCE_INVALID`.

### 6.4 Problem codes added to `packages/contracts`

All are `422` with the code at the top level. Each is added to `PROBLEM_CODES` with an English and an Arabic title and a test. None is generic and none is reused for a different condition.

`PTW_LEAD_TIME_NOT_MET`, `PTW_NOT_EDITABLE`, `PTW_PREREQUISITE_UNMET`, `PTW_TEAM_INDUCTION_INVALID`, `PTW_CONFLICT_ACK_REQUIRED`, `PTW_NOT_PENDING_CHECKS`, `PTW_NOT_REJECTED`, `PTW_VALIDITY_EXCEEDED`, `PTW_TOTAL_VALIDITY_EXCEEDED`, `PTW_NOT_RENEWAL_DUE`, `PTW_PAST_VALIDITY`, `PTW_NOT_ISSUED`, `PTW_NOT_ACTIVE`, `PTW_NOT_SUSPENDED`, `LIMIT_NOT_CONFIGURED`, `TBT_NO_PRESENTER`, `TBT_NO_ATTENDEES`, `TBT_ALREADY_CLOSED`, `INDUCTION_SESSION_CLOSED`, `OBSERVATION_NOT_OPEN`, `OBSERVATION_NOT_ASSIGNED`, `OBSERVATION_NOT_DONE`, `OBSERVATION_PHOTO_REQUIRED`, `OBSERVATION_ALREADY_RAISED`, `MIDDAY_EXEMPTION_BASIS_INVALID`, `MIDDAY_SCHEDULE_NOT_CONFIRMED`, `HEAT_READING_REQUIRED`, `HSE_INSPECTION_NOT_SUBMITTED`. `MONEY_IN_TEXT`, `REFERENCE_INVALID`, `NOT_FOUND`, `FORBIDDEN`, `VALIDATION_FAILED`, `STALE_VERSION`, `STEP_NOT_OPEN`, `PRECONDITION_REQUIRED` are existing.

## 7. Cross-cutting

### 7.1 My Work and notifications

Engine steps appear in My Work at once (ADR-0014 D7). Module tasks go out through E-03. Notifications are planned by the ADR-0015 planner from the outbox events with `canView` per recipient, and this module has no send call.

| Record | Work items and notices |
| --- | --- |
| Permit | Issue (issuer, 2 working hours), authorise, renew each morning, accept conditions (holder), a permit expiring today, a suspended permit (HSE officer) |
| Talk | A planned talk today (presenter), close with attendance |
| Induction | A session to record, an induction expiring in 14 days (a product default) |
| Observation | Assign (HSE officer), action due (assignee, High risk 24 hours), verify (HSE officer) |
| Midday | The alert before the window (mandatory class, cannot be turned off), an exemption to approve |
| Inspection | Review (HSE manager) |

Safety-critical alerts bypass quiet hours (spec 01 §5.3). Message text is a reference, a state and a location, never a name or a narrative.

### 7.2 Attachments (L-016, ADR-0007)

Every record takes attachments. Roles used: `rams`, `rigging_plan`, `rescue_plan`, `isolation_certificate`, `gas_test_reading`, `permit_photo`, `tbt_sheet_scan`, `tbt_content`, `observation_photo`, `corrected_photo`, `inspection_photo`, `midday_evidence`. Attachments inherit the parent's visibility. A photo attached to a GRT row inherits the grants. Faces are not photographed, and the form says so. Originals are never modified, EXIF and receipt time are kept.

### 7.3 Audit

Identifiers and hashes only. Actions in addition to the engine's `workflow.*`: `ptw.requested`, `ptw.checked`, `ptw.issued`, `ptw.authorised`, `ptw.activated`, `ptw.renewed`, `ptw.suspended`, `ptw.suspension_lifted`, `ptw.expired`, `ptw.weather_suspended`, `ptw.closed`, `ptw.conflict_acknowledged`, `tbt.closed`, `tbt.attendance_recorded`, `induction.recorded`, `induction.expired`, `observation.raised`, `observation.assigned`, `observation.done`, `observation.closed`, `observation.raised_to`, `midday.exemption_approved`, `heat.logged`, `hse_inspection.reviewed`, `hse.sod_refused`, `hse.denied`. Each carries request id, tenant, project, record id, state before and after, actor, `acting_for`, `row_version` and the signature id for signed steps. A view of an attendance sheet writes `tbt.attendance_viewed`. Free text is never copied into audit.

### 7.4 Dashboards and the progress report

| Widget (dashboards design) | Source | Notes |
| --- | --- | --- |
| W09 HSE KPIs | Incidents design (`HseReadPort`) | Unchanged |
| W10 Permits to work | `HseReadPort.permits` | Counts by type and status, permits expiring today, suspended permits by location. WSH, A2 and A4 |
| W19 Manpower and attendance | Not this design | |
| Open observations, talk coverage, induction validity (**requested widgets**, ids are the dashboards design's to assign) | `HseReadPort.observations`, `.talks`, `.inductions` | Open observations by risk and age, observations raised to an NCR, talks held against talks planned, a count of persons with a valid induction per employer organisation (counts only, no names), midday compliance days |

The progress report's HSE section reads the same port. The port returns counts, references and states, filtered to the viewer, and never a name, a reading's person, a medical value or an amount. The owner (developer) sees all of it (L-045 oversight). The government progress report has no verified owner template yet, so the inputs are a neutral read model.

### 7.5 Search and exports

Indexed fields: reference, type, status, location path, assignee organisation, risk rating, category, dates. Free text of a permit description and an observation is indexed for the viewer who may read the row, with English and Arabic tokenisation. A GRT row's person is never indexed. Exports (permit register, observation register, talk register without names, midday log) are ADR-0017 document jobs with `commercialScope: none` and contain WSH data only. An attendance sheet with names is a separate job for a grantee, with `dataClass: personal`.

### 7.6 Security notes

Server-side authorisation on every request, object level, deny by default. A hidden record is `404`. No route accepts file bytes. Rate limits on list and search endpoints, caps of 50 team members per permit, 200 attendees per talk and 200 items per checklist. A threat-model note is required before implementation (Std §7): it covers T-02 (party scope), the GRT grants, SoD on permits, and the weather suspension automation. A suspended permit blocks work, so a false weather suspension and a missed one are both safety-relevant and are logged with their cause.

### 7.7 Frontend (R1, mobile-friendly web)

Phone-first screens in `apps/web/src/features/hse/`: permit request wizard by type, issuer queue, permit board by location, renewal sheet, talk scheduler and attendance sheet, induction session sheet, observation form with camera and drawing pin, assignee worklist, midday board, heat log, inspection checklist. Targets of at least 44 px for gloves, high contrast for sunlight, RTL layout, every string in English and Arabic, loading, empty and error states with retry, axe in end-to-end tests, a route-level code-split chunk per feature inside the 200 KB budget.

## 8. Slice plan

Each slice is one PR under about 400 changed non-generated lines where possible, merged on green after an independent review with mutation checks. Migrations are forward-only, indexed and constrained, with a rollback note. Dependencies: tenancy, audit, project structure, policy service, outbox, the ADR-0014 engine, the notification planner, documents, `NumberingService`, `MoneyGuard`, the worker core (staff design), the forms builder, the blocker register, and the quality module's NCR use case.

| Slice | Content | Tests (first) |
| --- | --- | --- |
| H1 Foundation | Registry entries, fitness extension (no person column on WSH or GRT, no `OR`, no definer), problem codes, `MoneyGuard` calls, port fakes | Fitness self-tests, the visibility matrix |
| H2 Permit core | `ptw_types`, `ptw_permits`, `ptw_team_members`, `ptw_readings`, `project_hse_limits`, the evaluator, request, edit, submit | Evaluator golden vectors per type, `LIMIT_NOT_CONFIGURED`, lead time, induction block read under the caller's grants (an invisible result fails closed), `within_limit` is server-computed, the team table is GRT and a non-grantee reads only the WSH aggregate |
| H3 Permit decisions | `04.ptw` and `04.ptw_renewal` registrations, `ptw_checks`, `ptw_renewals`, `ptw_conflict_acks`, issue, authorise, accept, renew, suspend, lift, close, expiry sweep, weather stop, E-34, P-04 provider | Property tests for SoD on every actor pair with delegation, mutation checks on the engine constraint, the domain guard and the `CHECK`, expiry sweep with an injected clock (including `requested`, `pending_checks` and `rejected` permits), `Rejected` resubmitted as cycle n+1 with no orphan instance, renewal updates `valid_to` within `max_valid_days`, the Asia/Dubai business date at midnight UTC boundaries, race tests (suspend against authorise, expiry against renew, expiry against lift, weather stop against accept, two renewals the same day), a default one-day type renewed on day 2 and day 3, a renewal refused by `max_total_days`, the renewal boundary (at `valid_to` minus one second succeeds, at or after `valid_to` it is refused with `PTW_PAST_VALIDITY`), a suspended permit expiring with a system withdraw and a lift after `valid_to` refused, subcontractor holder has no renew or close, conflict acknowledgement, E-34 in the same transaction |
| H4 Talks and inductions | `tbt_topics`, `tbt_sessions`, `tbt_attendance`, `induction_sessions`, `induction_results`, E-35, grants through the platform function | `presenter_asserted` needs no co-sign and is refused as roster evidence, a non-deployed person is `REFERENCE_INVALID`, a viewer without a grant gets `404`, E-35 on expiry |
| H5 Observations | `observations`, `observation_reporters`, `observation_links`, assign, done with photo, close (not the assignee), raise to NCR, blocker or incident | Foreman raises for a crew and the audit names the foreman, a labourer path does not exist, High-risk 24 hours, photo required, no duplicate raise |
| H6 Inspections | `hse_inspections` (WSH), `hse_inspection_forms` (GRT), forms-builder templates, review, failed-item observation (`observations.source`, `observation_links.inspection_id`) | Review by the inspector refused, counts only through the GRT sibling, a non-grantee sees the WSH row without counts |
| H7 Midday and heat | `midday_schedules`, `midday_exemptions`, `midday_checks`, `heat_logs`, the daily job, rule-pack read | A date outside the period raises no alert, an invalid basis is refused, the check runs before the window, no band shown without a source |
| H8 Read port and widgets | `HseReadPort` extension, P-06 provider, search registration, register jobs | No name or amount in any response, a hidden permit is not counted |
| W1 to W4 Web | Permits, talks and inductions, observations, inspections and midday | Component tests, axe, keyboard pass, RTL and locale parity, one end-to-end journey each |

Test discipline: injected clock and ids, deterministic data, no sleeps, coverage at or above 80% on domain and application layers. Integration tests run only in CI.

## 9. UAE regulatory claims

Checked on **2026-12-07** against official pages that were reachable from this environment. Anything not checked is **UNVERIFIED** and must not be seeded as a default value (spec 04 §7 seeding policy).

| ID | Claim | Status | Source |
| --- | --- | --- | --- |
| R-A | Midday work ban in the open air from **15 June to 15 September every year**, **12:30 to 15:00**, with the employer obligations of shade, cooling, drinking water and first-aid equipment, and the exemption for laying asphalt or pouring concrete where postponing is not feasible | **Verified** on the MoHRE page, 2026-12-07 | <https://www.mohre.gov.ae/en/guidance-and-awareness-portal-new/the-midday-break> (also spec 04 UAE-1) |
| R-A2 | Further exemptions: urgent work to prevent hazards or repair failures affecting the public (such as water supply disruptions), and work that needs a permit from a government authority because of its impact on traffic flow. The page cites **Article 3 of Ministerial Resolution No. 44 of 2022** and the midday-ban section of **Administrative Decision No. 19 of 2023** as the instruments | **Verified** on the u.ae page, 2026-12-07. The article texts were not read | <https://u.ae/en/information-and-services/jobs/workplace-regulations/health-and-safety-at-workplace> |
| R-B | The page cites Article 3 of Ministerial Resolution No. 44 of 2022 and the midday-ban section of Administrative Decision No. 19 of 2023 as the instruments | **Verified** that the page cites them. The article text was not read | <https://u.ae/en/information-and-services/jobs/workplace-regulations/health-and-safety-at-workplace> |
| R-C | An injury or death at work must be reported to MoHRE **within 48 hours** of the incident | **Verified**, 2026-12-07 | same u.ae page (incidents design owns the notice) |
| R-D | Every construction establishment with **100 or more workers** must appoint a qualified Occupational Health and Safety Officer. Establishments with **50 or more workers** must keep a system recording injuries and occupational diseases | **Verified** on the page, 2026-12-07 | same u.ae page |
| R-E | Penalty of AED 5,000 per worker, up to AED 50,000, for a midday-ban breach | **UNVERIFIED for 2026.** Official only for 2025 per spec 04 UAE-2. Not used by this design | spec 04 §7 |
| R-F | Dubai Municipality or OSHAD requirements for permits to work: required permit types, validity, who may issue, gas-test limits, fire-watch duration, isolation rules | **UNVERIFIED.** The Dubai Municipality Code of Construction Safety Practice URL returned a web page and not the Code text when fetched on 2026-12-07. The OSHAD site was not reachable. The six permit types and the checks of 4.1 are **spec 04 §5.5 and product defaults**, not a statutory list | not reached |
| R-G | Numeric heat-stress bands (TWL, WBGT, heat index) and the controls per band | **UNVERIFIED** (spec 04 UAE-3). The product stores readings and the project's own limits only and shows no band without a source | none |
| R-H | Toolbox talk and induction frequency, content and record-keeping duties under DM or OSHAD | **UNVERIFIED.** `valid_for_days` and attendance duties are project settings | none |
| R-I | The midday-break approver and one-day exemption validity | **Product policy**, not a MoHRE rule (spec 04 R-30). The design labels it so in the UI and the API | spec 04 |

Rule-pack key: `hse.midday_break` (dates, hours, the allowed exemption list, and the instrument references), seeded from R-A and R-A2 with their sources and effective-dated, with a yearly confirmation task. No permit rule is seeded from R-F. A project or tenant completes any limit with its own source note before it counts.

## 10. Open questions, catalogue requests and event requests

### 10.1 Business questions for the owner

| # | Question |
| --- | --- |
| HQ-B1 | Who may issue and authorise permits on a project: only the main contractor's HSE roles, or also the consultant's HSE adviser as a second signer for the highest-risk types (confined space, lifting)? The design lets the main contractor issue and, for two-role types, a second authorised person authorise, and gives the consultant adviser suspension only |
| HQ-B2 | Does the owner want the observation-to-NCR path automatic for High-risk unsafe conditions that stay open past their due date, or always a person's choice? The design makes it a person's choice |

### 10.2 Questions for the leader

| # | Question |
| --- | --- |
| HQ-T1 | **Resolved by the leader:** the authority design wins. HSE references only its `authority_inspections` (section 1.2). The quality design 2.5.1 still defines a duplicate table and is the leader's to reconcile |
| HQ-T2 | **Resolved:** GRT for `induction_results` and `tbt_attendance`, one grantee set (the employer, the host and the contracting chain), `record_type` values registered in the grant registry, the platform grant function the only writer, no HSE definer |
| HQ-T3 | "Issuer is not the holder" is added to spec 04 §3.4, which names only issuer and authoriser |
| HQ-T4 | R1 accepts a presenter-asserted induction on a permit team list. R-33 restricts safety-critical rosters to device-verified evidence only once devices ship (R2). Confirm |
| HQ-T5 | **Resolved to one narrow request:** add the reason codes `expired` and `superseded` to ADR-0014's `systemWithdraw` list (a weather stop only suspends, so it needs none). No new primitive and no conditional-step request |
| HQ-T6 | **Resolved:** no `StaffReadiness` port. The induction check reads HSE's own GRT `induction_results` under the caller's grants. Competency warnings wait for R2 |
| HQ-T7 | A permit expiry and a weather suspension are system writes with no engine step. Confirm that is not a deemed outcome under ADR-0014 D5 |
| HQ-T8 | The `worker_id` core is in R1 (staff design §14), so R1 team lists use ids, not the named-person fields of spec 04 R-24 and G-26. Confirm and update G-26 |

### 10.3 Catalogue requests (resource, action)

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

No new permission string is used. Requests only for gaps:

| # | Request | Why |
| --- | --- | --- |
| C-1 | The blocker creation and view permissions of spec 01 U-38 (CR-5 in PR #79) | Raising a blocker from an observation |
| C-2 | Resource `ptw`, action `accept` or reuse `ptw:edit` | The holder's acceptance of conditions. This design reuses `ptw:edit` |
| C-3 | Confirm `tbt:record_attendance` for induction results, since the catalogue note says `tbt` covers inductions | Section 3.3 |
| C-4 | Ceiling check: the consultant class holds `ptw:view` and `ptw:suspend` only, which matches the design. The consultant HSE adviser holds no `ptw:authorise` (HQ-B1) | |

### 10.4 Event, port and integration-map requests

| # | Request |
| --- | --- |
| R-1 | E-35 payload: carry `subjectKind` (`user` or `worker`) and the id in `worker_ref`, as the staff design consumes them |
| R-2 | A `HseReadPort` extension for permits, observations, talks and inductions (section 7.4), and dashboard widgets for open observations, talk coverage and induction validity, with ids assigned by the dashboards design |
| R-3 | Add `observation` and `permit` to the blocker register's `source_kind` list. Until then `manual` with `refType` and `refId` |
| R-4 | A numbering code for an HSE inspection (`HINS`, proposed) and for a talk and an induction, checked for uniqueness across specs |
| R-5 | `Incidents.createFromObservation` in the incidents design |
| R-6 | A template key `04.observation` (section 5) in the integration map section 2 |
| R-7 | The tracker of statutory dates for the HSE officer requirement (R-D) is the staff design's domain, not this design |

### 10.5 Unverified facts and deviations

- ADR-0014 (PR #43), ADR-0015, ADR-0017, the blocker register, the incidents design (PR #91), the staff design (PR #93) and the dashboards design are read as drafted. `MoneyGuard`, `NumberingService` and the platform grant function are assumed. ADR-0014 on `main` already has `systemWithdraw`.
- Every statutory claim of section 9 not marked **Verified** is UNVERIFIED.
- Additions to the spec: the "issuer is not the holder" rule, `ptw_types` as tenant data, the `04.observation` template, the `HINS` code.
