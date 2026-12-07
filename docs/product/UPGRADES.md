# Upgrades beyond the blueprint

These are additions the leader proposes under L-015 to make the product the
only tool a site needs (L-016). Each gets an ID (U-NN) that module specs
reference. **Release** is the earliest planned delivery.

## Platform-wide

| ID | Upgrade | Why it matters | Release |
| --- | --- | --- | --- |
| U-01 | **Universal attachments** on every record: files, photos, video, voice notes, drawings, with versioning, previews, OCR (Arabic and English) and bulk upload | Owner requirement (L-016). Ends "the photo is on someone's WhatsApp" | R1 |
| U-02 | **Universal search** across all records and document text, filtered by project, location and type | Finding the right drawing or letter in seconds is the core daily need | R1 |
| U-03 | **Configurable approval engine**: multi-step chains across organisations (contractor → consultant → developer), parallel and serial steps, delegation, SLA clocks, escalation and "ball in court" view | Approvals by consultants and developers are first-class (L-023) | R1 |
| U-04 | **My Work inbox**: one queue per user across all modules, with due dates and overdue alerts | Nobody hunts through modules for their tasks | R1 |
| U-05 | **Drawing pins**: place an RFI, NCR, snag, observation or photo at a coordinate on a drawing sheet, carried forward across revisions | Location context ends ambiguity | R1 |
| U-06 | **QR everywhere**: QR codes on rooms and areas, assets, material batches and printed drawings. Scanning a drawing shows instantly whether it is the current revision | Stops work from superseded drawings, a common cause of rework | R1 |
| U-07 | **Forms builder**: no-code custom checklists and forms, with conditional logic, signatures and photos, that feed into reports | Lets each company digitise any remaining paper form | R1 (basic), R2 (advanced) |
| U-08 | **Party portals**: scoped access for consultants, developers, subcontractors and suppliers, and secure transmittal links for occasional external recipients | Every party works in one place without seeing others' private data | R1 |
| U-09 | **Notifications hub**: in-app, email, push and WhatsApp Business, with digests and quiet hours | UAE sites run on WhatsApp, so we meet users there | R1 (in-app, email), R2 (push, WhatsApp) |
| U-10 | **Dashboards and scheduled reports**: per-role dashboards, a portfolio view, Excel and PDF export, emailed report schedules, OData/BI connector | Developers and consultants monitor without asking for reports | R1 (core), R2 (BI) |
| U-11 | **Multilingual worker content**: toolbox talks, inductions and safety notices in Urdu, Hindi, Bengali, Malayalam, Tagalog and Nepali, alongside English and Arabic | Safety messages workers actually understand | R2 |
| U-12 | **Data import and migration kit**: Excel templates plus importers from common tools (Procore, Aconex and others) for onboarding | Switching cost is the main adoption barrier | R2 |
| U-13 | **Public API and webhooks** with OpenAPI docs and per-tenant API keys | Customers integrate their own systems | R2 |
| U-14 | **Digital signatures**: drawn or typed signatures on mobile, with UAE PASS readiness for legally strong signing | Paperless approvals that hold up in disputes | R1 (basic), R4 (UAE PASS) |

## Site operations

| ID | Upgrade | Why it matters | Release |
| --- | --- | --- | --- |
| U-15 | **Weekly site meetings**: recurring meetings with agenda templates, attendance, minutes (MoM), decisions and action items linked to records, distribution with acknowledgement, and carry-forward of open items (L-024) | Meetings drive the site, and their actions get lost on paper | R1 |
| U-16 | **Live site progress report**: continuously updated physical progress, S-curves, manpower, key photos, milestones, delays and look-ahead, exported in government and authority formats (L-025) | Replaces manual monthly report assembly and gives developers live visibility | R1 |
| U-17 | **Weather auto-capture**: the DSR records official weather, heat index and sandstorm or rain events automatically | Contemporaneous evidence for EOT claims, plus heat-stress automation | R1 |
| U-18 | **Geofenced, time-stamped evidence**: photos keep EXIF location and time plus a server timestamp, with an optional tamper-evident watermark | Photos stand as evidence in claims and disputes | R1 |
| U-19 | **Site logistics booking**: crane, hoist, loading bay, gate and delivery slots, plus vehicle and visitor passes (with an Emirates ID scan option) | Coordinates congested sites and gives gate security a list | R2 |
| U-20 | **Photo timeline, 360° capture and drone overlays**: progress imagery per location over time | Remote progress verification for developers and consultants | R2 |
| U-21 | **Competency-aware permits**: a permit to work is checked against workers' valid certificates, and lifting is checked against valid crane inspections | Prevents the classic serious-incident precursors | R2 |
| U-22 | **IoT and telematics**: concrete maturity sensors, noise and dust monitors, equipment telematics and time-lapse cameras | Automatic data instead of manual logs | R4 |

## Commercial, resources and closeout

| ID | Upgrade | Why it matters | Release |
| --- | --- | --- | --- |
| U-23 | **Delay-event evidence chain**: every delay event links its contemporaneous records (DSRs, letters, photos, weather, RFIs) automatically for EOT submissions | Claims are won on records | R2 |
| U-24 | **Cash-flow forecasting** from schedule, IPCs, payment terms and PDCs | Contractors and developers manage liquidity | R2 |
| U-25 | **Bid/no-bid scoring and win/loss analytics** on tenders | Better tender selection | R2 |
| U-26 | **Joint-venture projects** with JV partner shares in cost and revenue | Common on UAE mega-projects | R4 |
| U-27 | **Vendor and subcontractor scorecards** built from real performance data (NCRs, delays, safety) | Objective pre-qualification | R3 |
| U-28 | **COBie / FM handover export** of assets, warranties and O&M data | Clean handover to facility management | R4 |
| U-29 | **Embodied-carbon dashboard** for concrete and steel from delivery data, with EPD references | Green-building credits and client reporting | R4 |
| U-30 | **Lessons-learned library** across projects | Organisational memory | R3 |

## AI assistant (L-017, ADR-0008)

| ID | Upgrade | Why it matters | Release |
| --- | --- | --- | --- |
| U-31 | Drawing reading: title-block extraction, register auto-fill, revision comparison | Removes manual data entry | R5 |
| U-32 | BOQ extraction from PDF and Excel into structured items, with rate suggestions from history | Speeds up tenders | R5 |
| U-33 | Submittal-versus-specification compliance check, with cited clauses | Faster, more consistent reviews | R5 |
| U-34 | Bilingual drafting of letters, RFIs, MoM and progress narratives | Saves hours per week | R5 |
| U-35 | Natural-language questions over project data ("how many WIRs were rejected this month and why?") | Self-serve insight for developers | R5 |
| U-36 | Photo understanding: progress recognition and safety-hazard spotting | Early warnings | R5 |
| U-37 | Contract Q&A on FIDIC and particular conditions, plus notice-deadline alerts | Avoids time-barred claims | R5 |

## Gap-analysis upgrades (L-041)

Added from `docs/product/gap-analysis-L041.md`. Releases are **proposed**.
Every R1 item needs owner sign-off before it enters R1 scope. The extra
columns name the specs to edit, the parties served and the L-039 money rule.

### Cross-party coordination

| ID | Upgrade | Why it matters | Release | Specs changed | Parties served | Money (L-039) |
| --- | --- | --- | --- | --- | --- | --- |
| U-38 | **Cross-party issue and blocker register.** One record: "party A cannot do X because party B has not done Y". It has a location, a linked activity, the blocking party, the blocked party, a clock, a status, and the escalation path. It shows as the blocked party's "I am stopped" list and the blocking party's "I am holding someone" list. It can create a delay-event record | The owner's own example: an unfinished ceiling stops the CCTV install. Today it lives in phone calls | R1 | 01 (entity, engine, dashboard widget), 03 (delay-event link, look-ahead), 02 and 04 (auto-create from open RFI or WIR) | Every execution party, consultancy, `developer`, `pmc` | Status is site status, visible up the chain. A cost claim from a blocker follows the contract (spec 05) |
| U-39 | **Responsibility matrix and auto-routing.** A per-project table: for each trade, discipline and location, who is the responsible party, the default reviewer and the escalation contact. Blockers and reviews route by it | A blocker "assigned to the responsible party" needs a defined responsible party | R1 | 01 (entity, role assignment), 02 (reviewer defaults), 03 | `main_contractor`, `lead_consultant`, `pmc` set it, all parties use it | None |
| U-40 | **My Package dashboard.** A role dashboard that shows, for the person's trade and location: drawings and specifications that apply, documents, tasks, progress (where they are, what is pending), deliveries and site inventory, meeting notes addressed to them, and the blockers that stop or involve them | The owner's role-dashboard bullet. Builds on the widget catalogue | R1 | 01 (§9, dashboards), PARTIES §3 (new widgets), 02, 03, 04 | All login parties | Quantities and status are site status. Prices only where the contract allows (spec 05, 06) |
| U-41 | **Client remote-oversight view.** A `developer` and `pmc` dashboard template: progress, open issues and blockers, days to handover, timeline adherence, and top delays with the responsible party | The owner's "remote oversight" bullet | R1 | 01 (§9), PARTIES §3, 03 | `developer`, `pmc`, `cost_consultant` | Progress is site status. No contractor cost build-ups (L-039) |
| U-42 | **Record-linked discussion and in-app chat.** Threads on any record (a submittal, an RFI, a blocker) that all parties on the record can read. Direct and group chat between contractor and consultant, and consultant and client, with party rules. Messages are records: searchable, attachable, audited, never lost | The owner wants no email and no phone. ADR-0020 is the design owner | R1 | 01 (§5.3, new §), ADR-0020, 02, 03, 04 | All login parties | None. A message that states a price is a letter, not chat. See question Q3 |
| U-43 | **Automatic transmittal on every cross-party hand-off.** When a submittal moves from subcontractor to contractor to consultant, or a drawing is issued, the platform creates the transmittal with a receipt. No hand-built transmittal for the normal flow | Receipts and dates are evidence | R1 | 02 (§5.5, §6.4) | `main_contractor`, `lead_consultant`, subcontractors | None |
| U-44 | **Inspection and meeting calendar.** One calendar of "inspections and meetings I am in" with invite files, slot proposals and reminders, filtered to the people involved. Inspection booking shows free slots and who attends | The owner's "shown to the people involved" bullet | R1 | 03 (§4.4), 04 (§5.2), 01 (§5.3) | All login parties | None |

### Review chain: submittals, drawings, specifications, BOQs

| ID | Upgrade | Why it matters | Release | Specs changed | Parties served | Money (L-039) |
| --- | --- | --- | --- | --- | --- | --- |
| U-45 | **Submittal register with status per party.** One register of every submittal, with a column for each party in the chain (subcontractor, contractor, consultant, client) showing its state and age. Filter by trade, spec section and location | A document controller works from a register, not from a queue | R1 | 02 (§5.3, §9) | `main_contractor`, `lead_consultant`, `supervision_consultant`, `pmc`, `developer`, subcontractors | None |
| U-46 | **Review comment to action, and the resubmission gate.** Each comment on a submittal (drawing, MAS, MS and RAMS, spec section, BOQ revision) becomes a tracked action assigned to the submitter. The submitter closes it with a justification. The reviewer accepts or rejects the closure. A resubmission is blocked until every action is closed and accepted. This reuses the WIR pattern (spec 04 R-51) | The owner's central rule. The WIR already works this way, the submittal does not | R1 | 02 (§5.3, §6.3, R-28), 01 (§5.1 engine), 04 (pattern reuse) | `main_contractor`, subcontractors, `lead_consultant`, `design_subconsultant`, `supervision_consultant` | None |
| U-47 | **Company stamps and review stamps.** Each organisation keeps a stamp image per authorised signer. A submission carries the sender's stamp, and a review result adds a review stamp with the code, date and reviewer. Stamps are part of the immutable file version and the audit record | The owner asks for a company stamp. Paper practice uses stamps | R1 | 02 (§4.1, §5.3), 01 (U-14 signatures) | All submitting and reviewing parties | None |
| U-48 | **Specification sections and BOQs in the same chain.** A specification section list (source of MAS) and a BOQ revision (R2) can be submitted, reviewed, commented and resubmitted in the same chain as a MAS. A register shows each section and its submittals | The owner says the same flow applies to specifications, BOQs and material submittals | R1 (specification sections), R2 (BOQ) | 02 (§4.1, §5.3), 05 (BOQ in R2) | `lead_consultant`, `main_contractor`, `cost_consultant` | BOQ rates follow the contract (CON). Spec sections carry no price |
| U-49 | **Pre-submission checks and AI review hints.** Before submit, rule-based checks on the file (title block present, revision matches, filename scheme, stamp present, required fields). Later, AI hints for the uploader and the reviewer. **Hints only, a person decides** | Fewer returned packages. The AI part rides on ADR-0008 and U-31, U-33 | R1 (rule-based checks), R5 (AI hints) | 02 (§5.3, §11), ADR-0008 amendment | `main_contractor`, subcontractors, consultants | None |
| U-50 | **Site instruction and verbal-instruction log.** A contractor-to-subcontractor site instruction with acknowledgement, location, and flags for cost and time effect, linked to a possible variation. A log entry for a phone call or a verbal order, confirmed by the other party within a set time | Spec 02 §5.5 has the consultant's EI and AI. It has no record for instructions further down the chain or for verbal ones | R1 | 02 (§5.5), 05 (§5.5 link to variations) | `main_contractor`, subcontractors, consultants | The cost-effect flag is project-visible. Amounts follow the contract (CON) |

### Site, supply and progress

| ID | Upgrade | Why it matters | Release | Specs changed | Parties served | Money (L-039) |
| --- | --- | --- | --- | --- | --- | --- |
| U-51 | **Material delivery log tied to submittal approval, with site inventory lite.** A simple record: what arrived, when, for which approved MAS, with delivery note photo and the MIR link. The log shows approved, awaiting and not-yet-approved materials. A running quantity on site per material. The full GRN, stock and shipment tracking stay R3 | The owner wants site inventory and material arrival on the dashboard in R1. R3 is too late for a pilot | R1 (lite), R3 (full) | 06 (§5.7, new lite record), 04 (§5.2 MIR), 02 (R-26) | `main_contractor`, subcontractors, `supervision_consultant`, `developer` | Quantities and status are project-visible. Prices stay in spec 06 on the PO (CON) |
| U-52 | **Baseline programme load and delay alerts.** At project start the contractor loads the baseline programme. R1 takes a simple activity list with planned dates and weight from Excel. R2 adds P6 and MSP import. The platform compares physical progress to the baseline and flags delayed activities, with the responsible party | The owner says the baseline is loaded at start and the system flags delays | R1 (lite, Excel), R2 (P6, MSP, baselines, EVM) | 03 (§4.5, §5.4, §5.6), 01 (WBS entity) | `main_contractor` loads. `developer`, `pmc`, consultants read | Dates and progress are site status. No cost values |
| U-53 | **Handover countdown and timeline adherence.** A project and package countdown to the contract completion date and the milestone dates. A simple adherence figure (planned against actual progress) and a forecast completion date. R2 uses SPI | The owner wants "time to handover" and "timeline adherence" for the client | R1 (lite), R2 (SPI-based forecast) | 03 (§5.4, §9), 05 (contract dates), 04 (§5.8) | `developer`, `pmc`, `main_contractor`, `fm_operator` | Dates only. The contract sum is CON |
| U-54 | **Weekly work plan, look-ahead commitments and percent plan complete.** A trade-level weekly plan that each subcontractor commits to, with constraint status (drawing, material, permit, blocker) and a percent-plan-complete score | Look-ahead is a manual list in R1. Trades need to commit and be measured | R2 | 03 (§4.5, R-23), 02, 04, 06 | `main_contractor`, subcontractors | None |
| U-55 | **Test and inspection scheduling for labs and TPI.** Sample collection and inspection visit booking, with the site and the element, and a calendar for the lab | A lab needs to book, not phone | R2 | 04 (§5.4), 06 (§5.9, §5.11) | `testing_lab`, `tpi_agency`, `main_contractor` | None. The lab order value follows its contract |
| U-56 | **O&M, warranty and as-built collection during construction.** As each MAS is approved, the platform lists the O&M manual, warranty and as-built still owed. The pack builds itself for the FM operator | Handover is a collection problem, not a final-month problem | R2 | 02 (§5.3), 04 (§5.8), U-28 | `main_contractor`, subcontractors, `fm_operator` | Warranty values follow the contract |

### Access, language and entry

| ID | Upgrade | Why it matters | Release | Specs changed | Parties served | Money (L-039) |
| --- | --- | --- | --- | --- | --- | --- |
| U-57 | **Offline-tolerant capture in R1 web.** Save drafts of a DSR, WIR, snag and photo on the device when there is no signal, and send when it returns. A web-app install with a retry queue. Native offline apps stay R2 | R1 pilots will meet basements and stores with no signal. R2 native offline is too late for them | R1 | 01 (§8.10), 02 (§8.2), 03 (§5.1) | All field roles | None |
| U-58 | **Cross-language comment translation.** A comment or chat message in Arabic can be shown in English and the other way round, marked as machine translated. Official outputs stay bilingual as written by a person (spec 01 R-33) | Parties write in their own language. Records must stay readable to every party | R2 | 01 (§8.11), ADR-0008 | All login parties | None |
| U-59 | **Email-in and call log.** A project address that turns a forwarded email into a correspondence record with its attachments, linked to the right records. A call-note entry for a phone call | The owner wants nobody to need email. Some parties will still send it | R2 | 02 (§5.5), 01 (§5.4) | All parties | None |
| U-60 | **Demo entry for selling.** A guest entry with a project name, then party, company and role, then straight in. Demo data covers a full submittal loop with a stamp, a blocker and the client's countdown. A quick role switch for the presenter | The owner's first L-041 bullet | R1 (the demo environment) | 01 (§8.1 new journey), ADR-0012 (demo profile) | Vendor sales staff, prospects | Synthetic data only |
