# 04. Quality, HSE and handover

- **Spec owner:** worker session (Sonnet)
- **Blueprint coverage:** sections §6 (QA/QC), §7 (HSE), §13 (Sustainability and green building), §15 (Testing, commissioning, handover and DLP) of `docs/product/source/uae-construction-pm-module-blueprint.md`
- **Upgrades covered:** U-11, U-21, U-22, U-28, U-29 (`docs/product/UPGRADES.md`). Platform upgrades U-01 to U-07, U-14 and U-17 are consumed, not redefined.
- **Ledger:** L-016, L-023 (also relies on L-026 for access control and L-012 for standards)
- **Status:** Draft

## 1. Purpose and outcomes

This module group turns the paper trail of quality, safety and handover into
enforced workflows shared by all four parties (L-023). The consultant inspects
and approves inside the product; the developer watches the same live data; the
contractor and subcontractors execute and close their own items.

| Party | Measurable outcome |
| --- | --- |
| Developer / client | Sees open hold points, open NCRs by age, HSE KPIs and snag counts per building without asking for a report. Accepts handover with one traceable close-out pack. |
| Consultant / PMC | Receives every inspection request with checklist, drawing revision and location. Inspection turnaround is measured against SLA. No work passes a hold point without the consultant's recorded sign-off. |
| Main contractor | Inspection cycle (request to result) falls because requests are complete and routed correctly. Zero work proceeds past a hold point unrecorded. Permits are checked against competency data before issue. Statutory notifications are never missed. |
| Subcontractor | Raises WIRs for its own packages, closes its own NCRs and snags, signs toolbox talks, and sees back-charges that arise from its NCRs with their evidence. |

Headline targets, measured from product data from R1 onward:

- 100% of hold points in an active ITP carry a recorded consultant or third-party release before the dependent activity starts.
- 100% of PTW issues are blocked when a required condition (open prerequisite, expired competency once U-21 ships) is not met.
- Median WIR turnaround (submitted to result) is visible per consultant, discipline and project.
- Every NCR has a root cause category, an owner and a due date at the time it moves past `Issued`.
- Every statutory-notifiable incident shows a countdown to the notification deadline, and the notification time is recorded.

## 2. Scope by release

Release assignments follow the table in `VISION.md`. R1 covers QA/QC core, HSE
core and snagging. Items marked **proposed** differ from or extend `VISION.md`
and are listed again in section 13.

Requirement IDs follow `docs/product/README.md`. Every top-level blueprint bullet
of §6, §7, §13 and §15 is listed. §15.1 has one top-level bullet with three
nested bullets (`a`, `b`, `c`). §7 has an introductory paragraph (not a bullet)
about DM, OSHAD SF and MoHRE; it is covered by section 7 of this spec.

### 2.1 Blueprint coverage

| Capability | Blueprint ref | Release | Notes |
| --- | --- | --- | --- |
| Inspection and Test Plans with Hold, Witness and Surveillance points, enforced as cross-module rules | BP-6.1.1 | R1 | ITP templates, per-activity ITP instances, enforcement against WIR, schedule activity and pour card (R-1 to R-6) |
| Work Inspection Requests: digital checklists for excavation, rebar/formwork, concrete pour cards, blockwork, waterproofing, MEP first/second/third fix, finishes | BP-6.2.1 | R1 | Built on the forms builder (U-07 basic). Multi-party flow: contractor requests, consultant inspects, result |
| Material Inspection Requests: delivered goods checked against approved MAS (brand, model, batch, damage) | BP-6.2.2 | R1 | Links to the approved material submittal in spec 02. GRN gating is in spec 06 |
| Non-Conformance Reports: issue log, root cause, CAPA, re-inspection sign-off, back-charge linkage | BP-6.2.3 | R1 | Back-charge record itself is owned by spec 05; NCR carries the link and cost estimate |
| Concrete slump and cube crushing register (7-day and 28-day) | BP-6.3.1 | R1 (**proposed**, see section 13) | Cube sets, test ages configurable per specification, result vs characteristic strength. Ready-mix batching detail stays in spec 06 |
| Steel tensile/bend certificates and mill test certificates (MTC) | BP-6.3.2 | R1 (**proposed**) | MTC register linked to MIR and heat/batch number |
| Soil compaction (FDT) and pile integrity / static load test logs | BP-6.3.3 | R1 (**proposed**) | FDT per layer and location; pile tests per pile ID |
| Waterproofing flood tests, MEP pressure/hydro tests, welding NDT | BP-6.3.4 | R1 (**proposed**) | One generic test record type with test-specific forms (U-07). Pressure tests also feed T&C in R4 |
| Digital PTW issuance and daily renewal: hot works, confined space, work at height, deep excavation, lifting (crane rigging plan), live electrical energisation | BP-7.1.1 | R1 | Competency and crane-certificate checks are U-21 (R2) |
| Mandatory midday-break tracking: scheduling and compliance alerts during the summer ban | BP-7.2.1 | R1 | Dates, hours and penalties come from rule pack (section 7, UAE-1) |
| Thermal Work Limit and heat-index logs; shaded rest areas, hydration stations, electrolyte distribution | BP-7.2.2 | R1 | Manual and weather-fed logs; sensor feed is U-22 (R4) |
| Toolbox Talks and inductions: digital attendance sign-off | BP-7.3.1 | R1 | Labourers sign via kiosk, QR or biometric touchpoint, not login. Multilingual content (U-11) is R2 |
| Safety walks and observations: unsafe act / unsafe condition with instant corrective-action assignment | BP-7.3.2 | R1 | Drawing pins (U-05) for location |
| Incident and accident reporting: near-miss, first aid, medical treatment, LTI, fatality, with statutory authority notification workflows (DM / OSHAD / Police) | BP-7.3.3 | R1 | Deadlines are rule-pack data; several are UNVERIFIED (section 7) |
| HSE KPI dashboard: man-hours without LTI, LTIFR, TRIR | BP-7.3.4 | R1 | Normaliser is configurable and always displayed (section 6, R-38) |
| Al Sa'fat (Dubai Green Building System) credit tracking | BP-13.1.1 | R4 | Credit catalogue is rule-pack data. Construction-stage evidence capture can start earlier through generic attachments |
| Estidama Pearl rating tracking, Estidama material submittals and PQP sign-offs | BP-13.1.2 | R4 | |
| LEED / WELL / Mostadam configurable credit checklists | BP-13.1.3 | R4 | Generic configurable scheme on the same engine as BP-13.1.1 and BP-13.1.2 |
| C&D waste segregation logs and municipality-approved waste disposal manifests | BP-13.2.1 | R4 | Manifest format per authority (Tadweer, DM) is UNVERIFIED |
| Environmental monitoring: noise, dust suppression, groundwater dewatering permits and discharge volume, embodied carbon for concrete and steel | BP-13.2.2 | R4 | Embodied carbon is U-29. Monitoring entry is manual in R4, sensor feeds are U-22 |
| T&C: pre-commissioning and commissioning checklists for MEP and specialist systems | BP-15.1.1 | R4 | Parent bullet. Nested items below |
| HVAC testing, adjusting and balancing (TAB), chiller/AHU performance | BP-15.1.1a | R4 | |
| Fire alarm, sprinkler, smoke management, Civil Defence cause-and-effect matrix testing | BP-15.1.1b | R4 | Civil Defence witness as an authority milestone in spec 02 |
| BMS, CCTV, access control, elevator/escalator third-party safety certification | BP-15.1.1c | R4 | |
| Mobile snagging with floor-plan pinpointing, photo/video annotation, trade assignment, contractor and consultant verification | BP-15.2.1 | R1 | Offline sync arrives with native apps in R2 |
| Taking-Over Certificate triggering DLP start and first half of retention release | BP-15.2.2 | R4 | Retention release is computed in spec 05/07. **Proposed:** TOC and DLP clock earlier than R4 if a pilot needs it (section 13) |
| O&M manuals, as-built drawings, spare-parts receipts, training logs for FM | BP-15.3.1 | R4 | |
| Warranty and Decennial Liability register: 10-year statutory, 10 to 25 year waterproofing/roofing/curtain wall, 1 to 5 year MEP | BP-15.3.2 | R4 | Article references verified from secondary source only (section 7, UAE-8) |
| DLP helpdesk: defect notifications, SLA tracking, defect vs wear-and-tear | BP-15.4.1 | R4 | |
| Defects Liability Certificate and final account: final variation settlement, release of remaining 5% retention, return of performance bond | BP-15.4.2 | R4 | Money movements are specs 05 and 07. This module owns the certificate and the readiness checklist |

### 2.2 Upgrade coverage

| Capability | Upgrade | Release | Notes |
| --- | --- | --- | --- |
| Multilingual TBT, induction and safety notice content: Urdu, Hindi, Bengali, Malayalam, Tagalog, Nepali, plus English and Arabic | U-11 | R2 | R1 stores language per content item and supports English and Arabic only |
| Competency-aware permits (valid certificates) and crane-inspection-aware lifting permits | U-21 | R2 | Needs worker certificate data (spec 06 workforce, R3). Until then R2 uses manually entered permit-holder competency |
| IoT and telematics: concrete maturity sensors, noise and dust monitors, equipment telematics, time-lapse cameras | U-22 | R4 | Ingest API and time-series store designed to accept the feeds. Not built before R4 |
| COBie / FM handover export of assets, warranties, O&M data | U-28 | R4 | Section 10 |
| Embodied-carbon dashboard for concrete and steel from delivery data with EPD references | U-29 | R4 | Needs delivery data from spec 06 |

Consumed platform upgrades (not redefined here): U-01 attachments, U-03
approval engine, U-04 My Work, U-05 drawing pins, U-06 QR, U-07 forms builder,
U-14 signatures, U-17 weather auto-capture (feeds heat-stress logs).

## 3. Users, roles and permissions

Authorisation follows ADR-0005 and L-026: **the role grants actions;
attribute conditions narrow scope.** Permissions are `resource:action` entries
in the platform catalogue (spec 01). This spec contributes the entries named
below. Labourers are personnel records, not users; they sign TBT and induction
attendance through kiosk, QR or biometric touchpoints against the worker record
(ADR-0005).

### 3.1 Roles by party

| Party | Roles used in this module |
| --- | --- |
| Developer | Project director, development manager (approve, monitor, accept handover) |
| Consultant / PMC | Resident engineer (RE), discipline inspector, QA/QC reviewer, HSE adviser, commissioning engineer |
| Main contractor | Project manager, QA/QC manager, QA/QC engineer, site engineer, lab technician, HSE manager, HSE officer, permit issuer, permit authoriser, timekeeper, close-out coordinator |
| Subcontractor | Package manager, foreman, site engineer, HSE representative |
| Third-party organisation | Testing laboratory, NDT contractor, authority-approved inspector (added as participants with limited scope) |
| Authority (indirect) | Not a user. Notification and permit records are tracked by the product |

### 3.2 Action matrix

Legend: **C** create, **V** view, **E** edit, **S** submit, **R** review or inspect, **A** approve or reject, **X** close, **O** export. A blank means no access. "own" means the actor's organisation only. "scope" means the attribute conditions below. All entries are deny-by-default.

| Resource | Developer | Consultant | Main contractor | Subcontractor | Scope conditions |
| --- | --- | --- | --- | --- | --- |
| ITP template / ITP instance | V, A (hold point selection) | V, R, A | C, E, S, V | V (own packages) | Project; discipline; package |
| WIR / MIR | V | V, R, A (inspect result) | C, E, S, V, X (after result) | C, E, S, V (own) | Project; discipline; location; state `Submitted` and assignee for inspect |
| NCR | V, A (cost/back-charge visibility) | C, V, R, A (accept CAPA, close) | C, E, S (response), V | V, E, S (response, own) | Project; party of responsibility; sensitivity of cost fields |
| Lab test record | V | V, R | C, E, S, V | V (own) | Project; lab org may create only for tests assigned to it |
| PTW | V | V (HSE adviser may suspend) | C, S, R, A (issue, renew, close) | C, S (request, own) | Project; permit type; location; issuer must be authorised for the permit type |
| TBT / induction | V | V | C, E, S, V | C, S, V (own) | Project; language |
| Safety observation | C, V | C, V | C, E, S, V, X | V, E, S (assigned actions, own) | Project; location |
| Incident | V | V, R | C, E, S, V, X | C, S (report), V (own) | Project; severity; sensitivity (injured person identity is masked from parties without need) |
| HSE KPI dashboard | V | V | V, O | V (own) | Project; organisation |
| Sustainability credit / waste / env. log | V, A | V, R, A | C, E, S, V | V, E, S (own) | Project; scheme |
| T&C record | V | R, A (witness) | C, E, S, V | C, E, S (own system) | Project; system; discipline |
| Snag | C, V, X (accept) | C, V, R, A (verify) | C, E, V, X | V, E (rectify, own trade) | Project; location; trade |
| TOC / DLC | A (accept) | C, R, A (certify) | C, S (request) | V | Project; state |
| Warranty / O&M / close-out item | V, A | V, R | C, E, S, V | C, E, S (own) | Project; package |
| DLP ticket | C, V, A | V, R, A (classify) | V, E, X | V, E (assigned, own) | Project; unit/asset; assignee |

### 3.3 Permission catalogue contributions

`itp:manage`, `itp:approve`, `wir:create`, `wir:submit`, `wir:inspect`,
`wir:release-hold`, `mir:create`, `mir:inspect`, `ncr:create`, `ncr:respond`,
`ncr:accept-capa`, `ncr:close`, `ncr:view-cost`, `labtest:create`,
`labtest:review`, `ptw:request`, `ptw:issue`, `ptw:authorise`, `ptw:renew`,
`ptw:suspend`, `ptw:close`, `tbt:run`, `tbt:view-attendance`,
`observation:create`, `observation:close`, `incident:report`,
`incident:investigate`, `incident:notify-authority`, `incident:view-person`,
`hsekpi:view`, `hsekpi:export`, `green:update`, `green:approve`,
`waste:log`, `envlog:create`, `tc:execute`, `tc:witness`, `snag:create`,
`snag:rectify`, `snag:verify`, `snag:accept`, `toc:request`, `toc:certify`,
`toc:accept`, `warranty:manage`, `closeout:manage`, `dlp:log`, `dlp:classify`,
`dlc:certify`, `cobie:export`.

### 3.4 Scope

- **Project-scoped:** every record in this module belongs to one project.
- **Organisation-scoped:** ITP templates, TBT and induction content libraries, competency matrices (spec 06), credit catalogues and checklist templates can be owned by an organisation and reused across its projects. Project copies are versioned snapshots.
- **Four-eyes rules enforced by the policy service:** the person who issues a PTW cannot be the same person who authorises it for permit types that require two roles. A WIR cannot be inspected by the person who raised it. An NCR cannot be closed by the person who raised the CAPA.

## 4. Domain model

All entities are tenant-owned (`tenant_id` of the project host, ADR-0005) with
RLS. Every entity carries `project_id`, `created_by`, `created_at`, version,
and a numbering code. Participants from other organisations appear through
their `organisation_id`.

### 4.1 Entities and numbering

| Entity | Key fields | Numbering |
| --- | --- | --- |
| `itp_template` | trade/activity, checklist items, point list, standard references, owner org, version | `ITPT-<org>-<seq>` |
| `itp` (instance) | template version, project, package, activity, spec clause, points[] | `ITP-<project>-<seq>` |
| `itp_point` | step, type (Hold, Witness, Surveillance), responsible party, criteria, release rule, notice hours | child of `itp` |
| `wir` | itp point link, discipline, location, drawing revision, checklist result, inspection date/time, result (Approved, Approved with comments, Rejected), signatures | `WIR-<project>-<seq>`; resubmission suffix `-R1` |
| `mir` | PO/delivery ref, material submittal (MAS) link, brand, model, batch/heat number, quantity, damage notes, result | `MIR-<project>-<seq>` |
| `ncr` | source (WIR, MIR, audit, lab test, observation), category, severity, responsible party, description, root cause category and narrative, disposition (Rework, Use as is, Repair, Reject), due date | `NCR-<project>-<seq>` |
| `capa` | ncr link, corrective action, preventive action, owner, due date, effectiveness check date | `CAPA-<project>-<seq>` |
| `backcharge_link` | ncr link, backcharge record id (spec 05), estimated cost, status | link row |
| `lab_test` | test type, sample/set id, location, material and batch, lab org, tested date, age (days), results[], specified value, pass/fail, certificate | `LAB-<project>-<seq>` |
| `cube_set` | pour card link, mix id, sample date, cube count, ages to test, results by age | `CUBE-<project>-<seq>` |
| `mtc` | supplier, heat/lot number, grade, standard, certificate, link to MIR | `MTC-<project>-<seq>` |
| `ptw` | type, location, description, valid from/to, renewal schedule, hazards and controls, permit holder (org, person record), issuer, authoriser, conditions, linked RAMS/rigging plan, isolation/gas-test readings | `PTW-<project>-<type>-<seq>` |
| `ptw_renewal` | ptw link, renewal date, conditions re-checked, signatures | child of `ptw` |
| `heat_log` | date, time, location, source (manual, weather feed, sensor), dry-bulb, humidity, heat index and/or TWL, controls active, rest/hydration counts | `HEAT-<project>-<date>-<seq>` |
| `midday_schedule` | project, effective period, ban window, planned exemption work, exemption basis, approvals | `MDB-<project>-<year>` |
| `midday_check` | date, location, workers present in window, exemption in force (ref), outcome | child of schedule |
| `tbt` | topic, language(s), content version, date, location, presenter, attendees[] | `TBT-<project>-<seq>` |
| `induction` | content version, language, date, worker, result, validity | `IND-<project>-<seq>` |
| `observation` | type (Unsafe Act, Unsafe Condition, Good Practice), category, risk rating, location, assignee, action, due date | `OBS-<project>-<seq>` |
| `incident` | class, date/time, location, persons (masked), description, immediate actions, severity, lost days, notifications[], investigation, root cause, status | `INC-<project>-<seq>` |
| `incident_notification` | incident link, authority, deadline (computed), sent_at, method, reference no., acknowledgement | child of `incident` |
| `man_hours` | project, organisation, period, hours worked, headcount | `MH-<project>-<period>` |
| `green_scheme`, `green_credit`, `green_evidence` | scheme (Al Sa'fat, Estidama, LEED, WELL, Mostadam), category, credit, mandatory flag, points target/achieved, owner, evidence links, sign-off | `GCR-<project>-<seq>` |
| `waste_log`, `waste_manifest` | waste stream, quantity, segregation bay, hauler, disposal facility, manifest number, authority reference | `WST-<project>-<seq>` |
| `env_reading` | parameter (noise, dust, dewatering discharge), location, value, unit, limit, permit link, source (manual, sensor) | `ENV-<project>-<seq>` |
| `embodied_carbon_line` | material, delivery link, quantity, EPD reference, factor, kgCO2e | `EC-<project>-<seq>` |
| `tc_system`, `tc_checklist`, `tc_test` | system (HVAC, fire, BMS...), checklist items, results, witnesses, certificate | `TC-<project>-<system>-<seq>` |
| `snag_list`, `snag` | location, drawing pin, trade, assignee, priority, photos/video, due date, rectified/verified by | `SNAG-<project>-<seq>` |
| `toc` | scope (whole or sectional), date, conditions, outstanding-items schedule, signatures | `TOC-<project>-<seq>` |
| `closeout_item` | category (O&M, as-built, spares, training), system/asset, required flag, status, document links | `CLO-<project>-<seq>` |
| `asset` | tag, type, location, manufacturer, model, serial, QR, COBie fields | `AST-<project>-<seq>` |
| `warranty` | asset or element, type (statutory, waterproofing, roofing, curtain wall, MEP), start trigger, duration, provider, conditions, expiry | `WAR-<project>-<seq>` |
| `dlp_ticket` | unit/asset, reporter, description, classification (Defect, Wear and tear, Out of scope), SLA, assignee, rectification | `DLP-<project>-<seq>` |
| `dlc` | project, DLP end date, outstanding defects, final account link, performance bond link | `DLC-<project>-<seq>` |

### 4.2 Relationships

```mermaid
erDiagram
    ITP ||--o{ ITP_POINT : has
    ITP_POINT ||--o{ WIR : "inspected by"
    WIR }o--o| NCR : "may raise"
    MIR }o--o| NCR : "may raise"
    LAB_TEST }o--o| NCR : "may raise"
    NCR ||--o{ CAPA : has
    NCR ||--o| BACKCHARGE_LINK : "may link"
    PTW ||--o{ PTW_RENEWAL : "renewed daily"
    INCIDENT ||--o{ INCIDENT_NOTIFICATION : notifies
    TBT }o--o{ WORKER_RECORD : "signed by"
    SNAG }o--|| SNAG_LIST : in
    TOC ||--o{ SNAG : "outstanding at"
    ASSET ||--o{ WARRANTY : has
    ASSET ||--o{ CLOSEOUT_ITEM : documented_by
    DLP_TICKET }o--o| ASSET : concerns
    DLC ||--o{ DLP_TICKET : "requires closed"
```

### 4.3 Attachments, links, location and audit (VISION principles 1 to 4)

All entities above take attachments through the platform attachment link
(ADR-0007). The table lists what each entity is required to hold, beyond the
universal ability to attach.

| Entity | Attachments (examples) | Cross-links | Location |
| --- | --- | --- | --- |
| ITP / ITP point | Approved method statement, spec extract | Schedule activity (spec 03), spec clause, WIRs | Zone/building |
| WIR / MIR | Photos, signed checklist, drawing extract, delivery note | ITP point, drawing revision, MAS submittal, PO/GRN, NCR | Required, with drawing pin |
| NCR / CAPA | Evidence photos, CAPA proof, re-inspection photos | WIR/MIR/lab test, drawing, subcontract, back-charge, meeting action (spec 03) | Required, with pin |
| Lab test / cube set / MTC | Lab certificate PDF, photos of sample | Pour card, MIR, batch, NCR | Pour location or sample point |
| PTW / renewal | RAMS, rigging plan, gas-test reading, isolation certificate | Worker records (spec 06), crane inspection (spec 06), location | Required |
| TBT / induction | Signed sheet scan, presentation, voice note | Worker records, project | Site area |
| Observation | Photos, video, voice note | Location pin, assignee, incident if escalated | Required, with pin |
| Incident | Photos, statements, medical certificates, authority forms | PTW, observation, worker, investigation, NCR | Required |
| Green credit / waste / env | Evidence files, manifests, calibration certificates | Materials, deliveries, permits | Site area or building |
| T&C | Test sheets, certificates, instrument calibration | Assets, systems, snags | Room/zone |
| Snag | Photos and videos with annotations | Drawing pin, trade, TOC | Required, with pin |
| TOC / DLC | Signed certificate, schedule of outstanding items | Snags, retention, bond, final account | Project or section |
| Warranty / O&M / close-out | Warranty documents, manuals, as-builts, spares receipts | Asset, supplier, subcontract | Asset location |
| DLP ticket | Photos, video | Unit/asset, warranty, subcontractor | Unit |

Audit: every create, edit, transition, signature, release of a hold point,
permit issue or renewal, notification sent and export writes an immutable
audit entry with user, device, time, record version and, for approvals, the
signature (U-14).

## 5. Workflows and states

Common to all workflows: every transition is permission-gated (section 3),
audited, and notifies through the notifications hub (U-09). "Ball in court"
shows the current responsible party. Escalation raises to the next role in the
approval engine (U-03). SLA numbers below are defaults that a project can
change in its settings. They are product defaults, not statutory values.

### 5.1 ITP lifecycle

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Submitted: contractor QA/QC submits
    Submitted --> UnderReview: consultant QA/QC accepts for review
    UnderReview --> Approved: consultant RE approves
    UnderReview --> Rejected: consultant RE rejects with comments
    Rejected --> Draft: contractor revises
    Approved --> Active: contractor QA/QC activates against activity
    Active --> Superseded: revision approved
    Active --> Closed: all points released and activity complete
    Superseded --> [*]
    Closed --> [*]
```

| Transition | Who | SLA | Audit writes | Notification |
| --- | --- | --- | --- | --- |
| Submit | Contractor QA/QC (`itp:manage`) | none | Version, point list hash | Consultant QA/QC |
| Approve / Reject | Consultant RE (`itp:approve`) | 5 working days; reminder at 3; escalate to developer representative at 7 | Decision, comments, signature | Contractor |
| Activate | Contractor QA/QC | none | Linked activity, spec clause | Site team, planner |
| Supersede | Consultant RE | none | Old and new version link | Everyone with open WIRs on it |

### 5.2 WIR and MIR (multi-party inspection)

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Submitted: contractor or subcontractor submits (checklist complete)
    Submitted --> Scheduled: consultant inspector accepts and sets slot
    Submitted --> Returned: consultant returns as incomplete
    Returned --> Draft: requester corrects
    Scheduled --> Inspected: inspector records checklist
    Inspected --> Approved: result Approved
    Inspected --> ApprovedWithComments: result Approved with comments
    Inspected --> Rejected: result Rejected
    ApprovedWithComments --> Approved: comments cleared by requester
    Rejected --> Draft: requester rectifies then resubmits (new revision R1, R2)
    Rejected --> NCRRaised: inspector raises NCR
    Approved --> Closed
    Closed --> [*]
    NCRRaised --> [*]
```

| Transition | Who | SLA (default) | Notification |
| --- | --- | --- | --- |
| Submit | Contractor or subcontractor foreman/engineer (`wir:submit`) | Must be submitted at least the notice hours set on the ITP point before the planned inspection | Assigned consultant inspector (by discipline and location) |
| Accept / schedule | Consultant inspector | Acknowledge in 4 working hours | Requester |
| Record result | Consultant inspector (`wir:inspect`; hold point also needs `wir:release-hold`) | Inspect on or before requested slot, otherwise flagged overdue | Requester, QA/QC manager, developer if hold point and delayed more than 24 hours |
| Resubmit | Requester | none | Same inspector by default |
| Raise NCR | Inspector | none | Responsible party, QA/QC manager |

MIR follows the same states with `Scheduled` meaning "delivery inspection slot".
A MIR `Approved` state is the gate for goods receipt in spec 06. A rejected MIR
quarantines the batch (R-13).

### 5.3 NCR with CAPA

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Issued: consultant or contractor QA/QC issues
    Issued --> Acknowledged: responsible party acknowledges
    Acknowledged --> RCAProposed: responsible party submits root cause and CAPA
    RCAProposed --> Acknowledged: issuer rejects RCA or CAPA
    RCAProposed --> Accepted: issuer accepts disposition and CAPA
    Accepted --> Rectified: responsible party reports rectification done
    Rectified --> ReInspection: re-inspection WIR raised
    ReInspection --> Rectified: re-inspection fails
    ReInspection --> Closed: re-inspection passes and issuer closes
    Closed --> EffectivenessChecked: CAPA effectiveness review done
    EffectivenessChecked --> [*]
    Issued --> Void: issuer withdraws with reason
    Void --> [*]
```

| Transition | Who | SLA (default) | Writes / side effects |
| --- | --- | --- | --- |
| Issue | Issuer (`ncr:create`) | none | Numbers the NCR, links source record, notifies responsible party and developer for Major severity |
| Acknowledge | Responsible party (`ncr:respond`) | 2 working days | Clock for RCA starts |
| Submit RCA and CAPA | Responsible party | 7 days Minor, 3 days Major, 24 hours Critical | Root cause category mandatory (R-16) |
| Accept | Consultant RE (`ncr:accept-capa`) | 3 working days | Disposition fixed. If responsible party is a subcontractor, offers creation of a back-charge (spec 05) |
| Close | Issuer (`ncr:close`) after passed re-inspection | none | Locks fields, updates subcontractor score data (spec 06, U-27) |
| Escalate | System | Overdue past due date +3 days | To contractor PM, then developer representative |

### 5.4 Lab test result

```mermaid
stateDiagram-v2
    [*] --> Scheduled: sample taken, test due dates computed
    Scheduled --> ResultRecorded: lab or contractor lab technician enters result
    ResultRecorded --> Passed: value meets specification
    ResultRecorded --> Failed: value below specification
    Failed --> NCRRaised: QA/QC raises NCR automatically proposed
    Passed --> Reviewed: consultant reviews
    NCRRaised --> Reviewed: after NCR disposition
    Reviewed --> [*]
```

Overdue lab tests (cube age reached with no result) escalate to the QA/QC
manager at age + 1 day. A failed 7-day result alerts the QA/QC manager at once
as an early warning and does not create an NCR by itself (R-20). A failed
28-day result proposes an NCR and flags the pour location.

### 5.5 Permit to work (daily renewal)

```mermaid
stateDiagram-v2
    [*] --> Requested: permit holder requests
    Requested --> PendingChecks: system runs checks
    PendingChecks --> Rejected: checks fail or issuer rejects
    PendingChecks --> Issued: issuer signs
    Issued --> Authorised: authoriser signs (where two-role type)
    Authorised --> Active: permit holder accepts conditions, work starts
    Active --> RenewalDue: end of validity day
    RenewalDue --> Active: daily renewal signed after re-check
    RenewalDue --> Expired: not renewed
    Active --> Suspended: HSE officer or HSE adviser suspends
    Suspended --> Active: suspension lifted
    Active --> Closed: permit holder hands back, issuer closes
    Rejected --> [*]
    Expired --> [*]
    Closed --> [*]
```

| Transition | Who | SLA / timing | Writes |
| --- | --- | --- | --- |
| Request | Permit holder (contractor or subcontractor, `ptw:request`) | At least the project's lead time before work (default: previous day for lifting and deep excavation) | Hazards, controls, team list |
| Issue | Permit issuer (`ptw:issue`) | 2 working hours | Check results snapshot |
| Authorise | Permit authoriser (`ptw:authorise`) | Same day | Signature |
| Renew | Issuer with permit holder (`ptw:renew`) | Before the first work of each day. Unrenewed permits expire at end of validity | Conditions re-confirmed, gas test or weather re-read for confined space and lifting |
| Suspend | HSE officer or consultant HSE adviser (`ptw:suspend`) | Immediate | Reason, evidence |
| Close | Issuer (`ptw:close`) | Same day | Handback, site left safe |

Permit types: Hot Works, Confined Space Entry, Working at Height, Deep
Excavation, Lifting Operations (with crane rigging plan), Live Electrical
Energisation. The type determines required fields, number of signatures,
renewal interval and prerequisite checks (section 6, R-24 to R-28).

### 5.6 Incident and statutory notification

```mermaid
stateDiagram-v2
    [*] --> Reported: any site user reports (incl. via QR)
    Reported --> Classified: HSE officer classifies severity
    Classified --> NotificationPending: notifiable class and authority set
    Classified --> Investigating: not notifiable
    NotificationPending --> Notified: HSE manager records sent notification
    NotificationPending --> Overdue: deadline passed without record
    Overdue --> Notified
    Notified --> Investigating
    Investigating --> ActionsAssigned: root cause and actions recorded
    ActionsAssigned --> Closed: actions verified closed
    Closed --> [*]
```

| Transition | Who | SLA | Writes / side effects |
| --- | --- | --- | --- |
| Report | Any user including subcontractor | Immediately (mobile, QR on site) | Auto-creates draft with location, time, weather snapshot |
| Classify | HSE officer (`incident:investigate`) | 2 hours | Class (near miss, first aid, medical treatment, LTI, fatality). Fatality and serious classes push to HSE manager, PM, developer and consultant immediately |
| Notification pending | System | Deadline from rule pack per authority (R-37) | Countdown shown on record and in My Work |
| Notified | HSE manager (`incident:notify-authority`) | Before deadline | Authority, method, time, reference number, submitted form attached |
| Investigate | Assigned investigator | Default 7 days for LTI and above, 30 days for others | Root cause, contributing factors |
| Close | HSE manager | After all actions verified | Lost days frozen, feeds KPIs (section 6) |

Note: the incident record shows the injured person's name only to users with
`incident:view-person`; everyone else sees an anonymised reference.

### 5.7 Snagging and practical completion

```mermaid
stateDiagram-v2
    [*] --> Open: inspector or developer logs snag (pin on drawing)
    Open --> Assigned: contractor assigns trade/subcontractor
    Assigned --> Rectified: trade marks rectified with photo
    Rectified --> Verified: contractor QA/QC verifies
    Verified --> Accepted: consultant or developer accepts
    Rectified --> Open: verification fails
    Verified --> Open: acceptance fails
    Accepted --> [*]
    Open --> Waived: developer accepts as is with reason
    Waived --> [*]
```

| Transition | Who | SLA (default) | Notes |
| --- | --- | --- | --- |
| Log | Developer rep, consultant, contractor (`snag:create`) | none | Pin, trade, priority, photos |
| Assign | Contractor site engineer | 1 working day | Subcontractor sees only own trade |
| Rectify | Assigned trade (`snag:rectify`) | Priority 1: 3 days, 2: 7 days, 3: 14 days | Photo proof mandatory (R-44) |
| Verify | Contractor QA/QC (`snag:verify`) | 2 working days | |
| Accept | Consultant or developer (`snag:accept`) | 3 working days | Counts to the TOC readiness list |

### 5.8 Taking-Over Certificate, DLP and Defects Liability Certificate

```mermaid
stateDiagram-v2
    [*] --> Requested: contractor requests TOC (completion checklist ready)
    Requested --> UnderInspection: consultant inspects
    UnderInspection --> Certified: consultant certifies
    UnderInspection --> Refused: outstanding items block
    Refused --> Requested: contractor re-requests
    Certified --> Accepted: developer accepts handover
    Accepted --> DLPRunning: DLP clock starts at TOC date
    DLPRunning --> DLPEnded: DLP end date reached
    DLPEnded --> DLCRequested: contractor requests DLC
    DLCRequested --> DLCCertified: consultant certifies, no open defects
    DLCRequested --> DLPExtended: defects open, extension recorded
    DLPExtended --> DLCRequested
    DLCCertified --> FinalAccount: final account and bond actions triggered
    FinalAccount --> [*]
```

| Transition | Who | Rule |
| --- | --- | --- |
| Request TOC | Contractor PM (`toc:request`) | Blocked while any hold point on the project's ITPs is unreleased or any critical-category snag is open (R-45) |
| Certify | Consultant RE (`toc:certify`) | Date of completion recorded; schedule of outstanding items attached |
| Accept | Developer (`toc:accept`) | Starts DLP clock; emits event for retention first-half release (spec 05) |
| DLC | Consultant RE (`dlc:certify`) | Blocked while any DLP ticket classed Defect is open (R-48) |

### 5.9 DLP helpdesk ticket

```mermaid
stateDiagram-v2
    [*] --> Logged: developer, FM or occupant logs (portal or QR on unit)
    Logged --> Triaged: consultant classifies (Defect, Wear and tear, Out of scope)
    Triaged --> Declined: classed Wear and tear or Out of scope with reason
    Triaged --> Assigned: classed Defect, assigned to contractor/subcontractor
    Assigned --> Responded: assignee responds (SLA clock stops)
    Responded --> Rectified
    Rectified --> Confirmed: reporter confirms or auto-confirm after 7 days
    Confirmed --> Closed
    Declined --> Closed
    Closed --> [*]
```

SLA defaults: response within 24 hours for emergency (water leak, no power,
fire system impairment), 3 working days for urgent, 7 working days for routine.
Breach escalates to the contractor PM and the developer representative.

## 6. Business rules and validations

Each rule is testable. Cross-module integrity rules (VISION principle 9) are
marked **[X]**.

### 6.1 ITP, inspections and NCR

- **R-1 [X]** A Hold Point requires a recorded release by a user with `wir:release-hold` from the party named on the point (consultant or third party) before any dependent activity can be set to `Started` in the schedule (spec 03), before a pour card can be set to `Pour approved`, and before any WIR for a later ITP step can be submitted.
- **R-2** A Witness Point notifies the named witness at the notice period set on the point. If the notice period has elapsed and the witness did not attend, the contractor may mark the point `Proceeded after notice`. The system records the notice time and no-show, and the consultant is notified. A Witness Point never blocks work after notice has been given and the notice period has run.
- **R-3** A Surveillance Point never blocks. It records an optional inspection and counts toward the surveillance coverage KPI.
- **R-4** An ITP can be activated only if it is `Approved` and every point has a responsible party and acceptance criteria.
- **R-5 [X]** A WIR can only be submitted against an ITP point whose predecessor Hold Points are released, and which references the current published drawing revision (spec 02). A WIR that references a superseded revision is blocked with the current revision shown.
- **R-6** A WIR `Rejected` result blocks the next ITP step. Resubmission creates revision `-R<n>` linked to the previous one and keeps all history.
- **R-7** The WIR checklist is instantiated from the ITP template and cannot be submitted with an unanswered mandatory item. Each answer is Yes, No or N/A, and `N/A` needs a reason.
- **R-8** Inspector assignment follows discipline and location scope (ADR-0005). A WIR can be inspected only by a user with a matching attribute scope who is not the requester.
- **R-9** A WIR must carry a location and, for concrete pour cards and waterproofing, at least one geotagged photo (U-18).
- **R-10** A pour card WIR includes concrete mix, slump, temperature, truck tickets and cube set creation. The cube set is created automatically and test due dates are computed (R-18).
- **R-11** MIR checks: brand, model and batch must match the approved MAS (spec 02). A mismatch cannot be approved; it can only be rejected or sent for MAS revision.
- **R-12 [X]** A MIR that is not `Approved` blocks the matching goods receipt (spec 06) from entering usable stock. Rejected material is quarantined and linked to an NCR.
- **R-13** A rejected MIR with damage or non-compliance creates a quarantine flag on the batch. Issuing quarantined stock to a WIR is blocked.
- **R-14** Every NCR has a severity (Minor, Major, Critical), a responsible party and a disposition before `Accepted`.
- **R-15** The NCR due date for RCA/CAPA follows severity (section 5.3) unless the issuer sets a shorter date with a reason.
- **R-16** An NCR cannot leave `RCAProposed` without a root cause category (Material, Method, Workmanship, Design, Supervision, Equipment, Environment, Documentation) and a narrative of at least one sentence in the language of the responsible party.
- **R-17 [X]** If the NCR responsible party is a subcontractor, the NCR must carry either a link to a back-charge (spec 05) or the explicit decision `No back-charge` with a reason by the QA/QC manager before it can close.

### 6.2 Lab tests

- **R-18** On creation of a cube set the system computes test dates at ages from the specification (defaults 7 and 28 days, configurable per mix) and adds them to the lab calendar and My Work.
- **R-19** Result evaluation uses the specified characteristic strength and the acceptance criterion stored on the mix (for example mean and individual-cube limits). The criterion is project configuration data, not hard-coded. If none is set the result is recorded as `Pending criterion` and cannot be marked passed.
- **R-20** A failed 7-day result raises an early-warning alert and flags the pour. A failed 28-day result proposes an NCR and flags all dependent WIRs for review (for example, the next-level formwork WIR).
- **R-21 [X]** An MTC must be linked to a MIR and must reference the heat or lot number printed on the delivered material. A MIR for reinforcing steel can be approved only with a valid MTC attached, or with an NCR for the missing certificate.
- **R-22** A lab result entered by a testing laboratory organisation is read-only to the contractor after the lab marks it `Issued`. A correction is a new version with a reason.
- **R-23** Pile integrity and static load tests are tied to a pile ID. A pile with a failed or `Anomaly` result blocks WIRs on the pile cap until an NCR disposition exists.

### 6.3 Permits to work

- **R-24 [X]** A PTW cannot be issued while any of its prerequisites is unmet: a method statement or risk assessment attached; for Lifting Operations a rigging plan and (R2) a valid crane inspection certificate; for Confined Space a gas-test reading within the project's limit and a rescue plan; for Live Electrical a recorded isolation or energisation approval.
- **R-25 [X] (R2, U-21)** A PTW cannot be issued, and a renewal cannot be signed, if any named worker lacks a valid required competency (for example a certified rigger or signaller for lifting, a confined-space entry certificate, a working-at-height certificate) on the permit date. The block names the worker and the expired or missing certificate. Before R3 workforce data exists this rule operates on permit-holder-declared competency with attached certificate copies.
- **R-26** Every PTW has a validity of at most one calendar day unless the type allows longer; a PTW must be renewed daily with a recorded re-check. A PTW not renewed by the end of its validity moves to `Expired`.
- **R-27** Two PTWs of incompatible types in the same location and overlapping time (for example hot works and confined space entry in the same zone) raise a conflict warning that the issuer must acknowledge with a reason, and the HSE officer is notified. The incompatibility matrix is configuration.
- **R-28** A PTW is automatically suspended when a heat or weather condition configured as a stop condition (for example, a lifting wind-speed limit or lightning) is recorded for the location (weather feed, U-17), and the HSE officer is notified.

### 6.4 Heat stress, midday break, training and observations

- **R-29** During the active midday-break period (rule pack, section 7 UAE-1) the system schedules a daily check for every project with outdoor work. Any person-hour log, PTW or TBT scheduled in the ban window for outdoor work without a valid exemption record is flagged and the HSE officer and PM are alerted before the window starts.
- **R-30** A midday exemption requires a basis from the allowed list in the rule pack, the work description, the location, the controls applied (shade, water, shorter shifts) and approval by the HSE manager. An exemption lasts at most one day and must be renewed.
- **R-31** A heat-stress log entry requires location, time and at least one reading (dry-bulb, humidity or heat index, or TWL). Threshold bands and the required controls per band are rule-pack data per jurisdiction. The product must never display a threshold that has no cited source (section 7, UAE-3).
- **R-32** A TBT can be closed only with at least one attendee and a presenter. Labourer attendance is accepted only from a registered kiosk, QR or biometric touchpoint, or by the presenter for a worker with a worker-record reference. The signing device is audited.
- **R-33 [X]** A worker without a valid site induction cannot be shown as `Authorised` on a PTW team list.
- **R-34** A TBT or induction content item has a language. The product warns when a session has more than the configured share of attendees whose preferred language has no available version (from R2, U-11).
- **R-35** An observation raised as `Unsafe Condition` with risk rating High creates an action with a due date of at most 24 hours (default) and notifies the responsible foreman and the HSE officer. A closed observation needs a photo of the corrected condition.

### 6.5 Incidents and KPIs

- **R-36** Incident class definitions are explicit and versioned in project configuration: near miss; first aid; medical treatment; restricted work; lost time injury (LTI: one or more full days away after the day of injury, default definition, configurable; the UAE authority definition is **UNVERIFIED**); fatality. The product records the definition used on each KPI report.
- **R-37** A notifiable incident class must have, for each authority required by the rule pack, an `incident_notification` row with a computed deadline. Closing the incident is blocked while a required notification has no `sent_at`.
- **R-38** KPI formulas (all inputs from `incident` and `man_hours`, never edited directly):
  - LTIFR = (number of LTIs in period ÷ man-hours worked in period) × N
  - TRIR = (number of recordable cases in period ÷ man-hours worked in period) × N
  - Recordable cases = fatality + LTI + restricted work + medical treatment cases (first aid and near misses excluded)
  - Man-hours without LTI = man-hours accumulated since the last LTI date.
  - The normaliser **N is a rule-pack parameter, displayed on every KPI tile and report.** Defaults when no authority or client requirement overrides it: LTIFR N = 1,000,000 and TRIR N = 200,000 hours (the OSHA convention). Whether a DM, OSHAD or developer contract mandates a different N is **UNVERIFIED** (section 7, UAE-7).
- **R-39** Man-hours come from timekeeping (spec 06) once available. In R1 they are entered monthly per organisation with a mandatory source note, and a KPI is marked `Provisional` until the data is entered.

### 6.6 Sustainability, environment and waste (R4)

- **R-40** A credit's status `Achieved` requires at least one evidence record and a sign-off from the required role (for Estidama, a PQP). Mandatory credits not `Achieved` block the scheme's "ready for submission" flag.
- **R-41 [X]** A waste manifest must reference the facility, vehicle and quantity. Waste quantities by stream per month reconcile to the diversion rate KPI. A manifest with an unapproved facility (per authority list in the rule pack) is flagged.
- **R-42** An environmental reading above its limit creates an observation and notifies the HSE and environment officers. Dewatering discharge entries require an active permit link and flag a reading above the permit's volume.
- **R-43** Embodied carbon is computed from delivered quantity × factor (EPD-specific if provided, otherwise the configured default factor, flagged as such). Totals cite the factor source and version.

### 6.7 Handover and DLP (R4, snagging R1)

- **R-44** A snag cannot be set `Rectified` without at least one photo taken after the snag was logged (EXIF or server time later than the log time).
- **R-45 [X]** TOC request is blocked while: any hold point on active ITPs is unreleased; any Critical-category snag is open; or any required T&C certificate for a system in scope is missing. Non-critical open snags go onto the schedule of outstanding items attached to the TOC.
- **R-46** The DLP end date is TOC date + defects notification period (project contract data, spec 05), extended per recorded extension. The warranty start date for each warranty can be the TOC date, the asset commissioning date or a manual date, per warranty type.
- **R-47** A warranty expiring within 90, 60 and 30 days (configurable) alerts the facility-management contact and the developer.
- **R-48** A DLC cannot be certified while a DLP ticket classed `Defect` is open. A ticket classed `Wear and tear` must have a reason and the classifier's identity (audit).
- **R-49 [X]** O&M, as-built and training evidence required by the close-out checklist must be complete before the DLC. Missing items are listed and block the final-account readiness flag (spec 05/07 consume it).
- **R-50** COBie export rejects assets with missing required fields and lists them (section 10).

## 7. UAE regulatory rules

Verification was done on **2026-12-07** by web search and page fetch. Official
pages were fetched where reachable. Where only secondary or search-snippet
evidence was available, the rule is marked **UNVERIFIED** and must not be
seeded as a rule-pack entry until a person verifies it against the official
text. All rules below go in rule packs (ADR-0006) as effective-dated data.

| ID | Jurisdiction | Rule | Parameters | Official source URL | Date verified | Rule pack? |
| --- | --- | --- | --- | --- | --- | --- |
| UAE-1 | Federal (MoHRE) | Summer midday break: no work under direct sun or in open-air spaces in the ban window. Verified for the **2025** season from the official announcement. | Dates: 15 June to 15 September. Hours: 12:30 pm to 3:00 pm. Penalty: AED 5,000 per worker per breach, up to AED 50,000 where several workers are in violation. Exemptions: tasks that must continue uninterrupted for technical reasons (examples given: laying asphalt, pouring concrete when it cannot be done after the break); work to address hazards or repair issues affecting the community (water or electricity disruption, traffic congestion, malfunctions of basic services); activities that need a government-authority permit because of their impact on public life and mobility. Employer must provide shaded rest areas and cooling and drinking-water supplies at the worksite (announcement text mentions worksite supplies; exact wording **UNVERIFIED**). | <https://mohre.gov.ae/en/media-center/news/3/6/2025/mohre-to-implement-midday-break-for-the-21st-consecutive-year-from-15-june-to-15-september-2025> | 2026-12-07 | Yes: `hse.midday_break` (federal, effective per season) |
| UAE-2 | Federal (MoHRE) | **2026 season** dates, hours and penalty. Press reports say 15 June to 15 September 2026, 12:30 pm to 3:00 pm, AED 5,000 per worker capped at AED 50,000. No official 2026 announcement was found. | Same as UAE-1 | none official found (press only) | 2026-12-07 | **UNVERIFIED**: seed the 2025 entry with an `effective_to` of 2025-09-15 only after verification, and do not assume the rule is automatically renewed |
| UAE-3 | Federal (MoHRE) | The legal instrument behind the midday break (reported by some sources as Ministerial Resolution No. 44 of 2022) and the numeric heat-stress thresholds (TWL, WBGT, heat index) and required controls per band. | Not obtained | Not found | 2026-12-07 | **UNVERIFIED**. R-31 prohibits showing thresholds without a cited source, so R1 stores readings and the project's own limits only |
| UAE-4 | Dubai | Construction safety is governed by Decree No. (19) of 2025 Concerning Safety in Construction Works in the Emirate of Dubai. It refers to the Code of Construction Safety Practice (Administrative Resolution No. 51 of 2008). Article 7 gives the Chairman of the Executive Council power to set violations and administrative penalties by resolution. Article 8 gives DM and competent-entity employees law-enforcement capacity. Search results also mention Administrative Resolution No. 112 of 2026 approving a Safety Guide for Construction Works (not read). | Penalty amounts: not obtained. Incident reporting time limits in the Code or Guide: not obtained | <https://dlp.dubai.gov.ae/Legislation%20Reference/2025/Decree%20No.%20(19)%20of%202025%20Concerning%20Safety%20in%20Construction%20Work.html> | 2026-12-07 (decree structure only) | Yes: `hse.dubai.safety_code` reference data. **Deadlines for DM notification of accidents: UNVERIFIED** (the official PDF at dm.gov.ae returned a web page, not the Code text, when fetched) |
| UAE-5 | Dubai, Abu Dhabi, Federal | Incident notification deadlines and recipients (DM, OSHAD / ADPHC, Police, MoHRE). Secondary sources only: one law-firm briefing says OSHAD requires reporting of serious incidents within 24 hours; another says federal reporting to MoHRE is within 48 hours; a Sharjah authority document states 24 hours for fatalities in Sharjah. None was confirmed from an official or primary text (the u.ae page for work injuries returned 404 when fetched). | Deadlines: not confirmed | None confirmed. The OSHAD-SF text is published at oshad.ae (not reached) | 2026-12-07 | **UNVERIFIED**. The product ships the notification engine with empty deadlines and requires the tenant administrator to enter authority, deadline and source per project until a person verifies the pack |
| UAE-6 | Abu Dhabi | OSHAD-SF (Occupational Safety and Health System Framework) applies to Abu Dhabi projects. A secondary page says the Abu Dhabi Public Health Centre supervises OSHAD-SF. Element-specific requirements (permits to work, incident classification, KPI definitions) were not read. | Not obtained | Not reached: oshad.ae | 2026-12-07 | **UNVERIFIED** |
| UAE-7 | Federal | LTIFR and TRIR normalisers mandated for UAE construction reporting. The OSHA convention (200,000 hours) and the common LTIFR convention (1,000,000 hours) are widely used but no UAE source was verified. | N is a configurable parameter | None | 2026-12-07 | **UNVERIFIED**. Defaults flagged "unverified default" in the UI |
| UAE-8 | Federal | UAE Civil Code (Federal Law No. 5 of 1985) decennial liability. Art. 880: contractor and supervising architect jointly liable for ten years from delivery for total or partial collapse or defects threatening stability or safety. Art. 881: an architect who only designs is liable for design defects; one who designs and supervises is liable for design and structural defects. Art. 882: agreements to exclude or reduce this liability are void. Art. 883: no claim is heard after three years from the collapse or discovery of the defect. Liability starts on delivery (commonly read as the TOC date). A 2026 law-firm note reports a new Civil Code that carries the regime into Articles 821 to 824 and excludes the contractor-subcontractor relationship; its in-force date was **not** confirmed. | 10 years; claim window 3 years | Secondary source: <https://www.tamimi.com/law-update-articles/decennial-liability-in-the-uae-a-commentary> (also <https://www.charlesrussellspeechlys.com/en/insights/expert-insights/construction-engineering-and-projects/2026/decennial-liability-and-subcontractors-under-the-new-uae-civil-code-articles-821-to-824/>). No official text was fetched | 2026-12-07 (secondary only) | Yes: `warranty.decennial` (federal). **Article numbering and which Code is in force: UNVERIFIED**. The register stores the article reference as a configurable field with its source |
| UAE-9 | Dubai (Al Sa'fat), Abu Dhabi (Estidama), Federal (waste) | Credit catalogues, mandatory credit lists, submission stages and waste-manifest requirements (DM, Tadweer) were not looked up. The blueprint names the schemes and categories only. | Not obtained | None | 2026-12-07 | **UNVERIFIED**. Catalogues are loaded as tenant or platform reference data with a cited source before R4 |
| UAE-10 | Project specification | Concrete cube test ages and acceptance criteria (for example 7 and 28 days). These come from the project specification and the testing standard it names, not from a statutory UAE rule. | Per mix, configurable | Specification and named standard | n/a | Project configuration, not a rule pack |

Seeding policy: no entry marked UNVERIFIED may be seeded into the platform's
Federal or Dubai rule pack as a default value. The platform ships the
mechanism (empty, tenant-completed fields with a source and verifier name).

## 8. Screens and user journeys

Field needs apply across all journeys: large touch targets for gloves, high
contrast for sunlight, photo and video capture, QR scan, voice notes, and
bilingual layout (English and Arabic, right-to-left). R1 is responsive web
for phones; offline capture arrives in R2 with native apps.

### 8.1 Journeys

| Journey | Steps | Screens |
| --- | --- | --- |
| Request and pass an inspection (contractor, consultant) | 1. Site engineer opens the ITP point from the activity or scans the QR at the location. 2. System shows the current drawing revision and the checklist. 3. Engineer completes the checklist, attaches photos and submits. 4. Inspector gets the request in My Work with location and slot. 5. Inspector walks the area, fills the checklist, and sets the result with signature. 6. If hold point, release is recorded and the dependent activity unlocks. | ITP point list, WIR form with checklist, inspector queue (map view by location), result and signature sheet |
| Raise and close an NCR | 1. Inspector rejects a WIR and raises an NCR, or raises from a lab failure. 2. Subcontractor receives the NCR, adds root cause and CAPA. 3. Consultant accepts or rejects. 4. Rectification is done and a re-inspection WIR passes. 5. NCR closes and the back-charge decision is recorded. | NCR register with ageing filters, NCR detail with timeline, CAPA editor, back-charge link panel |
| Cube register | 1. Pour card WIR creates the cube set. 2. Lab technician sees the due-date calendar. 3. Result is entered or uploaded by the lab. 4. Pass or fail shows against the specification. | Lab calendar, cube set detail, result entry, certificate attach |
| Daily permit | 1. Foreman requests a PTW for the day. 2. System checks prerequisites and shows blockers. 3. Issuer signs, authoriser signs. 4. Next morning the permit asks for renewal with a re-check. 5. At end of work the holder hands back. | PTW request wizard by type, issuer queue, renewal sheet, live permit board by location |
| Midday-break compliance | 1. At the start of the season the HSE manager confirms the project schedule from the rule pack. 2. Each day the board shows ban start and any scheduled outdoor work in the window. 3. Exemptions are approved with their basis. 4. Evidence photos are attached and the day is closed. | Midday board, exemption form, daily compliance log |
| Toolbox talk | 1. Presenter picks the topic and language. 2. Workers sign at a kiosk, QR or biometric touchpoint, or the presenter records attendance by worker record. 3. Attendance posts to the worker record. | TBT scheduler, attendance sheet, kiosk mode screen |
| Report an incident | 1. Anyone scans the site QR or uses the app and reports. 2. HSE officer classifies. 3. Notification countdown starts. 4. HSE manager sends and records the notification. 5. Investigation and actions follow. | Quick report screen, incident detail, notification panel with countdown, investigation form |
| Snag a unit | 1. Inspector opens the floor plan, taps the location, takes a photo, picks the trade. 2. Contractor assigns trade. 3. Trade rectifies with photo. 4. Contractor verifies, consultant accepts. | Floor-plan snag view, snag form, trade worklist, verification list |
| Hand over and run the DLP | 1. Contractor assembles close-out items and T&C certificates. 2. TOC is requested, certified and accepted. 3. FM or the developer logs defects through the portal or the unit QR. 4. Consultant classifies. 5. Assigned trade rectifies. 6. DLC and final-account readiness. | Close-out checklist, TOC request, DLP portal, classification queue, DLC readiness board |

### 8.2 Screen list

ITP template library; ITP detail; WIR/MIR form and list; inspector map queue;
NCR register and detail; lab calendar and test register; PTW board and forms;
heat-stress log; midday board; TBT scheduler and kiosk mode; induction register;
observation form and list; incident intake, detail and notification panel;
HSE KPI dashboard; credit tracker; waste and environment logs; T&C
checklists; snag floor-plan view; close-out checklist; warranty register; TOC
and DLC screens; DLP ticket portal and queue.

## 9. Reports, dashboards and outputs

| Report | Audience | Contents | Filters | Format and language |
| --- | --- | --- | --- | --- |
| Inspection status | Consultant, developer | WIR/MIR counts by state, ageing, turnaround, rejection rate and reasons | Project, discipline, location, subcontractor, period | PDF and Excel; English and Arabic |
| Hold-point register | Consultant, developer | All hold points, release status and who released | Project, package | PDF and Excel; bilingual |
| NCR register and ageing | All parties | Open and closed, severity, root-cause breakdown, CAPA status, back-charge status | Responsible party, severity, age | PDF and Excel; bilingual |
| Lab test register | Consultant, contractor | Cube results by age, pass/fail, trend, certificate list | Mix, pour, period | PDF and Excel |
| Permit register | HSE officer, consultant | Permits by type and state, renewals, suspensions | Type, location, date | PDF and Excel; bilingual |
| Midday-break compliance report | HSE manager, developer, authority on request | Daily compliance, exemptions with bases, evidence | Date range | PDF; bilingual. Official form: none found (UNVERIFIED) |
| Heat-stress log | HSE manager | Readings and controls per day and location | Location, date | PDF and Excel |
| Monthly HSE report | All parties | Incidents, KPIs with N shown, TBT counts, observations, permits | Month | PDF; bilingual |
| HSE KPI dashboard | Developer, consultant, PM | LTIFR, TRIR, man-hours without LTI, trend, by organisation | Period, organisation | Live dashboard; Excel export |
| Statutory notification log | HSE manager | Each notifiable incident, authority, deadline, sent time, margin | Period | PDF and Excel; official authority form (format UNVERIFIED) |
| Sustainability report | Developer, consultant | Credit status per scheme, waste diversion, env readings, embodied carbon | Scheme, period | PDF and Excel; bilingual |
| Snag report | All parties | Counts by trade, location, age, burn-down to TOC | Building, floor, trade | PDF and Excel |
| Handover pack | Developer, FM | TOC, outstanding items, O&M, warranties, as-builts, COBie file | Project | PDF bundle plus COBie (U-28) |
| Warranty and DLP report | Developer, FM | Warranties by expiry, DLP tickets by state and SLA | Asset, expiry window | PDF and Excel |

## 10. Integrations

| System | Direction | Data | Format | Release |
| --- | --- | --- | --- | --- |
| Weather source (U-17) | In | Temperature, humidity, wind, rain | API / JSON | R1 |
| Kiosk, QR, biometric touchpoints | In | TBT and induction attendance against worker record | Device API, QR deep link | R1 (QR and kiosk), R3 (biometric via spec 06) |
| Workforce and competency data (spec 06) | In | Valid certificates, worker status | Internal API | R2 (U-21 uses declared data), R3 |
| Schedule (spec 03) | Both | Hold-point block on activity start, WIR dates | Internal events | R1 |
| Document control (spec 02) | In | Current drawing revision, MAS status | Internal API | R1 |
| Commercial (spec 05) | Out | NCR back-charge request, retention release events, DLC and final-account readiness | Internal events | R2 for back-charge, R4 for retention and final account |
| Procurement and inventory (spec 06) | Both | MIR result to goods receipt, batch quarantine | Internal events | R3 |
| IoT / telematics (U-22) | In | Concrete maturity, noise, dust, equipment telematics, camera stills | MQTT/HTTP ingest, JSON; time-series store | R4 |
| COBie / FM export (U-28) | Out | Facilities, floors, spaces, systems, components, types, attributes, documents, warranties | COBie spreadsheet (XLSX) and COBie IFC where a model is linked; FM system import as agreed | R4 |
| EPD data (U-29) | In | EPD references and GWP factors for concrete and steel | CSV / EPD registry lookup (source chosen in R4) | R4 |
| Authority submissions | Out | Incident notifications, waste manifests, permit applications as the authority allows | PDF forms; portal integration only where an authority offers one | R1 (forms), later portals |
| Email / WhatsApp (U-09) | Out | Inspection requests, permit renewals, deadlines | Notification templates | R1 (email, in-app), R2 (WhatsApp) |

## 11. AI assistance opportunities

Per ADR-0008 the assistant suggests and drafts; people decide. Opportunities
(feeding U-33, U-34, U-35, U-36) and the data this module must keep now:

| Opportunity | Data kept now |
| --- | --- |
| Draft an NCR from a photo and checklist failure; suggest root cause categories from history | NCR text, categories, photos, root cause and CAPA narratives, structured and in the original language |
| Summarise inspection rejection reasons ("why were WIRs rejected this month?") | Checklist item outcomes and comments, structured per item, not only free text |
| Hazard spotting in photos (U-36) | Photos with EXIF, location, observation labels used as training and evaluation ground truth |
| Draft incident reports and statutory notification text in English and Arabic | Incident narratives, classification history, notification forms and the final submitted text |
| Pre-check lab certificates and MTCs against the specification and extract values | Original PDF, extracted fields with provenance (page and region), reviewer corrections |
| Warranty and O&M extraction from manuals into the asset register (feeds COBie) | Document text and OCR, asset-to-document links |
| Predict overdue or at-risk hold points from the schedule | Hold-point planned and actual release dates, notice times, inspector response times |
| TBT content translation drafts | Source text, language, translation reviewer and approval state (humans approve translations used for safety) |

## 12. Acceptance criteria (R1 / next release)

R1 covers BP-6.1 to BP-6.3, BP-7.1 to BP-7.3 and BP-15.2.1. Tests use the
roles in section 3 and the numbered rules in section 6.

### 12.1 ITP, WIR and MIR

- **AC-1** Given an active ITP with a Hold Point on "rebar inspection" and a schedule activity "pour slab" that depends on it, when the contractor tries to set "pour slab" to Started before the hold point is released, then the system blocks the change and names the unreleased hold point (R-1).
- **AC-2** Given the same ITP, when the consultant inspector with `wir:release-hold` approves the rebar WIR, then the hold point is released, the audit log records user, time, device and signature, and "pour slab" can start.
- **AC-3** Given a WIR that references a superseded drawing revision, when the contractor tries to submit it, then submission is blocked and the current revision is shown (R-5).
- **AC-4** Given a submitted WIR, when the requester tries to inspect their own WIR, then the system denies the action (R-8) and the denial is audited.
- **AC-5** Given a Witness Point whose notice period has elapsed without the witness attending, when the contractor marks "Proceeded after notice", then the notice time and absence are recorded and the consultant is notified (R-2).
- **AC-6** Given a WIR with a mandatory checklist item unanswered, when the user submits, then submission fails and the unanswered item is highlighted (R-7).
- **AC-7** Given a MIR where the delivered brand differs from the approved MAS, when the inspector tries to set Approved, then the system refuses and offers Rejected or Send for MAS revision (R-11).

### 12.2 NCR

- **AC-8** Given a rejected WIR, when the inspector raises an NCR, then the NCR is linked to the WIR, numbered `NCR-<project>-<seq>`, and the WIR shows the link (principle 2).
- **AC-9** Given an NCR in state RCAProposed without a root cause category, when the responsible party submits, then submission fails (R-16).
- **AC-10** Given an NCR whose responsible party is a subcontractor, when the issuer tries to close it with neither a back-charge link nor a "No back-charge" decision, then closing is blocked (R-17).
- **AC-11** Given an NCR overdue by 3 days past its CAPA due date, when the nightly job runs, then the contractor PM is notified and, after a further escalation interval, the developer representative.

### 12.3 Lab tests

- **AC-12** Given a pour-card WIR approved for a mix with 7 and 28 day ages, when the pour is recorded, then a cube set is created with test due dates at 7 and 28 days after the sample date (R-18).
- **AC-13** Given a cube set with a 28-day result below the specified strength under the configured criterion, when the result is saved, then the result shows Failed, an NCR is proposed and dependent WIRs are flagged (R-20).
- **AC-14** Given a reinforcing steel MIR with no MTC linked, when the inspector sets Approved, then the action is blocked (R-21).

### 12.4 HSE: permits, heat, training, incidents

- **AC-15** Given a Confined Space PTW with no gas-test reading, when the issuer tries to issue it, then the issue is blocked with the missing prerequisite named (R-24).
- **AC-16** Given an issued Working at Height PTW, when the day ends without renewal, then the PTW state becomes Expired and work on that permit is flagged (R-26).
- **AC-17** Given hot works and confined space PTWs requested for the same zone and time, when the second is issued, then the issuer must acknowledge a conflict reason, and the HSE officer is notified (R-27).
- **AC-18** Given a project with outdoor work and today's date inside the active midday-break period from the rule pack, when a TBT or person-hour log is planned for 13:00 outdoors with no exemption, then the HSE officer and PM are alerted before 12:30 (R-29). Given the date is outside the period, no alert is raised.
- **AC-19** Given a midday exemption request with a basis not in the rule pack's allowed list, when the HSE manager approves, then the approval is blocked (R-30).
- **AC-20** Given a TBT with no presenter, when the user closes it, then closing is blocked. Given a labourer signs from a registered kiosk, then the attendance appears on the worker record with the device id (R-32).
- **AC-21** Given a High-risk Unsafe Condition observation, when it is saved, then an action with a due date no later than 24 hours is created and the foreman and HSE officer are notified (R-35).
- **AC-22** Given a fatality incident is classified, when the classification is saved, then the HSE manager, PM, developer and consultant are notified immediately, and for each authority in the project's notification configuration a notification row with a computed deadline and countdown appears (R-37).
- **AC-23** Given a notifiable incident with a notification row not yet sent, when the HSE manager tries to close the incident, then closing is blocked (R-37).
- **AC-24** Given a project with no authority deadlines configured (UNVERIFIED rule UAE-5), when a notifiable incident is classified, then the system shows "Deadline not configured" prominently and tells the HSE manager to set it, and does not display a made-up deadline.
- **AC-25** Given 2 LTIs and 1,500,000 man-hours in the period and N = 1,000,000, when the KPI dashboard is viewed, then LTIFR displays 1.33 and the tile shows N = 1,000,000 and the incident class definition used (R-38).
- **AC-26** Given man-hours not entered for the month, when the KPI is viewed, then it is labelled Provisional (R-39).

### 12.5 Snagging

- **AC-27** Given a floor plan, when an inspector taps a location, takes a photo and saves a snag, then a snag is created with a drawing pin at that coordinate, the trade and priority, and the pin remains on the same location after a new drawing revision is published (U-05).
- **AC-28** Given a snag assigned to a subcontractor, when the subcontractor user lists snags, then only snags for their trade and package are visible (ADR-0005).
- **AC-29** Given a snag, when the trade marks it Rectified without a photo taken after the snag was logged, then the action is blocked (R-44).
- **AC-30** Given a Rectified snag, when the contractor QA/QC verifies and the consultant accepts, then the snag is Accepted and the building's burn-down chart updates.

### 12.6 Cross-cutting

- **AC-31** Given any record in this module, when a user attaches a photo or video, then it is stored through the platform attachment pipeline, shown on the record and on every linked record, and previews and searchable text appear after processing (ADR-0007).
- **AC-32** Given a user with no `incident:view-person` permission, when they open an incident, then the injured person's name and ID are masked.

## 13. Open questions

### 13.1 Business questions for the owner

1. **Government progress and safety formats.** Which authority forms and report formats must the product reproduce for incident notification and monthly HSE returns (DM, OSHAD, Civil Defence)? Samples would settle the UNVERIFIED items.
2. **Lab test register in R1.** `VISION.md` lists ITP, WIR, MIR and NCR for R1 QA/QC. This spec **proposes** adding the lab test registers (BP-6.3.1 to BP-6.3.4) to R1 as basic registers because NCR and pour-card logic depend on cube results. Confirm.
3. **TOC earlier than R4.** Snagging is R1 but TOC and DLP are R4. A pilot may need a TOC and a DLP clock earlier. **Proposed:** keep R4 unless the pilot project is within 12 months of handover.
4. **Heat-stress thresholds.** Which thresholds (TWL, WBGT or heat index) do customers use? Absent an official source, R1 stores readings and the project's own limits only (R-31).
5. **KPI definitions.** Do customers' contracts mandate specific LTIFR or TRIR normalisers or lost-time definitions? Defaults are marked UNVERIFIED.
6. **Which emirates at pilot.** Dubai first per `VISION.md`. Abu Dhabi OSHAD behaviours are UNVERIFIED and will need their own review before an Abu Dhabi pilot.

### 13.2 Technical questions for the leader

1. **Forms builder dependency.** WIR/MIR checklists and test forms depend on U-07 (basic, R1). Confirm that version supports conditional logic, mandatory items, per-item results, signatures and photos, otherwise R1 needs bespoke QA/QC forms.
2. **Event contracts with spec 03 and spec 06.** Hold-point enforcement needs a synchronous check from the schedule (spec 03) and MIR-to-GRN events from spec 06. Define the event names in the reconciliation pass.
3. **Kiosk and QR touchpoint design.** Which spec owns the device registry used for TBT attendance (this spec, spec 01 or spec 06)? This spec assumes the platform provides it and records only the device id.
4. **Offline.** R1 is online-only. Inspectors in basements need offline WIR, NCR, snag and observation capture, which `VISION.md` places at R2 (native apps). Confirm acceptable for the R1 pilot or add a minimal offline queue.
5. **Time-series store for U-22.** Confirm Postgres with a time-series extension is acceptable (ADR-0004) or a separate store is needed in R4.
6. **Notification-deadline engine.** Rule-pack schema (ADR-0006) must support "deadline = event time + N hours, per authority and per class". Confirm the rules module can express this and a tenant-supplied, unverified entry.
7. **Other-file changes (not made here):** `docs/product/TRACEABILITY.md` should map BP-6.1.1 to BP-15.4.2 to this spec; `docs/product/UPGRADES.md` could record that U-21 depends on spec 06 workforce data (R3) for full effect; and an ADR is worth considering for the kiosk and device registry.
