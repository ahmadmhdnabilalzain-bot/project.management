# 04. Quality, HSE and taking over

- **Spec owner:** worker session (Sonnet)
- **Blueprint coverage:** sections §6 (QA/QC), §7 (HSE), §13 (Sustainability and green building), §15 (Testing, commissioning and handover; §15.4, the defects liability period and final account, is out of scope for now, L-049) of `docs/product/source/uae-construction-pm-module-blueprint.md`
- **Upgrades covered:** U-11, U-21, U-22, U-28, U-29 (`docs/product/UPGRADES.md`). Platform upgrades U-01 to U-07, U-14 and U-17 are consumed, not redefined.
- **Ledger:** L-016, L-023 (also relies on L-026 for access control and L-012 for standards). Also L-042 and L-049 (scope ends at handover: no unit sales, no post-handover phase for now) and L-045 (owner and developer are one party type)
- **Status:** Draft

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 1. Purpose and outcomes

This module group turns the paper trail of quality, safety and taking over into
enforced workflows shared by all four parties (L-023). The consultant inspects
and approves inside the product; the developer watches the same live data; the
contractor and subcontractors execute and close their own items.

**Terminology and scope (L-045, L-049).** The owner and the developer are one party type, written "developer" in this spec. The platform ends at handover. Selling units to buyers, occupant or unit defect reporting, and everything after the Taking-Over Certificate (the defects liability period and its helpdesk, the defects liability certificate, the final account, the last retention release and the bond return) are not specified here. They are decided case by case per customer.

| Party | Measurable outcome |
| --- | --- |
| Owner / developer (client) | Sees open hold points, authority inspection results, open NCRs by age, HSE KPIs and snag counts per building without asking for a report. Accepts taking over with one traceable close-out pack. |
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
| Non-Conformance Reports: issue log, root cause, CAPA, re-inspection sign-off, back-charge linkage | BP-6.2.3 | R1 | Back-charge record itself is owned by spec 05. R1: the NCR carries the `No back-charge` decision or an estimated cost; the link to a real back-charge record starts in R2 (G-24) |
| Concrete slump and cube crushing register (7-day and 28-day) | BP-6.3.1 | R1 (**proposed**, see section 13) | Cube sets, test ages configurable per specification, result vs characteristic strength. Ready-mix batching detail stays in spec 06 |
| Steel tensile/bend certificates and mill test certificates (MTC) | BP-6.3.2 | R1 (**proposed**) | MTC register linked to MIR and heat/batch number |
| Soil compaction (FDT) and pile integrity / static load test logs | BP-6.3.3 | R1 (**proposed**) | FDT per layer and location; pile tests per pile ID |
| Waterproofing flood tests, MEP pressure/hydro tests, welding NDT | BP-6.3.4 | R1 (**proposed**) | One generic test record type with test-specific forms (U-07). Pressure tests also feed T&C in R4 |
| Digital PTW issuance and daily renewal: hot works, confined space, work at height, deep excavation, lifting (crane rigging plan), live electrical energisation | BP-7.1.1 | R1 | Competency and crane-certificate checks are U-21 (R2) |
| Mandatory midday-break tracking: scheduling and compliance alerts during the summer ban | BP-7.2.1 | R1 | Dates, hours and penalties come from rule pack (section 7, UAE-1) |
| Thermal Work Limit and heat-index logs; shaded rest areas, hydration stations, electrolyte distribution | BP-7.2.2 | R1 | Manual and weather-fed logs; sensor feed is U-22 (R4) |
| Toolbox Talks and inductions: digital attendance sign-off | BP-7.3.1 | R1 | R1: the presenter records attendance by worker-record reference, and labourers can also sign at an enrolled kiosk or scanner device (L-053, ADR-0010 Amendment 1, which supersedes the R2 split of D6). Labourers never log in. Multilingual content (U-11) is R2 |
| Safety walks and observations: unsafe act / unsafe condition with instant corrective-action assignment | BP-7.3.2 | R1 | Drawing pins (U-05) for location. Labourers do not report hazards from a device: the foreman raises the observation for the crew |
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
| Authority inspection visit record: date, result, report, comments as actions, re-inspection, visible to all parties | L-045 (research `uae-approvals-and-inspections.md`, implication 6) | R1 | Rules R-56 to R-58. Authorities stay record-only parties (L-040). The contractor-side party whose scope is inspected records it |
| Soil investigation record: laboratory with accreditation number, geotechnical engineer licence, borehole plan, consultant witness | Research `uae-approvals-and-inspections.md`, implication 7 | R1 | Rules R-59 and R-60. Separate from the foundation and pile test logs (BP-6.3.3) |
| Recurring third-party certificates for cranes, hoists, scaffolds and pressure vessels | Research `uae-approvals-and-inspections.md`, implication 12 | R2 | Rules R-61 and R-62. Extends the valid-certificate check in R-24 and R-25. Plant held in spec 06 keeps its certificate there |
| HSE staffing minimums (safety officer grades by employees per shift) as rule-pack data | Research `uae-g10-project-organisation.md`, implication 6 | R2 | Rule R-63. Content is UNVERIFIED (UAE-11), so the mechanism ships empty |
| Taking-Over Certificate (handover) with its readiness checklist | BP-15.2.2 | R4 | Publishes the TOC events. Any retention release is computed in spec 05/07. The defects liability period clock is not modelled (L-049). **Proposed:** TOC earlier than R4 if a pilot needs it (section 13) |
| O&M manuals, as-built drawings, spare-parts receipts, training logs, handed over to the project owner | BP-15.3.1 | R4 | |
| Warranty and Decennial Liability register: 10-year statutory, 10 to 25 year waterproofing/roofing/curtain wall, 1 to 5 year MEP | BP-15.3.2 | R4 | Articles 821 to 824 of Federal Decree-Law 25 of 2025 (spec 05 UAE-19; section 7, UAE-8). The register is a set of handover documents only: no post-handover alerts (R-47) |
| DLP helpdesk: defect notifications, SLA tracking, defect vs wear-and-tear | BP-15.4.1 | Out of scope for now (L-049) | The year after handover is decided case by case per customer. Not specified in this module. |
| Defects Liability Certificate and final account: final variation settlement, release of remaining 5% retention, return of performance bond | BP-15.4.2 | Out of scope for now (L-049) | Same ruling as BP-15.4.1. Not specified in this module. |

### 2.2 Upgrade coverage

| Capability | Upgrade | Release | Notes |
| --- | --- | --- | --- |
| Multilingual TBT, induction and safety notice content: Urdu, Hindi, Bengali, Malayalam, Tagalog, Nepali, plus English and Arabic | U-11 | R2 | R1 stores language per content item and supports English and Arabic only |
| Competency-aware permits (valid certificates) and crane-inspection-aware lifting permits | U-21 | R2 | Needs worker certificate data (spec 06 workforce, R3). Until then R2 uses manually entered permit-holder competency |
| IoT and telematics: concrete maturity sensors, noise and dust monitors, equipment telematics, time-lapse cameras | U-22 | R4 | Ingest API and time-series store designed to accept the feeds. Not built before R4 |
| COBie handover export of assets, warranties, O&M data to the project owner | U-28 | R4 | Section 10. The FM operator is only an optional named recipient of handover documents (L-042). Entity `facility_asset` (`FAS-`) |
| Embodied-carbon dashboard for concrete and steel from delivery data with EPD references | U-29 | R4 | Needs delivery data from spec 06 |

Consumed platform upgrades (not redefined here): U-01 attachments, U-03
approval engine, U-04 My Work, U-05 drawing pins, U-06 QR, U-07 forms builder,
U-14 signatures, U-17 weather auto-capture (feeds heat-stress logs).

## 3. Users, roles and permissions

Authorisation follows ADR-0005 and L-026: **the role grants actions;
attribute conditions narrow scope.** Permissions are `resource:action` entries
in the platform catalogue (spec 01). This spec contributes the entries named
below. Labourers are personnel records, not users (ADR-0005). They never log in,
and they do not report hazards or incidents from any device: the foreman raises
an HSE observation for the crew, with an optional `reported_on_behalf_of` worker
or crew field (owner ruling, 2026-12-07). In R1 the presenter records toolbox-talk
and induction attendance against the worker-record reference, and labourers
can also sign at a registered kiosk or scanner device (L-053, ADR-0010 Amendment 1). ADR-0010 owns the device
and QR design, spec 06 the device registry, and spec 01 the credentials and
ingest. A printed or fixed QR code always needs sign-in: an anonymous scan shows
nothing (ADR-0010 D2, as amended).

### 3.1 Roles by party

| Party | Roles used in this module |
| --- | --- |
| Owner / developer | Project director, development manager (approve, monitor, accept taking over) |
| Consultant / PMC | Resident engineer (RE), discipline inspector, QA/QC reviewer, HSE adviser, commissioning engineer |
| Main contractor | Project manager, QA/QC manager, QA/QC engineer, site engineer, lab technician, HSE manager, HSE officer, PTW issuer, PTW authoriser, timekeeper, close-out coordinator |
| Subcontractor | Package manager, foreman, site engineer, HSE representative |
| Third-party organisation | Testing laboratory (including the geotechnical laboratory), NDT contractor, third-party inspection body, authority-approved inspector (added as participants with limited scope) |
| Authority (indirect) | Not a user. Notification, permit and inspection-visit records are tracked by the product. Inspection visits are recorded by the contractor-side party whose scope is inspected |

### 3.2 Action matrix

Legend: **C** create, **V** view, **E** edit, **S** submit, **R** review or inspect, **A** approve or reject, **X** close, **O** export. A blank means no access. "own" means the actor's organisation only. "scope" means the attribute conditions below. All entries are deny-by-default.

| Resource | Developer | Consultant | Main contractor | Subcontractor | Scope conditions |
| --- | --- | --- | --- | --- | --- |
| ITP template / ITP instance | V, A (hold point selection) | V, R, A | C, E, S, V | V (own packages) | Project; discipline; `wbs_node` (package) |
| WIR / MIR | V | V, R, A (inspect result) | C, E, S, V, X (after result) | C, E, S, V (own) | Project; discipline; location; state `Submitted` and assignee for inspect |
| NCR | V, A (cost/back-charge visibility) | C, V, R, A (accept CAPA, close) | C, E, S (response), V | V, E, S (response, own) | Project; party of responsibility; sensitivity of cost fields |
| Lab test record | V | V, R | C, E, S, V | V (own) | Project; lab org may create only for tests assigned to it |
| PTW | V | V (HSE adviser may suspend) | C, S, R, A (issue, renew, close) | C, S (request, own) | Project; permit type; location; issuer must be authorised for the permit type |
| TBT / induction | V | V | C, E, S, V | C, S, V (own) | Project; language |
| Safety observation | C, V | C, V | C, E, S, V, X | C (foreman, for the crew), V, E, S (assigned actions, own) | Project; location |
| Incident | V | V, R | C, E, S, V, X | C, S (report), V (own) | Project; severity; sensitivity (injured person identity is masked from parties without need) |
| HSE KPI dashboard | V | V | V, O | V (own) | Project; organisation |
| Sustainability credit / waste / env. log | V, A | V, R, A | C, E, S, V | V, E, S (own) | Project; scheme |
| T&C record | V | R, A (witness) | C, E, S, V | C, E, S (own system) | Project; system; discipline |
| Snag | C, V, X (accept) | C, V, R, A (verify) | C, E, V, X | V, E (rectify, own trade) | Project; location; trade |
| Authority inspection visit | V, comment | V, comment | C, E, S, V (the host, whose scope is inspected) | C, E, S, V (as host for its own package) | Project; location. Visible to every project party (L-045). Only the contractor-side host records, uploads the report and closes actions. The consultant and the developer view and comment |
| Soil investigation record | V | C, E, S, V, R (witness) | V | V (own package) | Project; plot; the laboratory organisation may create only the investigation assigned to it |
| Third-party certificate | V | V, R | C, E, S, V | C, E, S, V (own equipment) | Project; equipment type; organisation |
| TOC | A (accept) | C, R, A (certify) | C, S (request) | V | Project; state |
| Warranty / O&M / close-out item | V, A | V, R | C, E, S, V | C, E, S (own) | Project; `wbs_node` (package) |

### 3.3 Permission catalogue

Adopted into spec 01 §3.3 on 2026-12-07. This spec uses only names in that catalogue. Other needs are listed as catalogue requests in section 13.2.

### 3.4 Scope

- **Project-scoped:** every record in this module belongs to one project.
- **Organisation-scoped:** ITP templates, TBT and induction content libraries, competency matrices (spec 06), credit catalogues and checklist templates can be owned by an organisation and reused across its projects. Project copies are versioned snapshots.
- **Field sensitivity** (ADR-0005 field-level controls) is defined in section 3.5.
- **Four-eyes rules enforced by the policy service:** the person who issues a PTW cannot be the same person who authorises it for permit types that require two roles. A WIR cannot be inspected by the person who raised it. An NCR cannot be closed by the person who raised the CAPA.

### 3.5 Field sensitivity

Sensitivity classes: **P** personal data (UAE PDPL, field encryption and access
logging per ADR-0005), **H** health data (also personal, stricter), **C**
commercial, **I** internal. Everyone else sees the masked form. Every unmasked
view of a P or H field is written to the audit log with user, purpose and time.
Roles below are the defaults a tenant can tighten but not loosen below the
statutory duty to inform authorities.

| Field | Entities | Class | Masked form shown to others | Roles that see it unmasked (permission) |
| --- | --- | --- | --- | --- |
| Injured-person identity (name, Emirates ID, passport, photo, nationality, contact) | `incident`, investigation, notification forms | P | Anonymous reference (for example `Worker A-17`), trade and employing organisation | Employer's HSE manager and HSE officer, incident investigator, consultant HSE adviser on that project (`incident:view_person`) |
| Medical certificates, treatment details, diagnosis, lost-day medical basis | `incident` attachments, `incident` medical section | H | "Medical record on file", injury class and lost-day count only | Employer's HSE manager and the employer's designated medical or HR officer (`incident:view_person`); authority forms are produced from the unmasked data by the HSE manager |
| Worker ID documents and numbers (passport, Emirates ID, visa, labour card) | PTW team list, TBT/induction attendance, worker record references | P | Name, trade, employer, competency and induction validity (valid or expired), no ID numbers | Employing organisation's HR or timekeeper and HSE manager (workforce permissions in spec 06). PTW issuers and inspectors never see ID numbers |
| Heat-stress or illness case details for a named worker | `heat_log` entries naming a worker, `incident` | H | Counts per location and day only | Employer's HSE manager and medical officer |
| Witness statements and investigation drafts | `incident` investigation | I (confidential until closed) | Hidden until investigation is `Closed` | Investigator, HSE manager, consultant HSE adviser (`incident:investigate`) |
| NCR cost estimate and back-charge amount | `ncr`, `backcharge_link` | C | Field hidden; NCR shows "Back-charge: Yes or No" only | Contractor PM, QS and QA/QC manager; developer and consultant with `ncr:view_cost`; a subcontractor sees only its own amounts |
| NCR responsible-party performance scoring (feeds U-27) | `ncr`, scorecards | C | Hidden | Contractor PM and procurement roles (spec 06) |
| Lab-test commercial fields (test fees, supplier price on MIR) | `lab_test`, `mir` | C | Hidden | Contractor QS or procurement; not shown to the testing laboratory or other subcontractors |
| Statutory notification content and authority reference numbers | `incident_authority_notice` | I | Status and deadline only | HSE manager, PM, consultant HSE adviser |
| Warranty prices and insurance terms | `warranty` | C | Hidden | Developer, contractor PM, close-out coordinator |

## 4. Domain model

All entities are tenant-owned (`tenant_id` of the project host, ADR-0005) with
RLS. Every entity carries `project_id`, `created_by`, `created_at`, `row_version`, a `ref` in the platform numbering format and the
rest of the common envelope (spec 01 §4.1). Participants from other
organisations appear through their `organisation_id`. Names and IDs follow
`docs/product/GLOSSARY.md`. A place is always a `location_ref` to an `lbs_node`
(glossary C-30). Trade and discipline are foreign keys (`trade_id`,
`discipline_id`) to the reference lists owned by spec 01 (C-15). Money is stored
as `<name>_minor` plus `currency` (C-33). Alone, the word `permit` means an
authority permit (spec 02); a permit to work is always `ptw` (C-4), and
"permit holder", "permit types" and "renewal" in sections 5.5 and 6.3 refer to
the PTW.

### 4.1 Entities and numbering

| Entity | Key fields | Numbering |
| --- | --- | --- |
| `itp_template` | `trade_id`, `discipline_id`, checklist items, point list, standard references, owner org, `template_version` | `ITPT-<org>-<seq>` |
| `itp` (instance) | `template_version`, project, `wbs_node_id` (package or activity), optional `schedule_activity_id` (R2), spec clause, points[] | `ITP-<project>-<seq>` |
| `itp_point` | step, type (Hold, Witness, Surveillance), responsible party, criteria, release rule, notice hours | child of `itp` |
| `wir` | itp point link (optional with `no_itp_reason`, R-52), `wbs_node_id`, `discipline_id`, `location_ref`, drawing revision, checklist result, inspection date/time, result (Approved, Approved with comments, Rejected), signatures | `WIR-<project>-<seq>`; resubmission suffix `-R1` |
| `mir` | PO/delivery ref, material submittal (MAS) link, brand, model, batch/heat number, quantity, damage notes, result | `MIR-<project>-<seq>` |
| `ncr` | source (WIR, MIR, audit, lab test, observation, authority inspection), category, severity, responsible party, description, root cause category and narrative, disposition (Rework, Use as is, Repair, Reject), due date | `NCR-<project>-<seq>` |
| `capa` | ncr link, corrective action, preventive action, owner, due date, effectiveness check date | `CAPA-<project>-<seq>` |
| `backcharge_link` | ncr link, `back_charge_id` (spec 05, from R2), `no_backcharge_reason`, `estimated_cost_minor`, `currency`, status | link row |
| `lab_test` | test type, sample/set id, location, material and batch, lab org, tested date, age (days), results[], specified value, pass/fail, certificate | `LAB-<project>-<seq>` |
| `cube_set` | pour card link, mix id, sample date, cube count, ages to test, results by age | `CUBE-<project>-<seq>` |
| `mtc` | supplier, heat/lot number, grade, standard, certificate, link to MIR | `MTC-<project>-<seq>` |
| `ptw` | type, location, description, valid from/to, renewal schedule, hazards and controls, permit holder (org, named person), team[] (R1: name, employer, `trade_id`; R2: `worker_id`), issuer, authoriser, conditions, linked RAMS/rigging plan, isolation/gas-test readings | `PTW-<project>-<type>-<seq>` |
| `ptw_renewal` | ptw link, renewal date, conditions re-checked, signatures | child of `ptw` |
| `heat_log` | date, time, location, source (manual, weather feed, sensor), dry-bulb, humidity, heat index and/or TWL, controls active, rest/hydration counts | `HEAT-<project>-<date>-<seq>` |
| `midday_schedule` | project, effective period, ban window, planned exemption work, exemption basis, approvals | `MDB-<project>-<year>` |
| `midday_check` | date, location, workers present in window, exemption in force (ref), outcome | child of schedule |
| `tbt` | topic, language(s), content version, date, `location_ref`, presenter, attendees[] (R1: `worker_id` and `assurance`, plus the device id for a kiosk or scanner signature; a presenter entry carries `assurance` = `presenter_asserted`) | `TBT-<project>-<seq>` |
| `induction` | content version, language, date, worker (R1 named person; R2 `worker_id`), result, validity | `IND-<project>-<seq>` |
| `observation` | type (Unsafe Act, Unsafe Condition, Good Practice), category, risk rating, `location_ref`, raised_by (a user), `reported_on_behalf_of` (optional worker or crew), assignee, action, due date | `OBS-<project>-<seq>` |
| `incident` | class, date/time, location, persons (masked), description, immediate actions, severity, lost days, notifications[], investigation, root cause, status | `INC-<project>-<seq>` |
| `incident_authority_notice` | incident link, authority, deadline (computed), sent_at, method, reference no., acknowledgement | child of `incident` |
| `man_hours` | project, organisation, period, hours worked, headcount | `MH-<project>-<period>` |
| `green_scheme`, `green_credit`, `green_evidence` | scheme (Al Sa'fat, Estidama, LEED, WELL, Mostadam), category, credit, mandatory flag, points target/achieved, owner, evidence links, sign-off | `GCR-<project>-<seq>` |
| `waste_log`, `waste_manifest` | waste stream, quantity, segregation bay, hauler, disposal facility, manifest number, authority reference | `WST-<project>-<seq>` |
| `env_reading` | parameter (noise, dust, dewatering discharge), location, value, unit, limit, permit link, source (manual, sensor) | `ENV-<project>-<seq>` |
| `embodied_carbon_line` | material, delivery link, quantity, EPD reference, factor, kgCO2e | `EC-<project>-<seq>` |
| `tc_system`, `tc_checklist`, `tc_test` | system (HVAC, fire, BMS...), checklist items, results, witnesses, certificate | `TC-<project>-<system>-<seq>` |
| `snag_list`, `snag` | `location_ref` (with drawing pin), `trade_id`, assignee, priority, photos/video, due date, rectified/verified by | `SNAG-<project>-<seq>` |
| `toc` | scope (whole or sectional), date, conditions, outstanding-items schedule, signatures | `TOC-<project>-<seq>` |
| `closeout_item` | category (O&M, as-built, spares, training), system or `facility_asset`, required flag, status, document links | `CLO-<project>-<seq>` |
| `facility_asset` | tag, type, `location_ref`, manufacturer, model, serial, COBie fields (not `plant_asset`, spec 06) | `FAS-<project>-<seq>` |
| `warranty` | `facility_asset` or element, type (statutory, waterproofing, roofing, curtain wall, MEP), start trigger, duration, provider, conditions, expiry, `civil_code_regime` (old or new, R-53), article reference resolved from rule pack | `WAR-<project>-<seq>` |
| `authority_inspection` | project, authority (catalogue, spec 02), inspection kind, `location_ref`, host organisation (`obtained_by`, a contractor-side party) and host user, scheduled date, held date, inspector name (free text, authority staff are not users), result (Passed, Passed with comments, Failed, Not held), report attachment, authority reference (optional), linked permit (spec 02, optional), `re_inspection_of` (optional), status | `AUI-<project>-<seq>` |
| `authority_inspection_action` | inspection link, comment text, owner, due date, status, closure evidence | child of `authority_inspection` |
| `soil_investigation` | project, plot or location, laboratory organisation, laboratory accreditation body and number, laboratory licence reference, geotechnical engineer name and licence reference, borehole plan attachment, borehole count and depths, report date, consultant witness (user) and witness date, report attachment, linked permit submission (spec 02), status | `SOIL-<project>-<seq>` |
| `third_party_certificate` | equipment type (crane, hoist, scaffold, pressure vessel, rigging, other), asset reference (spec 06 `plant_asset` where it exists, otherwise an identifier and location), inspection body and accreditation reference, inspection date, valid until, interval applied, certificate attachment, status (Valid, Due soon, Expired, Superseded) | `TPC-<project>-<seq>` |
| `hse_staffing_rule`, `hse_staffing_check` | Rule (rule-pack data): jurisdiction, role grade (senior safety officer, safety officer, safety inspector), employees-per-shift band, required count, source, effective dates. Check: project, organisation, date, employees on shift, required, named and qualified, shortfall | Rule key; check `HSC-<project>-<date>-<seq>` |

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
    INCIDENT ||--o{ INCIDENT_AUTHORITY_NOTICE : notifies
    TBT }o--o{ WORKER : "signed by (R2; R1 named persons)"
    SNAG }o--|| SNAG_LIST : in
    TOC ||--o{ SNAG : "outstanding at"
    FACILITY_ASSET ||--o{ WARRANTY : has
    FACILITY_ASSET ||--o{ CLOSEOUT_ITEM : documented_by
    AUTHORITY_INSPECTION ||--o{ AUTHORITY_INSPECTION_ACTION : "comments become"
    AUTHORITY_INSPECTION }o--o| AUTHORITY_INSPECTION : "re-inspection of"
    THIRD_PARTY_CERTIFICATE }o--o| PTW : "prerequisite for"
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
| PTW / renewal | RAMS, rigging plan, gas-test reading, isolation certificate | Named persons (R1) or worker records (R2, spec 06 `workforce`), plant certificate (spec 06), location | Required |
| TBT / induction | Signed sheet scan, presentation, voice note | Worker records, project | Site area |
| Observation | Photos, video, voice note | Location pin, assignee, incident if escalated | Required, with pin |
| Incident | Photos, statements, medical certificates, authority forms | PTW, observation, worker, investigation, NCR | Required |
| Green credit / waste / env | Evidence files, manifests, calibration certificates | Materials, deliveries, permits | Site area or building |
| T&C | Test sheets, certificates, instrument calibration | Assets, systems, snags | Room/zone |
| Snag | Photos and videos with annotations | Drawing pin, trade, TOC | Required, with pin |
| TOC | Signed certificate, schedule of outstanding items, authority completion certificates | Snags, authority-approvals gate (spec 02) | Project or section |
| Authority inspection visit | Authority report, photos, correspondence | Permit (spec 02), WIR, NCR, drawing pin | Required |
| Soil investigation | Report, borehole plan, laboratory accreditation, engineer licence | Permit submission (spec 02), consultant witness | Plot or borehole points |
| Third-party certificate | Inspection certificate | Equipment or plant asset, PTW, location | Equipment location |
| Warranty / O&M / close-out | Warranty documents, manuals, as-builts, spares receipts | Facility asset, supplier, subcontract | Facility asset location |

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

### 5.0 Engine registrations, work items and published events

Names follow `docs/product/INTEGRATION_MAP.md`. Event transport is decided in a
future ADR-0013 and is referenced here only.

| Record | Template key | Work items published to My Work (E-03) |
| --- | --- | --- |
| ITP approval | `04.itp_approval` | Review ITP (consultant), revise ITP (contractor) |
| WIR | `04.wir_inspection` | Inspect WIR (inspector), resubmit rejected WIR (requester), close comment actions |
| MIR | `04.mir_inspection` | Inspect delivery (inspector) |
| NCR | `04.ncr_capa` | Acknowledge NCR, submit RCA and CAPA, accept CAPA, re-inspect |
| PTW | `04.ptw` | Issue, authorise, renew daily, close |
| Incident | `04.incident` | Classify, notify authority before deadline, investigate, verify actions |
| Snag | `04.snag` | Rectify, verify, accept |
| TOC | `04.toc` | Inspect for taking over, certify, accept |

| Event | Name | Release |
| --- | --- | --- |
| E-27 | `wir.result_recorded` | R1 |
| E-28 | `hold_point.released` | R1 |
| E-29 | `mir.result_recorded` | R3 (spec 05 in R2 uses manual evidence) |
| E-30 | `ncr.issued` | R1 |
| E-31 | `ncr.closed` | R1 |
| E-32 | `ncr.backcharge_requested` | R2 |
| E-33 | `incident.reported` (no personal data) | R1 |
| E-34 | `ptw.status_changed` | R1 |
| E-35 | `induction.status_changed` | R1 |
| E-36 | `snag_list.closed` | R4 |
| E-37 | `toc.certified` | R4 |
| E-38 | `toc.accepted` | R4 |
| E-39 | `dlc.certified` | Out of scope (L-049). Leader to remove from `INTEGRATION_MAP.md` |
| E-40 | `closeout.readiness_changed` | R4 |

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
| Submit | Contractor QA/QC (`itp:edit`) | none | Version, point list hash | Consultant QA/QC |
| Approve / Reject | Consultant RE (`itp:approve`) | 5 working days; reminder at 3; escalate to developer representative at 7 | Decision, comments, signature | Contractor |
| Activate | Contractor QA/QC | none | Linked activity, spec clause | Site team, planner |
| Supersede | Consultant RE | none | Old and new version link | Everyone with open WIRs on it |

### 5.2 WIR and MIR (multi-party inspection)

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Submitted: contractor submits (checklist complete)
    Submitted --> Scheduled: consultant inspector accepts and sets slot
    Submitted --> Returned: consultant returns as incomplete
    Returned --> Draft: requester corrects
    Scheduled --> Inspected: inspector records checklist
    Inspected --> Approved: result Approved
    Inspected --> ApprovedWithComments: result Approved with comments
    Inspected --> Rejected: result Rejected
    ApprovedWithComments --> Approved: all comment actions closed and accepted by inspector
    Rejected --> Draft: requester rectifies then resubmits (new revision R1, R2)
    Rejected --> NCRRaised: inspector raises NCR
    Approved --> Closed
    Closed --> [*]
    NCRRaised --> [*]
```

| Transition | Who | SLA (default) | Notification |
| --- | --- | --- | --- |
| Submit | Contractor foreman or engineer (`wir:submit`) | Must be submitted at least the notice hours set on the ITP point before the planned inspection | Assigned consultant inspector (by discipline and location) |
| Accept / schedule | Consultant inspector | Acknowledge in 4 working hours | Requester |
| Record result | Consultant inspector (`wir:inspect`; hold point also needs `wir:release_hold`) | Inspect on or before requested slot, otherwise flagged overdue | Requester, QA/QC manager, developer if hold point and delayed more than 24 hours |
| Resubmit | Requester | none | Same inspector by default |
| Raise NCR | Inspector | none | Responsible party, QA/QC manager |

`ApprovedWithComments` **releases** an ITP hold point and lets dependent work
proceed. Each comment becomes a tracked action (`wir_comment_action`) with an
owner and due date. All comment actions on an element must be closed before the
next WIR or hold-point inspection of the same element can be scheduled (R-51).
A WIR with open comment actions cannot move to `Closed`.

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
| Accept | Consultant RE (`ncr:accept_capa`) | 3 working days | Disposition fixed. If responsible party is a subcontractor, offers creation of a back-charge (spec 05) |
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
| Request | Permit holder (contractor, naming the subcontractor doing the work, `ptw:submit`) | At least the project's lead time before work (default: previous day for lifting and deep excavation) | Hazards, controls, team list |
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
    [*] --> Reported: any signed-in user reports (a site QR opens sign-in)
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
| Report | Any signed-in user including subcontractor. A foreman reports for a labourer or crew (labourers have no login and no kiosk reporting) | Immediately (mobile; a QR on site opens sign-in) | Auto-creates draft with location, time, weather snapshot |
| Classify | HSE officer (`incident:investigate`) | 2 hours | Class (near miss, first aid, medical treatment, LTI, fatality). Fatality and serious classes push to HSE manager, PM, developer and consultant immediately |
| Notification pending | System | Deadline from rule pack per authority (R-37) | Countdown shown on record and in My Work |
| Notified | HSE manager (`incident:notify_authority`) | Before deadline | Authority, method, time, reference number, submitted form attached |
| Investigate | Assigned investigator | Default 7 days for LTI and above, 30 days for others | Root cause, contributing factors |
| Close | HSE manager | After all actions verified | Lost days frozen, feeds KPIs (section 6) |

Note: the incident record shows the injured person's name only to users with
`incident:view_person`; everyone else sees an anonymised reference.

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
| Rectify | Assigned trade (`snag:fix`) | Priority 1: 3 days, 2: 7 days, 3: 14 days | Photo proof mandatory (R-44) |
| Verify | Contractor QA/QC (`snag:verify`) | 2 working days | |
| Accept | Consultant or developer (`snag:close`) | 3 working days | Counts to the TOC readiness list |

### 5.8 Taking-Over Certificate

```mermaid
stateDiagram-v2
    [*] --> Requested: contractor requests TOC (completion checklist ready)
    Requested --> UnderInspection: consultant inspects
    UnderInspection --> Certified: consultant certifies
    UnderInspection --> Refused: outstanding items block
    Refused --> Requested: contractor re-requests
    Certified --> Accepted: developer accepts taking over
    Accepted --> [*]
```

| Transition | Who | Rule |
| --- | --- | --- |
| Request TOC | Contractor PM (`toc:submit`) | Blocked while any hold point on the project's ITPs is unreleased, any critical-category snag is open, a required T&C certificate is missing, or the authority-approvals gate is not met (R-45) |
| Certify | Consultant RE (`toc:certify`) | Date of completion recorded; schedule of outstanding items attached |
| Accept | Developer (`toc:approve`) | Records acceptance. Emits `toc.accepted` (E-38). The platform ends here (L-042, L-049) |

### 5.9 Authority inspection visit

An authority visit (a municipality, civil defence or utility inspection, a structural or piling inspection) is recorded as one `authority_inspection`: Scheduled, Held (or Not held), Result recorded (Passed, Passed with comments, Failed). Each authority comment becomes an action with an owner and due date. A re-inspection is a new linked record. The record is visible to every project party (R-56 to R-58). The authority is not a user (L-040). The contractor-side party whose scope is inspected (the main contractor, or a subcontractor for its own package) hosts the visit, records what the authority did and uploads the report. The consultant and the developer view the record and can comment on it, but do not record it.

## 6. Business rules and validations

Each rule is testable. Cross-module integrity rules (VISION principle 9) are
marked **[X]**.

### 6.1 ITP, inspections and NCR

- **R-1 [X]** A Hold Point requires a recorded release (result `Approved` or `Approved with comments`) by a user with `wir:release_hold` from the party named on the point (consultant or third party) before the dependent `wbs_node` can take a progress entry above 0 or a DSR work line can claim it (R1, through port P-01 `ProgressGate`; spec 03 sets `actual_start` on the first entry above 0, G-25), before a dependent schedule activity can start (R2), before a pour card can be set to `Pour approved`, and before any WIR for a later ITP step can be submitted. The release is published as E-28 `hold_point.released`.
- **R-2** A Witness Point notifies the named witness at the notice period set on the point. If the notice period has elapsed and the witness did not attend, the contractor may mark the point `Proceeded after notice`. The system records the notice time and no-show, and the consultant is notified. A Witness Point never blocks work after notice has been given and the notice period has run.
- **R-3** A Surveillance Point never blocks. It records an optional inspection and counts toward the surveillance coverage KPI.
- **R-4** An ITP can be activated only if it is `Approved` and every point has a responsible party and acceptance criteria.
- **R-5 [X]** A WIR can only be submitted against an ITP point whose predecessor Hold Points are released, and which references the current published drawing revision (spec 02). A WIR that references a superseded revision is blocked with the current revision shown (port P-03 `DrawingCurrency.status`, event E-09).
- **R-6** A WIR `Rejected` result blocks the next ITP step. Resubmission creates revision `-R<n>` linked to the previous one and keeps all history.
- **R-7** The WIR checklist is instantiated from the ITP template and cannot be submitted with an unanswered mandatory item. Each answer is Yes, No or N/A, and `N/A` needs a reason.
- **R-8** Inspector assignment follows discipline and location scope (ADR-0005). A WIR can be inspected only by a user with a matching attribute scope who is not the requester.
- **R-9** A WIR must carry a location and, for concrete pour cards and waterproofing, at least one geotagged photo (U-18).
- **R-10** A pour card WIR includes concrete mix, slump, temperature, truck tickets and cube set creation. The cube set is created automatically and test due dates are computed (R-18).
- **R-11** MIR checks: brand, model and batch must match the approved MAS (spec 02, event E-11 `submittal.approved`). A mismatch cannot be approved; it can only be rejected or sent for MAS revision.
- **R-12 [X]** A MIR that is not `Approved` blocks the matching goods receipt (spec 06 `supply-chain`, event E-29) from entering usable stock. Rejected material is quarantined and linked to an NCR.
- **R-13** A rejected MIR with damage or non-compliance creates a quarantine flag on the batch. Issuing quarantined stock to a WIR is blocked.
- **R-14** Every NCR has a severity (Minor, Major, Critical), a responsible party and a disposition before `Accepted`.
- **R-15** The NCR due date for RCA/CAPA follows severity (section 5.3) unless the issuer sets a shorter date with a reason.
- **R-16** An NCR cannot leave `RCAProposed` without a root cause category (Material, Method, Workmanship, Design, Supervision, Equipment, Environment, Documentation) and a narrative of at least one sentence in the language of the responsible party.
- **R-17 [X]** If the NCR responsible party is a subcontractor, the NCR must carry either a link to a back-charge (spec 05) or the explicit decision `No back-charge` with a reason by the QA/QC manager before it can close. **R1 behaviour (G-24):** the decision `No back-charge`, or a recorded `estimated_cost_minor` with `currency`, satisfies this rule. From R2 the link points at the spec 05 back-charge record, and E-32 `ncr.backcharge_requested` starts that workflow.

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
- **R-30** A midday exemption requires a basis from the allowed list in the rule pack (statutory, UAE-1), the work description, the location and the controls applied (shade, water, shorter shifts). **Product policy, not a MoHRE rule:** the exemption must be approved by the HSE manager and lasts at most one day, after which it must be renewed. MoHRE sets neither the approver nor the duration.
- **R-31** A heat-stress log entry requires location, time and at least one reading (dry-bulb, humidity or heat index, or TWL). Threshold bands and the required controls per band are rule-pack data per jurisdiction. The product must never display a threshold that has no cited source (section 7, UAE-3).
- **R-32** A TBT can be closed only with at least one attendee and a presenter. Labourers do not log in. **R1:** the presenter records attendance by worker-record reference (the `project_person` roster of the staff-documents design, G-26), and the entry carries `assurance` = `presenter_asserted`. **R1:** attendance can also be signed at a registered scanner device or enrolled kiosk (L-053, ADR-0010 Amendment 1). The device and its attendance events are owned by spec 06 and `docs/design/06-site-attendance.md`. A "QR touchpoint" is a registered scanner device reading the worker's card (ADR-0010 D3); scanning a session QR with an unregistered personal phone is not accepted. A kiosk signature is accepted only while the session is open, at the session's location, for a worker deployed on the project. Each entry records `assurance` (`device_verified`, `attended_qr`, `unattended_qr`, `vendor_asserted` or `presenter_asserted`), the device id (when there is one) and the content version hash in its audit entry. Presenter-recorded entries carry `assurance` = `presenter_asserted` and count for TBT attendance; they are not accepted as evidence on safety-critical rosters (R-33).
- **R-33 [X]** A worker without a valid site induction cannot be shown as `Authorised` on a PTW team list. Because devices ship in R1 (L-053), safety-critical rosters (PTW team lists, muster) accept only `device_verified` or `attended_qr` evidence; `unattended_qr` and `presenter_asserted` are not enough on their own (ADR-0010 D3). Where a site has no enrolled device, a person with no device evidence is not shown as present on a safety-critical roster, and the team list is marked "no device evidence".
- **R-34** A TBT or induction content item has a language. The product warns when a session has more than the configured share of attendees whose preferred language has no available version (from R2, U-11).
- **R-35** An observation raised as `Unsafe Condition` with risk rating High creates an action with a due date of at most 24 hours (default) and notifies the responsible foreman and the HSE officer. A closed observation needs a photo of the corrected condition. Labourers do not raise observations from any device: the foreman raises the observation for the crew, may set `reported_on_behalf_of` (a worker or crew), and is recorded as its author in the audit entry.

### 6.5 Incidents and KPIs

- **R-36** Incident class definitions are explicit and versioned in project configuration: near miss; first aid; medical treatment; restricted work; lost time injury (LTI: one or more full days away after the day of injury, default definition, configurable; the UAE authority definition is **UNVERIFIED**); fatality. The product records the definition used on each KPI report.
- **R-37** A notifiable incident class must have, for each authority required by the rule pack, an `incident_authority_notice` row with a computed deadline. Closing the incident is blocked while a required notification has no `sent_at`.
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

### 6.7 Taking over (R4, snagging R1)

- **R-44** A snag cannot be set `Rectified` without at least one photo taken after the snag was logged (EXIF or server time later than the log time).
- **R-45 [X]** TOC request is blocked while: any hold point on active ITPs is unreleased; any Critical-category snag is open; any required T&C certificate for a system in scope is missing; or the **authority-approvals gate** (spec 02 R-43) is not met. The gate requires, as recorded and approved items: the building completion certificate, the Civil Defence certificate and the utility connections (electricity, water, sewerage, telecom and cooling where they apply to the project), as the project's rule pack lists them for the emirate and project type. This spec calls the gate through a port and does not hold the list (design: `docs/design/authority-approvals-and-inspections.md`, not yet on main). An item whose source is UNVERIFIED shows "to be confirmed" and does not block. Non-critical open snags go onto the schedule of outstanding items attached to the TOC.
- **R-46** Withdrawn (L-049). The defects liability period clock is not modelled. A sectional TOC still records its own completion date.
- **R-47** Warranties and `facility_asset` records are handover documents only: they are collected, checked and listed in the handover pack. The warranty start date for each warranty can be the TOC date, the asset commissioning date or a manual date, per warranty type. There are no post-handover expiry alerts and no asset QR code (L-042, L-049).
- **R-48** Withdrawn (L-049). There is no defects liability certificate.
- **R-49 [X]** O&M, as-built and training evidence required by the close-out checklist must be complete before the handover pack is issued. Missing items are listed in the pack and in the readiness flag (event E-40, spec 05/07 consume it). The flag is not tied to a final account (L-049).
- **R-50** COBie export rejects `facility_asset` rows with missing required fields and lists them (section 10).

### 6.8 Rules added after leader review

- **R-51** When a WIR is `Approved with comments`, each comment becomes a `wir_comment_action` with owner and due date. While any comment action on an element is open, a new WIR or hold-point inspection for that element cannot be scheduled, and the WIR cannot be `Closed`. The hold point itself stays released.
- **R-52** A WIR may be created without an ITP link (work not covered by an ITP) only with a mandatory `no_itp_reason`. Such a WIR gets a generic checklist for its discipline, cannot release a hold point, and is flagged on the QA/QC dashboard in a "WIRs without ITP" tile with count by discipline and subcontractor. The consultant can respond by requesting an ITP for that activity, which links the WIR retroactively.
- **R-53 [X]** Every warranty and decennial-liability record carries `civil_code_regime` (`1985 Civil Code` or `2025 Civil Transactions Law`), chosen from the contract date and the delivery date per the transition rule in the rule pack (UAE-8). The article reference, limitation period and subcontractor-recourse behaviour shown on the record are resolved from the rule pack through that field, never hard-coded. A record whose regime cannot be resolved shows "Regime not set" and cannot be exported to the taking-over and close-out pack.
- **R-54** Withdrawn (L-049). There is no DLP ticket. A defect found before handover is a snag, a WIR comment or an NCR.
- **R-55** A QR code that opens a record in this module (a location) always leads to sign-in. An anonymous scan shows no record data and no existence signal (ADR-0010 D2, as amended).

### 6.9 Rules added for authority inspections, soil investigation, third-party certificates and HSE staffing

- **R-56** **Authority inspection record.** Each visit records the authority, the inspection kind, date, host and result. Only the contractor-side host records it. A result other than Not held needs the uploaded authority report, otherwise the request is refused with `AUTHORITY_REPORT_REQUIRED`. A Failed or Passed with comments result offers an NCR or a re-inspection. The record is visible to every project party, including the developer (L-045), and carries no fee or contract sum. Authority staff are named in free text because they are not users (L-040).
- **R-57** **Comments become actions.** Each authority comment becomes an `authority_inspection_action` with an owner and due date (the R-51 pattern). The host closes the action after confirming with the authority. The inspection cannot be Closed while an action is open, and an open action appears in My Work and on the weekly meeting extract (spec 03).
- **R-58** **Re-inspection.** A re-inspection is a new record linked to the earlier one by `re_inspection_of`. The earlier record stays read-only. A re-inspection can be requested while actions are open only with a recorded reason.
- **R-59** **Soil investigation record.** A soil investigation cannot be marked Accepted by the consultant, and cannot be attached to a permit submission (spec 02), until it holds the laboratory's name and accreditation reference, the geotechnical engineer's name and licence reference, the borehole plan, and the consultant's witness name and date. In Dubai the laboratory must be licensed, accredited and approved by DM and EIAC, the engineer licensed and registered with DM, and the consultant must witness (Administrative Resolution No. 37 of 2021, Art. 57, VERIFIED, spec 02 research). These checks are rule-pack data per emirate (UAE-12). Other emirates ship without the check until their source is verified.
- **R-60** The soil report and the laboratory's accreditation certificate are attachments on the record. A foundation or piling WIR can link the record as input, so inspectors see the design bearing basis. The record never replaces the foundation and pile test logs (BP-6.3.3).
- **R-61** **Recurring third-party certificates.** A `third_party_certificate` has an interval from the rule pack or the project, with a source: for example cranes and lifting equipment 12 months, rigging and hoists 6 months, scaffolds 6 months and after alteration, pressure vessels 12 months (Dubai Safety Guide for Construction Works, section 2-15, VERIFIED in the research). The next due date is the inspection date plus the interval. Status turns Due soon at a configurable lead time (default 30 days) and Expired at the due date. Alterations to the equipment void the earlier certificate and mark it Superseded.
- **R-62** An Expired or missing certificate for the equipment named on a PTW blocks the PTW issue, extending R-24 and R-25. Cranes and hoists that exist as `plant_asset` in spec 06 take their certificate status from spec 06 (E-59 `plant_certificate.status_changed`) and are not entered twice. This register holds scaffolds, pressure vessels and equipment that spec 06 does not register.
- **R-63** **HSE staffing minimums.** The minimum number of safety officers, senior safety officers and safety inspectors per employees-per-shift band is rule-pack data (ADR-0006), per jurisdiction and effective-dated, with a source. A staffing check compares the required count with the named, qualified HSE staff on shift (headcount from spec 06 attendance in R2, from the man-hours entry before that) and shows the shortfall on the HSE dashboard. The product never invents a number: with no verified entry the check shows "no rule loaded" (UAE-11).

## 7. UAE regulatory rules

Verification was done on **2026-12-07** by web search and page fetch. Official
pages were fetched where reachable. Where only secondary or search-snippet
evidence was available, the rule is marked **UNVERIFIED** and must not be
seeded as a rule-pack entry until a person verifies it against the official
text. All rules below go in rule packs (ADR-0006) as effective-dated data, and
calculations record the `rule_pack_version` they used (glossary C-26).

| ID | Jurisdiction | Rule | Parameters | Official source URL | Date verified | Rule pack? |
| --- | --- | --- | --- | --- | --- | --- |
| UAE-1 | Federal (MoHRE) | Summer midday break (Occupational Heat Stress Prevention Policy): no work under direct sun or in open-air spaces in the ban window. **Recurring annual rule** per the MoHRE guidance page ("of every year"). | Dates: 15 June to 15 September every year. Hours: 12:30 pm to 3:00 pm. Penalty (2025 official announcement): AED 5,000 per worker per breach, up to AED 50,000 where several workers are in violation. Exemptions: laying asphalt or pouring concrete when it is not feasible to postpone until after the break; work to contain hazards or repair damage affecting the community (for example water supply interruptions); work needing a government-authority permit because of its impact on traffic or similar. Employer obligations (confirmed on the MoHRE page): shaded areas for workers during the ban or while doing allowed work, adequate cooling devices, sufficient drinking water to prevent dehydration, first-aid equipment at work sites. The MoHRE page fetched does not mention hydration supplements; the product does not require them as a statutory item. | <https://www.mohre.gov.ae/en/guidance-and-awareness-portal-new/the-midday-break>; <https://u.ae/en/information-and-services/jobs/workplace-regulations/health-and-safety-at-workplace>; penalty: <https://mohre.gov.ae/en/media-center/news/3/6/2025/mohre-to-implement-midday-break-for-the-21st-consecutive-year-from-15-june-to-15-september-2025> | 2026-12-07 | Yes: `hse.midday_break`, seeded as a recurring rule (month/day window) with yearly confirmation, effective-dated so a change creates a new version |
| UAE-2 | Federal (MoHRE) | **Penalty for the 2026 season.** Dates and hours are covered by the recurring UAE-1 rule. The AED 5,000 per worker and AED 50,000 cap are confirmed officially for 2025 only; 2026 press reports repeat them, but no official 2026 announcement was found. | Same as UAE-1 | <https://mohre.gov.ae/en/media-center/news/3/6/2025/mohre-to-implement-midday-break-for-the-21st-consecutive-year-from-15-june-to-15-september-2025> (2025). No official 2026 page found | 2026-12-07 | Seed the penalty on the 2025 source and require a yearly confirmation task. Mark the 2026 penalty **UNVERIFIED** until a person confirms it |
| UAE-3 | Federal (MoHRE) | Legal instruments. The u.ae portal lists Ministerial Resolution No. 44 of 2022 (Occupational Health and Safety and Labour Accommodation, Article 3 covers the midday ban and Article 2 the safety officer) and Administrative Decision No. 19 of 2023 (midday-work-ban section). It also requires an Occupational Health and Safety Officer for every industrial establishment and every construction establishment with 100 or more workers. **Numeric heat-stress thresholds** (TWL, WBGT, heat index) and required controls per band were not found. | Instruments: verified by citation on the portal (article text not read). Thresholds: not obtained | <https://u.ae/en/information-and-services/jobs/workplace-regulations/health-and-safety-at-workplace> | 2026-12-07 | Instruments: yes, as references on `hse.midday_break`. Thresholds **UNVERIFIED**: R-31 forbids showing thresholds without a cited source, so R1 stores readings and the project's own limits only |
| UAE-4 | Dubai | Construction safety is governed by Decree No. (19) of 2025 Concerning Safety in Construction Works in the Emirate of Dubai. Art. 10 repeals Administrative Resolution No. 51 of 2008 (the former Code of Construction Safety Practice). Art. 2 says a new Code is to be approved by a DM Director General resolution. That Code has not been read. Article 7 gives the Chairman of the Executive Council power to set violations and administrative penalties by resolution. Article 8 gives DM and competent-entity employees law-enforcement capacity. Search results also mention Administrative Resolution No. 112 of 2026 approving a Safety Guide for Construction Works (not read). | Penalty amounts: not obtained. Incident reporting time limits in the Code or Guide: not obtained | <https://dlp.dubai.gov.ae/Legislation%20Reference/2025/Decree%20No.%20(19)%20of%202025%20Concerning%20Safety%20in%20Construction%20Work.html> | 2026-12-07 (decree structure only) | Yes: `hse.dubai.safety_code` reference data. **Deadlines for DM notification of accidents: UNVERIFIED** (the official PDF at dm.gov.ae returned a web page, not the Code text, when fetched) |
| UAE-5 | Federal (MoHRE) | Injury or death at work: all establishments must report work injuries and occupational diseases to MoHRE (website, MoHRE-approved business service centres, MoHRE app, other channels MoHRE specifies). The employer must inform MoHRE **within 48 hours** from the incident. The portal also refers to Ministerial Resolution No. 657 of 2022 on handling work injuries (not read). Establishments with 50 or more workers must keep a system recording injuries and occupational diseases. | Deadline: 48 hours from the incident to MoHRE | <https://u.ae/en/information-and-services/jobs/workplace-regulations/health-and-safety-at-workplace> | 2026-12-07 | Yes: `hse.incident.notify.mohre`, deadline 48 h. The DDA accident-report circular is not used for Dubai Municipality and is not cited here |
| UAE-6 | Dubai (DM), Abu Dhabi (OSHAD / ADPHC), Police | **Since verified in part: deadlines for Dubai Municipality and Abu Dhabi are in `docs/product/research/regulatory-verifications.md` item 2, which prevails over this row.** Incident notification deadlines and recipients for DM and OSHAD, and Police notification for fatalities. Secondary sources only: one law-firm briefing says OSHAD requires reporting of serious incidents within 24 hours; a Sharjah document says 24 hours for fatalities in Sharjah (not applicable to Dubai or Abu Dhabi). Not confirmed from official text. A secondary page says the Abu Dhabi Public Health Centre supervises OSHAD-SF. OSHAD-SF element requirements (permits to work, incident classification, KPI definitions) were not read. | Not confirmed | Not reached: oshad.ae; dm.gov.ae Code PDF returned a web page when fetched | 2026-12-07 | **UNVERIFIED**. The product ships the notification engine with empty DM and OSHAD deadlines and requires the tenant administrator to enter authority, deadline and source per project until a person verifies the pack |
| UAE-7 | Federal | LTIFR and TRIR normalisers mandated for UAE construction reporting. The OSHA convention (200,000 hours) and the common LTIFR convention (1,000,000 hours) are widely used but no UAE source was verified. | N is a configurable parameter | None | 2026-12-07 | **UNVERIFIED**. Defaults flagged "unverified default" in the UI |
| UAE-8 | Federal | Decennial liability. **Old regime:** UAE Civil Code (Federal Law No. 5 of 1985). Art. 880: contractor and supervising architect jointly liable for ten years from delivery for total or partial collapse or defects threatening stability or safety. Art. 881: an architect who only designs is liable for design defects; one who designs and supervises is liable for design and structural defects. Art. 882: agreements to exclude or reduce this liability are void. Art. 883: no claim is heard after three years from the collapse or discovery of the defect. **New regime (the official text has since been read, `docs/product/research/regulatory-verifications.md` item 1; where this row says secondary or unverified about articles 821 to 824, limitation or recourse, `docs/research/rule-pack-sources.md` section 10, R2-22, prevails):** Federal Decree-Law No. 25 of 2025 (Civil Transactions Law), reported in force from 1 June 2026 and not retrospective, moves the regime to Articles 821 to 824, refers to the "engineer", states joint and several liability for ten years, excludes subcontractors from the strict regime while preserving the main contractor's recourse against them, and bars shortening by contract. Reported details differ between sources (article numbers, limitation period, recourse). Liability runs from delivery (commonly read as the TOC date). The official portal (uaelegislation.gov.ae) returned HTTP 403 when fetched, so **no official text was read**. | Old: 10 years, 3-year claim window. New: 10 years; limitation period and recourse **UNVERIFIED** | Secondary: <https://www.tamimi.com/law-update-articles/decennial-liability-in-the-uae-a-commentary>; <https://www.charlesrussellspeechlys.com/en/insights/expert-insights/construction-engineering-and-projects/2026/decennial-liability-and-subcontractors-under-the-new-uae-civil-code-articles-821-to-824/>; <https://www.lexismiddleeast.com/legislativeInsight/UnitedArabEmirates/UAE_Civil_Transactions_Law_Part_2/en>; <https://chambers.com/articles/construction-contracts-under-the-uae-2025-civil-transactions-law-what-has-changed>. Official: <https://uaelegislation.gov.ae> (not reached) | 2026-12-07 (secondary only) | Yes: `warranty.decennial`, **two regime entries** (1985 Code, 2025 Law) with effective dates. Each warranty resolves its entry through `civil_code_regime` (R-53), chosen by contract date and delivery date. In-force date, transition rule, article numbers, limitation period and subcontractor recourse are **UNVERIFIED** until read from the official text |
| UAE-9 | Dubai (Al Sa'fat), Abu Dhabi (Estidama), Federal (waste) | Credit catalogues, mandatory credit lists, submission stages and waste-manifest requirements (DM, Tadweer) were not looked up. The blueprint names the schemes and categories only. | Not obtained | None | 2026-12-07 | **UNVERIFIED**. Catalogues are loaded as tenant or platform reference data with a cited source before R4 |
| UAE-10 | Project specification | Concrete cube test ages and acceptance criteria (for example 7 and 28 days). These come from the project specification and the testing standard it names, not from a statutory UAE rule. | Per mix, configurable | Specification and named standard | n/a | Project configuration, not a rule pack |
| UAE-11 | Dubai | HSE staffing minimums. The DM Code of Construction Safety Practice (2023 edition) gives, by employees per shift, the minimum safety staff of a contractor (Table 4: 150 to 500 per shift needs 1 safety inspector and 1 safety officer, and 500 to 1,000 adds a senior safety officer) and of the consultant (Table 2: part-time safety officer from 1 to 150 per shift, one safety officer above 150 and up to 500). A 2026 Safety Guide (Administrative Resolution No. 112 of 2026) exists and was not read, so the tables may have changed | Employees per shift bands, role grades, counts | <https://dmpmedia.dm.gov.ae/uploads/2023/11/Code-of-Safety-ENG_.pdf> | 2026-12-07 | **UNVERIFIED** (the 2023 Code was read only through the G+10 research, `uae-g10-project-organisation.md`, and the 2026 Guide not at all). Mechanism yes. Do not seed values until a person reads both texts |
| UAE-12 | Dubai | Soil investigation laboratory and engineer. The laboratory must be licensed, accredited and approved by DM and by the Emirates International Accreditation Centre (EIAC), a geotechnical engineer licensed and registered with DM signs the report, and the consultant must witness the investigation | Accreditation body, licence references, witness | [Administrative Resolution No. 37 of 2021, Art. 57](https://dlp.dubai.gov.ae/Legislation%20Reference/2021/Administrative%20Resolution%20No.%20(37)%20of%202021%20Amending%20the%20Bylaw%20Concerning.html) | 2026-12-07 | VERIFIED in `uae-approvals-and-inspections.md` (DXB-05), not re-read for this spec. Yes (`dxb.dm.soil_investigation_requirements`). Other emirates are UNVERIFIED and not seeded |

Seeding policy: entries verified above (UAE-1 recurring window, UAE-5 MoHRE
48-hour notification, instruments in UAE-3) may be seeded with their cited
source. No entry or value marked UNVERIFIED may be seeded into the platform's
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
| Request and pass an inspection (contractor, consultant) | 1. Site engineer opens the ITP point from the activity or scans the QR at the location (the scan opens sign-in and shows nothing to an anonymous visitor). 2. System shows the current drawing revision and the checklist. 3. Engineer completes the checklist, attaches photos and submits. 4. Inspector gets the request in My Work with location and slot. 5. Inspector walks the area, fills the checklist, and sets the result with signature. 6. If hold point, release is recorded and the dependent activity unlocks. | ITP point list, WIR form with checklist, inspector queue (map view by location), result and signature sheet |
| Raise and close an NCR | 1. Inspector rejects a WIR and raises an NCR, or raises from a lab failure. 2. The main contractor receives the NCR, names the subcontractor and adds root cause and CAPA. 3. Consultant accepts or rejects. 4. Rectification is done and a re-inspection WIR passes. 5. NCR closes and the back-charge decision is recorded. | NCR register with ageing filters, NCR detail with timeline, CAPA editor, back-charge link panel |
| Cube register | 1. Pour card WIR creates the cube set. 2. Lab technician sees the due-date calendar. 3. Result is entered or uploaded by the lab. 4. Pass or fail shows against the specification. | Lab calendar, cube set detail, result entry, certificate attach |
| Daily permit to work | 1. Foreman requests a PTW for the day. 2. System checks prerequisites and shows blockers. 3. Issuer signs, authoriser signs. 4. Next morning the permit asks for renewal with a re-check. 5. At end of work the holder hands back. | PTW request wizard by type, issuer queue, renewal sheet, live permit board by location |
| Midday-break compliance | 1. At the start of the season the HSE manager confirms the project schedule from the rule pack. 2. Each day the board shows ban start and any scheduled outdoor work in the window. 3. Exemptions are approved with their basis. 4. Evidence photos are attached and the day is closed. | Midday board, exemption form, daily compliance log |
| Toolbox talk | 1. Presenter picks the topic and language. 2. R1: the presenter records attendance by worker-record reference, and workers can also sign at a registered kiosk or scanner device. 3. Attendance posts to the worker record with its `assurance` level. 4. Presenter-asserted entries are labelled as such and are not enough for safety-critical rosters (R-33). | TBT scheduler, presenter attendance sheet, kiosk mode screen |
| Raise a safety observation (foreman, for the crew) | 1. A labourer tells the foreman about a hazard or a good practice. 2. The foreman opens the observation form, picks the type, risk rating and location (drawing pin), adds a photo, and optionally sets "reported on behalf of" (a worker or crew). 3. The system creates the action with its due date (R-35) and notifies the HSE officer. 4. The assignee corrects the condition and attaches a photo. 5. The HSE officer closes it. No labourer touchpoint reports observations. | Observation form (mobile), my-actions list |
| Report an incident | 1. Any signed-in user reports from the app, or after a site QR scan that prompts sign-in. A foreman reports for labourers; labourers do not report from a kiosk. 2. HSE officer classifies. 3. Notification countdown starts. 4. HSE manager sends and records the notification. 5. Investigation and actions follow. | Quick report screen, incident detail, notification panel with countdown, investigation form |
| Snag a unit | 1. Inspector opens the floor plan, taps the location, takes a photo, picks the trade. 2. Contractor assigns trade. 3. Trade rectifies with photo. 4. Contractor verifies, consultant accepts. | Floor-plan snag view, snag form, trade worklist, verification list |
| Take over (handover) | 1. Contractor assembles close-out items and T&C certificates. 2. The authority-approvals gate shows the building completion certificate, the Civil Defence certificate and the utility connections (R-45). 3. TOC is requested, certified and accepted. The platform ends here (L-042, L-049). | Close-out checklist, TOC request, authority-approvals panel, TOC readiness board |
| Record an authority inspection | 1. The contractor-side host opens the inspection kind from the permit or the WIR. 2. The host records the date and result and uploads the report. 3. Each authority comment becomes an action for its owner. 4. A re-inspection is requested when actions are closed. 5. Every party sees the record, and the consultant and developer can comment. | Inspection register, inspection detail, comment-action list |
| Record a soil investigation | 1. The consultant creates the record and names the laboratory and engineer. 2. The laboratory attaches the report and borehole plan. 3. The consultant witnesses and accepts. 4. The record is attached to the permit submission (spec 02). | Soil investigation record, permit link |

### 8.2 Screen list

ITP template library; ITP detail; WIR/MIR form and list; inspector map queue;
NCR register and detail; lab calendar and test register; PTW board and forms;
heat-stress log; midday board; TBT scheduler and attendance sheet (kiosk mode screen); induction register;
observation form and list; incident intake, detail and notification panel;
HSE KPI dashboard; credit tracker; waste and environment logs; T&C
checklists; snag floor-plan view; close-out checklist; warranty register; TOC
screens; authority inspection register and detail; soil investigation
record; third-party certificate register; HSE staffing check.

## 9. Reports, dashboards and outputs

| Report | Audience | Contents | Filters | Format and language |
| --- | --- | --- | --- | --- |
| Inspection status | Consultant, developer | WIR/MIR counts by state, ageing, turnaround, rejection rate and reasons | Project, discipline, location, subcontractor, period | PDF and Excel; English and Arabic |
| Hold-point register | Consultant, developer | All hold points, release status and who released | Project, package | PDF and Excel; bilingual |
| NCR register and ageing | All parties | Open and closed, severity, root-cause breakdown, CAPA status, back-charge status | Responsible party, severity, age | PDF and Excel; bilingual |
| Lab test register | Consultant, contractor | Cube results by age, pass/fail, trend, certificate list | Mix, pour, period | PDF and Excel |
| PTW register | HSE officer, consultant | Permits to work by type and state, renewals, suspensions | Type, location, date | PDF and Excel; bilingual |
| Midday-break compliance report | HSE manager, developer, authority on request | Daily compliance, exemptions with bases, evidence | Date range | PDF; bilingual. Official form: none found (UNVERIFIED) |
| Heat-stress log | HSE manager | Readings and controls per day and location | Location, date | PDF and Excel |
| Monthly HSE report | All parties | Incidents, KPIs with N shown, TBT counts, observations, permits | Month | PDF; bilingual |
| HSE KPI dashboard | Developer, consultant, PM | LTIFR, TRIR, man-hours without LTI, trend, by organisation | Period, organisation | Live dashboard; Excel export |
| Statutory notification log | HSE manager | Each notifiable incident, authority, deadline, sent time, margin | Period | PDF and Excel; official authority form (format UNVERIFIED) |
| Sustainability report | Developer, consultant | Credit status per scheme, waste diversion, env readings, embodied carbon | Scheme, period | PDF and Excel; bilingual |
| Snag report | All parties | Counts by trade, location, age, burn-down to TOC | Building, floor, trade | PDF and Excel |
| Taking-over and close-out pack | Developer | TOC, outstanding items, O&M, warranties, as-builts, COBie file | Project | PDF bundle plus COBie (U-28) |
| Weekly meeting extract (agenda sections) | Meeting chair, all parties | Open NCRs, hold points due, inspections planned, open observations, expiring PTWs, incident count and HSE KPIs since the last meeting, filtered to what the viewer may see (port P-06 `AgendaSourceProvider`, spec 03 §8.4) | Project, period, viewer | Agenda section in the meeting, PDF in the MoM; bilingual |

## 10. Integrations

| System | Direction | Data | Format | Release |
| --- | --- | --- | --- | --- |
| Weather (spec 03 owns the adapter, E-19 `weather.observed`, U-17) | In | Temperature, humidity, heat index, wind, rain. `heat_log` source `weather feed` consumes E-19; this spec has no weather adapter of its own (G-42) | Internal event | R1 |
| Site devices and QR (ADR-0010 owns the design; spec 06 `workforce` owns the device registry; spec 01 owns credentials and ingest) | In | R1: kiosk and scanner attendance against the worker record with `assurance`, and the presenter path as a fallback. Vendor terminals reach the platform through the `AttendanceDeviceAdapter` port (ADR-0010 Amendment 1). No device offers incident or observation reporting | Device ingest API, signed events | R1 (L-053, ADR-0010 Amendment 1) |
| Workforce and competency (spec 06 `workforce`) | In | Port P-02 `Competency.check` for R-24, R-25 and R-33; events E-50 `worker_certificate.status_changed` and E-51 `attendance_day.locked` (man-hours, R-39). This spec publishes E-35 `induction.status_changed` | Port and events | R2 (U-21 on declared data, G-26), R3 |
| Site (spec 03) | Both | Port P-01 `ProgressGate` blocks progress on a node while a hold point is unreleased (R-1). This spec registers as a provider for port P-04 `ConstraintProvider` (hold points, PTW). Publishes E-27, E-28, E-34. Consumes E-25 `meeting_action.changed`. Implements P-06 (section 9) | Ports and events | R1 |
| Document control (spec 02 `documents`) | In | Port P-03 `DrawingCurrency.status`; events E-09 `drawing.revision_published`, E-10 `submittal.reviewed`, E-11 `submittal.approved` | Port and events | R1 |
| Commercial (spec 05 `contracts`) | Both | Out: E-32 `ncr.backcharge_requested`, E-33 `incident.reported` (no personal data), E-36 `snag_list.closed`, E-37 `toc.certified`, E-38 `toc.accepted`, E-40 `closeout.readiness_changed`. E-39 `dlc.certified` is withdrawn (L-049). In: E-41 `contract.terms_published` | Events | R2 for back-charge, R4 for TOC |
| Supply chain (spec 06 `supply-chain`) | Both | Out: E-29 `mir.result_recorded` (goods receipt, quarantine). In: E-62 `pour.completed` (creates the cube set, R-18), E-54 `grn.accepted` (embodied-carbon delivery lines, U-29), E-59 `plant_certificate.status_changed` (lifting permit prerequisites) | Events | R3 |
| Rules module (spec 01 `platform`) | In | E-06 `rule_pack.published`: midday break, incident notice deadlines, `warranty.decennial` entries (R-29, R-37, R-53) | Event | R1 |
| IoT / telematics (U-22) | In | Concrete maturity, noise, dust, equipment telematics, camera stills | MQTT/HTTP ingest, JSON; time-series store | R4 |
| COBie export (U-28) | Out | `facility_asset` rows as components, with facilities, floors, spaces, systems, types, attributes, documents, warranties | COBie spreadsheet (XLSX) and COBie IFC where a model is linked; FM system import as agreed | R4 |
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

- **AC-1** Given an active ITP with a Hold Point on "rebar inspection" and a schedule activity "pour slab" that depends on it, when the contractor tries to record progress above 0 on the "pour slab" WBS node (R1) or to start the activity (R2) before the hold point is released, then the system blocks the change and names the unreleased hold point (R-1).
- **AC-2** Given the same ITP, when the consultant inspector with `wir:release_hold` approves the rebar WIR, then the hold point is released, the audit log records user, time, device and signature, and "pour slab" can start.
- **AC-3** Given a WIR that references a superseded drawing revision, when the contractor tries to submit it, then submission is blocked and the current revision is shown (R-5).
- **AC-4** Given a submitted WIR, when the requester tries to inspect their own WIR, then the system denies the action (R-8) and the denial is audited.
- **AC-5** Given a Witness Point whose notice period has elapsed without the witness attending, when the contractor marks "Proceeded after notice", then the notice time and absence are recorded and the consultant is notified (R-2).
- **AC-6** Given a WIR with a mandatory checklist item unanswered, when the user submits, then submission fails and the unanswered item is highlighted (R-7).
- **AC-7a** Given a WIR at a hold point, when the inspector records `Approved with comments` with two comments, then the hold point is released, the dependent activity can start, two comment actions with owners and due dates are created, and the WIR cannot be set to Closed while they are open (R-1, R-51).
- **AC-7b** Given an element with an open comment action from a previous `Approved with comments` WIR, when the contractor tries to schedule the next inspection for that element, then scheduling is blocked and the open actions are listed. When all are closed, scheduling succeeds (R-51).
- **AC-7c** Given work not covered by an ITP, when the engineer creates a WIR without an ITP link and without a `no_itp_reason`, then creation is blocked. With a reason, the WIR is created with a generic checklist, cannot release a hold point, and appears in the "WIRs without ITP" tile on the QA/QC dashboard (R-52).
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
- **AC-19** Given a midday exemption request with a basis not in the rule pack's allowed list (statutory list, UAE-1), when the HSE manager approves, then the approval is blocked (R-30). Given a valid basis, then the exemption is valid for one day only and needs the HSE manager's approval. These last two conditions are **product policy**, not MoHRE rules (R-30).
- **AC-20** Given a TBT with no presenter, when the user closes it, then closing is blocked. Given R1 and the presenter records a labourer by worker-record reference, then the attendance carries `assurance` = `presenter_asserted`, is audited with the presenter as author, and counts as TBT attendance but not as safety-critical roster evidence (R-33). Given a labourer signs at a registered kiosk, then the attendance appears on the worker record with the device id and `assurance` (R-32).
- **AC-21** Given a High-risk Unsafe Condition observation, when it is saved, then an action with a due date no later than 24 hours is created and the foreman and HSE officer are notified (R-35).
- **AC-21a** Given a foreman raises an observation for a crew with `reported_on_behalf_of` set, when it is saved, then the observation shows the crew and the audit entry names the foreman as author (R-35). Given a kiosk, then it offers no observation or incident reporting.
- **AC-22** Given a fatality incident is classified, when the classification is saved, then the HSE manager, PM, developer and consultant are notified immediately, and for each authority in the project's notification configuration a notification row with a computed deadline and countdown appears (R-37).
- **AC-23** Given a notifiable incident with a notification row not yet sent, when the HSE manager tries to close the incident, then closing is blocked (R-37).
- **AC-24** Given a project in Dubai or Abu Dhabi with no DM or OSHAD deadline configured (UNVERIFIED rules UAE-4 and UAE-6), when a notifiable incident is classified, then the system still shows the verified federal MoHRE 48-hour deadline (UAE-5), shows "Deadline not configured" prominently for the DM or OSHAD notification and tells the HSE manager to set it, and does not display a made-up deadline.
- **AC-25** Given 2 LTIs and 1,500,000 man-hours in the period and N = 1,000,000, when the KPI dashboard is viewed, then LTIFR displays 1.33 and the tile shows N = 1,000,000 and the incident class definition used (R-38).
- **AC-26** Given man-hours not entered for the month, when the KPI is viewed, then it is labelled Provisional (R-39).

### 12.5 Snagging

- **AC-27** Given a floor plan, when an inspector taps a location, takes a photo and saves a snag, then a snag is created with a drawing pin at that coordinate, the trade and priority, and the pin remains on the same location after a new drawing revision is published (U-05).
- **AC-28** Given a snag assigned to a subcontractor, when the subcontractor user lists snags, then only snags for their trade and package are visible (ADR-0005).
- **AC-29** Given a snag, when the trade marks it Rectified without a photo taken after the snag was logged, then the action is blocked (R-44).
- **AC-30** Given a Rectified snag, when the contractor QA/QC verifies and the consultant accepts, then the snag is Accepted and the building's burn-down chart updates.

### 12.6 Cross-cutting

- **AC-31** Given any record in this module, when a user attaches a photo or video, then it is stored through the platform attachment pipeline, shown on the record and on every linked record, and previews and searchable text appear after processing (ADR-0007).
- **AC-31a** Given an anonymous visitor scans a QR on a location, when the page loads, then only a sign-in prompt is shown, with no record data and no signal whether the code is valid (R-55).
- **AC-32** Given a user with no `incident:view_person` permission, when they open an incident, then the injured person's name and ID are masked.

### 12.7 Authority inspections, soil investigation, certificates and staffing

- **AC-33** Given an authority inspection with result Passed with comments and no report uploaded, when the host saves, then it is refused with `AUTHORITY_REPORT_REQUIRED` (R-56). Given a consultant user, when they try to record or edit it, then the action is denied and audited, while viewing and commenting are allowed. Given two comments recorded by the host, then two actions with owners and due dates exist, the inspection cannot be Closed while either is open, and every project party, including the developer, can view the record (R-56, R-57).
- **AC-34** Given a Failed inspection with open actions, when a re-inspection is requested without a reason, then it is blocked. With a reason, a new record links to the first by `re_inspection_of` and the first stays read-only (R-58).
- **AC-35** Given a soil investigation with no consultant witness recorded, when the consultant tries to mark it Accepted or to attach it to a permit submission, then the action is blocked and the missing item is named. In an emirate whose requirement is not verified, the laboratory and engineer checks do not run (R-59, UAE-12).
- **AC-36** Given a scaffold certificate with a 6-month interval and an inspection date of 1 March, when the date reaches 1 September, then the status is Expired. Given the scaffold is altered, then the earlier certificate is Superseded and a new inspection is needed (R-61).
- **AC-37** Given a PTW naming a scaffold whose certificate is Expired, when the issuer tries to issue it, then issue is blocked and names the certificate (R-62).
- **AC-38** Given a staffing rule loaded for 150 to 500 employees per shift requiring one safety officer, and a shift of 300 with no named safety officer, when the check runs, then the dashboard shows a shortfall of 1. With no rule loaded, then it shows "no rule loaded" and no number (R-63).
- **AC-39** Given a TOC request with all hold points released and no critical snags, when the building completion certificate is not yet recorded as approved in spec 02, then the request is blocked and names the missing item (R-45). Given an item whose source is UNVERIFIED, then it shows "to be confirmed" and does not block.

## 13. Open questions

### 13.1 Business questions for the owner

1. **Government progress and safety formats.** Which authority forms and report formats must the product reproduce for incident notification and monthly HSE returns (DM, OSHAD, Civil Defence)? Samples would settle the UNVERIFIED items.
2. **Lab test register in R1.** `VISION.md` lists ITP, WIR, MIR and NCR for R1 QA/QC. This spec **proposes** adding the lab test registers (BP-6.3.1 to BP-6.3.4) to R1 as basic registers because NCR and pour-card logic depend on cube results. Confirm.
3. **TOC earlier than R4.** Snagging is R1 but TOC is R4. A pilot may need the TOC earlier. **Proposed:** keep R4 unless the pilot project is within 12 months of handover. There is no DLP clock to bring forward (L-049).
4. **Heat-stress thresholds.** Which thresholds (TWL, WBGT or heat index) do customers use? Absent an official source, R1 stores readings and the project's own limits only (R-31).
5. **KPI definitions.** Do customers' contracts mandate specific LTIFR or TRIR normalisers or lost-time definitions? Defaults are marked UNVERIFIED.
6. **Which emirates at pilot.** Dubai first per `VISION.md`. Abu Dhabi OSHAD behaviours are UNVERIFIED and will need their own review before an Abu Dhabi pilot.
7. Out of scope (L-042, L-049): the platform ends at handover. There is no occupant or unit-QR defect reporting, no unit sales to buyers and no post-handover phase for now (the defects liability period, its helpdesk, the final account, the last retention release and the bond return).

### 13.2 Technical questions for the leader

1. **Forms builder dependency.** WIR/MIR checklists and test forms depend on U-07 (basic, R1). Confirm that version supports conditional logic, mandatory items, per-item results, signatures and photos, otherwise R1 needs bespoke QA/QC forms.
2. **Event contracts with spec 03 and spec 06.** Answered: hold-point enforcement uses port P-01 and events E-28, E-29 (`docs/product/INTEGRATION_MAP.md`, G-05). Event transport is a future ADR-0013 (reference only).
3. **Kiosk and QR touchpoint design.** Answered by ADR-0010: the device registry is in spec 06, credentials and ingest are in spec 01, and kiosk sign-on ships in R1 (L-053, ADR-0010 Amendment 1, which supersedes D6).
4. **Offline.** R1 is online-only. Inspectors in basements need offline WIR, NCR, snag and observation capture, which `VISION.md` places at R2 (native apps). Confirm acceptable for the R1 pilot or add a minimal offline queue.
5. **Time-series store for U-22.** Confirm Postgres with a time-series extension is acceptable (ADR-0004) or a separate store is needed in R4.
6. **Notification-deadline engine.** Rule-pack schema (ADR-0006) must support "deadline = event time + N hours, per authority and per class". Confirm the rules module can express this and a tenant-supplied, unverified entry.
7. **Other-file change (not made here):** `docs/product/UPGRADES.md` could record that U-21 depends on spec 06 workforce data (R3) for full effect.
8. **Catalogue requests** (resources and actions this spec needs that spec 01 §3.3 does not define; each is written as resource and action so the catalogue check does not treat it as a used name): resource `heat_log`, action `create`; resource `midday_schedule`, actions `manage` and `approve` (exemption approval); resource `man_hours`, action `create`; resource `facility_asset`, actions `create` and `edit`; resource `cube_set`, action `create`; resource `wir_comment_action`, action `close`; resource `authority_inspection`, actions `create`, `edit` and `close`; resource `authority_inspection_action`, action `close`; resource `soil_investigation`, actions `create`, `edit` and `witness`; resource `third_party_certificate`, actions `create` and `edit`; resource `hse_staffing_check`, action `view`. Spec 01 §3.3 still lists `dlc` and `dlp` entries that this spec no longer uses (L-049). Until added, the policy for these uses the closest existing action (`hse_observation`, `tbt`, `closeout`, `labtest`, `wir`, `permit` for authority inspection records).
9. **Open follow-ups from the L-049 removal (not in this spec's ownership).** (a) Remove E-39 `dlc.certified` from `INTEGRATION_MAP.md`. (b) Remove the `dlc` and `dlp` resource entries from the spec 01 permission catalogue and the Consultant and Contractor role templates that use them. (c) Spec 05 and spec 07 may still read the TOC and DLC events for retention and the final account. (d) Register events for the authority inspection record if other modules need them.
