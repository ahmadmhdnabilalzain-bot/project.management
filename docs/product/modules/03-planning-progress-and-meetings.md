# 03. Planning, progress and meetings

- **Spec owner:** worker session (Sonnet)
- **Blueprint coverage:** §5 (Planning, Scheduling & Project Controls) of `docs/product/source/uae-construction-pm-module-blueprint.md`, plus the live progress report and weekly meetings required by L-024 and L-025
- **Upgrades covered:** U-15, U-16, U-17, U-18, U-20, U-23 (`docs/product/UPGRADES.md`)
- **Ledger:** L-023 (all parties first-class), L-024 (weekly site meetings), L-025 (live site progress report to the government standard); constrained by L-016 and L-026. Also L-039 (subcontract money hidden, delays visible), L-042 and L-049 (scope ends at handover, no unit sales), L-045 (owner and developer are one party type and the programme layers)
- **Status:** Draft

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 1. Purpose and outcomes

This module group is the site's "heartbeat". It records what happened on site each day (daily site report, DSR), turns that into measured physical progress, publishes a live progress report that the developer and consultant can watch and certify, and runs the weekly meetings that drive decisions. In R2 it adds the schedule, baselines, look-ahead and earned-value control.

| Party | Measurable outcome |
| --- | --- |
| Developer / client | Sees certified physical progress, S-curve, manpower, delays and key photos without asking for a report. Target: the live report is never more than 24 hours behind the latest submitted DSR. Receives the periodic report in the authority format in one click. |
| Consultant / PMC | Counter-signs DSRs and certifies the progress report inside the product. Issues the minutes of meeting (MoM) from a pre-filled draft. Target: a weekly MoM draft is ready within 10 minutes of the meeting ending, because the agenda and action list were already in the system. |
| Main contractor | Submits one DSR per day from a phone (offline-capable from R2 native apps; R1 is responsive web). Target: DSR entry in under 10 minutes for a typical site, with weather and location captured automatically. Stops assembling monthly reports by hand. |
| Subcontractor | Enters its own manpower, equipment and work lines for its packages. Sees only its own packages and its own actions. Gets its action items from meetings with due dates and linked records. |

Cross-party outcomes:

- No open action item is lost between weekly meetings: every open action is carried forward automatically until it is closed or cancelled with a reason.
- Delay and weather evidence is captured at the time it happens (DSR, geotagged photo, official weather), so an extension-of-time (EOT) claim in R2 starts from contemporaneous records (U-23).
- Every government or authority report format is a data profile (ADR-0006), so adding an emirate or a new form is a rule-pack change, not a code release.

## 2. Scope by release

Release assignments follow the release table in `docs/product/VISION.md`: the daily site report, the live progress report and weekly meetings are R1; scheduling and EVM are R2. One R1 item is added here (the physical S-curve, because the live report needs it) and one R1-lite item (a manual look-ahead list inside the report). Both are proposed in §13, and no R1 item is moved out.

**Terminology and scope (L-045, L-049).** The owner and the developer are one party type, written "developer" in this spec. Selling units to buyers and everything after handover are outside the platform for now (L-042, L-049). The authority and escrow rows in §7 describe what regulators ask of a developer in the reports this product prepares. They are not platform features: buyer payments, escrow accounting and the post-handover retention release are not modelled here.

Requirement IDs follow `docs/product/README.md`. In §5.3 the single top-level bullet is `BP-5.3.1` and its five nested bullets are `BP-5.3.1a` to `BP-5.3.1e`.

| Capability | Blueprint ref (BP-x.y.z) / Upgrade | Release (R1–R5) | Notes |
| --- | --- | --- | --- |
| Bi-directional schedule sync: import and export Primavera P6 `.xer` and Microsoft Project `.mpp` | BP-5.1.1 | R2 | Import first (XER, then MPP via XML bridge), export second. Round-trip rules in §10. |
| Baseline lock in R1: the contractor's programme is locked as the baseline after the consultant's response, in mode `approve` or `acknowledge` (set per contract, §5.6) | BP-5.1.2 | R1 | Rules R-36 and R-37. A lightweight lock of the programme and its planned dates. No schedule import in R1 |
| Baselines: original, revised (after EOT approval) and current recovery schedule | BP-5.1.2 | R2 | Multiple immutable baselines per project. Revised baseline can only be created from an approved EOT (R2 contracts spec 05); this spec subscribes to the event `eot.applied` (INTEGRATION_MAP E-45). |
| Resource and cost loading: link BOQ items, labour man-hours and equipment hours to WBS activities | BP-5.1.3 | R2 | BOQ items come from the spec 05 `boq` module (port P-09); labour and plant actuals from spec 06 (R3). R2 loads planned quantities and hours. |
| Physical vs financial S-curves: planned vs actual vs forecast | BP-5.2.1 | R1 (physical, planned vs actual) and R2 (financial, forecast) | The physical S-curve is a core part of the live progress report (L-025). The financial S-curve needs IPC and cost data (R2/R4). Proposed split in §13. |
| EVM metrics: PV, EV, AC, SPI, CPI, EAC, VAC | BP-5.2.2 | R2 | Exact formulas in §6. AC is the sum of spec 07 `actual_cost` per `wbs_node` (glossary C-8), received by events (INTEGRATION_MAP E-70, E-71): imported ERP actuals and certified accruals in R2, goods received and payroll in R3. |
| Look-ahead schedules: 2-, 4- and 6-week rolling plans with constraint analysis | BP-5.2.3 | R2 (full) and R1 (manual list inside the progress report) | Constraint analysis reads open RFIs, submittals, NOCs and permits through the `ConstraintProvider` port (INTEGRATION_MAP P-04): specs 02 and 04 register providers. Material, manpower and equipment status come from spec 06 events in R3, so R2 uses manual flags for them. R1-lite is a manually maintained list. |
| Programme in three layers: the consultant's stage plan (reference), the contract completion date and the contractor's baseline programme, kept as separate facts | L-045 (research `uae-owner-oversight-variations-delays.md` §2 and §7) | R1 | Rule R-33. Layer 1 is a record in this spec. Layer 2 is read from spec 05. Layer 3 is the R1 baseline lock |
| Contract completion date and the ledger of approved date changes (extensions of time and time-affecting variations): shown, not owned | L-045 (research `uae-owner-oversight-variations-delays.md`, implication 5) | R1 | Owned by spec 05 and the variations and extension-of-time design. This spec reads them (R-34, R-35) |
| Programme response as a notice of no-objection (mode `acknowledge`) or an approval (mode `approve`), with a deemed no-objection timer held as contract data | BP-5.1.2 (research `uae-owner-oversight-variations-delays.md`, implication 11) | R1 | Replaces "Accepted by consultant" in §5.6. Rule R-36 |
| Consultant's periodic inspection report profile, at least every two weeks (Dubai Municipality circular 11-6-1) | U-16, L-025 | R1 | §7.8. Ships as `template_pending` with the label "format not officially verified" |
| Mandatory mobile-friendly daily logs (daily site report, DSR) | BP-5.3.1 | R1 | One DSR per project per day per reporting organisation, compiled by the main contractor. |
| DSR: weather conditions (temperature, humidity, sandstorms, rain) | BP-5.3.1a | R1 | Auto-captured (U-17); manual override is flagged. EOT-grade evidence. |
| DSR: active manpower by trade, own labour plus subcontractors | BP-5.3.1b | R1 | Counts by trade and organisation. Worker-level attendance arrives with spec 06 (R3). |
| DSR: active machinery and equipment on site | BP-5.3.1c | R1 | Equipment by type, status (working, idle, breakdown) and hours. The `plant_asset_id` link arrives with spec 06 (R3). |
| DSR: work accomplished per zone and WBS activity, with timestamped, geotagged photos | BP-5.3.1d | R1 | Feeds physical progress. Photos carry U-18 evidence metadata. |
| DSR: site hindrances, access restrictions, and visitor and consultant logs | BP-5.3.1e | R1 | Hindrances feed the delay-event register (§4). |
| Weekly site meetings: series, agendas, attendance, minutes, decisions and actions, MoM approval, distribution and acknowledgement, carry-forward | U-15, L-024 | R1 | Full detail in §5.2 and §8. |
| Live site progress report in authority formats | U-16, L-025 | R1 | Report profiles in §7. Certified progress, S-curve, manpower, photos, milestones, delays, look-ahead. |
| Weather auto-capture | U-17 | R1 | Provider and access terms are open (§13). |
| Geofenced, time-stamped evidence | U-18 | R1 | EXIF location and time, server receipt time, hash, optional visible watermark. |
| Photo timeline, 360° capture and drone overlays | U-20 | R2 | R1 stores photos by location and date; the timeline UI, 360° viewer and drone overlay arrive in R2. |
| Delay-event evidence chain | U-23 | R2 | R1 records delay events and hindrances; R2 adds automatic linking and the EOT evidence pack. |

Out of scope here: the claim itself (EOT, prolongation), which is in spec 05, and permits, RFIs and submittals, which are in spec 02. This spec reads them and links to them.

## 3. Users, roles and permissions

Permissions follow ADR-0005 and L-026. The role grants the **action**; attribute conditions narrow the **scope**. Deny by default. Labourers are not users and have no access.

Attribute conditions used in this module:

- **Project membership** and **organisation** (a subcontractor sees only its own DSR sections, packages and actions).
- **Location scope** (zones and buildings assigned to the user).
- **Discipline or trade** (an MEP engineer progresses MEP activities).
- **Record ownership** and **workflow state** (only the author edits a draft DSR; only the assigned reviewer certifies).
- **Sensitivity** (unit rates, budgets and EVM cost values are hidden from parties without `evm:view_cost`; progress percentages are visible to all project parties).

### 3.1 Permission catalogue

Adopted into spec 01 §3.3 on 2026-12-07.

### 3.2 Role matrix

Legend: C create, V view, E edit, S submit, R review or counter-sign, A approve, X close, P export, — none. "own" means own organisation or own record. Scope conditions apply to every cell.

| Capability | Developer rep | Consultant resident engineer / inspector | Main contractor (PM, site engineer, planner) | Subcontractor (PM, foreman) |
| --- | --- | --- | --- | --- |
| DSR | V, P, R (if delegated) | V, R (counter-sign), P | C, E (draft), S, V, P | C, E, S for own section, V own |
| Claimed physical progress | V | V, verify or adjust | E | E for own packages |
| Certified progress and progress report | V, A (acknowledge), P | R (certify), P | S (submit for certification), V, P | V own package view |
| Report profile (authority format) | V, P | V, P | V, P | — |
| Meeting series, agenda | C, E if chair | C, E if chair | C, E if chair | V own meetings |
| Attendance | V | V, E | V, E | V |
| Minutes | V, comment, A (if approver) | C, issue (default issuer), comment | C, issue (if configured issuer), comment | V, comment on own items |
| Action items | C, X own | C, X | C, E, X | E own, X own (verify by raiser) |
| Schedule and baselines (R2) | V | V, A (notice of no-objection or objection, §5.6) | C, E, S | V own activities |
| EVM cost values (R2) | V if permitted | V if permitted | V, P | — |
| Delay events and evidence (R2) | V | V, R | C, E, S | C for own hindrance, V own |

Organisation-scoped actions: tenant-level report cover layout, meeting-series templates, calendar and working-week defaults. Everything else is project-scoped.

## 4. Domain model

All entities are tenant-owned (`tenant_id`, host organisation per ADR-0005), project-scoped, soft-deleted only under retention policy, and audited. Money fields are `<name>_minor` integers plus a `currency` code (glossary C-33), never floats. Entity, table and field names follow `docs/product/GLOSSARY.md` (singular `snake_case`, C-32). Timestamps are UTC `timestamptz`; the UI converts to Asia/Dubai.

### 4.1 Attachments, links, location and audit

Every entity below takes **attachments** (ADR-0007), **links** (both directions) and **location** (plot, zone, building, floor, unit and optional drawing pin) unless stated. Audit applies to all.

| Entity | Attachments | Links | Location |
| --- | --- | --- | --- |
| `daily_site_report`, `dsr_work_line`, `dsr_hindrance`, `dsr_visitor` | Yes (photos, video, voice notes) | Yes (RFI, NCR, delay event, meeting action) | Yes (per line) |
| `progress_report` (issued snapshot) | Yes (generated PDF and Excel are attachments) | Yes (DSRs, milestones, certification) | Project level, plus per-zone sections |
| `meeting`, `minutes_version`, `action_item`, `decision` | Yes (agenda pack, sign-in sheet scan, presentations, voice recording) | Yes (RFI, NCR, submittal, DSR, delay event) | Optional on action and decision |
| `delay_event` | Yes | Yes (evidence chain, §5.5) | Yes |
| `photo_capture` (progress photo, 360°, drone) | The file itself | Yes | Yes (required for key photos) |
| `schedule`, `schedule_version` of kind baseline (R2) | Yes (source XER or MPP file) | Yes (BOQ items, EOT) | `wbs_node` level via LBS |

### 4.2 Daily site reports (R1)

| Entity | Key fields | Numbering and notes |
| --- | --- | --- |
| `daily_site_report` | `project_id`, `report_date`, `reporting_org_id`, `status`, `author_id`, `submitted_at`, `shift_pattern`, `working_hours_start`, `working_hours_end`, `weather_observation_id`, `site_status` (working, partial, stopped), `stop_reason`, `summary_text`, `workflow_instance_id?` | `DSR-<project>-<yyyymmdd>-<org-code>`. Unique on (`project_id`, `report_date`, `reporting_org_id`). A subcontractor DSR section rolls into the main contractor DSR. |
| `weather_observation` | `geo_point`, `observed_at`, `source` (provider key), `station_id`, `distance_to_site_m`, `temperature_c`, `humidity_pct`, `heat_index_c`, `heat_index_formula_version`, `wind_speed_kmh`, `visibility_m`, `rain_mm`, `events[]` (rain, sandstorm, fog, thunderstorm), `raw_payload_hash`, `fetched_at`, `is_manual_override`, `override_reason` | Several observations per day (hourly series). The DSR stores the daily summary (min, max, hours of event) and links to the series. This module owns the provider adapter and publishes `weather.observed` (E-19), which spec 04 consumes for heat logs. The port `WeatherDays.query(project, period, thresholds)` (P-11) gives spec 05 the adverse-weather days for EOT claims; the thresholds are contract terms owned by spec 05. |
| `dsr_manpower_line` | `dsr_id`, `org_id`, `trade_id`, `headcount`, `hours_each`, `location_id`, `wbs_node_id?`, `schedule_activity_id?` (R2) | Headcount, not worker identity, in R1. In R3 the line is derived from attendance (spec 06). |
| `dsr_equipment_line` | `dsr_id`, `org_id`, `plant_category`, `plant_asset_id?`, `quantity`, `status` (working, idle, breakdown, standby), `hours_working`, `hours_idle`, `hours_breakdown`, `operator_certified_flag?` | `plant_category` is the enum owned by spec 06 (glossary C-18). Idle and breakdown hours support prolongation claims later. |
| `dsr_work_line` | `dsr_id`, `wbs_node_id`, `schedule_activity_id?` (R2), `boq_item_id?` (R2), `location_id`, `description`, `quantity_done`, `uom`, `progress_delta_pct?`, `milestone_step_id?` | The input to physical progress (§6). Photos attach here. `uom` is the unit of measure (glossary C-29). |
| `dsr_hindrance` | `dsr_id`, `category` (access, information, material, authority, weather, third party, employer instruction), `description`, `start_at`, `end_at`, `trade_ids[]`, `crew_idle_count`, `delay_event_id?` | Raises or joins a `delay_event`. |
| `dsr_visitor` | `dsr_id`, `name`, `organisation`, `purpose`, `time_in`, `time_out`, `party` | Consultant and developer site visits are recorded here for EOT and inspection evidence. |
| `photo_capture` | `document_version_id`, `kind` (photo in R1; panorama_360, drone_ortho, drone_video in R2), `captured_at_device`, `received_at_server`, `gps_lat`, `gps_lon`, `gps_accuracy_m`, `heading_deg`, `geofence_result`, `sha256`, `watermark_applied`, `location_id`, `drawing_pin_id?` | R1 (U-18 evidence metadata for every photo). Only the 360° and drone kinds are R2 (U-20). |
| `dsr_amendment` | `dsr_id`, `field_changes`, `reason`, `amended_by`, `amended_at` | Created only after lock. Append-only and versioned (`amendment_no`), never an edit of the locked record. |

### 4.3 Progress and the live report (R1)

| Entity | Key fields | Notes |
| --- | --- | --- |
| `wbs_progress_config` | `wbs_node_id` (one-to-one with 01 `wbs_node`), `progress_method`, `weight_basis`, `weight_value`, `planned_start`, `planned_finish`, `lbs_node_id`, `trade_id`, `responsible_org_id`, `actual_start?` | Extends 01 `wbs_node` (identity, code, names, discipline and `cost_code_id`, a foreign key to the spec 07 `cost_code`) with the progress fields only (glossary C-2). `actual_start` is set on the first progress entry above 0 and is what the `ProgressGate` port (P-01) checks. Budget at completion is not stored here: it comes from spec 07 by event (`budget.revised`, E-71) into the projection in `evm_snapshot`. R1 holds a lightweight WBS (nodes plus planned dates). R2 adds `schedule_activity.wbs_node_id`. |
| `progress_method_config` | `wbs_node_id`, `method` (weighted_children, milestone_steps, units_complete, manual_percent), `steps[] (name, weight)`, `uom`, `total_units` | Method is chosen per leaf node; parents always use weighted roll-up. |
| `progress_entry` | `wbs_node_id`, `as_of_date`, `claimed_pct`, `claimed_by`, `source_dsr_line_id?`, `units_done?`, `boq_item_id?` (R2), `quantity_done?` (R2), `uom?`, `steps_done[]`, `evidence_ids[]` | Append-only history, one effective value per node per date. The R2 fields give spec 05 accepted quantities per BOQ item (port P-05). |
| `progress_verification` | `entry_id`, `verified_pct`, `verified_quantity?` (R2), `verified_by`, `verified_at`, `comment`, `status` (accepted, adjusted, rejected) | Produces **certified** progress at node level and publishes `progress.node_certified` (E-20). |
| `planned_progress_curve` | `wbs_node_id`, `period_start`, `planned_pct_cum` | R1: entered by the planner as a monthly or weekly curve, or generated by linear distribution between planned dates. R2: derived from the schedule. |
| `milestone` | `project_id`, `code`, `name`, `planned_date`, `forecast_date`, `actual_date`, `status`, `certified_by`, `contract_ref?`, `escrow_stage_flag` | Includes contractual, payment and escrow milestones. Specs 05 and 07 reference `milestone_id` for escrow stages, payment milestones and the milestone revenue method. Publishes `milestone.certified` (E-22). |
| `stage_plan_item` | `project_id`, `stage_key` (design, tender, construction, handover), `planned_start`, `planned_finish`, `source_document_id`, `entered_by` | Layer 1: the consultant's stage plan. A reference for the owner, never a contractual date (R-33). R1 |
| `contract_dates_read` (not a table: it is the read port and view over the contract-date ledger, which the variations and extension-of-time design owns) | `project_id`, `section_ref?`, `contract_completion_date`, `ledger_entries[]` (kind, delta days, source record, approved by and at) | Read-only. This spec reads contract dates only through the port `ContractDates.get` (owned by spec 05 and the variations and extension-of-time design, PR #83). Behind the port sits the insert-only WSH table `contract_date_entries`, which this spec never touches. This spec writes no ledger entry (R-34). R1 |
| `look_ahead_item` | `project_id`, `window_weeks` (2, 4, 6), `wbs_node_id`, `schedule_activity_id?` (R2), `planned_start`, `planned_finish`, `responsible_org_id`, `constraints[]`, `status` | R1: manual list. R2: generated from the schedule. |
| `delay_event` | `project_id`, `code`, `category`, `cause_party`, `start_at`, `end_at`, `critical_path_impact_days?`, `status`, `notice_id?` | Linked evidence chain in §5.5. `DEL-<project>-<seq>`. This module owns the entity (glossary C-1); spec 05 `eot_claim` references it. `notice_id` is a foreign key to the spec 05 `contract_notice` (glossary C-19). Publishes `delay_event.logged` (E-23). |
| `report_profile` | See §7.5. | Platform-curated rule-pack data. |
| `progress_report` | `project_id`, `profile_id`, `profile_version`, `period_start`, `period_end`, `status`, `data_cutoff_at`, `snapshot_hash`, `certified_by`, `certified_at`, `submission_ref?`, `submitted_to_authority_at?`, `workflow_instance_id` | `PRG-<project>-<profile-key>-<yyyymm>-<seq>`. The live view is computed; an **issued** report is an immutable snapshot with a hash. The certified report is the document that spec 05 uses for an escrow drawdown (it has no separate certificate entity, glossary C-16). Publishes `progress_report.certified` (E-21). |

### 4.4 Meetings (R1)

| Entity | Key fields | Notes |
| --- | --- | --- |
| `meeting_series` | `project_id`, `type` (weekly_progress, technical_coordination, hse, client_developer, custom), `title_en`, `title_ar`, `recurrence_rule`, `default_time`, `duration_min`, `venue`, `online_link`, `chair_org_id`, `chair_user_id`, `minutes_issuer_org_id`, `minutes_issuer_user_id`, `agenda_template_id`, `numbering_prefix`, `default_invitees[]` | Recurrence is an iCalendar RRULE, calendar-aware (UAE working week and public holidays from the rule pack). `minutes_issuer_*` is configurable (usually the consultant). |
| `meeting` | `series_id`, `sequence_no`, `scheduled_at`, `held_at`, `status`, `venue`, `agenda_snapshot`, `previous_meeting_id` | `MOM-<project>-<series-code>-<seq>` (for example `MOM-P12-WPM-014`). Cancelled or rescheduled meetings keep their sequence gap with a reason. |
| `agenda_template` | `type`, `sections[] (title, source_query, order, mandatory)` | `source_query` is a named, permission-aware query (overdue RFIs, open NCRs and so on). See §5.2. |
| `agenda_item` | `meeting_id`, `section`, `title`, `presenter_id`, `linked_records[]`, `time_min`, `source` (auto, manual, carried_forward) | Auto items show their live source record. |
| `attendee` | `meeting_id`, `user_id?`, `external_name?`, `external_org`, `party`, `role_label`, `invited`, `attendance` (present, absent_apologies, absent, partial, remote, delegated), `delegate_of?`, `signed_at?` | Internal users and external guests. A guest is a name and organisation with no login (secure transmittal link per U-08). |
| `minutes_version` | `meeting_id`, `version_no`, `status`, `issued_by`, `issued_at`, `body_en`, `body_ar?`, `diff_from_previous`, `locked_hash`, `workflow_instance_id` | Each issue is a new immutable version. |
| `decision` | `meeting_id`, `item_ref`, `text_en`, `text_ar?`, `decided_by_party`, `linked_records[]`, `contractual_flag` | A decision with a contractual effect is flagged so it is not buried in the narrative. Approved minutes publish `minutes.approved` (E-26); spec 05 consumes it from R2 to prompt a notice or variation for a flagged decision, and it is informational in R1. |
| `action_item` | `project_id`, `code`, `origin_meeting_id`, `title`, `description`, `owner_user_id`, `owner_org_id`, `raised_by`, `due_date`, `priority`, `status`, `linked_records[]`, `closed_by`, `closed_at`, `closure_note` | `ACT-<project>-<seq>`; one number for life across meetings. |
| `action_update` | `action_id`, `meeting_id?`, `note`, `status_change`, `new_due_date?`, `reason` | Each re-discussion adds an update; the history shows every deferral. |
| `mom_distribution` | `minutes_version_id`, `transmittal_id`, `ack_required`, `ack_due_at` | Implemented as a spec 02 `transmittal` of purpose "for information" (glossary C-22). Delivery, viewing and acknowledgement timestamps per recipient live on the spec 02 `transmittal_receipt`; this entity keeps only the minutes semantics (which version, who must acknowledge, by when). |
| `minutes_comment` | `minutes_version_id`, `by`, `item_ref`, `text`, `status` (open, accepted, rejected), `resolution_note` | Comment cycle objects. |

### 4.5 Scheduling and EVM (R2)

| Entity | Key fields | Notes |
| --- | --- | --- |
| `schedule` | `project_id`, `name`, `source_tool` (p6, msp, native), `data_date`, `calendar_id`, `current_version_id` | One live schedule per project, many versions. `calendar_id` references a spec 01 `calendar` of kind `schedule`; imported P6 and MSP calendars are stored as such calendars (INTEGRATION_MAP G-43). |
| `schedule_version` | `schedule_id`, `kind` (original_baseline, revised_baseline, recovery, update), `version_no`, `locked`, `created_from_eot_id?`, `source_file_document_id`, `import_report` | Baselines are immutable once locked. |
| `schedule_activity` | `schedule_version_id`, `external_id`, `wbs_node_id`, `name`, `duration_days`, `early_start`, `early_finish`, `late_start`, `late_finish`, `total_float_days`, `actual_start`, `actual_finish`, `percent_complete`, `percent_type`, `constraint_type`, `constraint_date`, `calendar_id`, `is_critical` | Mirrors P6 and MSP fields; records reference it as `schedule_activity_id` (glossary C-12). Unknown source fields are kept in `extra` JSON so export can round-trip. |
| `relationship` | `pred_id`, `succ_id`, `type` (FS, SS, FF, SF), `lag_days` | |
| `resource_assignment` | `schedule_activity_id`, `resource_type` (labour, equipment, material, subcontract), `resource_ref`, `budget_units`, `budget_cost_minor`, `currency`, `boq_item_id?` | BOQ link per BP-5.1.3. |
| `evm_snapshot` | `project_id`, `wbs_node_id`, `as_of`, `bac_minor`, `pv_minor`, `ev_minor`, `ac_minor`, `currency`, `rule_pack_version` | One row per node per period; project level is the sum. `ac_minor` is the sum of spec 07 `actual_cost` per `wbs_node` (glossary C-8). |
| `look_ahead_plan` | `project_id`, `window_weeks`, `generated_at`, `data_date` | Rows are `look_ahead_item`. |
| `constraint` | `look_ahead_item_id`, `category`, `source_record`, `status` (clear, at_risk, blocked), `needed_by` | See §5.4. |

### 4.6 Field sensitivity (ADR-0005)

Field-level controls hide or mask sensitive fields by permission. Personal data is subject to the UAE PDPL; access to it is logged. EXIF location is kept on original site photos as the documented exception to location stripping (ADR-0007, threat model T-19). "Unmasked" means the full value is shown; other roles see a mask (for example initials only, a coarse location, or no value).

| Field or data | Class | Unmasked for | Masked or hidden for |
| --- | --- | --- | --- |
| `dsr_visitor.name`, external guest names (`attendee.external_name`) | Personal | Project staff of the host organisation and consultant RE; the visitor's own organisation | Other parties see organisation and purpose only |
| Photos and video showing identifiable people | Personal | Roles with `evidence:view_original` in scope (consultant RE, contractor PM, HSE officer); the uploader | Report exports use a derived copy; faces are not blurred automatically in R1, so exports to authorities need a manual check |
| GPS coordinates and heading (`photo_capture`) | Personal when it reveals a person's movements; otherwise operational | Consultant RE, contractor PM, uploader, developer rep (site-level) | Others see the zone or location node, not coordinates |
| Voice recordings (meeting audio, voice notes) | Personal | Meeting chair, minutes issuer, uploader | Attendees see the transcript or minutes; audio is hidden unless granted |
| Unit rates, BAC and budgets per node | Commercial | Contractor PM and QS; developer rep and consultant only with `evm:view_cost` | Subcontractors and site engineers see progress percentages only |
| EVM cost values (PV, EV, AC, CPI, EAC, VAC) | Commercial | Holders of `evm:view_cost` | Holders of `evm:view_progress` see SPI-type values only |
| Subcontract package values | Commercial | Main contractor commercial roles | Other subcontractors never see them |

## 5. Workflows and states

Durations and SLAs below are configurable defaults, not statutory rules. All state changes are written to the audit log with user, organisation, device, timestamp and the record version seen. Notifications use the platform hub (U-09: in-app and email in R1).

**Approval engine and work items.** These workflows run on the spec 01 approval engine (U-03). This module registers the templates `03.dsr_countersign`, `03.mom_approval`, `03.progress_certification`, `03.action_close` and, in R2, `03.baseline_acceptance` (INTEGRATION_MAP §2.2). The engine owns steps, clocks, delegation and escalation, and this module owns what each state means. It publishes work items (`work_item.upserted`, E-03) for DSR counter-signature, minutes comment and acknowledgement, report certification and acknowledgement, and action items, so they appear in My Work (U-04).

### 5.1 Daily site report

```mermaid
stateDiagram-v2
    [*] --> Draft: site engineer creates (contractor or subcontractor)
    Draft --> Submitted: author submits (dsr:submit)
    Draft --> Draft: autosave, offline sync
    Submitted --> Returned: reviewer returns with comment (contractor PM)
    Returned --> Draft: author edits
    Submitted --> CounterSigned: consultant RE counter-signs (dsr:approve)
    CounterSigned --> Locked: auto-lock after lock window
    Submitted --> Locked: auto-lock if no counter-sign by lock window
    Locked --> Locked: amendment added (append-only)
    Locked --> [*]
```

| Transition | Who | SLA clock and escalation | Notifications | Audit writes |
| --- | --- | --- | --- | --- |
| Draft to Submitted | Author (contractor site engineer, or subcontractor foreman for own section) | Due by 18:00 site time the same day (default). Missing DSR at 20:00 raises an overdue alert to the contractor PM. A missing DSR for two consecutive working days escalates to the consultant RE. | Subcontractor submission notifies the main-contractor compiler. Final contractor DSR notifies the consultant RE. | Version, who, device, geofence result, attachment hashes, weather source. |
| Submitted to Returned | Main contractor PM or reviewer | Reviewer acts within 1 working day (default). | Author. | Comment text. |
| Submitted to CounterSigned | Consultant RE (scope: assigned zones) | 2 working days (default); at expiry the DSR shows "not countersigned" on the developer dashboard. Counter-signing records agreement that the report is a fair record, not agreement on claims. | Contractor PM. | Signature, `dsr:approve` check. |
| to Locked | System | Lock window: 3 working days after submission (default, configurable). | None. | Locked hash of the whole DSR, including attachment hashes. |
| Amendment | Original author or contractor PM, with reason | Allowed only after lock; visible as an amendment banner. | Consultant RE. | Field-level diff, reason. |

Rules: a project can mark a day "no work" (non-working day or full stop) with a reason; the DSR still exists so the record has no gaps. An unsubmitted DSR is a visible gap, not a silent absence.

### 5.2 Weekly meeting lifecycle and MoM approval

The consultant usually issues the MoM, so the issuer is configured per series (`minutes_issuer_org_id`) and can be any party. The same workflow serves every issuer.

```mermaid
stateDiagram-v2
    [*] --> Scheduled: series generates occurrence
    Scheduled --> AgendaIssued: chair or secretary issues agenda (T minus 24h default)
    AgendaIssued --> InProgress: chair opens meeting
    Scheduled --> Cancelled: chair cancels with reason
    AgendaIssued --> Cancelled: chair cancels with reason
    InProgress --> Held: chair closes meeting, attendance confirmed
    Held --> MinutesDraft: issuer drafts minutes
    MinutesDraft --> IssuedForComment: issuer issues (minutes:issue)
    IssuedForComment --> IssuedForComment: comments logged
    IssuedForComment --> MinutesDraft: issuer revises (new version)
    IssuedForComment --> Approved: approver approves, or comment window closes with no open comment
    Approved --> Distributed: system or issuer distributes
    Distributed --> Acknowledged: all required recipients acknowledge
    Distributed --> Escalated: ack overdue
    Escalated --> Acknowledged: acknowledged
    Acknowledged --> [*]
    Cancelled --> [*]
```

| Transition | Who | SLA and escalation (defaults) | Notifications | Audit writes |
| --- | --- | --- | --- | --- |
| Scheduled to AgendaIssued | Chair or secretary | Auto-draft the agenda 48 hours before; issue 24 hours before. | Invitees (in-app, email, calendar `.ics`). | Agenda snapshot with the live-source query results and time. |
| InProgress to Held | Chair | n/a | Issuer reminded to draft. | Attendance at close, who recorded it. |
| Held to MinutesDraft to IssuedForComment | Configured issuer | Issue within 2 working days of the meeting. Reminder at 1 day; escalation to the chair at 3 days. | All invitees and project distribution list. | Minutes version with locked hash; decisions and actions created (actions are not "live" until issued). |
| Comments | Any attendee | Comment window 3 working days after issue. Each comment is resolved (accepted or rejected with reason) by the issuer. | Issuer on each comment. | Comment and resolution. |
| IssuedForComment to Approved | Approver (chair, or consultant or developer per series config), or auto at window end if no open comments | Auto-approval is configurable and off for contract-relevant series. | All recipients. | Approval, signature (U-14 basic). |
| Approved to Distributed | System | Immediately. | Distribution list per party; external guests via secure link. | Per-recipient send log. |
| Distributed to Acknowledged | Each recipient | Acknowledge within 5 working days. Reminders at 3 days; at 5 days escalate to the recipient's organisation lead and the chair. Non-acknowledgement does not block the next meeting. | Recipient, chair. | Ack time, method, device. |

Rules:

- Once Approved, a MoM version is immutable. A correction is a new version issued with a change note. Superseded versions stay visible (a contract-relevant record).
- Action items become **live** (assigned, notified, tracked) when minutes are first issued for comment, and are reconfirmed at approval.
- A contractor-issued MoM that carries a contractual decision can require a consultant or developer approver (series setting).
- The "no comment within the window" rule is recorded as deemed acceptance with the window dates, so the audit shows why.

### 5.3 Action item lifecycle

```mermaid
stateDiagram-v2
    [*] --> Open: created from minutes (issued) or ad hoc
    Open --> InProgress: owner starts
    InProgress --> Done: owner marks complete with evidence
    Open --> Done: owner marks complete with evidence
    Done --> Closed: raiser or chair verifies (meeting_action:close)
    Done --> Open: verifier rejects with reason
    Open --> Cancelled: chair cancels with reason
    InProgress --> Cancelled: chair cancels with reason
    Open --> Open: re-dated (due date changes with reason)
    Closed --> [*]
    Cancelled --> [*]
```

- **Overdue** is derived (due date passed and status not Done or Closed), not a state. Overdue actions are highlighted in My Work (U-04) and on the next agenda.
- **Carry-forward** is automatic. The next meeting in the series pulls every action not Closed or Cancelled into a "Matters arising" section, showing the original meeting number, age in days and number of deferrals. The action keeps its number and its history.
- A linked-record rule: if an action links an RFI, NCR or submittal, closing the linked record prompts the owner to close the action; the action is not closed automatically.
- SLA: owner receives a reminder at 2 working days before due, on the due date, and weekly while overdue; the chair is notified when an action is deferred twice.

### 5.4 Progress, certification and the report

```mermaid
stateDiagram-v2
    [*] --> Live: continuously computed from DSRs and progress entries
    Live --> Frozen: contractor freezes period (progress_report:submit)
    Frozen --> UnderReview: consultant opens review
    UnderReview --> Returned: consultant returns with item comments
    Returned --> Frozen: contractor corrects and resubmits
    UnderReview --> Certified: consultant certifies (progress_report:certify)
    Certified --> Acknowledged: developer acknowledges
    Certified --> Issued: report exported in a profile format
    Acknowledged --> Issued: report exported in a profile format
    Issued --> Filed: filing recorded with authority reference
    Filed --> [*]
    Issued --> [*]
```

| Transition | Who | SLA (defaults) | Notifications | Audit writes |
| --- | --- | --- | --- | --- |
| Live to Frozen | Contractor PM or planner | Per profile frequency (for example every 2 weeks, monthly). Reminder 3 working days before cut-off. | Consultant. | Data cut-off time, snapshot hash, profile and version, source record counts. |
| Frozen to UnderReview to Certified | Consultant RE (assigned) | Review within 5 working days. Line-by-line verification of progress claims (`progress:verify`). At day 5 escalate to the consultant's project lead; at day 8 notify the developer. | Contractor PM. | Certified percentage per node, adjustments with reason, signature, certifier licence reference (profile-dependent). |
| Certified to Acknowledged | Developer rep | 5 working days. | Developer and contractor. | Acknowledge time. |
| to Issued | Named user with `progress_report:export` | n/a | Distribution list. | Export of each format with hash and profile version used. |
| Issued to Filed | Named user (`progress_report:record_submission`) | Profile due date. | Filing owner. | Authority, portal, submission reference, date, file hash. The product does not submit to government portals in R1 (§10); filing is recorded. |

The **live view** is always visible to all parties for what each may see; only the **frozen** snapshot is certified. Certification applies to the snapshot, never to the moving live numbers.

### 5.5 Delay-event evidence chain (R2 build, R1 records)

```mermaid
stateDiagram-v2
    [*] --> Identified: DSR hindrance or user raises event
    Identified --> Notified: contractual notice recorded (letter linked)
    Notified --> Substantiated: evidence chain complete
    Substantiated --> Assessed: planner adds critical-path analysis
    Assessed --> Submitted: linked into EOT claim in spec 05
    Submitted --> [*]
    Identified --> Withdrawn: raiser withdraws with reason
    Withdrawn --> [*]
```

The contractual notice is a spec 05 `contract_notice` created from a letter flagged as a notice (event `letter.issued`, E-15); the delay event points to it with `notice_id`. The chain is built automatically by joining records on **time window**, **location** and **trade** (U-23): DSRs and hindrance lines, geotagged photos, official weather observations, RFIs and submittals open at the time, letters and instructions, meeting minutes that mention the event, and NOC records. The product computes a **completeness score** (which evidence classes are present) and flags gaps, but it does not decide entitlement.

### 5.6 Schedule baseline workflow (lock R1, revisions R2)

A programme version goes through Draft, Submitted to the consultant, the consultant's response, and Locked as baseline. The consultant reviews the contractor's programme and does not own it (research `uae-owner-oversight-variations-delays.md` §2.1). The contract sets the response **mode**. In mode `acknowledge` the response is a **notice of no-objection** or a **notice of objection** with comments. In mode `approve` the response is an approval or a rejection with comments. If the contract data holds a deemed period and the consultant gives no response within it, the version moves to **Deemed no-objection** on the day the period ends, shown as such and never as an active approval (R-36). The product records the response and the clock. It does not decide whether the programme complies. Under some contract forms the Engineer can only notify non-compliance and cannot approve or withhold approval (an industry commentary, UNVERIFIED for the 1999 forms), so the contract-form attribute (spec 05) decides the mode and the labels. **R1** covers the lock: the version, its planned dates and the response. **R2** adds schedule import, revised baselines and recovery schedules. A **revised baseline** can be created only when linked to an approved EOT record: this module subscribes to `eot.applied` (E-45) and creates the revised-baseline task from it; a **recovery schedule** is an update version flagged as recovery. Import validation (R2) covers negative float, open ends, missing logic, constraints on critical paths, calendar mismatches and duplicate activity IDs.

## 6. Business rules and validations

| ID | Rule | Testable assertion |
| --- | --- | --- |
| R-1 | One DSR per project, day and reporting organisation. | A second create for the same key is rejected with `DSR_DUPLICATE`. |
| R-2 | A DSR cannot be submitted without a weather observation or an explicit manual override with a reason. | Submit without either returns `DSR_WEATHER_MISSING`. |
| R-3 | Weather auto-capture stores source, station, distance, fetch time and payload hash. A manual override is flagged on the DSR and in reports. | Override sets `is_manual_override`; the weather evidence class shows "manual". |
| R-4 | Locked is immutable (`DSR_LOCKED`). A Submitted DSR changes only by Return to Draft (§5.1). Amendments exist only after lock and are versioned. | Update on a locked DSR returns `DSR_LOCKED`; update on a Submitted DSR returns `DSR_NOT_EDITABLE`; amendment on a locked DSR creates a versioned `dsr_amendment` row. |
| R-5 | Subcontractor lines are visible only to their own organisation, the main contractor, and the consultant and developer. | A different subcontractor reading the DSR sees no foreign lines (ABAC test). |
| R-6 | Every `dsr_work_line` references a `wbs_node` of type activity (and from R2 optionally a `schedule_activity`) or a free-text work type, and a location. Photos on a work line need EXIF time and an accepted geofence result, or are flagged. | Photo outside geofence shows `OUTSIDE_GEOFENCE`; flagged evidence still saves. |
| R-7 | A photo keeps three times: EXIF capture time, device clock time at upload start, and server receipt time. A skew over 10 minutes (configurable) between EXIF and server time for an online upload is flagged. Offline captures are flagged `device_time` until synced. | Test with a 15-minute skew sets `TIME_SKEW`. |
| R-8 | The original file is never modified. A watermark is applied to a derived copy only. | `sha256(original)` is unchanged after watermarking. |
| R-9 | **Weighted WBS roll-up.** For a parent with children `i` having weights `w_i` and progress `p_i` (0 to 100): `P_parent = (Σ w_i × p_i) / (Σ w_i)`. **R1 default:** manual weights set by the planner; if none are given, siblings get equal weights. **From R2:** the default becomes each child's budget at completion (BAC from BOQ and cost loading); a project may also choose man-hours. When BAC arrives, the system proposes BAC-based weights, shows the effect on overall % complete, and applies them only on planner confirmation; the change is audited and historical snapshots keep the weights they used. A parent's weights must be positive and are normalised on use. | Property test: result is between min and max of `p_i`; changing all weights by a common factor does not change the result. |
| R-10 | **Milestone-steps method.** A leaf has steps `s_j` with weights `v_j` summing to 100. `p = Σ v_j` for steps recorded as complete. Partial credit inside a step is not allowed unless the profile enables it. Steps must complete in order if the method is flagged sequential. | Steps 30/20/40/10 with first two complete give 50. Completing step 3 before step 2 on a sequential node is rejected. |
| R-11 | **Units-complete method.** `p = min(units_done / total_units, 1) × 100`. `units_done` counts units approved by an inspection (WIR in spec 04) when the node is flagged "inspected", otherwise units reported complete. Total units cannot be changed without an audit reason. | 18 of 24 units gives 75.00. `units_done` over total is capped and warned. |
| R-12 | **Claimed vs certified progress.** The contractor enters claimed progress; the consultant verifies (accepts, adjusts or rejects). Reports show both, and the certified value wins in any certified output. Claimed progress cannot decrease below the last certified value without a reason. | Certified report uses `verified_pct`; adjustment without a comment is rejected. |
| R-13 | Overall project % complete is the weighted roll-up to the root, rounded half-up to 2 decimals for display and kept at full precision internally. A node with no entry carries its last value forward. | Golden-vector test on a 3-level WBS. |
| R-14 | **Planned %.** `Planned%(t) = Σ_i W_i × planned_i(t)` over leaf nodes, where `W_i` is the leaf's effective global weight, the product of the **normalised** weights (each `w / Σ w` among its siblings) along the path from the root to the leaf and `planned_i(t)` the leaf's planned cumulative % at date `t`. | Planned and actual S-curves use the same weights, so variance is meaningful. |
| R-15 | **Schedule variance in percentage points** for the R1 physical S-curve: `SV_pct = Actual% − Planned%` at the data date. | Positive means ahead. |
| R-16 | **Forecast completion (R1 simple).** `forecast_weeks_to_complete = remaining% / recent_rate_per_week`, where `recent_rate_per_week` is the average progress in percentage points per week over the last 4 weeks (configurable). Days for display are `forecast_weeks_to_complete × 7`. Shown as an indicative forecast with the method named; it is never presented as a contractual date. | Remaining 12 points at 3 points per week gives 4.0 weeks, displayed as 28 days. Zero rate returns "no forecast" rather than infinity. |
| R-17 | **EVM (R2).** `BAC` = total budget. `PV` = planned cumulative % (R-14) × BAC at the data date (or time-phased budget). `EV` = physical % complete × BAC, summed per node. `AC` = actual cost to date: the sum of spec 07 `actual_cost` per `wbs_node`, received through the events `cost_actuals.updated` and `budget.revised` (INTEGRATION_MAP E-70, E-71) into a projection owned by this module. `SV = EV − PV`. `CV = EV − AC`. `SPI = EV / PV`. `CPI = EV / AC`. | Money in `_minor` units with `currency`; indices as decimals rounded to 2 places for display. R2 sources are imported ERP actuals and certified accruals. |
| R-18 | **EAC.** Default `EAC = BAC / CPI` (cost performance continues). Also provide `EAC = AC + (BAC − EV)` (original budget holds for remaining work) and `EAC = AC + (BAC − EV) / (CPI × SPI)` (cost and schedule both drive). The project chooses the default; the other two are shown for comparison. `ETC = EAC − AC`. `VAC = BAC − EAC`. `TCPI(BAC) = (BAC − EV) / (BAC − AC)`. | Golden vectors for each formula. |
| R-19 | **Zero and edge cases.** If `PV = 0` then SPI is undefined (shown as "n/a"). If `AC = 0` then CPI and EAC are undefined. If `BAC − AC ≤ 0` then TCPI is "n/a". No division by zero ever reaches the UI as infinity or NaN. | Unit tests for each case. |
| R-20 | **Earned schedule (optional, R2).** `ES` = time at which planned value equals current EV (linear interpolation on the PV curve). `SV(t) = ES − AT` and `SPI(t) = ES / AT`, where `AT` is actual time elapsed. Shown next to SPI because SPI converges to 1 at completion even for late projects. | Interpolation test on a known curve. |
| R-21 | **Baselines.** A locked baseline is immutable. Only one baseline of each kind is "current". A revised baseline requires a linked approved EOT. A recovery schedule never overwrites a baseline. | Edit of a locked baseline returns `BASELINE_LOCKED`. |
| R-22 | **XER and MPP round trip.** Importing then exporting without edits preserves activity IDs, relationships, lags, calendars and constraints. Fields the product does not model are kept in `extra` and written back. Import produces a report of mapped, ignored and invalid rows. | Fixture round-trip test on sample XER and MPP files. |
| R-23 | **Look-ahead constraints.** Each look-ahead activity is checked against: approved drawing (spec 02), approved submittal and delivered material, open RFI affecting scope, NOC or permit, available manpower and equipment, predecessor complete, and permit to work (spec 04). Providers register through the `ConstraintProvider` port (INTEGRATION_MAP P-04): specs 02 and 04 in R2, and spec 06 data arrives by events (`grn.accepted`, `shipment.status_changed`, `plant_certificate.status_changed`, `attendance_day.locked`) in R3. In R2 material delivery, manpower and equipment status are manual flags. An activity with any blocked constraint is red. | Activity with open critical RFI is "blocked". |
| R-24 | **Meeting numbering.** Series numbering is gap-free and monotonic; a cancelled meeting keeps its number with a reason. | No two meetings in a series share a number. |
| R-25 | **Open actions carry forward.** Every action not Closed or Cancelled appears on the next meeting in the same series. | Create three open actions, hold the next meeting: all three appear in Matters arising. |
| R-26 | **Action ownership.** Every action has exactly one owner, a due date and an origin meeting. An action assigned to a party without project membership is rejected. | `ACTION_OWNER_INVALID`. |
| R-27 | **Issued MoM versions are immutable.** A change creates a new version with a diff. | Update of an issued version returns `MINUTES_LOCKED`. |
| R-28 | **Auto-filled agenda is permission-aware.** An attendee sees only auto items they have permission to see. The agenda stored for the meeting is a snapshot, so the record shows what was known at the time. | Subcontractor sees only its own NCRs in the NCR section. |
| R-29 | **Cross-module integrity.** A DSR work line against an activity requires the activity's predecessors to be at least started, or raises a warning. A DSR work line or progress entry that would take a node above 0% (setting `actual_start`) while a hold point on its ITP is unreleased is **blocked** through the `ProgressGate` port (INTEGRATION_MAP P-01, spec 04 R-1). A progress claim above 0 on a node whose drawing is superseded is flagged. | Warnings for the other checks. Hold points block; the blocking message names the hold point and the party that must release it. |
| R-30 | **Report profile data integrity.** An issued report records the profile key and version used. Export from a profile marked UNVERIFIED carries a visible "format not officially verified" banner. | Banner present in PDF and Excel. |
| R-31 | **Heat index** (for the DSR and HSE) is computed by a named formula version stored on the observation. Statutory midday-break flags come from the rule pack (§7), not code. | Observation has `heat_index_formula_version`. |
| R-32 | **Time zone.** Dates in reports use Asia/Dubai. "Report date" is the site calendar date, not the UTC date of upload. | A DSR submitted at 00:30 Dubai time for the previous day keeps its `report_date`. |
| R-33 | **Three programme layers.** The consultant's stage plan (layer 1), the contract completion date (layer 2) and the contractor's baseline programme (layer 3) are separate records. The handover countdown and the owner's delay figures use layer 2, adjusted by the ledger. A layer 3 date never overwrites layer 2, and layer 1 is a reference only. | Change a baseline date: the contract date does not move. |
| R-34 | **Contract date ledger is read, not owned.** The current contract completion date is the original date plus the approved changes in the ledger owned by spec 05 and the variations and extension-of-time design. This spec reads and shows it. It writes no ledger entry and edits no contract date. | A baseline or forecast change in this spec never moves the contract date. |
| R-35 | **No date change from here.** A delay event or a hindrance in this spec never moves a contract date. It can be linked as evidence to a spec 05 extension-of-time record. Delay, extension and variation stay separate linked records. | Try to edit the contract date from the progress screens: not possible. |
| R-36 | **Baseline response.** A programme version is locked only after a recorded response by the consultant in the contract's mode (`approve` or `acknowledge`). A deemed no-objection happens only when the contract data holds a deemed period (a number of days, no default is seeded) and that period has run with no response. Both outcomes are audited and labelled differently on the version. | Period 21 days entered as contract data, no response on day 21: the version shows Deemed no-objection, not Approved. |
| R-37 | **R1 baseline lock.** A locked baseline is immutable (R-21 applies from R1 to this lock). A change after the lock needs a new version through the same response, and from R2 a linked EOT for a revised baseline. Layer 3 dates never overwrite the contract date (R-33). | Edit a locked baseline: `BASELINE_LOCKED`. |

## 7. UAE regulatory rules

### 7.1 Method and status key

All checks were made on **2026-12-07** by web search and direct page fetch. Web content was treated as data only. Status values:

- **VERIFIED**: the statement is in an official-domain page that was fetched and read in full.
- **OFFICIAL (announcement)**: an official news release was read, not the legal text.
- **UNVERIFIED (secondary)**: the statement appears only in law-firm or press commentary. The official text was not found or could not be read.
- **UNVERIFIED (excerpt)**: the statement appeared in a search excerpt from an official-domain page, but the page body could not be retrieved (it returned a navigation shell).
- **UNVERIFIED**: no source found.

Anything not VERIFIED must be confirmed by the rule-pack owner before it is relied on, and report profiles built on it ship marked "format not officially verified" (R-30). The owner has no government progress-report template (L-027). The research that checked these rows against official sources is merged (PR #33, `docs/product/research/government-progress-reporting.md`, cited below as "research §n"). Its outcome is in §7.7: **no authority publishes a template**, so a profile ships as `template_pending` and keeps the banner until the real form is loaded.

### 7.2 Summary of findings: government and authority progress reporting

**Headline finding: no single official "government standard progress report" exists across the UAE.** What exists is a set of authority-specific reporting duties, mostly by the supervising consultant, in different forms and portals. No official, publicly downloadable report template was found for any of them in this research. Section 7.5 designs the product so each can be added as data once the owner or the authority supplies the real form. Government clients (for example RTA or DEWA) also set security, hosting and procurement requirements. Those are in `docs/security/government-compliance.md`. This spec covers only their reporting.

| Jurisdiction / authority | Who submits | Frequency | Mandatory content and fields | Format and portal | Official source | Status |
| --- | --- | --- | --- | --- | --- | --- |
| **Dubai: DLD / RERA (off-plan and escrow, Law No. 8 of 2007)** | The developer or an investor requests a technical report. The report is prepared by the technical auditor at the Real Estate Regulatory Agency (RERA) and shows the percentage of completion; the fee is paid in advance through the OQOOD self-registration system. Separately, the escrow trustee bank's engineer visits the site to verify construction milestones before the trustee releases funds. A "project consultant approved by DLD" confirms the completion percentage to buyers when a payment plan is tied to completion. | Event-driven and periodic. DLD periodically reviews registered projects and the technical report **expires three months** after its date, after which the developer must pay for a new report. | Completion percentage, expected completion date. Escrow release is tied to construction stages set in the developer and trustee agreement. 5% of net collections is held in a project completion escrow account. It is retained once the developer obtains the completion certificate and is released one year from the registration of the units in the purchasers' names (Law No. 8 of 2007, Art. 14; research §1.1). The DLD FAQ paraphrases this loosely, and the law controls. The detailed field list and template of the technical report was **not published** in the pages read. | Request and fee payment through OQOOD (per the FAQ). Public project tracking on the DLD site and the Dubai REST app. The DLD-issued technical report is a DLD document; the product **cannot** produce it. The product produces the consultant's progress certificate and evidence pack that supports the request and the trustee's milestone verification. | `https://dubailand.gov.ae/en/frequently-asked-questions/` (fetched) | VERIFIED for the points listed. Template and field list UNVERIFIED (not published). Fee: AED 15,000 plus a AED 10 knowledge fee and a AED 10 innovation fee, with a service time of 4 business days (official e-service page, research §1 items 4 and 7). The earlier AED 15,070 figure was not found. Fees stay out of the product. |
| **Dubai: Dubai Municipality (building permit and site supervision)** | Supervising consultant (registered engineers) prepares periodic site inspection reports on a form approved by the DM Building Control Department. Contractors enter the report on work stages. | At least one report every two weeks, from permit issue to the completion certificate. Event reports when no work starts within six months of the licence and when works halt for more than three consecutive months (Circular 11-6-1; VERIFIED at leader review). This is separate from Dubai Local Order No. (3) of 1999, Art. 9(c), which lets DM cancel a permit where works have not started within three months of issue or have been suspended for more than three consecutive months (spec 02 UR-25, VERIFIED). Art. 8 of the Order gives the permit six months of validity. The two rules are different items and both are kept. Stage inspections before casting and for shoring and foundations (Circular 11-6-1 of 2021; research §2 item 4). | The periodic report form field list is not published (research §2 item 5). The site reviewing file has 12 items: building permits, demarcation certificates, the periodic inspection reports record, the pre-casting review record, the subcontractor record, the thermal insulation record, the soil-bearing confirmation letter, the pile inspection record, concrete inspection results, electric heater certificates, contractor undertakings and other documents (Circular 11-3-1 of 2021; research §2 item 5). | Electronic, through Dubai Building Permit System (Dubai BPS). | `https://dmpmedia.dm.gov.ae/uploads/2024/11/11-6-1-The-periodical-inspection-and-reviewing-of-the-building-sites.pdf` (circular text read on DM's own media host, research §2 item 8). The `www.dm.gov.ae/wp-content` path redirects to the home page. | VERIFIED for the two-week cycle, the event reports and the Dubai BPS channel (circular text read on an official host). Re-read on the www path in a browser before it enters a rule pack. The form field list is not published (UNVERIFIED), and penalty amounts were not found (research §2 item 7). |
| **Dubai: DDA (Dubai Development Authority)** | Consultant and contractor | **No DDA progress-report rule was found.** DDA publishes site safety circulars (continuous supervision of high-risk activities, accident report within 1 working day and investigation report within 5 working days in the cited circulars) and a Site Compliance Folder checklist. | Site compliance folder contents (permit, trade licence, consultant and contractor details). | DDA portal. | `https://dda.gov.ae/en/planning-development/construction` (excerpt) | UNVERIFIED (excerpt). Safety reporting items belong to spec 04. Treat DDA progress reporting as unknown until DDA or the owner confirms. |
| **Abu Dhabi: DMT building control (Urban Planning and Permits Centre)** | Supervision consultant **and** contractor jointly: certified technical reports signed by both at key construction stages. For designated project categories these may be filed through the Unified Permitting System in place of phase-closure permits. Contractors must notify the consultant before major phases. | Stage-based (phase closures), not calendar-based, per the commentary. | Certified technical report per phase, supported by tests, inspection requests, drawings, NCRs, material approvals and photographs (commentary). Civil Defence and other mandatory inspections still apply. | Unified Permitting System (designated categories). | Official announcement: WAM, 14 Oct 2026, `https://www.wam.ae/en/article/c2qm3pn-uppc-issues-circular-streamline-construction` (read in a browser, research §6 item 8). The circular text was not found. Law-firm commentary: `https://uaeahead.com/circular-9-2026-abu-dhabi-construction/`. | OFFICIAL (announcement) that the consultant submits the report through the Unified Permitting System. The circular text, effective date and designated categories were not found, and anything beyond the release is SECONDARY ONLY (research §6). |
| **Abu Dhabi: ADREC (off-plan escrow, Law No. 3 of 2015 as amended by Law No. 2 of 2025; Decision No. 24 of 2025)** | Engineering consultancy **approved by ADREC** issues technical reports. Withdrawals from the project escrow account are barred until 20% of construction is complete, unless a bank guarantee of at least 20% is given (Law No. 3 of 2015, Art. 19(3), as amended by Law No. 2 of 2025). The law does not say who verifies the 20%: it defers to Executive Regulations that were not found (research §6). Decision 24 of 2025 creates an early-access route needing a bank guarantee of not less than 20% of construction cost based on a recent engineering report. | Event-driven (at escrow withdrawal and early-access applications). | Estimated total cost of construction works and completion percentage in the technical report. Early return of the guarantee requires at least 60% complete and an escrow balance sufficient to finish the works, confirmed by a technical report. The engineering report must be issued no more than 30 days before the application (Decision 24, Art. 5(1)(b)). ADREC's nominated consultant issues a "Construction Progress Report" certifying 100% completion (research §6 items 3 and 4). | ADREC portal and approved consultants. Format not found. | Official announcement that the decision package exists: `https://www.mediaoffice.abudhabi/en/infrastructure/department-of-municipalities-and-transport-issues-regulatory-decisions-to-enhance-transparency-and-governance-in-real-estate-sector-in-abu-dhabi/` (fetched). Details from King and Spalding commentary: `https://www.kslaw.com/insights/articles/abu-dhabi-offplan-20-escrow-guarantees-and-governance-in-a-maturing-market` (fetched). | VERIFIED from the Official Gazette: Law No. 2 of 2025, Decision 24 of 2025 and Decision 165 of 2025, including the 20%, 60% and guarantee details (Arabic text, research §6). The Executive Regulations that set the completion-percentage method were not found. |
| **Sharjah: SRERD (Executive Council Resolutions No. 34 of 2018 and No. 37 of 2024)** | Under the 2018 regime, Sharjah Municipality or the RTA (as applicable) issues **project status reports** that set the progress buyer payments must follow (Art. 9), and a technical report releases parts of the 20% bank guarantee. Under Resolution 37 of 2024 the developer files regular progress reports, audited financial statements and engineering certifications, and disbursements need progress certified by licensed engineering consultants (secondary sources, research §7 item 3). | Event-driven. | Construction progress against payment milestones; technical report confirming the project stage for guarantee release. | SRERD and Sharjah Municipality. Format not found. | Law-firm commentary (2019): `https://www.tamimi.com/law-update/march-2019/articles/real-estate-development-in-the-emirate-of-sharjah/` (fetched). Press mentions a newer Sharjah real estate law (2024 and 2026) which may supersede details, not confirmed. | SECONDARY ONLY (research §7). Escrow in the strict sense is new with Resolution 37 of 2024, and the 2018 regime used a 20% bank guarantee plus a project bank account. The "2026 new law" press item is not a new law: it cites Resolution 37 of 2024 as current. Whether Resolution 37 repeals Resolution 34 is not confirmed. No official form or interval was found. |
| **Other emirates (Ajman, RAK, Fujairah, UAQ)** | Ras Al Khaimah: under Law No. 12 of 2023, Art. 20(A)(2) (machine translation), the developer provides monthly reports prepared by the contractor and approved by the consultant. A Law No. 10 of 2026 reportedly repeals it (secondary source only). Whether the monthly report survives was not found. Ajman, Umm Al Quwain and Fujairah: a progress duty was not found (research summary table and §8). | Ras Al Khaimah: monthly under Law 12 of 2023 (repeal reported, unconfirmed). Others: not found. | RAK form fields not found. | Not found. | Research §8 (Ras Al Khaimah official text, machine translation). | RAK: the Law 12 of 2023 text was read on an official domain (machine translation). The repeal by Law No. 10 of 2026 is SECONDARY ONLY and unconfirmed. Ajman, UAQ and Fujairah: progress duty NOT FOUND. |

### 7.3 What the owner must provide

The product can render any of these once a real form exists. Without the real form it can only render a generic report (profile `generic.developer_monthly`, §7.5). Please supply, in order of value:

1. The **progress report your consultant sends to the escrow trustee bank or DLD** today (a recent redacted sample from a Dubai off-plan project), and the trustee bank's milestone certificate template.
2. The **Dubai Municipality periodic site inspection report form** as used in Dubai BPS (blank or redacted sample), and confirmation of the current submission cycle.
3. The **Abu Dhabi certified technical report** form (Unified Permitting System) and the **ADREC technical report** template used for escrow withdrawals.
4. The **Sharjah Municipality or RTA project status report** sample, if you build in Sharjah.
5. Your **developer's own monthly progress report** format (many developers mandate their own; it is often the real day-to-day standard).
6. Which authorities and emirates matter for the **first pilot project**.

### 7.4 Other rules this module depends on

| Rule | Jurisdiction | Parameter | Official source | Verified | Rule pack |
| --- | --- | --- | --- | --- | --- |
| Summer midday outdoor-work break (drives DSR and heat flags) | Federal | Outdoor work banned 12:30 to 15:00 from 15 June to 15 September each year (VERIFIED: official MoHRE news page of 8 June 2022 fetched 2026-12-07, which states 12:30pm to 3pm from 15 June to 15 September for that year; later years assumed unchanged, so keep the rule effective-dated). Resolution number (Ministerial Resolution No. 44 of 2022), the eight-hour shift cap and the exemptions are UNVERIFIED. Owned by spec 04. | `https://mohre.gov.ae/en/media-center/news/8/6/2022/mohre-announces-mid-day-break-from-june-15-to-september-15`, `https://u.ae:443/-/media/Information-and-services/Jobs/Ministerial-Resolution-No-44--of-2022-1.pdf` | 2026-12-07 | Window and dates VERIFIED (MoHRE page fetched). Resolution number, shift cap and exemptions UNVERIFIED (the u.ae page fetch returned 404). Yes: `hse.midday_break` rule, effective-dated. |
| Official weather data source for U-17 | Federal | National Center of Meteorology (NCM) operates 100+ surface stations; surface observations are published on the WMO WIS2 network (BUFR). A documented public real-time station API and its terms were not found. | NCM: `https://www.ncm.gov.ae/?lang=en` (not fetched); WIS2 listing via search results. | 2026-12-07 | UNVERIFIED. Provider choice is a technical decision (§13). Station metadata is data, not a rule. |
| DLD technical report expiry | DXB | Three months from the date of the last report by default. The mortgage-deposit service says four months (research §1 item 4). | `https://dubailand.gov.ae/en/frequently-asked-questions/` | 2026-12-07 | VERIFIED (official FAQ) for three months. The four-month figure is a separate service rule. Yes: `reporting.dld.technical_report_validity_months = 3` as a profile parameter. |
| Escrow retention | DXB | 5% of net collections is held in a project completion escrow account. It is retained once the developer obtains the completion certificate and is released one year from the registration of the units in the purchasers' names (Art. 14, Law No. 8 of 2007). Release is requested through the Oqood e-service "Receive a payment from the project's Escrow Account" (research §1.1). Used by finance spec 07. | Law 8 of 2007 on `dlp.dubai.gov.ae` (research §1 item 8), `https://dubailand.gov.ae/en/eservices/request-to-receive-a-payment-from-the-projects-escrow-account` | 2026-12-07 | VERIFIED (law text and e-service page, research §1.1). The DLD FAQ paraphrases it loosely, and the law controls. Informational only: the release one year after unit registration is a post-handover and unit-sales matter and is not modelled (L-049). Spec 07 decides whether any of it is kept. |
| UAE weekend and public holidays (working-day calendar for SLAs and look-ahead) | Federal | Working week and holiday list are data. Not researched here: owned by spec 01 (`calendar.*` rules). | Spec 01. | n/a | Yes. |

### 7.5 Report profile design (rule-pack data, ADR-0006)

A **report profile** describes one authority or client format as data: which sections, fields, units, signatures, attachments and output files. A profile never contains computed project data, only the mapping from the product's data to the form. This lets the live report be exported in every format without code changes.

Each `report_profile` entry:

| Field | Meaning |
| --- | --- |
| `key` | Stable identifier, for example `dxb.dm.periodic_inspection`, `dxb.dld.escrow_consultant_certificate`, `auh.dmt.certified_technical_report`, `auh.adrec.escrow_technical_report`, `shj.sm.project_status`, `generic.developer_monthly` |
| `jurisdiction`, `authority` | Federal, DXB, AUH, SHJ and the authority name |
| `version`, `effective_from`, `effective_to` | Effective-dated, new version for each form change |
| `source_url`, `verified_on`, `verified_by`, `verification_status` | Citation and the status key from §7.1. `verification_status = template_pending` means the real form is not yet loaded and the profile is a placeholder |
| `submitter_party` | Who files (consultant, contractor, developer) |
| `frequency` | Interval (for example every 14 days), monthly, per stage, or on event, plus the lead time for reminders |
| `signers[]` | Required signatories (party, role, order, signature type U-14) and licence-reference fields |
| `sections[]` | Ordered sections, each with `key`, bilingual `title`, `required`, and `fields[]` |
| `fields[]` | `key`, bilingual `label`, `source` (a path into the data model such as `progress.overall.certified_pct`), `transform` (rounding, unit conversion, date format), `required`, `validation` |
| `attachments` | Required attachments (for example minimum key photos, certificates, test results) and ordering |
| `outputs[]` | Output kinds: `pdf` (bilingual, authority layout), `xlsx` (Excel layout), `data_export` (JSON or XML when a portal accepts uploads), `evidence_pack` (zipped attachments with index) |
| `language` | English, Arabic, or bilingual layout |
| `portal` | Portal name and whether filing is manual (R1 always) |
| `numbers` | Rule-pack parameters such as `technical_report_validity_months` |

A trimmed example showing the shape (illustrative, not an official form):

```json
{
  "key": "generic.developer_monthly",
  "jurisdiction": "federal",
  "version": "1.0.0",
  "verification_status": "template_pending",
  "frequency": { "interval": "P1M", "remind_before_days": 3 },
  "signers": [
    { "party": "contractor", "role": "project_manager", "order": 1 },
    { "party": "consultant", "role": "resident_engineer", "order": 2 }
  ],
  "sections": [
    {
      "key": "summary",
      "title": { "en": "Progress summary", "ar": "ملخص التقدم" },
      "required": true,
      "fields": [
        { "key": "overall_certified_pct", "source": "progress.overall.certified_pct", "transform": "round2" },
        { "key": "planned_pct", "source": "progress.overall.planned_pct", "transform": "round2" }
      ]
    }
  ],
  "outputs": ["pdf", "xlsx", "evidence_pack"]
}
```

Design rules:

1. **Profiles are curated by the platform team, not tenants** (statutory rules, ADR-0006). A tenant can add a cosmetic layer (logo, cover, extra non-statutory sections) through `report_profile:edit`.
2. **Several profiles can be active for one project** (for example Dubai Municipality periodic report and the developer's monthly report), each with its own frequency. The same underlying data feeds all of them, so numbers always agree.
3. **Missing data is explicit.** A required field with no data blocks the **Issued** transition with a list of missing fields; it never prints a blank or a zero.
4. **Placeholders are honest.** A profile whose real form is not loaded has `verification_status = template_pending` and every export carries a banner "format not officially verified" (R-30).
5. **Profile and rule-pack version are stored on the issued report** so a 2026 report can be regenerated byte-for-byte later.
6. **First profiles to build:** `generic.developer_monthly` (fully specified by this spec, below) and `dxb.dm.periodic_inspection`, which ships as `template_pending` because DM does not publish the form fields (research §2). Other profiles follow once a real form is loaded (§7.7).

### 7.6 Content of the live progress report (profile-independent data model)

| Section | Content | Source | Release |
| --- | --- | --- | --- |
| 1. Cover and identification | Project, plot or permit numbers, parties, report period, data cut-off, revision, certification status | Project record | R1 |
| 2. Executive summary | Overall certified and claimed % complete, planned %, variance (R-15), forecast (R-16), key issues (top delays, top open actions) | Progress engine | R1 |
| 3. Physical progress by package and zone | Table of WBS packages: weight, planned %, claimed %, certified %, variance, method used | `wbs_progress_config`, `progress_entry` | R1 |
| 4. S-curve | Planned vs actual cumulative physical %, with forecast line; financial curve in R2 | Progress engine | R1 / R2 |
| 5. Milestones | Contractual, payment and escrow milestones with planned, forecast and actual dates and certification | `milestone` | R1 |
| 6. Manpower | Headcount by trade and organisation: average and peak for the period, daily histogram, man-days cumulative | DSR manpower lines | R1 |
| 7. Equipment | Equipment by type: working, idle, breakdown days and hours | DSR equipment lines | R1 |
| 8. Key photos | Dated, located photos per zone with captions; minimum count per profile | `photo_capture` with geofence pass | R1 |
| 9. Weather and non-working days | Days affected by rain, sandstorm and extreme heat, with source stations | `weather_observation` | R1 |
| 10. Delays and hindrances | Delay events with cause, dates, trades affected, status and evidence completeness | `delay_event`, `dsr_hindrance` | R1 |
| 11. Quality and HSE summary | Open NCR counts and ageing, WIR pass rate, HSE statistics (LTIFR and TRIR when available) | Spec 04 | R1 |
| 12. Look-ahead | Next 2 to 6 weeks of planned activities with constraints (manual list in R1) | `look_ahead_item` | R1-lite / R2 |
| 13. Open items | Overdue RFIs, submittals, NOCs, actions from meetings | Specs 02, 03 | R1 |
| 14. Certification | Contractor submission, consultant certification with signature, developer acknowledgement | Workflow §5.4 | R1 |
| 15. Appendices | DSR index, minutes of last meetings, certificates and test summaries | Attachments | R1 |

### 7.7 Research outcome and what the profiles must carry

Source: `docs/product/research/government-progress-reporting.md` (PR #33), accessed 2026-12-07, cited as "research §n". The research verified the points below. Every item here is data in a `ReportProfile` (rule-pack data, ADR-0006) and nothing is hard-coded.

The outcome of the research:

- No authority publishes a single progress-report template (research, Summary). What exists is a set of event-driven certificates, reports and checklists. Only Dubai Municipality (at least every two weeks) and, under RAK Law 12 of 2023, Ras Al Khaimah (monthly; repeal reported, unconfirmed) set a recurring report, and neither publishes the form fields.
- The Dubai Land Department technical report and the Abu Dhabi engineering reports are the closest regulated "progress" outputs. Approved parties issue them, not developers. The product prepares the evidence pack and does not issue them (research, Summary).
- **R1 defaults:** `generic.developer_monthly` (fully specified in §7.6) and `dxb.dm.periodic_inspection`, which ships as `template_pending`. The other keys the research reserves are names only and are not R1 defaults: `dxb.dld.escrow_consultant_certificate`, `dxb.dda.safety_and_completion`, `dxb.trk.completion_pack`, `auh.dmt.certified_technical_report`, `auh.adrec.escrow_technical_report`, `shj.rerd.escrow_progress` and `rak.rera.monthly_progress` (the Ras Al Khaimah duty is under Law 12 of 2023, and a repeal is reported but unconfirmed).
- For federal (Ministry of Energy and Infrastructure) clients the research found no standard. It recommends the generic monthly developer profile, plus the client's own format as a tenant profile (research §5).

**Field union.** These are the fields the official sources say must exist, or that are inputs or outputs of the official processes. None is an official template (research, "Template fields the product must support").

| Group | Fields a profile must be able to hold |
| --- | --- |
| Identity and parties | Project name, plot number and area. Authority project, registration, permit or NOC reference. Developer name, licence and P.O. Box. Master developer. Escrow agent or trustee bank and account reference. Consultant and contractor names, licence numbers and approval references. Contacts, accredited engineers and a subcontractor register with trade licence number and expiry |
| Progress and schedule | Overall and unit-level percentage of completion, with the calculation method as a swappable parameter. Statement of completed works from an on-site inspection (date, results, photographs, corrective actions). Work-stage progress with consultant verification. Programme with milestones, planned and actual dates, expected completion and delivery dates. Report period and cut-off date. Event reports, stage inspection requests and the DLD "red flag" status (definition not found) |
| Financial | Estimated total and remaining cost of construction works. Escrow receipts, payments and balance, supplied by the developer or the escrow bank's documents as attachments (the bank is a record-only party, owner question i). Reconciliation with off-plan sales and the buyers' payment plan are not platform features (L-049). Financial report and audited statements as attachments. Retention tracking (5%, completion certificate date, JOP no-objection certificate). A profile holds these only where a client's or authority's format asks for them. Unit registration and buyer-payment fields are not platform data (L-049). Bank guarantee record and the 10% contractor performance bond |
| Signatories and evidence | Prepared-by and approved-by signers. Signature tier and certificate evidence per ADR-0005. Company stamp and both-party signature block. Completion certificate reference, issuing authority and date. Civil Defence completion certificate. As-built drawings with coordinates. Checklists with attachment slots (DM site reviewing file of 12 items, DDA site compliance folder of 12 items with 5 mandatory, Trakhees completion checklist of 11 items) |

**Thresholds** are rule-pack parameters. Each needs a source URL and an effective date before it enters a rule pack (research, "Thresholds as rule-pack parameters").

| Parameter | Values |
| --- | --- |
| Completion thresholds | 20% (Dubai escrow activation, Abu Dhabi withdrawal threshold, minimum guarantee). 30% (Dubai financial-security option). 50% and 60% (Ras Al Khaimah mortgage and profit withdrawal, Law 12 of 2023; repeal reported, unconfirmed). 60% (Abu Dhabi early guarantee return). 70% (Abu Dhabi legacy exemption). 80% and 60% (default-remedy bands, Law 19 of 2017). 100% plus the completion certificate |
| Report validity | 3 months (Dubai default), 4 months (Dubai mortgage deposit), 30 days (Abu Dhabi Decision 24) |
| Refund deduction bands | Abu Dhabi Decision 165: below 10%, 10 to 30%, 30 to 60%, 60 to 100% |

**Timing.** Dubai Municipality 14 days between periodic reports. DDA 1 and 5 working days. Trakhees 24 hours and 3 working days with the 12:00 cut-off. Event windows: Circular 11-6-1 event reports when no work starts within 6 months of the licence and when works halt for more than 3 consecutive months (VERIFIED at leader review), and, as a separate permit-cancellation item, DM may cancel a permit for no start within 3 months of issue or a suspension over 3 months (Local Order 3 of 1999, Art. 9(c), spec 02 UR-25, VERIFIED). The DLD 6-month start figure is a separate DLD rule (research §1) and stays as the research states it, Trakhees permit 9 months and Trakhees halt 6 months, and the DDA cast-within-one-week rule (research, "Template fields", Progress and schedule, and Thresholds).

**Signatory rules.** Dubai Municipality: the registered supervising engineer signs for the consulting office. DLD: a RERA-approved consultant. Abu Dhabi Circular 9: the consultant and the contractor both sign. Ras Al Khaimah: the contractor prepares and the consultant approves (Law 12 of 2023, Art. 20(A)(2); repeal reported, unconfirmed). DDA forms: both parties sign. Signature and stamp rules for Dubai Municipality reports are not published (research §2 item 3).

**Output.** A bilingual PDF and an evidence pack with attachments. No authority publishes an upload format or API, so filing is manual in R1: the product prepares the pack and the user files it in Dubai BPS, Oqood, DDA Zoning e-Services, online.trakhees.ae or the Unified Permitting System (research, Output).

**Gaps that stay open** (research, "What we still don't know"):

- The RERA "Guide for Calculating the Percentages of Completion of Real Property Units by Real Property Developers" (Administrative Resolution No. 12 of 2022) was not located. It is the most important missing document for the percentage-complete method.
- The DM periodic inspection report form and the DLD technical report template are not published.
- The text of Abu Dhabi Circular 9 of 2026, its effective date and its designated project categories were not found.
- No federal (Ministry of Energy and Infrastructure) progress-report standard was found.
- Penalty amounts for missed reports at DM, DDA, Trakhees, Sharjah, Ras Al Khaimah, Ajman, Umm Al Quwain and Fujairah were not found.

### 7.8 Profile: consultant's periodic inspection report (`dxb.dm.periodic_inspection`)

This profile turns the live report into the consultant's inspection report that Dubai Municipality asks for at least every two weeks. The values below are data for the §7.5 profile entry, not code.

| Field | Value |
| --- | --- |
| `key`, `version` | `dxb.dm.periodic_inspection`, `1.0.0-template-pending` |
| `jurisdiction`, `authority` | DXB, Dubai Municipality, Building Control Department |
| `submitter_party` | Consultant. The registered supervising engineer signs for the consulting office (research §2 item 3). Signature and stamp rules are not published |
| `frequency` | At least one report every 14 days, from permit issue to the completion certificate. Reminder lead time is a project setting. Event reports follow `numbers` below (six months no start, three months halted). Permit cancellation under Local Order 3 of 1999, Art. 9(c) is a separate item (spec 02 UR-25) |
| `portal` | Dubai Building Permit System (Dubai BPS). Filing is manual in R1 |
| `source_url` | <https://dmpmedia.dm.gov.ae/uploads/2024/11/11-6-1-The-periodical-inspection-and-reviewing-of-the-building-sites.pdf> (Circular 11-6-1, the periodical inspection and reviewing of building sites) |
| `verification_status` | `template_pending`. The two-week cycle, the two event reports (no start within six months, halt over three months) and the Dubai BPS channel are VERIFIED from the circular (research §2 and leader review). The report form's field list is not published |
| Label shown on every export | "Format not officially verified" (R-30), in English and Arabic |
| `numbers` | `event_no_start_months = 6` and `event_halt_months = 3` (Circular 11-6-1 event reports, VERIFIED at leader review). The permit-cancellation periods of Local Order 3 of 1999, Art. 9(c) are a separate rule-pack item (spec 02 UR-25) |
| Content it can carry | Inspection date and results, photographs and corrective actions from spec 04 (WIRs, NCRs, observations), progress certified by the consultant (§4.3), and the site reviewing file checklist of 12 items from Circular 11-3-1 (§7.2) as attachment slots |

Until the real form is loaded, an export shows the banner and fills only the fields the circular names. The consultant, not the contractor, issues and signs it.

## 8. Screens and user journeys

Field needs apply to every journey: phone-first layout, large touch targets usable with gloves, high-contrast mode for sunlight, camera and location permission prompts that explain why, image compression with originals retained, and (R2 native apps) offline-first capture with a sync queue. R1 web works with a resilient draft autosave and an "unsynced" indicator.

### 8.1 Site engineer (contractor): the daily site report

1. Open **My Work** (U-04). Today's DSR is pre-created as Draft with date, project and shift from last time.
2. **Weather** is already filled from the official source with station name and distance. The engineer can add a note or override with a reason.
3. **Manpower**: copy yesterday's headcount, adjust by trade; subcontractors enter their own section from their own login.
4. **Equipment**: tap each item, set working, idle or breakdown hours.
5. **Work done**: pick the location (scan the room or area QR while signed in, or choose from the tree; the QR opens sign-in and then the location for a user with role and project access, and there is no anonymous QR page, per the owner ruling of 2026-12-07 and ADR-0010) and activity; enter quantity or tick milestone steps; take photos. The camera screen shows the geofence check and the capture time.
6. **Hindrances**: add an entry, choose a category, set start time and affected trades. The app offers to link to an existing delay event or create one.
7. **Visitors**: log consultant or developer visits.
8. Submit. Validation shows missing mandatory items. A confirmation shows the DSR number.

Screens: DSR list (calendar view with gaps highlighted), DSR editor (sections), photo capture, progress entry sheet, delay-event picker.

### 8.2 Consultant resident engineer: counter-sign and certify

1. Counter-sign inbox lists submitted DSRs in scope, sorted oldest first, with flags (outside geofence photos, manual weather, missing sections).
2. Open the DSR, compare claimed work with photos, counter-sign or return with a comment.
3. At the period cut-off, open the frozen progress report. The review screen shows each package with claimed %, last certified %, evidence thumbnails and the DSR lines behind the claim. Accept, adjust (with reason) or reject each line.
4. Certify with a signature. The developer is notified.

Screens: counter-sign queue, progress verification table, certification dialog with signature, report preview per profile.

### 8.3 Developer rep: monitor

1. Dashboard: certified % vs planned %, S-curve, milestones, delays, DSR submission compliance, overdue actions, latest key photos.
2. Open the live report at any time; export in a chosen profile.
3. Acknowledge certified reports and approve MoM where configured.

Screens: developer dashboard (portfolio when several projects), live report, photo gallery by location and date (R2 timeline), approvals.

### 8.4 Weekly meeting: chair, issuer and attendees

1. **Before:** the series creates the next meeting. The agenda is auto-filled (below) and shown to the chair. The chair adds items and issues the agenda; invitees get an invitation with calendar file.
2. **During:** the secretary or chair opens the meeting on a tablet or phone, marks attendance (internal users by name, external guests by name and company), steps through items and records decisions and actions with owner and due date, linking records (type to search RFI, NCR, submittal). Photos of site, whiteboard or sign-in sheet attach to the meeting.
3. **After:** the configured issuer reviews the generated draft MoM (bilingual layout), edits it, and issues it for comment. Comments are resolved; the approver approves. Distribution is automatic. Recipients acknowledge in one tap.
4. **Next week:** open actions appear under "Matters arising" with age and deferral count.

**Auto-filled agenda sections** (named queries, each permission-aware and capped to an item count with "see all" links):

| Section | Pulls from | Typical content |
| --- | --- | --- |
| Matters arising | Open actions from this series | Action title, owner, due, age, deferrals |
| Progress | Progress engine | Certified vs planned, last-week progress, S-curve snapshot |
| Look-ahead | Look-ahead list | Next 2 to 4 weeks activities and constraints |
| Delays and hindrances | Delay events and DSR hindrances | Events open or new since last meeting |
| Documents | Spec 02 | Overdue RFIs, overdue submittals, drawings awaiting approval, pending NOCs |
| Quality | Spec 04 | Open NCRs, overdue NCRs, rejected WIRs since last meeting |
| HSE | Spec 04 | Incident counts, LTIFR and TRIR, open observations, permit issues |
| Commercial (client or developer series only) | Spec 05 (R2) | Pending variations, payment status |
| Resources | DSR, spec 06 (R3) | Manpower and equipment trend |
| AOB | Manual | Free-form items |

Each section is served by an `AgendaSourceProvider` (INTEGRATION_MAP P-06): this module owns the interface and specs 02, 04, 05 and 06 register providers, so an attendee sees only what the provider returns for that attendee (R-28).

Agenda templates ship for the four meeting types, each a different mix of sections:

| Meeting type | Typical attendees | Default recurrence | Template sections |
| --- | --- | --- | --- |
| Weekly progress | Contractor PM, planner, site engineers, subcontractor PMs, consultant RE | Weekly, same day and time | Matters arising, Progress, Look-ahead, Delays, Documents, Quality, HSE, AOB |
| Technical coordination | Discipline engineers, BIM coordinator, consultants | Weekly or fortnightly | Matters arising, Open RFIs, Clash and coordination items, Submittals, Drawing issues, AOB |
| HSE | HSE officers, contractor PM, consultant HSE, subcontractor safety leads | Weekly or monthly | Matters arising, Incidents and near misses, Observations, Permits, Training, Campaign topics, AOB |
| Client or developer | Developer rep, consultant, contractor PM | Fortnightly or monthly | Matters arising, Progress and report, Commercial, Approvals needed from the client, Key risks, AOB |

### 8.5 Planner (R2)

Import a P6 or MS Project file; review the import report; map schedule activities to WBS nodes and BOQ items; lock the original baseline; update progress; generate a look-ahead; review EVM; link delay events to critical-path impact.

## 9. Reports, dashboards and outputs

| Report | Audience | Contents | Filters | Format | Language |
| --- | --- | --- | --- | --- | --- |
| Daily site report | All parties | Full DSR (weather, manpower, equipment, work, hindrances, visitors, photos) | Date, organisation, location | PDF, Excel | Bilingual layout, content in the language entered |
| DSR compliance dashboard | Developer, consultant, contractor PM | Submission rate, late and missing days, counter-sign backlog, manual-weather rate, geofence failure rate | Period, organisation | Screen, Excel | UI language |
| Live progress report | Developer, consultant, contractor | Sections in §7.6 | Package, zone, date | Screen, PDF, Excel | Bilingual |
| Authority-format report | Authority via filing user | The profile layout | Profile, period | PDF, Excel, data export per profile | Per profile (often bilingual) |
| Progress evidence pack | Consultant, authority, trustee | Photos, DSR index, certificates in a zipped, indexed bundle | Period, package | ZIP with index PDF | Bilingual index |
| S-curve and variance | All parties | Planned vs actual vs forecast | Package, discipline | Screen, PNG, Excel | UI language |
| Manpower and equipment histogram | Contractor, consultant, developer | Daily and weekly headcount by trade, equipment status | Period, organisation, trade | Screen, Excel | UI language |
| Meeting agenda | Invitees | Auto-filled agenda | Meeting | PDF | Bilingual |
| Minutes of meeting (MoM) | All attendees and distribution list | Attendance, items, decisions, actions, next meeting | Meeting | PDF, Word | Bilingual layout (R1), side-by-side Arabic and English text where entered |
| Meeting series history | PM, consultant, developer | All meetings, decisions and actions over time, deferral counts | Series, owner, status | Screen, Excel | UI language |
| Action register | All parties | Open, overdue, closed actions with owner and age | Owner, org, series, due date | Screen, Excel | UI language |
| Look-ahead report (R2) | Site team, consultant | 2, 4, 6 weeks with constraint status | Window, trade | PDF, Excel | Bilingual |
| EVM dashboard (R2) | Contractor PM, developer, consultant (if permitted) | PV, EV, AC, SPI, CPI, EAC, VAC, TCPI, earned-schedule | Package | Screen, Excel | UI language |
| Delay evidence pack (R2) | Consultant, claims team | Delay event with chained evidence and completeness score | Event | ZIP with index PDF | Bilingual |
| Photo timeline (R2) | Developer, consultant | Images by location over time, 360° and drone overlays | Location, date range | Screen | UI language |

Scheduled delivery (U-10): any report can be emailed on a schedule to a distribution list with scope-checked content.

## 10. Integrations

| System | Direction | Data | Format | Release |
| --- | --- | --- | --- | --- |
| Oracle Primavera P6 | Import and export | Activities, WBS, relationships, calendars, resources, assignments, baselines, constraints, percent complete | `.xer` text export. Import maps tables TASK, TASKPRED, PROJWBS, CALENDAR, RSRC, TASKRSRC. Round trip per R-22 | R2 |
| Microsoft Project | Import and export | Tasks, resources, links, calendars, baselines | `.mpp` is a closed binary. Preferred path: Project XML (`.xml`) as the interchange; `.mpp` through a licensed or vetted parser or a conversion step. The choice of component is a technical decision (§13). | R2 |
| Weather provider | Inbound | Observations at site coordinates, station metadata, events (rain, sandstorm) | Provider API or WIS2 feed (BUFR) through an adapter. The adapter interface returns a normalised `weather_observation`, so providers can change. | R1 |
| Calendar clients | Outbound | Meeting invitations | iCalendar `.ics` | R1 |
| Email and in-app notifications | Outbound | Agenda, MoM, reminders, acknowledgement links | Platform notifications hub | R1 |
| Authority portals (Dubai BPS, DLD developer portal, ADREC, Unified Permitting System, SRERD) | None in R1 | Filing is recorded in the product (§5.4). No official public API was found for any of them in this research. | Manual upload of generated PDF, Excel or evidence pack | R1 (record only); revisit when an API exists |
| Photo and drone sources (R2) | Inbound | 360° images, drone orthomosaics and video, geotagged | JPEG with EXIF and XMP panorama metadata, GeoTIFF, MP4, uploaded through the documents pipeline | R2 |
| BI and spreadsheets | Outbound | Progress, DSR and action data | Excel export R1, OData connector R2 (U-10) | R1 / R2 |
| Spec 07 (finance), internal events | Inbound | Actual cost and budget for EVM (`cost_actuals.updated`, `budget.revised`) | Internal events (INTEGRATION_MAP E-70, E-71) | R2 |
| Spec 05 (contracts), internal events | Inbound | `eot.applied`, `vo.approved`, `contract.terms_published` | Internal events (E-45, E-44, E-41) | R2 |
| Specs 02, 04, 06, internal events | Inbound | Documents, quality and resource facts for the report, agenda and look-ahead (for example `rfi.overdue`, `permit.status_changed`, `wir.result_recorded`, `hold_point.released`, `grn.accepted`) | Internal events and registered providers (E-09 to E-16, E-27 to E-34, E-50 to E-59; P-01, P-04, P-06) | R1 to R3 |
| Published by this module | Outbound | `dsr.locked`, `weather.observed`, `progress.node_certified`, `progress_report.certified`, `milestone.certified`, `delay_event.logged`, `schedule.version_locked`, `meeting_action.changed`, `minutes.approved` | Internal events (E-18 to E-26). Transport is a future ADR-0013 (reference only) | R1 to R2 |

## 11. AI assistance opportunities

The future assistant (ADR-0008) suggests and drafts; people confirm. Opportunities and what this module must keep now:

| Opportunity (upgrade) | How it helps | Data this module must keep now |
| --- | --- | --- |
| Draft MoM from a meeting recording or notes (U-34) | A draft in both languages for the issuer to edit | Voice recording or notes attached to the meeting, agenda snapshot, attendee list, linked records, speaker labels |
| Draft the progress narrative (U-34) | Executive summary text for the report | Structured progress, delay and milestone data with source IDs, past report narratives |
| Photo progress recognition and hazard spotting (U-36) | Cross-check claimed progress against photos, flag unsafe conditions | Photos at full resolution with location, time and activity link; consultant's verified progress as labelled ground truth |
| Natural-language questions (U-35) | "Which delays hit the facade package in July?" | Clean, linked, located records with stable IDs and audit history |
| DSR assistant | Pre-fill DSR from yesterday and WhatsApp-style voice notes | Voice notes stored as attachments with transcripts |
| Delay-evidence completeness (U-23, U-37) | Suggest missing evidence and notice deadlines | Evidence links, contractual notice dates, event timeline |
| Schedule health check | Explain float loss and logic problems after import | Imported source file and import report, version history |

Requirements: every AI suggestion stores prompt version, model, sources and the human's accept or edit decision. No AI output can change certified progress or issue a report.

## 12. Acceptance criteria (R1 / next release)

R1 scope: daily site report, weather and evidence capture, physical progress, live progress report and certification, meetings and actions.

### 12.1 Daily site report and evidence

- **AC-1 Create and submit.** Given a contractor site engineer with `dsr:create` on project P and a weather observation available, when they complete the sections and submit, then a DSR numbered `DSR-P-<date>-<org>` exists in status Submitted, the audit log has an entry with user, device and version, and the consultant RE receives a counter-sign task.
- **AC-2 Duplicate guard.** Given a DSR exists for P, date D and organisation O, when the same organisation creates another for the same date, then the request is rejected with `DSR_DUPLICATE`.
- **AC-3 Weather auto-capture.** Given site coordinates and an available provider, when a DSR is opened, then temperature, humidity, wind, rain and events are filled with source, station, distance and fetch time stored; and when the provider is unavailable, then the field is empty, the UI offers manual entry with a mandatory reason, and the DSR shows "manual weather".
- **AC-4 Submit blocked without weather.** Given a DSR with no weather and no override, when the author submits, then the response is `DSR_WEATHER_MISSING` and the DSR stays Draft.
- **AC-5 Photo evidence.** Given a photo taken at the site with EXIF location and time, when uploaded to a work line, then the stored record has EXIF time, server receipt time, coordinates, accuracy, SHA-256 of the original and a geofence result `INSIDE`; and given a photo 600 m outside the site polygon, then the result is `OUTSIDE_GEOFENCE` and the DSR shows a flag but still saves.
- **AC-6 Time skew.** Given an online upload whose EXIF time differs from server receipt by 15 minutes, when stored, then the record carries `TIME_SKEW`.
- **AC-7 Original untouched.** Given watermarking is on, when a photo is uploaded, then the original hash is unchanged and the watermarked copy is a separate derived file.
- **AC-8 Subcontractor isolation.** Given subcontractors S1 and S2 have lines in a DSR, when a user from S1 opens it, then they see S1 lines and the totals they are entitled to, and no S2 lines.
- **AC-9a Submitted is not editable.** Given a Submitted DSR, when the author edits a field directly, then the request is rejected with `DSR_NOT_EDITABLE`; and when the reviewer returns it, then it becomes Draft and the author can edit and resubmit, with each version kept in the audit log.
- **AC-9 Immutable after lock.** Given a locked DSR, when anyone edits a field, then the request is rejected with `DSR_LOCKED`; and when the contractor PM adds an amendment with a reason, then an amendment record is saved and shown as a banner.
- **AC-10 Gaps visible.** Given no DSR was submitted for a working day, then the DSR calendar shows a gap, the contractor PM got an overdue alert at the configured time, and the developer dashboard counts a missed day.

### 12.2 Progress and live report

- **AC-11 Weighted roll-up.** Given package A weight 60 at 50% and package B weight 40 at 25%, when overall progress is computed, then the result is 40.00%.
- **AC-12 Milestone steps.** Given a leaf with steps 30/20/40/10 and the first two recorded complete, then progress is 50%; and given a sequential node, when step 3 is recorded before step 2, then it is rejected.
- **AC-13 Units complete.** Given 24 villas with 18 inspected-approved, then progress is 75.00%.
- **AC-14 Claimed vs certified.** Given claimed 60% and consultant-verified 55% on a node, when the report is generated, then certified output shows 55% and the claimed column shows 60%; and when the consultant adjusts without a comment, then the action is rejected.
- **AC-15 S-curve.** Given a planned curve and actual entries over 8 weeks, then the S-curve shows both cumulative series on the same weights and the variance in percentage points at the data date.
- **AC-16 Freeze and certify.** Given a live report, when the contractor freezes it, then a snapshot with hash is created, the live view continues, and the consultant can only certify the snapshot; and when a source DSR is amended after freeze, then the snapshot is unchanged.
- **AC-17 Missing required field.** Given a profile with a required field that has no data, when the user issues the report, then issue is blocked and the missing fields are listed.
- **AC-18 Unverified format.** Given a profile with `verification_status = template_pending`, when exported, then both PDF and Excel carry the visible banner "format not officially verified" and the profile version is stored.
- **AC-19 Export determinism.** Given an issued report, when exported again later, then the output is identical (same hash) because profile and rule-pack versions are stored.
- **AC-20 Filing record.** Given an issued report, when a user records filing with authority, portal and reference, then the report is Filed and the audit log holds the reference and file hash.

### 12.3 Meetings

- **AC-21 Recurring series.** Given a weekly series on Wednesdays at 10:00, when the previous meeting is held, then the next occurrence exists, numbered sequentially, with a calendar invitation sent; and when it falls on a configured public holiday, then the user is prompted to move it.
- **AC-22 Auto-filled agenda.** Given 3 overdue RFIs, 2 open NCRs and 4 open actions from last meeting, when the agenda is generated, then the Documents section lists the 3 RFIs, the Quality section the 2 NCRs and Matters arising the 4 actions, each linking to its record; and a subcontractor attendee sees only items they have permission to see.
- **AC-23 Attendance.** Given internal users and an external guest, when attendance is recorded, then each has a status, the guest has name and organisation, and the minutes list all.
- **AC-24 Actions from minutes.** Given an action with owner, due date and a linked NCR, when the minutes are issued, then the owner is notified, the action is Open and appears in the owner's My Work and on the NCR's links.
- **AC-25 Configurable issuer.** Given a series with the consultant as issuer, when a contractor user tries to issue the minutes, then it is rejected; and when the series issuer is changed to the contractor by an authorised user, then the contractor can issue, and the change is audited.
- **AC-26 Comment cycle.** Given minutes issued for comment with a 3-working-day window, when an attendee comments, then the issuer sees it and must accept or reject it with a reason; and when the window closes with no open comments and auto-approval is on, then the minutes are Approved with a "deemed accepted" note.
- **AC-27 Version immutability.** Given Approved minutes, when the issuer corrects a decision, then a new version with a diff is created and the earlier version remains readable.
- **AC-28 Distribution and acknowledgement.** Given Approved minutes and a distribution list with two external guests, when distributed, then each recipient gets the document (guests by secure link), acknowledgements are recorded with time, and a reminder is sent on day 3 and an escalation on day 5.
- **AC-29 Carry-forward.** Given two actions open after meeting 14, when meeting 15 is created, then both appear in Matters arising with original meeting number, age in days and deferral count; and when one is re-dated, then its deferral count increments and the reason is stored.
- **AC-30 Series history.** Given 10 meetings in a series, when the history is opened, then each meeting's decisions and actions are listed, and an action shows every meeting where it was discussed.
- **AC-31 Bilingual export.** Given minutes with English and Arabic text, when exported to PDF, then the layout is bilingual, Arabic is right-to-left and the numbering matches in both.

### 12.4 Programme layers, date ledger and the inspection report

- **AC-32 Three layers.** Given a stage plan, a contract completion date and a contractor baseline with different finish dates, when the owner dashboard is opened, then the handover countdown uses the contract date and the other two are shown as reference (R-33).
- **AC-33 Contract date read from spec 05.** Given a contract date and two approved changes of +14 and +10 days in the spec 05 ledger, when the owner dashboard is opened, then it shows the current date as the original plus 24 days with both entries listed, and no screen in this spec can edit them (R-34).
- **AC-34 No date change from delay events.** Given a delay event with no approved extension of time, when a user looks for a way to change the contract date from it, then none exists, and the event can only be linked as evidence to an extension-of-time record (R-35).
- **AC-35 Baseline response and deemed timer.** Given a programme version submitted in mode `acknowledge` with a deemed period of N days in the contract data, when the consultant records a notice of no-objection, then the version can be locked. When no response arrives within N days, then it shows Deemed no-objection. With no deemed period in the contract data, then it never becomes deemed. In mode `approve`, then the lock needs an approval (R-36, R-37).
- **AC-36 Inspection report profile.** Given the `dxb.dm.periodic_inspection` profile, when a report is exported, then it carries the "format not officially verified" label, names circular 11-6-1 as the source, and shows a reminder when 14 days have passed since the last issued report (§7.8).

## 13. Open questions

### 13.1 For the owner (business)

1. **Which government report do you need first?** The owner has no template (L-027), and the merged research (PR #33) found that no authority publishes one. The first release ships the generic developer monthly report plus `dxb.dm.periodic_inspection` as `template_pending` (§7.7). If a real form turns up, §7.3 lists what to supply. A government client (for example RTA or DEWA) may also need its own format as a tenant profile, and its security requirements are in `docs/security/government-compliance.md`.
2. **Which authorities matter for the pilot project?** Dubai only (DLD, DM, DDA, Trakhees), or Abu Dhabi and Sharjah too?
3. **Who issues minutes in your projects?** The default is the consultant. Do any of your clients require the contractor to issue?
4. **Should minutes auto-approve** when the comment window closes with no objection, or always need a named approver? (Recommended: auto-approval off for client and developer meetings.)
5. **Is a developer-mandated progress report format used on your current projects?** Many developers insist on their own layout; it may matter more than any authority form.
6. **Is the consultant willing to certify progress inside the product** (counter-sign DSRs, certify reports with an in-app signature) before UAE PASS signing arrives in R4?

### 13.2 For the leader (technical)

1. **Scope split proposals (no R1 item removed).** (a) Pull the **physical** S-curve (BP-5.2.1) into R1 because the live report needs it; keep the financial curve and forecast in R2. (b) Keep a **manual look-ahead list** in R1 inside the report (BP-5.2.3 R1-lite); full constraint analysis stays R2.
2. **Weather provider.** NCM station data via WIS2 (terms and registration unknown) versus a commercial API. Needs a small ADR: accuracy, UAE availability, licensing (including use as claim evidence), and cost. The adapter interface in §10 allows either.
3. **MPP handling.** Which parser or conversion path to use for `.mpp` (closed binary), and whether R2 supports MPP import only through Project XML. Licensing and maintenance cost decision.
4. **Heat index formula.** Choose and version the formula (§6, R-31) with HSE spec 04, and confirm whether UAE authorities mandate a different index (thermal work limit). Not researched here.
5. **Hash anchoring.** Consider anchoring DSR and snapshot hashes to a trusted timestamp service later; confirm whether a server-side timestamp is enough for dispute use.
6. **Counter-signing semantics.** Counter-signing a DSR means "fair record", not agreement to claims. Confirm the wording with the contracts spec 05 and legal review before pilot.
7. **Cross-spec dependencies.** Spec 02 must expose overdue RFIs and submittals as queries; spec 04 NCR, WIR and HSE statistics; spec 05 EOT approval event for revised baselines; spec 06 attendance and equipment for DSR lines in R3; spec 01 working week, holidays, notifications, signatures. The permission names (§3.1) were adopted into the spec 01 §3.3 catalogue on 2026-12-07. The seam names used here (events, ports) are defined in `docs/product/INTEGRATION_MAP.md`.
8. **Official-source verification backlog.** The rule-pack owner should close every row marked UNVERIFIED in §7 before any profile is marked `verified`. The open gaps are listed in §7.7. The Abu Dhabi Circular 9 text is still needed.
9. **Programme layers and the R1 baseline.** Settled by the leader's review: R1 has the baseline lock with mode `approve` or `acknowledge`. The contract-date ledger is owned by spec 05 and the variations and extension-of-time design, and this spec reads it. The deemed period has no seeded default: it comes from the contract and the contract-form attribute in spec 05. Open: register the spec 05 contract-date event in `INTEGRATION_MAP.md`.
