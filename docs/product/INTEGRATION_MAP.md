# Integration map: cross-module seams

- **Owner:** worker session (Sonnet), for the leader
- **Status:** Draft
- **Based on:** module specs 01 to 07 as merged on `main` at commit `f992d80` (`docs/product/modules/`, including the glossary merge #20, the single permission catalogue #22 and the spec 05 escrow ruling #25), plus `docs/product/VISION.md`, `UPGRADES.md`, `GLOSSARY.md`, ADR-0004 to ADR-0010, ADR-0013 D6 (thin events, in review) and `docs/ENGINEERING_STANDARDS.md`. The thin-event pass (ADR-0013 D6) rewrote section 0 and the event payloads
- **Purpose:** one map of how modules 01 to 07 depend on each other, so that Phase 3 onward builds clean module boundaries (ADR-0004 modular monolith) and nothing falls between specs. The specs are not edited by this document. Section 5 lists the edits each spec needs.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 0. How to read this document

| Term | Meaning |
| --- | --- |
| Event | A fact published once by its **producer** and consumed by any number of **consumers**. Named `<aggregate>.<past_tense_verb>.v<major>`, lowercase, dot separated, for example `ipc.certified.v1`. The producer owns the schema. Events are **thin** (below). |
| Port | A synchronous call. The interface is owned by one module and implemented by another. A port is used only where a user action must be allowed or blocked right now (a gate), or where a read must be consistent. |
| Solid edge | A compile-time dependency on another module's public entry point (a port). It is allowed only in the direction shown in section 4. |
| Dashed edge | A subscription to another module's events through its published contracts. It is not an import of that module's internals. |
| E-nn, P-nn, G-nn | Event, port and gap identifiers used across this document. |
| `Spec 02 §5.3` | Section 5.3 of the module spec with that number. `R-17` is rule 17 of that spec. |

Naming follows the specs' prose. Canonical table, field and identifier names are in `docs/product/GLOSSARY.md` (C-32), and where this map and the glossary overlap the glossary entry is cited: G-22 (C-16), G-36 (C-2), G-37 (C-1), G-38 (C-13), G-39 (C-5, superseded by the RFQ ruling below), G-45 (C-11), G-47 (C-6), G-48 (C-7), G-52 (C-19).

Event conventions (apply to every row in section 1):

- **Envelope:** `event_id`, `schema_version`, `occurred_at` (UTC), `aggregate_version` (the owner's `row_version` when the event was written), `tenant_id`, `project_id`, `aggregate_type` and `aggregate_id`, `actor` (user, organisation, device), `correlation_id`, and `rule_pack_version` when a rule was used. This matches the correlation and audit rules in `ENGINEERING_STANDARDS.md` §5.
- **Thin events (ADR-0013 D6).** An event payload holds only S0 or S1 fields (sensitivity classes, spec 01 §3.5): ids, versions, status codes, timestamps and non-sensitive enums. No S2 to S4 value is in an event. That covers money amounts and currency figures, personal data and commercial terms. A consumer that needs one fetches it from the owning module through its API, in tenant context and under normal authorisation, with the permissions of the user or service that caused the work. An event type plus an id must not reveal an S3 fact on their own, so S3 detail sits behind the fetch and the event type stays neutral. Each row below that changed names what the consumer fetches. These "Consumer fetches" reads go through the owning module's public read interface (ADR-0013 D6). They are not P-ports (section 1.8), which stay for gates and consistent reads.
- **Money:** amounts are `<name>_minor` integers plus a `currency` code (glossary C-33, no `_fils` suffix) in module APIs and tables. They are never in an event.
- **Delivery:** transactional outbox, at-least-once, ordered per aggregate. Consumers are idempotent on `event_id`. A failed consumer retries with backoff and then goes to a dead-letter queue with an alert (standards §11). No consumer failure may roll back the producer's transaction.
- **Payloads carry identifiers and S0 or S1 facts, not whole records.** A consumer that needs more reads it through the owner's public read interface, with the permissions of the user or service that caused the work (ADR-0005). Events are internal. Tenant webhooks (U-13) receive only an allow-listed subset, filtered by the subscriber's permissions.
- **Schema changes are additive.** An additive change bumps `schema_version` and keeps the name. A breaking change publishes the next major (`.v2`) alongside `.v1` for one release (ADR-0013).
- **Release column:** the earliest release in which the event is live. "R1 / R2" means the producer exists in R1 and the first consumer in R2.
- Events that only the producing spec uses (for example a spec's own internal state changes) are not listed. Only cross-spec seams are.

## 1. Domain event catalogue

Consumer entries read "spec, section: what it does with the event".

### 1.1 Events produced by spec 01 (platform core)

| ID | Event | Producer | Trigger | Payload summary | Consumers | Release |
| --- | --- | --- | --- | --- | --- | --- |
| E-01 | `workflow.closed.v1` | 01 §5.1 (audit action `workflow.closed`) | Final step outcome recorded (approved, approved with comments, noted, withdrawn). A rejection is not final: it is E-72 | `workflow_instance_id`, `record_ref`, `template_key`, `template_version`, `outcome` (approved, approved_with_comments, noted, withdrawn), `cycle`, `duration`, `closed_by` | Every spec that registers a record type in section 2: sets the record's own state from the outcome. 03 §5.2 and §5.4 (MoM, report), 02 §5.3 (submittal), 04 §5 (ITP, TOC, DLC), 05 §5.3 to §5.6 (IPC, VO, EOT), 06 §5.3 to §5.5, 07 §5.1 to §5.5. The same consumers also handle E-72 | R1 |
| E-02 | `workflow.sla_breached.v1` (webhook alias `step.overdue`) | 01 §5.1, §10 | A step passes its due time | `workflow_instance_id`, `record_ref`, `step`, `overdue_by`, `escalation_target` | Record owners: flag the record overdue. 03 §5.2, §8.4: overdue items on the next agenda. 01 §5.3: escalation notification | R1 |
| E-03 | `work_item.upserted.v1`, `work_item.closed.v1` | Every module that assigns tasks (01 §5.2 calls it the "published `workItem` event") | A task appears, changes owner or due date, or is done | `work_item_id`, `record_ref`, `assignee`, `organisation`, `due_at`, `location`, `ball_in_court_since` | 01 §5.2: My Work inbox read model. Work item sources are listed in section 3.2 | R1 |
| E-04 | `document.ready.v1` | 01 §5.4, §10 (ADR-0007) | A file leaves scanning and processing cleanly | `document_version_id`, `sha256`, `mime`, `received_at`, `page_count`, `ocr_status`, `exif_available` (bool). **Consumer fetches** (documents `document_version` read: EXIF time and GPS). | 02 §5.2: drawing revision file can be published. 03 §4.5: complete `PhotoCapture` evidence (geofence result, hash) and the DSR locked hash | R1 |
| E-05 | `organisation.licence_status_changed.v1` | 01 §4.2 (trade licence expiry is a field of `organisation`). **No event is defined there (G-14)** | Licence expiry date reached, or an alert offset crossed (for example 30 days) | `organisation_id`, `status` (valid, expiring, expired), `expiry_date`. **Consumer fetches** (platform `organisation` read: licence number). | 05 §6.4 R-21: blocks or warns on subcontract award and certification. 06 §5.10: vendor moves to Suspended. 07 §6 R-30: payee check | R2 |
| E-06 | `rule_pack.published.v1` | 01 §6.9 (rules module) | A reviewed rule-pack migration is applied | `keys[]`, `jurisdiction`, `effective_from`, `pack_version` | 03 §7.5: report profiles. 04 §6.4, §6.5: midday break and notification deadlines. 06 §6: overtime, WPS. 07 §7: VAT, corporate tax. 02 §7: authority data. Each consumer invalidates caches. In-flight calculations keep the pack version they stored | R1 |
| E-07 | `participant.status_changed.v1` | 01 §5.5 | Participant invited, accepted, suspended or removed | `project_id`, `organisation_id`, `party_type`, `status` | 01 §5.1: lists open steps for reassignment. 03 §5.2: chair, issuer or attendee no longer valid. 05 §5.3: contract party check. All modules: stop new actions by suspended parties | R1 |
| E-08 | `project.status_changed.v1` | 01 §5.5 | Project activated, held, closed or archived | `project_id`, `status`, `effective_at` | All modules: closed means read-only. 07 §5.4: period close checks | R1 |
| E-72 | `workflow.returned.v1` | 01 §5.1 | A step returns the record to its submitter: revise and resubmit, or rejected. The workflow stays open (Rejected is not terminal in spec 01) | `workflow_instance_id`, `record_ref`, `step`, `cycle`, `returned_by`, `reason_code` (revise_and_resubmit, rejected) | Every spec that registers a record type in section 2 (02 §5.3 submittal codes C and D, 04 §5 ITP and TOC, 05 §5.3 to §5.6, 06 §5.3 to §5.5, 07 §5.1 to §5.5): sets the record back to its returned or rejected state and notifies the submitter | R1 |

### 1.2 Events produced by spec 02 (document control and approvals)

| ID | Event | Producer | Trigger | Payload summary | Consumers | Release |
| --- | --- | --- | --- | --- | --- | --- |
| E-09 | `drawing.revision_published.v1` | 02 §5.2, R-17, AC-12 | A revision is published and the previous one is archived in the same transaction | `drawing_id`, `revision_id`, `superseded_revision_id`, `discipline`, `location_scope`, `status_code` | 01 §8.9, R-23: pins carry forward or flag `needs_review`. 03 R-29: flag progress claimed against a superseded drawing. 04 R-5 (and 02 R-21): block a new WIR against the old revision. 06 (procurement lines, per 02 R-21): warn on lines that cite the old revision | R1 (06 in R3) |
| E-10 | `submittal.reviewed.v1` | 02 §5.3 | A reviewer records a code (A, B, C or D) | `submittal_id`, `kind` (MAS, shop drawing, MS, RAMS), `revision`, `code`, `final` (all steps done), `required_on_site_date`, `linked_activity_ref`, `linked_procurement_ref` | 03 R-23: C or D on a shop drawing, MS or RAMS makes the activity not ready in look-ahead (02 R-26). 06 R-19, 02 R-26: C or D blocks the procurement line (flag in R1, hard gate in R3). 04 R-11: MIR is checked against the approved MAS | R1 (06 in R3) |
| E-11 | `submittal.approved.v1` | 02 §5.3 (`Closed_approved`) | Submittal reaches its approved end state | `submittal_id`, `kind`, `revision`, `item_key`. **Consumer fetches** (documents `submittal` read: approved brand and model (MAS)). | 04 R-11: the MAS a MIR must match. 06 R-19, `POLine.submittal_id`: controlled material needs an approved MAS. 04 §5.1: approved method statement for an ITP | R1 |
| E-12 | `rfi.answered.v1` | 02 §5.4 (cost and time flags) | Consultant answers an RFI | `rfi_id`, `critical_path_flag`, `cost_impact_flag`, `time_impact_flag`, `location`, `answered_at` | 05 §5.5 (02 §5.4): prompt to raise a potential variation or notice. 03 §5.5 (R2): evidence for a delay event. 03 §8.4: agenda | R1 (05 in R2) |
| E-13 | `rfi.overdue.v1` | 02 §5.4 | SLA expiry on an open RFI | `rfi_id`, `due_at`, `critical_path_flag`, `location` | 03 §8.4: Documents agenda section. 03 R-23: constraint on dependent activities. 03 §5.5: hindrance candidate | R1 |
| E-14 | `instruction.issued.v1` | 02 §5.5 (EI, AI) | A consultant or developer issues an instruction | `instruction_id`, `kind`, `effect_flags` (cost, time, scope), `response_due_at` | 05 §5.5 (02 §5.5): a cost or time flag becomes a variation or notice record. 03 §5.5: delay evidence | R1 (05 in R2) |
| E-15 | `letter.issued.v1` | 02 §5.5 | A letter flagged as a contractual notice is issued | `letter_id`, `contractual_notice`, `clause_ref`, `response_due_at`, `from_org`, `to_org` | 05 §5.6: creates or updates the `contract_notice` that counts as "notice served" for the notice window (G-52). 03 §5.5: evidence chain | R2 |
| E-16 | `permit.status_changed.v1` | 02 §5.1, R-10, R-11 | A permit becomes Active, Expiring, Expired, Cancelled or Superseded, or its work-start hold changes | `permit_id`, `authority`, `gate`, `status`, `expiry_date`, `work_start_hold`, `linked_record_refs[]` | 03 R-23 and 02 R-10, R-11: constraint on look-ahead, warning on the DSR when work is recorded against a held activity. 05 §2 (BP-2.3.2): mobilisation checklist shows permit status | R1 (05 in R2) |
| E-17 | `permit_fee.paid.v1` | 02 §4.1 (`permit_fee` "posts to finance in R4") | Fee paid and receipt recorded | `permit_id`, `permit_fee_id`, `paid_by_org`, `reimbursable`. **Consumer fetches** (documents `permit_fee` read (needs `noc:view_fee`): amount, currency, receipt number). | 07: cost transaction (**no consumer defined, G-17**) | R4 |

### 1.3 Events produced by spec 03 (planning, progress and meetings)

| ID | Event | Producer | Trigger | Payload summary | Consumers | Release |
| --- | --- | --- | --- | --- | --- | --- |
| E-18 | `dsr.locked.v1` | 03 §5.1 | DSR passes its lock window | `dsr_id`, `report_date`, `reporting_org`, `locked_hash`, `site_status` | 05 §6.5 (R2): contemporaneous manpower, weather and hindrance evidence for EOT. 03 §5.5: evidence chain | R1 (05 in R2) |
| E-19 | `weather.observed.v1` | 03 §4.2 (U-17) | Hourly observation stored for a project site point | `site_point`, `observed_at`, `source`, `station_id`, `temperature_c`, `humidity_pct`, `heat_index_c`, `heat_index_formula_version`, `rain_mm`, `events[]` | 04 §4.1 (`heat_log` source "weather feed"), §6.4: heat-stress and midday-break checks. 05 §6.5 (R2): weather days for EOT. 03 §5.1: DSR | R1 |
| E-20 | `progress.node_certified.v1` | 03 §5.4, §4.3 (`ProgressVerification` accepted) | Consultant accepts or adjusts progress on a WBS node | `wbs_node_id`, `location_id`, `certified_pct`, `quantity_done`, `unit`, `boq_item_id` (R2), `as_of`, `certifier` | 05 R-4, §8.1: caps and proposes IPC measurement lines. 06 R-13: productivity output (R3) | R1 (05 in R2, 06 in R3) |
| E-21 | `progress_report.certified.v1` | 03 §5.4 | Consultant certifies a frozen report | `report_id`, `profile_key`, `profile_version`, `period`, `overall_certified_pct`, `certifier`, `snapshot_hash` | 05 §5.10 (R4): `CompletionCertified` for an escrow drawdown (05 calls it `PROGRESS_CERTIFICATE`, G-22). 03 §8.4: agenda | R1 (05 in R4) |
| E-22 | `milestone.certified.v1` | 03 §4.3 (`Milestone`, `escrow_stage_flag`) | A contractual, payment or escrow milestone is certified | `milestone_id`, `kind`, `actual_date`, `certified_by`, `contract_ref` | 05 R-32: buyer instalment becomes due. 05 §2 (BP-11.1.2a): milestone-percentage IPC lines. 05 §5.10: escrow stage. 07 §7.9: milestone revenue method | R1 (05 in R2) |
| E-23 | `delay_event.logged.v1` | 03 §5.5 (owner of `DelayEvent`, see G-36) | A hindrance or user raises a delay event, or its status changes | `delay_event_id`, `category`, `cause_party`, `start_at`, `end_at`, `critical_path_impact_days?`, `status`, `evidence_completeness` | 05 §5.6: opens `DelayEventLogged` and starts the notice-window clock | R1 (05 in R2) |
| E-24 | `schedule.version_locked.v1` | 03 §5.6 (R2) | Baseline or accepted update version locked | `schedule_id`, `version_kind`, `data_date`, `changed_activity_dates[]` | 02 R-27: required-on-site date. 05 §6.6 (U-24): forecast inputs. 06 §10: MR checks. 04 §4.3: ITP-to-activity links | R2 |
| E-25 | `meeting_action.changed.v1` | 03 §5.3 | Action created, re-dated, done, closed or cancelled | `action_id`, `owner`, `due_date`, `status`, `linked_records[]` | 02, 04, 05: add the two-way link on the linked RFI, NCR or submittal (principle 2). 01 §5.2: My Work (through E-03) | R1 |
| E-26 | `minutes.approved.v1` | 03 §5.2 | Minutes version approved | `meeting_id`, `version`, `decision_ids[]`, `contractual_flag` per decision. **Consumer fetches** (site `decision` read: decision text). | 05 §5.5, §5.6: prompt a notice or variation for a contractual decision (**no consumer defined, G-19**) | R1 (05 in R2) |

### 1.4 Events produced by spec 04 (quality, HSE and handover)

| ID | Event | Producer | Trigger | Payload summary | Consumers | Release |
| --- | --- | --- | --- | --- | --- | --- |
| E-27 | `wir.result_recorded.v1` | 04 §5.2 | Inspector records Approved, Approved with comments or Rejected | `wir_id`, `itp_point`, `result`, `location`, `wbs_node_id`, `drawing_revision`, `units_approved?` | 03 R-11: `units_done` for units-complete progress. 03 §8.4: quality agenda. 05 R-4, §8.1: approved quantity for IPC lines (through 03's `AcceptedQuantity`) | R1 (05 in R2) |
| E-28 | `hold_point.released.v1` | 04 R-1 | A hold point is released by the named party | `itp_point_id`, `wbs_node_id`, `released_by_party`, `released_at` | 03 R-29: activity may progress or start. 06 §5.8: pour request may be approved (R3) | R1 (06 in R3) |
| E-29 | `mir.result_recorded.v1` | 04 §5.2, R-11, R-12 | MIR approved or rejected | `mir_id`, `po_ref`, `delivery_ref`, `batch`, `result`, `mas_submittal_id` | 06 §5.7: GRN moves to Accepted or Rejected, rejected stock quarantined and linked to an NCR. 05 R-7: MIR is a condition for materials on site (05 names it spec 06, G-23) | R3 (05 in R2 uses manual evidence until then) |
| E-30 | `ncr.issued.v1` | 04 §5.3 | NCR issued | `ncr_id`, `severity`, `responsible_party`, `source_record`, `location` | 05 §5.7: if the party is a subcontractor, offer a back-charge. 06 §5.10 (U-27): scorecard data. 03 §7.6: report counts | R1 (05 in R2, 06 in R3) |
| E-31 | `ncr.closed.v1` | 04 §5.3 | NCR closed after passed re-inspection | `ncr_id`, `responsible_party`, `backcharge_ref?`, `no_backcharge` (bool). **Consumer fetches** (quality `ncr` read: the `No back-charge` reason). | 06 §5.10 (04 §5.3, Close transition): subcontractor and vendor score. 05 R-17 check is made by 04 itself before close | R1 (06 in R3) |
| E-32 | `ncr.backcharge_requested.v1` | 04 §10 ("NCR back-charge request"), R-17 | QA/QC raises a request from an NCR | `ncr_id`, `subcontract_ref`, `evidence_ids[]`. **Consumer fetches** (quality `backcharge_link` read (needs `ncr:view_cost`): estimated cost and currency). | 05 §5.7: creates a `BackCharge` in state Raised | R2 |
| E-33 | `incident.reported.v1` | 04 §5.6 | Incident logged and classified | `incident_id`, `class`, `severity`, `lost_days`, `location`, `date` (no personal data) | 03 §7.6, §8.4: HSE statistics and agenda. 05 §4 (`InsurancePolicy`, `InsuranceClaim`), BP-14.2.2: insurance claim log (**no consumer defined, G-18**) | R1 |
| E-34 | `ptw.status_changed.v1` | 04 §5.5 | Permit to work issued, suspended, expired or closed | `ptw_id`, `type`, `location`, `status`, `valid_to`, `plant_refs[]` | 03 R-23: permit-to-work constraint on look-ahead. 06 §5.9: lifting permit names the plant (R3) | R1 (06 in R3) |
| E-35 | `induction.status_changed.v1` | 04 §4.1 (`induction`) | Induction completed or expired | `worker_ref`, `site`, `valid_to`, `status` | 06 R-5: gate scan shows "induction missing", crew assignment blocked (R3) | R1 (06 in R3) |
| E-36 | `snag_list.closed.v1` | 04 §5.7 | All snags on a scope verified or waived | `scope`, `critical_open=0`, `unit_ref?`, `closed_at` | 05 R-33 (R4): buyer handover prerequisite | R4 |
| E-37 | `toc.certified.v1` | 04 §5.8, R-46 | Consultant certifies a Taking-Over Certificate | `toc_id`, `scope` (whole or section), `certified_date`, `outstanding_items_ref` | 05 §5.8, §6.1: performance bond validity, DLP end date from the certified date. 03 §4.3 (proposed addition): completion milestone | R4 |
| E-38 | `toc.accepted.v1` | 04 §5.8 ("Emits event for retention first-half release") | Developer accepts handover | `toc_id`, `accepted_at` | 05 §6.1: retention release at taking-over (`release_at_toc_pct`). 07 §5.1: retention release invoice treatment | R4 |
| E-39 | `dlc.certified.v1` | 04 §5.8 | Consultant certifies the Defects Liability Certificate | `dlc_id`, `dlp_end_date`, `open_defects=0` | 05 §6.1, §5.8: final account, release of remaining retention, performance bond release. 07 §5.1: final retention invoice | R4 |
| E-40 | `closeout.readiness_changed.v1` | 04 R-49 | Close-out checklist completeness changes | `scope`, `ready` (bool), `missing_items[]` | 05, 07: final-account readiness flag | R4 |

### 1.5 Events produced by spec 05 (commercial and contracts)

| ID | Event | Producer | Trigger | Payload summary | Consumers | Release |
| --- | --- | --- | --- | --- | --- | --- |
| E-41 | `contract.terms_published.v1` | 05 §4 (`Contract`, `ContractTerm`, effective-dated) | A contract or a term is created or changed and verified | `contract_id`, `changed_term_keys[]`, `effective_from`. **Consumer fetches** (contracts `contract_term` read: term values and clause references, including time for completion, defects notification period, retention, advance, payment period and adverse-weather thresholds). | 04 R-46: defects notification period for the DLP end date. 03 §4.3 (proposed addition): completion date for milestones and reports. 07 §4.1: `RevenueContract` price and retention treatment | R2 |
| E-42 | `ipc.certified.v1` | 05 §5.3 (named in the spec) | IPC reaches Certified | `ipc_id`, `contract_id`, `period_end`, `certified_at`, `certifier`, `payer_org`, `payee_org`, `due_basis`, `due_date`, `rule_pack_version`. **Consumer fetches** (contracts `ipc` read (S2 clearance): measured work, MOS, variations, advance recovery, retention held and released, back-charges, previous certified, net, `lines[]` and the VAT-relevant components, all as `<name>_minor` plus `currency`). | 07 §5.1, J-1: tax-invoice draft in My Work, 14-day clock from date of supply. 07 §7.9: output-method revenue reads certified measured work only. 05 §5.4: pay-when-paid reference. 01 §5.2: work item (through E-03) | R2 |
| E-43 | `spc.certified.v1` | 05 §5.4 | Subcontract payment certificate moves Measured to Certified | `spc_id`, `subcontract_id`, `payee_org`. **Consumer fetches** (contracts `sub_payment` read (S2): net, retention, back-charges, VAT-relevant components). | 07 §4.1: accrual `ACCRUAL_CERTIFIED`, expected vendor invoice, TRN check (§5.2) | R2 |
| E-44 | `vo.approved.v1` | 05 §5.5 | Variation order approved or valued | `vo_id`, `contract_id`, `status`, `boq_item_ids[]`. **Consumer fetches** (contracts `variation_order` read (S2): agreed value, agreed days and BOQ changes). | 07 R-2, §7.9: commitment change, contract modification, budget revision. 06 R-16: BOQ quantity plus approved VO quantity. 03 §5.6 (R2, proposed addition): scope and BAC change | R2 (06 in R3) |
| E-45 | `eot.applied.v1` | 05 §5.6 (`Applied`; AC-17) | Developer accepts and the completion date is revised | `eot_claim_id`, `status`, `delay_event_ids[]`, `affected_sections[]`. **Consumer fetches** (contracts `eot_claim` read (S2): days awarded and the new completion date, which are commercial terms). | 03 §5.6, BP-5.1.2: creates the task for a revised baseline. 05 R-15, R-16: bond and insurance extension tasks (internal). 07 §4.1: contract modification | R2 |
| E-46 | `backcharge.applied.v1` | 05 §5.7 | Back-charge deducted in a subcontract payment | `backcharge_id`, `subcontract_id`, `spc_id`, `ncr_ref?`, `min_ref?`. **Consumer fetches** (contracts `back_charge` read (S2): amount). | 07 §4.1: reduces the taxable amount only where the commercial rule says so (**TAX REVIEW**). 06 R-38: closes the back-charge candidate | R2 |
| E-47 | `subcontract.changed.v1` | 05 §5.4 (award, value change, scope matrix change) | Subcontract awarded or amended | `subcontract_id`, `subcontractor_org`, `change_kind` (award, value, scope, payment_terms). **Consumer fetches** (contracts `subcontract` read (S2): value, scope matrix, pay-when-paid mode). | 07 §4.1: `Commitment` (R2). 06 R-38: materials the subcontractor supplies default to back-charge flagged | R2 |
| E-48 | `rfq.awarded.v1` | 05 §5.2 (and 06 §5.4 if the shared RFQ engine is adopted, G-39) | Award recorded | `rfq_id`, `purpose` (`tender`, `purchase`, `subcontract`), `awardee`, `line_ids[]`. **Consumer fetches** (boq `rfq` and `quotation` reads: award lines and prices). | 06 §5.5: creates the PO. 05 §5.4: creates the subcontract | R2 (06 in R3) |
| E-49 | `escrow_drawdown.released.v1` | 05 §5.10 (R4) | Trustee releases funds | `drawdown_id`, `escrow_account_ref`, `released_at`. **Consumer fetches** (contracts `escrow_drawdown` read (S2): amount). | 07: receipt record and escrow link (R4) | R4 |

### 1.6 Events produced by spec 06 (resources and supply chain)

| ID | Event | Producer | Trigger | Payload summary | Consumers | Release |
| --- | --- | --- | --- | --- | --- | --- |
| E-50 | `worker_certificate.status_changed.v1` (also covers worker documents) | 06 §5.1 | Certificate or document becomes Expiring, Expired or valid again | `worker_certificate_id`, `status` (valid, expiring, expired, revoked). No certificate type, so a type such as medical fitness never reveals health data. **Consumer fetches** (workforce `worker_certificate` read, or port P-02: worker reference, kind, skill, scope and `valid_to`, S3). | 04 R-5, R-25, R-33: flags active permits and rosters that name the worker (U-21). 04 §3: check is also available as port P-02 | R3 (R2 minimal register, G-26) |
| E-51 | `attendance_day.locked.v1` | 06 R-11 | Day locked after the lock window | `attendance_day_id`. **Consumer fetches** (workforce `attendance_day` aggregated read: headcount and worked minutes by trade and the allocations; per-worker hours are S2 HR data and are never aggregated into an event). | 03 §4.2 (R3): DSR manpower lines are derived. 04 R-39: man-hours KPI. 07: labour cost (aggregated, no names) | R3 |
| E-52 | `payroll_run.approved.v1` | 06 §5.2 | Finance approves a payroll run | `run_id`, `org`, `period`. **Consumer fetches** (workforce `payroll_run` aggregated read (S4 clearance): totals by project and cost code, no per-worker data). | 07 §4.1: `ActualCost` `PAYROLL`, journal. 05 §6.6 (U-24): outflow | R3 |
| E-53 | `po.status_changed.v1` | 06 §5.5 | PO approved, issued, received, amended or closed | `po_id`, `vendor_org`, `line_ids[]`, `status`, `delivery_date`. **Consumer fetches** (supply-chain `purchase_order` read (S2): quantities, prices, `submittal_id` per line). | 07 §4.1: `Commitment` from POs (R3). 05 §6.6: outflow. 02 §10: PO line status linked to the submittal | R3 |
| E-54 | `grn.accepted.v1` | 06 §5.7 | Goods accepted (full or partial) after MIR | `grn_id`, `po_line`, `accepted_qty`, `batch`, `mir_id`, `location`, `store` | 07 §4.1: `ActualCost` `GRN`, accrual. 05 §4: `MosEntry` delivered quantity. 03 R-23: material-delivered constraint. 04 (U-29): embodied-carbon delivery lines (R4) | R3 |
| E-55 | `shipment.status_changed.v1` | 06 §5.6 | Dispatched, arrived, held, cleared, delivered | `shipment_id`, `po_ids[]`, `eta`, `status` | 03 R-23: constraint on dependent activities | R3 |
| E-56 | `customs_entry.cleared.v1` | 06 §5.6 | Customs declaration cleared and duty paid | `shipment_id`, `cleared_at`. **Consumer fetches** (supply-chain `customs_entry` read (S2): declaration and registration numbers, CIF, duty and VAT). | 07 §4.1 (BP-12.2.1b): `ReverseChargeEntry` and import VAT, landed cost | R3 |
| E-57 | `landed_cost.finalised.v1` | 06 §6.2 R-24 | Landed cost allocated | `landed_cost_id`, `allocation_basis`. **Consumer fetches** (supply-chain `landed_cost` read (S2): components). | 07: inventory or cost valuation and journal (G-46) | R3 |
| E-58 | `vendor.status_changed.v1` | 06 §5.10 | Approved, conditional, suspended, rejected | `vendor_org`, `status`. **Consumer fetches** (supply-chain `vendor` read: the reason). | 05 §2 (BP-2.2.3): RFQ invitations and subcontract awards only to approved vendors. 07 §5.2: vendor invoice handling | R3 |
| E-59 | `plant_certificate.status_changed.v1` | 06 §5.9, R-36 | Certificate verified, expiring or expired | `asset_id`, `category`, `cert_type`, `valid_to`, `status` | 04 R-24, R-25: lifting permit prerequisites (R2 manual, R3 automatic). 03 R-23: equipment constraint | R3 |
| E-60 | `plant_cost.accrued.v1` | 06 §4.3 (`HireAgreement`, `PlantLog`) | Hire or fuel cost accrued for a period | `asset_id`, `project_id`, `period`, `cost_code`. **Consumer fetches** (supply-chain `plant_cost` read (S2): amount). | 07 §4.1: `ActualCost` `PLANT` (07 §10 expects it; 06 does not define it, G-02) | R3 |
| E-61 | `min.backcharge_flagged.v1` | 06 R-38 | Material issue to a subcontractor is back-charge flagged | `min_id`, `subcontract_id`, `line_ids[]`. **Consumer fetches** (supply-chain `min` (material issue note) read (S2): value). | 05 §5.7: back-charge candidate in state Raised | R3 |
| E-62 | `pour.completed.v1` | 06 §5.8 | Concrete pour completed | `pour_id`, `location`, `element`, `volume_m3`, `mix_design`, `wir_ref` | 04 R-18: creates the cube set and test dates | R3 |
| E-63 | `three_way_match.evaluated.v1` | 06 R-50 (match function owner, G-40) | In response to `vendor_invoice.received.v1` | `invoice_id`, `result` (matched, mismatch), `mismatch_line_ids[]`. **Consumer fetches** (supply-chain `three_way_match` read (S2): quantity and price differences). | 07 §5.2: `Matched` or `Exception` on the vendor invoice | R3 |

### 1.7 Events produced by spec 07 (finance and tax)

| ID | Event | Producer | Trigger | Payload summary | Consumers | Release |
| --- | --- | --- | --- | --- | --- | --- |
| E-64 | `tax_invoice.status_changed.v1` | 07 §5.1 | Invoice Issued, Delivered, Rejected, Paid, Credited | `invoice_id`, `ipc_id?`, `issue_date`, `delivered_at`, `e_invoice_status`. **Consumer fetches** (finance `tax_invoice` read (S2): invoice number). | 05 R-13: `due_basis` "invoice receipt". 05 §5.3: read-only invoice status link on the IPC | R2 |
| E-65 | `payment.recorded.v1` | 07 §5.3 (owner of payment and PDC records, G-08) | A receipt or payment is recorded, or a PDC clears | `payment_id`, `direction`, `record_ref` (IPC, SPC, invoice, instalment, escrow), `value_date`, `method`, `pdc_id?`. **Consumer fetches** (finance `payment` read (S2): amount). | 05 §5.3: IPC to Paid. 05 §5.4: pay-when-paid releases the subcontract certificate. 05 §5.11: buyer instalment paid (R4). 05 §6.6: cash-flow actuals. 06 §5.5: PO close | R2 |
| E-66 | `pdc.status_changed.v1` | 07 §5.3 | PDC deposited, cleared, bounced, replaced | `pdc_id`, `record_ref`, `status`, `maturity_date`, `expected_clearing_date` | 05 §6.6 (U-24): maturities override payment-lag assumptions | R2 |
| E-67 | `vendor_invoice.received.v1` | 07 §5.2 | Supplier or subcontractor invoice captured | `invoice_id`, `supplier_org`, `po_refs[]` or `spc_id`. **Consumer fetches** (finance `vendor_invoice` read (S2): lines). | 06 R-50: evaluates the three-way match (E-63). 05 §5.4: links the invoice to the certificate | R3 (R2 for subcontract invoices) |
| E-68 | `vendor_invoice.matched.v1` | 07 §5.2 | Invoice reaches Matched or ApprovedForPayment | `invoice_id`, `po_refs[]`, `grn_ids[]` | 06 §5.5: PO closes after invoice match. 06 R-50: GRN match status mirror | R3 |
| E-69 | `party_tax.status_changed.v1` | 07 §4.1 (`PartyTaxProfile`, TRN status) | TRN verified, invalid or expired | `organisation_id`, `trn_status`, `verified_on` | 05 R-21: certification warn or block. 06 §5.10: vendor master. 07 R-17: vendor invoices blocked | R2 |
| E-70 | `cost_actuals.updated.v1` | 07 §4.1 (`ActualCost`) | Actuals posted or imported for a period | `project_id`, `cost_code`, `wbs_node_id`, `period`, `source_type`. **Consumer fetches** (finance `actual_cost` read (S2): amount). | 03 R-17 (R2): EVM actual cost. 05 §6.6: cash-flow actuals | R2 |
| E-71 | `budget.revised.v1` | 07 §4.1 (`BudgetRevision` approved) | A budget revision is approved | `project_id`, `cost_code`, `wbs_node_id`. **Consumer fetches** (finance `budget_line` read (S2): current amount). | 03 R-17 (R2): BAC and PV | R2 |

### 1.8 Synchronous ports

A port is used only for a gate or a consistent read. The **interface** lives with the owning module. The **implementation** may live in another module that registers it, so the dependency points at the owner (section 4).

| ID | Port | Interface owner | Implemented by | Caller | Purpose and rule |
| --- | --- | --- | --- | --- | --- |
| P-01 | `ProgressGate.check(wbsNodeId, intent)` | 03 | 04 (hold points, ITP) | 03 | Blocks progress above 0 or an activity start while a hold point is unreleased (04 R-1, 03 R-29). Returns the blocking hold point and the party that must release it |
| P-02 | `Competency.check(workerRef, scope, date)` | 06 (workforce core) | 06 | 04 | Valid, scope-matched certificates and documents for a permit or lifting task (04 R-24, R-25, R-33; 06 R-5, R-7). Returns the named failing item |
| P-03 | `DrawingCurrency.status(drawingRef, revision)` | 02 | 02 | 04 | Is this the current Published revision (04 R-5; 02 R-21) |
| P-04 | `ConstraintProvider.forActivity(ref, window)` | 03 | 02 (permits, drawings, submittals, RFIs) and 04 (hold points, PTW) | 03 | Look-ahead constraint analysis (03 R-23, 02 R-10, R-26). Provider data from 06 and 07 arrives by events (E-54, E-55, E-59) |
| P-05 | `AcceptedQuantity.get(boqItemId, locationId, asOf)` | 03 | 03 (progress, plus WIR results received through E-27) | 05 | Quantity limit and proposal for IPC lines (05 R-4, §8.1) |
| P-06 | `AgendaSourceProvider.items(meetingType, projectId, asOf, viewer)` | 03 | 02, 04, 05, 06 | 03 | Auto-filled meeting agenda sections (03 §8.4). Permission-aware (03 R-28) |
| P-07 | `PartyTax.status(organisationId)` | 07 | 07 | 05, 06 | TRN status for certification and vendor checks (05 R-21, 07 R-30) |
| P-08 | `InvoiceAndPdc.get(recordRef)` | 07 | 07 | 05 | Invoice status and PDC maturities on the IPC and the forecast (05 R-13, §6.6) |
| P-09 | `BoqItems.read(contractOrTender, filter)` | 05 (BOQ module) | 05 | 03, 05, 06 | BOQ quantity, wastage, WBS link (03 BP-5.1.3, 06 R-14) |
| P-10 | `ContractScope.get(subcontractId)` and `VariationQuantity.get(boqItemId)` | 05 (contracts) | 05 | 06 | Scope matrix and approved VO quantities (06 R-16, R-38) |
| P-11 | `WeatherDays.query(projectId, period, thresholds)` | 03 | 03 | 05 | Adverse-weather days for EOT (05 §6.5) |
| P-12 | `Calendar.addBusinessTime`, `isWorkingDay` and `Rules.get` | 01 | 01 | All | The only code that computes SLAs and statutory values (01 §6.6, §6.9) |

## 2. Approval-engine registrations

Spec 01 §5.1 defines the engine. A domain module declares which record types use a workflow template, and the engine owns steps, clocks, delegation, escalation and notifications. The module owns what each state means and consumes `workflow.closed.v1` (E-01). Template keys are proposed here as `<spec>.<record_type>`.

The review codes of spec 02 map to engine results as: A to outcome `approved`, B to outcome `approved_with_comments`. C and D do not close the workflow. They publish `workflow.returned.v1` (E-72) with `reason_code` `revise_and_resubmit` (C) or `rejected` (D), not `workflow.closed.v1`.

"Declared" says whether the spec itself states that the record uses the engine. Rows marked "Proposed" are bespoke state diagrams in the spec that this map registers on the engine (G-12).

### 2.1 Spec 02

| Record type | Template key | States (spec) | Acting roles | Engine features | Declared |
| --- | --- | --- | --- | --- | --- |
| Permit developer sign-off | `02.permit_signoff` | Awaiting owner sign-off, Ready to submit | Developer representative approves. Contractor PRO prepares. Authority outcome is recorded by the PRO, not a step | Single step, scoped to gate and project | Declared (02 R-13a) |
| Submittal (MAS, shop drawing) | `02.submittal_review` | Draft, Submitted, Contractor check, In review, Review A to D, Developer approval, Closed approved | Contractor document controller (check), consultant reviewer by discipline, developer representative (when the chain requires it) | Serial chain, cycles, SLA, outcome mapping, `for_information` for code B acknowledgement | Declared (02 §5) |
| Submittal (MS, RAMS) | `02.submittal_review_hse` | As above with a parallel review | Consultant reviewer and HSE reviewer in parallel, then developer | Parallel group with join rule `all`, worst code wins | Declared |
| RFI | `02.rfi` | Open, Answered, Clarification requested, Closed, Overdue | Contractor or subcontractor raiser, consultant responder | One step, SLA (default 7 or 14 days), clock pause on clarification, auto-close after 5 working days | Declared |
| Instruction, letter, transmittal acknowledgement | `02.acknowledgement` | Issued, Delivered, Acknowledged, Unacknowledged, Responded | Recipient party | `for_information` step with a due time | Declared |

### 2.2 Spec 03

| Record type | Template key | States (spec) | Acting roles | Engine features | Declared |
| --- | --- | --- | --- | --- | --- |
| DSR counter-signature | `03.dsr_countersign` | Submitted, CounterSigned, Locked | Consultant resident engineer. Contractor PM returns | `for_information`-style acknowledgement with an outcome of countersigned or returned; SLA 2 working days | Proposed |
| Minutes of meeting | `03.mom_approval` | IssuedForComment, Approved, Distributed, Acknowledged | Configured issuer (usually consultant, any party), attendees comment, approver (chair, consultant or developer per series) | Comment window, deemed acceptance at window end (configurable), acknowledgement steps for every recipient | Proposed |
| Progress report certification | `03.progress_certification` | Frozen, UnderReview, Certified, Acknowledged | Contractor PM or planner submits, consultant RE certifies, developer acknowledges | Serial, SLA 5 working days, escalation to consultant lead then developer | Proposed |
| Action item verification | `03.action_close` | Done, Closed | Owner marks done, raiser or chair closes | Single step, reject returns to Open | Proposed |
| Schedule baseline acceptance (R2) | `03.baseline_acceptance` | Validated, Accepted, Locked | Planner submits, consultant accepts | Single step | Proposed |

### 2.3 Spec 04

| Record type | Template key | States (spec) | Acting roles | Engine features | Declared |
| --- | --- | --- | --- | --- | --- |
| ITP | `04.itp_approval` | Submitted, UnderReview, Approved, Rejected | Contractor QA/QC submits, consultant QA/QC accepts, consultant RE approves | Serial | Declared (04 §5 preamble) |
| WIR | `04.wir_inspection` | Submitted, Scheduled, Inspected, Approved, Rejected | Contractor or subcontractor submits, consultant inspector, third party where the ITP names one (hold point release by the named party) | Single step by the party on the ITP point, parallel when several parties are named | Declared |
| MIR | `04.mir_inspection` | Submitted, Inspected, Approved, Rejected | Storekeeper or contractor QA/QC, consultant inspector | Single step | Declared |
| NCR | `04.ncr_capa` | Issued, Acknowledged, RCAProposed, Accepted, ReInspection, Closed | Issuer (consultant or contractor QA/QC), responsible party (contractor, subcontractor) | Cycles on rejected RCA, SLA 3 working days to accept | Declared |
| Permit to work | `04.ptw` | Requested, Issued, Authorised, Active, RenewalDue | Permit holder, issuer, authoriser where the type needs two roles, HSE officer (suspend) | Two-role serial, daily renewal clock | Declared |
| Incident | `04.incident` | Reported, Classified, Investigating, Closed | HSE officer, contractor PM, HSE manager | Statutory notification deadline clocks (rule pack) | Declared |
| Snag | `04.snag` | Open, Assigned, Rectified, Verified, Accepted | Consultant or developer (raise), assignee trade, verifier | Single step with verification | Declared |
| Taking-Over Certificate | `04.toc` | Requested, UnderInspection, Certified, Accepted | Contractor requests, consultant certifies, developer accepts | Serial, signature (U-14) | Declared |
| Defects Liability Certificate | `04.dlc` | DLCRequested, DLCCertified | Contractor requests, consultant certifies | Serial | Declared |

### 2.4 Spec 05

| Record type | Template key | States (spec) | Acting roles | Engine features | Declared |
| --- | --- | --- | --- | --- | --- |
| IPC | `05.ipc_certification` | Submitted, UnderReview, Certified, ClientApproved, ClientQuery | Contractor submits, consultant QS certifies (`ipc:certify`), developer approves payment, consultant responds to a client query | Serial, cycle on return, SLA per contract payment period, ball in court across three parties | Declared (05 §3) |
| Subcontract payment certificate | `05.spc_certification` | Submitted, Measured, Certified | Subcontractor submits, contractor QS measures, contractor PM certifies | Serial in one organisation; pay-when-paid wait is a business condition, not a step | Proposed |
| Variation (PV, VI, VO) | `05.variation` | Instructed, ProposalSubmitted, Assessed, Approved | Consultant or developer instructs, contractor proposes, consultant assesses, developer approves | Serial, cycles | Declared |
| EOT claim | `05.eot` | ClaimSubmitted, UnderAssessment, Determined, Accepted | Contractor commercial manager, consultant determines, developer accepts | Serial with notice-window clocks | Declared |
| Back-charge | `05.backcharge` | NoticeIssued, Agreed, Disputed, Deemed | Contractor issues, subcontractor responds | Response window with deemed acceptance | Proposed |
| Bond acceptance and release | `05.bond` | Issued, Accepted, Released | Beneficiary (developer) accepts and releases | Single step | Proposed |
| Tender bid or no-bid, award | `05.bid_decision` | BidNoBid, MarkupReview | Approver (organisation-internal) | Single step, internal visibility | Proposed |
| Escrow drawdown | `05.escrow_drawdown` | CompletionCertified, RequestDrafted | Consultant certifies completion (`escrow_drawdown:certify`), developer drafts and approves | Serial | Proposed (R4) |

### 2.5 Spec 06

| Record type | Template key | States (spec) | Acting roles | Engine features | Declared |
| --- | --- | --- | --- | --- | --- |
| Material requisition | `06.mr_approval` | Submitted, Reviewed, Approved, OverrideRequested | Site engineer, project engineer, QS, PM and QS for over-order override | Serial, override branch | Declared (06 §5.3) |
| RFQ comparative statement | `06.cs_approval` | Recommended, Awarded | Procurement, approvers by value | Signature | Proposed |
| Purchase order | `06.po_approval` | PendingApproval, Approved | Tiered approvers by value (06 R-20) | Serial tiers, 2 working day SLA, delegation | Declared (06 §5.5, U-03) |
| Payroll run | `06.payroll_run` | InReview, Approved, SifGenerated, Submitted | HR prepares, Finance approves, a different Finance user submits (06 R-30) | Serial with segregation of duties | Declared |
| Vendor pre-qualification | `06.vendor_prequal` | Evaluated, Approved, Conditional | Evaluators score, approver decides | Parallel scoring, single decision | Proposed |
| Site logistics booking (R2) | `06.booking` | Requested, Approved | Logistics coordinator | Single step | Proposed |
| Lesson learned | `06.lesson` | InReview, Published | Reviewer | Single step | Proposed |

### 2.6 Spec 07

| Record type | Template key | States (spec) | Acting roles | Engine features | Declared |
| --- | --- | --- | --- | --- | --- |
| Tax invoice | `07.tax_invoice` | Draft, TaxReview, Approved | Contractor accountant submits, tax officer clears a flagged draft, finance manager approves with signature | Serial, creator cannot approve (07 R-26) | Proposed (07 R-26 requires signatures; the engine is not named) |
| Vendor invoice | `07.vendor_invoice` | Matched, ApprovedForPayment | Accountant, finance manager; TRN override needs a second approver (R-17) | Serial | Proposed (07 R-26) |
| Period close | `07.period_close` | InReview, Approved, Locked | Accountant, finance manager, CFO to reopen | Serial | Proposed (07 R-26) |
| Journal batch | `07.journal_batch` | Validated, Approved | Second approver | Single step | Proposed (07 R-26) |
| Cost forecast and budget revision | `07.cost_forecast` | §5.6 | Cost controller, finance manager | Serial | Proposed (07 R-26) |

## 3. Shared-entity ownership

**Owns** means the owner defines the schema, numbering, lifecycle and permissions. **References** means other specs hold only an identifier or a read-only link and subscribe to events for changes.

### 3.1 Cross-cutting entities

| Entity | Owner (spec, section) | Referenced by | How they reference it | Gaps |
| --- | --- | --- | --- | --- |
| Party (`organisation`, `participant`, `membership`, `project_member`) | 01 §4.2 | All specs. 06 `Vendor`, 07 `PartyTaxProfile`, 05 `Subcontract` payee | Foreign key to `organisation_id`. Procurement and tax attributes live in the referencing spec's extension row, never in a copy of the party | G-38 |
| Project | 01 §4.2, §5.5 | All specs | `project_id` on every row. Contract, escrow and sale records are separate entities that point to it | |
| Location (`lbs_node`, `location_ref` with `drawing_pin_id`) | 01 §4.2, §4.3 | All specs | `lbs_node_id` and `location_ref`. `drawing_pin` itself is owned by 02 (glossary C-3); 01 keeps only the `location_ref.drawing_pin_id` foreign key. Specs never define their own location trees. 06 camps and stores use their own entities but also carry an `lbs_node_id` | |
| WBS (`wbs_node`) | 01 §4.2 (identity, code, name, discipline; `cost_code_id` is a foreign key to 07 `cost_code`, glossary C-2) | 03 (progress, planned dates, weights), 05 (BOQ link), 06 (`wbs_id` for allocation), 07 (owns `cost_code`; journal lines) | 01 owns the node. 03 adds a one-to-one `wbs_progress_config` table. Others store `wbs_node_id` | G-36 |
| WorkItem (My Work read model) | 01 §5.2 | Every module that assigns tasks | Modules publish `work_item.upserted.v1` (E-03). A module that does not publish cannot appear | G-12 |
| Attachment (`document`, `document_version`, `attachment_link`, `record_link`) | 01 §4.2 and ADR-0007 | All specs | Polymorphic `attachment_link` and bidirectional `record_link`. No spec stores files | |
| Notification (`notification`, `notification_pref`) | 01 §5.3 | All specs | Modules raise notifications through the hub. Mandatory classes are in 01 §5.3 | |
| AuditEvent | 01 §4.2 | All specs | Append-only. Every state change in sections 5 of the specs writes one | G-13 |
| RulePack (`rule_entry`, rules module) | 01 §6.9 (interface and storage) | All specs. Content owners are in 3.3 | `rules.get(key, ...)` only. Each result stores `pack_version` | |
| Calendars and holidays | 01 §6.6 (calendar service, holiday packs) | 03 (schedule calendars), 06 (logistics slots), 07 (banking calendar) | `calendar_ref`. 01 gives each calendar a `kind`: `project`, `schedule`, `banking`, `booking` | G-43 |
| Numbering scheme | 02 §4.2 (`numbering_scheme`), 01 §4.3 (rules) | All specs | Type codes owned per spec, unique across specs (3.4) | G-47 to G-51 |
| Signature (`signature_event`) | 01 §4.2 (U-14) | 02, 03, 04, 05, 06, 07 | Workflow steps and approvals store the `signature_event_id` | |

### 3.2 Domain entities that other specs depend on

| Entity | Owner | Referenced by | Notes |
| --- | --- | --- | --- |
| Drawing, revision, submittal, RFI, permit, transmittal | 02 | 03, 04, 05, 06 | Through events E-09 to E-16 and port P-03 |
| DSR, weather observation, progress entry, certified progress, progress report, milestone, delay event, meeting, action item | 03 | 04, 05, 06, 07 | Through E-18 to E-26 and ports P-05, P-11. `DelayEvent` is owned here (G-37) |
| Schedule, baseline, activity (R2) | 03 | 02, 04, 05, 06 | `activity_id` is an opaque reference. 04 `itp` stores `wbs_node_id` and an optional `activity_id` |
| ITP, WIR, MIR, NCR, CAPA, lab test, PTW, incident, induction, snag, TOC, DLC, warranty, facility asset | 04 | 03, 05, 06 | Through E-27 to E-40, ports P-01, P-04. 04 `asset` is renamed `facility_asset`, `FAS-` (G-45) |
| BOQ item, rate build-up, tender | 05 (BOQ module) | 03, 06, 07 | Port P-09 |
| Contract, contract term, IPC, subcontract, SPC, variation, EOT claim, back-charge, bond, insurance policy | 05 (contracts) | 03, 04, 06, 07 | Through E-41 to E-49 and ports P-10 |
| Escrow account, drawdown, sale unit, buyer instalment, buyer handover | 05 | 03, 07 | Stage schedule references 03 `Milestone` (G-28) |
| Worker, worker document, certificate, competency requirement, attendance event and day, payroll run, camp | 06 (workforce core) | 03, 04, 07 | Port P-02, events E-50 to E-52 |
| Vendor, MR, RFQ, quotation, PO, shipment, GRN, MIN, stock ledger, pour, plant asset, hire agreement, booking | 06 (supply chain) | 02, 04, 05, 07 | Through E-53 to E-63 |
| Tax invoice, credit note, vendor invoice, TRN profile, VAT ledger, budget, commitment, actual cost, forecast, revenue run, PDC, FX rate, journal batch | 07 | 03, 05, 06 | Through E-64 to E-71 and ports P-07, P-08 |

### 3.3 Rule-pack key ownership

The `rules` module (01 §6.9) stores entries. The **content owner** is the spec that verifies and curates the entries.

| Key family | Content owner | Used by | Source in spec |
| --- | --- | --- | --- |
| `calendar.*`, `retention.defaults`, `locale.*` | 01 | All | 01 §6.9 |
| Authority and authority-service data (`dxb.dm.building_permit` style keys) | 02 | 03 (report profiles name the authority) | 02 §4.1 |
| `reporting.*` report profiles, `reporting.dld.technical_report_validity_months` | 03 | 05 (escrow evidence) | 03 §7.5 |
| `hse.midday_break`, incident notification deadlines, `warranty.decennial` | 04 | 03 (DSR flags), 06 (attendance and pour screens) | 04 §7 and UAE-1; 06 UR-13 and 03 §7.4 reference only |
| `labour.expiry.alert_days`, `wps.sif.layout_version`, overtime and gratuity keys, `plant.certification.required_categories` | 06 | 04 (competency) | 06 §7 |
| `vat.*`, `tax.*`, `ct.*`, `fx.*` | 07 | 05, 06 | 07 §7 |
| `escrow.retention_pct` | 05 (resolved on `main`, 05 Q-T13, G-41) | 07 (retention accounting) | 05 UAE-1 |

### 3.4 Identifier prefixes (uniqueness across specs)

Among the backticked `XXX-<...>` ID formats in the spec tables, prefixes are unique across the product after the renames in section 5 (G-47 to G-51). This was checked by scanning those formats in specs 01 to 07. It does not cover the homonyms and bare IDs that the glossary rules on: PV and AC (`PV-` becomes `PVR-`, `CF-` becomes `CTC-`) in C-8, the `LC-` clash (landed cost becomes `LCOST-`) in C-10, and the 23 bare `<TYPE>-<seq>` IDs in C-23.

| Prefix | Entity | Spec | Status |
| --- | --- | --- | --- |
| `SUB-<project>-<kind>-<seq>` | Submittal | 02 | Keep |
| `SCT-<contract>-<seq>` | Subcontract | 05 | Renamed from `SUB-` (G-47, glossary C-6) |
| `VI-<contract>-<seq>` | Variation instruction | 05 | Keep |
| `VINV-<project>-<seq>` | Vendor invoice | 07 | Renamed from `VI-` (G-48) |
| `RFQ-<scope>-<seq>` | RFQ (shared engine) | 05 and 06 | One numbering (G-49) |
| `DEL-<project>-<seq>` | Delay event | 03 | Keep. 05 `DLY-` removed (G-50) |
| `TMT-<project>-<seq>` | Transmittal | 02 | Renamed from `TRN-` (G-51) |

## 4. Module dependency graph

Arrow direction: **from the consumer to the provider**. Solid arrows are synchronous dependencies (ports and shared public interfaces, section 1.8). Dashed arrows are event subscriptions through the provider's published contracts.

Recommended code modules (ADR-0004). Specs 05 and 06 each split in two so that the solid (port) subgraph has no cycles (G-29 to G-35). The leader has accepted this split:

| Code module | Spec | Contents |
| --- | --- | --- |
| `platform` | 01 | Approval engine, notifications, documents, rules, calendars, directory |
| `documents` | 02 | CDE, drawings, submittals, RFIs, instructions, permits |
| `site` | 03 | DSR, weather, progress, reports, meetings, schedule, EVM |
| `quality` | 04 | ITP, WIR, MIR, NCR, HSE, snag, handover, DLP |
| `boq` | 05 | BOQ, rate build-up, tender and RFQ engine |
| `contracts` | 05 | Contracts, IPC, subcontracts, variations, claims, bonds, escrow and sales |
| `workforce` | 06 | Worker, certificates, attendance, payroll, camps |
| `supply-chain` | 06 | Vendors, procurement, imports, inventory, concrete, plant, logistics |
| `finance` | 07 | Cost control, tax, revenue, PDC, journals |

```mermaid
flowchart LR
    P01["01 platform"]
    P02["02 documents"]
    P03["03 site"]
    P04["04 quality"]
    P05a["05a boq"]
    P05b["05b contracts"]
    P06a["06a workforce"]
    P06b["06b supply-chain"]
    P07["07 finance"]

    P02 --> P01
    P02 --> P03
    P03 --> P01
    P03 --> P05a
    P04 --> P01
    P04 --> P02
    P04 --> P03
    P04 --> P06a
    P05a --> P01
    P05b --> P01
    P05b --> P03
    P05b --> P05a
    P05b --> P07
    P06a --> P01
    P06b --> P01
    P06b --> P02
    P06b --> P03
    P06b --> P04
    P06b --> P05a
    P06b --> P05b
    P06b --> P07
    P07 --> P01

    P03 -.-> P02
    P03 -.-> P04
    P03 -.-> P05b
    P03 -.-> P06a
    P03 -.-> P06b
    P03 -.-> P07
    P04 -.-> P05b
    P04 -.-> P06a
    P04 -.-> P06b
    P05b -.-> P02
    P05b -.-> P04
    P05b -.-> P06a
    P05b -.-> P06b
    P05b -.-> P07
    P06a -.-> P03
    P06a -.-> P04
    P06b -.-> P02
    P06b -.-> P04
    P06b -.-> P05b
    P06b -.-> P07
    P07 -.-> P02
    P07 -.-> P05b
    P07 -.-> P06a
    P07 -.-> P06b
    P02 -.-> P06b
    P02 -.-> P03
```

Rules for the graph. A CI check for import cycles (`ENGINEERING_STANDARDS.md` §2) is **to be added in Phase 3**; until then the rules are reviewed by hand:

1. **Only the solid (port) subgraph is acyclic.** The dashed event edges contain cycles by design (rules 4 and 5). The build order is: `platform`; then `boq`, `workforce`, `finance`; then `site`; then `documents`; then `quality`, `contracts`; then `supply-chain`. A new solid edge that would create a cycle in the solid subgraph is rejected.
2. **Inversion for gates and read models.** Where a lower module must ask a higher one for data (for example `site` asking `documents` for constraints), `site` owns the interface (P-04, P-06, P-01) and the higher module registers an implementation. The dependency points at the interface owner.
3. **A module never imports another module's internals.** It imports the provider's public entry point or its event contracts only (standards §2).
4. **Event edges are not compile-time cycles,** because subscribers depend on schemas, not on the producer's code, and they may form cycles between modules. A subscriber must not call back into the producer synchronously from its handler.
5. **Dashed edges are allowed in both directions between two modules.** For example `contracts` consumes `quality` events (WIR, MIR, snag), and `quality` consumes `contracts` events (contract terms).

## 5. Seam gaps

Each gap has a resolution and the spec edits it needs. Types: **A** consumed but never defined by its producer; **B** produced but never consumed; **C** a rule that references another module's entity or state that does not exist or is wrong; **D** circular dependency; **E** duplicate or conflicting ownership; **F** identifier collision. Edits are described by spec section; no spec is edited by this document.

| ID | Type | Gap | Resolution | Spec edits needed |
| --- | --- | --- | --- | --- |
| G-01 | A | `ipc.certified.v1` is named in 05 §5.3, but 07 §13.4 item 5 asks to "confirm the payload" (measured work, MOS, advance recovery, retention, back-charges, VOs, dates) | Payload fixed in E-42. It is thin (ADR-0013 D6): ids, dates, parties, due basis and rule-pack version only. Amounts, lines and VAT-relevant components (all `<name>_minor` plus `currency`) are fetched from the `contracts` module's `ipc` read | 05 §5.3: link to this schema. 07 §5.1, §13.4: close the question |
| G-02 | A | 07 §10 expects GRN, payroll cost, plant cost and customs events from 06. 06 §10 lists only ERP and devices | Define E-52, E-54, E-56, E-57, E-60 as 06 outbound events | 06 §10: add an "events published" table. 06 §4.3: define the plant cost accrual |
| G-03 | A | 03 §13.2 item 7 and BP-5.1.2 expect an "EOT approval event" for the revised baseline. 05 §5.6 has only state `Applied` | E-45 `eot.applied.v1` | 05 §5.6: name the event on `Accepted to Applied`. 03 §5.6: subscribe |
| G-04 | A | 03 R-23 needs constraints from 02, 04 and 06. 02 §13.2 item 7 says "spec 03 must expose a constraints query", which inverts the direction. 04 and 06 define nothing | P-04 `ConstraintProvider`: 03 owns the interface, 02 and 04 register providers, 06 data arrives by E-54, E-55, E-59 | 02 §6.1, §13.2: register providers. 03 R-23: cite P-04. 04 §10: register hold-point and PTW providers. 06 §10: publish the events |
| G-05 | A | 04 §13.2 item 2 leaves event names for hold-point enforcement and MIR-to-GRN "to the reconciliation pass" | P-01 `ProgressGate`, E-28 `hold_point.released.v1`, E-29 `mir.result_recorded.v1` | 04 §10: use these names. 06 §5.7, §5.8: subscribe |
| G-06 | A | 05 R-4 and §8.1 expect accepted quantities per BOQ item and location. 03 holds percentages per WBS node, and quantity only for units-complete | Add `boq_item_id` and `quantity_done` to progress entries and verifications (R2), publish E-20, offer P-05 | 03 §4.2 (`DsrWorkLine`), §4.3 (`ProgressEntry`, `ProgressVerification`): add the fields. 05 R-4: cite P-05 |
| G-07 | A | 02 §13.2 item 7 expects 06 to expose a procurement hold flag (02 R-26). 06 defines none beyond the technical evaluation in R-19 | 06 subscribes to E-10 and E-11 and keeps a `procurement_hold` on the MR line and PO line (flag in R1 by 02, hard gate in R3) | 06 §5.3, §5.5, R-19: hold on code C or D. 02 R-26: cite E-10 |
| G-08 | A | Who records a payment? 05 §5.3 and §5.4 move IPC and SPC to Paid on "payment received" and "payment made". 07 owns PDC and payment records and defines no outbound event | 07 owns payments and PDCs and publishes E-65 and E-66. 05 consumes them | 05 §5.3, §5.4, §5.11: replace manual "payment received" with E-65. 07 §5.3, §10: publish the events |
| G-09 | A | 05 §5.8 and §6.1 release retention and bonds on "contract events" (taking-over, DLP end). 04 "emits an event" (R4) but names none. 05 is R2 and 04's TOC is R4 | E-37, E-38, E-39. In R2 and R3, 05 accepts a manually recorded `contract_event` (taking-over, DLP end) that E-37 to E-39 supersede in R4 | 05 §5.8, §6.1: define `contract_event` and subscribe. 04 §5.8: name the events |
| G-10 | A | 07 §10 expects SPC, VO, back-charge and subcontract events from 05, and contract data. 05 defines only `ipc.certified.v1` | E-41, E-43, E-44, E-46, E-47 | 05 §10: add an events table |
| G-11 | A | 03 §8.4 agenda sections draw on 02, 04, 05 and 06. Only 02 defines an extract (§9 "Weekly meeting extract") | P-06 `AgendaSourceProvider`, implemented by 02, 04, 05 and 06 | 02 §9: implement P-06. 04 §9, 05 §9, 06 §9: add an agenda extract |
| G-12 | A | 01 §5.2 needs a `workItem` event from each module. No spec lists its work-item types. 03 §5 describes DSR counter-sign, MoM and report certification as bespoke state diagrams, not engine registrations | E-03. Register the "Proposed" rows of section 2 on the engine | Each spec §5: add "publishes work items for ..." and the template key from section 2 |
| G-13 | A | Two vocabularies. 01 §5.1 uses `workflow.*` audit action names, and 01 §10 lists webhooks `record.submitted`, `step.overdue`, `document.ready` | Canonical event names are this catalogue, with the `.v1` suffix. Webhook names are aliases (`step.overdue` is `workflow.sla_breached.v1`) | 01 §5.1, §10: add the alias table |
| G-14 | A | 01 §4.2 says licence expiry "feeds spec 05 and 06 checks" but defines no event or alert | E-05 | 01 §4.2, §6: add the alert offsets (rule pack) and the event |
| G-15 | A | 03 R-17 says actual cost comes "from accounting" at R4, while 07 supplies budget and actuals in R2 (import) and defines no outbound to 03 | E-70 and E-71, with a projection owned by 03. This replaces any port from 03 to 07 and keeps the graph acyclic | 03 R-17, §10: cite E-70, E-71 and R2. 07 §10: add 03 as a consumer |
| G-16 | A | 05 §6.5 uses DSR weather evidence for EOT. No query or threshold definition exists | P-11 `WeatherDays` and an adverse-weather threshold in `ContractTerm` (E-41) | 03 §4.2: expose P-11. 05 §6.5: define the term key |
| G-17 | B | 02 §4.1 says `permit_fee` "posts to finance in R4". 07 has no consumer | E-17. Add `PERMIT_FEE` to the `ActualCost` source types and a reimbursable flag for re-billing | 07 §4.1 (`ActualCost`): new source type. 07 §10: subscribe |
| G-18 | B | 04 incidents (E-33) have no link to 05 `InsurancePolicy` and `InsuranceClaim` (BP-14.2.2 claim logs) | 05 subscribes to E-33 and offers to open an `InsuranceClaim` linked to the incident | 05 §4 (`InsuranceClaim`): add `incident_ref` and consume E-33 |
| G-19 | B | Decisions flagged `contractual_flag` in 03 minutes have no consumer | E-26 consumed by 05 (R2): prompt a notice or variation. Informational in R1 | 05 §5.5, §5.6: subscribe. 03 §4.4: cite the consumer |
| G-20 | B | 04 DLP tickets classified "Defect" (04 §5.9) have no path to responsibility or a back-charge. 05 `BackCharge` links only NCR, DSR and MIN | `BackCharge` may also link a `dlp_ticket`. A confirmed defect can raise an NCR in 04 | 05 §4 (`BackCharge` links), §5.7. 04 §5.9: raise NCR |
| G-21 | B | 04 warranty and decennial register (R4) has no cross-module consumer | Accept: the consumer is the 01 notification hub for expiry reminders. Record it so it is not a surprise | 04 §5.8 or §6.7: state "notifications only" |
| G-22 | C | 05 §4 ER diagram has `PROGRESS_CERTIFICATE`. No such entity exists in 03. The certified document is a `ProgressReport` (03 §4.3) | Rename to `ProgressReport` and consume E-21. The escrow stage schedule references 03 `Milestone` (G-28) | 05 §4 ER, §5.10 |
| G-23 | C | 05 R-7 and §10 attribute the MIR to spec 06. The MIR is owned by 04 (BP-6.2.2). 06 owns the GRN | Rename: MIR (spec 04), GRN (spec 06). Consume E-29 | 05 §2 (BP-11.1.2b), R-7, §10 |
| G-24 | C | 04 R-17 requires a back-charge link or `No back-charge` decision before an NCR for a subcontractor can close, in R1. 05 `BackCharge` is R2 | In R1 the decision is mandatory and an estimated cost is a field of `backcharge_link`. From R2 the link points at the record. E-32 starts the 05 workflow. **Recommendation for the owner's R1 scope sign-off:** accept the decision plus estimated cost as the R1 behaviour | 04 R-17: release note. 04 §4.1 (`backcharge_link`) |
| G-25 | C | 04 R-1 and R-45 need a schedule activity that can be set to `Started`. R1 03 has no activity state (schedule import is R2). 03 R-29 only flags | In R1 `WbsNode` carries `actual_start` set on the first progress entry above 0. P-01 blocks that entry or the DSR line when a hold point is unreleased. 03 R-29 becomes a block for hold points and a flag for other checks | 03 §4.3 (`WbsNode`), R-29. 04 R-1 wording |
| G-26 | C | 04 PTW rosters, TBT and induction attendance need a worker record in R1. 06 Worker is R3 (Q-T1 proposes a minimal R2 slice). 04 §10 assumes the platform provides the device registry. 06 §10 says 06 owns it | **Leader ruling (ADR-0010 decision D6): the minimal worker core (identity-light: name, employer, trade, status, no wages or ID numbers) and the kiosk and QR touchpoint ingest arrive in R2, not R1.** Until then R1 PTW rosters, toolbox talks and inductions use named-person fields (name, employer, trade) and convert to worker references when the R2 slice ships. Biometric devices, documents and payroll stay R3. 01 owns the ingest API, 06 owns the registry (06 §10) | 06 §2: R2 slice. 04 §4.1, §10: named-person fields in R1. 01 §10: touchpoint ingest in R2 |
| G-27 | C | 03 R-23 (look-ahead, R2) reads delivered-material and manpower and equipment availability. 06 provides these in R3 | R2 uses manual constraint flags. R3 replaces them with E-54, E-55, E-59, E-51 | 03 R-23: release note |
| G-28 | C | Three definitions of milestone: 03 `Milestone` (with `escrow_stage_flag`), 05 `EscrowAccount` stage schedule and buyer instalment trigger, and the IPC milestone-percentage method (BP-11.1.2a) | 03 owns `Milestone` and its certification. 05 and 07 reference `milestone_id` | 05 §4 (`EscrowAccount`, `BuyerInstalment`), R-32. 07 §4.1 (`RevenueContract`) |
| G-29 | D | 03 and 05: IPC reads progress (05 to 03), BOQ loading reads BOQ (03 to 05), EOT feeds the baseline (05 to 03) | `boq` is a lower module than `site`. EOT reaches `site` by E-45. `DelayEvent` belongs to `site` (G-37) | None beyond G-03, G-37; follow section 4 |
| G-30 | D | 04 and 06: competency (04 to 06), MIR gating GRN and induction gating the gate (06 to 04) | Split 06 into `workforce` (below `quality`) and `supply-chain` (above). Induction reaches `workforce` by E-35 | 06 module boundary. 06 §4 and §10: note the split |
| G-31 | D | 04 and 05: 04 reads defects period and back-charge (04 to 05), 05 reads accepted quantity, MIR, snags (05 to 04) | `contracts` is above `quality`. 04 gets contract terms by E-41. 05 gets accepted quantity through P-05 on `site`, and MIR and snag results by events | 04 R-46: source is E-41 |
| G-32 | D | 05 and 07: 07 reads IPC and contracts (07 to 05), 05 reads TRN status, invoice status and PDCs (05 to 07) | `finance` has no solid dependency on `contracts`. 07 consumes E-41, E-42, E-43, E-44, E-46. 05 calls P-07 and P-08 | 07 §4.1, §10: events only |
| G-33 | D | 05 and 06: forecast reads POs and payroll (05 to 06), requisitions read BOQ, VO quantities and scope (06 to 05) | `supply-chain` depends on `contracts` (P-10). `contracts` consumes E-52, E-53 for the forecast | 05 §6.6: events only |
| G-34 | D | Longer cycle: 03 to 07 (EVM actuals), 07 to 06 (three-way match), 06 to 05 (VO quantity), 05 to 03 (progress) | 03 consumes E-70 and E-71 instead of calling 07. The three-way match is event-driven (E-67, E-63) so 07 has no solid dependency on 06 | 03 R-17 (G-15). 06 R-50, 07 §5.2 (G-40) |
| G-35 | D | Apparent cycles: 02 and 06 (MAS and PO line status), 02 and 04 (drawing revision and WIR), 03 and 04 (hold point and weather) | Solved by the graph: 02 and 03 and 06 talk by events, 04 calls 02 through P-03 and 03's interfaces through registration | None |
| G-36 | E | `WbsNode` is defined by 01 §4.2 (platform) and again by 03 §4.3 with progress fields. 05, 06, 07 reference WBS | 01 owns `wbs_node`, and `wbs_node.cost_code_id` is a foreign key to 07 `cost_code` (glossary C-2). 03 adds a one-to-one `wbs_progress_config` (method, weights, `actual_start`) | 03 §4.3: rename and describe as an extension |
| G-37 | E | `DelayEvent` is defined by 03 §4.3 (`DEL-`) and by 05 §4 (`DLY-`, evidence chain). The 05 EOT workflow starts at a state named `DelayEventLogged` | 03 owns `DelayEvent` and the evidence chain. 05 `EotClaim` references `delay_event_ids` (E-23, E-45) | 05 §4: remove the entity row, keep the ER link. 05 §5.6: start from E-23 |
| G-38 | E | Trade licence and TRN live in three places: 01 `organisation` (licence no., expiry, TRN), 06 `Vendor` (licence no., expiry, VAT TRN), 07 `PartyTaxProfile` (TRN, status, trade-licence link) | 01 owns licence number and expiry. 07 owns TRN verification status. 06 `Vendor` holds only `organisation_id` and procurement attributes. E-05 and E-69 carry changes | 06 §4.2 (`Vendor`). 07 §4.1 (`PartyTaxProfile`). 01 §4.2 |
| G-39 | E | Two RFQ engines: 05 `RfqPackage`, `Quote` (tender) and 06 `RFQ`, `Quotation`, `ComparativeStatement` (purchasing). 05 Q-T8 proposes one | **Leader ruling:** one RFQ engine owned by spec 05's `boq` module (R2), with `purpose` = `tender` or `purchase` or `subcontract`. Spec 06 consumes it and supplies vendor rules (technical compliance, vendor status). This supersedes glossary C-5 (06 as owner), which is being aligned. Reason: release order and the acyclic port graph | 05 §5.2, Q-T8. 06 §4.2, §5.4 |
| G-40 | E | Three-way match is defined by 06 R-50 (GRN match status) and by 07 §5.2 (vendor invoice) (06 Q-T6) | 07 owns the vendor invoice and its status. 06 owns the match function and the GRN (E-67, E-63). The GRN `match_status` becomes a mirror set from E-68 | 06 §5.7, R-50. 07 §5.2 |
| G-41 | E | Escrow retention (5% for one year, UAE-1): when this map was first cut, 05 Q-T13 said the leader asked 07 to own it while 07 defined no parameter | **Resolved on `main` (05 Q-T13, 2026-12-07): spec 05 owns `escrow.retention_pct`.** 07 keeps the retention accounting and reads the key | 07 §2, §7: reference the key as owned by 05 |
| G-42 | E | Weather ingestion is listed twice: 03 §4.2 (provider adapter) and 04 §10 (weather source) with `heat_log` source "weather feed" | 03 owns the adapter and E-19. 04 `heat_log` consumes E-19 | 04 §10 |
| G-43 | E | Calendars: 01 owns `calendar`. 03 §4.5 has `calendar_set_id` for imported schedule calendars. 06 `LogisticsResource.calendar`. 07 `BankProfile` has a holiday calendar key | 01 gives `calendar.kind` (`project`, `schedule`, `banking`, `booking`). Others reference a `calendar_ref` | 01 §6.6. 03 §4.5. 06 §4.3. 07 §4.1 |
| G-44 | E | Permission strings differed when this map was first cut. 01 §3.3 had `dsr:review`, `dsr:approve`, `progress_report:publish`, `meeting:publish_minutes`, `meeting_action:*`. 03 uses `dsr:countersign`, `progress_report:certify`, `minutes:*`, `action:*`. 04 uses `wir:release-hold`, `ncr:accept-capa`, `toc:accept`. 05 uses `ipc:certify`. 01 R-34 requires every string to exist in its catalogue | **Resolved on `main` in PR #22:** one catalogue in spec 01 §3.3, enforced by `scripts/check_permission_catalogue.py`; the specs' §3 tables are adopted into it | None |
| G-45 | E | `asset` is defined by 04 (`AST-`, facility asset for COBie) and `PlantAsset` is defined by 06. U-06 puts QR tags on "assets" | Rename 04 `asset` to `facility_asset` with prefix `FAS-`; 06 `PlantAsset` is `plant_asset` (`EQP-`), glossary C-11. Both appear in QR resolution through the entity type | 04 §4.1 (`asset`), §10 (COBie). 03 §4.2: `plant_asset_id` |
| G-46 | E | Landed cost journal owner is open (06 Q-T6). 06 computes components (R-24), 07 owns the journal contract | 06 owns components and E-57. 07 owns the journal, account mapping and VAT on imports | 06 Q-T6. 07 §5.5 |
| G-47 | F | Prefix `SUB-` is used by 02 (submittal) and 05 (subcontract) | Subcontract becomes `SCT-` (glossary C-6) | 05 §4 |
| G-48 | F | Prefix `VI-` is used by 05 (variation instruction) and 07 (vendor invoice) | Vendor invoice becomes `VINV-` | 07 §4.1 |
| G-49 | F | Prefix `RFQ-` is used by 05 (`RFQ-<tender>`) and 06 (`RFQ-<proj>`) | One scheme `RFQ-<scope>-<seq>` (follows G-39) | 05 §4. 06 §4.2 |
| G-50 | F | `DLY-` (05) and `DEL-` (03) both name a delay event | `DEL-` (follows G-37) | 05 §4 |
| G-51 | F | `TRN-` (02, transmittal) clashes with TRN as the tax registration number (06, 07) in search and UI | Transmittal becomes `TMT-`. The pattern is a tenant default and can differ, but the product default changes | 02 §4.2 |

| G-52 | C | "Notice" has no owning entity. 02 `letter` carries a contractual-notice flag and clause (E-15), 03 `DelayEvent.notice_ref`, and 05 holds notice periods and an `EotClaim` notice date. E-15 says the letter "counts as notice served", but no spec defines the record that counts it (glossary C-19) | New entity `contract_notice` owned by 05 (clause, deadline clock, served date, proof, source `letter_id`). 02, 03 and 05 reference it. 05 subscribes to E-15 and creates or updates it | 05 §4: add `contract_notice`, §5.6. 02 §4.1: `letter.contract_notice_id`. 03 §4.3: `notice_ref` becomes `notice_id` |

Gap count: **52** in total: **A 16** (G-01 to G-16), **B 5** (G-17 to G-21), **C 8** (G-22 to G-28 and G-52), **D 7** (G-29 to G-35), **E 11** (G-36 to G-46), **F 5** (G-47 to G-51). Every gap has a resolution.

### 5.1 Spec edits from the thin-event pass (ADR-0013 D6)

Not made in this pass (the specs are not edited by this document):

- **01:** line ~955 has its own E-01 table, unversioned and listing "rejected" as an outcome. Use `.v1`, drop `rejected`, and add `workflow.returned.v1` (E-72). Lines ~951 to 953: the event naming rule and canonical table lack `.v1`.
- **05:** line ~980 cites E-01 and E-07 unversioned. Line ~366 (Certified event: "amounts as `*_minor`") and line ~945 (section 10: "Amounts in events are `*_minor` integers") must say amounts are fetched. Line ~180 (`contract_term` "published as E-41" with values) and line ~765 (E-44) likewise. All event names need `.v1`.
- **07:** line ~229 (a draft starts from `ipc.certified`, "which carries the amounts"), line ~801 (the Q-T item "amounts as `*_minor`") and line ~606 (E-41 consumer row). All event names need `.v1`.
- **03:** line ~594 (`cost_actuals.updated`, `budget.revised` as amount sources: fetch from finance) and every event name.
- **02, 04, 06:** event names need `.v1` (06 cites none today).

## 6. Coverage of the specs' dependency and integration references

Every cross-spec reference in each spec's integrations section (§10) or open-questions dependency list maps to a row of this document.

| Spec | Reference (section) | Maps to |
| --- | --- | --- |
| 01 | §10 Planning and BIM tools (owned by 02 and 03) | E-24, E-09, P-04 |
| 01 | §10 Hardware ingest (device logic is 06) | G-26, section 3.2 (workforce), E-51 |
| 01 | §10 Rules module | E-06, P-12 |
| 01 | §10 Webhooks | G-13, E-01, E-02, E-04 |
| 01 | §10 AI module, import kit, ERP connectors | No cross-spec seam in this map (R5 and R4 adapters, 07 §10 for the ERP journal) |
| 01 | §13 (permission catalogue ownership) | G-44 |
| 02 | §10 Schedule (spec 03) | E-24, P-04 |
| 02 | §10 Procurement (spec 06), PO line status | E-53, E-10, E-11, G-07 |
| 02 | §10 Platform documents module | E-04 |
| 02 | §13.2 item 7 (cross-spec links) | G-04, G-07, G-05 (R-21), E-09 |
| 02 | R-10, R-11, R-21, R-26, R-27 | E-16, E-09, E-10, E-24 |
| 03 | §10 Weather provider | E-19, G-42 |
| 03 | §10 Accounting and ERP (actual cost for EVM) | E-70, E-71, G-15 |
| 03 | §13.2 item 7 (cross-spec dependencies) | G-03, G-04, G-11, G-12, G-44, E-26 |
| 03 | R-11, R-23, R-29 | E-27, P-04, P-01, G-25 |
| 04 | §10 Weather source | E-19, G-42 |
| 04 | §10 Kiosk, QR and biometric touchpoints | G-26, E-35 |
| 04 | §10 Workforce and competency data | P-02, E-50, G-26 |
| 04 | §10 Schedule (spec 03) | P-01, E-28, E-27, G-25 |
| 04 | §10 Document control (spec 02) | P-03, E-09, E-10, E-11 |
| 04 | §10 Commercial (spec 05) | E-32, E-37, E-38, E-39, E-40, G-09, G-24 |
| 04 | §10 Procurement and inventory (spec 06) | E-29, E-62, E-54 (U-29) |
| 04 | §10 IoT and telematics, COBie, EPD, authority submissions | No cross-spec event in this map (R4 data sources). Facility asset naming is G-45 |
| 04 | §13.2 items 2, 3 | G-05, G-26 |
| 05 | §10 Schedule tools (P6 and MSP via spec 03) | E-24, E-20, E-22, E-45 |
| 05 | §10 ERP and accounting (via spec 07) | E-42, E-43, E-44, E-46, E-47, G-10 |
| 05 | §10 DLD and DMT/ADREC reports | E-21, E-22, G-22 |
| 05 | §10 Cross-module rules R-4, R-7, R-14, R-21, R-33 | P-05, E-20, E-27, E-29, E-69, E-05, E-36, G-06, G-23 |
| 05 | §6.5 weather, §6.6 forecast | P-11, G-16, E-65, E-66, E-52, E-53, E-70 |
| 05 | §13 Q-T8, Q-T10, Q-T13 | G-39, G-01, G-41 |
| 06 | §10 Schedule and progress (specs 03, 05) | E-20, E-44, P-09, P-10, G-06 |
| 06 | §10 ERP and accounting | E-52, E-53, E-54, E-56, E-57, E-60, G-02 |
| 06 | §10 Device ownership statement | G-26 |
| 06 | §13 Q-T1, Q-T6, Q-T7, Q-T8 | G-26, G-40, G-46, P-10, E-61, E-62, E-29 |
| 07 | §10 Spec 05 modules (IPC events, contracts, VOs, back-charges) | E-41, E-42, E-43, E-44, E-46, E-64, E-65, E-66, G-10, G-32 |
| 07 | §10 Spec 06 modules (GRN, payroll, plant, customs) | E-52, E-53, E-54, E-56, E-57, E-60, G-02 |
| 07 | §10 Customs | E-56 |
| 07 | §13.4 item 5 (IPC event contract) | E-42, G-01 |
| 07 | §10 Banks, ASP, FTA, CBUAE rates | No cross-spec seam in this map (external systems owned by 07) |

## 7. Leader rulings, follow-ups and open items

Applied from the leader's review of this map:

1. **Module split: accepted.** Spec 05 splits into `boq` and `contracts`, and spec 06 into `workforce` and `supply-chain`. Only the solid (port) subgraph is acyclic. The event edges contain cycles by design.
2. **RFQ (G-39):** one engine owned by `boq` (05, R2), with `purpose` = `tender`, `purchase` or `subcontract`.
3. **Identifiers:** subcontract `SCT-` (G-47), transmittal `TMT-` with `TRN` staying the tax registration number (G-51), facility asset `FAS-` (G-45).
4. **Ownership:** `drawing_pin` is owned by 02 (glossary C-3), `cost_code` by 07 with `wbs_node.cost_code_id` as a foreign key (glossary C-2), and `escrow.retention_pct` by 05 (G-41, resolved).
5. **Permission catalogue (G-44): resolved** in PR #22.
6. **Worker core and touchpoint ingest (G-26): R2**, consistent with ADR-0010 decision D6.

Follow-ups:

- **ADR-0013 (event outbox, in review; ADR-0012 is deployment targets):** event transport as a transactional outbox in Postgres with BullMQ consumers, and thin events (D6). Section 0 follows it. This map's names carry `.v1`.
- **Phase 3:** add the import-cycle check to CI (section 4).
- **Spec edits:** apply the "Spec edits needed" column of section 5 when each spec is next edited. The glossary is being aligned in parallel by another worker.

For the owner's R1 scope sign-off:

- **Back-charge in R1 (G-24).** Recommendation: R1 NCRs on a subcontractor's work close with either the `No back-charge` decision or a recorded estimated cost. The link to a real back-charge record starts in R2 when spec 05 ships.
