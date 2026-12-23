# 06. Resources and supply chain

- **Spec owner:** worker session (Sonnet)
- **Blueprint coverage:** sections §8, §9, §10 of `docs/product/source/uae-construction-pm-module-blueprint.md`
- **Upgrades covered:** U-19, U-27, U-30 (`docs/product/UPGRADES.md`)
- **Ledger:** L-016 (attachments everywhere), L-020 (multi-tenant SaaS), L-023 (all parties first-class), L-026 (labourers are records, not users; everyone else is role- and context-scoped), L-053 (site attendance from the devices on site, built in R1)
- **Status:** Draft

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

**No person verifies a staff document (L-057, RULINGS §10).** Each upload is checked by the agent against its attachment, which writes a note and never blocks. There is no peer verification and no `worker_document:verify`. This prevails over any text below that asks a second person to verify a worker's document. It does not change certificate checks.

## 1. Purpose and outcomes

This module group controls the three resources a site consumes: **people** (workforce, attendance, payroll, camps), **materials** (requisition to delivery, imports, stock, concrete) and **machines** (plant and fleet, site logistics). It is where cross-module integrity (VISION principle 9) bites hardest: an expired visa, an expired trade licence or an expired crane certificate must stop work, not just show a warning.

| Party | Outcome | Measure |
| --- | --- | --- |
| **Main contractor** | No worker is on site, paid or scheduled with an expired legal document. Wages go out on the statutory due date through WPS with no rejected file. | 0 workers with an expired document on a permit-to-work roster; ≥ 99% of payroll files accepted first time; 100% of payroll runs submitted by the due date |
| **Main contractor** | Materials are bought only against the BOQ, from qualified vendors, at an approved price. Stock, wastage and landed cost are visible per project. | Over-order attempts blocked or approved with a reason: 100%; PO-to-GRN-to-invoice match rate; wastage % vs. theoretical for the six tracked bulk items |
| **Subcontractor** | Registers its own workers, plant and deliveries, sees only its own records, and gets its labour and plant cost back-charged transparently. | 100% of subcontractor workers registered before first gate entry; back-charge disputes caused by missing issue records trend to 0 |
| **Consultant / PMC** | Approves materials and vendors against specification, sees manpower and plant certification without seeing wages or identity numbers. | Material approval (MAS) turnaround; certificate validity visible per crane/hoist in one view |
| **Developer / client** | Live view of manpower, key deliveries, long-lead imports and plant on site, and approval rights on nominated suppliers and high-value POs where the contract requires. | Manpower and long-lead dashboards available without a request to the contractor |
| **All** | Site gates, cranes and delivery slots are booked, not argued over (U-19). Lessons learned from past projects are findable at the moment of the next decision (U-30). | Gate/crane booking adherence; lessons surfaced per new PO or vendor |

Release stance (see §2 and §13): everything in §8–§10 of the blueprint is **R3** per `docs/product/VISION.md`; **site logistics booking (U-19) is R2**. The worker core, the minimal deployment record and device attendance have an **R1** slice (G-26, L-053, ADR-0010 Amendment 1 which supersedes D6): the device registry, enrolment, signed ingest, kiosk attendance, the vendor terminal port (biometric, face, card and turnstile, through push, pull or CSV import) and live presence, muster, late and absent views. Attendance days, timesheets, documents beyond the staff-documents design, payroll and everything else stay R3.

## 2. Scope by release

Requirement IDs follow `docs/product/README.md`: `BP-<section>.<subsection>.<n>` is the n-th top-level bullet of that blueprint subsection.

| Capability | Blueprint ref / Upgrade | Release | Notes |
| --- | --- | --- | --- |
| Worker master profile: passport, UID, Emirates ID, residency visa, MoHRE labour card / work permit, occupational health card | BP-8.1.1 | R1, R3 | R1: the identity-light worker core (name, employer, trade, status; no wage, no ID number) and a minimal `deployment` roster record (worker, project, valid from and to, status), which is the `project_person` roster of the staff-documents design. R3: identity documents and numbers beyond that design. Encrypted, masked, audited (§3, §4, §7). G-26 |
| Document-expiry alerts at 90/60/30 days (visa, Emirates ID, medical fitness, health insurance DHA/DoH) | BP-8.1.2 | R3 | Alert offsets are rule-pack parameters (default 90/60/30). Blocks permit rosters on expiry (R-5) |
| Skill and trade certifications (riggers, scaffolders, crane operators, forklift drivers, welders) | BP-8.1.3 | R3 | Feeds U-21. Until R3, R2 permit checks use manually entered permit-holder competency (spec 04 §2) |
| Biometric and facial-recognition gate integration, multi-site real-time sync | BP-8.2.1 | R1, R3 | R1: device registry, enrolment, signed ingest, kiosk and QR-scanner attendance, and push and CSV import; vendor adapters and pull after R1 (L-055). R3: multi-site real-time sync. Biometric data is PDPL sensitive data, §7 |
| Timekeeper hours allocation to WBS activities and variation orders | BP-8.2.2 | R3 | Links to spec 03 (WBS) and spec 05 (variations) |
| Productivity tracking against standard norms | BP-8.2.3 | R3 | Norm library per trade/activity; output from spec 03 progress |
| Overtime, night work, rest-day and public-holiday pay per Federal Decree-Law 33 of 2021 | BP-8.3.1 | R3 | Formulas in §6; statutory values in rule pack (§7) |
| Leave accruals, sick-leave tiers, air-ticket accrual, end-of-service gratuity (EOSB) | BP-8.3.2 | R3 | Gratuity and sick-leave formulas in §6. Air ticket is contractual, not statutory |
| WPS SIF generation for bank or exchange-house upload | BP-8.3.3 | R3 | Record layout **UNVERIFIED** against the official Central Bank specification, §7 and §10 |
| Camp room/bed capacity, quarantine/isolation beds, bus route manifests, mess deductions | BP-8.4.1 | R3 | Mess deductions are legal-sensitive (R-27) |
| Material requisition against BOQ line with over-order block/flag including allowable wastage | BP-9.1.1 | R3 | Needs BOQ from spec 05 (R2). Rules R-14 to R-17 |
| RFQ, multi-vendor bidding, technical compliance (approved MAS) and commercial evaluation, comparative statement | BP-9.1.2 | R3 | The RFQ engine is owned by spec 05 (`rfq`, `purpose = purchase`, R2; C-5, G-39). This module supplies vendor rules, the technical check against approved submittals (spec 02), the comparative statement and the PO |
| Purchase order with value-based multi-level approval, payment terms (CDC, LC, TT, 30/60/90 credit) and Incoterms | BP-9.1.3 | R3 | Thresholds are tenant-configurable defaults, not statutory |
| Trade finance tracking: letters of credit, bank guarantees, telegraphic transfers | BP-9.2.1 | R3 | Bank guarantees register is owned by spec 05 (BP-14.1); this module links, not duplicates |
| Shipment milestones from factory dispatch through BL/AWB, vessel ETA, customs clearance, COO and packing-list verification, to site delivery | BP-9.2.2 | R3 | Ports and customs systems in §7 and §10 |
| Landed-cost calculation apportioning freight, insurance, duty and port charges into unit cost | BP-9.2.3 | R3 | Formula in §6 (R-24). Duty rate from rule pack |
| Vendor and subcontractor pre-qualification: trade licence, VAT TRN, ISO, track record, financial capacity, periodic scorecards | BP-9.3.1 | R3 | Scorecards are U-27. Trade licence and TRN live in spec 01 `organisation` and spec 07 `party_tax_profile` (C-13); `vendor` links to them |
| Goods Received Note linked to PO and approved MIR, triggering 3-way match | BP-10.1.1 | R3 | Finance posting is R4 (spec 07); R3 produces the match status |
| Material Issue Notes and inter-site transfers, optional back-charge flag | BP-10.1.2 | R3 | Back-charge consumed by spec 05 |
| Wastage and reconciliation of theoretical BOQ consumption vs. actual issue for rebar, ready-mix, cement, blocks, tiles, cables | BP-10.1.3 | R3 | Tolerance bands tenant-configurable |
| Concrete pour requests, arrival slump/temperature, pour start/end (cold-joint control), pump utilisation, rejected transit mixers | BP-10.2.1 | R3 | Links to spec 04 for cube tests and hold points |
| Plant register: owned vs. hired, rental agreements (hourly, daily, monthly, dry/wet hire) | BP-10.3.1 | R3 | |
| Third-party inspection certificates for tower cranes, hoists, mobile cranes, excavators, pressure vessels | BP-10.3.2 | R3 | Expired certificate blocks use (R-36). Feeds U-21 |
| Utilisation, fuel, preventive maintenance, breakdown downtime (engine hours, odometer, diesel issue) | BP-10.3.3 | R3 | Telematics later (U-22, R4) |
| **Site logistics booking:** crane, hoist, loading bay, gate and delivery slots, vehicle and visitor passes with Emirates ID scan option | U-19 | **R2** | Needs a small logistics-resource master in R2; links to the full plant register in R3 (§13 Q-T2) |
| **Vendor and subcontractor scorecards** from NCRs, delays, safety and delivery data | U-27 | R3 | Built on BP-9.3.1 |
| **Lessons-learned library** across projects | U-30 | R3 | Tenant-scoped; never cross-tenant (R-47) |

**Coverage:** 24 blueprint requirement IDs (BP-8.1.1 to BP-10.3.3) and 3 upgrades. Release changes applied: BP-8.1.1 and BP-8.2.1 gain an R1 slice (G-26, L-053, ADR-0010 Amendment 1, which supersedes the R2 and R3 split of D6). The proposal for a minimal plant record in R2 (§13 Q-T2) is still open.

## 3. Users, roles and permissions

Per ADR-0005 and L-026: the **role grants actions**, **attribute conditions narrow scope**, and the policy service denies by default. **Labourers are personnel records, not users.** They never log in. Kiosk, QR or biometric touchpoints write attendance and sign-offs against the worker record.

### 3.1 Permission catalogue

Spec 01 §3.3 owns the catalogue and its contract test (spec 01 R-34) requires every `resource:action` string used in a role template to exist there. This spec therefore uses the existing strings below as they are, and lists everything else in section 3.1.2, which spec 01 §3.3 adopted.

#### 3.1.1 Existing catalogue entries used by this spec

| Permission | Meaning here | Sensitivity (spec 01) |
| --- | --- | --- |
| `worker:view` | See a worker record. Identity fields (passport, Emirates ID, UID, labour card, visa file number, date of birth, IBAN) are **returned masked (last four characters) by default**; wage fields are omitted | S3/S4 fields masked or omitted server-side |
| `worker:create`, `worker:edit` | Create and edit worker records, deployments and documents within scope | S3 |
| `worker:view_identity` | Reveal unmasked identity fields. The caller supplies a reason code and every reveal is audited (R-2) | S3 |
| `worker:view_wage` | See wage, allowance, deduction and gratuity fields. Spec 01 grants no role this in R1; Timekeeper/HR has no `worker:view_wage`. **R3:** spec 01 grants it to Contractor HR (payroll preparers) and Finance in the R3 role grants | S4 |
| `po:view`, `boq:view` | View purchase orders and BOQ. Spec 01 defines only `view` for these | S2 |

#### 3.1.2 Permission catalogue additions

Adopted into spec 01 §3.3 on 2026-12-07.

#### 3.1.3 Names adopted by spec 01 for the device work

Spec 01 §3.3 (PR #45) adopted the names that ADR-0010 needs, so there are no open catalogue requests from this spec.

| Name in spec 01 | Used here |
| --- | --- |
| `qr_code:revoke` | Revoke a lost gate card or a printed QR token (R-58) |
| `attendance_device:view`, `:manage`, `:approve` (R1) | Registry, enrolment and the second approver at activation, never the enroller (R-54) |
| `attendance_review:view`, `:decide` (R1) | Review queue for unverified attendance events (R-52) |
| `attendance_event:view`, `:create`, `:approve` (R1) | Manual events and CSV imports; `approve` is the supervisor co-sign for `source = manual` and for an imported batch (R-53, R-59) |
| `attendance_day:view`, `:correct`, `:approve` (R3) | Days built from confirmed events (R-51) |

### 3.2 Role matrix by party

Column headings use the role names settled in spec 01 §3.4 (PR #45). The other 06 roles are Camp boss, HR supervisor, Security supervisor and Logistics controller; their grants are in spec 01 §3.4. In the diagrams of §5, "HR" means HR officer or Contractor HR (payroll), "Finance approver" means Finance manager, and "Finance submitter" means WPS submitter.

Legend: **C** create, **V** view, **E** edit, **S** submit, **R** review, **A** approve or reject, **X** close, **P** export. A dash means no access. "Own" means the record belongs to the user's own organisation (ABAC party condition). "Masked" means identity numbers show the last four characters only.

| Capability | Timekeeper / HR, HR officer, Contractor HR (payroll) | Project manager, Site engineer | Storekeeper | Procurement officer | Finance manager, WPS submitter | Plant manager | Subcontractor PM, Subcontractor foreman, HR officer (subcontractor) | Resident engineer (RE), Inspector | Project director, Developer representative, Developer finance |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Worker profile | C V E P | V (masked) | – | – | – | – | C V E (own) | V (counts by trade and company; RE: no worker records, Inspector: certificates only, see the note below) | V (headcount only) |
| Worker identity (full) | V E (needs reason, audited) | – | – | – | – | – | V (own, needs reason) | – | – |
| Wages and payroll | V | – | – | – | V P | – | – | – | – |
| Payroll run and WPS | C S | – | – | – | A P | – | – | – | – |
| Attendance and timesheets | C E S | A (WBS allocation) | – | – | – | – | C S (own crew) | V (counts, RULINGS §14) | V (totals) |
| Camp and transport | C E | V | – | – | – | – | V (own residents) | – | – |
| Material requisition | – | C S | V | R | – | – | C S (own scope) | V | – |
| RFQ and comparative statement | – | R (technical) | – | C S A | V | – | – | R (technical compliance) | V (if nominated or above threshold) |
| Purchase order | – | V | V | C S | A (value tier) | – | – | – | A (above developer threshold, if contract requires) |
| Shipment and customs | – | V | V | C E | V | – | – | – | V |
| Vendor pre-qualification | – | R | – | C S | R | – | – | R | A (if client-approved list applies) |
| GRN and MIR link | – | R | C S | V | V | – | V (own deliveries) | A (MIR, via spec 04) | – |
| MIN and transfers | – | A (above quantity limit) | C S | – | – | – | V (own issues) | – | – |
| Concrete pour | – | C S | – | – | – | – | C (own pours) | A (pour approval, hold points) | V |
| Plant register and certificates | – | V | – | – | – | C E A | C E (own plant) | V R (verify certificate) | V |
| Site logistics booking (U-19) | – | C S | V | – | – | V | C S (own) | V | V |
| Lessons learned | C | C R | C | C | C | C | C | C | V |

Worker records and the consultant and client side (RULINGS §14): no consultant or client role holds `worker:view`. They get workforce counts by trade and company from the counts report. The Inspector verifies certificates, so `worker_certificate:view` shows the person's name, trade, employer, certificate type, number and dates, and nothing else about the person.

### 3.3 Scope: project versus organisation

| Level | Items |
| --- | --- |
| **Organisation-scoped (tenant)** | Worker master record (a worker belongs to the employing organisation and can be deployed to several projects), vendor master and pre-qualification, plant register, norm library, lessons-learned library, payroll calendar, approval-matrix templates |
| **Project-scoped** | Worker deployment and site induction, attendance, timesheets, camp allocation, MR, RFQ, PO, shipment, GRN, MIN, pour log, logistics booking, project stock |

### 3.4 Attribute conditions that matter here

| Condition | Effect |
| --- | --- |
| Party and organisation | A subcontractor has no user (L-061). The main contractor sees and maintains its workers, plant, MRs and deliveries |
| Sensitivity level | `worker:view_identity` and `worker:view_wage` are separate grants. Holding `worker:view` alone returns masked identity fields and no wage fields |
| Trade or discipline | A consultant MEP inspector verifies MEP-related certificates only |
| Location | A storekeeper acts only on stores assigned to them |
| Workflow state | A PO approver acts only when the PO is pending at their tier |
| Value | PO and MIN approval tiers depend on value and quantity (R-20) |
| Ownership | Timekeepers edit only crews they own until the attendance day is locked |
| Separation of duties | The user who prepares a PO cannot approve it. The user who enrols an attendance device cannot activate it (R-54). The user who prepares a payroll run cannot approve it, and the Finance user who approves it cannot be the Finance user who submits it to the bank (R-30) |

## 4. Domain model

All tenant-owned rows carry `tenant_id` and are protected by RLS (ADR-0005). "Host organisation" below means the tenant that hosts the project. Subcontractor and supplier users act inside the host tenant's context and are scoped by `organisation_id`. Every entity below takes **attachments (ADR-0007), two-way links, a location where meaningful, and an immutable audit trail** unless stated.

Conventions applied from `docs/product/GLOSSARY.md`:

- **Names (C-32):** entity, table and field names are singular `snake_case`. The PascalCase names used in earlier drafts map mechanically (`PurchaseOrder` is `purchase_order`).
- **Identifiers (C-23):** `<TYPE>-<SCOPE>-<SEQ>`. The scope token is the project (`<project>`), the employing organisation (`<employer>`, `<org>`), the tenant (`<tenant>`) or a parent record (`<camp>`, `<pour>`), and is stated in each row. Bare `<TYPE>-<seq>` IDs are not used.
- **Money (C-33):** every amount is `<name>_minor` (integer minor units) plus a `currency` code. There is no floating-point money and no other suffix. Rounding follows the platform money rule in spec 01 §4.1.
- **References (C-12, C-15, C-29, C-30):** `wbs_node_id` for WBS, `trade_id` for trade (reference list owned by spec 01), `uom` for units of measure, `location_id` for an `lbs_node`, and `address` or `geo_point` for the other meanings of "location".
- **Approvals (C-21):** every approval runs on the spec 01 `workflow_instance`. Records here store `workflow_instance_id` and the outcome written by the engine. There are no parallel approval tables or tier fields.
- **Plant (C-11):** `plant_asset` (`EQP-`) is construction plant. Facility assets for handover are `facility_asset` (`FAS-`, spec 04).
- **Permits (C-4):** "permit" always means an authority permit (`PRM-`, spec 02). The permit to work is written `ptw` (`PTW-`, spec 04).
- **Release marker:** rows are R3 unless the Release column says otherwise. The R1 slice (G-26, L-053, ADR-0010 Amendment 1) is marked **R1**.

### 4.1 People (module `workforce`)

| Entity | Release | Key fields | Identifier | Attach / link / location / audit |
| --- | --- | --- | --- | --- |
| **`worker`** | **R1** core, R3 identity | R1 core: `employer_org_id`, `full_name` (en/ar), `trade_id`, `designation`, `status` (candidate, active, on_leave, absconded_reported, offboarded), `photo_doc_id`. R3 adds: `nationality`, `phone`, `iban_enc`, `emirates_id_enc`, `passport_enc`, `uid_enc`, `labour_card_no_enc`, `visa_file_no_enc`, `dob_enc`, `blind_index_passport`, `blind_index_eid`. The R1 core holds no wage and no ID number | `WRK-<employer>-<seq>` | Attach: yes. Link: `deployment`, `ptw` (spec 04), `ncr`, `incident`, `worker_certificate`, `bed_allocation`. Location: current deployment zone. Audit: yes, including every view of a decrypted field |
| **`worker_document`** | R3 | `worker_id`, `doc_type` (passport, residence_visa, emirates_id, labour_card, health_card, medical_fitness, health_insurance, other), `number_enc`, `issue_date`, `expiry_date`, `issuer`, `verification_status`, `verified_by` | `WDOC-<employer>-<seq>` | Attach: the scan. Audit: yes |
| **`worker_certificate`** | R3 | `worker_id`, `skill` (rigger, scaffolder, crane_operator, forklift, welder, …), `issuing_body`, `accreditation_body`, `cert_no`, `valid_from`, `valid_to`, `scope` (equipment class, welding process) | `WCERT-<employer>-<seq>` | Attach: certificate. Link: `ptw` (spec 04) |
| **`competency_requirement`** | R3 | `scope_kind` (ptw_type, task, equipment_class), `scope_ref`, `required_cert_types[]`, `min_validity_days`, `effective_from` | `CREQ-<tenant>-<seq>` | Org-scoped. The "competency matrix" that spec 04 refers to; read through port P-02 (R-7) |
| **`attendance_device`** | **R1** (registry, kiosk, QR scanner, handheld and the vendor terminal port, ADR-0010 Amendment 1) | `kind` (biometric, face, turnstile, kiosk, qr_scanner, handheld), `vendor`, `serial_no`, `project_id`, `location_id`, `status` (pending, active, revoked, lost), `activated_by`, `approved_by`, `revoked_at`, `owner_org_id` (the organisation that runs the device, usually the main contractor at the gate), `mode` (attended, unattended), `credential_class` (managed, managed_web, vendor_hmac, vendor_pull), `last_seq`, `last_seen_ts`, `auth_list_synced_at` | `DEV-<project>-<seq>` | Registry owned by this spec. The credential record (`device_credential`: key, state, rotation times) is owned by spec 01 and is not part of this entity. Location: gate or zone. Audit: yes |
| **`deployment`** | **R1** minimal roster record; R3 planning | R1 minimal roster record, implemented as the `project_person` roster of the staff-documents design: `worker_id`, `project_id`, `valid_from`, `valid_to`, `status`. A zone-level `location_id` is not part of R1. R3 adds `organisation_id`, `trade_id`, `crew_id`, `induction_id` (spec 04 `induction`) and deployment planning. The R1 record exists so kiosk sign-on and the authorisation list know which workers are deployed to the site (leader ruling, L-053) | `DEP-<project>-<seq>` | Location: `location_id` scope |
| **`attendance_event`** (append-only) | **R1** | `worker_id`, `project_id`, `device_id`, `event_ts` (server receipt), `device_ts`, `device_seq`, `skew_ms`, `direction` (in/out), `source` (biometric, face, turnstile, qr, kiosk, terminal, adapter, csv_import, manual), `assurance` (`device_verified`, `attended_qr`, `unattended_qr`, `vendor_asserted`, `presenter_asserted`: an authenticated user action recorded by the toolbox-talk presenter (spec 04 R-32), not a device event, needing no co-sign and never accepted for safety-critical rosters (R-56); `source` stays unset for those entries), `verification` (`verified`, `unverified`), `unverified_reason`, `verification_hint`, `cosigned_by` (required for `source = manual`), `confidence`, `debounced` | UUID | Idempotent on (`device_id`, `device_seq`). Holds no template, image or raw sample (ADR-0010 Amendment 1 A3). Audit: yes. No attachments |
| **`attendance_day`** | R3 | `worker_id`, `project_id`, `date`, `first_in`, `last_out`, `worked_minutes`, `status` (present, absent, leave, sick, holiday, rest_day), `locked_at`. Built only from `verified` events (R-51) | `ATT-<project>-<date>-<worker>` | Audit: corrections only |
| **`time_allocation`** | R3 | `attendance_day_id`, `wbs_node_id` or `variation_id`, `minutes`, `allocated_by` | `TA-<project>-<seq>` | Link: WBS (spec 03), VO (spec 05) |
| **`productivity_norm`** | R3 | `trade_id`, `activity_code`, `uom`, `output_per_manhour`, `source`, `effective_from` | `NORM-<tenant>-<seq>` | Org-scoped library |
| **`payroll_run`** | R3 | `organisation_id`, `period_start`, `period_end`, `salary_month`, `status`, `rule_pack_version`, `total_minor`, `currency`, `workflow_instance_id`, `sif_doc_id`, `ack_doc_id`, `prepared_by`, `approved_by`, `submitted_by` | `PAY-<org>-<YYYYMM>-<seq>` | Attach: SIF, bank acknowledgement. Audit: yes |
| **`payroll_line`** | R3 | `run_id`, `worker_id`, `basic_minor`, `allowances_minor` (housing, conveyance, medical, passage, other), `overtime_minor`, `deductions_minor`, `unpaid_leave_days`, `net_minor`, `wps_fixed_minor`, `wps_variable_minor`, `currency` | `PL-<org>-<seq>` | High sensitivity (S4) |
| **`leave_record`** | R3 | `worker_id`, `type` (annual, sick, maternity, unpaid, other), `from`, `to`, `paid_fraction`, `medical_report_doc_id` | `LV-<employer>-<seq>` | Attach: medical report |
| **`end_of_service_calc`** | R3 | `worker_id`, `start_date`, `end_date`, `unpaid_absence_days`, `basic_at_exit_minor`, `years`, `amount_minor`, `currency`, `rule_pack_version` | `EOSB-<employer>-<seq>` | Attach: signed settlement |
| **`camp`, `camp_building`, `room`, `bed`** | R3 | `capacity`, `bed_type` (standard, quarantine, isolation), `status`, `gender_block`, `address`, `geo_point` | `CAMP-<tenant>-<seq>`, `BED-<camp>-<seq>` | Location: `address`, `geo_point` (pin on map) |
| **`bed_allocation`** | R3 | `bed_id`, `worker_id`, `from`, `to`, `mess_plan_id` | `BA-<camp>-<seq>` | Audit |
| **`bus_route`, `manifest`** | R3 | `route_id`, `plant_asset_id` (vehicle), `date`, `pickup_stops`, `passengers[]`, `departure_ts` | `BUS-<project>-<date>-<route>` | Link: `plant_asset` |
| **`mess_deduction`** | R3 | `worker_id`, `period`, `amount_minor`, `currency`, `basis`, `ministry_approved_service_ref`, `consent_doc_id` | `MD-<employer>-<seq>` | Attach: written agreement (R-27) |

### 4.2 Materials and supply chain (module `supply-chain`)

| Entity | Release | Key fields | Identifier | Attach / link / location / audit |
| --- | --- | --- | --- | --- |
| **`vendor`** | R3 | `organisation_id` (spec 01 `organisation`, which owns trade licence number and expiry), `categories[]`, `prequal_status`, `score_current`, `bank_account_enc`. Licence and TRN are not repeated here (C-13): licence status arrives by E-05, TRN status by port P-07 and E-69 | `VND-<tenant>-<seq>` | Attach: ISO certificates, financial statements, references. Org-scoped (tenant), optionally shared as "client-approved" with the developer |
| **`vendor_evaluation`** | R3 | `vendor_id`, `kind` (prequal, periodic), `criteria_scores`, `total`, `evaluator`, `period` | `VEV-<tenant>-<seq>` | Audit |
| **`material_requisition`** | R3 | `project_id`, `requested_by`, `needed_by`, `location_id`, `status`, `workflow_instance_id`, `lines[]` | `MR-<project>-<seq>` | Link: BOQ lines, approved submittals, `wbs_node_id`. Location: required |
| **`mr_line`** | R3 | `boq_item_id`, `item_ref`, `qty`, `uom`, `qty_cumulative_requested`, `boq_qty`, `wastage_allowance_pct`, `override_reason`, `procurement_hold` (set by E-10 and E-11, R-19) | `MR-<project>-<seq>-<n>` | |
| **`comparative_statement`** | R3 | `rfq_id` (spec 05 `rfq`), `technical_results`, `commercial_ranking`, `recommended_vendor_id`, `justification`, `workflow_instance_id` | `CS-<project>-<seq>` | Audit, signatures (U-14) |
| **`purchase_order`** | R3 | `vendor_id`, `project_id`, `currency`, `incoterm`, `incoterm_place`, `payment_terms`, `total_minor`, `status`, `workflow_instance_id`, `delivery_date`, `procurement_hold` | `PO-<project>-<seq>` plus `-R<n>` per revision | Link: `mr_line`, `comparative_statement`, `vendor`, `shipment`, `grn` |
| **`po_line`** | R3 | `mr_line_id`, `description`, `qty`, `uom`, `unit_price_minor`, `tax_code`, `qty_received`, `qty_invoiced`, `submittal_id`, `procurement_hold` | `PO-…-<n>` | Link: approved material submittal (spec 02) |
| **`trade_finance_instrument`** | R3 | `type` (LC, TT, DP, bank_guarantee_ref), `po_id`, `bank`, `amount_minor`, `currency`, `issue`, `expiry`, `status` | `TF-<project>-<seq>` | Link: bank guarantee register (spec 05 `bond`) |
| **`shipment`** | R3 | `po_ids[]`, `mode` (sea, air, road), `bl_awb_no`, `vessel_or_flight`, `etd`, `eta`, `port`, `customs_system`, `customs_ref`, `coo_doc_id`, `packing_list_doc_id`, `status` | `SHP-<project>-<seq>` | Attach: BL/AWB, invoice, packing list, COO. Location: port, bonded store |
| **`landed_cost`** | R3 | `shipment_id`, `components[]` (kind, `amount_minor`, basis), `currency`, `allocation_basis`, `status` | `LCOST-<project>-<seq>` | Audit. This module owns the components and E-57; spec 07 owns the journal and import VAT (G-46) |
| **`grn`** | R3 | `po_id`, `store_id`, `received_by`, `delivery_note_no`, `lines[]` (qty, condition), `mir_id` (spec 04 `mir`), `status`, `match_status` (a mirror set from E-68, G-40) | `GRN-<project>-<seq>` | Attach: delivery note, photos. Link: PO, MIR (spec 04), vendor invoice (spec 07). Location: store, `location_id` |
| **`min`** (material issue note) | R3 | `store_id`, `issued_to_type` (crew, subcontractor, activity), `issued_to_id`, `wbs_node_id`, `lines[]`, `backcharge_flag` | `MIN-<project>-<seq>` | Link: WBS, `subcontract` (spec 05) |
| **`stock_transfer`** | R3 | `from_project_or_store`, `to_project_or_store`, `lines[]`, `status`, `transfer_valuation_minor`, `currency` | `TRF-<tenant>-<seq>` | Cross-project within one tenant only |
| **`stock_ledger`** (append-only) | R3 | `store_id`, `item_id`, `movement_type`, `qty`, `unit_cost_minor`, `currency`, `ref_type`, `ref_id` | UUID | Audit |
| **`wastage_reconciliation`** | R3 | `project_id`, `item_id`, `period`, `theoretical_qty`, `issued_qty`, `variance_pct`, `status`, `explanation` | `WR-<project>-<period>-<item>` | |
| **`pour_request`** | R3 | `location_id`, `element`, `mix_design_id`, `planned_volume_m3`, `requested_by`, `status` | `POUR-<project>-<seq>` | Link: WIR (spec 04), pour card, cube tests (spec 04). Location: required |
| **`transit_mixer_load`** | R3 | `pour_id`, `ticket_no`, `supplier_id`, `volume_m3`, `batch_time`, `arrival_time`, `slump_mm`, `concrete_temp_c`, `discharge_start`, `discharge_end`, `outcome` (accepted, rejected), `reject_reason` | `LOAD-<pour>-<n>` | Attach: delivery ticket, photo |

**RFQ and quotation are not owned here (C-5, G-39).** Spec 05's `boq` module owns one RFQ engine with the entities `rfq`, `rfq_invite` and `quotation` and the numbering `RFQ-<scope>-<seq>`. A purchasing RFQ is an `rfq` with `purpose = purchase`. This module supplies the inputs and rules around it: the source `mr_ids[]` (kept as links on the `rfq`), the vendor eligibility rules (R-21, R-48), the technical-compliance check against approved submittals (R-19), and the `comparative_statement` and PO that follow the award.

### 4.3 Plant and logistics (module `supply-chain`)

| Entity | Release | Key fields | Identifier | Attach / link / location / audit |
| --- | --- | --- | --- | --- |
| **`plant_asset`** | R3 (a minimal record for crane and hoist booking is proposed for R2, §13 Q-T2) | `ownership` (owned, hired), `plant_category` (enum owned by this spec and used by spec 03 `dsr_equipment_line`: tower_crane, mobile_crane, hoist, excavator, pressure_vessel, vehicle, …), `make_model`, `serial_no`, `plate_no`, `owner_org_id`, `status`, `qr_code` | `EQP-<tenant>-<seq>` | Attach: registration, manuals. QR (U-06). Location: current site. Link: `ptw` (spec 04) |
| **`hire_agreement`** | R3 | `plant_asset_id`, `supplier_id`, `basis` (hourly, daily, monthly), `rate_minor`, `currency`, `wet_or_dry`, `fuel_policy`, `from`, `to` | `HA-<tenant>-<seq>` | Attach: agreement |
| **`plant_certificate`** | R3 | `plant_asset_id`, `cert_type`, `issuing_body`, `accreditation_ref`, `cert_no`, `valid_from`, `valid_to`, `safe_working_load`, `status` | `PCERT-<tenant>-<seq>` | Attach: certificate. Link: `ptw` (U-21) |
| **`plant_log`** | R3 | `plant_asset_id`, `date`, `engine_hours`, `odometer`, `operator_id`, `fuel_issued_l`, `downtime_min`, `activity` | `PLOG-<project>-<seq>` | |
| **`maintenance_job`** | R3 | `plant_asset_id`, `type` (preventive, breakdown), `due_by_hours_or_date`, `status`, `cost_minor`, `currency` | `MNT-<tenant>-<seq>` | |
| **`plant_cost_accrual`** (G-02) | R3 | `plant_asset_id`, `project_id`, `period`, `hire_minor`, `fuel_minor`, `currency`, `cost_code_id` (spec 07 `cost_code`), `status`. Computed from `hire_agreement` and `plant_log` per R-43 and published as E-60 | `PCA-<project>-<YYYYMM>-<seq>` | Audit. Consumed by spec 07 as `ActualCost` of type `PLANT` |
| **`logistics_resource`** | **R2** | `kind` (crane, hoist, loading_bay, gate, unloading_zone), `project_id`, `location_id`, `plant_asset_id` (nullable), `slot_minutes`, `calendar_ref` (spec 01 `calendar`, kind `booking`) | `LRES-<project>-<seq>` | Location |
| **`booking`** (U-19) | **R2** | `resource_id`, `requested_by`, `organisation_id`, `from_ts`, `to_ts`, `purpose`, `vehicle_ids[]`, `status`, `workflow_instance_id` | `BK-<project>-<seq>` | Link: PO/shipment (delivery slot), `ptw` (for lifting) |
| **`gate_pass`** (U-19) | **R2** | `kind` (vehicle, visitor), `holder_name`, `eid_scan_ref` (optional), `plate_no`, `valid_from`, `valid_to`, `host_user_id` | `GP-<project>-<seq>` | Emirates ID scan is personal data (§7) |
| **`lesson`** (U-30) | R3 | `title`, `category`, `phase`, `situation`, `root_cause`, `impact`, `recommendation`, `tags[]`, `source_project_id`, `status`, `workflow_instance_id` | `LL-<tenant>-<seq>` | Attach: photos, documents. Link: `ncr`, `purchase_order`, `vendor`, `incident`, `delay_event` |

### 4.4 Relationships (summary)

- `worker` 1—n `worker_document`, `worker_certificate`, `deployment`, `attendance_day`, `payroll_line`; `attendance_device` 1—n `attendance_event` n—1 `worker`.
- `material_requisition` 1—n `mr_line` → BOQ item (spec 05); spec 05 `rfq` (purpose purchase) n—n `mr_line` by link; `comparative_statement` 1—1 `rfq`; `purchase_order` 1—n `po_line` → `mr_line`; `shipment` n—n `purchase_order`; `grn` n—1 `purchase_order`; `grn` 1—1 spec 04 `mir`; `min` → `stock_ledger`; `pour_request` 1—n `transit_mixer_load`.
- `plant_asset` 1—n `plant_certificate`, `plant_log`, `maintenance_job`, `plant_cost_accrual`; `plant_asset` 0..1 `logistics_resource`.

### 4.5 Modules, entity ownership and ports (G-30, G-33)

Spec 06 is two modules in the modular monolith (ADR-0004). `workforce` sits below `quality` (spec 04 calls it for competency). `supply-chain` sits above `quality` and `contracts` and reads them through ports. The solid (port) graph stays acyclic; the event edges contain cycles by design.

| Module | Entities |
| --- | --- |
| `workforce` | `worker`, `worker_document`, `worker_certificate`, `competency_requirement`, `attendance_device`, `deployment`, `attendance_event`, `attendance_day`, `time_allocation`, `productivity_norm`, `payroll_run`, `payroll_line`, `leave_record`, `end_of_service_calc`, `camp`, `camp_building`, `room`, `bed`, `bed_allocation`, `bus_route`, `manifest`, `mess_deduction` |
| `supply-chain` | `vendor`, `vendor_evaluation`, `material_requisition`, `mr_line`, `comparative_statement`, `purchase_order`, `po_line`, `trade_finance_instrument`, `shipment`, `landed_cost`, `grn`, `min`, `stock_transfer`, `stock_ledger`, `wastage_reconciliation`, `pour_request`, `transit_mixer_load`, `plant_asset`, `hire_agreement`, `plant_certificate`, `plant_log`, `maintenance_job`, `plant_cost_accrual`, `logistics_resource`, `booking`, `gate_pass`, `lesson` |

`lesson` and `vendor_evaluation` are not named in the integration map's ownership table (section 3.2). They are placed in `supply-chain` here and flagged in §13 Q-T10.

| Port | Interface owner | Implemented by | Caller | Purpose |
| --- | --- | --- | --- | --- |
| P-02 `Competency.check(workerRef, scope, date)` | 06 `workforce` | 06 `workforce` | 04 | Valid, scope-matched certificates and documents for a permit or lifting task (R-5, R-7). Returns the named failing item |
| P-06 `AgendaSourceProvider.items(...)` | 03 | 06 (both modules) | 03 | Weekly-meeting agenda extract (§9) |
| P-07 `PartyTax.status(organisationId)` | 07 | 07 | 06 `supply-chain` | TRN status for vendor checks (R-21) |
| P-09 `BoqItems.read(contractOrTender, filter)` | 05 `boq` | 05 | 06 `supply-chain` | BOQ quantity, wastage allowance, WBS link (R-14) |
| P-10 `ContractScope.get`, `VariationQuantity.get` | 05 `contracts` | 05 | 06 `supply-chain` | Subcontract scope matrix and approved VO quantity (R-16, R-38) |
| P-12 `Calendar`, `Rules.get` | 01 | 01 | 06 both | Booking calendars, SLA clocks and every statutory value (§7) |

The attendance ingest API is owned by spec 01 (§10). Induction reaches `workforce` by E-35, not by a port.

## 5. Workflows and states

Notation: `[Role]` after a transition label is the role allowed to make it (ADR-0005 permission in §3). SLAs are defaults and tenant-configurable. Every transition writes an audit row: actor, role, device, from-state, to-state, record version, reason (mandatory on reject, cancel and override). Notifications use the platform hub (U-09); "ball in court" is shown in My Work (U-04).

**Approval-engine registrations (C-21).** These records run on spec 01 `workflow_instance`. The template keys follow the integration map (section 2.5).

| Record type | Template key | Acting roles | Engine features |
| --- | --- | --- | --- |
| Material requisition | `06.mr_approval` | Site engineer, project engineer, QS; PM and QS for an over-order override | Serial steps, override branch |
| Comparative statement | `06.cs_approval` | Procurement recommends; approvers by value | Signature (U-14) |
| Purchase order | `06.po_approval` | Tiered approvers by value (R-20), developer tier where the contract requires | Serial tiers, 2 working day SLA, delegation (U-03) |
| Payroll run | `06.payroll_run` | HR prepares, Finance approver approves, a submitter submits (R-30) | Serial with maker-checker |
| Vendor pre-qualification | `06.vendor_prequal` | Evaluators score, approver decides | Parallel scoring, single decision |
| Site logistics booking (R2) | `06.booking` | Logistics controller | Single step |
| Lesson learned | `06.lesson` | Reviewer | Single step |

### 5.1 Worker document and certificate lifecycle (BP-8.1.1 to BP-8.1.3)

```mermaid
stateDiagram-v2
    [*] --> Draft: [HR] create
    Draft --> Valid: [HR] submit with scan (the agent check writes a note)
    Valid --> Expiring: system at 90 days
    Expiring --> Critical: system at 30 days
    Valid --> Renewing: [HR] start renewal
    Expiring --> Renewing: [HR] start renewal
    Critical --> Renewing: [HR] start renewal
    Renewing --> Valid: [HR] submit new document
    Critical --> Expired: system at expiry date
    Expired --> Renewing: [HR] start renewal
    Expired --> [*]: [HR] offboard worker
```

| Item | Rule |
| --- | --- |
| Clocks | Alerts at 90, 60 and 30 days, on the expiry date, and weekly while expired. Offsets from rule pack `labour.expiry.alert_days` |
| Recipients | Worker's employer HR and the worker's foreman. For a subcontractor's worker, the main contractor's HR |
| Escalation | Expired document: HSE officer and site manager notified; worker greyed out of permit rosters (R-5) |
| Audit | Submission and any view of the unmasked number |

### 5.2 Payroll run and WPS submission (BP-8.3.1 to BP-8.3.3)

```mermaid
stateDiagram-v2
    [*] --> Draft: [HR] open period
    Draft --> Calculated: system computes lines
    Calculated --> InReview: [HR] submit
    InReview --> Calculated: [Finance] return with comments
    InReview --> Approved: [Finance approver] approve
    Approved --> SifGenerated: [HR] generate SIF
    SifGenerated --> Submitted: [Finance submitter, not the approver] upload to bank
    Submitted --> Accepted: bank acknowledgement
    Submitted --> Rejected: bank or WPS rejection
    Rejected --> Calculated: [HR] correct and recompute
    Accepted --> Closed: [Finance submitter] close
    Closed --> [*]
```

| Item | Rule |
| --- | --- |
| SLA | Statutory due date is the 1st of the following month (R-31). Internal defaults: lines calculated by day 22, approved by day 26, submitted by day 28 |
| Escalation | Not submitted by day 28: finance director notified daily. After the due date the escalation table in §7 applies and the dashboard shows the exposure |
| Notifications | Rejection reasons are shown per worker line with the bank's code |
| Audit | Run version, rule-pack version, SIF file hash, who approved, who submitted. Approver and submitter must differ (R-30) |

### 5.3 Material requisition (BP-9.1.1)

```mermaid
stateDiagram-v2
    [*] --> Draft: [Site engineer] create
    Draft --> Submitted: [Site engineer] submit
    Submitted --> Reviewed: [Project engineer] technical review
    Reviewed --> BoqChecked: system BOQ and wastage check
    BoqChecked --> Approved: [QS] approve within BOQ
    BoqChecked --> OverrideRequested: system flags over-order
    OverrideRequested --> Approved: [PM and QS] approve with reason
    OverrideRequested --> Rejected: [PM] reject
    Submitted --> Rejected: [Reviewer] reject
    Approved --> Sourcing: [Procurement] raise RFQ in spec 05 engine or PO
    Sourcing --> Closed: all lines ordered
    Draft --> Cancelled: [Requester] cancel
    Closed --> [*]
    Rejected --> [*]
    Cancelled --> [*]
```

SLA: review 1 working day, QS check 1 working day. Overdue items escalate to the project manager. Urgent MRs carry a flag and a shorter clock (4 hours). **Procurement hold (G-07):** E-10 `submittal.reviewed` with code C or D, or no approved MAS (E-11), sets `procurement_hold` on the MR line. A held line cannot leave Sourcing as an RFQ award or PO. From R3 this is a hard gate (spec 02 R-26).

### 5.4 Purchasing RFQ and comparative statement (BP-9.1.2)

The RFQ itself (draft, issue, quotes, close) runs in spec 05's single RFQ engine with `purpose = purchase` (spec 05 §5.2). This diagram shows the whole path for context. The states from `RfqDraft` to `QuotesReceived` belong to the 05 engine. This module owns the technical check, the comparative statement and the PO that follows the award.

```mermaid
stateDiagram-v2
    [*] --> RfqDraft: [Procurement] create rfq from MR, purpose purchase
    RfqDraft --> Issued: [Procurement] issue to 3 or more eligible vendors
    Issued --> QuotesReceived: close date reached
    QuotesReceived --> TechnicalEvaluation: [Procurement] open quotes
    TechnicalEvaluation --> CommercialEvaluation: [Site engineer and consultant] mark compliant
    CommercialEvaluation --> Recommended: [Procurement] submit comparative statement
    Recommended --> Awarded: [Approver by value] approve statement
    Recommended --> CommercialEvaluation: [Approver] return
    Recommended --> Retender: [Approver] reject all
    Retender --> Issued: [Procurement] re-issue
    Awarded --> [*]: E-48 rfq.awarded creates the PO draft
```

SLA: vendor response window default 7 calendar days. Quotes stay sealed to the buyer until the close date. Fewer than three quotes requires a written justification (R-18). Only vendors in status Approved or Conditional are eligible (R-21).

### 5.5 Purchase order (BP-9.1.3)

```mermaid
stateDiagram-v2
    [*] --> Draft: [Procurement] create
    Draft --> PendingApproval: [Procurement] submit
    PendingApproval --> PendingApproval: [Next tier] approve and advance
    PendingApproval --> Approved: [Final tier] approve
    PendingApproval --> Draft: [Any tier] reject with reason
    Approved --> Issued: [Procurement] send to vendor
    Issued --> PartiallyReceived: GRN accepted for part
    PartiallyReceived --> FullyReceived: GRN accepted for balance
    Issued --> FullyReceived: GRN accepted in full
    Issued --> Amending: [Procurement] raise revision
    Amending --> PendingApproval: [Procurement] submit revision
    FullyReceived --> Closed: [Procurement] close after invoice match
    Draft --> Cancelled: [Procurement] cancel
    Issued --> Cancelled: [Approver] cancel
    Closed --> [*]
    Cancelled --> [*]
```

SLA per tier: 2 working days, then escalation to the next delegate (U-03). Approval tiers are in R-20. A PO with a line on `procurement_hold` cannot be issued (R-19). Every state change publishes E-53 `po.status_changed`.

### 5.6 Shipment and customs (BP-9.2.2)

```mermaid
stateDiagram-v2
    [*] --> Ordered: PO issued
    Ordered --> Dispatched: [Procurement] factory dispatch recorded
    Dispatched --> InTransit: [Procurement] BL or AWB captured
    InTransit --> Arrived: [Procurement] vessel or flight arrival
    Arrived --> CustomsFiled: [Clearing agent or Procurement] declaration filed
    CustomsFiled --> Held: customs inspection or query
    Held --> CustomsFiled: query answered
    CustomsFiled --> Cleared: customs release
    Cleared --> DocsVerified: [Procurement] COO and packing list verified
    DocsVerified --> Delivered: [Storekeeper] GRN raised
    Delivered --> [*]
```

SLA: free storage and demurrage clocks start at Arrived (dates from the port or line, entered by the user). Alert 3 days before free time ends. Each transition accepts attachments (BL, invoice, COO, packing list, duty receipt).

### 5.7 Goods receipt and 3-way match (BP-10.1.1)

```mermaid
stateDiagram-v2
    [*] --> Received: [Storekeeper] create GRN against PO
    Received --> UnderInspection: [Storekeeper] raise MIR link
    UnderInspection --> Accepted: [Consultant and QA/QC] MIR approved
    UnderInspection --> PartiallyAccepted: [QA/QC] part rejected
    UnderInspection --> Rejected: [QA/QC] MIR rejected
    Rejected --> Returned: [Storekeeper] return to vendor
    Accepted --> Matching: system on E-67 vendor invoice received
    PartiallyAccepted --> Matching: system on invoice receipt
    Matching --> Matched: E-63 result matched
    Matching --> Mismatch: E-63 result mismatch
    Mismatch --> Matched: [Procurement and Finance] resolve
    Matched --> [*]
    Returned --> [*]
```

SLA: MIR response per spec 04. Quantity accepted is the only quantity that enters stock (R-33). The GRN subscribes to E-29 `mir.result_recorded` (spec 04): the MIR result moves it to Accepted, PartiallyAccepted or Rejected, and rejected stock is quarantined and linked to the NCR. This module owns the match function and publishes E-63. Spec 07 owns the vendor invoice and its status, and `grn.match_status` only mirrors E-68 `vendor_invoice.matched` (G-40). Accepted goods publish E-54 `grn.accepted`.

### 5.8 Concrete pour (BP-10.2.1)

```mermaid
stateDiagram-v2
    [*] --> Requested: [Site engineer] request pour
    Requested --> Approved: [Consultant] approve pour card and WIR
    Requested --> Rejected: [Consultant] reject
    Approved --> Pouring: [Site engineer] first load discharge
    Pouring --> Pouring: load accepted or rejected
    Pouring --> Completed: [Site engineer] last load discharged
    Completed --> Closed: [Site engineer] reconcile volume and cubes
    Closed --> [*]
    Rejected --> [*]
```

Approval of a pour also needs the hold point on the linked ITP point to be released: the module subscribes to E-28 `hold_point.released` (spec 04 R-1). A completed pour publishes E-62 `pour.completed`, which creates the cube set in spec 04. Cold-joint rule: the interval between consecutive loads' discharge is tracked against the limit in the approved method statement (R-39); a breach raises an alert to the site engineer and consultant during the pour.

### 5.9 Plant and certificate (BP-10.3.1, BP-10.3.2)

```mermaid
stateDiagram-v2
    [*] --> Registered: [Plant manager] register asset
    Registered --> Certified: [Plant manager and Consultant] certificate verified
    Certified --> InService: [Plant manager] assign to project
    InService --> ExpiringCert: system at 30 days to certificate expiry
    ExpiringCert --> Certified: [Plant manager] new certificate verified
    ExpiringCert --> Blocked: system at expiry
    InService --> Blocked: [HSE] stop use
    Blocked --> Certified: [Plant manager] recertified and verified
    InService --> Breakdown: [Operator or Plant manager] log breakdown
    Breakdown --> InService: [Plant manager] returned to service
    InService --> Demobilised: [Plant manager] release
    Demobilised --> [*]
```

Lifting: spec 04 publishes E-34 `ptw.status_changed` naming the plant asset on a lifting permit, and this module publishes E-59 `plant_certificate.status_changed` so the permit can be checked (U-21).

### 5.10 Vendor pre-qualification (BP-9.3.1, U-27)

```mermaid
stateDiagram-v2
    [*] --> Applied: [Procurement or Vendor portal] submit documents
    Applied --> DocsVerified: [Procurement] verify licence, TRN, ISO
    DocsVerified --> Evaluated: [Evaluators] score criteria
    Evaluated --> Approved: [Approver] approve
    Evaluated --> Conditional: [Approver] approve with conditions
    Evaluated --> Rejected: [Approver] reject
    Approved --> Suspended: system at trade licence expiry or [Approver] suspend
    Conditional --> Approved: [Approver] conditions met
    Suspended --> Approved: [Procurement] valid documents restored
    Approved --> ReEvaluation: system at annual review date
    ReEvaluation --> Approved: [Approver] re-approve
    ReEvaluation --> Suspended: [Approver] score below threshold
    Rejected --> [*]
```

### 5.11 Site logistics booking (U-19)

```mermaid
stateDiagram-v2
    [*] --> Requested: [Foreman or Site engineer] request slot
    Requested --> Approved: [Logistics controller] approve
    Requested --> Declined: [Logistics controller] decline with alternative
    Approved --> CheckedIn: [Security] scan pass at gate
    CheckedIn --> Completed: [Security or Requester] check out
    Approved --> NoShow: system at slot end plus grace
    Approved --> Cancelled: [Requester] cancel
    Completed --> [*]
    NoShow --> [*]
    Declined --> [*]
    Cancelled --> [*]
```

SLA: decision within 4 working hours for requests more than 24 hours ahead. Overlapping approved bookings on one resource are rejected by the system (R-44).

### 5.12 Lessons learned (U-30)

```mermaid
stateDiagram-v2
    [*] --> Draft: [Any project user] capture
    Draft --> InReview: [Author] submit
    InReview --> Published: [Reviewer] approve and tag
    InReview --> Draft: [Reviewer] return
    Published --> Superseded: [Reviewer] replace with newer lesson
    Published --> Archived: [Reviewer] archive
    Superseded --> [*]
    Archived --> [*]
```

## 6. Business rules and validations

Rules are numbered and testable. Statutory parameters are read from rule packs (ADR-0006), never hard-coded; each calculation stores the rule-pack version it used.

### 6.1 Workforce

| ID | Rule |
| --- | --- |
| R-1 | A worker cannot be saved without employer, trade and at least one identity document type. Passport number, Emirates ID number and labour-card number are unique per tenant (checked via blind index, not decrypted values). |
| R-2 | Identity fields (`passport`, `emirates_id`, `uid`, `labour_card_no`, `visa_file_no`, `dob`, `iban`) are stored with application-level field encryption (ADR-0005). `worker:view` returns them masked (last four characters), as spec 01 S3 requires. `worker:view_identity` reveals them, needs a reason code, and each reveal is logged. Exports contain masked values unless the caller holds both `worker:export` (proposed) and `worker:view_identity`. |
| R-3 | Wage fields (basic, allowances, deductions, gratuity, bank account) are never returned by an endpoint unless the caller holds `worker:view_wage`. Search, lists, logs and AI context (ADR-0008) never include wage or identity values. |
| R-4 | Expiry alerts fire at each configured offset (default 90, 60, 30 days), on the expiry date, then weekly while expired. An alert is idempotent: a document produces one alert per offset. |
| R-5 | A worker with an expired residence visa, labour card, Emirates ID or medical fitness, or without a valid site induction, cannot be added to a permit-to-work roster, assigned to a crew for new work, or pass a gate scan (the gate shows the specific reason, for example "visa expired" or "induction missing", not a generic error). Induction is owned by spec 04 (`induction`, spec 04 R-33); this module only reads its validity. An authorised HR user can record a time-boxed exception with reason; it is audited and expires automatically. **Offline gate staleness:** a gate device holds a cached authorisation list. When the list is older than the tenant setting `gate.auth_list_max_age_minutes` (**product default 240 minutes, not a legal value**), the gate shows a warning and every scan is stored with `verification=unverified`; those scans appear in a review queue for the timekeeper and are never silently treated as authorised. Staleness is measured as monotonic time since the list was received, not by the device clock. After a reboot with no sync the age is unknown and counts as stale. On sync the server attaches a `verification_hint` (`would_pass` or `would_fail:<reason>`) but the event stays unverified until a reviewer decides (R-52); it is never promoted automatically. Each device has an event buffer cap (tenant setting, product default 10,000 events); when it is full the device refuses new scans with a visible message and never drops events silently. Induction validity arrives by E-35 `induction.status_changed`. |
| R-6 | Withdrawn by L-057: no person verifies a document. The agent check writes a note and never blocks. |
| R-7 | A skill certificate is valid for a task only when its `scope` matches (for example, crane class or welding process) and today is within `valid_from` to `valid_to`. The required certificate types come from `competency_requirement`. This is the check U-21 and spec 04 call. It is exposed as port P-02 `Competency.check`. |
| R-8 | A record-only subcontractor's workers are created and edited by the main contractor, which is their record owner (L-061). A second main contractor on the project cannot read or edit them. |
| R-9 | A worker can have only one open deployment per project and cannot be deployed to two projects with overlapping dates unless the employer is shared and both are flagged as part-time. |
| R-10 | Attendance events are append-only and idempotent on (`device_id`, `device_seq`) (ADR-0010 Amendment 1 A4). A replay writes nothing. The same pair with a different payload hash is rejected for that event only, with the result reason `SEQUENCE_REUSED`, and audited. The batch is not rolled back. A duplicate event inside the configured debounce window (default 60 seconds, same direction) is stored, may be marked `debounced` as a best-effort hint, and counts once. Views compute the debounce on read, and presence never depends on the stored marker. Replay protection also uses the request signature timestamp and nonce enforced by the ingest API (spec 01, ADR-0010 D1). |
| R-11 | Manual attendance correction needs a reason, is allowed only before the day is locked (default lock at 48 hours), and keeps the original event. After lock, only an approver can reopen, with a reason. |
| R-12 | Hours allocated to WBS/variation for a worker-day must equal the worked minutes of that day (tolerance 0 minutes). The day cannot be locked while unallocated time remains, except for non-productive codes (idle, weather, waiting for instruction), which are allocated to those codes. Weather and instruction-delay codes link to delay-event evidence (U-23). |
| R-13 | Productivity factor = actual output ÷ (norm output per man-hour × man-hours allocated). Output comes only from approved progress (spec 03), not from the timekeeper. Output arrives by E-20 `progress.node_certified`. |

### 6.2 Procurement and imports

| ID | Rule |
| --- | --- |
| R-14 | An MR line must reference a BOQ item. For each item, requested quantity must satisfy: `cumulative_MR_qty + this_line_qty ≤ BOQ_qty × (1 + wastage_allowance_pct)`. `cumulative_MR_qty` counts all non-cancelled, non-rejected MRs for that BOQ item. BOQ quantity and wastage allowance are read through port P-09. |
| R-15 | If R-14 fails, the line is flagged "over BOQ". Tenant setting per item class chooses **block** or **flag for override**. Override needs PM and QS approval and a reason. The overrun quantity and value feed the cost report. |
| R-16 | A BOQ item with an approved variation order (spec 05) uses `BOQ_qty + approved_VO_qty`. An unapproved or pending VO adds nothing. Approved VO quantity is read through port P-10 and E-44 `vo.approved`. |
| R-17 | `wastage_allowance_pct` is defined per material class in the project's material-control settings, defaulting to the tenant standard. It is a contractual or internal parameter, not a statutory one. |
| R-18 | A purchasing `rfq` (spec 05 engine, `purpose = purchase`) for a value above the tenant competitive-bidding threshold needs at least three invited vendors. Awarding on fewer than three quotes needs a written justification and one level higher approval. |
| R-19 | The technical evaluation of a quote is "compliant" only when the quoted material has an approved material submittal (MAS) in spec 02 for the same item and revision, or the quote is marked as an alternative that triggers a new submittal. A PO line for a controlled material must carry the approved `submittal_id`. E-10 `submittal.reviewed` with code C or D, or no approved MAS (E-11), sets `procurement_hold` on the MR line and the PO line (G-07). Until R3 spec 02 only flags the line; from R3 the hold is a hard gate. |
| R-20 | **PO approval matrix** (default values, per tenant, contractual not statutory; an editable table in settings): up to AED 25,000 project manager; above 25,000 to 250,000 procurement manager; above 250,000 to 1,000,000 commercial director; above 1,000,000 managing director. A project's contract may add a developer approval tier for nominated suppliers or for value above a contract threshold (then the developer's approver is a mandatory step, L-023). The preparer cannot approve; each tier approves in sequence; amending a PO re-evaluates the tier on the revised total. |
| R-21 | A PO cannot be issued to a vendor whose status is not Approved or Conditional, or whose trade licence has expired (VISION principle 9). Conditional vendors need the condition recorded on the PO. |
| R-22 | A PO's `incoterm` must be one of the Incoterms 2020 codes (EXW, FCA, FAS, FOB, CFR, CIF, CPT, CIP, DAP, DPU, DDP) for imports, and the named place is mandatory. Local purchases may use "delivered to site". The Incoterm decides which cost components the supplier price already includes (R-24). |
| R-23 | `payment_terms` is one of: CDC (cash against delivery/documents), LC, TT in advance, TT on delivery, credit N days (30, 60, 90 or custom). An LC term requires a linked `trade_finance_instrument`. An advance payment above the tenant limit (default 10% of PO) requires an advance-payment guarantee reference. |
| R-24 | **Landed cost.** For shipment line *i*: `CIF_i = FOB_i + Freight_i + Insurance_i` (components already in the supplier's price per the Incoterm are not added twice). `Duty_i = DutyRate_i × CIF_i` where `DutyRate_i` comes from the rule pack by HS code (default 5% general rate, §7). `Landed_i = CIF_i + Duty_i + PortAndTerminal_i + DeliveryOrder_i + ClearingAgent_i + InlandTransport_i + OtherDirect_i`. Unit landed cost = `Landed_i ÷ qty_received_i`. Recoverable import VAT is excluded from cost and tracked for spec 07. Shared costs (freight, insurance, port, agent) are apportioned across lines by the shipment's configured basis: value for insurance and agent fees, weight or volume (chargeable) for freight and port handling. The allocation basis is stored on the landed-cost record. This module owns the components and publishes E-57 `landed_cost.finalised`. Spec 07 owns the journal, account mapping and VAT on imports (G-46). Amounts are `_minor` integers with `currency`. |
| R-25 | Landed cost is provisional until the customs declaration and carrier invoices are attached, then finalised. Finalising restates stock valuation through `stock_ledger` adjustments, never by editing history. |
| R-26 | A shipment cannot reach Delivered unless its COO and packing-list documents are attached and the received quantity is reconciled against the packing list (differences become GRN discrepancies). A packing-list mismatch above the tolerance (default 2%) raises a claim task. |
| R-33 | Only quantity accepted on the GRN (after MIR) enters stock. Rejected quantity stays in a quarantine location until returned or scrapped. |

### 6.3 Payroll, leave and gratuity

| ID | Rule |
| --- | --- |
| R-27 | **Deductions** are allowed only in the cases of Federal Decree-Law 33 of 2021 Article 25(1), each with a basis code and the attachment named below, and within its limit. "Wage" means the basic wage plus cash allowances and in-kind benefits (Article 1 definition); percentages apply to the wage payable for the period. (a) **Loan recovery**: written consent, no interest. (b) **Recovery of amounts paid in excess of entitlement**: at most 20% of the wage. (c) Contributions to bonuses, pensions and insurance under legislation in force. (d) Savings Fund contributions or Fund loans approved by the Ministry. (e) **Instalments for a social project or any benefit or service provided by the employer and approved by the Ministry, with the worker's written agreement.** (f) **Violation fines** under the Ministry-approved penalty regulation: at most 5% of the wage. (g) **Debts due under a judgment**: at most a quarter (25%) of the wage, except alimony, which may exceed it; several debts are paid by privilege category. (h) **Damage recovery** for destroyed or lost employer property caused by the worker's mistake or breach of instructions: at most 5 days' wage per month; more only with court approval. Article 25(2): when several deductions or withholdings apply, **the total may not exceed 50% of the wage**. A payroll line breaching any per-case limit or the 50% cap is blocked, never silently reduced. **Mess and camp-food deductions** are allowed only as an Article 25(1)(e) service: the service must be Ministry-approved and the worker's written agreement is attached (`mess_deduction.consent_doc_id`). Without both, the deduction type is disabled. The monthly percentage that clause (a) refers to for loan instalments was not separately found in the text read; until the Executive Regulations are checked (Q-L4), loan instalments are limited only by the 50% cap. |
| R-28 | **Hourly basic rate** `H = basic_monthly_wage ÷ 30 ÷ normal_daily_hours`. The divisor 30 follows Article 67 (a month is 30 days); `normal_daily_hours` is the contract's normal hours (default 8, Article 17; reduced by 2 per day in Ramadan, §7). The use of this divisor is a rule-pack parameter pending confirmation against the Executive Regulations (§7, UNVERIFIED). |
| R-29 | **Overtime** (Article 19). Daytime overtime pay = `OT_hours × H × 1.25`. Overtime between 22:00 and 04:00 = `OT_hours × H × 1.50`; shift workers are excluded from the night uplift. Rest-day work (Article 19(4)) and public-holiday work (Article 28(2)) are compensated by a substitute day off **or** by `day_wage + 0.50 × basic_wage_for_that_day`, where `day_wage = basic_monthly_wage ÷ 30` and the uplift base is basic wage. Overtime per day ≤ 2 hours unless the Executive Regulation conditions apply, and total hours ≤ 144 per 3 weeks. Multipliers are minimums ("not less than"): contracts may pay more. Overlap of night and rest-day uplifts is not specified in the text read: the engine applies the higher single multiplier and flags the line for review (§13 Q-L2). |
| R-30 | **Maker-checker in payroll.** Always enforced: the approver of a payroll run is not its preparer, and the approver is not the person who submits the SIF to the bank. The preparer may also be the submitter. Tenant option `payroll.sod.three_person` (**product default `false`, not a legal value**), when `true`, additionally requires the preparer, approver and submitter to be three different people. Every run records who prepared, approved and submitted it in the audit log. A tenant with a single user holding the approve permission cannot approve a run it prepared and so cannot complete it until a second approver exists. |
| R-31 | Wage due date is the 1st day of the Gregorian month for the preceding month (Ministerial Resolution 340 of 2026). The system computes `days_late = submission_date − due_date` and surfaces the escalation steps of Annex 1 (§7). An establishment is compliant if at least 85% of total wages due are transferred by the due date; the dashboard shows this ratio per run. |
| R-32 | **Annual leave** (Article 29): 30 days per year of service; 2 days per month of service for service of more than six months and less than one year; leave for parts of the last year if service ends before the balance is used. Accrual per day = `30 ÷ 365`. Unpaid leave days are excluded from the service term (Article 51(4)). Carry-forward and cash settlement follow the tenant policy within the Executive Regulations (§7). |
| R-34 | **Sick leave** (Article 31): notification within 3 working days with a medical report from a licensed medical entity; no paid sick leave in the probation period; up to 90 days per year after probation: days 1–15 at full pay, days 16–45 at half pay, days 46–90 unpaid; no pay if the sickness resulted from misconduct as defined by the Executive Regulations (§7). Sick-leave day number is counted per calendar year of service anniversary (the year basis is **UNVERIFIED**, §13 Q-L3) and drives the pay fraction. |
| R-35 | **End-of-service gratuity** (Article 51, foreign full-time worker). Let `service_days` be calendar days from start to end minus unpaid absence days, `years = service_days ÷ 365` (Article 67), `daily_basic = last_basic_monthly ÷ 30`. If `years < 1`: gratuity = 0. Otherwise `gratuity = min( (21 × min(years, 5) + 30 × max(years − 5, 0)) × daily_basic , 24 × last_basic_monthly )`. The cap implements "does not exceed two years' wage" (Article 51(6)). Fractions of a year are pro-rated (Article 51(3)). The base is the **last basic wage only** (no allowances). Piece-rate workers use the average daily wage of the last six months (Articles 23 and 51(5)). Outstanding deductions are subtracted per Article 51(7) and R-27. For nationals, pension legislation applies and the module only flags them. Golden-vector tests per rule-pack version: for example 6 years 0 days, basic 3,000/month → `(21×5 + 30×1) × 100 = 13,500` AED. |

### 6.4 Plant, stock, concrete and logistics

| ID | Rule |
| --- | --- |
| R-36 | A plant asset in a category that requires third-party certification cannot be assigned to a project, booked (U-19) or named on a lifting permit (U-21, spec 04) unless it has a verified, unexpired certificate from an issuer on the tenant's accepted-body list. The expiry alert offsets are 60, 30 and 7 days. |
| R-37 | A MIN needs stock available at the store (no negative stock) unless an authorised override with reason is given. A MIN above the item's quantity limit needs engineer approval. |
| R-38 | A MIN to a subcontractor is back-charge-flagged by default for materials the subcontract says are subcontractor-supplied. The flag creates a back-charge candidate in spec 05 and cannot be removed without a reason. The flag publishes E-61 `min.backcharge_flagged`; E-46 `backcharge.applied` closes the candidate. |
| R-39 | **Cold joint.** For each element, the maximum interval between consecutive loads' discharge (initial-set window) is read from the approved method statement or mix design (parameter on the pour request, no default invented). If `discharge_start(load n) − discharge_end(load n−1)` exceeds the limit, the system raises a cold-joint alert. |
| R-40 | A transit mixer load is rejected if arrival slump or concrete temperature falls outside the mix-design acceptance band stored on the mix design. Acceptance bands are project specification data, not system defaults. A rejected load needs a reason and a photo and is reported to the supplier. |
| R-41 | **Wastage.** `variance_pct = (issued_qty − theoretical_qty) ÷ theoretical_qty × 100`, where `theoretical_qty` = approved progress quantity × BOQ consumption factor. A variance above the item's tolerance band opens a review task and requires an explanation before period close. |
| R-42 | Inter-site transfers are allowed only within the same tenant. The receiving project's store creates the GRN-equivalent. The transfer valuation uses the weighted average cost at transfer time and is recorded in both projects' ledgers. |
| R-43 | Hired plant billing = hire basis × rate, from `hire_agreement` and plant logs; wet hire includes operator and fuel, dry hire does not. Idle and breakdown time is deducted per the agreement's terms. |
| R-44 | Two approved bookings cannot overlap on the same logistics resource. A booking for a crane or hoist requires a plant asset with a valid certificate (R-36) and an operator with a valid certificate (R-7). |
| R-45 | A visitor or vehicle pass expires at `valid_to`. An Emirates ID scan, if used, stores only the fields needed to issue the pass, is encrypted (R-2), and is purged after the tenant retention period. |
| R-46 | A lesson cannot be published without a root cause and a recommendation. |
| R-47 | Lessons are visible only within the owning tenant. Cross-tenant sharing is never automatic. |
| R-48 | Vendor trade licence or insurance expiry moves the vendor to Suspended on the expiry date and blocks new POs (R-21). Open POs are flagged, not cancelled. The expiry arrives as E-05 `organisation.licence_status_changed` from spec 01 (the licence is a field of `organisation`, not of `vendor`), and TRN status by port P-07 and E-69. |
| R-49 | **Vendor scorecard (U-27).** `Score = Σ(weight_k × normalised_score_k)` over criteria with weights summing to 100: default quality (NCRs against the vendor's deliveries and work) 30, delivery (on-time-in-full against PO date) 25, safety (incidents and violations) 15, commercial (price compliance and claims) 15, documentation and responsiveness 10, financial standing 5. Weights and the approval threshold (default 70) are tenant settings. Scores are computed from system data wherever possible, with manual entry only for criteria without data. |
| R-50 | **3-way match.** A supplier invoice line matches when `abs(invoice_qty − accepted_GRN_qty) ≤ qty_tolerance` and `abs(invoice_price − PO_price) ≤ price_tolerance` (defaults 0% quantity and 2% price, tenant-configurable per item class) and the invoice does not exceed `PO_qty − previously_invoiced_qty`. Match status is written to the GRN and PO; payment authorisation is spec 07. The match is event-driven: E-67 `vendor_invoice.received` (spec 07 owns the invoice and its status) triggers the evaluation and the result is published as E-63 `three_way_match.evaluated`. `grn.match_status` mirrors E-68 `vendor_invoice.matched`. |

### 6.5 Devices and attendance assurance (ADR-0010)

These rules apply from R1 for every device class (ADR-0010 Amendment 1, L-053). Spec 01 owns the credential record and the ingest API; this spec owns the registry and the attendance rules.

| ID | Rule |
| --- | --- |
| R-51 | An `attendance_event` with `verification = unverified` never feeds `attendance_day`, `time_allocation` or payroll (WPS) until a reviewer confirms it. A rejected event never counts. |
| R-52 | Deciding an unverified event needs `attendance_review:decide`. Confirm or reject each needs a reason and is audited. A decision on `LATE_FROM_REVOKED_DEVICE` needs a security supervisor who is not the device's enroller. Bulk decisions are allowed only for `LIST_STALE` events whose `verification_hint` is `would_pass`. Items age on a 3 working day SLA (product default) and then escalate. |
| R-53 | An event with `source = manual` (a foreman or timekeeper entering attendance for a worker) needs a supervisor co-sign (`attendance_event:approve`) by a different user before it counts. `presenter_asserted` is an authenticated user action recorded by the toolbox-talk presenter (spec 04 R-32). It is not a device event, needs no co-sign, and is never accepted for safety-critical rosters (R-56). |
| R-54 | **Two-person activation.** A user with `attendance_device:manage` creates the registry entry (`status = pending`) and gets a one-time enrolment code valid 15 minutes (product default). A different user holding `attendance_device:approve` must approve before the device becomes `active`. The enroller can never approve. Tenants cannot disable this for devices of kind turnstile, biometric, face or kiosk. |
| R-55 | **Revocation** takes effect within 60 seconds. A revoked device may use only the quarantine-only ingest path: its events are stored `unverified` with reason `LATE_FROM_REVOKED_DEVICE` and go to the review queue; `device_ts` is not trusted. Every other call returns `DEVICE_REVOKED`. No event is dropped silently. |
| R-56 | **Anti-spoofing flags.** A per-worker velocity check (the same worker at two sites, or in twice without an out, within a tenant-configurable window) flags the event for review (`VELOCITY_FLAG`) and does not reject it. Device-versus-server clock skew over 5 minutes is flagged. Events with `assurance = unattended_qr` or `presenter_asserted` are accepted for attendance but never suffice for a safety-critical roll call: permit team lists and musters read `device_verified` or `attended_qr` only. |
| R-57 | **Kiosk scope.** An enrolled kiosk allows clock-in and clock-out, signing an open toolbox talk or induction for its project and location, and showing the worker's own pass verdict. It does not allow lookup by a typed name or number, viewing any list, editing, uploading or exporting, and **no hazard, incident or defect reporting**: the foreman raises the hazard observation for the crew. The kiosk shows only the masked form (short display name, trade, employer, verdict, and for a failure the document type, for example "visa expired"). It never shows ID numbers, dates, document images, wages, bank details or phone, and clears after 5 seconds (product default). |
| R-58 | **QR touchpoint.** A QR touchpoint is a registered scanner device reading the worker's card. A worker scanning with an unregistered personal phone is not accepted. An anonymous scan of any QR reveals nothing except a sign-in prompt (ADR-0010 D2). The gate card is a separate token class, and a lost card is revoked at once (`qr_code:revoke`, requested in §3.1.3). Offline gates keep accepting it until their cached list refreshes, up to `gate.auth_list_max_age_minutes` (R-5). |
| R-59 | **Imports and adapters.** A CSV import is a batch that counts only after a co-sign by a different user holding `attendance_event:approve`. A file whose hash was already imported is refused. Events from a vendor terminal through push, pull or import carry `assurance = vendor_asserted`. An adapter may not skip a credential check or add a field that is not in the normalised event (ADR-0010 Amendment 1 A2). |
| R-60 | **No biometric data.** The platform stores no template, image or raw sample from any device, and offers no opt-in to do so in R1. A match confidence is kept if the vendor sends it. An ingest field that looks like biometric data fails the build (ADR-0010 Amendment 1 A3). |
| R-61 | **Clock skew.** Each upload batch carries the device time at sending. Skew never rejects an upload. If the batch skew against the server exceeds `attendance.max_skew_seconds` (product default 300), every event of the batch is kept, stored `unverified` with reason `CLOCK_SKEW` and flagged. The device time is never rewritten (ADR-0010 Amendment 1 A4). |
| R-62 | **Who sees an attendance event.** The organisation that owns the device and the worker's employer read the event. Every other party sees per-employer headcounts only, for an employer with at least 5 people on the project, with smaller employers folded into one pooled row that shows only if it has at least 5 (the staff-documents rule). Attendance holds no pay rate and no amount. |

## 7. UAE regulatory rules

Verification date for every entry below is **2026-12-07** unless stated. Status key:

- **VERIFIED**: the official text or page was fetched and read in this session.
- **EXCERPT**: an official page appeared in search results with the relevant text, but the page was not read in full here; re-verify before go-live.
- **UNVERIFIED**: no official source was accessed; do not rely on it. These must be resolved before the rule pack is seeded (ADR-0006).

| # | Jurisdiction | Rule and parameters | Official source and date verified | Status | Rule pack |
| --- | --- | --- | --- | --- | --- |
| UR-1 | Federal | Normal working hours: 8 per day or 48 per week (Art. 17(1)). Breaks: no more than 5 consecutive hours without a break or breaks of at least one hour in total, not counted in working hours (Art. 18). Commute not counted. | MoHRE publication of Federal Decree-Law 33 of 2021, <https://www.mohre.gov.ae/assets/download/7b5f3974/Federal%20Decree-Law%20No.%2033%20of%202021%20Regarding%20the%20Regulation%20of%20Employment%20Relationship%20and%20its%20amendments_638990571068264034.pdf.aspx>, 2026-12-07; u.ae <https://u.ae/en/information-and-services/jobs/sector-of-employment/employment-in-the-private-sector/working-hours>, 2026-12-07 | VERIFIED | Yes: `labour.hours.normal_daily=8`, `normal_weekly=48`, `break_after_hours=5` |
| UR-2 | Federal | Ramadan: working hours reduced by 2 hours per day (Art. 17(4) delegates to Executive Regulations). | u.ae working-hours page, <https://u.ae/en/information-and-services/jobs/sector-of-employment/employment-in-the-private-sector/working-hours>, 2026-12-07 | VERIFIED (u.ae statement); Executive Regulation text not read | Yes: `labour.hours.ramadan_reduction=2`, dated per year |
| UR-3 | Federal | Overtime (Art. 19): max 2 extra hours/day unless Executive Regulation conditions; total hours ≤ 144 per 3 weeks; pay = normal-hour wage on basic wage plus **not less than 25%**; overtime between 22:00 and 04:00 plus **not less than 50%**, shift workers excluded. | MoHRE law text (URL in UR-1), 2026-12-07; u.ae working-hours page, 2026-12-07 | VERIFIED | Yes: `labour.overtime.day_multiplier=1.25`, `night_multiplier=1.50`, `night_window=22:00–04:00`, `max_daily_overtime=2`, `max_hours_per_3_weeks=144` |
| UR-4 | Federal | Work on the contractual weekly rest day (weekend): substitute day off, or wage of that day plus **not less than 50% of basic wage** for that day (Art. 19(4)). No more than two consecutive weekend days worked, except day workers (Art. 19(5)). | MoHRE law text (UR-1), 2026-12-07 | VERIFIED | Yes: `labour.restday.premium=0.50`, `max_consecutive_rest_days_worked=2` |
| UR-5 | Federal | Public holidays are paid days off, defined by Cabinet resolution (Art. 28(1)). Work on a public holiday: another day off, or the day's wage plus **not less than 50% of basic wage** (Art. 28(2)). **The Cabinet's holiday calendar was not retrieved.** | MoHRE law text (UR-1), 2026-12-07 | Art. 28 VERIFIED; holiday calendar UNVERIFIED | Yes: `labour.holiday.premium=0.50`; calendar as dated data per year |
| UR-6 | Federal | Annual leave (Art. 29): 30 days per year of service; 2 days per month if service is more than 6 and less than 12 months; leave for part of the last year if service ends before the balance is used. Leave may not be withheld for more than two years unless the worker chooses to carry forward or take cash, within regulations. | MoHRE law text (UR-1), 2026-12-07 | VERIFIED (Art. 29 read; carry-forward detail is in the Executive Regulations, not read: EXCERPT) | Yes: `labour.leave.annual_days=30`, `monthly_accrual_days=2` |
| UR-7 | Federal | Sick leave (Art. 31): notify within 3 working days with a licensed medical report; no paid sick leave during probation; after probation up to 90 days a year: first 15 days full pay, next 30 days half pay, remainder unpaid; no pay where sickness results from misconduct per the Executive Regulations; employer may terminate after sick leave is exhausted if the worker cannot return, with all entitlements. | MoHRE law text (UR-1), 2026-12-07; u.ae sick leave page <https://u.ae/en/information-and-services/jobs/employment-in-the-private-sector/types-of-leaves-and-entitlements-in-the-private-sector/sick-leave> (appeared in search, EXCERPT) | VERIFIED | Yes: `labour.sick.tiers=[15@1.0, 30@0.5, rest@0]`, `max_days=90` |
| UR-8 | Federal | Maternity leave (Art. 30): 60 days (45 full pay, 15 half pay) plus unpaid extension rules. Modelled because the worker master covers all staff, though most site labour is not affected. | MoHRE law text (UR-1), 2026-12-07 | VERIFIED | Yes |
| UR-9 | Federal | End-of-service gratuity for a full-time foreign worker with at least one year of continuous service (Art. 51): 21 days' wage for each of the first five years and 30 days' wage for each year beyond, on the **last basic wage**; pro-rata for part years; unpaid absence days excluded; total capped at two years' wage; employer may deduct amounts payable under law or judgment. Month = 30 days and year = 365 days (Art. 67). The Cabinet may approve alternative schemes (Art. 51(8)); MoHRE describes a voluntary savings scheme with employer contributions of 5.83% (under 5 years) and 8.33% (over 5 years) of basic salary (EXCERPT only). | MoHRE law text (UR-1), 2026-12-07; u.ae <https://u.ae/en/information-and-services/jobs/Sector-of-employment/employment-in-the-private-sector/end-of-service-benefits-for-employees-in-the-private-sector> (search excerpt, 2026-12-07) | Art. 51 and 67 VERIFIED; savings-scheme percentages EXCERPT | Yes: `labour.eosb.tier1_days=21`, `tier1_years=5`, `tier2_days=30`, `cap_months=24`, `min_service_years=1` |
| UR-10 | Federal | Wage payment: due date is the 1st of the Gregorian month for the preceding month; compliant if at least 85% of total wages due are transferred by the due date; workers with a lawful deduction are treated as paid if they receive at least 85%; payment must go through WPS or a system the Ministry approves; exclusions in Art. 4 (for example workers with absconding reports, workers on approved unpaid leave, wage claims before the court). In force from 2026-06-01, replacing Ministerial Resolution 598 of 2022. | MoHRE Ministerial Resolution No. 0340 of 2026, <https://www.mohre.gov.ae/assets/download/1f19ab7b/Ministerial%20Resolution%20No.%200340%20of%202026.pdf.aspx>, 2026-12-07 | VERIFIED | Yes: `wps.due_day=1`, `wps.compliance_threshold=0.85` |
| UR-11 | Federal | Escalation for late wages (Annex 1 of Res. 340/2026), counted from the due date: electronic monitoring from day 0; alerts from day 2; suspension of new work permits on day 5; on day 11 the administrative fine under Cabinet Resolution 21 of 2020 and reclassification to the Third Category for a repeated violation within six months; on day 16 automatic registration of labour disputes and permit suspension for establishments with 25 or more workers (or same-owner establishments with 25 or more unpaid workers). The fine amount was not read. | Resolution 340 of 2026 (URL in UR-10), 2026-12-07 | VERIFIED for the schedule; fine amount UNVERIFIED | Yes: `wps.escalation=[0,2,5,11,16]` |
| UR-12 | Federal (Central Bank / MoHRE) | WPS SIF layout: record types EDR (employee detail), EVP (variable pay detail), SCR (summary), plus FDR and FCR for refunds. Field lists are in §10. The layout was read from a **bank-published guide** (Dubai Islamic Bank) that reproduces the ministry format with a 2016 sample, not from the Central Bank specification. Resolution 340 of 2026 allows "any other systems adopted by the Ministry", so the current required format may differ. | <https://www.dib.ae/docs/default-source/wps-guidelines/wps-file-format-reference-guide_v1-1.pdf>, 2026-12-07 (secondary, agent bank) | **UNVERIFIED** against the official Central Bank / MoHRE specification | Yes: `wps.sif.layout_version`; format as versioned template |
| UR-13 | Federal | Mid-day break: no work directly under the sun in open places between 12:30 and 15:00, from 15 June to 15 September each year (Ministerial Resolution 44 of 2022). Exemptions exist for work that cannot be postponed (the guidance mentions pouring concrete and asphalt, EXCERPT). The attendance and pour modules must show this window. | u.ae working-hours page, 2026-12-07 (VERIFIED for window); MoHRE <https://www.mohre.gov.ae/en/guidance-and-awareness-portal-new/the-midday-break> (search excerpt) | Window VERIFIED; exemptions EXCERPT | Yes: `hse.midday_break` (owned by spec 04) |
| UR-14 | Federal | Labour accommodation standards (space per bed, ventilation, facilities) were set by Ministerial Resolution 44 of 2022 Art. 4; a second pass says Ministerial Resolution 122 of 2026 (in force 27 February 2026, secondary source, unverified) replaced that article. Figures from Cabinet Resolution 13 of 2009 and Ministerial Resolution 212 of 2014 are known from a government summary only and are not confirmed (`docs/research/rule-pack-sources.md` section 10, R2-21). Camp capacity rules in this module use tenant-entered limits until verified. | <https://mohre.gov.ae/assets/download/4f4a2f6a/ministerial-resolution-no-44-of-2022-and-its-amendments.aspx> (search result only) | **UNVERIFIED** | Yes (once verified): `camp.min_space_per_bed` |
| UR-15 | Federal | Personal Data Protection Law (Federal Decree-Law 45 of 2021, in force 2 January 2022): applies to processing by electronic systems; sensitive data includes biometric data and health data; controllers must notify the data office of breaches and inform affected people (Art. 9); cross-border transfers are regulated (Arts. 22 and 23). Passport numbers, Emirates ID, wages and biometric templates must be handled as personal data; facial templates are sensitive. Detailed obligations (lawful bases, consent, subject rights, retention) were not read in full. | <https://uaelegislation.gov.ae/en/legislations/1972> and <https://u.ae/en/about-the-uae/digital-uae/data/data-protection-laws>, 2026-12-07 (search excerpts) | EXCERPT; Executive Regulations and notification deadlines UNVERIFIED | No (design constraints, tracked as controls) |
| UR-16 | Federal | Customs duty: 5% of the value of goods plus cost, freight and insurance (CIF) is the general rate; higher rates on alcohol (50%) and tobacco (100%); exemptions and specific tariff lines vary by HS code under the Unified Customs Tariff of the GCC States. The u.ae page returned 404 when fetched directly; the text above comes from the search excerpt of the page. | u.ae rate-of-customs-duty page, <https://u.ae/en/information-and-services/finance-and-investment/clearing-the-customs-and-paying-customs-duty/rate-of-customs-duty->, 2026-12-07 (EXCERPT); Sharjah Customs tariff page <https://sharjahcustoms.gov.ae/en/customs-tariff> (search result) | **EXCERPT**: general 5% on CIF; per-HS-code rates UNVERIFIED | Yes: `customs.duty.general_rate=0.05`, `customs.duty.base=CIF`, per-HS overrides |
| UR-17 | DXB | Customs clearance system: **Mirsal 2** is the Dubai Customs declaration system and remains in use in 2026; declarations need a Mirsal 2 business code and are filed via the Dubai Trade portal by the importer, authorised representative or customs broker. Typical documents: commercial invoice, packing list, certificate of origin, delivery order, BL or AWB. Since September 2021 the AWB number must be submitted before an air-import declaration is accepted. | <https://www.dubaitrade.ae/en> and <https://www.dubaicustoms.gov.ae/en/OpenData/Publications/Customer_Guide_Booklet_EN.pdf>, plus Dubai Customs H1 2026 report <https://www.wam.ae/en/article/c2qm3yg-dubai-customs-records-993-cashless-payment-rate>, 2026-12-07 (search excerpts) | EXCERPT | No (reference data for integration) |
| UR-18 | AUH, SHJ, other | Customs systems for Abu Dhabi (Maqta Gateway/ADCS), Sharjah and other emirates, and ports (Jebel Ali, Khalifa, Port Rashid). **Not verified**; this module stores the clearing system and reference as free text plus an enumerated `customs_system` per emirate, to be seeded after verification. | none | **UNVERIFIED** | Yes (reference data) |
| UR-19 | DXB | Lifting equipment: Dubai Municipality guideline DM-HSD-GU48-ECLA2 (V5, 2025) requires cranes, hoists, lifts and other lifting equipment to be examined and certified by a third party accredited by the Emirates International Accreditation Centre (EIAC), certificate showing serial number, technical details, tests and safe working load; operators and riggers certified by an EIAC-accredited body. The V4 (2024) guideline gave a 12-month examination interval; the V5 interval was not read. Other emirates have their own authority requirements (UNVERIFIED). | <https://www.dm.gov.ae/wp-content/uploads/2025/02/DM-HSD-GU48-ECLA2_Technical-Guidelines-for-Examination-and-Certification-of-Cranes-Hoists-Lifts-and-Other-Lifting-Equipment_V5.pdf>, 2026-12-07 (search excerpt, not read in full) | EXCERPT; interval UNVERIFIED | Yes: `plant.certification.required_categories`, `interval_months` (per emirate) |
| UR-20 | Federal | Incoterms 2020 are ICC rules (EXW, FCA, FAS, FOB, CFR, CIF, CPT, CIP, DAP, DPU, DDP), not UAE legislation. Listed from the standard's published structure; not checked against the ICC site in this session. | none | UNVERIFIED (not a statutory rule) | Reference list |
| UR-21 | Federal | VAT on imports and recoverability, and the VAT TRN format used in vendor pre-qualification, are owned by spec 07 (finance and tax) and are not verified here. The vendor master stores the TRN as text with a validation hook. | none (see spec 07) | UNVERIFIED here | Owned by spec 07 |
| UR-22 | Federal | Executive Regulations of the Labour Law (Cabinet Resolution 1 of 2022): overtime beyond 2 hours, categories excluded from working-hour limits, daily-wage and deduction mechanics, and misconduct definitions for unpaid sick leave. The MoHRE PDF of the law that was read includes an "Executive Regulation" section, but it was not transcribed. | MoHRE publication (UR-1) lists Executive Regulation articles (for example Art. 19 carrying forward annual leaves, Art. 29 deductions from end-of-service benefits), 2026-12-07 | **UNVERIFIED** (not transcribed) | Yes, once transcribed |
| UR-23 | Federal | Wage deductions (Art. 25): only the listed cases; loan recovery needs written consent and carries no interest; overpayment recovery at most 20% of the wage; violation fines at most 5%; judgment debts at most 25% (alimony excepted); damage recovery at most 5 days' wage per month; services approved by the Ministry need written agreement; total deductions at most 50% of the wage. "Wage" is defined in Art. 1 as basic wage plus cash allowances and in-kind benefits. | MoHRE law text (URL in UR-1), Art. 25(1)(a)-(h) and 25(2), 2026-12-07 | VERIFIED (Executive Regulation detail on loan instalment percentage not read) | Yes: `labour.deduction.overpayment_max=0.20`, `violation_max=0.05`, `judgment_max=0.25`, `damage_max_days=5`, `total_max=0.50` |

### 7.1 Personal-data (PDPL) controls

These controls are design requirements. The statutory details (lawful bases, consent for biometrics, retention periods, subject rights, breach-notification timelines, cross-border conditions) were not read in full and remain **UNVERIFIED** (UR-15, Q-L7). No legal default is invented.

| Control | Requirement |
| --- | --- |
| Encryption at rest | Identity, wage and bank fields use application-level field encryption with managed KMS keys (ADR-0005); files use encrypted storage and short-lived signed URLs (ADR-0007) |
| Data minimisation | Collect only the fields a purpose needs. Gate and attendance events keep a worker reference, not images or templates. Emirates ID scans for passes keep only the fields needed (R-45) |
| Residency | Data, backups and logs stay in the region set by the tenant's residency configuration under ADR-0005 and the hosting decision (ADR-0012). The platform does not assume one cloud or one region, because government-entity customers may set their own. No transfer outside that region, including to AI models, without explicit tenant opt-in and a documented basis (ADR-0008). This spec adds no residency requirement of its own |
| Retention | Retention period is a **tenant-configurable rule** per data class (worker documents, attendance, payroll, visitor passes, biometric references). The platform ships no legal default; an empty value means "retain until the tenant sets a rule" and raises an onboarding warning. Purge runs under legal-hold checks (ADR-0007) |
| Breach workflow | A security incident can be raised against any record set. The workflow records detection time, affected workers, containment, notification decision and notices to the regulator and affected people, with the timeline fields set by the verified rule (Q-L7). Every step is audited |
| Subject-access export | HR can produce, for one worker, a structured export (JSON and PDF) of the personal data held, including the audit of who viewed identity fields. The export is itself logged and follows the same masking and permission rules |
| Biometric data | Biometric templates and face images are sensitive. They are stored on the device or vendor system. In R1 the platform stores none and offers no opt-in (ADR-0010 Amendment 1 A3). The lawful basis for processing biometrics stays an open item for the client's own device and vendor (Q-L7, UNVERIFIED) |
| Kiosk display minimisation | A kiosk shows only the masked form in R-57 (short display name, trade, employer, verdict, failure document type) and clears after 5 seconds. A worker photo is shown only in attended mode. Display of worker photos at kiosks depends on the PDPL reading (Q-L7, **UNVERIFIED**) |
| Device cache contents | An offline device holds an encrypted authorisation list of opaque worker handles, verdicts with reason codes, short display names and, for attended profiles only, thumbnails. It holds no ID numbers and no wages. The key is held in the device keystore. Thumbnails are personal data on the device (Q-L7, **UNVERIFIED**) |
| IP address in access logs | Anonymous QR scans and external-link access are stored in the `access_log` with a truncated IP and a user-agent class. Retention and lawful basis for IP data are **UNVERIFIED** (Q-L7); the retention is a tenant-configurable rule with no invented default |

## 8. Screens and user journeys

Responsive web in R3 for desk work (HR, procurement, finance). Native offline apps arrive in R2 (VISION), so storekeeper, timekeeper, gate and logistics journeys are designed as native-app first and web second. Everything is bilingual with RTL (principle 6). Worker-facing content (induction, site rules, QR sign-off) is available in the workers' languages (U-11).

### 8.1 Journeys by party

| Journey | Party and role | Steps | Screens | Field needs |
| --- | --- | --- | --- | --- |
| Onboard a worker | Contractor/sub HR | 1 Create worker, capture photo. 2 Scan passport, visa, Emirates ID, labour card (camera, OCR for Arabic and English). 3 The agent checks each scan and writes a note. 4 Deploy to project and trade, issue induction and gate QR. | Worker list, worker form, document capture, verification queue | Camera, document edge detection, offline queue, large touch targets |
| Expiry watch | HR | Open the expiry dashboard, filter by 30/60/90 days, start renewals in bulk, attach new scans | Expiry board, bulk renewal | Weekly digest by email/WhatsApp |
| Gate and attendance | Security, timekeeper | Device events sync; gate shows pass/fail with reason; timekeeper reviews exceptions, allocates hours to WBS/VO | Gate console, exception list, allocation grid | Offline gate buffer, gloves-friendly kiosk, sunlight-readable pass/fail colours plus icons From R1 the kiosk, the QR scanner and the vendor terminals record attendance; the kiosk never takes hazard reports (R-57), so the foreman raises the observation for the crew. |
| Run payroll | HR, finance | Open period, import attendance and overtime, review variances, approve, generate SIF, upload, record acknowledgement | Payroll run, variance review, WPS tracker | Desktop |
| Requisition | Site engineer | Pick BOQ item, enter quantity, see remaining BOQ and wastage allowance, submit | MR form with live BOQ balance | Mobile with offline drafts, photo of requirement |
| Source and buy | Procurement | Build RFQ from MR, invite vendors, open quotes, compare, recommend, route PO approval | RFQ board, comparative statement, approval tracker | Desktop |
| Track a shipment | Procurement | Capture BL/AWB, update milestones, view free-time countdown, finalise landed cost | Shipment board, landed-cost sheet | Email-in to attach documents |
| Receive goods | Storekeeper | Scan PO QR, enter quantities and condition, take photos, raise MIR link | GRN form, stock location picker | Offline, barcode/QR, gloves, bright sun |
| Issue and transfer | Storekeeper | Scan item or QR, choose crew/subcontractor and WBS, flag back-charge | MIN form, transfer form | Offline, QR |
| Pour concrete | Site engineer, consultant | Request pour with element and mix, consultant approves, record each truck (ticket photo, slump, temperature, times), log rejections | Pour request, live pour log | Offline, camera, quick numeric entry, running cold-joint timer |
| Certify plant | Plant manager, consultant | Register asset, attach certificate, consultant verifies, QR sticker, see expiry board | Plant register, certificate board | QR scan on site |
| Book a slot (U-19) | Foreman, logistics controller, security | Choose resource and slot, controller approves, driver gets a pass, security scans at gate | Booking calendar, pass | Mobile, offline gate list |
| Review a vendor | Procurement, consultant | See vendor documents, scorecard and history, approve or suspend | Vendor profile | Desktop |
| Capture a lesson (U-30) | Anyone | From any record, "Add lesson" prefilled with the linked record | Lesson form, library search | Voice note, photo |
| Monitor | Developer, consultant | Manpower by trade, key deliveries, long-lead imports, plant certificate validity | Dashboards (§9) | Mobile |

### 8.2 Mobile and field requirements

- Offline-first for storekeeper, timekeeper and gate screens (R2 native apps). Conflict policy: append-only events never conflict; edits to a draft use last-writer-wins with a visible merge note; stock movements are validated when synced and rejected with a clear reason if stock would go negative.
- Camera everywhere: documents, delivery notes, truck tickets, damaged goods, plant certificates.
- QR/barcode on bed, plant, material batch, PO and worker gate card (U-06). An anonymous scan of any QR reveals nothing except a sign-in prompt, and the gate card is a separate token class (R-58).
- Peripherals (Emirates ID reader, barcode scanner) attach to an authenticated console or an enrolled kiosk and have no credential of their own (ADR-0010 D1).
- Large controls and high-contrast pass/fail states for gloves and sunlight.
- Arabic and the six worker languages from U-11 for gate and induction screens.

## 9. Reports, dashboards and outputs

All reports export to PDF and Excel, are filterable by project, location, party and date, and carry the rule-pack version where a statutory calculation is involved. **Sensitive reports** (payroll, wage, identity) are generated only for holders of the relevant permission, and every export is audited.

| Report | Audience | Contents and filters | Format and language | Official format? |
| --- | --- | --- | --- | --- |
| Manpower histogram and daily headcount | Contractor PM, consultant, developer | Headcount by trade and organisation per day, planned vs. actual. No names or wages | PDF/Excel, bilingual | Feeds the government progress report (spec 03) |
| Worker document expiry register | HR, HSE | Documents by expiry band, by organisation. Identity masked | Excel, English/Arabic | No |
| Certificate validity matrix | HSE, Inspector | Workers vs. required certificates per permit type | PDF/Excel | No |
| Attendance and timesheet summary | Timekeeper, PM | Hours by worker, trade, WBS, VO; overtime hours | Excel | No |
| Productivity report | PM, planner | Actual vs. norm by activity and trade | PDF/Excel | No |
| Payroll register and payslips | Finance, HR | Per-run lines, overtime, deductions, net | PDF/Excel, bilingual payslip | Payslip fields follow tenant policy |
| WPS SIF file and reconciliation | Finance | SIF file, record counts and totals check, bank acknowledgement | `.sif` / CSV per bank, plus PDF summary | Ministry/Central Bank format (UR-12, UNVERIFIED) |
| Wage compliance dashboard | Finance director | Days to due date, % paid by due date, escalation stage | Screen/PDF | Mirrors Res. 340/2026 (UR-10, UR-11) |
| End-of-service statement | HR, worker | Gratuity calculation steps, leave encashment, deductions | PDF, bilingual | Settlement letter template (tenant) |
| Camp occupancy and bus manifest | Camp boss, HR | Beds used/free, isolation beds, daily manifests | PDF/Excel | No |
| MR status and BOQ consumption | Site engineer, QS | Requested vs. BOQ vs. ordered vs. received | Excel | No |
| Comparative statement | Procurement, approvers | Vendors, technical result, price, terms, recommendation | PDF, bilingual | No |
| PO register and open orders | Procurement, finance | Status, value, delivery, vendor | Excel | No |
| Import tracker and long-lead list | Procurement, developer | Shipments by milestone, ETA, free-time countdown | PDF/Excel | No |
| Landed-cost sheet | Procurement, QS | Components, allocation, unit landed cost | Excel | No |
| Vendor scorecards | Procurement, consultant | Score trend by criterion and period | PDF | No |
| Stock status and movement ledger | Storekeeper, QS | Balance, movements, valuation | Excel | No |
| Wastage variance | QS, PM | Theoretical vs. issued for the six tracked items | PDF/Excel | No |
| Concrete pour log | Consultant, QA/QC | Per pour: loads, slump, temperature, times, rejections, volume reconciliation | PDF, bilingual | Aligned to spec 04 inspection formats |
| Plant register and certificate board | HSE, plant manager, consultant | Assets, certificate expiry, utilisation, fuel, downtime | PDF/Excel | Certificates attach as-issued |
| Logistics booking calendar | Site management, security | Slots by resource, no-shows | Screen/PDF | No |
| Lessons-learned digest | PMs | Published lessons by category and tag | PDF | No |
| Weekly-meeting agenda extract (P-06) | Meeting chair, PMs | Counts of worker documents expiring in 30 days (no names), overdue deliveries and POs, plant certificates expiring in 30 days, MRs on procurement hold, logistics no-shows. Permission-aware (spec 03 R-28) | In-app agenda section | No |

## 10. Integrations

**Ownership.** Spec 06 owns the attendance-device registry (`attendance_device`, §4.1). Spec 01 owns the ingest API that devices and kiosk apps call (authentication, idempotency, rate limits). Spec 04 uses the same devices for toolbox-talk and induction attendance and records only the device id.

### 10.0 Events and ports (integration map sections 1 and 1.8)

Event names, payloads and releases follow `docs/product/INTEGRATION_MAP.md`. Delivery uses the transactional outbox described there; the event-transport decision is a future ADR (ADR-0013) and is referenced only. Money fields in payloads are `<name>_minor` with `currency`.

Published by this module:

| ID | Event | Module | Trigger |
| --- | --- | --- | --- |
| E-50 | `worker_certificate.status_changed` (also worker documents) | `workforce` | Certificate or document becomes Expiring, Expired or valid again |
| E-51 | `attendance_day.locked` | `workforce` | Day locked after the lock window; DSR manpower and man-hours KPI consumers |
| E-52 | `payroll_run.approved` | `workforce` | Finance approves a run; totals only, no per-worker data |
| E-53 | `po.status_changed` | `supply-chain` | PO approved, issued, received, amended or closed |
| E-54 | `grn.accepted` | `supply-chain` | Goods accepted (full or partial) after MIR |
| E-55 | `shipment.status_changed` | `supply-chain` | Dispatched, arrived, held, cleared, delivered |
| E-56 | `customs_entry.cleared` | `supply-chain` | Declaration cleared and duty paid |
| E-57 | `landed_cost.finalised` | `supply-chain` | Landed cost allocated (R-24) |
| E-58 | `vendor.status_changed` | `supply-chain` | Approved, conditional, suspended, rejected |
| E-59 | `plant_certificate.status_changed` | `supply-chain` | Certificate verified, expiring or expired (R-36) |
| E-60 | `plant_cost.accrued` | `supply-chain` | `plant_cost_accrual` computed for a period (G-02) |
| E-61 | `min.backcharge_flagged` | `supply-chain` | Material issue to a subcontractor is back-charge flagged (R-38) |
| E-62 | `pour.completed` | `supply-chain` | Concrete pour completed |
| E-63 | `three_way_match.evaluated` | `supply-chain` | In response to E-67 (R-50) |

Constraint data for spec 03's look-ahead (port P-04, spec 03 R-23) reaches spec 03 through E-54, E-55, E-59 and E-51; this module registers no synchronous provider (G-04).

Consumed by this module:

| Event | From | Used for |
| --- | --- | --- |
| E-05 `organisation.licence_status_changed` | 01 | Vendor suspension (R-48) |
| E-06 `rule_pack.published` | 01 | Overtime, WPS and duty rules; caches invalidated, in-flight runs keep their pack version |
| E-10 `submittal.reviewed`, E-11 `submittal.approved` | 02 | `procurement_hold` and the technical check (R-19) |
| E-09 `drawing.revision_published` | 02 | Warn on MR and PO lines that cite a superseded drawing |
| E-20 `progress.node_certified` | 03 | Productivity output (R-13) and wastage theoretical quantity (R-41) |
| E-24 `schedule.version_locked` | 03 | Required-on-site dates for MR checks |
| E-28 `hold_point.released` | 04 | Pour approval (§5.8) |
| E-29 `mir.result_recorded` | 04 | GRN acceptance (§5.7) |
| E-30 `ncr.issued`, E-31 `ncr.closed` | 04 | Vendor scorecard data (R-49) |
| E-34 `ptw.status_changed` | 04 | Lifting permits naming plant (§5.9) |
| E-35 `induction.status_changed` | 04 | Gate verdict and crew assignment (R-5) |
| E-44 `vo.approved`, E-47 `subcontract.changed`, E-46 `backcharge.applied` | 05 | VO quantity (R-16), subcontractor-supplied materials and back-charge closure (R-38) |
| E-48 `rfq.awarded` | 05 | Creates the PO draft (§5.4) |
| E-67 `vendor_invoice.received`, E-68 `vendor_invoice.matched` | 07 | Three-way match and PO close (R-50) |
| E-69 `party_tax.status_changed` | 07 | Vendor master TRN status |

Ports used: P-02 (owned here), P-06 (implemented here), P-07, P-09, P-10 and P-12 (§4.5).

| System | Direction | Data | Format / protocol | Notes |
| --- | --- | --- | --- | --- |
| Biometric, facial and turnstile devices | Device → platform | Attendance events (device, worker reference, timestamp, direction, confidence) | Vendor SDK or HTTP push/webhook; CSV batch import as fallback | Adapter per vendor behind one `AttendanceIngest` port. Devices hold templates; the platform stores the worker reference and event, **not** facial images or templates unless a tenant explicitly opts in (PDPL sensitive data, UR-15) The registry, enrolment, ingest, the kiosk, the QR scanner and the handheld ship in R1, with the generic push protocol, a CSV import and the demo simulator. A brand-specific adapter is added per client behind the same `AttendanceDeviceAdapter` port (ADR-0010 Amendment 1, L-053). |
| Banks and exchange houses (WPS) | Platform → bank | Salary Information File | Fixed text/CSV SIF per UR-12; bank-specific variations; acknowledgement file back | **Format UNVERIFIED** against the official specification. Design for a versioned template and a validator, so a format change is data plus a test, not a rewrite |
| MoHRE services | Platform ↔ ministry | Work permit status, labour card numbers, establishment ID | Manual entry and document upload in R3 (no public API verified) | API access is an open question (§13) |
| Dubai Trade / Mirsal 2 (Dubai Customs) | Platform ← broker | Declaration number, status, duty paid, release | Documents and reference numbers entered or emailed in; integration only if an API is verified | Customs filing is done by the clearing agent. The platform tracks and stores |
| Other emirate customs and port systems | as above | as above | as above | UNVERIFIED (UR-18) |
| ERP / accounting | Platform → ERP | Approved POs, GRN receipts, 3-way match status, payroll journals, landed-cost components | Public API and webhooks (U-13), CSV, OData | GL posting is the customer's ERP (VISION non-goal) until R4 |
| Procurement portals and e-mail | Vendor ↔ platform | RFQ, quotation, PO acknowledgement | Recorded by the main contractor (suppliers have no login, L-061), email-in | Quotes sealed until close date |
| Schedule and progress (specs 03, 05) | Internal | WBS, progress quantities, BOQ, variations | Internal API | Required for allocation, wastage and MR checks |
| Document platform (ADR-0007) | Internal | Attachments, OCR | Attachment links | Sensitive downloads logged |
| Telematics and fuel systems | Device → platform | Engine hours, location, fuel | API | R4 (U-22); manual logs in R3 |
| Emirates ID reader (gate) | Device → platform | Name and ID number for visitor pass | USB/NFC reader app | Optional, U-19; PDPL controls (R-45) Attaches to an authenticated console or an enrolled kiosk and has no credential of its own (ADR-0010 D1). |

### 10.1 WPS SIF layout used for design (UNVERIFIED, from a bank-published guide of the ministry format)

All amounts are decimals with a full stop and two decimals; negative amounts are not permitted; dates are `YYYY-MM-DD`. Record order in the sample file is EDR lines, optional EVP lines, then one SCR line. One file belongs to one employer and one salary month.

**EDR (employee detail record), 10 fields:** 1 Record type `EDR`. 2 Employee unique ID (labour card/person ID, 14 to 35 characters). 3 Agent routing code (9 digits, the bank or exchange house). 4 Employee account with agent (IBAN or account, up to 23 characters). 5 Pay start date. 6 Pay end date (same month as start). 7 Days in period (`end − start + 1`). 8 Fixed income component. 9 Variable income component. 10 Days on unpaid leave in the period.

**EVP (employee variable pay), 10 fields:** 1 `EVP`. 2 Employee ID (same as EDR). 3 Agent routing code. 4 Housing allowance. 5 Conveyance allowance. 6 Medical allowance. 7 Annual passage allowance. 8 Overtime allowance. 9 All other allowances. 10 Leave encashment.

**SCR (salary control record), 10 fields:** 1 `SCR`. 2 Employer unique ID (13 to 35 characters). 3 Employer's bank routing code. 4 File creation date. 5 File creation time `HHMM`. 6 Salary month (guide gives the sample `012016` and describes the form as month and year). 7 EDR count. 8 Total salary (must equal the sum of all fixed and variable components in the EDR lines). 9 Payment currency (AED). 10 Employer reference (optional).

**FDR / FCR** (refund detail and refund control) exist for refund requests with coded reasons; deferred past R3 unless the bank requires them.

Validation the platform performs before export: field lengths, date arithmetic, EDR count, total equals sum of components, no negatives, month consistency across all lines, routing-code format, duplicate worker lines. Any validation rule not in the official specification is labelled "platform check" in the UI.

## 11. AI assistance opportunities

Per ADR-0008 the assistant suggests and drafts; people decide. Defaults: **no worker personal data and no wage data are sent to any model** unless the tenant opts in (ADR-0005). Features below use only supplier, material, plant and aggregate data unless stated.

| Opportunity | Where | Data the module must keep now |
| --- | --- | --- |
| Quotation comparison: extract line items and terms from vendor PDFs into the comparative statement; flag deviations from specification | RFQ comparison (spec 05 engine) | Original vendor documents with OCR (ADR-0007), normalised unit and spec fields on the spec 05 `quotation` lines |
| BOQ-linked MR suggestions: suggest quantities and flag likely over-orders | MR | MR history with BOQ links and approved quantities |
| Delivery-note and packing-list reading: pre-fill GRN lines and detect shortages against the packing list | GRN, shipment | Photos and PDFs of delivery notes, structured packing-list lines |
| Document OCR for worker documents (extract expiry dates and numbers), with no human verification (L-057) | Worker | Scans in ADR-0007 storage; extraction runs in the tenant's permitted region (ADR-0005, ADR-0012) or on-device. This touches personal data, so it is opt-in only and never trains models |
| Wastage anomaly explanation: summarise causes of high variance from issue logs and photos | Wastage | Issue notes with WBS, locations and photos |
| Vendor risk summary from scorecards, NCRs, late deliveries and licence expiry | Vendor | Linked NCR, delivery and incident history |
| Lessons-learned retrieval: surface relevant lessons while a PO, vendor or pour request is created | U-30 | Tagged lessons with root cause and links |
| Predict import delays and demurrage risk | Shipment | Milestone timestamps, carrier and port data |
| Concrete pour assistant: warn on cold-joint risk using weather and truck cadence | Pour | Load times, weather capture (U-17), element data |
| Natural-language questions: "which approved vendors have licences expiring in 60 days?" | All | Structured, permissioned data. The assistant runs with the caller's permissions |

## 12. Acceptance criteria (R1 / next release)

This module has an R1 capability: the worker core and device attendance (§12.1a). The earliest release for each capability is shown; criteria are specific enough to automate. The worker core and device attendance (§12.1a) are **R1** (L-053), site logistics booking (U-19) is R2, and the rest is **R3**. AC-12, AC-40 and AC-41 also apply from R1 for kiosk, QR and terminal devices. `Given/When/Then` below uses the rule-pack values in §7.

### 12.1 R2: site logistics booking (U-19)

| ID | Criterion |
| --- | --- |
| AC-1 | **Given** a crane logistics resource with a verified, unexpired certificate **when** a foreman requests a 09:00–10:00 slot **then** the controller sees it in My Work and the foreman sees "Requested". |
| AC-2 | **Given** an approved booking 09:00–10:00 on the crane **when** another user requests 09:30–10:30 **then** the system rejects approval with "overlaps booking BK-…" (R-44). |
| AC-3 | **Given** a crane whose certificate expired yesterday **when** anyone requests a slot **then** the request is blocked with "certificate expired" (R-36). |
| AC-4 | **Given** an approved delivery booking **when** security scans the driver's pass at the gate within the slot **then** status becomes Checked-in and the scan is time-stamped and audited. |
| AC-5 | **Given** an approved booking **when** the slot ends plus the grace period with no check-in **then** the status becomes No-show and the requester is notified. |
| AC-6 | **Given** a visitor pass that used an Emirates ID scan **when** the tenant retention period elapses **then** the scanned values are purged and only the pass record remains (R-45). |

### 12.1a R1: worker core, device registry, kiosk, terminals and attendance views (G-26, L-053, ADR-0010 Amendment 1)

| ID | Criterion |
| --- | --- |
| AC-44 | **Given** a kiosk enrolled by HR user E **when** E tries to approve the activation **then** it is refused; **when** a different user holding `attendance_device:approve` approves **then** the device becomes `active` and the audit log records both the requester and the approver (R-54). |
| AC-45 | **Given** a device revoked at time T **when** it calls any endpoint other than the quarantine path at T + 61 seconds **then** the response is `DEVICE_REVOKED`; **when** it later uploads an offline event **then** the event is stored `unverified` with reason `LATE_FROM_REVOKED_DEVICE`, appears in the review queue and can be decided only by a security supervisor who is not the enroller (R-52, R-55). |
| AC-46 | **Given** a device with an event cap of 10,000 and 10,000 buffered events **when** a worker scans **then** the device refuses the scan with a visible message and no stored event is dropped (R-5). |
| AC-47 | **Given** worker W clocked in at gate A at 08:00 **when** W scans in at gate B at 08:05, inside the velocity window **then** the event is stored with `VELOCITY_FLAG`, queued for review and not rejected (R-56). |
| AC-48 | **Given** a foreman enters a manual attendance event **when** no different supervisor has co-signed it **then** the event does not count and is absent from every `attendance_day` (R-53, R-51). |
| AC-49 | **Given** an enrolled kiosk **when** a user types a worker name or number **then** no lookup occurs and `kiosk.lookup_denied` is audited; and no screen offers hazard, incident or defect reporting (R-57). |
| AC-50 | **Given** a roll call that reads safety-critical assurance **when** a worker has only an `unattended_qr` or `presenter_asserted` event **then** the worker is not shown as present (R-56). |
| AC-51 | **Given** an unverified event for a worker-day **when** the attendance day is built or a payroll run is calculated (from R3) **then** the event is excluded until a reviewer confirms it (R-51). |
| AC-52 | **Given** a device event with (`device_id`, `device_seq`) already stored **when** it arrives again **then** nothing is written and the stored result is returned; **when** the same pair arrives with a different payload hash **then** that event is rejected with `SEQUENCE_REUSED`, audited, and every other event of the batch is stored with a 200 response (R-10). |
| AC-53 | **Given** an upload batch whose device clock is 12 minutes ahead of the server at sending **when** it is ingested **then** the batch is accepted (no authentication failure), every event is kept, stored `unverified` with reason `CLOCK_SKEW`, shows its skew in milliseconds and keeps its original device time (R-61). |
| AC-54 | **Given** a CSV import from an export-only terminal **when** the importer tries to co-sign it **then** it is refused; **when** a different user holding `attendance_event:approve` co-signs **then** the events count as `vendor_asserted`; **when** the same file is uploaded again **then** it is refused (R-59). |
| AC-55 | **Given** an ingest payload with a field named like a template, image or embedding **when** it is sent **then** it is refused as a validation error and nothing is stored (R-60). |
| AC-56 | **Given** employer E1 with 7 people on the project and employer E2 with 3 **when** a consultant who is neither device owner nor employer opens the attendance headcount **then** it sees a row for E1, no row for E2, and no pooled row when the pool holds fewer than 5 people, and it reads no named event (R-62). |
| AC-57 | **Given** the demo profile **when** the simulator runs **then** the seeded gate devices post signed events through the real ingest route; **given** any other profile **then** the simulator refuses to start and the production configuration validator refuses a set flag (ADR-0010 Amendment 1 A5). |

### 12.2 R3: workforce

| ID | Criterion |
| --- | --- |
| AC-7 | **Given** a user with `worker:view` but without `worker:view_identity` **when** they open a worker **then** passport and Emirates ID show only the last four characters, no wage field is present, and the API response contains no unmasked value (R-2, R-3). |
| AC-8 | **Given** a user with `worker:view_identity` **when** they reveal a passport number with a reason code **then** an audit row records user, worker, field, reason and time. |
| AC-9 | **Given** a worker with a residence visa expiring in 90 days **when** the daily job runs **then** exactly one alert is sent to HR and the foreman, and re-running the job sends none (R-4). |
| AC-10 | **Given** a worker whose visa expired yesterday **when** a permit roster is built **then** the worker cannot be added and the message states which document expired (R-5). |
| AC-11 | **Given** a worker's passport whose scan does not match the entered fields **when** it is submitted **then** the write succeeds, its status does not change because of the check, and a check note records the mismatch (L-057). |
| AC-12 | **Given** a biometric device that resends the same punch **when** it arrives twice within 60 seconds **then** one attendance event is stored (R-10). |
| AC-13 | **Given** a worker-day with 600 worked minutes **when** the timekeeper allocates 540 minutes **then** the day cannot be locked until the remaining 60 minutes are allocated (R-12). |
| AC-14 | **Given** basic wage 3,000 AED/month and 8 normal hours **when** the worker does 2 hours of daytime overtime **then** `H = 3,000 ÷ 30 ÷ 8 = 12.50` and overtime pay is `2 × 12.50 × 1.25 = 31.25` AED (R-28, R-29). |
| AC-15 | **Given** the same worker doing 2 hours of overtime between 23:00 and 01:00 **when** payroll runs **then** pay is `2 × 12.50 × 1.50 = 37.50` AED unless the worker is on shifts, in which case 1.25 applies (R-29). |
| AC-16 | **Given** the same worker working a full public-holiday day **when** no substitute day is granted **then** the compensation for that day is `3,000 ÷ 30 + 0.5 × (3,000 ÷ 30) = 150` AED (R-29). |
| AC-17 | **Given** a worker with 6 years of service, no unpaid absence, and last basic wage 3,000 AED/month **when** the gratuity is calculated **then** it equals `(21×5 + 30×1) × 100 = 13,500` AED and the calculation lists rule-pack version and steps (R-35). |
| AC-18 | **Given** a worker with 10 months of service **when** gratuity is calculated **then** the result is 0 (R-35). |
| AC-19 | **Given** a worker with 40 days of sick leave in the year after probation **when** the pay is computed **then** 15 days are paid in full, 25 days at half pay (R-34). |
| AC-20 | **Given** an approved payroll run **when** the SIF is generated **then** the SCR total equals the sum of fixed and variable amounts in all EDR lines and the EDR count equals the number of EDR lines, or generation fails with the failing check named (§10.1). |
| AC-21 | **Given** a payroll run not submitted by the 1st of the next month **when** the dashboard loads **then** it shows days late and the next escalation step from §7 UR-11. |
| AC-22 | **Given** a worker whose wage for the period is 3,000 AED (daily wage 100) with these proposed deductions: recovery of overpaid amounts 600 (20%), violation fine 150 (5%), damage recovery 500 (5 days), judgment debt 750 (25%) **when** payroll lines are calculated **then** each deduction is within its own limit, but the total of 2,000 AED (66.7%) exceeds the 50% cap of 1,500 AED, so the line is blocked with "total deductions 2,000 exceed 50% cap 1,500" and no deduction is applied until the user removes or defers at least 500 AED (R-27, Article 25(2)). A damage recovery of 600 (6 days) is blocked on its own as above 5 days' wage. |

### 12.3 R3: procurement, inventory, plant and others

| ID | Criterion |
| --- | --- |
| AC-23 | **Given** BOQ item B-12 with quantity 1,000, wastage allowance 5% and earlier MRs totalling 1,000 **when** an engineer requests 60 more **then** the line is flagged "over BOQ" because 1,060 exceeds the limit of 1,050. If the item class is set to block, it cannot be submitted; if set to flag, it needs PM and QS override (R-14, R-15). |
| AC-24 | **Given** an approved VO adding 100 to B-12 **when** the same request is made **then** the limit is `1,100 × 1.05 = 1,155` and the line passes (R-16). |
| AC-25 | **Given** a PO of AED 400,000 with default tiers **when** the procurement officer submits it **then** it routes procurement manager, then commercial director, and the preparer cannot approve (R-20). |
| AC-26 | **Given** a vendor whose trade licence expired **when** a buyer tries to issue a PO to it **then** issuing is blocked (R-21, R-48). |
| AC-27 | **Given** an RFQ over the competitive threshold with two vendors invited **when** the buyer issues it **then** the system requires a justification and extra approval (R-18). |
| AC-28 | **Given** an imported item with FOB 100,000, freight 6,000 and insurance 1,000 AED and a 5% duty rate **when** landed cost is calculated **then** `CIF = 107,000`, `Duty = 5,350`, and with port and agent charges 3,000 the landed total is `115,350` (R-24). |
| AC-29 | **Given** a GRN with 100 received and 90 accepted after the MIR **when** stock is updated **then** 90 enter stock and 10 sit in quarantine (R-33). |
| AC-30 | **Given** a PO line of 100 units at 50 AED, a GRN accepting 100, and an invoice for 100 units at 52 AED **when** the match runs **then** the status is Mismatch, because the +4% price difference exceeds the default 2% tolerance (R-50). At 50.80 AED (+1.6%) the same line matches. |
| AC-31 | **Given** a store with 20 bags of cement **when** a MIN requests 25 **then** it is refused for negative stock unless an authorised override is recorded (R-37). |
| AC-32 | **Given** an issue of 1,100 kg of rebar against theoretical 1,000 kg and a 5% tolerance **when** the period closes **then** the item shows 10% variance and requires an explanation (R-41). |
| AC-33 | **Given** a pour with a 90-minute initial-set window in its method statement **when** two consecutive discharges are 100 minutes apart **then** a cold-joint alert is raised (R-39). |
| AC-34 | **Given** a mix design with an acceptance band for slump **when** a load arrives outside the band **then** it can only be recorded as rejected, with reason and photo (R-40). |
| AC-35 | **Given** a hoist whose certificate expires today **when** midnight passes **then** its status becomes Blocked and it disappears from permit selection (R-36). |
| AC-36 | **Given** a vendor with 12 NCRs and late deliveries **when** the quarterly scorecard runs **then** the score uses R-49 weights and falls below 70, moving the vendor to re-evaluation. |
| AC-37 | **Given** a lesson without a root cause **when** the reviewer tries to publish **then** publishing is refused (R-46). |
| AC-38 | **Given** a second contractor on the project **when** it lists workers **then** none of the first contractor's or its subcontractors' workers appear (R-8). |
| AC-39 | **Given** a payroll run prepared by user P and approved by user A **when** A tries to submit the SIF to the bank **then** the action is refused with "approver cannot submit"; **when** P (the preparer, who is not the approver) submits it **then** it is accepted with `payroll.sod.three_person=false`. **Given** P tries to approve the run P prepared **then** it is refused (R-30). The audit log shows preparer, approver and submitter for the run. |
| AC-40 | **Given** a gate device whose cached authorisation list is older than `gate.auth_list_max_age_minutes` **when** a worker scans **then** the gate shows a staleness warning and the scan is stored as unverified and appears in the timekeeper review queue (R-5). |
| AC-41 | **Given** a worker with valid documents but no valid induction (spec 04) **when** the worker scans at the gate **then** the gate shows "induction missing" (R-5). |
| AC-42 | **Given** a mess deduction with no Ministry-approved service flag or no written agreement **when** payroll lines are calculated **then** the deduction is blocked (R-27). |
| AC-43 | **Given** the tenant option `payroll.sod.three_person=true` **when** the preparer P, who is not the approver, tries to submit a run P prepared **then** the action is refused with "three different people required"; a third user S who is neither preparer nor approver can submit (R-30). |

## 13. Open questions

### 13.1 For the owner (business)

| ID | Question | Why it matters |
| --- | --- | --- |
| Q-B1 | What approval thresholds and tiers does each customer use for POs, and does the developer approve POs above a contract threshold or for nominated suppliers? R-20 uses placeholder defaults. | Defines the approval matrix and developer involvement |
| Q-B2 | Which WPS channel do target customers use (bank, exchange house, MoHRE-approved system) and can we get a current SIF sample or specification from their agent bank? | The only primary route to verify UR-12 |
| Q-B3 | Should the platform replace the customer's payroll system, or only prepare labour cost and produce the SIF from an upstream payroll? | Decides how much of §8.3 is built in R3 |
| Q-B4 | Do customers want direct customs-system integration, or is tracking plus documents enough? | Scope of §10 |
| Q-B5 | Which biometric and facial devices are in use at pilot sites? | Choose first adapters |
| Q-B6 | Do customers use the alternative end-of-service savings scheme for any workers? | Whether to implement Art. 51(8) schemes in R3 |
| Q-B7 | Which camps do customers own versus rent, and is mess managed in-house? | Camp scope and R-27 handling |
| Q-B8 | Should vendor lists be shared between customers (a marketplace) or never? | Today vendors are tenant-private |

### 13.2 For the leader (technical and scope)

| ID | Question or proposal |
| --- | --- |
| Q-T1 | **Closed, and superseded by L-053 (ADR-0010 Amendment 1).** The worker core (identity-light), the minimal `deployment` roster record, the device registry, enrolment, ingest, kiosk and QR attendance and the vendor terminal port ship in R1. Attendance days, timesheets, payroll and documents beyond the staff-documents design stay R3. |
| Q-T2 | U-19 (R2) needs a logistics-resource master and an unrelated plant register before R3. Proposal: introduce `logistics_resource` and a minimal `plant_asset` with certificate in R2, extended in R3. |
| Q-T3 | Field encryption design for blind indexes (HMAC with a per-tenant key) and key rotation for worker identity fields. Needs an ADR extension to ADR-0005. |
| Q-T4 | **Closed.** Spec 01 §3.3 owns the catalogue and adopted the entries in §3.1.2. Open requests are in §3.1.3. |
| Q-T5 | Facial and biometric data: confirm that templates stay on devices and only references enter the platform. If a vendor cloud processes faces outside the UAE, PDPL cross-border rules apply (UR-15). |
| Q-T6 | **Closed (G-40, G-46).** Spec 07 owns the vendor invoice, its status and the landed-cost journal. This module owns the match function (E-63), the GRN and the landed-cost components (E-57). |
| Q-T7 | Interaction with spec 05: confirm that BOQ items expose `boq_qty`, wastage allowance and approved VO quantities as the interface used by R-14 and R-16, and that back-charge candidates created by R-38 are consumed there. |
| Q-T8 | Interaction with spec 04: certificate and cube-test records for concrete, MIR approval, permit-to-work checks (U-21), and the heat-stress and mid-day-break rule pack owner (UR-13). |
| Q-T9 | Confirm that the audit log supports "view of decrypted field" events at the volume HR screens create. |
| Q-T10 | `lesson` and `vendor_evaluation` are not named in the integration map's ownership table (section 3.2). They are placed in `supply-chain` (§4.5). Confirm or move. |

### 13.3 Legal and rule verification backlog (blocks go-live of R3)

| ID | Item |
| --- | --- |
| Q-L1 | Obtain the official Central Bank / MoHRE WPS SIF specification and current agent-bank variations (UR-12). |
| Q-L2 | Confirm how night and rest-day or holiday uplifts combine, and the daily/hourly wage divisor, in the Executive Regulations (UR-22, R-28, R-29). |
| Q-L3 | Confirm the year basis for the 90-day sick-leave allowance and the misconduct cases (UR-7, UR-22, R-34). |
| Q-L4 | Article 25 deduction limits are now transcribed from the MoHRE text (R-27). Still open: the Executive Regulation rules for loan-instalment percentages, and for carry-forward and cash settlement of annual leave (R-32). |
| Q-L5 | Obtain the Cabinet public-holiday calendar for each year (UR-5). |
| Q-L6 | Verify camp accommodation standards (UR-14), customs systems for emirates other than Dubai (UR-18), and the crane inspection interval and accepted bodies per emirate (UR-19). |
| Q-L7 | Read the Personal Data Protection Law and its Executive Regulations fully for lawful basis, consent for biometrics, retention periods, subject rights, breach-notification timelines and cross-border rules (UR-15). |
| Q-L8 | Confirm VAT on imports and the TRN format with spec 07 (UR-21) and re-verify the u.ae customs duty page (UR-16). |
