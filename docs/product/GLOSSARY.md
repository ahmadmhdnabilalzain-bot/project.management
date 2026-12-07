# Entity glossary

One canonical name and one owning spec per domain concept across module specs 01 to 07, so implementers and the database schema use consistent names. Status: Draft, written from the specs as merged on `main`. The leader decides the proposed resolutions in section 4 and applies the spec edits.

## 1. How to read this file

| Item | Rule |
| --- | --- |
| Canonical term | English name, then the canonical table name in `snake_case`. A `PascalCase` entity in specs 03, 05, 06 or 07 maps mechanically (`DailySiteReport` is `daily_site_report`) and is listed as a synonym |
| Owner | `NN §x.y` is the spec and section whose Domain model defines the entity. One owner per entity. Other specs reference it by id, they do not redefine it |
| Record ID | The identifier format the owner spec defines. `-` means the spec defines none (child rows or system rows). Conflicts with the platform numbering rule are in section 4 |
| Synonyms | Other names for the same concept, with the spec and section where seen |
| Release | R1 to R5 as the owner spec states. Mixed values are written out |
| Conflicts | Row notes such as `see C-3` point to section 4 |
| Counting | The glossary has 227 table rows covering 251 distinct entities. Some rows bundle several entities (for example a header and its lines, or `camp`, `room` and `bed`). The 251 come from 256 entity names in the specs' Domain model tables, of which 5 are defined in two specs (`document`, `document_version`, `drawing_pin`, `wbs_node` and `delay_event`). Two rows are not entities: the common envelope and `rule_pack`, which is not yet defined (C-26) |

Platform numbering rule (spec 01 §4.3): `<TYPE>-<PROJECT_CODE>-<SEQ>`, per project and type, gap-free per transaction and never reused.

## 2. Reserved words

These words are used by several specs with different meanings. Section 4 gives the evidence. Until the specs are aligned, use only the qualified form.

| Bare word | Do not use it alone. Use |
| --- | --- |
| permit | `permit` for an authority permit or NOC (spec 02). `ptw` for a permit to work (spec 04) |
| asset | `facility_asset` for a handover asset (spec 04). `plant_asset` for construction plant (spec 06) |
| handover | `mobilisation` (site handover to the contractor), `toc` (taking-over certificate), `buyer_handover` (unit to buyer) |
| contract | `contract` (construction contract), `sale_agreement` (unit sale), `revenue_contract` (accounting view) |
| unit | `lbs_node` of level unit (a villa or apartment). `uom` for a unit of measure. `sale_unit` for a unit for sale |
| package | `wbs_node` of type package (work package). `rfq` for a request-for-quotation bundle |
| notification | `notification` for in-app or email messages. `incident_authority_notice` for a statutory incident notice |
| activity | `wbs_node` of type activity in R1. `schedule_activity` for the R2 imported schedule row |
| version | `row_version` for the concurrency counter. `document_version` for a file version. `revision` for a controlled drawing. `template_version` for templates and rule packs |
| work item | `my_work_item` for the inbox task (spec 01 §5.2). Never for schedule work |

## 3. Glossary by domain

### 3.1 Platform (spec 01 and cross-cutting)

| Canonical term | Owner | Definition | Record ID | Synonyms (spec, section) | Release |
| --- | --- | --- | --- | --- | --- |
| Tenant (`tenant`) | 01 §4.2 | A subscribing company account that hosts projects | - | Host organisation (02 §4, 05 §4, 06 §4, 07 §4) | R1 |
| Organisation (`organisation`) | 01 §4.2 | A legal company that exists globally and joins projects as a participant | - | Employer organisation (06 §4.1 `employer_org_id`) | R1 |
| Party type (`party_type`, enum) | 01 §3.4.5, §4.2 | The specific appointment of an organisation on a project, for example `pmc` or `nominated_subcontractor`. Each type belongs to one party class (C-35 to C-37). The full list is in `docs/product/PARTIES.md` | - | Party (03 §4.4 `Attendee.party`, `DsrVisitor.party`) | R1 |
| Party class (`party_class`) | 01 §3.4.1 | The permission ceiling a party type inherits. Nine classes: `developer`, `consultant`, `contractor`, `subcontractor`, `supplier`, `verifier`, `financier`, `authority`, `operator` (C-35, C-36) | - | Party type (old use of `consultant`, `contractor`, `subcontractor`) | R1 |
| Participant (`participant`) | 01 §4.2 | One appointment of an organisation on one project, with party type (C-37). An organisation may have several | - | - | R1 |
| User (`user`) | 01 §4.2 | Global login identity, not owned by a tenant | - | - | R1 |
| Membership (`membership`) | 01 §4.2 | Links a user to an organisation | - | - | R1 |
| Project member (`project_member`) | 01 §4.2 | A user's role assignments and ABAC conditions on one project | - | - | R1 |
| Role (`role`) and permission (`permission`) | 01 §4.2 | Role templates and the `resource:action` catalogue entries they grant | - | - | R1 |
| Project (`project`) | 01 §4.2 | A construction project hosted by one tenant | Project code (for example `DXB123`) | - | R1 |
| Location (`lbs_node`) | 01 §4.2 | A place in the plot, zone, building, floor, unit tree | - | LBS (01 §4.3), `location_id` (03, 05, 06, 07), Plot, Zone (05 §4) | R1 |
| Location reference (`location_ref`) | 01 §4.2 | Ties any record to an `lbs_node` and optionally a drawing pin | - | Location (02 §4.3, 04 §4.3) | R1 |
| Work breakdown node (`wbs_node`) | 01 §4.2 | A node of the work structure: project, package, activity | - | WBS, `WbsNode` (03 §4.3), `wbs_id` (06 §4.1), WBS activity (03) | R1 (see C-2) |
| Calendar (`calendar`) | 01 §4.2 | Working days, hours, exceptions and holiday pack for a tenant or project | - | `calendar_set_id` (03 §4.5), bank calendar key (07 §4.1 `BankProfile`) | R1 |
| Workflow template (`workflow_template`) | 01 §4.2 | A versioned approval chain definition for a record type | - | Approval chain (02 §5), certification cycle (05 §5) | R1 |
| Workflow instance (`workflow_instance`) | 01 §4.2 | One running approval for one record, with cycle number | - | Approval (02, 05, 06, 07) | R1 |
| Workflow step (`workflow_step`) | 01 §4.2 | One serial or parallel step of an instance, with assignee and due time | - | Review step (02 `submittal_review.step`) | R1 |
| My Work item (`my_work_item`) | 01 §5.2 | A task shown in a user's inbox, published by a domain module as a `workItem` event | - | Work item (01 §5.2) | R1 |
| Document (`document`) | 01 §4.2, ADR-0007 | A file's logical identity, owned by the documents module | - | - | R1 |
| Document version (`document_version`) | 01 §4.2, ADR-0007 | An immutable version of a document | - | File version, `document_version_id` (02, 03) | R1 |
| Blob (`blob`) | 01 §4.2, ADR-0007 | Content-addressed stored binary (SHA-256) | - | - | R1 |
| Attachment (`attachment_link`) | 01 §4.2 | Polymorphic link from any record to a document version with a role | - | Attachment (all specs), `evidence_ids` (03 §4.3) | R1 |
| Record link (`record_link`) | 01 §4.2 | A two-way link between any two records | - | Cross-link (04 §4.3), links (all specs) | R1 |
| Drawing pin (`drawing_pin`) | 01 §4.2 and 02 §4.1 | A coordinate on a drawing sheet carrying a record, carried across revisions | `PIN-<seq>` (02) | Pin (03, 04, 05) | R1 (see C-3) |
| Notification (`notification`) and preference (`notification_pref`) | 01 §4.2 | A message to a user on a channel, and the user's channel settings | - | Alert (02 §5, 04 §4.1) | R1 in-app and email, R2 push and WhatsApp |
| Form template (`form_template`) and submission (`form_submission`) | 01 §4.2 | A no-code checklist definition and one completed answer | - | Checklist (04 §4.1 `wir.checklist result`) | R1 basic, R2 advanced |
| Signature event (`signature_event`) | 01 §4.2 | A drawn or typed signature bound to a record version hash | - | Signature (02 §5.5, 04 §4.3) | R1 |
| Audit event (`audit_event`) | 01 §4.2 | Append-only record of who did what, on which device and version | - | Audit entry (all specs) | R1 |
| API key (`api_key`) and webhook subscription (`webhook_subscription`) | 01 §4.2 | Per-tenant API credentials and event subscriptions | - | - | R2 |
| Import job (`import_job`) | 01 §4.2 | A data import with mapping and row results | - | Migration (02 §10) | R2 |
| Rule entry (`rule_entry`) | 01 §4.2, ADR-0006 | One effective-dated regulatory parameter with source URL and verified date | - | Rule, rule-pack value (all specs) | R1 |
| Rule pack (`rule_pack`) | Not defined (see C-26) | A versioned, effective-dated set of rule entries for a jurisdiction | - | `rule_pack_version` (06, 07), `rule_version` (03 §4.5), `profile_version` (03) | R1 |
| Common envelope | 01 §4.1 | Columns every business entity carries: `id`, `tenant_id`, `project_id`, `ref`, audit columns, `version`, `deleted_at`, `owner_org_id` | `<TYPE>-<PROJECT_CODE>-<SEQ>` in `ref` | `version` (see C-14) | R1 |

### 3.2 Documents (spec 02)

| Canonical term | Owner | Definition | Record ID | Synonyms (spec, section) | Release |
| --- | --- | --- | --- | --- | --- |
| Authority (`authority`) | 02 §4.1 | A government, utility or private body that issues permits and NOCs, from the rule pack | Rule-pack key (for example `dxb.dm`) | Authority (03 `DsrHindrance.category`), Master developer (private authority) | R1 |
| Authority service (`authority_service`) | 02 §4.1 | One service of an authority, with validity and duration only where sourced | `dxb.dm.building_permit` | - | R1 |
| Permit template (`permit_template`) | 02 §4.1 | An ordered gate list with prerequisites and document checklist | - | Stage-gate template (02 §2) | R1 |
| Authority permit (`permit`) | 02 §4.1 | One application to one authority and its outcome | `PRM-<project>-<seq>` | NOC, permit, authority approval (02, 03, 05) | R1 (see C-4) |
| Permit gate (`permit_gate`) | 02 §4.1 | One stage of the permit plan, with a work-start hold flag | - | Stage gate | R1 |
| Permit submission (`permit_submission`) | 02 §4.1 | One submission or resubmission cycle to an authority | `PRM-…-C<cycle>` | Resubmission cycle | R1 |
| Permit fee (`permit_fee`) | 02 §4.1 | A government fee with receipt, paid by an organisation | - | Government fee receipt | R1 |
| Permit alert rule (`permit_alert_rule`) | 02 §4.1 | Expiry alert offsets, recipients and escalation | - | - | R1 |
| Numbering scheme (`numbering_scheme`) | 02 §4.1 | Per-project pattern and sequence scope for a record type | - | Numbering convention (01 §4.3) | R1 |
| Drawing (`drawing`) | 02 §4.1 | A register row: one controlled sheet with a project-unique number | `<PROJ>-<ORG>-<DISC>-<TYPE>-<SEQ>` (default) | Sheet (01 §4.2 `drawing_pin`), drawing number | R1 |
| Drawing revision (`drawing_revision`) | 02 §4.1 | An append-only revision of a drawing with status container | `<drawing>-<REV>` | Revision, issue (02), `drawing revision` (04 `wir`) | R1 |
| Markup layer (`markup_layer`) | 02 §4.1 | Redline annotations stored separately from the original file | - | Redline | R1 |
| Transmittal (`transmittal`) | 02 §4.1 | An immutable list of document versions sent to recipients | `TMT-<project>-<seq>` (was `TRN-`, see C-34) | Distribution (03 `MomDistribution`), see C-22 | R1 |
| Transmittal item (`transmittal_item`) | 02 §4.1 | One record or document version in a transmittal | - | - | R1 |
| Transmittal receipt (`transmittal_receipt`) | 02 §4.1 | Per-recipient sent, delivered, viewed and acknowledged timestamps | - | Acknowledgement (03 `MomDistribution.acknowledged_at`) | R1 |
| External link (`external_link`) | 02 §4.1 | A secure, expiring, revocable download link for a recipient with no account | - | Secure transmittal link (01 §3.6, 03 §4.4) | R1 |
| Submittal (`submittal`) | 02 §4.1 | A MAS, shop drawing, method statement or RAMS under review | `SUB-<project>-<kind>-<seq>` | MAS, shop drawing, MS, RAMS, material submittal (04, 06) | R1 (see C-6) |
| Submittal revision (`submittal_revision`) | 02 §4.1 | One submission of a submittal with its documents | `…-R<n>` | Resubmission | R1 |
| Submittal review (`submittal_review`) | 02 §4.1 | One reviewer's code A, B, C or D at one step | - | Review code | R1 |
| RFI (`rfi`) | 02 §4.1 | A technical query with an SLA clock and critical-path flag | `RFI-<project>-<seq>` | Request for information | R1 |
| RFI response (`rfi_response`) | 02 §4.1 | An answer to an RFI | - | - | R1 |
| Instruction (`instruction`) | 02 §4.1 | An Engineer's or Architect's Instruction with cost and time effect flags | `EI-<project>-<seq>`, `AI-<project>-<seq>` | EI, AI, `VariationInstruction.instruction ref` (05 §4), see C-20 | R1 |
| Site memo (`site_memo`) | 02 §4.1 | An informal site communication | `MEMO-<project>-<seq>` | - | R1 |
| Letter (`letter`) | 02 §4.1 | A formal, optionally contractual, bilingual letter | `LTR-<project>-<org>-<seq>` | Contractual notice, see C-19 | R1 |
| QR token (`qr_token`) | 02 §4.1 | An opaque token that resolves to a drawing revision's current status | - | QR code (ADR-0007, 06 `PlantAsset`) | R1 |
| BIM link (`bim_link`) | 02 §4.1 | A link to an IFC, Revit or Navisworks model location | - | Model link | R1 (links), R3 (embedded viewer) |
| Clash issue (`clash_issue`) | 02 §4.1 | A clash between two model elements, tracked to closure | `CLH-<project>-<seq>` | Clash | R3 |

### 3.3 Planning, progress and meetings (spec 03)

| Canonical term | Owner | Definition | Record ID | Synonyms (spec, section) | Release |
| --- | --- | --- | --- | --- | --- |
| Daily site report (`daily_site_report`) | 03 §4.2 | One organisation's report for one site day | `DSR-<project>-<yyyymmdd>-<org-code>` | `DailySiteReport`, DSR | R1 |
| Weather observation (`weather_observation`) | 03 §4.2 | An official weather reading used by a DSR | - | `WeatherObservation`, heat log source (04 §4.1) | R1 |
| DSR manpower line (`dsr_manpower_line`) | 03 §4.2 | Headcount by trade and location for a report | - | `DsrManpowerLine` | R1 |
| DSR equipment line (`dsr_equipment_line`) | 03 §4.2 | Equipment on site with working, idle or breakdown hours | - | `DsrEquipmentLine`, `asset_id` (see C-11) | R1 |
| DSR work line (`dsr_work_line`) | 03 §4.2 | Work done at a location against an activity | - | `DsrWorkLine` | R1 |
| DSR hindrance (`dsr_hindrance`) | 03 §4.2 | A site hindrance that raises or joins a delay event | - | `DsrHindrance` | R1 |
| DSR visitor (`dsr_visitor`) | 03 §4.2 | A visitor, including consultant and developer visits | - | `DsrVisitor`, visitor pass (06 `GatePass`) | R1 |
| Photo capture (`photo_capture`) | 03 §4.2 | Evidence metadata on a photo document version | - | `PhotoCapture`, progress photo | R1 photo, R2 360 and drone |
| DSR amendment (`dsr_amendment`) | 03 §4.2 | An append-only amendment of a locked DSR | - | `DsrAmendment` | R1 |
| Progress method config (`progress_method_config`) | 03 §4.3 | How progress is measured for a leaf node | - | `ProgressMethodConfig` | R1 |
| Progress entry (`progress_entry`) | 03 §4.3 | A claimed progress value for a node and date | - | `ProgressEntry` | R1 |
| Progress verification (`progress_verification`) | 03 §4.3 | A reviewer's certified value for an entry | - | `ProgressVerification`, certified progress | R1 |
| Planned progress curve (`planned_progress_curve`) | 03 §4.3 | Planned cumulative percent by period for a node | - | `PlannedProgressCurve` | R1 |
| Milestone (`milestone`) | 03 §4.3 | A contractual, payment or escrow milestone with planned, forecast and actual dates | - | `Milestone`, escrow stage (05 §4) | R1 |
| Look-ahead item (`look_ahead_item`) | 03 §4.3 | One activity in a 2, 4 or 6 week look-ahead window | - | `LookAheadItem` | R1 manual, R2 generated |
| Delay event (`delay_event`) | 03 §4.3 | A delay with cause, dates, impact and evidence chain | `DEL-<project>-<seq>` | `DelayEvent` (03), `DelayEvent` `DLY-` (05 §4), see C-1 | R1 (evidence chain R2) |
| Report profile (`report_profile`) | 03 §4.3 | A versioned authority or generic progress-report format | - | `ReportProfile`, report format | R1 |
| Progress report (`progress_report`) | 03 §4.3 | A live or issued, hashed snapshot of site progress | `PRG-<project>-<profile-key>-<yyyymm>-<seq>` | `ProgressReport`, `PROGRESS_CERTIFICATE` (05 §4 diagram), see C-16 | R1 |
| Meeting series (`meeting_series`) | 03 §4.4 | A recurring meeting definition with agenda template | - | `MeetingSeries` | R1 |
| Meeting (`meeting`) | 03 §4.4 | One occurrence of a series | `MOM-<project>-<series-code>-<seq>` | `Meeting`, MoM | R1 |
| Agenda template (`agenda_template`) | 03 §4.4 | Agenda sections with named permission-aware queries | - | `AgendaTemplate` | R1 |
| Agenda item (`agenda_item`) | 03 §4.4 | One item on a meeting agenda | - | `AgendaItem` | R1 |
| Attendee (`attendee`) | 03 §4.4 | An internal user or external guest at a meeting | - | `Attendee` | R1 |
| Minutes version (`minutes_version`) | 03 §4.4 | An immutable issued version of the minutes | - | `MinutesVersion`, MoM | R1 |
| Decision (`decision`) | 03 §4.4 | A decision with an optional contractual flag | - | `Decision` | R1 |
| Action item (`action_item`) | 03 §4.4 | An action with one number for its whole life across meetings | `ACT-<project>-<seq>` | `ActionItem`, meeting action | R1 |
| Action update (`action_update`) | 03 §4.4 | A status or due-date change on an action | - | `ActionUpdate` | R1 |
| MoM distribution (`mom_distribution`) | 03 §4.4 | Who received which minutes version and acknowledged it | - | `MomDistribution`, see C-22 | R1 |
| Minutes comment (`minutes_comment`) | 03 §4.4 | A comment on a minutes version with a resolution | - | `MinutesComment` | R1 |
| Schedule (`schedule`) | 03 §4.5 | The live project schedule with many versions | - | `Schedule`, programme | R2 |
| Schedule version (`schedule_version`) | 03 §4.5 | A baseline, recovery or update version, locked when baselined | - | `ScheduleVersion`, `Baseline` (03 §4.1) | R2 |
| Schedule activity (`schedule_activity`) | 03 §4.5 | A P6 or MSP activity row with dates, float and a WBS node | - | `Activity`, `activity_id` (see C-12) | R2 |
| Relationship (`relationship`) | 03 §4.5 | A logic link between two activities: FS, SS, FF, SF | - | `Relationship` | R2 |
| Resource assignment (`resource_assignment`) | 03 §4.5 | Labour, equipment, material or subcontract budget on an activity | - | `ResourceAssignment` | R2 |
| EVM snapshot (`evm_snapshot`) | 03 §4.5 | PV, EV, AC and derived values for a node and period | - | `EvmSnapshot`, S-curve data | R2 |
| Look-ahead plan (`look_ahead_plan`) | 03 §4.5 | A generated look-ahead window over the schedule | - | `LookAheadPlan` | R2 |
| Constraint (`constraint`) | 03 §4.5 | A blocker on a look-ahead item: drawing, NOC, material | - | `Constraint` | R2 |

### 3.4 Quality, HSE and handover (spec 04)

| Canonical term | Owner | Definition | Record ID | Synonyms (spec, section) | Release |
| --- | --- | --- | --- | --- | --- |
| ITP template (`itp_template`) | 04 §4.1 | A reusable inspection and test plan for a trade | `ITPT-<org>-<seq>` | - | R1 |
| ITP (`itp`) | 04 §4.1 | An inspection and test plan instance for a package or activity | `ITP-<project>-<seq>` | Inspection and test plan | R1 |
| ITP point (`itp_point`) | 04 §4.1 | A Hold, Witness or Surveillance point | - | Hold point | R1 |
| Work inspection request (`wir`) | 04 §4.1 | A request to inspect completed work | `WIR-<project>-<seq>`, `-R1` resubmission | WIR | R1 |
| Material inspection request (`mir`) | 04 §4.1 | A request to check delivered material against its submittal | `MIR-<project>-<seq>` | MIR | R1 |
| Non-conformance report (`ncr`) | 04 §4.1 | A recorded non-conformance with root cause | `NCR-<project>-<seq>` | NCR | R1 |
| CAPA (`capa`) | 04 §4.1 | Corrective and preventive action on an NCR | `CAPA-<project>-<seq>` | - | R1 |
| Back-charge link (`backcharge_link`) | 04 §4.1 | Link from an NCR to a spec 05 back-charge | - | Contra-charge (05 §2) | R2 |
| Lab test (`lab_test`) | 04 §4.1 | A material or soil test with result and pass or fail | `LAB-<project>-<seq>` | Test | R1 |
| Cube set (`cube_set`) | 04 §4.1 | A set of concrete cubes with results by age | `CUBE-<project>-<seq>` | Cube register | R1 |
| Mill test certificate (`mtc`) | 04 §4.1 | A steel heat or lot certificate linked to a MIR | `MTC-<project>-<seq>` | MTC | R1 |
| Permit to work (`ptw`) | 04 §4.1 | A digital permit to start hazardous work | `PTW-<project>-<type>-<seq>` | PTW, permit (06 §4.1, §4.3), see C-4 | R1 |
| PTW renewal (`ptw_renewal`) | 04 §4.1 | A daily renewal of a permit to work | - | Renewal | R1 |
| Heat log (`heat_log`) | 04 §4.1 | A heat index or thermal work limit reading with controls | `HEAT-<project>-<date>-<seq>` | TWL log | R1 |
| Midday schedule (`midday_schedule`) | 04 §4.1 | The midday work ban window and planned exemptions | `MDB-<project>-<year>` | Midday break | R1 |
| Midday check (`midday_check`) | 04 §4.1 | A compliance check during the ban window | - | - | R1 |
| Toolbox talk (`tbt`) | 04 §4.1 | A toolbox talk with attendees | `TBT-<project>-<seq>` | TBT | R1 |
| Induction (`induction`) | 04 §4.1 | A worker induction with validity | `IND-<project>-<seq>` | - | R1 |
| Observation (`observation`) | 04 §4.1 | An unsafe act, unsafe condition or good practice | `OBS-<project>-<seq>` | Safety observation, observation (01 U-05) | R1 |
| Incident (`incident`) | 04 §4.1 | An accident, near miss or first aid event | `INC-<project>-<seq>` | Accident | R1 |
| Incident authority notice (`incident_notification`) | 04 §4.1 | A statutory notice of an incident to an authority | - | `incident_notification`, see C-27 | R1 |
| Man-hours (`man_hours`) | 04 §4.1 | Hours worked and headcount by organisation and period for HSE KPIs | `MH-<project>-<period>` | Man-hours (06 `AttendanceDay`) | R1 |
| Green scheme (`green_scheme`), credit (`green_credit`), evidence (`green_evidence`) | 04 §4.1 | A green-building scheme, its credits and evidence | `GCR-<project>-<seq>` | Al Sa'fat, Estidama credit | R4 |
| Waste log (`waste_log`) and manifest (`waste_manifest`) | 04 §4.1 | A waste stream record and its disposal manifest | `WST-<project>-<seq>` | - | R4 |
| Environmental reading (`env_reading`) | 04 §4.1 | A noise, dust or dewatering reading against a limit | `ENV-<project>-<seq>` | - | R4 |
| Embodied carbon line (`embodied_carbon_line`) | 04 §4.1 | Carbon for a delivered material with EPD reference | `EC-<project>-<seq>` | - | R4 |
| T&C system (`tc_system`), checklist (`tc_checklist`), test (`tc_test`) | 04 §4.1 | A system under testing and commissioning, its checklist and tests | `TC-<project>-<system>-<seq>` | Commissioning | R4 |
| Snag list (`snag_list`) and snag (`snag`) | 04 §4.1 | A list of defects and one defect with a pin | `SNAG-<project>-<seq>` | Punch item, snag appointment (05 §4) | R1 |
| Taking-over certificate (`toc`) | 04 §4.1 | A certificate of taking over, starting the DLP | `TOC-<project>-<seq>` | TOC, handover (see C-24) | R4 |
| Close-out item (`closeout_item`) | 04 §4.1 | An O&M, as-built, spares or training deliverable | `CLO-<project>-<seq>` | - | R4 |
| Facility asset (`asset`) | 04 §4.1 | A tagged installed asset recorded for handover to the project owner, with COBie fields | `FAS-<project>-<seq>` (was `AST-`) | Asset, `PlantAsset` (06) is different, see C-11 | R4 |
| Warranty (`warranty`) | 04 §4.1 | A statutory or supplier warranty on an asset or element | `WAR-<project>-<seq>` | Decennial liability register | R4 |
| DLP ticket (`dlp_ticket`) | 04 §4.1 | A defect notification during the defects liability period | `DLP-<project>-<seq>` | Helpdesk ticket | R4 |
| Defects liability certificate (`dlc`) | 04 §4.1 | The certificate that closes the DLP | `DLC-<project>-<seq>` | DLC | R4 |

### 3.5 Commercial and contracts (spec 05)

| Canonical term | Owner | Definition | Record ID | Synonyms (spec, section) | Release |
| --- | --- | --- | --- | --- | --- |
| Feasibility model (`feasibility_model`) | 05 §4 | A developer pro-forma with ROI, IRR and NPV | `FSB-<tenant>-<seq>` | `FeasibilityModel` | R4 |
| Tender (`tender`) | 05 §4 | A bid with closing date, bond requirement and outcome | `TND-<tenant>-<seq>` | `Tender` | R2 |
| BOQ import (`boq_import`) and BOQ item (`boq_item`) | 05 §4 | An imported bill of quantities and its items | `BOQ-<tender or contract>-<item no.>` | `BoqImport`, `BoqItem`, `BOQ_ITEM` (05 diagram) | R2 |
| Rate build-up (`rate_build_up`) and component (`rate_component`) | 05 §4 | First-principles unit rate and its labour, material, plant or subcontract parts | `RBU-<boqitem>` | `RateBuildUp`, `RateComponent` | R2 |
| RFQ (`rfq`), invite (`rfq_invite`), quotation (`quotation`) | 05 §4 (`boq` module, leader ruling C-5) | One request-for-quotation engine with `purpose` = tender, purchase or subcontract, its invitees and the vendors' quotations. Spec 06 consumes it and supplies vendor rules | `RFQ-<scope>-<seq>` (scope is the tender or project code), `QT-<seq>` (06 §4.2) | `RfqPackage`, `RfqInvite`, `Quote` (05 §4), `RFQ`, `Quotation` (06 §4.2), see C-5 | R2 (06 use in R3) |
| Tender markup (`tender_markup`) | 05 §4 | Preliminaries, overhead, contingency, financing and profit versions | `MKP-<tender>-<ver>` | `TenderMarkup` | R2 |
| Bid decision (`bid_decision`) | 05 §4 | Bid or no-bid scores and decision | `BID-<tender>` | `BidDecision` | R2 |
| Mobilisation (`mobilisation`) | 05 §4 | Site handover to the contractor and temporary facilities set-up | `MOB-<project>` | `Mobilisation`, site handover (see C-24) | R2 |
| Contract (`contract`) | 05 §4 | A construction contract with value, dates and notice periods | `CTR-<project>-<seq>` | `Contract`, FIDIC contract, `RevenueContract` is different (see C-25) | R2 |
| Contract term (`contract_term`) | 05 §4 | One contract parameter with clause reference and effective date | `CTM-<contract>-<key>` | `ContractTerm` | R2 |
| Interim payment certificate (`ipc`) | 05 §4 | A monthly valuation certified by the consultant and developer | `IPC-<contract>-<nn>` | `Ipc`, valuation, payment certificate | R2 |
| IPC line (`ipc_line`) | 05 §4 | One BOQ-based line of an IPC | `IPC-<contract>-<nn>-<line>` | `IpcLine` | R2 |
| Materials on site entry (`mos_entry`) | 05 §4 | A material on site valued for an IPC | `MOS-<contract>-<seq>` | `MosEntry`, MOS | R2 |
| Advance payment (`advance_payment`) | 05 §4 | An advance with recovery method and guarantee link | `ADV-<contract>` | `AdvancePayment` | R2 |
| Retention ledger (`retention_ledger`) | 05 §4 | Retention held, cap and releases | `RET-<contract>` | `RetentionLedger` | R2 |
| Subcontract (`subcontract`) | 05 §4 | An agreement with a subcontractor, lump sum, re-measured or labour-only | `SCT-<contract>-<seq>` (was `SUB-`) | `Subcontract`, subcontract package, see C-6 | R2 |
| Subcontract payment certificate (`sub_payment`) | 05 §4 | A subcontractor's payment certificate, with pay-when-paid state | `SPC-<subcontract>-<nn>` | `SubPayment`, SPC, subcontract certificate (07 §4.2) | R2 |
| Back-charge (`back_charge`) | 05 §4 | A cost charged to a subcontractor with evidence | `BC-<project>-<seq>` | `BackCharge`, contra-charge | R2 |
| Potential variation (`potential_variation`) | 05 §4 | An early-warning of a possible change | `PV-<contract>-<seq>` | `PotentialVariation`, see C-8 | R2 |
| Variation instruction (`variation_instruction`) | 05 §4 | An instruction that orders a variation | `VI-<contract>-<seq>` | `VariationInstruction`, see C-7, C-20 | R2 |
| Variation order (`variation_order`) | 05 §4 | A priced, agreed variation | `VO-<contract>-<seq>` | `VariationOrder`, VO | R2 |
| EOT claim (`eot_claim`) | 05 §4 | A time and cost claim supported by delay events | `EOT-<contract>-<seq>` | `EotClaim` | R2 |
| Bond (`bond`) | 05 §4 | A tender, performance, advance or retention bond | `BND-<contract>-<seq>` | `Bond`, bank guarantee (06 §4.2 `TradeFinanceInstrument`) | R2 |
| Insurance policy (`insurance_policy`) and claim (`insurance_claim`) | 05 §4 | A project insurance policy and a claim under it | `POL-<project>-<seq>`, `ICL-<policy>-<seq>` | `InsurancePolicy`, `InsuranceClaim` | R2 |
| Risk (`risk`) | 05 §4 | A register risk with score, owner and contingency | `RSK-<project>-<seq>` | `Risk` | R2 |
| Dispute matter (`dispute_matter`) | 05 §4 | A claim or dispute with forum, stage and legal hold | `DSP-<project>-<seq>` | `DisputeMatter` | R4 |
| Escrow account (`escrow_account`) and drawdown (`escrow_drawdown`) | 05 §4 | A developer escrow account and a certified release | `ESC-<project>`, `ESD-<project>-<seq>` | `EscrowAccount`, `EscrowDrawdown` | R4 |
| Sale unit (`sale_unit`) and sale agreement (`sale_agreement`) | 05 §4 | A unit for sale and its sale and purchase agreement | `SPA-<project>-<unit>` | `SaleUnit`, `SalesContract`, SPA, see C-25 | R4 |
| Buyer instalment (`buyer_instalment`) | 05 §4 | A scheduled buyer payment tied to a date or milestone | `INS-<spa>-<nn>` | `BuyerInstalment` | R4 |
| Buyer handover (`buyer_handover`) | 05 §4 | Handover of a unit to its buyer | `HND-<spa>` | `BuyerHandover`, see C-24 | R4 |
| JV venture (`jv_venture`) and share (`jv_share`) | 05 §4 | A joint venture and partner shares | `JV-<tenant>-<seq>` | `JvVenture`, `JvShare` | R4 |
| Cash-flow forecast (`cashflow_forecast`) | 05 §4 | Monthly inflows and outflows by scenario and version | `CFF-<scope>-<ver>` | `CashflowForecast`, `CostForecast` is different (see C-8) | R2 |

### 3.6 Resources and supply chain (spec 06)

| Canonical term | Owner | Definition | Record ID | Synonyms (spec, section) | Release |
| --- | --- | --- | --- | --- | --- |
| Worker (`worker`) | 06 §4.1 | A labourer or staff personnel record, not a user | `WRK-<employer>-<seq>` | `Worker`, `WORKER_RECORD` (04 §4.2), personnel record (01 §4.4) | R3 |
| Worker document (`worker_document`) | 06 §4.1 | A passport, visa, Emirates ID or card with expiry | `WDOC-<seq>` | `WorkerDocument` | R3 |
| Worker certificate (`worker_certificate`) | 06 §4.1 | A skill certificate such as rigger or crane operator | `WCERT-<seq>` | `WorkerCertificate`, skill certification | R3 |
| Competency requirement (`competency_requirement`) | 06 §4.1 | Certificates required for a permit type, task or equipment class | `CREQ-<seq>` | `CompetencyRequirement`, competency matrix (04) | R3 (permit check R2, U-21) |
| Attendance device (`attendance_device`) | 06 §4.1 | A biometric, face, turnstile or kiosk device | `DEV-<proj>-<seq>` | `AttendanceDevice` | R3 |
| Deployment (`deployment`) | 06 §4.1 | A worker's assignment to a project, crew and trade | `DEP-<proj>-<seq>` | `Deployment` | R3 |
| Attendance event (`attendance_event`) | 06 §4.1 | An append-only in or out event from a device | UUID | `AttendanceEvent` | R3 |
| Attendance day (`attendance_day`) | 06 §4.1 | A worker's computed day: first in, last out, worked minutes | `ATT-<proj>-<date>-<worker>` | `AttendanceDay`, man-hours | R3 |
| Time allocation (`time_allocation`) | 06 §4.1 | Minutes of a day allocated to a WBS node or variation | `TA-<seq>` | `TimeAllocation` | R3 |
| Productivity norm (`productivity_norm`) | 06 §4.1 | Standard output per man-hour for an activity | `NORM-<seq>` | `ProductivityNorm` | R3 |
| Payroll run (`payroll_run`) and line (`payroll_line`) | 06 §4.1 | A payroll period run and one worker's pay lines | `PAY-<org>-<YYYYMM>-<seq>`, `PL-<seq>` | `PayrollRun`, `PayrollLine`, WPS SIF | R3 |
| Leave record (`leave_record`) | 06 §4.1 | A leave period with paid fraction | `LV-<seq>` | `LeaveRecord` | R3 |
| End-of-service calculation (`end_of_service_calc`) | 06 §4.1 | A gratuity calculation at exit | `EOSB-<seq>` | `EndOfServiceCalc`, gratuity | R3 |
| Camp (`camp`), building (`camp_building`), room (`room`), bed (`bed`) | 06 §4.1 | Worker accommodation hierarchy | `CAMP-<seq>`, `BED-<camp>-<seq>` | `Camp`, `CampBuilding`, `Room`, `Bed` | R3 |
| Bed allocation (`bed_allocation`) | 06 §4.1 | A worker's bed for a period | `BA-<seq>` | `BedAllocation` | R3 |
| Bus route (`bus_route`) and manifest (`manifest`) | 06 §4.1 | A transport route and its daily passenger manifest | `BUS-<proj>-<date>-<route>` | `BusRoute`, `Manifest` | R3 |
| Mess deduction (`mess_deduction`) | 06 §4.1 | A consented food deduction from pay | `MD-<seq>` | `MessDeduction` | R3 |
| Vendor (`vendor`) | 06 §4.2 | A tenant's supplier or subcontractor procurement profile | `VND-<seq>` | `Vendor`, supplier (01 §4.2), subcontractor (05), see C-13 | R3 |
| Vendor evaluation (`vendor_evaluation`) | 06 §4.2 | A prequalification or periodic score | `VEV-<seq>` | `VendorEvaluation`, scorecard (U-27) | R3 |
| Material requisition (`material_requisition`) and line (`mr_line`) | 06 §4.2 | A request for materials against BOQ lines | `MR-<proj>-<seq>`, `MR-<proj>-<seq>-<n>` | `MaterialRequisition`, `MRLine`, MR | R3 |
| Comparative statement (`comparative_statement`) | 06 §4.2 | Technical and commercial ranking with a recommended vendor | `CS-<proj>-<seq>` | `ComparativeStatement`, CS | R3 |
| Purchase order (`purchase_order`) and line (`po_line`) | 06 §4.2 | A PO, revised as `-R<n>`, and its lines | `PO-<proj>-<seq>` | `PurchaseOrder`, `POLine`, PO | R3 |
| Trade finance instrument (`trade_finance_instrument`) | 06 §4.2 | An LC, TT, DP or bank guarantee reference for a PO | `TF-<seq>` | `TradeFinanceInstrument`, `Bond` (05) for guarantees | R3 |
| Shipment (`shipment`) | 06 §4.2 | A consignment with BL or AWB, ETA and customs status | `SHP-<proj>-<seq>` | `Shipment` | R3 |
| Landed cost (`landed_cost`) | 06 §4.2 | Freight, insurance, duty and port charges apportioned to a shipment | `LC-<seq>` | `LandedCost`, see C-10 | R3 |
| Goods received note (`grn`) | 06 §4.2 | Receipt against a PO linked to a MIR | `GRN-<proj>-<seq>` | `GRN` | R3 |
| Material issue note (`min`) | 06 §4.2 | Issue of stock to a crew, subcontractor or activity | `MIN-<proj>-<seq>` | `MIN`, `MIN` in 05 `BackCharge` links | R3 |
| Stock transfer (`stock_transfer`) | 06 §4.2 | A transfer between stores or projects of one tenant | `TRF-<seq>` | `StockTransfer` | R3 |
| Stock ledger (`stock_ledger`) | 06 §4.2 | Append-only stock movements | UUID | `StockLedger` | R3 |
| Wastage reconciliation (`wastage_reconciliation`) | 06 §4.2 | Theoretical versus issued quantity variance | `WR-<proj>-<period>-<item>` | `WastageReconciliation` | R3 |
| Pour request (`pour_request`) | 06 §4.2 | A concrete pour request for an element | `POUR-<proj>-<seq>` | `PourRequest`, pour card (04) | R3 |
| Transit mixer load (`transit_mixer_load`) | 06 §4.2 | One delivered truck load with slump and temperature | `LOAD-<pour>-<n>` | `TransitMixerLoad` | R3 |
| Plant asset (`plant_asset`) | 06 §4.3 | A piece of owned or hired construction plant | `EQP-<seq>` | `PlantAsset`, equipment (03 `DsrEquipmentLine`), see C-11 | R3 |
| Hire agreement (`hire_agreement`) | 06 §4.3 | A rental agreement for plant | `HA-<seq>` | `HireAgreement` | R3 |
| Plant certificate (`plant_certificate`) | 06 §4.3 | A third-party inspection certificate for plant | `PCERT-<seq>` | `PlantCertificate`, crane inspection | R3 |
| Plant log (`plant_log`) | 06 §4.3 | Daily engine hours, fuel and downtime | `PLOG-<seq>` | `PlantLog` | R3 |
| Maintenance job (`maintenance_job`) | 06 §4.3 | A preventive or breakdown job | `MNT-<seq>` | `MaintenanceJob` | R3 |
| Logistics resource (`logistics_resource`) | 06 §4.3 | A crane, hoist, bay or gate that can be booked | `LRES-<proj>-<seq>` | `LogisticsResource` | R2 |
| Booking (`booking`) | 06 §4.3 | A slot request on a logistics resource | `BK-<proj>-<seq>` | `Booking` | R2 |
| Gate pass (`gate_pass`) | 06 §4.3 | A vehicle or visitor pass | `GP-<proj>-<seq>` | `GatePass`, visitor (03 `DsrVisitor`) | R2 |
| Lesson (`lesson`) | 06 §4.3 | A lessons-learned entry across projects | `LL-<seq>` | `Lesson` | R3 |

### 3.7 Finance and tax (spec 07)

| Canonical term | Owner | Definition | Record ID | Synonyms (spec, section) | Release |
| --- | --- | --- | --- | --- | --- |
| Legal entity (`legal_entity`) | 07 §4.1 | A tenant's tax-registered company with its own TRN | `LE-<tenant>-<seq>` | `LegalEntity`, see C-28 | R2 |
| Party tax profile (`party_tax_profile`) | 07 §4.1 | An organisation's TRN and verification state | One per organisation and legal entity | `PartyTaxProfile` | R2 |
| Cost code (`cost_code`) | 07 §4.1 | A cost classification code with class | `CC-<project>-<code>` | `CostCode`, `wbs_node.cost code` (01 §4.2), see C-2 | R2 |
| Budget line (`budget_line`) | 07 §4.1 | A budget amount for a cost code and location | `BL-<project>-<seq>` | `BudgetLine` | R2 |
| Budget revision (`budget_revision`) | 07 §4.1 | An approved change to budget lines | `BR-<project>-<seq>` | `BudgetRevision` | R2 |
| Commitment (`commitment`) | 07 §4.1 | Committed cost derived from a subcontract, PO or approved VO | `CM-<project>-<seq>` | `Commitment`, committed cost | R2 (POs R3) |
| Actual cost (`actual_cost`) | 07 §4.1 | A cost actually incurred, from accruals, GRNs, payroll or imports | `AC-<project>-<seq>` | `ActualCost`, AC in EVM (03 §4.5), see C-8 | R2 |
| Cost forecast (`cost_forecast`) | 07 §4.1 | Cost to complete by cost code and method | `CF-<project>-<seq>` | `CostForecast`, EAC, CTC, see C-8 | R2 |
| Revenue contract (`revenue_contract`) | 07 §4.1 | An IFRS 15 accounting view of a construction contract | `RC-<project>` | `RevenueContract`, see C-25 | R4 |
| Revenue run (`revenue_run`) | 07 §4.1 | A period revenue recognition calculation | `RR-<project>-<yyyymm>` | `RevenueRun` | R4 |
| Tax invoice (`tax_invoice`) | 07 §4.1 | A VAT tax invoice, gap-free per legal entity | `TXI-<LE>-<yyyy>-<seq>` | `TaxInvoice`, e-invoice | R2 |
| Tax credit note (`tax_credit_note`) | 07 §4.1 | A credit note against a tax invoice | `TCN-<LE>-<yyyy>-<seq>` | `TaxCreditNote` | R2 |
| Vendor invoice (`vendor_invoice`) | 07 §4.1 | A supplier or subcontractor invoice with input VAT | `VI-<project>-<seq>` | `VendorInvoice`, supplier invoice, see C-7 | R2 |
| VAT ledger entry (`vat_ledger_entry`) | 07 §4.1 | An output, input or reverse-charge VAT line by period | - | `VatLedgerEntry` | R2 (return worksheet R4) |
| Reverse charge entry (`reverse_charge_entry`) | 07 §4.1 | A reverse-charge VAT entry for imports or foreign services | `RCE-<LE>-<seq>` | `ReverseChargeEntry` | R3 (services R4) |
| Corporate tax tag (`ct_tag`) | 07 §4.1 | A corporate-tax treatment tag on a cost line | - | `CtTag` | R4 |
| Transfer pricing transaction (`tp_transaction`) | 07 §4.1 | A related-party transaction register entry | `TP-<LE>-<yyyy>-<seq>` | `TpTransaction` | R4 |
| FX rate (`fx_rate`) | 07 §4.1 | An exchange rate by type and validity | - | `FxRate` | R2 |
| FX revaluation (`fx_revaluation`) | 07 §4.1 | A period revaluation of monetary items | `FXR-<LE>-<yyyymm>` | `FxRevaluation` | R4 |
| Post-dated cheque (`pdc`) | 07 §4.1 | An issued or received PDC with maturity | `PDC-<project>-<seq>` | `Pdc`, PDC | R2 |
| PDC event (`pdc_event`) | 07 §4.1 | An append-only PDC lifecycle event | - | `PdcEvent` | R2 |
| Bank profile (`bank_profile`) | 07 §4.1 | A bank's clearing lag, cut-off and calendar | Per tenant | `BankProfile` | R2 |
| Journal batch (`journal_batch`) and line (`journal_line`) | 07 §4.1 | A canonical ERP posting batch and its lines | `JB-<LE>-<yyyymm>-<seq>` | `JournalBatch`, `JournalLine` | R2 |
| Account mapping (`account_mapping`) | 07 §4.1 | Internal key to ERP account and tax code | Per connector | `AccountMapping` | R2 |

## 4. Conflicts

Types: **M** same name, different meanings. **N** same concept, different names. **O** two specs claim ownership. **G** referenced but not defined. **F** format or convention. Severity: High blocks schema work, Medium causes rework, Low is a naming tidy-up.

| ID | Type | Severity | Conflict and evidence | Proposed resolution | Spec edits needed |
| --- | --- | --- | --- | --- | --- |
| C-1 | O, N | High | `DelayEvent` is defined in 03 §4.3 (`DEL-<project>-<seq>`, R1) and in 05 §4 (`DLY-<project>-<seq>`, R2). Same concept, two owners, two ID formats | 03 owns `delay_event`, ID `DEL-`. 05 references it from `eot_claim` and does not redefine it | 05: delete the `DelayEvent` row and `DLY-`, point `EotClaim` to 03. 03: add `notice_id` link to a contract notice (C-19) |
| C-2 | O | High | `wbs_node` is in 01 §4.2. `WbsNode` is redefined in 03 §4.3 with extra fields. 01 `wbs_node` also holds a `cost code` while 07 §4.1 owns `CostCode` | 01 owns `wbs_node` (identity, code, name, discipline). 03 owns the progress fields as an extension on the same table or `wbs_progress_config`. 07 owns `cost_code`, and `wbs_node.cost_code_id` is a foreign key | 03 §4.3: rewrite `WbsNode` as "extends 01 `wbs_node`". 01 §4.2: `cost code` becomes `cost_code_id`. 07: link to `wbs_node` |
| C-3 | O | High | `drawing_pin` is defined in 01 §4.2 (sheet document version, x, y) and 02 §4.1 (drawing, fractions of sheet, created on revision, carried flag) with different keys | 02 owns `drawing_pin` and its lifecycle. It anchors to `drawing` (stable across revisions) with `created_on_revision_id`. 01 keeps `location_ref.drawing_pin_id` | 01 §4.2: remove the row, add the foreign key in `location_ref`. 02: none |
| C-4 | M | High | "permit" means an authority permit or NOC (02 §4.1 `permit`) and a permit to work (04 §4.1 `ptw`). 06 §4.1 and §4.3 link to "permits" meaning PTW. 05 §2 "hoarding permits" means authority permits | Always qualify: `permit` is authority permit (`PRM-`), `ptw` is permit to work (`PTW-`). Rename any bare "permit" field | 06 §4.1, §4.3: "permits (spec 04)" becomes "permit to work". 06 `Booking`: "permit" becomes the specific type. 05 BP-2.3.2: "authority permit" |
| C-5 | O, N | High | Request for quotation is defined twice: 05 §4 `RfqPackage`, `RfqInvite`, `Quote` (`RFQ-<tender>-<seq>`) and 06 §4.2 `RFQ`, `Quotation` (`RFQ-<proj>-<seq>`, `QT-<seq>`) | **Leader ruling.** Spec 05's `boq` module owns one RFQ engine: `rfq`, `rfq_invite`, `quotation`, with `purpose` = tender, purchase or subcontract. Spec 06 consumes it and supplies vendor rules. Reason: 05 builds it in R2 (Q-T8), 06 is R3, and the port graph must stay acyclic (integration map G-39). ID `RFQ-<scope>-<seq>` where scope is the tender or project code | 05 §4: rename `RfqPackage` to `rfq`, `Quote` to `quotation`, add `purpose`. 06 §4.2: remove the `RFQ` and `Quotation` rows, reference 05, keep vendor rules and `mr_ids` as links. Update 05 BP-2.2.3 and 06 BP-9.1.2 notes |
| C-6 | M (ID) | High | Prefix `SUB-` is used by 02 §4.1 submittal (`SUB-<project>-<kind>-<seq>`) and 05 §4 subcontract (`SUB-<contract>-<seq>`). Spec 01 §4.3 lists `SUB` as a type code, meaning submittal | **Leader ruling.** Submittal keeps `SUB-`. Subcontract becomes `SCT-<contract>-<seq>`. Payment certificate `SPC-` is unchanged. The integration map moves from `SBC-` to `SCT-` | 05 §4 and every `SUB-` reference in 05, 06 and 07 |
| C-7 | M (ID) | Medium | Prefix `VI-` is used by 05 §4 variation instruction (`VI-<contract>-<seq>`) and 07 §4.1 vendor invoice (`VI-<project>-<seq>`) | Variation instruction keeps `VI-`. Vendor invoice becomes `VINV-<project>-<seq>` | 07 §4.1 |
| C-8 | M | Medium | `PV` means potential variation (05 `PV-`) and planned value (03 §4.5 `pv_fils`). `AC-` is the actual cost ID prefix (07) and AC is actual cost in EVM (03). `CF-` (07 cost forecast) and `CFF-` (05 cash-flow forecast) are easily confused | Reserve PV and AC for EVM. Potential variation becomes `PVR-<contract>-<seq>`. Actual cost keeps `AC-` and EVM AC is defined as the sum of `actual_cost` per `wbs_node`. Cost forecast becomes `CTC-<project>-<seq>` | 05 §4 (`PV-`). 07 §4.1 (`CF-`), plus a note in 03 §4.5 that EVM AC reads from `actual_cost` |
| C-9 | M | Low | "MIN" is the material issue note (06 §4.2 `MIN-`). 05 §4 `BackCharge` links list "MIN", and 03 uses `MOM` for minutes. A reader can take MIN to mean minutes | Keep `MIN` for material issue notes and write "material issue note" in prose. Meeting minutes are always `minutes_version` or `MOM` | 05 §4 `BackCharge` links: write `min (material issue note)` |
| C-10 | M | Low | In 06 §4.2, `LC-` is the landed cost ID and `LC` is a letter of credit type in `TradeFinanceInstrument` | Landed cost becomes `LCOST-<seq>` | 06 §4.2 |
| C-11 | M | High | "asset" means a facility asset for handover (04 §4.1 `asset`, `AST-`) and a construction plant asset (06 §4.3 `PlantAsset`, `EQP-`). 03 §4.2 `DsrEquipmentLine.asset_id` points to plant | **Leader ruling on the prefix.** Two names: `facility_asset` (04, ID `FAS-<project>-<seq>`) and `plant_asset` (06, `EQP-`). Bare `asset` is not used | 04 §4.1: rename `asset` and `AST-`. 03 §4.2: `asset_id` becomes `plant_asset_id`. 04 and 06 ER text and fields that say "asset" |
| C-12 | M | Medium | "activity" means a WBS node of type activity in R1 (03 §4.3, `DsrWorkLine.activity_id`) and the R2 schedule `Activity` (03 §4.5). 03 §4.3 says R2 "links nodes to imported schedule activities" | R1 records reference `wbs_node_id`. R2 adds `schedule_activity.wbs_node_id` and an optional `schedule_activity_id` on records | 03 §4.2, §4.3, §4.5: rename `activity_id` and `activity_ref`. 06 §4.1: `wbs_id` becomes `wbs_node_id`. 02 §4.1: `submittal` activity link becomes `wbs_node_id` |
| C-13 | O, N | High | Organisation identity is split: 01 §4.2 `organisation` holds trade licence, licence expiry and TRN, 06 §4.2 `Vendor` repeats `trade_licence_no`, `licence_expiry`, `licensing_authority`, `vat_trn`, and 07 §4.1 `PartyTaxProfile` holds TRN verification. Supplier and subcontractor are party types in 01 | `organisation` owns licence and TRN. `party_tax_profile` owns TRN verification state. `vendor` is the tenant's procurement profile with `organisation_id` and holds categories, evaluations and bank details only | 06 §4.2: remove duplicated licence and TRN fields from `Vendor`. 07: link `party_tax_profile` to `organisation`. 05 `Subcontract.subcontractor` uses `organisation_id` |
| C-14 | M | Medium | "version" is a concurrency counter (01 §4.1 `version`), a file version (`document_version`), a controlled revision (02 `drawing_revision`), and a template or rule version (03 `profile_version`, 07 `rule_pack_version`, 01 `workflow_template`) | `row_version` for the counter. `document_version` for files. `revision` for drawings and submittals. `template_version` for templates and rule packs | 01 §4.1: rename `version` to `row_version`. Others keep their names, which already fit |
| C-15 | N | Medium | The same trade classification is `trade_code` (03 §4.2 `DsrManpowerLine`), `trade_id` (06 §4.1 `Worker`), "trade/activity" (04 `itp_template`), and "discipline" (01 `wbs_node`, 02 `submittal`) | Two reference lists owned by 01: `discipline` (design, such as architecture, structure, MEP) and `trade` (site trade). All records use `trade_id` or `discipline_id` foreign keys | 01 §4.2: add `trade` and `discipline` reference lists. 03, 04, 06: `trade_code` and text fields become foreign keys |
| C-16 | G | Medium | 05 §4 ER diagram uses `PROGRESS_CERTIFICATE` for escrow drawdowns, but no spec defines it. 03 §4.3 defines `progress_report` with certification and `milestone` with escrow steps | `progress_certificate` is not a new entity. It is a certified `progress_report` or `milestone` with `certified_by`. `escrow_drawdown` references `milestone_id` and `progress_report_id` | 05 §4 diagram and drawdown fields |
| C-17 | N | Low | Settlement of a subcontractor payment is called `SubPayment` and "SPC" (05 §4), and "subcontract certificate" (07 §4.2), "certified subcontract payments" (07 §2) | Canonical `subcontract_payment_certificate`, table `sub_payment`, ID `SPC-` | 07 §4.1, §4.2 wording |
| C-18 | N | Low | Plant categories are `equipment_type` (03 §4.2 `DsrEquipmentLine`) and `category` (06 §4.3 `PlantAsset`) | One `plant_category` enum owned by 06, used by 03 | 03 §4.2, 06 §4.3 |
| C-19 | G | High | "Notice" has no owning entity. 02 `letter` has a contractual notice flag and clause reference, 03 `DelayEvent.notice_ref`, 05 `Contract.notice periods` and `EotClaim.notice date`, `PotentialVariation.early-warning date` | New entity `contract_notice` owned by 05: clause, deadline clock, served date, proof, source `letter_id`. 02, 03 and 05 reference it | 05 §4: add `contract_notice`. 02 §4.1 `letter` gets `contract_notice_id`. 03 `notice_ref` becomes `notice_id` |
| C-20 | N | Low | 02 §4.1 `instruction` (EI and AI) and 05 §4 `VariationInstruction` (`instruction ref`). Related, not the same | `variation_instruction` has a foreign key to `instruction`. A variation instruction exists only for an instruction that has cost or time effect | 05 §4 `VariationInstruction` fields |
| C-21 | F | Medium | Approvals appear as bespoke fields: 05 "certification cycle" on `Ipc`, 06 `PurchaseOrder` multi-level approval, 07 `BudgetRevision.approvals`, 02 `submittal_review`. Spec 01 owns `workflow_*` | All approvals run on 01 `workflow_instance`. Domain tables store the outcome (review code, certified amount) written by the engine, with no parallel approval tables | 05, 06, 07 §4: replace approval fields with `workflow_instance_id` |
| C-22 | N | Medium | Sending and acknowledging documents is modelled twice: 02 `transmittal` and `transmittal_receipt`, and 03 `MomDistribution` with `acknowledged_at` | `mom_distribution` is implemented as a `transmittal` of purpose "for information" with `transmittal_receipt`. 03 keeps the minutes semantics only | 03 §4.4 `MomDistribution`: reference 02 `transmittal` |
| C-23 | F | Medium | Spec 01 §4.3 sets `<TYPE>-<PROJECT_CODE>-<SEQ>`. Spec 06 §4.1 to §4.3 defines 23 bare `<TYPE>-<seq>` IDs (`WDOC`, `WCERT`, `CREQ`, `EOSB`, `LV`, `PL`, `TA`, `NORM`, `BA`, `CAMP`, `MD`, `VND`, `VEV`, `QT`, `TF`, `TRF`, `LC`, `EQP`, `HA`, `PCERT`, `PLOG`, `MNT`, `LL`). 02 §4.1 `PIN-<seq>`. 05 and 07 use `<contract>`, `<tender>`, `<LE>` and `<spa>` scopes | Allow a scope token in place of project code: `<TYPE>-<SCOPE>-<SEQ>`, where scope is tenant, organisation, project, contract or legal entity. Every ID states its scope. Bare `<seq>` IDs are for system tables only | 01 §4.3: define the scope rule. 06 §4.1 to §4.3 and 02 `PIN-`: add a scope token |
| C-24 | M | High | "handover" means site possession by the contractor (05 §4 `Mobilisation`, "site handover certificate"), the taking-over certificate (04 §4.1 `toc`, the module title) and unit handover to a buyer (05 §4 `BuyerHandover`) | Three terms: `mobilisation`, `toc`, `buyer_handover`. Prose says "site possession", "taking over" and "unit handover" | 05 §2 and §4 wording, 04 title and §1 wording |
| C-25 | M | High | "contract" means the construction contract (05 `Contract`, `CTR-`), the unit sale agreement (05 `SalesContract`, `SPA-`) and the accounting contract (07 `RevenueContract`, `RC-`) | `contract` is reserved for the construction contract. `sale_agreement` replaces `SalesContract`. `revenue_contract` stays but is documented as a 1:1 accounting view of `contract` | 05 §4 (`SalesContract`). 07 §4.1 definition of `RevenueContract` |
| C-26 | G | High | 01 §4.2 defines only `rule_entry`, but ADR-0006 and specs use "rule pack" with a version: 06 and 07 `rule_pack_version`, 03 §4.5 `rule_version`, 03 §4.3 `profile_version`, 02 §4.1 `authority` as "rule-pack data" | New entity `rule_pack` (jurisdiction, version, effective range) with `rule_entry` children. Calculated records store `rule_pack_version`. `rule_version` becomes `rule_pack_version` | 01 §4.2: add `rule_pack`. 03 §4.5: rename `rule_version` |
| C-27 | M | Medium | "notification" is the platform message (01 §4.2 `notification`) and the statutory incident notice (04 §4.1 `incident_notification`, with deadline and authority reference) | The statutory one becomes `incident_authority_notice`. `notification` is the platform message only | 04 §4.1 and §4.2 ER |
| C-28 | O | Medium | 07 §4.1 `LegalEntity` (tax-registered, own TRN, several per tenant) overlaps 01 `organisation` (TRN, party types) and 01 `tenant` (one company account) | `legal_entity` is an extension table keyed by `organisation_id` for organisations that belong to the tenant. TRN stays on `organisation` | 07 §4.1 `LegalEntity`. 01 §4.2: add `organisation.tenant_owned` flag |
| C-29 | M | Medium | "unit" means a building unit in the LBS (01 §4.3), a unit of measure (03 `DsrWorkLine.unit`, 05 `BoqItem.unit`, 06 `MRLine.uom`), and a unit for sale (05 `SaleUnit`) | `uom` for measures. `lbs_node` level unit for places. `sale_unit` references `lbs_node_id` | 03 §4.2, 05 §4: `unit` becomes `uom`. 05 `SaleUnit` gets `lbs_node_id` |
| C-30 | M | Low | "location" means an `lbs_node` (01), a venue (03 `Meeting.location`), a geo point (03 `PhotoCapture` GPS) and an address (06 `Camp`) | `location_id` always points to `lbs_node`. Use `venue`, `geo_point` and `address` for the others | 03 §4.4 `Meeting.location`. 06 §4.1 `Camp` |
| C-31 | M | Medium | "package" means a work package (03 `WbsNode.node_type` package), an ITP scope (04 `itp.package`), a submittal group (02 `submittal.package`), an RFQ bundle (05 `RfqPackage`) and a subcontract package (05 BP-2.2.2d) | `package` is a `wbs_node` of type package. The others use `wbs_node_id` or `rfq` | 02 §4.1, 04 §4.1: `package` becomes `wbs_node_id`. 05: `RfqPackage` per C-5 |
| C-32 | F | Medium | Entity naming style differs: 01, 02, 04 use `snake_case`. 03, 05, 06, 07 use `PascalCase`. Plural and singular vary (`WorkerDocument`, `tc_system`). | Canonical table names are singular `snake_case`. `PascalCase` maps mechanically. Specs may keep their style in prose but all ID, table and field names follow this glossary | Style note in `modules/TEMPLATE.md` §4. Rewrite entity names when each spec is next edited |
| C-33 | F | Medium | Money fields differ: `_fils` (03 §4.5 `bac_fils`, `pv_fils`, `budget_cost_fils`), integer fils (05), minor units plus currency (07), `amount` and `unit_price` (06) | One rule: `<name>_minor` integer plus a `currency` code, AED amount stored alongside when foreign. No `_fils` suffix | 03 §4.5. 05 and 06 §4 intro text. 01 §4.1: add the rule to the common envelope |
| C-34 | M (ID) | Medium | `TRN-` is the transmittal ID in 02 §4.1 (`TRN-<project>-<seq>`) but TRN is the tax registration number in 01 §4.2 `organisation`, 06 §4.2 `Vendor.vat_trn` and 07 §4.1 `LegalEntity` and `PartyTaxProfile` | **Leader ruling.** Rename the transmittal prefix to `TMT-<project>-<seq>`. TRN is reserved for the tax registration number | 02 §4.1 `transmittal`, §4.2 numbering defaults, §5.5, §6.4 R-37, and every `TRN-` reference in 02 |
| C-35 | M | High | "consultant", "contractor" and "subcontractor" meant both the party and its ceiling. With 23 party types they now name only the **class**. Specs 02 to 07 key tables and prose on these three ids | The three ids are class ids. Existing rows migrate to the default type of the class (`lead_consultant`, `main_contractor`, `domestic_subcontractor`). Specs keep keying on classes unless a type-specific rule is needed | 02 §3.1, 04 §3.1, 05 §3.1, 06 §3.2, 07 §3.1: say "class" where the ceiling is meant. Add type rows where a type behaves differently |
| C-36 | G | High | "Party class" is not defined. Spec 01 3.4.1 columns were called party types | **Party class** is the ceiling column in 01 §3.4.1: `developer`, `consultant`, `contractor`, `subcontractor`, `supplier`, `verifier`, `financier`, `authority`, `operator`. A type inherits and only narrows it | 01 §3.4.1, §3.4.5 (done in the party-model PR) |
| C-37 | G | High | "Appointment" is used for the engagement of a firm and is not defined. `participant` was one row per organisation | **Appointment** is a `participant` row: one organisation in one role on one project, with `appointed_by_participant_id`. An organisation may hold several. The end of an appointment is a state, not a deletion | 01 §4.2, §5.5 (done). 05 for contract appointments |
| C-38 | G | Medium | "PMC" is used in spec 01 and 05 as a synonym of consultant | **Project Management Consultant (PMC)**: party type `pmc`, class `developer`, ownership tier (L-040): the client's representative with delegated authority. It is not the lead design consultant | 05 §3.1, §5.3 |
| C-39 | G | Medium | "QS" is used for the contractor's quantity surveyor and for the client's independent cost consultant | **Cost consultant / quantity surveyor (PQS)**: party type `cost_consultant`, class `developer`, ownership tier, appointed by the client. The contractor's quantity surveyor is a role in a contractor participant, not a party type | 05 §3.1, §5.3, §8.1 |
| C-40 | N | Medium | "Engineer", "consultant", "resident engineer" and "supervisor" name the lead designer and the site supervisor interchangeably | **Engineer of Record (EoR)**: party type `lead_consultant`. **Supervision consultant**: party type `supervision_consultant`, often the same organisation with a second participant row. The contract role `engineer` is a `contract_party` role | 02 §3.1, 04 §3.1, 05 §5.3 |
| C-41 | G | Medium | "Subcontractor" covers nominated and domestic subcontractors, which have different appointment and visibility rules | **Nominated subcontractor (NSC)**: chosen by the client, contracted by the main contractor, party type `nominated_subcontractor`. **Domestic subcontractor**: hired by the main contractor, party type `domestic_subcontractor`. Both are class `subcontractor` | 05 §5.4, 06 §3.2 |
| C-42 | G | Medium | "Lab", "TPI" and "commissioning agent" are used in specs 04 and 06 with no party model | **Verifier** class: `testing_lab`, `tpi_agency` (Third-Party Inspection agency), `commissioning_agent` (CxA, independent). Labs and TPI log in (R2) and upload only for assigned requests | 04 §5.4, §6.2, 06 §5.9 |
| C-43 | M | Medium | "Escrow" means the account (05 `escrow_account`) and the bank that holds it | **Escrow trustee** is the bank: party type `escrow_bank`, class `financier`. The account stays `escrow_account` (05). The bank is record-only in R1 | 05 §5.10, §5.11 |
| C-44 | G | Medium | "Authority" is used for any regulator, with no participant model | **Authority**: party type `authority` with `authority_kind`, one organisation per authority (DM, DMT, Trakhees, DCD, ADCD, DEWA, ADDC, Etisalat, du). Record-only: the main contractor uploads its records (L-040) | 02 §5.1, §6.1 |
| C-45 | G | Medium | "Record-only" access has no name | **Record-only party**: a participant with `access_mode = record_only`. It has no logins. The project team tracks its permits, certificates and decisions on its behalf | 01 §3.6 (done). 02, 04, 05 |
| C-46 | G | High | "Contract party" and "contract role" are undefined. Spec 05 `contract` has employer and contractor fields only | **Contract party**: a `contract_party` row. A contract has exactly two contracting participants and zero or more roles (`engineer`, `pmc`, `pqs`, `administrator`). Commercial records carry `contract_id` and are class `CON` (ADR-0005 Amendment 4) | 05 §4 entities. 07 §4.1 |
| C-47 | G | Medium | "Tier" (ownership, consultancy, execution, verification) appears in the owner's permission hierarchy and nowhere in the specs | **Tier** is a derived attribute of the party type, used for dashboards and reports. It grants no permission | 01 §3.4.5 (done). Dashboards design |
| C-48 | G | Medium | "Delegated authority" of the PMC and PQS has no record | **Delegation record**: `delegation_ref` and `approval_limit_minor` on the `pmc` and `pqs` roles, in the CON table `contract_party_authority` (not in `contract_party`, which holds no amounts). The client keeps final approval where the contract says so | 01 §4.2 (done). 05 §5.3 |
| C-49 | G | High | Records that hold time and money (delay claims, EoT claims, variations, labour costs) are one row, so one visibility rule cannot serve both the consultant (time) and the contract parties (money) | **Split pattern**: a WSH row for time and impact with no amounts and a CON row for the cost, written in one transaction (ADR-0005 Amendment 4, L-039) | 03 `delay_event`. 04 NCR cost. 05 EoT, variation, back-charge. 06 labour costs |
| C-50 | G | Medium | "Master developer" (the developer of a master community who issues plot rules and an NOC to each plot developer) has no party model | **Master developer**: party type `master_developer`, class `authority`, record-only. The plot developer's team or the main contractor uploads its NOCs and design approvals. Dubai project registration asks for a main developer NOC where applicable (DLD Register Project, read in `docs/product/research/uae-project-lifecycle.md`) | 02 NOC section. 05 |
| C-51 | G | Medium | "Contract form" (FIDIC Red, Yellow, Silver/EPC, bespoke) is not recorded, so nothing says who acts as the Engineer or whom the designer answers to | **Contract form**: an attribute of the main contract (`fidic_red`, `fidic_yellow`, `fidic_silver_epc`, `bespoke`), owned by spec 05. Attribute only for now. Edition (1999 or 2017) is UNVERIFIED | 05 §4 `contract` |
| C-52 | G | Medium | "Insurer", "broker" and "bonding bank" appear in bond and insurance records (spec 05) with no party | **Insurer or broker** (`insurer_broker`) and **bonding bank** (`bonding_bank`): record-only parties of class `financier`. The project team uploads the policy and bond documents to `insurance_policy` and `bond` | 05 §4 `bond`, `insurance_policy` |

Conflict count: 52 rows (C-35 to C-52 come from the party model, `docs/product/PARTIES.md`). Rows by type (a row can carry two types): ownership 6 (C-1, C-2, C-3, C-5, C-13, C-28), same name with different meanings 16, same concept under different names 8, referenced but not defined 3 (C-16, C-19, C-26), format or convention 4 (C-21, C-23, C-32, C-33). Rows typed `M (ID)` are prefix collisions.

Leader rulings recorded 2026-12-07: C-5, C-6, C-11, C-34; all other resolutions are proposals applied in the spec-edit pass.

## 5. Open points for the leader

1. Resolutions marked High (C-1 to C-6, C-11, C-13, C-19, C-24, C-25, C-26) block the schema work in Phase 3 and need a decision before any migration is written.
2. C-5 is ruled: spec 05 owns the RFQ engine in R2 and spec 06 consumes it in R3. No release moves.
3. C-19 adds an entity (`contract_notice`) and C-26 adds an entity (`rule_pack`). Both are gaps, not renames.
4. The other worker is editing permission tables across the specs. Edits listed here touch Domain model sections, so merge order matters.
