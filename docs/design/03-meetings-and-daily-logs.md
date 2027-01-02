# Design 03: Meetings and daily site logs (R1)

- **Status:** Draft, written by a worker session for the leader. Implementers follow it slice by slice (section 8).
- **Spec:** `docs/product/modules/03-planning-progress-and-meetings.md`, the R1 meetings and daily-log scope only. Where this design and the spec differ, section 9.5 lists the spec edits needed. Until they land, this design is the intended behaviour.
- **Decisions it builds on:** ADR-0004 (modular monolith, module `site`), ADR-0005 and its Amendments 1, 2 and 4 (tenancy, table classes TEN, WSH, GRT and PRV, party scope), ADR-0007 (attachments), ADR-0010 D2 (QR sign-in), ADR-0013 (outbox, thin events), ADR-0014 (approval engine, PR #43, proposed), ADR-0015 (My Work and notifications, PR #59), ADR-0016 (search, PR #63), and the blocker register design in the same PR (`docs/design/blocker-register.md`).
- **Owner instruction L-045 (relayed by the leader):** the owner reads the latest issued weekly minutes on their dashboard (section 2.7a), and a weather stoppage with its hours lost is recorded in the daily log and can support a delay and EOT claim that the variations and EOT design (R1, PR #83) consumes through a port (section 2.4a).
- **Ledger:** L-016 (attachments on every record), L-023 (every party is first class), L-024 (weekly site meetings), L-026 (RBAC plus ABAC), and the owner rulings the leader relayed: L-041 (actions go to an organisation and optionally a person, party-tagged notes, the cross-party blocker register, daily logs link blockers, inspections and meetings shown to the people involved) and L-042 to L-044 (scope ends at handover, login parties only). L-041 to L-044 are in `docs/LEDGER.md`. Their text on actions, blockers and login parties reached this design as the leader's task messages, and the ledger entries are the authority.
- **Leader rulings applied (2026-12-07):** R1 camelCase JSON, R2 `If-Match` and `rowVersion`, R3 409 only for the concurrent-change family and 422 with a specific code for every other rule, R4 404 and `REFERENCE_INVALID`, R5 project routes, R6 the platform idempotency store (`docs/api/conventions.md`, PR #71), R7 no money outside CON records, R8 one shared piece per job.
- **Not covered:** progress entries, verification, certification and the live-report snapshot (a separate design; section 7.6 lists only the inputs this module supplies), schedule, baselines and EVM (R2), the blocker register itself (`docs/design/blocker-register.md`, platform), UI layouts (the web slices follow spec 03 section 8), the signature and stamp format, the engine internals (ADR-0014).

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 1. Scope

### 1.1 In scope for R1

BP ids come from `docs/product/TRACEABILITY.md`. Spec section numbers are spec 03 unless stated.

| Area | Spec sections and ids | What R1 builds |
| --- | --- | --- |
| A. Daily site report (DSR) core | BP-5.3.1; §4.2, §5.1; R-1, R-4, R-32; AC-1, AC-2, AC-9, AC-9a | One report per project, day, reporting organisation and location scope, with a section per reporting organisation, the lifecycle Draft, Submitted, Returned, Counter-signed, Locked, amendments after lock |
| B. Weather | BP-5.3.1a; U-17; R-2, R-3, R-31; AC-3, AC-4; P-11, E-19 | Provider port with a manual adapter, hourly observations, a daily weather summary on the report, a mandatory manual override with a reason, the `WeatherDays` read port |
| C. Manpower and equipment | BP-5.3.1b, BP-5.3.1c | Headcount by trade and organisation, equipment by category and status with hours. Summaries are computed at read time |
| D. Work done and photo evidence | BP-5.3.1d; U-18; R-6, R-7, R-8; AC-5, AC-6, AC-7 | Work lines per location and activity, photo capture records with three times, GPS, geofence result and hash |
| E. Hindrances, visitors, safety notes, blockers | BP-5.3.1e; L-041 | Hindrance lines, visitor log, notes, and links from a daily log to the blockers met that day |
| F. Day locking and gaps | R-4; AC-9, AC-10 | Lock sweep, locked hash, amendments, late entry rule, gap calendar and overdue alerts |
| G. Offline-tolerant R1 web | U-57; spec §8 intro | Draft queue on the device with idempotent replay. Limits are in section 3.2.5 |
| H. Meeting series and calendar | U-15; L-024; AC-21; U-44 (meetings half) | Series with recurrence, occurrences with gap-free numbers, holiday prompt, invitation files, "meetings I am in" query, and the `CalendarSource` for meetings that feeds the combined calendar (`docs/design/dashboards-and-reports.md` section 11) |
| I. Agenda and attendance | §5.2, §8.4; R-28; AC-22, AC-23; P-06 | Auto and manual agenda items with a permission-aware snapshot, attendance with external guests |
| J. Minutes, decisions, comments, approval | §5.2; R-27; AC-25, AC-26, AC-27, AC-31 | Immutable minutes versions, party-tagged items, decisions with a contractual flag, comment cycle, approval through the engine, deemed acceptance |
| K. Distribution and acknowledgement | §4.4 `mom_distribution`; AC-28 | Distribution as a spec 02 transmittal, one per audience |
| L. Actions and carry-forward | §5.3; R-25, R-26; AC-24, AC-29, AC-30; L-041 | Actions for an organisation and optionally a person, carry-forward, re-dating, verification, My Work and role-dashboard feed |
| L2. Latest issued minutes for the owner | L-045 | `LatestMinutes.get` and `GET P/minutes/latest`, developer-class copy grants at issue (2.7a) |
| E2. Weather stoppage evidence | BP-5.3.1a, BP-5.3.1e; L-045; U-23; consumer: the variations and EOT design (R1, PR #83) | Stoppage fields on hindrances, `SiteDelayEvidence.query` (2.4a) |
| M. Progress-report inputs | U-16; §7.6 sections 6 to 10, 13, 15 | A read port that returns DSR-derived data for the live report (section 7.6) |

Cross-cutting R1 items: attachments on every record (L-016), audit, My Work items, notifications, search fields, bilingual EN and AR content and output, calendar dates in Asia/Dubai.

### 1.2 Deferred (not built in this design)

| Item | Spec reference | Why and when |
| --- | --- | --- |
| Worker-level attendance, `plant_asset_id`, `operator_certified_flag` | BP-5.3.1b, BP-5.3.1c, §4.2 | R3 (spec 06). The columns are reserved and unused. R1 manpower is reported headcount |
| Labourer attendance, kiosks, QR sign-on | spec 01 §10, ADR-0010 | R2. No part of this design needs a labourer to touch a device |
| `schedule_activity_id`, `boq_item_id` on work lines | §4.2 | R2. Nullable uuid columns with no foreign key until the owner tables exist |
| `delay_event` table, automatic hindrance-to-delay linking, evidence chain, EOT pack | §5.5, U-23, E-23 | R2. The catalogue grants `delay_event:*` only from R2. R1 keeps `dsr_hindrances` as the record, and `delay_event_id` is a reserved nullable column. The `causeClass` values on a hindrance follow the canonical set of the blocker design, section 2.2a. Question Q-3 |
| Photo timeline, 360 degree and drone kinds | U-20 | R2. `photo_captures.kind` has only `photo` in R1 |
| Native offline apps | spec 01 §8.10 | R2. R1 web has the limited draft queue in section 3.2.5 |
| Progress entries from DSR lines, verification, report freeze and certification | §4.3, §5.4 | The progress design. This module supplies `dsr_work_lines` and the read port in section 7.6 |
| Heat index calculation | R-31 | Needs the formula decision (spec 03 §13.2 item 4). The column is reserved |
| AI drafting of minutes and DSR (U-34) | §11 | Later. R1 keeps the inputs: recordings and voice notes as attachments, agenda snapshot, linked records |
| Comment translation (U-58), email-in and call log (U-59) | UPGRADES | R2 |
| The combined calendar and the per-user `.ics` feed (U-44) | `docs/design/dashboards-and-reports.md` section 11 | **R1, owned by the dashboards design.** This design supplies the meetings half: the `CalendarSource` for meetings, `GET /v1/me/meetings` and the invitation file format. The subscription feed, which this table listed as R2, moved to R1 by the leader's ruling on U-44 |
| Blocker entity, responsibility matrix, dashboard widgets | U-38, U-39, U-40, U-41 | The register is designed in `docs/design/blocker-register.md` (platform). This design supplies the links (section 2.9). The matrix and the widgets belong to other designs |
| Delivery lines on the daily log | U-51 | **The delivery log and site stock lite are R1 and live in `docs/design/deliveries-and-site-stock.md`** (this row said "R3. R1 has no delivery lines" and is superseded). The daily report still carries no delivery lines. A delivery problem is recorded as a hindrance or a blocker of category `material`, and either can link a delivery through a record link |
| Chat | ADR-0020 | A chat message is not a formal record. A message is converted into a minutes item or an action through the normal create routes, with the message recorded as a link. The message side belongs to ADR-0020 |
| Authority portals, filing | §5.4, §10 | Not part of meetings and daily logs |

## 2. Data model

### 2.1 Conventions

**Code layout.** One NestJS module `site` in `apps/api/src/modules/site/` (INTEGRATION_MAP §1 names it), with sub-modules `weather`, `daily-reports`, `meetings`, `minutes`, `actions` and `report-inputs`. Each follows Standards §2: transport, application, domain, infrastructure. Domain code is pure: state-machine guards, lock-hash canonicalisation, geofence arithmetic, recurrence expansion, carry-forward selection, deferral counting. Other modules reach this one only through its public ports and events (ADR-0004). The build order in INTEGRATION_MAP §1 puts `site` above `platform` and below `documents`, so `site` never imports `documents`. Where `site` needs something from `documents` it owns an interface and `documents` registers the implementation (section 5.3). Schema files live in `apps/api/src/platform/database/schema/site/` and follow `projects.ts`: Drizzle, `pgPolicy`, `.enableRLS()`, and a hand-written `FORCE ROW LEVEL SECURITY` in the migration.

**Table names** are plural `snake_case` to match the code (`projects`, `wbs_nodes`). Prose names the entity in the singular.

**Types.** `uuid` ids, `timestamptz` (UTC) for instants, `date` for calendar dates in Asia/Dubai, `text` plus `CHECK (... IN (...))` for enums, `numeric` for measured values (never `float`), `jsonb` only for facts never queried by field. No money column exists in this module.

**Common envelope.** Every table has the envelope of spec 01 §4.1: `id`, `tenant_id`, `project_id`, `owner_org_id`, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version integer NOT NULL DEFAULT 1`, and `deleted_at` where drafts exist. Every unique index and every foreign key starts with `tenant_id`, and with `project_id` on project tables. Every foreign key is composite, as Amendment 2 section 7 requires. A table with a `ref` has a partial unique index `(tenant_id, project_id, ref) WHERE deleted_at IS NULL`, and a CHECK that only a never-issued draft may carry `deleted_at`, so a number is never reused (the leader ruling on partial unique indexes and spec 01 section 4.3 are both met).

**Optimistic concurrency.** Every update is `UPDATE ... SET row_version = row_version + 1 WHERE id = $1 AND row_version = $2`. A zero-row result is `409 STALE_VERSION` (R3). The client sends the version in `If-Match`, the response carries `rowVersion` and an `ETag`, and no version field travels in a request body (R2). A missing `If-Match` on a versioned write is `428 PRECONDITION_REQUIRED` (conventions section 5.2).

**Table classes and RLS.** Every table declares one class in the schema registry that the fitness test reads. `ENABLE` plus `FORCE ROW LEVEL SECURITY` on all of them, with the canonical tenant predicate `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid`. The class predicates are as in ADR-0005 Amendment 2. Policies contain no `OR`.

| Class | Used here for | Why |
| --- | --- | --- |
| TEN | Agenda templates, numbering inputs if the platform lacks them | Tenant-wide configuration |
| WSH | The whole DSR family, weather, project settings | Amendment 2 lists daily reports as WSH. Site status follows the project (PARTIES §1 item 4). Subcontractor isolation (R-5, AC-8) is enforced by a mandatory visibility argument on every repository method, plus a generated test per route (ST-05). See section 2.2 |
| GRT | Meeting series, meetings, agenda items, minutes items, comments, renditions, actions and their children | Meetings differ in who may see them (a client-only series, a restricted item, a party tag). Grants carry that in the database, so a missed predicate cannot leak a restricted item |
| PRV | None in R1 | Nothing here is private to one party. Visitor names are GRT (section 2.4) |

**Grants.** This module never writes `record_party_grant`. It calls the tenancy functions `grantRecordParty(recordType, recordId, orgId, role)` and `revokeRecordParty(...)` (the exact names belong to the tenancy slice) in the same transaction as the business change. Roles are `originator`, `addressee`, `reviewer`, `copy`. A GRT table that is a child of a grant-carrying root names its parent in the registry (a "family"), and the restrictive policy checks the parent's grant. The registry change is dependency D-2.

**Language.** Titles are `title_en` and `title_ar` (at least one non-blank, CHECK). Free text such as a minute, a comment or a note is `text` plus `lang` (`en` or `ar`). Enum labels live in the i18n catalogue.

**Sensitivity.** Fields are S0 to S4 as in spec 01 section 3.5. Visitor and guest names are S3, stored through the platform field-encryption helper, never in logs, audit, events or search. GPS coordinates are S3 when they reveal a person's movement and are masked by the serializer (spec 03 section 4.6).

**Migrations** are forward-only, one per slice, indexed on every foreign key, with a restore note. Naming: `NNNN_site_<slice>.sql`.

### 2.2 Why the DSR family is WSH and how subcontractor isolation holds

Amendment 2 places daily reports in WSH. The spec asks for more than WSH gives by itself: a subcontractor must not see another subcontractor's lines (R-5, AC-8). This design closes the gap in two layers and says plainly which layer is weaker.

1. **Row ownership.** Every section and line carries `owner_org_id`, the organisation that entered it. A composite foreign key `(tenant_id, section_id, owner_org_id)` makes a line's owner equal its section's owner, so ownership cannot drift.
2. **A mandatory visibility argument.** Every repository method that reads `dsr_sections` or a line table takes a `PartyVisibility` value, produced only by the policy service. For a subcontractor-class caller it is `{ ownerOrgIds: [party_org_id] }`. For every other login class it is `{ all: true }`, still narrowed by A4 location scope and A3 trade where the role carries them. A method without the argument does not compile. A generated test per route (ST-05) calls each read route as subcontractors S1 and S2 and asserts that S2's rows never appear for S1, in lists, counts, totals, search and exports.
3. **The weaker point.** The database does not enforce layer 2. A hand-written query that skips the repository would bypass it. The fitness test therefore fails the build if code outside the repository files references a DSR table (the same style as the engine-table check in ADR-0014 D1). Promoting sections to GRT is possible later. The leader accepted this for R1 on condition that the build check is a **required fitness test**, listed in the registry with the repository file list. Promoting sections to GRT stays possible later (Q-4).

**Visitor names (leader ruling).** A visitor's name is personal data (S3). It does not sit on the WSH row. The WSH row `dsr_visitors` keeps the visiting organisation, the party class, the purpose, the times and a headcount. The name sits in a GRT child, `dsr_visitor_names`, readable by the organisation that recorded it (originator), the compiling organisation, the main contractor and the supervision consultant. Other parties see the organisation, the purpose and the count only (spec 03 section 4.6).

### 2.3 Settings and weather

**`site_project_settings`** (WSH, one row per project, created with the project): `submit_due_time` (default 18:00), `overdue_alert_time` (default 20:00), `review_wd` (1), `countersign_wd` (2), `lock_wd` (3), `backfill_wd` (3), `geofence_buffer_m` (100), `time_skew_minutes` (10), `dsr_granularity` (`site` or `location`, frozen once a report exists), `required_reporter_org_ids uuid[]` (organisations expected to compile a DSR each working day, default the main contractor participants), `weather_provider_key` (default `manual`), `weather_station_id` null, `max_station_distance_m` (25000). Every default is a product default, configurable, not a legal value. Edit permission: `project:edit` (spec 01). Changing them needs `project:edit_site_settings`. The host company and the client may always; a contractor only while the project has no more than one active main contractor.

**`weather_observations`** (WSH): `observed_at timestamptz`, `source` (provider key), `station_id`, `distance_to_site_m integer`, `temperature_c numeric(4,1)`, `humidity_pct numeric(4,1)`, `heat_index_c numeric(4,1) NULL`, `heat_index_formula_version text NULL`, `wind_speed_kmh numeric(5,1)`, `visibility_m integer`, `rain_mm numeric(5,1)`, `events text[]` (CHECK: each of `rain`, `sandstorm`, `fog`, `thunderstorm`), `raw_payload_hash char(64)`, `fetched_at`. Unique `(tenant_id, project_id, source, station_id, observed_at)`, so a repeated fetch inserts nothing (`ON CONFLICT DO NOTHING`). Provider data only. A manual entry is never a row here (it is on the DSR, below), so `WeatherDays` and the EOT use never mix typed values with station readings.

**`dsr_weather_summaries`** (WSH, one per report, `UNIQUE (tenant_id, report_id)`): `basis` (`provider` or `manual`), `min_temp_c`, `max_temp_c`, `max_humidity_pct`, `max_wind_kmh`, `rain_mm_total`, `events text[]`, `observation_count integer`, `station_id`, `distance_to_site_m`, `captured_at`, `override_reason text NULL`, `entered_by`. CHECK: `basis = 'manual'` requires a non-blank `override_reason` (R-2, R-3). A provider summary is computed from the observations of that Dubai calendar day when the author opens or submits the report. The summary records the count and the time window, not foreign keys to every hour.

### 2.4 Daily site report

**`daily_site_reports`** (WSH). `owner_org_id` is the reporting (compiling) organisation.

| Column | Type | Notes |
| --- | --- | --- |
| `report_date` | date | The site calendar date in Asia/Dubai, not the UTC date of upload (R-32) |
| `location_id` | uuid NULL | An `lbs` node of level plot, zone or building. NULL means the whole site |
| `location_key` | uuid, generated, stored | `coalesce(location_id, '00000000-0000-0000-0000-000000000000')`. Lets the unique index treat the whole site as one value |
| `ref` | text | `DSR-<project>-<yyyymmdd>-<org-code>`, plus `-<location-code>` when `location_id` is set. Derived from the key, so it needs no counter and is never reused |
| `status` | text | CHECK in `draft`, `submitted`, `returned`, `countersigned`, `locked` |
| `site_status` | text | `working`, `partial`, `stopped` |
| `stop_reason` | text NULL | NOT NULL when `site_status <> 'working'` (CHECK) |
| `shift_pattern`, `working_hours_start`, `working_hours_end` | text, time, time | |
| `summary_text`, `lang` | text | The compiler's narrative |
| `weather_basis` | text NULL | `provider` or `manual`, copied from the summary. CHECK `status IN ('draft','returned') OR weather_basis IS NOT NULL`, so a submitted report without weather cannot exist (R-2 in the database) |
| `late_entry`, `late_reason` | bool, text | Section 3.3 backfill rule. CHECK `NOT late_entry OR late_reason IS NOT NULL` |
| `submission_no` | integer | 0 until the first submit, then the engine cycle number |
| `submitted_at`, `submitted_by` | | Server time |
| `lock_due_at` | timestamptz NULL | `addBusinessTime(submitted_at, lock_wd)` from the calendar service, set at each submit |
| `countersigned_at` | timestamptz NULL | May be set after lock (section 3.2) |
| `locked_at`, `locked_hash` | timestamptz, char(64) | Both NOT NULL when `status = 'locked'` (CHECK) |
| `amendment_count` | integer | Drives the amendment banner |
| `workflow_instance_id` | uuid NULL | Plain id, never a foreign key into engine tables (ADR-0014 D1) |

**One report per project, location and day, safe under concurrency.** The arbiter is the database:

```sql
CREATE UNIQUE INDEX daily_site_reports_key_uq
  ON daily_site_reports (tenant_id, project_id, report_date, owner_org_id, location_key)
  WHERE deleted_at IS NULL;
```

A report covers every trade, so a role limited to disciplines opens it and writes its own company's section whatever the setting. The limit counts for each line of work: a line names its discipline, and a person limited to disciplines writes only lines of theirs (a line that names none is refused to them). The limit by place counts for the report of a place and for every line.

The spec says one report per project, day and reporting organisation (R-1). The leader brief adds the location. The index has both, so a project in `site` granularity (default) has one report per organisation per day with `location_id` NULL, and a project in `location` granularity has one report per organisation, location and day. The setting `dsr_granularity` fixes which, and the create path rejects a mismatch with `VALIDATION_FAILED`. Nested locations (a report for Tower A and another for Tower A level 3) would double-count manpower. The create transaction therefore takes `pg_advisory_xact_lock(hashtextextended(tenant || project || report_date || owner_org_id, 0))` and rejects a location that is an ancestor or a descendant of an existing report's location for that organisation and day with `DSR_DUPLICATE`. The advisory lock is per key, so unrelated days and organisations never wait on each other.

Two entry points, both safe when raced:

- `POST` creates, and a unique-index violation is mapped to `422 DSR_DUPLICATE` (AC-2, R3). The error carries the existing report's id only if the caller may see it. The response is otherwise the same, so a hidden report cannot be told from no report.
- `PUT .../daily-reports/by-key/{report_date}` is "ensure". It runs `INSERT ... ON CONFLICT (...) DO NOTHING RETURNING id`, and on no row it selects the existing one. Two tabs, a retried request and the pre-create job all converge on one row. This is what "today's DSR is pre-created as Draft" (spec §8.1) uses, and the pre-create job is allowed to lose the race.

A trigger blocks `DELETE` for all roles, and blocks any `UPDATE` once `status = 'locked'` except the columns `amendment_count`, `countersigned_at`, `row_version` and `updated_*` (R-4). Soft delete (`deleted_at`) is allowed only while `submission_no = 0`.

**`dsr_sections`** (WSH): one per reporting organisation per report. `owner_org_id` is the section's organisation. Columns: `report_id`, `is_compiler_section bool`, `status` (`draft`, `submitted`, `returned`, `not_reporting`), `not_reporting_reason`, `submitted_at`, `submitted_by`, `no_activity bool`, `summary_text`, `lang`. `UNIQUE (tenant_id, report_id, owner_org_id)`, `UNIQUE (tenant_id, id, owner_org_id)` (for the line foreign keys), and a partial unique `(tenant_id, report_id) WHERE is_compiler_section`. A deferred constraint trigger checks that the compiler section's organisation equals the report's. The compiler section is created in the same transaction as the report. A subcontractor creates its own section (`POST .../sections`). A subcontractor DSR "rolls into" the main contractor's report (spec §4.2) because its section hangs off that report.

Line tables, all WSH, all with `section_id`, `owner_org_id`, a composite foreign key `(tenant_id, section_id, owner_org_id)`, and `client_id uuid NULL` with a partial unique `(tenant_id, section_id, client_id) WHERE client_id IS NOT NULL` (the offline replay id, section 3.2.5, conventions section 4.5):

| Table | Columns beyond the envelope | Constraints |
| --- | --- | --- |
| `dsr_manpower_lines` | `trade_id`, `headcount integer`, `hours_each numeric(4,1)`, `location_id NULL`, `wbs_node_id NULL`, `source` (`reported`; `attendance_derived` from R3) | `headcount` 0 to 100000, `hours_each` 0 to 24. Unique `(tenant_id, section_id, trade_id, location_key)` so one trade has one line per location |
| `dsr_equipment_lines` | `plant_category text`, `plant_asset_id NULL` (R3, no foreign key), `quantity integer`, `status` (`working`, `idle`, `breakdown`, `standby`), `hours_working`, `hours_idle`, `hours_breakdown numeric(4,1)`, `operator_certified_flag NULL` (R3) | The three hour columns sum to at most `24 * quantity`. `plant_category` is validated against the enum in `packages/contracts` that spec 06 owns (assumption A-3) |
| `dsr_work_lines` | `wbs_node_id NULL`, `work_type_text NULL`, `location_id NOT NULL`, `description`, `lang`, `quantity_done numeric(14,3) NULL`, `uom NULL`, `progress_delta_pct numeric(5,2) NULL`, `milestone_step_id NULL`, `schedule_activity_id NULL` (R2), `boq_item_id NULL` (R2) | CHECK `wbs_node_id IS NOT NULL OR work_type_text IS NOT NULL` and `progress_delta_pct` 0 to 100 (R-6). The WBS node must be of type `activity` (checked through the structure port) |
| `dsr_hindrances` | `category` (`access`, `information`, `material`, `authority`, `weather`, `third_party`, `employer_instruction`), `description`, `lang`, `start_at`, `end_at NULL`, `hours_lost numeric(4,1) NULL`, `crew_idle_count integer`, `cause_class text` (CHECK in `owner`, `consultant`, `main_contractor`, `mep_contractor`, `subcontractor`, `supplier`, `authority`, `neutral`, `unknown`, the canonical set of the blocker design section 2.2a), `neutral_cause text NULL` (required when `cause_class = 'neutral'`, NULL otherwise: `weather`, `force_majeure`, `other`), `cause_authority_kind text NULL` (required when `cause_class = 'authority'`, the authority kinds of PARTIES: `municipality`, `civil_defence`, `utility`, `telecom`, `planning_or_free_zone`, `roads_transport`, `security_regulator`, `land_department`), `weather_event text NULL` (`rain`, `sandstorm`, `extreme_heat`, `wind`, `fog`, `thunderstorm`), `location_id NULL`, `delay_event_id NULL` (R2, no foreign key) | CHECK `end_at IS NULL OR end_at >= start_at`. CHECK `category <> 'weather' OR (weather_event IS NOT NULL AND hours_lost IS NOT NULL AND cause_class = 'neutral' AND neutral_cause = 'weather')`. CHECK `(cause_class = 'neutral') = (neutral_cause IS NOT NULL)`. There is no `mixed` cause: concurrent causes are separate rows with overlapping times. CHECK `category <> 'authority' OR cause_class = 'authority'`. The link runs one way: a hindrance of another category may still have the cause class `authority` (an access delay caused by a utility). The cause class is evidence only: it blames nobody and entitles nobody to time or money, which the EOT record decides (L-045, `docs/design/blocker-register.md` section 2.2a). A weather stoppage is never raised as a blocker. `hours_lost` is 0 to 24 and counts working hours stopped, not clock time. Trades are rows in `dsr_hindrance_trades (hindrance_id, trade_id)` |
| `dsr_visitors` | `visitor_organisation`, `visitor_org_id NULL`, `party_class`, `headcount integer` (at least 1), `purpose`, `time_in`, `time_out NULL` | CHECK `time_out IS NULL OR time_out >= time_in`. No name. Names are in `dsr_visitor_names` (section 2.4) |
| `dsr_notes` | `kind` (`safety`, `quality`, `access`, `general`), `text`, `lang`, `location_id NULL` | A safety note is a note. It raises no incident or observation. A link to a spec 04 record uses the platform `record_link` (spec section 4.4 of spec 01) |
| `dsr_blocker_links` | `blocker_id uuid` (owned by spec 01, no foreign key, validated through the `Blockers` port), `role` (`encountered`, `raised`, `still_blocked`, `cleared`), `hours_lost numeric(4,1) NULL`, `crew_idle_count NULL`, `note`, `lang`. The platform money guard (`MONEY_IN_TEXT`, defined in the API conventions, PR #81 section 6.3 and section 7.8) covers `note` | Unique `(tenant_id, section_id, blocker_id, role)` |

`dsr_notes` is not in spec 03 section 4.2. The leader brief lists safety notes, so it is proposed here and recorded in section 9.5 (SE-4).

**`dsr_visitor_names`** (GRT, `record_type = 'dsr_visitor_name'`, originator the recording organisation, `owner_org_id` is that organisation): `visitor_id` (composite foreign key to `dsr_visitors`), `name` (S3, through the platform field-encryption helper). Grants written in the same transaction as the visitor row: `reviewer` to the compiling organisation, `copy` to the main contractor participant organisations and to the supervision consultant participant organisations (party type `supervision_consultant`, from `ParticipantDirectory`). When a supervision consultant or a main contractor joins later, the E-07 consumer adds the grants for existing visitor names in a bounded, idempotent batch. A name is never indexed, logged, put in an event or in an amendment diff (only its hash).

#### 2.4a Weather stoppage and delay evidence (L-045)

A weather stoppage is a hindrance of category `weather` with its `weather_event`, `start_at`, `end_at`, `hours_lost`, the trades and locations affected, `crew_idle_count`, and photos. It sits in the same locked report as the weather summary, so the report holds, side by side, the station reading (or a flagged manual entry), the stoppage and the evidence. A weather stoppage needs a weather summary on the report, because the submit guard already requires one (R-2). Nothing in it is money.

A new platform-visible read port, `SiteDelayEvidence.query(viewer, { projectId, period, categories?, tradeIds?, locationIds? })`, returns for locked and submitted reports in the period: the report reference and `locked_hash`, the report date, the hindrance rows with `hours_lost`, trades, location, category and `weather_event`, the cause class, the authority kind and the neutral cause, the weather basis (`provider` or `manual`), the station and distance, and the photo ids with their geofence results. It is viewer scoped (the same `PartyVisibility`), carries no money, and marks amended rows. The variations and EOT design (R1) consumes it for a delay or EOT claim, together with `WeatherDays.query` (P-11), which gives the days that cross the contract's thresholds from provider data only. The claim record itself, its entitlement and its amounts are CON and live in that design. This module only supplies contemporaneous evidence.

**`photo_captures`** (WSH, spec §4.2): `work_line_id`, `hindrance_id` or `note_id` (exactly one, CHECK, composite foreign keys), `document_version_id` (platform, ADR-0007), `kind` (`photo` in R1), `exif_captured_at NULL`, `captured_at_device NULL`, `received_at_server`, `gps_lat numeric(9,6) NULL`, `gps_lon numeric(9,6) NULL`, `gps_accuracy_m NULL`, `heading_deg NULL`, `geofence_result` (`INSIDE`, `OUTSIDE_GEOFENCE`, `NO_LOCATION`), `flags text[]` (subset of `TIME_SKEW`, `DEVICE_TIME`, `NO_EXIF_TIME`, `OUTSIDE_GEOFENCE`), `sha256 char(64)`, `watermark_applied bool`, `derived_document_version_id NULL`, `location_id`, `drawing_pin_id NULL`, `evidence_state` (`pending`, `ready`). `UNIQUE (tenant_id, document_version_id)`. The row is created `pending` when the photo is attached and completed when the platform publishes `document.ready` (E-04), which carries `exif_available`. The handler then reads the EXIF time and position from the documents read interface, applies R-6 and R-7 (section 3.2.4) and sets `ready`. The original file is never modified (R-8). A watermark is a separate derived document version.

**`dsr_amendments`** (WSH, append-only): `report_id`, `section_id`, `amendment_no integer` (unique per report), `reason`, `lang`, `field_changes jsonb` (list of `{table, row_id, field, before, after}` with values for S0 and S1 fields and only hashes for S3 fields), `amended_by`, `amended_at`. A trigger blocks `UPDATE` and `DELETE`. Header-level changes (site status, hours, summary) attach to the compiler section. A subcontractor viewer sees that an amendment exists (the banner reads `daily_site_reports.amendment_count`) and sees the detail only for sections it may see.

**Lock hash.** `locked_hash` is the SHA-256 of the RFC 8785 canonical JSON of: the header fields above, the weather summary, every section ordered by `owner_org_id`, every line ordered by `id` within its table, and for every attachment on the report its `sha256`. UUIDs are lower case, timestamps are UTC with whole milliseconds, numbers are decimal strings. The recompute function is the same code as the lock function, so a verifier can reproduce the hash from the rows and the attachment hashes (golden-vector test, section 8). The lock job runs as the registered job role `site_lock_job`. The registry is `apps/api/src/platform/database/job-roles.ts` (ADR-0005 Amendment 2 section 6), and an entry names the role, its owning module, the tables and columns it may touch, and the `app.*` variables it may set. For `site_lock_job` the entry allows `SELECT` on the DSR family, `UPDATE` on `daily_site_reports` for exactly `status`, `locked_at`, `locked_hash`, `row_version` and `updated_*`, `INSERT` on the audit and outbox tables through their normal functions, column-level `SELECT` on the platform attachment-link table (`record_type`, `record_id`, `document_version_id`) and on the hash column of the document-version table (`id`, `sha256`), which the lock hash needs, limited by the same `FORCE`d policies to the report's tenant and project and by the job's query to the report's own record ids, and nothing on any other table or column. A test confirms the role cannot read any other column of those two tables, and that recomputing the hash from the role's reads equals the stored hash. The role is `NOBYPASSRLS`, is not the schema owner, and is subject to the `FORCE`d policies. For each report the job opens one transaction through the scope function with the registered role name, which sets `app.tenant_id`, `app.project_id` and `app.party_org_id` (to the report's tenant, project and compiler organisation) with `set_config(..., true)`, so nothing leaks through a pooled connection. That organisation holds the reviewer view of every section by construction, so the job sees all sections. The scope function refuses a role that is not in the registry, and writes the audit event `job_role.scope_set` naming the role, the report id and the three values. The job never sets the variables for more than one report in a transaction. Fitness tests: the role is in the registry, has no `BYPASSRLS`, holds no grant outside its entry, and an attempt to set the variables under an unregistered role fails. The reaction to E-07 (`site_grant_backfill_job`) and the weather and reminder jobs are registered the same way.

### 2.5 Meeting series

**`meeting_series`** (GRT, `record_type = 'meeting_series'`, originator the chair organisation). Columns: `code` (the series code in the number, for example `WPM`), `type` (`weekly_progress`, `technical_coordination`, `hse`, `client_developer`, `custom`), `title_en`, `title_ar`, `recurrence_rrule text NULL` (an iCalendar RRULE; NULL means a single occurrence), `default_time time`, `duration_min`, `venue_text`, `online_link`, `chair_org_id` (equals `owner_org_id`), `chair_user_id`, `secretary_user_id NULL`, `minutes_issuer_org_id`, `minutes_issuer_user_id NULL`, `minutes_approver_rule` (`chair`, `consultant`, `developer`), `auto_approve bool DEFAULT false`, `requires_external_approver bool DEFAULT false` (a contract-relevant series: the approver must not be the issuer's organisation), `comment_window_wd` (3), `ack_due_wd` (5), `agenda_template_id`, `numbering_prefix`, `status` (`active`, `ended`), `end_reason` (set exactly when `ended`). CHECK `NOT (auto_approve AND requires_external_approver)`. Unique `(tenant_id, project_id, code)`.

**`meeting_series_invitees`** (family child): `participant_id`, `user_id NULL`, `role_label`, `ack_required bool DEFAULT true`. The recipient is a participant, not an organisation, because one organisation can hold several participant rows (PARTIES §1 item 3). Grants on the series and on each new meeting follow the invitees' organisations. Record-only parties (labs, TPI, authorities, master developer) may be named here as guests, but they never get a login and never a grant (L-042 to L-044). They receive minutes by secure link through the transmittal.

**`agenda_templates`** (TEN): the four shipped templates (spec section 8.4) as `sections jsonb` validated by a Zod schema (`key`, bilingual `title`, `provider_key`, `order`, `mandatory`, `max_items`). Not queried by field.

### 2.6 Meetings, agenda and attendance

**`meetings`** (GRT, `record_type = 'meeting'`, originator the chair organisation): `series_id`, `sequence_no integer`, `ref` (`MOM-<project>-<chair short code>-<series-code>-<seq>`, unique per project), `occurrence_date date`, `slot_date date` (the date of the rule the meeting was generated for, never changed afterwards), `scheduled_at timestamptz`, `held_at NULL`, `status` (`scheduled`, `agenda_issued`, `in_progress`, `held`, `cancelled`), `cancel_reason NULL`, `needs_move bool` (the date fell on a non-working day), `venue_text`, `online_link`, `agenda_snapshot_hash NULL`, `previous_meeting_id NULL`. Unique `(tenant_id, series_id, sequence_no)` and `(tenant_id, series_id, occurrence_date) WHERE status <> 'cancelled'`. The second index makes the generator idempotent: a repeated or concurrent generation inserts nothing new. A cancelled meeting keeps its number with a reason (R-24). A rescheduled meeting is the same row with a new date and an audited reason, so its number does not move and leaves no gap.

The sequence number comes from `NumberingService.allocateNumber` (R8) with `recordType = 'meeting'` and the series id as the scope key. The counter row lock serialises concurrent generators for one series and never blocks another series. The allocation is in the same transaction as the insert, so a rollback undoes the number and the sequence has no gap. The numbering service needs a `series` scope (request D-5).

**Short code.** `participants.short_code` is 2 to 6 capitals or digits, one per organisation and unique in the project. The database proposes it from the legal name (accents folded, a number on a clash). It can change until the first number prints it, then never. `PartyShortCodes` is the port that document numbering uses for `{ORG}`. Two notes for later: the host needs a route to correct a code before its first use, and the frozen code must survive a participant row being deleted and added again (no application code deletes one today).

**Who runs a series (follow-up slice).** After `hand_over_records`, the right to run a series and its meetings follows the originator grant, no longer `owner_org_id`, which stays as the record of who created it. The series keeps its numbers and short code.

**Agenda, as built (M06-2a).** The chair drafts items in `meeting_agenda_drafts` (PRV: only the chair reads them). Issuing the agenda copies them to `agenda_items`, a GRT satellite of the meeting, so whoever holds the meeting reads them, a suspended company included, and nothing is granted per item.

**`agenda_items`** (per-item grants, a later slice, for auto items):`meeting_id`, `section_key`, `seq`, `title_en`, `title_ar`, `presenter_user_id NULL`, `time_min`, `source` (`auto`, `manual`, `carried_forward`), `source_provider_key NULL`, `source_ref_type NULL`, `source_ref_id NULL`. Each item has its own grants. A manual item goes to every invited organisation. An auto item goes to the organisations whose attendees the provider returned the item for, so the stored agenda is a permission-aware snapshot (R-28, section 3.4). The live source record is shown through its link and is re-checked on read.

**`attendees`** (family child of the meeting): `meeting_id`, `participant_id NULL`, `user_id NULL`, `external_name NULL` (S3), `external_org_name NULL`, `party_class`, `role_label`, `invited bool`, `attendance` (`present`, `absent_apologies`, `absent`, `partial`, `remote`, `delegated`; NULL until recorded), `delegate_of_attendee_id NULL`, `signed_at NULL`, `recorded_by`, `recorded_at`. `signed_at` is the attendee's own confirmation of the attendance entry, set when the attendee taps confirm on the meeting screen or when the signed sign-in sheet is attached. It has no legal weight beyond that and needs no one's co-sign. It is optional and never blocks closing the meeting. CHECK exactly one of `user_id` and `external_name`. Unique `(tenant_id, meeting_id, user_id) WHERE user_id IS NOT NULL`. A guest has a name and an organisation and no login (spec §4.4). Attendance here is the meeting's own record. It is neither site attendance nor toolbox-talk attendance, so the co-sign and `presenter_asserted` rulings do not apply to it. `recorded_by` names who asserted it.

### 2.7 Minutes

**`minutes_versions`** (family child of the meeting): `meeting_id`, `version_no`, `status` (`draft`, `issued_for_comment`, `approved`, `superseded`, `withdrawn`), `is_current bool`, `issued_by NULL`, `issued_at NULL`, `change_note NULL`, `diff_from_previous jsonb` (item keys only), `locked_hash NULL`, `comment_window_closes_at NULL`, `approved_at NULL`, `approval_basis NULL` (`approver` or `deemed_accepted`), `deemed_window_start NULL`, `deemed_window_end NULL`, `workflow_instance_id NULL`. Unique `(tenant_id, meeting_id, version_no)`. Partial unique indexes allow at most one `draft`, one `issued_for_comment` and one `is_current` per meeting. A trigger blocks any change to a version that is not a draft, except the status, approval and `is_current` columns (R-27, `MINUTES_LOCKED`). An approved version is never edited. A correction is a new version.

**`minutes_items`** (GRT root, `record_type = 'minutes_item'`): `minutes_version_id`, `item_key uuid` (stable across versions), `seq`, `section_key`, `kind` (`note`, `decision`, `action`), `text_en`, `text_ar`, `lang`, `decided_by_party_class NULL`, `contractual_flag bool`, `action_id NULL`, `visibility` (`attendees_and_tagged`, `restricted`), `agenda_item_id NULL`, `has_cost bool DEFAULT false`, plus context copied at issue so a tagged party that cannot read the meeting can still read the item: `meeting_ref`, `meeting_held_on date`. CHECK `kind = 'decision' OR NOT contractual_flag`, and `decided_by_party_class IS NOT NULL` when `kind = 'decision'`. The spec's separate `decision` entity is a `minutes_items` row of kind `decision` (SE-3). `minutes_item_party_tags (item_id, participant_id, org_id)` (family child) holds the tags. A trigger blocks any change to an item whose version is not a draft.

Item visibility (L-041, "items tagged to a party are visible to that party"):

| Visibility | Grants written at issue | Use |
| --- | --- | --- |
| `attendees_and_tagged` (default) | `copy` to every invited organisation, plus `addressee` to each tagged organisation that is not invited | Normal minutes. A tag makes sure the party sees its item even if it did not attend |
| `restricted` (A8 in spec 01) | `copy` to the chair, issuer and approver organisations only, plus `addressee` to each tagged organisation | An item for one party only, for example a notice to a subcontractor |

**`minutes_comments`** (GRT root, `record_type = 'minutes_comment'`, originator the commenting organisation): `minutes_version_id`, `item_key NULL`, `by_user_id`, `text`, `lang`, `status` (`open`, `accepted`, `rejected`), `resolution_note`, `resolved_by`, `resolved_at`. Grants: reviewer to the issuer organisation, copy to the chair and approver organisations. Other attendees do not see a comment by default (question Q-9).

**`minutes_renditions`** (GRT root, `record_type = 'minutes_rendition'`): `minutes_version_id`, `audience_key char(64)` (hash of the sorted visible item keys), `document_version_id NULL`, `state` (`pending`, `ready`, `failed`). One rendition per distinct set of visible items. Usually that is one for all attendees, plus one per restricted-item audience. Each rendition is bilingual, Arabic right to left, numbering identical in both (AC-31), produced by the document generation service (ADR-0017).

**`mom_distributions`** (family child of the meeting): `minutes_version_id`, `audience_key`, `transmittal_id NULL` (plain uuid, owned by spec 02), `ack_required bool`, `ack_due_at NULL`, `distributed_at NULL`, `status` (`pending`, `distributed`, `acknowledged`, `escalated`). It keeps only the minutes semantics. Per-recipient send, view and acknowledgement times live on the spec 02 `transmittal_recipients` (glossary C-22).

### 2.7a Latest issued minutes for the owner (L-045)

The owner reads the latest issued weekly minutes on their dashboard, with each action and its responsible party. Minutes contain no money (section 2.8a). Visibility is by grant, set at issue and not by a second table:

- When a version is issued for comment, the module grants `copy` on every `attendees_and_tagged` item, on each action of those items, and on the `all` rendition to the organisations of **developer-class** participants of the project: the developer, who is the owner (the owner and the developer are one party type, L-045), the PMC and the PQS. Items marked `restricted` are excluded unless the organisation is tagged. When a developer-class participant joins later, the E-07 consumer backfills the grants for existing issued versions in a bounded, idempotent batch.
- A new read interface, `LatestMinutes.get(viewer, { projectId, seriesType?, seriesId? })`, returns the most recent version whose status is `issued_for_comment` or `approved` for the meeting with the latest `held_at`, with: the meeting reference, held date, series title, version number and status (issued for comment or approved), the decisions with `contractualFlag` and `hasCost`, the items the viewer may see, and each action with `ref`, title, `assigneeOrgId` (the responsible party), optional `assigneeUserId`, `dueDate`, `status`, `deferralCount` and an `overdue` flag. It returns S0 and S1 data only. A viewer without a grant on an item does not receive it, and a version with no visible item returns an empty result, never a hint that one exists. The widget (PR #76) reads this interface. It is also `GET P/minutes/latest`.

### 2.8 Actions

**`meeting_actions`** (GRT root, `record_type = 'meeting_action'`, originator the raising organisation, `owner_org_id` = raiser):

| Column | Type | Notes |
| --- | --- | --- |
| `ref` | text | `ACT-<project>-<seq>`, one number for life across meetings. Allocated by the platform numbering service when the action becomes live (assumption A-1) |
| `origin_kind` | text | `meeting` or `ad_hoc` |
| `origin_meeting_id`, `origin_item_key` | uuid NULL | NOT NULL when `origin_kind = 'meeting'` (CHECK). The spec's R-26 says every action has an origin meeting. The state diagram allows ad hoc actions. Q-6 |
| `series_id` | uuid NULL | The carry-forward bucket. An ad hoc action may name a series so it appears on that series' agenda |
| `title_en`, `title_ar`, `description`, `lang` | | |
| `raised_by_user_id`, `raised_by_org_id` | uuid | `raised_by_org_id = owner_org_id` |
| `assignee_org_id` | uuid NOT NULL | L-041: an action is assigned to an organisation |
| `assignee_user_id` | uuid NULL | and optionally to a person of that organisation |
| `due_date` | date | Asia/Dubai |
| `first_due_date` | date | Set once. The deferral count is the number of re-dates |
| `deferral_count` | integer | Incremented only by `redated` updates |
| `priority` | text | `low`, `normal`, `high` |
| `has_cost` | boolean | A flag only (section 2.8a) |
| `status` | text | `open`, `in_progress`, `done`, `closed`, `cancelled`. Overdue is derived, never stored (spec §5.3) |
| `done_at`, `done_by`, `done_note` | | |
| `closed_at`, `closed_by`, `closure_note`, `cancel_reason` | | |
| `workflow_instance_id` | uuid NULL | The `03.action_close` instance, started at `done` |

Unique `(tenant_id, project_id, ref)`. Indexes `(tenant_id, project_id, assignee_org_id, status, due_date)` for the dashboard and My Work queries, and `(tenant_id, series_id, status)` for carry-forward. A trigger blocks changes to `ref`, `origin_*`, `first_due_date` and `raised_by_*`. The assignee organisation must be a project participant (R-26). The application checks it through the directory port, and the participant-removal consumer (E-07) reassigns or flags actions whose organisation left (section 6.2).

Grants written at the moment the action goes live: `addressee` to the assignee organisation, `reviewer` to the chair organisation, and `copy` to the origin meeting's invited organisations when the origin item is `attendees_and_tagged`. For a `restricted` origin item the copy goes only to the tagged organisations, the issuer and the approver. An ad hoc action gets originator, addressee and the chair of the named series.

**`action_updates`** (family child, append-only): `action_id`, `meeting_id NULL`, `kind` (`discussed`, `redated`, `reassigned`, `status_changed`, `note`, `claimed`), `note`, `lang`, `status_before`, `status_after`, `due_before`, `due_after`, `reason`, `by_user_id`, `at`. Every re-discussion adds an update, so the history shows every deferral and every meeting where the action was discussed (AC-30).

### 2.8a No money in minutes, decisions and actions (R7, L-039)

Minutes items, decisions, agenda items, comments, actions and daily-log text are WSH or GRT rows and carry no money. A price, a variation value or a claim belongs on a CON record (the variations and EOT design, R1, PR #83, and spec 05) that links to the item from a CON sibling table (R9).

- **Structural.** No money column and no id of a CON row exists in any table of this design. `minutes_items.has_cost` and `meeting_actions.has_cost` (boolean) say that a commercial matter is attached elsewhere. They hold nothing else. A person who sets the flag is told to record the amount on a CON record. Until the variations and EOT design ships, the flag is the only trace. E-25 and E-26 carry the flag and never an amount or a CON id.
- **Text guard.** Every free-text field of this module calls the shared platform function `containsMonetaryAmount(text)` defined in the API conventions (PR #81 section 6.3 and section 7.8), with the token rules in blocker design section 2.4 as this design's use of it: minutes item text, decision text, agenda titles, comments, action titles and descriptions, closure notes, hindrance and note text, `dsr_blocker_links.note`, DSR summaries, amendment reasons. A match is refused with `422 MONEY_IN_TEXT`, naming the field, with the hint to link a CON record and tick `hasCost`. An item that reads "agreed variation of AED 250,000" is refused. The guard cannot read a price spelled in words, so the structural rule is the control and the guard catches the common mistake.
- **Tests.** A table-driven test per field of 12 strings in English and Arabic, with Western and Arabic-Indic digits. An integration test that posts a minutes item, a decision, an action and a hindrance with an amount and expects `MONEY_IN_TEXT` and no row. The RLS fitness test fails any table of this module with a column whose name or type looks like money (`*_minor`, `currency`, `amount`).

A CON record that arises from a minutes item or an action (a variation, a claim) links to it from the CON side, in a CON sibling table once the CON policy lands (R9). The item and the action never store that link, and show `hasCost` only.

### 2.9 Blockers (L-041): where they live

The cross-party blocker register is a platform entity, designed in `docs/design/blocker-register.md` (class WSH, time and impact only, no money, port `Blockers`, engine template `01.blocker`). This design creates no blocker table and no second register. It does three things:

1. **Links from a daily log** (`dsr_blocker_links`, section 2.4): the blockers a party met that day, with hours lost and idle crew. These are evidence inside the DSR and are locked with it.
2. **Raising from a daily log or a meeting.** The module calls `Blockers.raise(tx, {...})` with source kind `daily_log` (ref the section) or `meeting` (ref the item key). It stores the returned id in `dsr_blocker_links` (role `raised`), or links it to the minutes item or the action through `record_link`. A repeat from the same source returns the same blocker (convergent). The caller needs `blocker:create` from the catalogue request in the blocker design (BR-1).
3. **Reading.** The agenda, the progress report and the delay alerts call `Blockers.summary` and `Blockers.listForActivity`, always with the viewer, so a count never includes a blocker the viewer may not see.

**Visibility contract.** The rule is owned by the register: the blocking and the blocked organisation see the blocker on their own dashboards and in My Work, the client and consultant see it in project oversight, and nobody else does (acceptance tests AC-B1 to AC-B8 in the blocker design). Counts on a dashboard are a convenience, not the contract. A daily log shows its own links to the viewers of that log, and a viewer who may not see a linked blocker sees the link row as "a blocker" with no detail (the `canView` check hides the title and the organisations).

A blocker's affected activity and location are fields of the blocker. The DSR link repeats neither, so the two cannot disagree.

### 2.10 Table registry

| Table | Class | Family root | Soft delete |
| --- | --- | --- | --- |
| `site_project_settings` | WSH | | no |
| `weather_observations` | WSH | | no |
| `dsr_weather_summaries` | WSH | | no |
| `daily_site_reports` | WSH | | drafts with `submission_no = 0` |
| `dsr_sections` | WSH | | drafts only |
| `dsr_manpower_lines`, `dsr_equipment_lines`, `dsr_work_lines`, `dsr_hindrances`, `dsr_hindrance_trades`, `dsr_visitors`, `dsr_notes`, `dsr_blocker_links` | WSH | | drafts only |
| `photo_captures` | WSH | | no |
| `dsr_visitor_names` | GRT | `dsr_visitor_name` | drafts only |
| `dsr_amendments` | WSH | | no |
| `dsr_conflict_resolutions` (amendment 1, section 3.2.5) | WSH | | no |
| `agenda_templates` | TEN | | no |
| `meeting_series` | GRT | `meeting_series` | no |
| `meeting_series_invitees` | GRT | `meeting_series` | no |
| `meetings` | GRT | `meeting` | no |
| `meeting_agenda_drafts` | PRV | | no |
| `agenda_items` | GRT satellite | `meeting` | no |
| `attendees` | GRT | `meeting` | no |
| `minutes_versions` | GRT | `meeting` | no |
| `minutes_items` | GRT | `minutes_item` | no |
| `minutes_item_party_tags` | GRT | `minutes_item` | no |
| `minutes_comments` | GRT | `minutes_comment` | no |
| `minutes_renditions` | GRT | `minutes_rendition` | no |
| `mom_distributions` | GRT | `meeting` | no |
| `meeting_actions` | GRT | `meeting_action` | no |
| `action_updates` | GRT | `meeting_action` | no |

Every GRT root gets the deferred constraint trigger that fails the commit when the record has no `originator` grant (Amendment 2 section 4).

## 3. State machines

Permission strings are exactly those in spec 01 section 3.3. ABAC codes are A1 to A9 of spec 01 section 3.2. Where a rule needs a condition that has no code (for example "the caller is the configured issuer"), it is written out beside the string, the way spec 01 writes the presenter rule for `tbt:record_attendance`, and section 9.2 asks for the catalogue note. Role defaults come from spec 01 sections 3.4.1 to 3.4.4. A caller who may not know a record exists gets `404 NOT_FOUND`. A caller who sees the record but may not act gets `403 FORBIDDEN`. An invalid transition is `422` with a specific code per record (R3): `SECTION_STATE_INVALID`, `DSR_NOT_EDITABLE`, `MEETING_STATE_INVALID`, `MINUTES_STATE_INVALID`, `ACTION_STATE_INVALID` (all proposed, section 9.1).

### 3.0 Rules that apply everywhere

- Every write checks `row_version` (`STALE_VERSION`) and runs in one transaction with its audit event and its outbox rows (ADR-0013). A failed audit write fails the action (Standards, spec 01 R-11).
- Every state change is written as an audit event with identifiers, versions and hashes only. No free text, no S3 value.
- Dates are Asia/Dubai calendar dates. "Today" is computed from the injected clock in that zone. The client's clock is never used for a business date.
- No external call runs inside a transaction (Standards §8). The weather fetch, the document generation and the notifications run before or after, through the outbox.

### 3.1 DSR section

A subcontractor enters its own section. The compiling organisation (usually the main contractor) has the compiler section. A section is `draft`, `submitted`, `returned` or `not_reporting`.

| Transition | Permission and ABAC | Guards | Effects |
| --- | --- | --- | --- |
| Create section | `dsr:create` (A1, A2 own organisation, A4) | The report is `draft` or `returned`. One section per organisation (`DSR_DUPLICATE`) | Work item to the author |
| Edit lines | `dsr:edit` (A1, A2, A3, A4). A5 (own drafts) applies where the role template carries it: Foreman and Surveyor. Site engineer, Project manager and Subcontractor PM carry A1 and A2 only, so colleagues of one organisation can finish each other's draft | Section `draft` or `returned`, and the report `draft` or `returned`. Otherwise `DSR_NOT_EDITABLE`, or `DSR_LOCKED` after lock | Row written, audited by id |
| Submit section | `dsr:submit` (A1, A2 own organisation) | At least one line in manpower, equipment or work, or `no_activity = true`. No photo `pending`. Any line with `progress_delta_pct > 0` passes the progress gate (3.2.4) | Status `submitted`. Work item to the compiler organisation. Notification to the compiler |
| Return section | `dsr:review` held by the compiling organisation (request CR-1) | Section `submitted` and the report not yet submitted | Status `returned`, reason text, author notified. The compiler cannot edit the section's lines |
| Mark not reporting | `dsr:edit` by the compiler organisation | Reason required. The section belongs to another organisation, so this creates an empty section with `status = 'not_reporting'` only when that organisation has no section | Visible as "not reporting" in the compliance view |

The Foreman template holds `dsr:create` and `dsr:edit` but not `dsr:submit`. A foreman can prepare a section. The subcontractor's site engineer or project manager submits it (request CR-2, question Q-2).

### 3.2 DSR report

```mermaid
stateDiagram-v2
    [*] --> Draft: ensure or create
    Draft --> Submitted: submit (dsr:submit)
    Submitted --> Returned: contractor review or RE returns (engine decision)
    Returned --> Submitted: author resubmits (new cycle)
    Submitted --> CounterSigned: RE counter-signs (dsr:approve)
    CounterSigned --> Locked: lock sweep
    Submitted --> Locked: lock sweep, not counter-signed
    Locked --> Locked: amendment (append-only), late counter-signature
    Draft --> [*]: soft delete, never submitted
```

| Transition | Permission and ABAC | Guards | Effects |
| --- | --- | --- | --- |
| Ensure or create | `dsr:create` (A1, A2 reporting organisation is the caller's, A4 when `location_id` is set) | `report_date` not in the future. Older than `backfill_wd` working days needs `late_reason` and sets `late_entry`. Granularity and nesting rules of section 2.4. Unique index (`DSR_DUPLICATE`) | Creates the compiler section. Work item `site.dsr_submit` to the author, due at `submit_due_time` |
| Edit header | `dsr:edit` (A1, A2; A5 as in 3.1) | Status `draft` or `returned` | |
| Capture weather | System on open and on submit, or `dsr:edit` for a manual override | Section 3.2.1 | Writes `dsr_weather_summaries` and `weather_basis` |
| Submit | `dsr:submit` (A1, A2) | Weather present (`DSR_WEATHER_MISSING`). Compiler section present and `submitted` or empty-allowed. No section in `draft` or `returned` (`DSR_SECTION_OPEN`). No attachment not yet `ready` (`ATTACHMENT_NOT_READY`, proposed). `site_status` set | `submission_no` increments. `submitted_at` set. `lock_due_at = addBusinessTime(submitted_at, lock_wd)`. The engine `start` (first time) or `resubmit` (later) runs in the same transaction. FYI notification to the consultant RE. Audit: version, device, geofence flags count, weather basis, attachment hash count |
| Return | Engine decision `revise_and_resubmit` on `03.dsr_countersign`. Contractor PM at step `contractor_review` holds `dsr:review` (A1, A2, request CR-1). Consultant RE at step `countersign` holds `dsr:review` (A1, A4 zones, A6 assigned step) | A comment is required | Handler sets `returned`, clears `lock_due_at`, closes the author's submit work item and opens a new one. No lock runs while the report is returned. A report returned for more than `lock_wd` working days is escalated to the contractor PM as a work item, never auto-locked |
| Counter-sign | Engine decision `approved` at step `countersign`: `dsr:approve` (A1, A3 where the role carries it, A4 zones, A6 assigned step) with a basic signature (`signature:create`, U-14) | Records that the report is a fair record, not agreement to any claim (spec §5.1; open wording question Q-10) | Handler sets `countersigned` and `countersigned_at` |
| Lock | System sweep (named job role) | Status `submitted` or `countersigned` and `lock_due_at <= now` | Computes `locked_hash`, sets `locked` and `locked_at`, grants stay as they are, publishes E-18. Section 3.2.2 |
| Late counter-sign | Same as counter-sign | Status `locked` and the engine step still open | Sets `countersigned_at` only (the trigger allows exactly this column). The content does not change. Recommended behaviour, question Q-11 |
| Amend | `dsr:edit` (A1, A2, author or contractor PM) | Status `locked` only (`DSR_NOT_LOCKED` otherwise). A reason is required | Writes `dsr_amendments`, increments `amendment_count`, notifies the consultant RE and the compiler. Attachments added after lock are links on the amendment, never on the locked rows |
| Export | `dsr:export` (A1, A2, A4) | A subcontractor export contains only its own section | Asynchronous. The document generation service produces a bilingual PDF or an Excel file and returns a document id |

**Slice M06-6a, first half (the daily report API), as built.** The report header, sections, work lines, the weather summary, files as evidence, sending for the consultant's look and the lock. Where it differs from the text above and below:

- **Open a day.** `PUT P/daily-reports/by-key/{reportDate}` only; there is no `POST P/daily-reports`. The list takes `from` and `to` (at most 93 days) and is not paged.
- **Drafts.** A report never sent is read only by its compiling company and the companies with a section on it (RULINGS section 32). The compiler opens a section for another company with `POST .../sections` and `organisationId`; a company with a login that has no section cannot open one on another company's report: it reads that report only once it was sent, and an open section of its own would keep the report from being sent again.
- **Manpower** is that of the report's day, whenever it is sent (leader's ruling, 23 December): those the roster had on that day who also have a verified attendance event that day, or an unverified or typed one that was confirmed (AD-10 of the attendance design), under the small-count rule of RULINGS section 14 (`roster_attended_headcount`). It is stored at submit with its source and the moment of counting, and names nobody. When nobody was recorded, the company types one number for each trade (`typedManpower`), shown as typed; with neither, sending is `422 DSR_MANPOWER_MISSING`, unless the company says there was no activity.
- **Evidence** is a file of the section (record type `dsr_section`) named by `POST .../evidence` with the line it shows and the device's time. Photo captures, position and geofence wait for the documents module and a site outline.
- **The chain** is `03.dsr_countersign` without the signature of section 4.2, until the report is a signable record.
- **The lock** is the job `site.daily-report-lock`: it lists what is due with the `pm_timer` login and locks each report as `pm_app` in the compiler's scope; there is no `site_lock_job` role. The hash covers what the database records of each evidence file (name, size, time): it holds no hash of the bytes of a project-wide record's file.
- **Not in this half:** equipment, hindrances, visitors, notes, blocker links, amendments, gap alerts, work items of the module, export.

#### 3.2.1 Weather capture

The port `WeatherProvider.fetchObservations(sitePoint, since)` returns normalised observations (spec §10). R1 ships the `manual` adapter, which fetches nothing, and the adapter interface. The provider choice (NCM through WIS2, or a commercial API) is open (Q-1). An ingestion job runs hourly per active project with an open or recent report. It inserts observations idempotently and publishes `weather.observed` (E-19) for each new row, so spec 04 gets heat-stress data.

- **Auto capture (AC-3).** When a report is opened, the server fills the summary from the observations of that Dubai calendar day: min and max temperature, max humidity and wind, total rain, events, observation count, station, distance and capture time. If no observation exists within `max_station_distance_m`, the summary stays empty.
- **Manual override.** The author enters the values with a mandatory reason (non-blank, CHECK). The summary has `basis = 'manual'`, the report shows "manual weather" and the compliance view counts it (R-3).
- **Typed weather before the report exists (built in M06-1a).** Weather is entered by hand in R1, so it has its own append-only table, `site_weather_entries` (WSH), one line of revisions per reporting organisation and site day, with a mandatory reason. Routes: `GET P/weather-entries` (`dsr:view`) and `PUT P/weather-entries/{date}` (`dsr:edit`). Only a reporting organisation writes (the main contractor unless the settings say otherwise), only its own line and only while its participation is active. `WeatherDays` lists these days apart, as `evidence_class = 'manual'`. Slice M06-6a fills the report's summary from the entry.
- **Screens (built with the site settings).** `GET P/site-companies` (`dsr:view`) names the companies behind the ids: those with a login, and no removed one beyond those a setting or an entry still refers to. The weather screen shows station readings and typed entries as separate rows for each day, and marks the days that reach limits the reader enters; no default limit is shipped (R-31, and thresholds are contract terms).
- **Submit** requires a summary of either basis (`DSR_WEATHER_MISSING`, AC-4). The database also refuses `submitted` without `weather_basis`.
- **`WeatherDays.query(projectId, period, thresholds)`** (P-11, owner site, consumer spec 05) returns days that cross the thresholds, from provider observations only, plus a separate list of days whose report carries manual weather, marked `evidence_class = 'manual'`. Thresholds are contract terms owned by spec 05 and are arguments, not stored here.

#### 3.2.2 Day locking

- The lock sweep is a BullMQ repeatable job (every 5 minutes, product default). It claims due rows with `SELECT ... WHERE status IN ('submitted','countersigned') AND lock_due_at <= now() ORDER BY lock_due_at FOR UPDATE SKIP LOCKED LIMIT 50`, so several workers never lock one report twice. The claim, the hash, the status change, the audit event and the outbox row commit together. After an outage the sweep locks everything overdue in `lock_due_at` order and records the true `locked_at`.
- `lock_due_at` uses the calendar service (spec 01 section 6.6): `addBusinessTime(submitted_at, lock_wd)`. There is no weekend or holiday logic in this module.
- A locked report is immutable (R-4). The trigger enforces it for every role. `DSR_LOCKED` is the API answer to any edit. The amendment is the only change path.
- A locked report with no `countersigned_at` shows "not countersigned" on the developer dashboard (spec §5.1).

#### 3.2.3 Gaps, late entry and alerts

- A working day with no submitted report for a `required_reporter_org_id` is a visible gap in the compliance view (AC-10). The working-day test is the calendar service's.
- At `submit_due_time` (18:00) the author's work item becomes overdue through the ADR-0015 sweeper. At `overdue_alert_time` (20:00) a job creates a work item `site.dsr_missing` for the contractor PM. After two consecutive missed working days it creates one for the consultant RE. All three close when the report is submitted. No new event is needed.
- A report for a day older than `backfill_wd` working days is allowed only with `late_reason`, is flagged `late_entry`, and shows in the compliance rate. Nothing is blocked beyond that, because a forgotten day should still reach the record.

#### 3.2.4 Photo evidence and the progress gate

- **Geofence (R-6).** The domain function `geofenceResult(point, accuracy_m, sitePolygon, buffer_m)` returns `INSIDE` when the point lies inside the project site polygon expanded by `geofence_buffer_m`, `OUTSIDE_GEOFENCE` otherwise, and `NO_LOCATION` when the photo has no GPS. A photo 600 m outside saves with the flag (AC-5). The site polygon is a project field owned by spec 01 (assumption A-4).
- **Time (R-7).** Three times are kept: `exif_captured_at`, `captured_at_device` (the device clock at upload start, as the spec defines it) and `received_at_server`. For an online upload, a difference of more than `time_skew_minutes` between EXIF and server time sets `TIME_SKEW` (AC-6). A capture queued offline sets `DEVICE_TIME` until the sync, and the flag stays on the record. A missing EXIF time sets `NO_EXIF_TIME`.
- **Original and watermark (R-8).** The original is never modified. The watermark is a derived document version. A test asserts `sha256(original)` is unchanged (AC-7).
- **Progress gate (R-29, P-01).** When a work line is saved with `progress_delta_pct > 0` or `quantity_done > 0` on a node that has no `actual_start`, the module calls `ProgressGate.check(wbsNodeId, intent)`. A blocking answer returns `422 PROGRESS_GATE_BLOCKED` (proposed code) with the hold point and the party that must release it. A warning (predecessor not started, drawing superseded) is returned in `warnings[]` and does not block.

#### 3.2.5 Offline tolerance in R1 web (U-57), with limits

What works with no signal, in the installed web app with an IndexedDB queue:

- Open a report that was loaded earlier, edit lines of a draft section, add notes, hindrances, visitors, and take photos.
- Every queued write carries a client-generated `clientId` (a uuid, in the body) and an `Idempotency-Key` (R6). The server assigns the real id and de-duplicates on `(tenant_id, section_id, client_id)`. A repeat with an identical body returns the existing line, and a repeat with a different body is a `422`, with the code that the conventions name after R3. The client never supplies a primary key, so a malicious key cannot probe another tenant's rows through a unique-violation message.
- Replay runs in order. A `409 STALE_VERSION` on a line (the queued `If-Match` no longer matches) opens a conflict screen that shows both values. The app never overwrites silently. The choice is one recorded command (amendment 1 below).

What does not work offline, by design:

- **Submit.** Submit needs the server clock, the weather summary, the attachment hashes and the engine. It is online only.
- **Weather capture.** Offline, the author can type a manual override, which the server accepts only with its reason on sync.
- **Photo trust.** A photo captured offline carries `DEVICE_TIME`. Its geofence result is computed on the server at sync, from EXIF.
- **Storage.** The queue is limited by browser quota. At 80% of the quota the app warns and stops accepting new photos until a sync. A browser that clears site data loses unsynced work, and the app says so before the first offline photo.
- **Meetings.** Meetings are online in R1. Unsent text is kept as a local draft only. Native offline arrives in R2.
- **A lock that passes while offline.** If a report locks before the queue syncs, the replay of its edits returns `DSR_LOCKED`. The client shows the unsent edits and offers to turn them into an amendment (reason required).

**Amendment 1 (2026-12-22, leader): resolving a conflict is recorded.** A daily report is contract evidence, so both values are kept on the server whichever one the report uses. Owning slice: M06-8b (offline queue); the table and route ship with it.

- **Command.** `POST P/dsr-sections/{sectionId}/conflict-resolutions` (`dsr:edit`, `Idempotency-Key`, `If-Match` with the line version the user was shown). Body: the line type and id, `keep` (`mine` or `theirs`), the queued values and their device time. The server reads the other values, their author and time from the line itself and never takes them from the client. A line that changed again answers `409 STALE_VERSION`, and the screen asks again.
- **One transaction.** It writes the resolution row, updates the line when `keep` is `mine`, writes the audit event and the outbox row. Keeping the server's version writes the row too.
- **Table.** `dsr_conflict_resolutions` (WSH, append-only, `UPDATE` and `DELETE` blocked by trigger): `report_id`, `section_id`, `owner_org_id`, `line_table`, `line_id`, `kept`, `kept_values jsonb`, `kept_entered_by`, `kept_entered_at`, `dropped_values jsonb`, `dropped_entered_by`, `dropped_entered_at`, `resolved_by`, `resolved_at`, `supersedes_id NULL`. Values are the S0 and S1 fields of the line, and text passes the money guard. Visibility is that of the line: whoever sees the line sees its resolutions.
- **Bringing a value back.** While the section is `draft` or `returned`, a further command with `supersedes_id` restores the dropped value as a new row. After submit the only change path is the existing one (return, or amendment after lock).
- **Deleted line.** A queued write to a line deleted on the server (`404`) opens the same screen. `mine` adds the line again; `theirs` leaves it deleted. Both are recorded. Line deletes in a draft are soft deletes (section 2.10), so the values and the person who deleted are known.
- **History and lock.** The report's history shows each resolution ("24 replaced by 26, chosen by ..."). Resolution rows are part of the locked hash, ordered by `id`.
- **Notice.** When a person's value is replaced by another person's, its author gets an in-app notification (section 7.4).

### 3.3 Meeting

```mermaid
stateDiagram-v2
    [*] --> Scheduled: generator or ad hoc create
    Scheduled --> AgendaIssued: chair or secretary issues agenda
    Scheduled --> Cancelled: cancel with reason
    AgendaIssued --> Cancelled: cancel with reason
    AgendaIssued --> InProgress: open
    InProgress --> Held: close with attendance recorded
    Held --> [*]
    Cancelled --> [*]
```

The chair and the secretary are the series' `chair_user_id` and `secretary_user_id`. Other users of the chair organisation who hold `meeting:edit` may act, and a series with no named chair user is run by its organisation. "Chair" in the permission column means this rule, written out: the caller's `party_org_id` equals `meeting_series.chair_org_id` and the caller holds the string.

| Transition | Permission and ABAC | Guards | Effects |
| --- | --- | --- | --- |
| Create series | `meeting:create` (A1, chair rule) | `code` unique. `requires_external_approver` and `auto_approve` not both | Grants: originator chair organisation, addressee each invitee organisation, reviewer the issuer organisation. Audited. First occurrence generated in the same transaction |
| Edit series | `meeting:edit` (A1, chair rule) | Changing the issuer, the approver rule or `auto_approve` is audited (AC-25). Past meetings keep the values they were issued under, copied onto the meeting at issue | New invitee organisations get grants on future meetings only |
| End series | `meeting:edit`, held by the organisation with the originator grant on the series (the chair, or after a hand-over the company it went to). Every other company gets `404` | Status `active`. Reason required. `If-Match` on the series version. `Idempotency-Key` | In one transaction: status `ended` with `end_reason`, every `scheduled` or `agenda_issued` meeting cancelled with the same reason, nothing generated. An `in_progress` meeting is left to be closed. Audited. Final: there is no reopening |
| Generate next occurrence | System. Runs in the same transaction as Held or Cancelled, and nightly as a check | Series row locked. No non-cancelled occurrence at or after today exists. `rrule` expanded after the latest of any `slot_date`, any `occurrence_date` and yesterday, "today" being the date in the project's time zone. A meeting moved earlier therefore still uses up its slot. An `ended` series generates nothing | `sequence_no` from `NumberingService.allocateNumber`. `scheduled_at` from `default_time`. If the date is a non-working day or public holiday (calendar service), `needs_move = true` and a work item `site.meeting_move` goes to the chair (AC-21). No invitation for a generated occurrence (section 7.4) |
| Auto-draft agenda | System, 48 h before `scheduled_at` | Section 3.4 | Items created in the chair's view as drafts (not yet granted to others) |
| Issue agenda | `meeting:edit` (chair rule) | At least one item. Status `scheduled` | Status `agenda_issued`. `agenda_snapshot_hash` set. Item grants written (3.4). Invitation with an `.ics` file to the invitees. Reminder 24 h before is a work item to the chair, not an automatic issue |
| Reschedule | `meeting:edit` (chair rule) | Status `scheduled` or `agenda_issued`. Reason required. A non-working day returns `warnings: ['NON_WORKING_DAY']` and needs `acknowledge_warnings = true` | Same row, new date and time, same `sequence_no`. Invitation update. Audited with old and new date |
| Open | `meeting:edit` (chair rule) | Status `agenda_issued` | Status `in_progress`. The UI offers "issue and open" for a meeting whose agenda was never issued, as two calls |
| Record attendance | `meeting:edit` (chair rule) | Status `in_progress` or `held`. A guest needs name and organisation | `attendance`, `recorded_by`, `recorded_at`. No co-sign (section 2.6) |
| Close (Held) | `meeting:edit` (chair rule) | Every invited attendee has an attendance value (`ATTENDANCE_INCOMPLETE`, proposed) | Status `held`, `held_at`. Work item `site.minutes_issue` to the issuer, due in 2 working days. Next occurrence generated in the same transaction (AC-21). A "reminder at 1 day, escalation to the chair at 3 days" is the work item's overdue path |
| Cancel | `meeting:edit` (chair rule) | Status `scheduled` or `agenda_issued`. Reason required. An `in_progress` meeting is closed, not cancelled | Status `cancelled`. The number stays (R-24). Invitees notified. Next occurrence generated |

### 3.4 Agenda generation and permission-aware snapshot

1. At 48 h before the meeting the system reads the series template and, for each section, calls the provider `AgendaSourceProvider.items(meetingType, projectId, asOf, viewer)` (P-06) **once per invited organisation**, with a viewer representing that organisation's participants (A1, A2, A3, A4 narrowing applies inside the provider).
2. Items returned for the same source record by several organisations collapse into one `agenda_items` row. The row's grants are the organisations the provider returned it for. A subcontractor therefore sees only its own NCRs in the Quality section (R-28, AC-22).
3. **Matters arising** is built by this module, not by a provider (3.8): every open action of the series that the organisation may see.
4. The **Progress**, **Resources** and **Delays and hindrances** sections read this module's own data through `SiteReportInputs` (7.6). The **Look-ahead** section is a link to the manual look-ahead list (progress design). Sections 02 and 04 supply **Documents**, **Quality** and **HSE** through registered providers. A section with no registered provider shows "not available" and does not fail the agenda.
5. Every provider call has a timeout (product default 3 seconds) and a cap on items (`max_items`, default 10) with a "see all" link. A slow provider yields an empty section with a visible marker, never a blocked agenda.
6. The snapshot hash covers the item rows and their source record ids and versions at generation time, so the record shows what was known then.

### 3.5 Minutes version

```mermaid
stateDiagram-v2
    [*] --> Draft: issuer or chair starts minutes
    Draft --> IssuedForComment: issue (minutes:issue)
    IssuedForComment --> Superseded: issuer issues a revision
    IssuedForComment --> Approved: approver approves, or deemed
    Approved --> Superseded: a later version is approved
    Draft --> Withdrawn: discarded
```

Distribution and acknowledgement follow Approved (3.7) and are tracked on `mom_distributions`, not as a minutes status.

The **configured issuer** rule, written out: the caller's `party_org_id` equals `meeting_series.minutes_issuer_org_id`, and when `minutes_issuer_user_id` is set the caller is that user or holds the same role in the same organisation. A contractor user trying to issue a consultant-issued series gets `403 FORBIDDEN` (AC-25). The **draft editors** are the issuer organisation, the chair and the secretary, each holding `minutes:create`.

| Transition | Permission and ABAC | Guards | Effects |
| --- | --- | --- | --- |
| Start draft | `minutes:create` (A1, issuer or draft-editor rule) | Meeting `in_progress` or `held`. No other draft | Draft pre-filled from the agenda snapshot, attendance and carried-forward actions. During the meeting the chair or secretary records items and actions here |
| Edit items | `minutes:create` (same rule) | Version `draft` (`MINUTES_LOCKED` otherwise). Removing an item whose action is already live is refused | Items written. Tags and visibility set per item |
| Issue for comment | `minutes:issue` (configured issuer rule) | Meeting `held`. Every decision has `decided_by_party_class`. Every action item has an assignee organisation that is a project participant and a due date (`ACTION_OWNER_INVALID`). Attendance complete | One transaction: allocate `ref` for each new action, make them live, write grants for items, actions and renditions, set `comment_window_closes_at = addBusinessTime(now, comment_window_wd)`, write `locked_hash`, start the engine instance `03.mom_approval` (or `withdraw` the previous version's instance first), publish `meeting_action.changed` for each new action, queue the renditions. Audit: version, hash, counts |
| Comment | `minutes:comment` (A1, A2, an invitee or a tagged party, and only for items it can see) | Window open (`COMMENT_WINDOW_CLOSED`, proposed) | Comment created, issuer notified |
| Resolve comment | `minutes:issue` (configured issuer rule) | Reason required for a rejection | Comment `accepted` or `rejected` with note. An accepted comment is applied in the next version |
| Revise | `minutes:create` then `minutes:issue` | A change note is required for a correction after approval | New draft copies the items with the same `item_key`. On issue the older version becomes `superseded` and its engine instance is withdrawn. An approved version stays `is_current` until the newer one is approved |
| Approve | Engine decision `approved` at step `approve`: `minutes:approve` (A1, A2, A6 assigned step). Which organisation is the series' approver rule | All comments resolved (`MINUTES_COMMENTS_OPEN`, proposed). With `requires_external_approver`, the approver's organisation differs from the issuer's (the module passes the constraint through `extraConstraints`, which can only tighten the template) | Sets `approved`, `approved_at`, `approval_basis = 'approver'`, `is_current`, publishes E-26. A signature is recorded (`signature:create`, U-14 basic) |
| Deemed acceptance | Engine outcome `deemed_accepted` (system) at the end of the window | Only when `auto_approve` is true, no comment is open and the series is not `requires_external_approver` (the deemed guard, request ER-1) | Same as approve, with `approval_basis = 'deemed_accepted'` and the window dates stored, so the audit shows why (spec §5.2). Never `approved` |

**What this design assumes and the code does not have yet (checked 2026-12-23).** The workflow
engine has no deemed guard (request ER-1) and no `users_from_facts` assignee rule (ER-2). There is
no transmittals module for the distribution of section 3.7. `meeting_series` has no minutes issuer
or approver columns. Slice S6 has to add each of these or ship without the behaviour that needs it.

**Who reads what of issued minutes (M06-3a).** Every company that gets the minutes, also one that is
only tagged on an item, reads the whole attendee list. A stored attendee name is a copy: erasing a
person does not reach it, which belongs on the list of questions for counsel. Who was given no copy,
and why, is told to the company that runs the series alone, in the route and in the database.

### 3.6 Comment cycle

The comment window is `comment_window_wd` working days from issue. An item or a general comment can be raised until the window closes. The issuer resolves every comment: accept (and apply it in the next version) or reject with a reason. Approval is refused while a comment is open. A deemed acceptance is allowed only when none is open. Non-acknowledgement never blocks the next meeting (spec §5.2).

### 3.7 Distribution and acknowledgement

The layering rule (3.0, 2.1) means `site` cannot call `documents`. Distribution runs through events and a read interface the `site` module owns:

1. On approval the outbox publishes `minutes.approved.v1` (E-26) in the same transaction.
2. The `documents` module consumes it and calls `MinutesDistribution.get(meetingId, versionNo)`, a read interface of `site`. The answer lists, per audience, the rendition document version, the recipient participants (the invitees, the series distribution list and the tagged parties, with record-only guests marked external), `ack_required` and `ack_due_at = addBusinessTime(approved_at, ack_due_wd)`. If a rendition is not `ready`, the answer says so and the consumer retries with backoff (at-least-once, ADR-0013).
3. `documents` issues one transmittal of purpose `for_information` per audience, acting as the system on behalf of the issuer, with `meeting_id` set (glossary C-22). External recipients get secure links. It publishes `transmittal.issued.v1` (event request EV-1).
4. `site` consumes it, writes `mom_distributions.transmittal_id` and `distributed_at`, and the minutes show Distributed.
5. Recipients acknowledge on the transmittal. `documents` publishes `transmittal.acknowledged.v1` (EV-2). When every required recipient has acknowledged, `site` sets the distribution `acknowledged`. The reminder at day 3 and the escalation at day 5 to the recipient's organisation lead and the chair are the transmittal's engine SLA, not a second clock here.
6. The permission that authorises a minutes acknowledgement is open: the spec names `meeting:acknowledge`, the transmittal flow uses `transmittal:acknowledge` (Q-12).

The distribution is never done inside the approval transaction. The engine's state hook must not call back into the engine (ADR-0014 D1), and a transmittal issue starts an engine instance.

### 3.8 Action item

```mermaid
stateDiagram-v2
    [*] --> Open: minutes issued, or ad hoc create
    Open --> InProgress: assignee starts
    Open --> Done: assignee completes
    InProgress --> Done: assignee completes
    Done --> Closed: raiser or chair verifies
    Done --> Open: verifier returns with reason
    Open --> Cancelled: chair cancels
    InProgress --> Cancelled: chair cancels
    Open --> Open: re-dated with reason
    Closed --> [*]
    Cancelled --> [*]
```

The **assignee** rule, written out: an action is assigned to `assignee_org_id` and optionally `assignee_user_id`. "Own" in the catalogue note for `meeting_action:edit` means: the caller's `party_org_id` equals `assignee_org_id` (A2 on the assigned organisation) and, when `assignee_user_id` is set, the caller is that user or holds `meeting_action:assign` in the same organisation. This is not A5, which means `created_by`.

| Transition | Permission and ABAC | Guards | Effects |
| --- | --- | --- | --- |
| Create (from minutes) | `minutes:issue`, as part of issue (3.5) | Assignee organisation is a participant. Due date set | `ref` allocated. Status `open`. Work item. E-25 |
| Create (ad hoc) | `meeting_action:create` (A1, A2) | Assignee organisation is a participant. Raiser holds a role that can raise to that party | Same, `origin_kind = 'ad_hoc'` |
| Claim | `meeting_action:edit` (assignee rule) | `assignee_user_id` is null | Sets the person, closes the other users' work items for the action, update `claimed` |
| Start | `meeting_action:edit` (assignee rule) | Status `open` | `in_progress` |
| Complete | `meeting_action:edit` (assignee rule) | A note or at least one attachment (evidence). Status `open` or `in_progress` | `done`. Engine `start` (first time) or `resubmit` of `03.action_close` |
| Verify and close | Engine decision `approved` at step `verify`: `meeting_action:close` (A1, A6 assigned step) | The caller is the raiser or the chair (4.2) | `closed`. E-25 |
| Return | Engine decision `revise_and_resubmit` at step `verify` | Reason required | `open`. The assignee's work item reopens |
| Re-date | `meeting_action:edit` (any visible holder, including the assignee) | Reason required. New date later than today | `due_date` changes, `deferral_count + 1`, update `redated`. The raiser and the chair are notified, and the chair gets a distinct notice when the count reaches 2 (spec §5.3). Question Q-7 |
| Reassign | `meeting_action:assign` (A1, A2) | New assignee organisation is a participant | Grants updated: the old addressee revoked, the new one granted. Update `reassigned`. Work items move |
| Cancel | `meeting_action:close` (chair rule) | Reason required. Status `open` or `in_progress` | `cancelled`. A live action cannot be deleted |

Closing a linked RFI, NCR or submittal never closes the action. `site` consumes `workflow.closed.v1` (E-01), finds open actions that link the record through `record_link`, and sends the assignee a notification of class `activity` that asks them to close it (spec §5.3). The consumer changes no action state.

### 3.9 Carry-forward

When the agenda is generated for meeting N of a series, the system selects, for the series, every action whose status is not `closed` and not `cancelled` and whose origin minutes are issued. A `done` action waiting for verification is included, because it is not closed. For each action it creates a `carried_forward` agenda item in the Matters arising section showing the origin meeting number, the age in days since the origin meeting was held, and the deferral count. The item's grants are the intersection of the action's grantees and the meeting's invited organisations, so a restricted action appears only to those who may see it. The action keeps its number and its history. During the meeting, a decision to defer is a re-date with a reason. A discussion without a change is an `action_updates` row of kind `discussed` with the `meeting_id`.

Invariants the tests assert (R-25): every open action of the series appears exactly once on the next meeting's agenda for every organisation that may see it. No closed or cancelled action appears. The deferral count equals the number of `redated` updates. The selection is deterministic for a fixed clock.

### 3.10 Organisation-assigned actions and My Work

A My Work row is one row per assignee (ADR-0015 D2). For an action with a person, one row. For an action with an organisation only, the module publishes one row for each active user of that organisation who holds `meeting_action:edit` on the project, capped at 200 users (the engine's candidate cap), all with `source = 'site.action'` and the same `source_id`. Claiming closes the others. A change in who holds the string is picked up by the E-07 consumer and the nightly reconcile. The `WorkItemSource` port (ADR-0015) lists the open assignments so a rebuild can restore the rows. An organisation-queue work item that avoids the fan-out is a possible later request (ER-3).

The role dashboards of the assignee read the same data through the list endpoint (`assignee_org_id`, `status`, `overdue`), so no second projection exists.

## 4. Workflow use (ADR-0014)

### 4.1 Registered record types

Registered once at boot with `registerRecordType` before the server listens. Template keys follow INTEGRATION_MAP section 2.2.

| Record type | Template key | Steps | Facts (ids, enums and flags only) | State handler |
| --- | --- | --- | --- | --- |
| `daily_site_report` | `03.dsr_countersign` | `contractor_review` then `countersign` | `reportingOrgId`, `locationId`, `siteStatus`, `weatherBasis`, `flagCount`, `submitterCanReview` | `returned` on `revise_and_resubmit`, `countersigned` on `approved` |
| `minutes_version` | `03.mom_approval` | `approve` (manual) or `approve_auto` (deemed allowed) | `seriesId`, `approverRule`, `autoApprove`, `requiresExternalApprover`, `issuerOrgId`, `hasContractualDecision`, `commentWindowClosesAt` | `approved` with basis `approver` or `deemed_accepted` |
| `meeting_action` | `03.action_close` | `verify` | `verifierUserIds` (raiser and chair), `assigneeOrgId` | `closed` on `approved`, `open` on `revise_and_resubmit` |

The progress report certification template `03.progress_certification` belongs to the progress design. `03.baseline_acceptance` is R2.

### 4.2 Default template seeds

**`03.dsr_countersign`**

| Step | Assignee rule | Permission | Outcomes | SLA | Notes |
| --- | --- | --- | --- | --- | --- |
| `contractor_review` | `role_in_participant`: project manager of the reporting organisation | `dsr:review` | `approved` (moves on), `revise_and_resubmit` | `review_wd` (1) | `when: not facts.submitterCanReview`. `actor_not: [instance.submitter]`. Skipped and recorded when the submitter can review (a PM who submits does not review their own report) |
| `countersign` | `rule`: consultant resident engineer with an ABAC filter on `facts.locationId` (A4) | `dsr:approve` | `approved`, `revise_and_resubmit` | `countersign_wd` (2). `escalation`: consultant project lead, then the developer | `signature_required: true` (basic). `allow_deemed: false`. The consultant's lead may reassign with `approval_step:reassign` |

The two SLA values plus the review step add up to the lock window (3 working days), which is the intent of the spec defaults. The engine owns clocks, delegation and escalation. Escalation never approves.

**`03.mom_approval`**

| Step | Assignee rule | Permission | Outcomes | SLA | Notes |
| --- | --- | --- | --- | --- | --- |
| `approve` | `role_in_participant` per `facts.approverRule`: the chair organisation's project manager, the consultant's resident engineer, or the developer's representative | `minutes:approve` | `approved`, `revise_and_resubmit` | `comment_window_wd` (3), reminders at 1 working day before, escalation to the chair | `when: not facts.autoApprove`. `signature_required: true` (basic). The module adds `different_org_from: [facts.issuerOrgId]` through `extraConstraints` when `requiresExternalApprover` |
| `approve_auto` | Same | Same | Same, plus the system outcome `deemed_accepted` | Same | `when: facts.autoApprove`. `allow_deemed: true`. The deemed guard (ER-1) refuses the outcome while a comment is open |

`revise_and_resubmit` here means the issuer revises: the module issues a new version, which withdraws this instance and starts a new one. Each version has its own instance, so cycles stay simple.

**`03.action_close`**

| Step | Assignee rule | Permission | Outcomes | SLA | Notes |
| --- | --- | --- | --- | --- | --- |
| `verify` | `users_from_facts` (ER-2): `facts.verifierUserIds` | `meeting_action:close` | `approved`, `revise_and_resubmit` | 5 working days, escalation to the chair's organisation lead | The first valid decision wins and the other candidates' work items close in the same transaction |

### 4.3 Handlers, work items, SLA

- **Handlers** run inside the engine's transaction. They set the record's state, write the audit event and the outbox rows, and must be idempotent. They never call the engine's write API (ADR-0014 D1). Distribution, rendition and notification work happens after commit.
- **Work items.** The engine writes the work items for its steps. The module publishes the others through `work_item.upserted` and `work_item.closed` (E-03) and implements the `WorkItemSource` port (ADR-0015 D2), so a rebuild is possible.

| Source key | Assignee | Created by | Closed by |
| --- | --- | --- | --- |
| `site.dsr_submit` | The report's author, and the compiler's engineers | Ensure or create | Submit |
| `site.dsr_missing` | Contractor PM, then the consultant RE after two missed days | The 20:00 job | The report is submitted |
| `site.dsr_section_review` | Compiler organisation PM | Section submitted | Section returned or the report submitted |
| `site.agenda_issue` | Chair or secretary | Auto-draft | Agenda issued, meeting cancelled |
| `site.meeting_move` | Chair | A generated date on a non-working day | Rescheduled, or the date accepted |
| `site.minutes_issue` | Issuer | Meeting closed | Minutes issued |
| `site.minutes_comment` | Each invitee and tagged organisation's users | Issue for comment | Window closes, or the user comments |
| `site.action` | Assignee (3.10) | Action live | Done or cancelled |

- **SLA clocks** for engine steps are the engine's. Module clocks (`lock_due_at`, `comment_window_closes_at`, `ack_due_at`) are computed with `addBusinessTime` from the calendar service and stored, never recomputed from weekday arithmetic.
- **Reminders for actions** (2 working days before due, on the due date, weekly while overdue) come from a daily job at 07:00 Asia/Dubai that publishes `meeting_action.reminder_due.v1` (event request EV-3). The overdue flag itself is the ADR-0015 sweeper's.

### 4.4 Engine requests

| ID | Request | Why |
| --- | --- | --- |
| ER-1 | A **deemed guard**: a record type registers a predicate `canDeem(tx, instanceId)`. The engine evaluates it in the timer transaction before it records `deemed_accepted`. A false result leaves the step open, continues escalation and audits `workflow.deemed_blocked` | ADR-0014 D5 allows deemed outcomes, but minutes may be deemed accepted only when no comment is open. A handler veto would roll back and loop |
| ER-2 | An assignee rule `users_from_facts` that reads a list of user ids from the facts, capped at the candidate cap | The action verifier is "the raiser or the chair". Neither `user` nor `role_in_participant` expresses it |
| ER-3 | Optional: work items assigned to an organisation (an organisation queue) with a claim, to avoid the fan-out in 3.10 | Scale and tidiness. R1 works without it |

## 5. API

### 5.1 Conventions

Base path `/v1/projects/{projectId}` (`P` below) for every project-owned route (R5). The two exceptions are caller-scoped reads under `/v1/me/`. JSON is camelCase (R1), matching `@pm/contracts`. Database columns stay snake_case. Errors are RFC 9457 `application/problem+json` with `code` and `requestId`. Every response carries `X-Request-Id`. Every route declares its permission, or the API refuses to start. Lists are keyset-paged with `limit` at most 100 and an opaque signed `cursor`, and filters are allow-listed. The OpenAPI 3.1 file is generated from the Zod schemas in `packages/contracts`.

**Idempotency (R6).** Every `POST` that creates a record or runs a command takes `Idempotency-Key`, handled by the one platform store of `docs/api/conventions.md` (PR #71): scope `(tenant_id, user_id, key)` with the tenant-scoped user, a fingerprint of method, route template and body hash, a different fingerprint is `422 IDEMPOTENCY_KEY_REUSED`, only 2xx responses are stored and replayed, every 4xx is evaluated again, the order is authenticate, authorise, replay lookup, then state checks, and a concurrent duplicate waits on the unique index under a bounded `lock_timeout` and then gets `409 IDEMPOTENCY_IN_PROGRESS` with `Retry-After`. This module keeps no idempotency table of its own.

**Concurrency (R2).** Every `PATCH`, `PUT` and `DELETE` of a versioned record sends `If-Match` with the `ETag` it last received. Responses carry `rowVersion` and an `ETag`. A stale `If-Match` is `409 STALE_VERSION`.

**Status codes (R3, R4).** `409` is used only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`. Every other business rule, including duplicates and locked or wrong-state records, is `422` with its own stable code (`DSR_DUPLICATE`, `DSR_LOCKED`, `DSR_NOT_EDITABLE`, `MINUTES_LOCKED` and the others in 9.1). A path id or a query id that scopes a read, if missing or hidden, is `404 NOT_FOUND`. A missing or hidden body id is `422 REFERENCE_INVALID`. The two are indistinguishable between missing and hidden. A forbidden action on a visible object is `403 FORBIDDEN`. A schema failure is `400 VALIDATION_FAILED`.

### 5.2 Endpoints

#### Settings and weather

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET P/site-settings` | `dsr:view` | |
| `PATCH P/site-settings` | `project:edit_site_settings` | `dsrGranularity` cannot change once a report exists (`VALIDATION_FAILED`) |
| `GET P/weather-observations?from&to` | `dsr:view` | Provider data only. Keyset |

#### Daily reports

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET P/daily-reports` | `dsr:view` | Filters `dateFrom`, `dateTo`, `ownerOrgId`, `locationId`, `status`, `lateEntry`. A subcontractor sees reports that have a section of its own organisation, and counts only its own lines |
| `POST P/daily-reports` | `dsr:create` | `422 DSR_DUPLICATE`. `422 REFERENCE_INVALID` for a hidden location |
| `PUT P/daily-reports/by-key/{reportDate}` | `dsr:create` | Ensure (2.4). Body `ownerOrgId`, `locationId`. Returns `201` or `200` |
| `GET P/daily-reports/{reportId}` | `dsr:view` | Sections and lines filtered by the caller's `PartyVisibility`. S3 fields masked |
| `PATCH P/daily-reports/{reportId}` | `dsr:edit` | Header fields. `DSR_NOT_EDITABLE`, `DSR_LOCKED` |
| `PUT P/daily-reports/{reportId}/weather` | `dsr:edit` | Manual override with `reason`. Provider capture is `POST .../weather:capture` |
| `POST P/daily-reports/{reportId}:submit` | `dsr:submit` | `DSR_WEATHER_MISSING`, `DSR_SECTION_OPEN`, `ATTACHMENT_NOT_READY`, `PROGRESS_GATE_BLOCKED` |
| `POST P/daily-reports/{reportId}/amendments` | `dsr:edit` | `DSR_NOT_LOCKED` |
| `POST P/daily-reports/{reportId}:export` | `dsr:export` | `202` with a job id. Result is a document id |
| `GET P/daily-reports/compliance?from&to` | `dsr:view` | Gap calendar, late and missing days, counter-sign backlog, manual-weather rate, geofence failure rate. Per required reporter organisation |

The consultant's counter-sign and return, and the contractor PM's review, use the engine's project route `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions` (ADR-0014 D1, R5). This module adds no duplicate endpoint. The client finds the step id from the work item.

#### Sections and lines

| Method and path | Permission | Notes |
| --- | --- | --- |
| `POST P/daily-reports/{reportId}/sections` | `dsr:create` | Own organisation only |
| `PATCH P/dsr-sections/{sectionId}` | `dsr:edit` | `noActivity`, `summaryText` |
| `POST P/dsr-sections/{sectionId}:submit` | `dsr:submit` | |
| `POST P/dsr-sections/{sectionId}:return` | `dsr:review` | Reason required |
| `POST P/dsr-sections/{sectionId}:copy-previous` | `dsr:edit` | Copies yesterday's manpower and equipment lines into the draft |
| `GET`, `POST`, `PATCH`, `DELETE` on `P/dsr-sections/{sectionId}/manpower-lines`, `/equipment-lines`, `/work-lines`, `/hindrances`, `/visitors`, `/notes`, `/blocker-links` | `dsr:view`, `dsr:edit` | Each write takes `clientId` (optional) and `If-Match`. `DSR_NOT_EDITABLE`, `DSR_LOCKED`. `PROGRESS_GATE_BLOCKED` on work lines |
| `POST P/dsr-sections/{sectionId}/conflict-resolutions` | `dsr:edit` | Amendment 1, section 3.2.5. `STALE_VERSION`, `DSR_NOT_EDITABLE`, `DSR_LOCKED` |
| `POST P/dsr-blocker-links:raise` | `dsr:edit` plus `blocker:create` (BR-1) | Creates a blocker through `Blockers.raise` and links it. `422 MONEY_IN_TEXT` |

#### Evidence

| Method and path | Permission | Notes |
| --- | --- | --- |
| `POST P/work-lines/{workLineId}/photo-captures` | `attachment:add` | Body `documentVersionId` (uploaded through the documents API), `capturedAtDevice`, `queuedOffline`. Same route shape for `hindrances` and `notes`. Returns `pending` |
| `GET P/photo-captures/{photoCaptureId}` | `dsr:view` | GPS and heading masked unless `evidence:view_original` is held. The original download is the documents API |

#### Meetings

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET`, `POST P/meeting-series` | `meeting:view`, `meeting:create` | A duplicate `code` returns `VALIDATION_FAILED` with the field named |
| `GET`, `PATCH P/meeting-series/{seriesId}` | `meeting:view`, `meeting:edit` | Changing issuer or approver rule is audited |
| `GET P/meetings` | `meeting:view` | Filters `seriesId`, `status`, `from`, `to` |
| `POST P/meeting-series/{seriesId}/end` | `meeting:edit` | Body `reason`. `If-Match` takes `seriesRowVersion` of a meeting |
| `POST P/meeting-series/{seriesId}/meetings` | `meeting:edit` | One-off extra occurrence |
| `GET`, `PATCH P/meetings/{meetingId}` | `meeting:view`, `meeting:edit` | |
| `POST P/meetings/{meetingId}:issue-agenda`, `:open`, `:close`, `:cancel`, `:reschedule` | `meeting:edit` | `MEETING_STATE_INVALID`, `ATTENDANCE_INCOMPLETE` |
| `POST P/meetings/{meetingId}/agenda-items`, `PATCH` and `DELETE P/agenda-items/{agendaItemId}` | `meeting:edit` | Manual items |
| `POST P/meetings/{meetingId}/agenda:regenerate` | `meeting:edit` | Rebuilds auto items while `scheduled` |
| `PUT P/meetings/{meetingId}/attendees`, `PATCH P/attendees/{attendeeId}` | `meeting:edit` | Guests need name and organisation |
| `GET /v1/me/meetings?from&to` | `meeting:view` | Also the meetings `CalendarSource` of the combined calendar (dashboards design section 11, which owns the screen, the other sources and the `.ics` feed). The caller's meetings as attendee or tagged party in the **active tenant** only (U-44 meetings half). The cross-tenant project picker is `tenants_for_identity()`, which the session and the platform own. This module does not read across tenants |
| `GET P/meetings/{meetingId}/invitation.ics` | `meeting:view` | iCalendar file with a stable `UID` and `SEQUENCE` for updates |

#### Minutes

| Method and path | Permission | Notes |
| --- | --- | --- |
| `POST P/meetings/{meetingId}/minutes` | `minutes:create` | Starts the draft |
| `GET P/minutes/latest` | `minutes:view` | Latest issued minutes for the dashboard (2.7a). Filters `seriesType`, `seriesId`. An empty result when none is visible |
| `GET P/minutes-versions/{minutesVersionId}` | `minutes:view` | Items filtered by grant. A tagged party sees its items only |
| `POST`, `PATCH`, `DELETE P/minutes-versions/{minutesVersionId}/items` | `minutes:create` | `MINUTES_LOCKED` after issue |
| `POST P/minutes-versions/{minutesVersionId}:issue` | `minutes:issue` | `ACTION_OWNER_INVALID`, `MINUTES_STATE_INVALID` |
| `POST P/minutes-versions/{minutesVersionId}/comments` | `minutes:comment` | `COMMENT_WINDOW_CLOSED` |
| `PATCH P/minutes-comments/{commentId}` | `minutes:issue` | Resolve |
| `POST P/meetings/{meetingId}/minutes:revise` | `minutes:create` | New draft from the current version |
| `GET P/minutes-versions/{minutesVersionId}/renditions/{audienceKey}` | `minutes:view` | Document id and short-lived signed URL (documents API) |

Approval and the action verification use the same engine project route `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions`. Acknowledgement is the spec 02 transmittal endpoint (3.7).

#### Actions

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET P/meeting-actions` | `meeting_action:view` | Filters `assigneeOrgId`, `assigneeUserId`, `raisedByOrgId`, `status`, `overdue`, `seriesId`, `dueBefore`. Keyset. This feeds the role dashboards |
| `POST P/meeting-actions` | `meeting_action:create` | Ad hoc. `ACTION_OWNER_INVALID` |
| `GET`, `PATCH P/meeting-actions/{actionId}` | `meeting_action:view`, `meeting_action:edit` | |
| `POST P/meeting-actions/{actionId}:claim`, `:start`, `:complete`, `:redate`, `:cancel` | `meeting_action:edit`, `meeting_action:close` for cancel | |
| `POST P/meeting-actions/{actionId}:reassign` | `meeting_action:assign` | |
| `GET P/meeting-actions/{actionId}/updates` | `meeting_action:view` | The history of deferrals and discussions |

### 5.3 Ports

| Port | Direction | Notes |
| --- | --- | --- |
| P-06 `AgendaSourceProvider.items` | Provided (the interface). Specs 02 and 04 (and later 05, 06) register providers | 3.4 |
| P-11 `WeatherDays.query` | Provided | 3.2.1 |
| `SiteReportInputs` | Provided | 7.6 |
| `MinutesDistribution.get` | Provided to `documents` | 3.7 |
| `LatestMinutes.get` | Provided to the dashboards (PR #76) | 2.7a |
| `CalendarSource.list` (meetings) | Provided to the combined calendar (dashboards design section 11) | Returns the viewer's meetings in a window, filtered by this module's grants. Same data as `GET /v1/me/meetings`, with a stable `UID` and `SEQUENCE` |
| `SiteDelayEvidence.query` | Provided to the variations and EOT design (R1) | 2.4a |
| `WorkItemSource.listOpenAssignments` | Provided to the My Work rebuild | 4.3 |
| P-01 `ProgressGate.check` | Required (the interface is `site`'s, spec 04 implements it) | 3.2.4 |
| `WorkflowEngine` (`start`, `resubmit`, `recall`, `withdraw`, `registerRecordType`) | Required | Section 4 |
| `AuditService.record(tx, event)`, `PolicyService`, `CalendarService`, `OutboxPublisher`, `SignatureService` | Required | |
| `DocumentsService` | Required | Attachment links, EXIF read after E-04, signed URLs |
| `DocGen` (ADR-0017) | Required | Bilingual minutes and DSR PDFs, Excel exports. Every job is submitted with `commercialScope: none`, because nothing in a minute, a daily log or an action is CON (R7, R8) |
| `NumberingService.allocateNumber` | Required | `ACT` numbers (A-1) |
| `RecordLinks.link` | Required | Links to RFIs, NCRs, submittals, blockers (platform `record_link`) |
| `ProjectStructure` | Required | WBS and LBS reads, site polygon, node types |
| `ParticipantDirectory` | Required | Participant and organisation checks, party class, record-only flag |
| `Blockers.raise`, `Blockers.resolve`, `Blockers.canView`, `Blockers.listForActivity`, `Blockers.summary` | Required | The platform register in `docs/design/blocker-register.md` (section 5 there) |

## 6. Events

Names, versions and the envelope follow INTEGRATION_MAP sections 0 and 1 and ADR-0013 D6: thin payloads (ids, versions, status codes, S0 and S1 values), written to the outbox in the producing transaction, at-least-once, consumers idempotent on `event_id`. No minute text, comment text, visitor or guest name, coordinate or file content is in an event. A consumer that needs more fetches it through the owning module's read interface, which applies the consumer's own permissions.

### 6.1 Produced

| ID | Event | Trigger | Thin payload | R1 consumers |
| --- | --- | --- | --- | --- |
| E-18 | `dsr.locked.v1` | Lock sweep | `dsr_id`, `report_date`, `reporting_org`, `locked_hash`, `site_status` (plus `location_id` and `late_entry`, request EV-5) | The variations and EOT design (R1, PR #83) for EOT evidence, the spec 03 delay chain (R2) |
| E-19 | `weather.observed.v1` | New provider observation stored | `site_point`, `observed_at`, `source`, `station_id`, `temperature_c`, `humidity_pct`, `heat_index_c`, `heat_index_formula_version`, `rain_mm`, `events[]` | Spec 04 heat log and midday-break flags |
| E-25 | `meeting_action.changed.v1` | Action created, re-dated, reassigned, done, closed or cancelled | `action_id`, `change_kind`, `status`, `due_date`, `linked_records[]`, `hasCost`, `owner` (as in the map). Needs `assignee_org_id`, `assignee_user_id`, `raised_by_org_id` and `series_id` too (request EV-4) | Specs 02, 04, 05 (the two-way link on the linked RFI, NCR or submittal), My Work through E-03, dashboards |
| E-26 | `minutes.approved.v1` | Version approved or deemed accepted | `meeting_id`, `version`, `item_keys[]` of decisions with `contractual_flag` and `has_cost` per key, `approval_basis`. Consumer fetches decision text | Spec 02 (distribution, 3.7). Spec 05 (R1, variations, deviations and EOT under L-045) for a contractual decision |
| (no map ID) | `meeting_series.invited.v1` | A series is created with its first meeting | `series_id`, `acting_org_id` | Notifications: one invitation for the series |
| (no map ID) | `meeting_series.ended.v1` | A series is ended | `series_id`, `acting_org_id` | Notifications: one notice for the series |
| (no map ID) | `meeting.changed.v1` | A meeting is moved to another moment, cancelled, or has its agenda issued | `meeting_id`, `change` (`rescheduled`, `cancelled`, `agenda_issued`), `scheduled_at`, `acting_org_id` | Notifications |
| E-03 | `work_item.upserted.v1`, `work_item.closed.v1` | Section 4.3 | As the map | My Work |

Not produced in this design: E-20, E-21, E-22 (progress and certification design), E-23 (the delay-event table is R2, Q-3), E-24 (schedule, R2).

### 6.2 Consumed

| ID | Event | Producer | What this module does |
| --- | --- | --- | --- |
| E-04 | `document.ready.v1` | Documents | Completes a `photo_captures` row: reads EXIF time and position from the documents read interface, sets the flags and `ready`. Marks a rendition `ready` |
| E-02 | `workflow.sla_breached.v1` | Engine | For `03.dsr_countersign`: marks the report "not countersigned in time" for the dashboard. For `03.mom_approval`: no state change (the engine itself emits the deemed outcome) |
| E-01 | `workflow.closed.v1` | Engine | Not used for state (the handler does that). Used to find open actions that link the closed record and send the assignee the prompt in 3.8, and by the nightly reconciliation of engine and record state |
| E-72 | `workflow.returned.v1` | Engine | Reconciliation only |
| E-07 | `participant.status_changed.v1` | Tenancy | A removed or suspended participant: open actions assigned to its organisation get a work item for the chair to reassign. A chair, issuer or invitee no longer valid raises a work item to the series' chair organisation. New invitee organisations are granted on future meetings only. DSR visibility needs no backfill because it is policy based (WSH) |
| E-08 | `project.status_changed.v1` | Projects | On closed: generators, the weather job and the sweeps stop, and writes are refused by the platform rule |
| E-06 | `rule_pack.published.v1` | Rules | When `calendar.*` keys change, recompute `needs_move` for scheduled meetings and create the chair work item where a date became a non-working day |
| EV-1 | `transmittal.issued.v1` | Documents | Stores `transmittal_id` and `distributed_at` on `mom_distributions` (3.7) |
| EV-2 | `transmittal.acknowledged.v1` | Documents | Sets the distribution `acknowledged` when every required recipient has acknowledged |

### 6.3 Event requests

EV-7 is retired. The blocker events are EV-B1 and EV-B2 in `docs/design/blocker-register.md`, accepted by the leader.

| ID | Request | Why |
| --- | --- | --- |
| EV-1 | `transmittal.issued.v1` with `transmittal_id`, `purpose`, `meeting_id`, `minutes_version_no`, `audience_key`, `recipient_participant_ids[]`. The document control design asks for the same event as its EV-2, without the minutes fields | Distribution is a transmittal per audience (3.7) |
| EV-2 | `transmittal.acknowledged.v1` with `transmittal_id`, `recipient_participant_id`, `acknowledged_at`, `all_required_acknowledged` | Minutes acknowledgement state without polling spec 02 |
| EV-3 | `meeting_action.reminder_due.v1` with `action_id`, `kind` (`due_soon`, `due_today`, `overdue_weekly`), `assignee_org_id`, `assignee_user_id`, `due_date`. Unnecessary if ADR-0015 offers a generic reminder for module-sourced items | Reminders for actions (spec §5.3) |
| EV-4 | Extend E-25 with `assignee_org_id`, `assignee_user_id`, `raised_by_org_id`, `series_id`, `change_kind` | L-041: actions go to an organisation and optionally a person. The map's single `owner` field cannot say it |
| EV-5 | Extend E-18 with `location_id` and `late_entry` | Reports can be location scoped, and late entries matter as evidence |
| EV-8 | `dsr.conflict_resolved.v1` with `dsr_id`, `resolution_id`, `replaced_user_id` (ids only) | The notification of amendment 1 goes through the planner |
| EV-6 | `dsr.submitted.v1` with `dsr_id`, `report_date`, `reporting_org`, `location_id`, `submission_no` | The progress design and the R2 evidence chain react at submission, not three working days later at lock |

## 7. Attachments, audit, My Work, notifications, search, report inputs

### 7.1 Attachments (L-016, ADR-0007)

Every record takes attachments through the platform `attachment_link` (`record_type`, `record_id`, `document_version_id`, `role`). This module defines the roles and the rules.

| Record | Roles | Rules |
| --- | --- | --- |
| Daily report and section | `evidence`, `voice_note` | Voice notes are S3. Visible to the uploader, the compiler PM and the RE |
| Work line, hindrance, note | `photo`, `video`, `evidence` | Each photo has a `photo_captures` row. Original files are kept, derived copies are separate |
| Amendment | `evidence` | The only way to add a file after lock |
| Meeting | `agenda_pack`, `sign_in_sheet`, `presentation`, `recording`, `photo` | A recording is S3: visible to the chair, the issuer and the uploader. Attendees see the minutes, not the audio |
| Minutes version | `rendition` (derived), `attachment` | Renditions are generated, never uploaded |
| Minutes item | `attachment` | Inherits the item's grants |
| Action | `closure_evidence`, `attachment` | Closure evidence is required to complete (3.8) |

Rules: `attachment:add` and `attachment:remove` apply on top of the parent record permission. A file counts only when scanned and ready (E-04). The locked hash covers the SHA-256 of every attachment on the report. A locked record accepts no new attachment link except through an amendment. A removal on a submitted or locked record is refused (`DSR_NOT_EDITABLE`, `DSR_LOCKED`).

### 7.2 Audit

The audit event is written in the same transaction as the change (Standards, spec 01 R-11, R-12). It holds identifiers, versions, statuses, counts and hashes. It never holds a minute, a comment, a note, a visitor name, a guest name or a coordinate.

| Area | Audit actions |
| --- | --- |
| DSR | `dsr.created`, `dsr.section_created`, `dsr.section_submitted`, `dsr.section_returned`, `dsr.weather_captured`, `dsr.weather_overridden`, `dsr.submitted`, `dsr.returned`, `dsr.countersigned`, `dsr.locked`, `dsr.amended`, `dsr.exported`, `photo.flagged` |
| Meetings | `meeting_series.created`, `meeting_series.updated` (issuer or approver rule changes carry old and new ids), `meeting.generated`, `meeting.agenda_issued`, `meeting.rescheduled`, `meeting.opened`, `meeting.held`, `meeting.cancelled`, `attendance.recorded` |
| Minutes | `minutes.issued`, `minutes.comment_resolved`, `minutes.approved` (with `approval_basis` and window dates), `minutes.superseded`, `minutes.distributed` |
| Actions | `action.created`, `action.claimed`, `action.redated`, `action.reassigned`, `action.completed`, `action.closed`, `action.returned`, `action.cancelled` |

Grant writes are audited by the tenancy functions. The locked hash and the minutes hash are the integrity evidence, not a substitute for the audit chain.

### 7.3 My Work and ball in court

Section 4.3 lists the work items. The ball in court is the party that must act: the author for a draft or returned report, the contractor PM for a submitted one awaiting review, the consultant RE for one awaiting counter-sign, the issuer for held meetings without issued minutes, the approver for minutes under comment, the assignee for an open action, the verifier for a done action. `ball_in_court_since` is the time the state was entered. Each work item title is S0 (record ref and a type label). It carries no free text.

### 7.4 Notifications (U-09, ADR-0015)

Classes are those of ADR-0015 D4. Channels in R1: in-app and email. Templates exist in English and Arabic, chosen by the recipient's locale. An email carries the record reference and a link, not the minute or note text.

| Notification | Recipients | Class |
| --- | --- | --- |
| DSR submit due, missing, escalated | Author, contractor PM, consultant RE | `deadline` |
| Section submitted or returned | Compiler PM, section author | `assignment` |
| Report submitted (FYI) | Consultant RE | `activity` |
| Report countersigned, returned, locked-not-countersigned | Contractor PM, author | `outcome` |
| Amendment added | Consultant RE, compiler PM | `outcome` |
| Your value on a report line was replaced (amendment 1) | The author of the replaced value, in-app only | `activity` |
| Meeting invitation, update, cancellation (with `.ics`) | Invitees and tagged parties | `assignment` |
| Agenda reminder, minutes due | Chair, secretary, issuer | `deadline` |
| Minutes issued for comment, approved | Invitees and tagged parties | `outcome` |
| Comment on minutes | Issuer | `activity` |
| Acknowledgement reminder and escalation | Recipient, recipient's organisation lead, chair | `deadline` |
| Action assigned, reassigned, due, overdue, deferred twice, linked record closed | Assignee, raiser, chair | `assignment`, `deadline` or `activity` |

**Built so far.** Meeting notices are shown in the app only; there is no email and no `.ics` file yet. A series gives one notice when it is created and one when it ends. After that a notice is sent only for a meeting that is moved, cancelled or has its agenda issued on its own: a generated occurrence sends none, and neither do the meetings an ended series cancels. A company without a login is told through the main contractor that acts for it, to those whose role may change a meeting, and only where that contractor can see the record.

Every notification goes through the ADR-0015 planner. This module makes no direct send, and the meeting invitation with its `.ics` file is a planner template with a link to the file (R8). A notification for a record the recipient can no longer view is suppressed at send time (ADR-0015 D5). An item restricted to one party never appears in another party's notification.

### 7.5 Search fields (ADR-0016)

A record type is searchable only if its `view` policy compiles to the engine-neutral attributes, and the policy service declares that. The hydrate step re-checks RLS and the live grants, so a revoked grant is enforced at once.

| Record type | Indexed text (S0 and S1 only) | Filter attributes |
| --- | --- | --- |
| `daily_site_report` | `ref`, `summary_text`, organisation name | project, report date, `owner_org_id`, location, status, `site_status`, `late_entry` |
| `dsr_work_line` | `description`, activity code and name | project, section organisation, location, report date |
| `dsr_hindrance` | `description` | project, section organisation, category, report date, location |
| `dsr_note` | `text` | project, section organisation, kind, report date |
| `meeting` | `ref`, series title | project, series, status, occurrence date |
| `agenda_item` | titles | project, meeting, section |
| `minutes_item` | `text_en`, `text_ar`, `meeting_ref` | project, kind, `contractual_flag`, tagged organisations, meeting date |
| `meeting_action` | `ref`, titles, `description` | project, assignee organisation and user, raised-by organisation, status, due date, series, priority |

Never indexed, logged or snippeted: visitor and guest names, GPS and heading, voice and recording transcripts, amendment diffs, comment text. Manpower and equipment lines are numbers and enums with no text, so they are filtered through lists, not search.

### 7.6 Progress-report inputs (U-16)

The progress design builds the live report and the frozen snapshot. This module supplies a read port, `SiteReportInputs`, that returns DSR-derived and meeting-derived data for spec 03 section 7.6. Every method takes a `viewer` and applies `PartyVisibility` and A4, so a report generated for a viewer contains only what that viewer may see. The contractor, the consultant and the developer get all sections. A subcontractor's own-package view is built from its own section only.

A report counts the reports in status `submitted`, `countersigned` and `locked`. A draft or returned report never counts. Amendments are applied as an overlay and counted, and the output names how many amended days it contains. A frozen snapshot records `data_cutoff_at` and the number of source records, and a later amendment never changes it (AC-16).

| Method | Report section (spec §7.6) | Contents and rules |
| --- | --- | --- |
| `manpower(period, groupBy)` | 6 Manpower | Headcount by trade and organisation. Daily total is the sum of line headcounts. Average and peak daily total over the period's working days. Man-days cumulative is the running sum of daily totals. Man-hours is `headcount * hours_each` summed. Daily histogram |
| `equipment(period)` | 7 Equipment | Days and hours by category and status (working, idle, breakdown, standby) |
| `weatherDays(period)` | 9 Weather and non-working days | Days affected by rain, sandstorm and extreme heat from provider observations, with the station, plus days whose summary is manual, marked as such. Extreme-heat thresholds come from the rule pack through spec 04 |
| `hindrances(period)` | 10 Delays and hindrances | Count by category, trades affected, idle-crew totals, open and closed, linked blockers (through `Blockers.summary`). Delay events join in R2. The result includes `byCauseClass` (the canonical set: owner, consultant, main contractor, MEP contractor, subcontractor, supplier, authority by kind, neutral by cause, unknown) for the owner's delay view. |
| `keyPhotos(period, locationId, minCount)` | 8 Key photos | Photos with `evidence_state = ready` and `geofence_result = 'INSIDE'`, ordered by location and date, with the work-line description as caption. The report uses derived copies. Faces are not blurred automatically in R1, so an export to an authority needs a manual check (spec §4.6) |
| `dsrCompliance(period)` | 2 Executive summary, 14 | Submission rate, late and missing days, counter-sign backlog, manual-weather rate, geofence failure rate |
| `openActions(asOf, limit)` | 2 key issues, 13 Open items | Overdue and open actions by assignee organisation with age and deferral count. Section 13 also lists overdue RFIs and NCRs from specs 02 and 04 |
| `recentMinutes(limit)` and `dsrIndex(period)` | 15 Appendices | The latest approved minutes versions (document ids of the viewer's rendition) and the index of reports in the period |

Performance: every method reads indexed ranges on `(tenant_id, project_id, report_date)` and `(tenant_id, project_id, owner_org_id, status, due_date)`. A large project produces about 150,000 line rows a year, so a monthly range reads about 12,000 rows. The budget is p95 under 300 ms for a monthly range, asserted by a query-count test and `EXPLAIN (ANALYZE)` evidence in the slice PR. No materialised view is built in R1.

### 7.7 Observability

Structured logs carry `requestId`, `tenantId`, project id and record ids, never content. Each job logs start, finish, batch size and duration.

| Metric | Alert |
| --- | --- |
| `site_dsr_lock_sweep_lag_seconds` (oldest overdue `lock_due_at`) | Over 15 minutes pages the module team |
| `site_dsr_locked_total`, `site_dsr_submitted_total` | Rate for the compliance dashboard |
| `site_weather_ingest_failures_total` | Three consecutive failures per project raise a warning and show "manual weather" on the report |
| `site_meeting_generation_total`, `site_meeting_needs_move_total` | Drift check |
| `site_minutes_distribution_pending` (approved, not distributed after 1 hour) | Pages. The consumer in `documents` is the usual cause |
| `site_action_overdue_total` | Dashboard |
| `site_offline_replay_conflicts_total` | Product signal for the offline queue |

RED metrics per endpoint come from the platform. Runbook notes belong in the module README: how to re-run the lock sweep for one report, how to regenerate a rendition, how to re-drive a distribution.

### 7.8 Threat notes (multi-tenancy feature)

| Threat | Control |
| --- | --- |
| Subcontractor reads another subcontractor's lines (IDOR, T-02) | `PartyVisibility` on every repository method, generated route test (ST-05), query-count and totals tests, build fails on a table access outside the repository |
| A missed predicate on a restricted minutes item | GRT with grants in the database. The hydrate step re-checks live grants. A test calls every minutes route as an uninvited organisation |
| Existence oracle through a duplicate (`DSR_DUPLICATE`, unique violations) | The `422` body carries an id only when the caller can see it, and is indistinguishable between a missing and a hidden report. Composite keys include `tenant_id`. The client never supplies a primary key |
| Forged or replayed offline writes | `Idempotency-Key` plus `clientId`, server-assigned ids, `If-Match`, all under the caller's own scope |
| Tampering with a locked record or an approved minute | Triggers block updates and deletes for every role, the locked hash is recomputable, amendments and new versions are the only change paths |
| Personal data in photos, visitor logs and guests | S3 fields encrypted and masked, never in logs, audit, events or search. GPS masked without `evidence:view_original` |
| Abuse of expensive endpoints | Rate limits on ensure, photo registration, export and `.ics` generation. Bounded page sizes and payloads, and a cap on lines per section (product default 500) |
| Clock manipulation | Business dates and lock times come from the server clock. Device times are stored and flagged, never trusted |

## 8. Slice plan

Each slice is one or more PRs under 400 changed lines of non-generated code (Standards §12), with a forward-only migration, a restore note and the tests listed. The slices follow the roadmap order: tenancy core, audit log and project structure first, then the engine, outbox and My Work (D-6).

| Slice | Scope | Migration | Tests |
| --- | --- | --- | --- |
| S1 Settings and weather | `site_project_settings`, `weather_observations`, the provider port and the manual adapter, the hourly ingest job, E-19, `WeatherDays` | `NNNN_site_weather.sql` | Unit: summary computation for a Dubai day, provider normalisation. Integration: idempotent ingest, RLS isolation across two tenants and two projects |
| S2 DSR core | `daily_site_reports`, `dsr_sections`, the five line tables and `dsr_notes`, `dsr_weather_summaries`, ensure and create, edit rules, the submit guards without the engine (a test double), the immutability triggers | `NNNN_site_dsr_core.sql` | Concurrency: 20 parallel creates give one row and 19 `DSR_DUPLICATE`. 20 parallel ensures give one id. Nested-location rejection. The weather CHECK holds even for a raw SQL update. R-32 (a 00:30 Dubai submit keeps its date). The money guard on hindrance, note and summary text. A weather hindrance needs `weatherEvent` and `hoursLost`. `SiteDelayEvidence.query` returns locked rows with the hash, scoped to the viewer, and no money. Property tests: line sums and caps. Isolation: S1 and S2 never see each other's lines in list, get, totals, export |
| S3 Evidence | `photo_captures`, the E-04 handler, geofence and skew functions, the progress-gate call | `NNNN_site_evidence.sql` | Golden vectors for geofence (inside, 600 m outside, no location), skew (15 minutes), offline flag. Original hash unchanged after watermark (AC-5 to AC-7) |
| S4 DSR workflow, lock, amendments | Engine registration, `03.dsr_countersign`, handlers, the lock sweep, the lock hash, `dsr_amendments`, E-18, work items, the compliance query and the 20:00 job | `NNNN_site_dsr_workflow.sql` | Lock hash golden vector and recompute equality. Two workers on one report lock it once (`SKIP LOCKED`). Late counter-sign changes only `countersigned_at`. Update on locked returns `DSR_LOCKED` for every role. Gap calendar over a holiday. Returned report is never locked. Isolation: a locked sub section is unreadable by another sub |
| S5 Series, meetings, agenda, attendance | `meeting_series`, invitees, `meetings`, `agenda_items`, `attendees`, `agenda_templates`, the generator, holiday handling, the provider interface and the in-module providers, `.ics`, the grant calls, `GET /v1/me/meetings` | `NNNN_site_meetings.sql` | Gap-free numbering under 50 concurrent generators (real PostgreSQL, CI only). A rolled-back generation leaves the counter unchanged. Idempotent generation. Cancelled keeps its number, reschedule moves no number. Grants: an uninvited organisation gets `404`. Auto-agenda isolation (AC-22): a subcontractor sees only its own NCRs. Provider timeout leaves an empty marked section |
| S6 Minutes | `minutes_versions`, `minutes_items`, tags, comments, renditions, `03.mom_approval`, the deemed guard (ER-1), E-26, `MinutesDistribution.get`, the E-01 and transmittal consumers | `NNNN_site_minutes.sql` | An issued version rejects every change (`MINUTES_LOCKED`). Issuer rule (AC-25). Comment window. Deemed only when no comment is open. The money guard on items, decisions and comments (`MONEY_IN_TEXT`). `LatestMinutes.get`: a developer-class viewer receives the latest issued version with actions and responsible parties, a restricted item is absent unless tagged, a late-joining developer-class participant gets the backfill, a subcontractor gets only its own items. Restricted item invisible to a non-tagged attendee and to an uninvited organisation, visible to a tagged one that did not attend. Revision keeps `item_key`. Rendition per distinct audience. Distribution retry until the rendition is ready |
| S7 Actions | `meeting_actions`, `action_updates`, carry-forward, `03.action_close`, E-25, the My Work fan-out and claim, the reminder job, the linked-record prompt | `NNNN_site_actions.sql` | The money guard on action text and closure notes. Carry-forward invariants as properties (R-25). Deferral count equals re-date updates. Org-only action fans out to eligible users and claim closes the rest. Assignee-rule tests (org and person). Reassignment moves grants. `ACTION_OWNER_INVALID` for a non-participant. Participant removal flags the action |
| S8 Report inputs, blocker links, search | `SiteReportInputs`, `dsr_blocker_links` and the `Blockers` port adapter, search registration | `NNNN_site_inputs.sql` | Aggregation golden vectors (average, peak, man-days). Viewer scoping: a subcontractor viewer gets only its section. Amendment overlay and snapshot immutability. Query-count assertions and `EXPLAIN` evidence |
| W1 Web: daily report | Phone-first DSR entry, copy-previous, photo capture, offline queue, compliance view, counter-sign screen | none | Component tests, axe checks, keyboard pass, loading, empty and error states, offline replay and conflict screen, RTL layout |
| W2 Web: meetings | Series, agenda, attendance, minutes editor, comments, distribution status, "my meetings" and the invitation file | none | Same, plus Arabic and English side by side |
| W3 Web: actions | Action register, My Work rows, carry-forward on the agenda, role-dashboard list | none | Same |

**Cross-cutting test obligations.** Every table appears in the RLS fitness test with its declared class, `FORCE`, composite foreign keys, partial unique index and leakproof policy functions. A cross-tenant test reads every table as the other tenant and gets nothing. A cross-party test per class: WSH lines as subcontractor S1 and S2, GRT rows as an uninvited organisation, a tagged-only party and a removed participant. Every route has a permission and a generated "no permission, 403 or 404" test. Coverage stays at or above 80% on the domain and application layers. The reviewer applies mutation checks: drop the `PartyVisibility` argument, remove `location_key` from the unique index, remove `SKIP LOCKED`, skip the restricted-item grant filter, stop incrementing `deferral_count`, let the carry-forward include closed actions, let a draft count in the report inputs. Each mutation must fail a test.

## 9. Open questions, requests and spec edits

### 9.1 Open questions

| ID | For | Question | Recommendation |
| --- | --- | --- | --- |
| Q-1 | Leader | Weather provider: NCM through WIS2 or a commercial API (accuracy, UAE coverage, licence for use as claim evidence, cost) | A small ADR before S1 ships the first real adapter. R1 can pilot on the manual adapter |
| Q-2 | Owner | May a foreman submit the subcontractor's section, or only the subcontractor's engineer or PM? | Engineer or PM submits (the catalogue today). Foremen prepare. Change the catalogue only if sites object (CR-2) |
| Q-3 | Leader | Does R1 need the `delay_event` table, or is `dsr_hindrances` enough until R2? The catalogue grants `delay_event:*` only from R2 | Hindrances only in R1. Add the table in R2 by expand and contract, using the reserved `delay_event_id` |
| Q-4 | Leader | Should DSR sections be GRT in R1 so the database enforces subcontractor isolation? | **Decided:** the repository-layer isolation is accepted for R1, with the build check (no code outside the repository references a DSR table) as a required fitness test. Revisit if a review finds a gap. GRT would cost about 24,000 grant rows per project per year |
| Q-5 | Leader | Visitor names on the WSH row, or elsewhere? | **Decided:** names leave the WSH row. They sit in the GRT child `dsr_visitor_names`, readable by the recording organisation, the compiling organisation, the main contractor and the supervision consultant. The WSH row keeps the company and the count (section 2.4) |
| Q-6 | Leader | Are ad hoc actions (not from minutes) allowed? The state diagram says yes, R-26 says every action has an origin meeting | Allowed, with `origin_kind = 'ad_hoc'` and an optional series, as designed |
| Q-7 | Owner | May the assignee re-date its own action, or must the chair or raiser do it? | The assignee may, with a reason. Every re-date counts as a deferral and notifies the chair and the raiser, and the chair gets a second notice at two |
| Q-8 | Leader | Default granularity: one report per organisation per day (`site`) or per location? | `site`. Switch a project to `location` only when separate crews report for separate buildings |
| Q-9 | Owner | Can attendees read each other's minutes comments? | Not by default (issuer, chair and approver only). A series flag can open them |
| Q-10 | Leader and counsel | The wording of counter-signing: "fair record, not agreement to claims" (spec 03 §13.2 item 6) | Confirm with spec 05 and legal before the pilot. The UI shows the agreed wording at signing |
| Q-11 | Leader | May the consultant counter-sign a report after it locked? | Yes, only `countersigned_at` changes, and the record shows the late date |
| Q-12 | Leader | Which permission authorises a minutes acknowledgement: `meeting:acknowledge` (spec 03) or `transmittal:acknowledge` (spec 02)? | The minutes acknowledgement step of a meeting transmittal accepts `meeting:acknowledge`. Needs one line in the document control design |
| Q-13 | Owner | Does the developer ever chair or issue minutes (for example the client meeting)? The developer templates hold neither `meeting:create` nor `minutes:create` | Default the chair to the PMC or the lead consultant. Request CR-6 only if the owner says the developer chairs |
| Q-14 | Leader | A night shift that crosses midnight: which date is the report date? | The date the shift starts, set by the author, with the working hours recorded |
| Q-15 | Leader | Names for the new problem codes in 9.2 (`SECTION_STATE_INVALID`, `MEETING_STATE_INVALID`, `MINUTES_STATE_INVALID`, `ACTION_STATE_INVALID`, `MONEY_IN_TEXT`, `ATTACHMENT_NOT_READY`, `PROGRESS_GATE_BLOCKED`, `DSR_SECTION_OPEN`, `DSR_NOT_LOCKED`, `ATTENDANCE_INCOMPLETE`, `MINUTES_COMMENTS_OPEN`, `COMMENT_WINDOW_CLOSED`) | Add them to the code catalogue in `packages/contracts`, or map to existing codes where the catalogue already has them |

### 9.2 Catalogue requests (permission strings and notes missing from spec 01 section 3.3 and 3.4)

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

No string below is new. Each asks for an existing string to go to a role, or for a note. The one new resource, the blocker, is named only as a need.

| ID | Request | Why |
| --- | --- | --- |
| CR-1 | Grant `dsr:review` to Project manager (Contractor) with A1 and A2 (the compiling organisation's reports). Today only the consultant RE holds it | Spec 03 section 5.1 and the engine step `contractor_review` need the PM to return a report or a section |
| CR-2 | Grant `dsr:submit` to Foreman and Subcontractor foreman with A2 on the own section, if Q-2 is answered that way | The matrix lets a foreman submit. The templates do not |
| CR-3 | Grant `minutes:approve` to Resident engineer (Consultant) and Project manager (Contractor), with the series-approver rule written out in the notes (the caller's organisation is the organisation the series names as approver) | Series approver can be "chair" or "consultant" (spec 03 section 5.2). Only the Developer holds `minutes:approve` today |
| CR-4 | Grant `minutes:view` and `minutes:comment` to Subcontractor PM, and `minutes:view` to Site engineer, with A2 and the item grants as scope | Spec 03 matrix and L-041: a subcontractor reads its own tagged items and comments on them. Its templates hold neither |
| CR-5 | The `blocker` resource and its default holders are requested in the blocker design (BR-1 to BR-3): `blocker:view`, `blocker:create`, `blocker:edit`, `blocker:assign`, `blocker:close`, all standard actions. This design needs `blocker:create` and `blocker:view` for a daily log, a meeting and a dashboard | `Blockers.raise` and the links must authorise the caller |
| CR-6 | Only if Q-13 says so: `meeting:create`, `meeting:edit`, `minutes:create`, `minutes:issue` to Project director (Developer) | A developer-chaired series |
| CR-7 | Add notes to the catalogue's Notes column for the written-out rules: the chair rule on `meeting:create` and `meeting:edit`, the configured issuer on `minutes:issue`, the assignee rule on `meeting_action:edit`, as the presenter rule is on `tbt:record_attendance` | The rules need a home that the policy service and the template generator read |
| CR-8 | Reconcile the catalogue note "`dsr:edit` on a draft is limited to the author (A5)" with the templates, where only Foreman and Surveyor carry A5 | An engineer must be able to finish a colleague's draft |

### 9.3 Dependencies on other work

| ID | Dependency | Owner |
| --- | --- | --- |
| D-1 | The tenancy scope function setting `app.tenant_id`, `app.project_id`, `app.party_org_id`, and `UNIQUE (tenant_id, id)` on `projects` | Tenancy slice |
| D-2 | The schema registry "family" mechanism for GRT children (the same request as the document control design's D-2) | Tenancy slice |
| D-3 | A batch grant function, `grantRecordPartyBatch`, because issuing minutes writes hundreds of grants in one transaction | Tenancy slice |
| D-4 | The blocker register of `docs/design/blocker-register.md` (entity, permissions BR-1, events EV-B1 and EV-B2, port) | Same PR. Slice B1 comes before S8 |
| D-5 | Document control now uses the platform `NumberingService`. This design needs two things from it: the `series` scope for `MOM` numbers, and the record types `meeting` and `meeting_action` registered for `MOM` and `ACT` | Platform |
| D-6 | The outbox (ADR-0013), the engine (ADR-0014), the calendar service, notifications and My Work (ADR-0015) | Platform |
| D-7 | Documents: attachment links, `document.ready` with an EXIF read, the transmittal consumer for minutes (3.7) | Document control |
| D-8 | The document generation service for bilingual minutes and DSR exports (ADR-0017) | Platform |
| D-9 | Project structure: WBS node types, LBS levels and the project site polygon | Project structure slice |
| D-10 | The policy service returning `PartyVisibility` and the `SearchScope` declarations | Policy service |
| D-11 | The platform `record_link` service | Platform |
| D-12 | The progress design consumes `SiteReportInputs` and `DsrWorkLines` reads | Progress design |

### 9.4 Assumptions and deviations to confirm

| ID | Statement |
| --- | --- |
| A-1 | `ACT` numbers come from a platform numbering service (D-5). `MOM` numbers use the same service with the series as the scope |
| A-2 | `weather_observations` holds provider data only. A manual weather entry lives on the report summary, not in the observation table (SE-2) |
| A-3 | The plant category enum is in `packages/contracts` and is owned by spec 06. R1 ships the enum without the module |
| A-4 | The project record carries a site polygon (GeoJSON) and a site point. If it does not, the project structure slice adds them |
| A-5 | The DSR family is WSH (Amendment 2 lists daily reports as WSH) with repository-layer subcontractor isolation, accepted by the leader. Meetings, minutes, actions and visitor names are GRT |
| A-6 | The spec's `decision` entity is a `minutes_items` row of kind `decision`, so the stable key and the visibility rules apply to decisions too (SE-3) |
| A-7 | Each minutes version has its own engine instance. A revision withdraws the previous instance and starts a new one |
| A-8 | Asia/Dubai has no daylight saving time, but conversions use the time zone database, never a fixed offset |

### 9.5 Spec edits this design needs (for the leader's spec-edit pass)

| ID | Spec 03 location | Edit |
| --- | --- | --- |
| SE-1 | §4.2 `daily_site_report`, R-1 | The unique key is project, date, reporting organisation and location scope. Add `location_id` and the `dsr_granularity` setting. Add the `dsr_section` entity: a report has one section per reporting organisation, and a subcontractor section hangs off the main contractor's report |
| SE-2 | §4.2 `weather_observation` | Split: `weather_observation` is provider data only, and the report carries a daily weather summary with `basis` (provider or manual). Replace `weather_observation_id`. R-3 reads "the summary basis is manual" |
| SE-3 | §4.4 `decision`, `agenda_item`, `minutes_version` | A decision is a minutes item of kind `decision`. Items carry party tags and a visibility (`attendees_and_tagged`, `restricted`) from L-041. Agenda items carry per-organisation visibility (R-28). Minutes have renditions per audience |
| SE-4 | §4.2 | Add `dsr_note` (kinds safety, quality, access, general) and `dsr_blocker_link` |
| SE-5 | §4.4 `action_item`, R-26 | An action is assigned to an organisation and optionally a person (L-041). R-26 becomes "exactly one assignee organisation, an optional assignee person who belongs to it, a due date, and an origin meeting or `ad_hoc`". `ACTION_OWNER_INVALID` applies to a non-participant organisation or a person outside it. Add `deferral_count` |
| SE-6 | §5.1 | The engine template is a serial `contractor_review` then `countersign`. A counter-sign can follow a lock and changes only `countersigned_at`. A returned report is never auto-locked |
| SE-7 | §4.4 `mom_distribution`, §5.2 | Distribution is one transmittal per audience, issued by `documents` after `minutes.approved`. Acknowledgement state is derived from the transmittal |
| SE-8 | §4.4 `meeting` | Add `needs_move` and the occurrence-date uniqueness. A reschedule keeps the number |
| SE-9 | §3.2 and spec 01 §3.4 | The role defaults named in CR-1 to CR-4 and CR-8 |
| SE-10 | §8 intro, §8.1 | State the R1 web offline limits of section 3.2.5 and the U-57 reference |
| SE-11 | §13 and §2 | Add L-041: blocker links from a daily log, the pointer to spec 01 for the register, and meetings shown to the people involved (U-44) |
| SE-12 | §6 | Add the proposed problem codes of Q-15 to the rule table, each with its testable assertion |
| SE-13 | §4.2 `dsr_visitor`, §4.6 | Visitor names leave the shared row and sit in a restricted child readable by the recording organisation, the compiler, the main contractor and the supervision consultant. The shared row keeps the company and a headcount |
| SE-14 | §4.4 | Minutes items, decisions and actions carry no money: add `has_cost` and the rule that an amount lives on a CON record (L-039). Add the money text guard to §6 |
