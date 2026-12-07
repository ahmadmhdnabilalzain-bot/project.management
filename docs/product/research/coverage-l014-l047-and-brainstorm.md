# Coverage matrix and brainstorm for owner instructions L-045 to L-047

- **Status:** analysis for the technical lead. Nothing in the repository was changed.
- **Date:** 2026-12-07. Repository state: `origin/main` plus the open PRs named in `docs/HANDOVER.md` (PARTIES.md is PR #62 and is not on `main`).
- **Inputs read:** owner messages L-045, L-046 and L-047; ledger L-014 to L-044; VISION, README, UPGRADES (U-01 to U-60), the L-041 gap analysis, scope tables and key workflow sections of specs 01 to 07, the integration map (G-01 to G-52), the lifecycle research.
- **Key for sections 1 and 2:** Covered means a spec section holds the behaviour the owner described. Partly means the record exists but the behaviour, the release or the audience differs from the owner's wish. Gap means no spec or upgrade holds it.
- **Cite style:** `04 §5.6` means spec 04, section 5.6. `BP-x.y.z` is a blueprint id. `U-nn` is an upgrade.

## 0. What the three new messages ask for

- **L-045** (entities, roles, approvals, owner dashboard, variations, deviations):
  - Who buys the app: the consultant or the project owner. This is already L-043.
  - The UAE sequence: owner, consultant design and tender, soil report and authority approvals (municipality, electricity and water), contractors, subcontractors, staff, foremen, labourers.
  - A G+10 case study of which positions each party needs.
  - Every entity has its own document controller and finance, and works only in the app.
  - Authority inspections have dates and uploaded reports that everyone sees.
  - The owner dashboard shows progress against handover, current issues and who delays, the last weekly minutes, specification deviations, variations and inspection results, with approve and reject where needed.
  - Consultants compare submitted drawings with the authority-stamped drawings, and the same chain applies to specifications and submittals.
- **L-046** (staff documents, expiry alerts, share with PRO, organisation chart):
  - Every party's staff documents live in the app, visible only to those who should see them.
  - Expiry alerts let a company act, for example by sending the item to its head office through a "share with PRO" button.
  - A chart labels every important person in the project.
- **L-047** (incidents plus "everything"):
  - Incidents are handled in the app.
  - Finance, HR, inventory, purchases, logistics and equipment rental (cranes) are all expected.
  - The leader must keep brainstorming and adding useful features.

One scope point to confirm with the owner. L-042 says "doesn't cover rentals". It answered a question about residents and occupants, so it means property rentals. L-047 now names equipment rental (cranes), which the blueprint already holds (BP-10.3.1, spec 06 §5.9). This analysis treats plant hire as in scope. Record that reading in the ledger interpretation so nobody removes it.

## 1. Coverage matrix

| # | Capability area | Owner ref | Spec module and section | Release | Status | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Universal attachments on every record | L-016 | 01 §2 (U-01), ADR-0007 | R1 | Covered | Files, photos, video and voice notes with versioning and OCR |
| 2 | Replace email and phone calls (email-in, call log) | L-016, L-041 | U-59 (02 §5.5, 01 §5.4) | R2 | Partly | Proposed in the gap analysis, not signed off, and R2 |
| 3 | Claude helper agent | L-017 | all specs §11, U-31 to U-37 | R5 | Covered | Boundary in ADR-0008 |
| 4 | Multi-tenant SaaS, proprietary code | L-020, L-021 | 01 §4.5, ADR-0005 | R1 | Covered | |
| 5 | Developer, consultant and contractor first-class | L-023 | 01 §3, 02 §3 | R1 | Covered | Subcontractors join as invited participants |
| 6 | Weekly site meetings, minutes, actions | L-024 | 03 §4.4, §5.2, §8.4 | R1 | Covered | Carry-forward and acknowledgement included |
| 7 | Live progress report in government format | L-025 | 03 §5.4, §7.5 to §7.7 | R1 | Partly | Profiles show "template pending" until a government format is verified |
| 8 | Role and context based access | L-026 | 01 §3.1 to §3.4 | R1 | Covered | RBAC plus ABAC, labourers never log in |
| 9 | Government clients: compliance requirements | L-030 | `docs/security/government-compliance.md` (GOV-01 to GOV-25) | R1 to R4 | Partly | Only 11 of 25 have a verified core. Not yet traced into the product specs |
| 10 | Hosting per client, host is consultant or owner | L-031, L-043, L-045 | ADR-0012, 01 §5.5; tenant onboarding design pending | R1 | Covered | Decision recorded. Design sessions are open PRs |
| 11 | Hazards raised by foreman, no kiosk reporting | L-032 | 04 §5.6, R-35 | R1 | Covered | |
| 12 | Drawings by QR for authorised roles only | L-033 | 02 §2 (U-06), ADR-0010 | R1 | Covered | |
| 13 | Dashboard per party, financials separate | L-038 | PARTIES §3 (PR #62), 01 §9 | R1 | Partly | Catalogue and widgets sit in an open PR |
| 14 | Every UAE project party type | L-038, L-044 | PARTIES §2, lifecycle research §7 | R1 | Covered | R1 login set decided in the handover |
| 15 | Subcontract money hidden, delays visible | L-039 | ADR-0005 Amendment 4, PARTIES §4 | R1, R2 | Covered | Table class CON. Design in PR #62 |
| 16 | Authorities record-only, handover prerequisites | L-040 | 02 §5.1; 04 §5.8 | R1, R4 | Partly | Permit and NOC tracker is R1. The handover dossier that tracks each certificate is R4 |
| 17 | Demo entry for selling | L-041 | U-60, gap analysis §3 row 1 | R1 | Partly | Proposed, needs owner sign-off. Design session pending |
| 18 | Review chain, comment-to-action, resubmission gate | L-041, L-045 | U-45 to U-47, 02 §5.3 | R1 | Partly | Proposed R1. WIR already has the gate (04 R-51). Submittals do not |
| 19 | Cross-party blocker register | L-041 | U-38, U-39 | R1 | Partly | Proposed R1 |
| 20 | AI hints on drawings | L-041 | U-49a (R1 rule checks), U-49b (R5) | R1, R5 | Partly | Hints wait on owner question k (data residency) |
| 21 | In-app chat | L-041 | U-42, ADR-0020 | R1 | Partly | Proposed. Rules wait on owner question j |
| 22 | Inspections and meetings calendar | L-041 | U-44 | R1 | Partly | Proposed |
| 23 | Client remote oversight, baseline, delay alerts | L-041, L-045 | U-41, U-52, U-53 | R1 | Partly | Proposed R1. Full baselines and EVM are R2 (03 §4.5) |
| 24 | Scope ends at handover | L-042 | 04 §2.1 (BP-15.4.x) | R4 | Covered | Close-out after the taking-over certificate waits on owner question l |
| 25 | Authority approval sequence with mandatory attached documents (soil report, municipality, utilities) | L-045 | 02 §5.1, §2 (BP-3.1.1 to BP-3.3.2); lifecycle research §3 to §5 | R1 | Covered | Stage-gate templates and tracking fields exist. Confirm that a missing permit blocks dependent site activities |
| 26 | Handover date and the consultant's weekly timeline | L-045 | 03 §4.5 (R2); U-52, U-53 | R1 proposed | Partly | R1 only if the simple baseline from Excel (U-52) is signed off |
| 27 | Two consultants and two contractors (architectural and MEP) | L-045 | PARTIES §2.2, §2.3; 01 §3.4.3 | R1 | Covered | Specialisms and a contract-form attribute decide who acts as the Engineer |
| 28 | G+10 case study: positions per party | L-045 | 01 §3.4 (role templates) | R1 | Partly | Role templates exist. No staffing study and no position catalogue per party for a G+10. Project engineer and site surveyor are only partly in the templates |
| 29 | Each entity has its own document controller | L-045 | 01 §3.4, 02 §3.1 | R1 | Covered | |
| 30 | Each entity has its own finance facility | L-045 | 05 (R2), 07 (R2 to R4); 05 BP-2.1.2 (R4) | R2 to R4 | Partly | Project cost and contract money are covered. A consultant's fee invoicing and a subcontractor's receivables view are not. GL stays in the customer ERP (07 §13.1) |
| 31 | Authority inspections: dates, reports, comments visible to all | L-045 | 02 §5.1 (permit lifecycle only) | R1 | Partly | The permit has cycles and comments. There is no inspection visit record with a date, an outcome and a report |
| 32 | Owner dashboard: progress against handover chart | L-045 | U-41, U-53; 03 §7.6 | R1 | Partly | Proposed R1 |
| 33 | Owner dashboard: current issues and who delays | L-045 | U-38; 03 §4.2 delay events | R1 | Partly | Delay events are R1 records. The responsible-party view needs U-38 |
| 34 | Owner dashboard: last weekly meeting minutes | L-045 | 03 §8.3, §5.2 | R1 | Covered | |
| 35 | Owner dashboard: deviations from the specification | L-045 | none | none | Gap | No deviation or concession record. Today only a submittal code C or D and an NCR touch it |
| 36 | Owner dashboard: variations (for example rain delay) | L-045 | 05 §5.5, §5.6 | R2 | Partly | Commercial variation chain is R2. Nothing at R1 or in the demo. The delay side exists (03 BP-5.3.1e, U-17) |
| 37 | Owner dashboard: inspection results | L-045 | 04 §5.2 (WIR, MIR), PARTIES widgets | R1 | Covered | |
| 38 | Owner approves or rejects when raised to the client | L-045 | 01 §5.1 (U-03); 05 §5.3, §5.5 | R1, R2 | Covered | Engine is R1. Variation and IPC approvals are R2 |
| 39 | Consultant compares submittals with authority-stamped drawings | L-045 | 02 §4.1, §5.2; U-31 (R5) | R1, R5 | Partly | No flag for the "authority-approved set" and no compare view before R5 |
| 40 | Specifications, submittals and BOQs tracked with approvals | L-045 | 02 §5.3; U-48a (R1), U-48b (R2) | R1, R2 | Partly | Spec sections and BOQ in the chain are proposed upgrades |
| 41 | UAE-only research with reliable sources | L-045 | `docs/product/research/uae-project-lifecycle.md` | n/a | Covered | Some official pages still need a browser check (research §8.2) |
| 42 | Staff documents for all parties, restricted visibility | L-046 | 06 §5.1, BP-8.1.1, R-2, R-8 | R2, R3 | Partly | Contractor labour only, identity documents in R3. Consultant and developer staff, and certificates such as the HSE manager's, are not modelled |
| 43 | Staff document expiry alerts | L-046 | 06 §5.1, R-4 (BP-8.1.2) | R3 | Partly | Right design, wrong release for the owner's demo |
| 44 | Share with PRO button and PRO contact | L-046 | none (PRO is only a permits role, 02 §5.1) | none | Gap | No share action, no PRO contact per organisation, no PRO task queue |
| 45 | Company document expiry (trade licence, bonds, insurance, permits) | L-046 | 01 §6.10 (G-14, R2); 05 §5.8 (R2); 02 §5.1 (R1) | R1, R2 | Partly | Three separate clocks, no single view |
| 46 | Project organisation chart | L-046 | none | none | Gap | Participants and roles exist. No chart and no named key-person labels |
| 47 | Incidents on site | L-047 | 04 §5.6, §6.5 (R-36 to R-39) | R1 | Covered | Statutory countdowns, KPIs, anonymised view. Classes miss property damage and dangerous occurrences |
| 48 | Project finance: IPC, cost control, VAT, PDC | L-047 | 05 §5.3; 07 §2 | R2 to R4 | Covered | Staged. Not in R1 |
| 49 | HR, leave, payroll, gratuity | L-047 | 06 BP-8.3.1, BP-8.3.2 | R3 | Partly | Site workforce only. No recruitment, appraisal or office staff HR |
| 50 | Inventory and stores | L-047 | 06 BP-10.1.1 to BP-10.1.3 (R3); U-51 (R1 proposed) | R1, R3 | Partly | Nothing before R3 unless U-51 is signed off |
| 51 | Purchasing and procurement | L-047 | 05 BP-2.2.3 (R2); 06 BP-9.1.1 to BP-9.1.3 (R3) | R2, R3 | Covered | |
| 52 | Logistics and deliveries | L-047 | 06 §5.11 (U-19, R2); BP-9.2.2 (R3) | R2, R3 | Covered | |
| 53 | Equipment rentals, cranes, plant | L-047 | 06 §5.9, §4.3 (BP-10.3.1 to BP-10.3.3) | R3 | Partly | Hire agreements and fuel logs exist. Off-hire reminders, timesheet reconciliation and idle-cost alerts do not |
| 54 | Midday ban, heat stress | L-047 brainstorm | 04 §6.4 (R-29 to R-31), BP-7.2.1, BP-7.2.2 | R1 | Covered | Rule pack data |
| 55 | Permit to work with crane lift plan | L-047 brainstorm | 04 §5.5, BP-7.1.1; U-21 | R1, R2 | Covered | Lift plan is a field. No plan record or load check |
| 56 | Camps and transport | L-047 brainstorm | 06 BP-8.4.1 | R3 | Covered | Standards UNVERIFIED in the spec |
| 57 | WPS file and wage compliance | L-047 brainstorm | 06 BP-8.3.3, §7 UR-10 to UR-12 | R3 | Covered | Layout UNVERIFIED |
| 58 | Concrete pours and cube tests | L-047 brainstorm | 04 BP-6.3.1 (R1); 06 BP-10.2.1 (R3) | R1, R3 | Covered | |
| 59 | Bonds, insurance, retention | L-047 brainstorm | 05 §5.8, BP-14.1, BP-14.2 | R2 | Covered | |
| 60 | Decennial liability and warranties | L-047 brainstorm | 04 BP-15.3.2; 06 §7 UAE-8 | R4 | Covered | |
| 61 | UAE PASS signing | L-047 brainstorm | U-14; 01 BP-17.3.4 | R4 | Covered | R4 |
| 62 | Arabic-first reports | L-047 brainstorm | 01 BP-17.1.1; VISION principle 6 | R1 | Covered | Bilingual. A per-authority "Arabic primary" profile is a report-profile choice (03 §7.5) |
| 63 | Weather and NCM | L-047 brainstorm | 03 §2 (U-17); G-42 | R1 | Partly | Provider and access terms are open (03 §13). No documented NCM public API was found, see section 3 |
| 64 | Drone and 360 photos | L-047 brainstorm | U-20 | R2 | Covered | |
| 65 | Subcontractor prequalification and score | L-047 brainstorm | 06 BP-9.3.1; U-27 | R3 | Covered | |
| 66 | AI weekly summary for the owner | L-047 brainstorm | U-34 (R5), U-10 | R5 | Covered | Only the AI narration. Section 3 proposes a deterministic digest earlier |
| 67 | Visa quota and manpower planning | L-047 brainstorm | none | none | Gap | No quota, plan or request model |
| 68 | Authority fees and receipts | L-040 | 02 §5.1 (`permit_fee`), G-17 | R1, R4 | Covered | Posts to finance in R4 |

Counts are given in section 2.

## 2. Counts and gaps

Counts over the 68 rows: Covered 36, Partly 28, Gap 4. The Gap rows are 35 (deviation register), 44 (share with PRO), 46 (organisation chart) and 67 (quota and manpower planning).

Gap and Partly rows, with what is missing:

| # | What is missing |
| --- | --- |
| 2 | Email-in and call log are R2 and unsigned. Parties will still send email in R1. |
| 7 | An official government progress-report template. The profile is a placeholder until verified. |
| 9 | A traceability pass from GOV-01 to GOV-25 into the specs, and verification of the blocked pages. |
| 13 | PARTIES.md and the dashboard widgets are not on `main`. |
| 16 | The handover dossier is R4. A project can reach handover with no tracker for authority certificates. |
| 17 to 23 | All proposed in the L-041 gap analysis and waiting for owner sign-off. Without it the demo has no persona entry, blockers, stamps, chat or countdown. |
| 20 | Hints need the owner's answer on where drawings may be processed (question k). |
| 26 | Baseline programme load is R2 in the spec. U-52 pulls a simple version into R1. |
| 28 | A G+10 staffing study: positions per party and per package (structure, façade, MEP systems, fire, ELV), mapped to role templates. |
| 30 | Per-entity finance: consultant fee and invoice tracking, subcontractor payment application status and cash view. Money of other parties stays hidden (L-039). |
| 31 | An authority inspection record: authority, type, date, attendees, outcome, comments, report file, follow-up actions. It must be visible to all project parties. |
| 32, 33 | Owner dashboard widgets: handover chart, issue list by responsible party. Both depend on U-41, U-52, U-38. |
| 35 | A specification deviation and concession record. It needs a request, a justification, a consultant decision, a client decision when it raises cost or quality, and a link to the spec clause, submittal and NCR. |
| 36 | A variation early-warning register for R1 and the demo, without money (potential change, cause, time and scope effect, status). Money joins in R2 (05 §5.5). |
| 39 | A flag marking a drawing set as authority-approved, and a side-by-side or overlay compare against a submitted shop drawing. |
| 40 | Spec sections and BOQ revisions inside the review chain (U-48a, U-48b). |
| 42, 43 | A document register for all parties' staff with expiry, before R3. Types for consultant and developer staff. Position-based required documents. |
| 44 | A share-with-PRO action, a PRO contact per organisation, and a PRO queue with status. |
| 45 | One view over all expiring items across staff, company, plant, permit, bond and insurance. |
| 46 | An auto-built project organisation chart with named key positions. |
| 49 | Recruitment and appraisal are not planned. Decide whether they are a non-goal. |
| 50 | Stores and stock are R3. U-51 gives only a delivery log. |
| 53 | Hired-plant control: off-hire reminders, daily operator timesheets, idle-cost alerts, hire-invoice reconciliation. |
| 63 | A weather source. NCM has no documented public API (section 3). |
| 67 | A quota and manpower plan against the establishment's MoHRE work-permit quota. |

## 3. Brainstorm: features competitors usually lack

### 3.1 Checked against UPGRADES.md and the specs, and dropped

Each item from the leader's examples was checked first. These are duplicates, so they are not proposed again.

| Idea | Already held by |
| --- | --- |
| Midday ban dates, heat-stress alerts | 04 BP-7.2.1, BP-7.2.2, R-29 to R-31; U-17 feeds weather |
| Ramadan hours as a rule | 06 §7 UR-2 (rule data). The planning effect is new, see U-79 |
| Labour accommodation and transport | 06 BP-8.4.1 (R3). The compliance register is new, see U-80 |
| WPS file | 06 BP-8.3.3 (R3). The late-wage monitor is new, see U-84 |
| Permit to work with lift plan | 04 §5.5, BP-7.1.1; U-21 |
| Equipment rental, fuel and plant logs | 06 BP-10.3.1, BP-10.3.3. Hire control is new, see U-75 |
| Gate passes and delivery slots | U-19 |
| Concrete pour and cube tracking | 04 BP-6.3.1; 06 BP-10.2.1 |
| Weather integration | U-17, G-42, G-16 |
| Drone and 360 photos | U-20 |
| Permit and NOC expiry | 02 BP-3.3.2 |
| Insurance, bond, retention expiry | 05 BP-14.1, BP-14.2 |
| Decennial liability records | 04 BP-15.3.2 |
| UAE PASS signing | U-14 (R4) |
| Arabic-first reports | 01 BP-17.1.1, 03 §7.5 report profiles |
| Subcontractor prequalification and score | 06 BP-9.3.1, U-27 |
| Contract notice deadline clocks | 05 contract notices register, U-37 |
| Utility connection tracking | 02 BP-3.2.1, stage-gate "utility connections" (BP-3.3.1) |
| Lab and TPI inspection booking | U-55 |
| Digital muster by scanner | 04 R-33, ADR-0010 |

### 3.2 New features

Effort: S is up to about 2 weeks for one worker, M up to about 6, L more. Release is the earliest sensible one. A source column holds an official link, or the rule is marked UNVERIFIED with how to check it.

| Id | Feature | Value in one line | Who uses it | Release | Effort | Depends on | Source |
| --- | --- | --- | --- | --- | --- | --- | --- |
| U-67 | Authority-approved drawing baseline and compare | The consultant checks a shop drawing against the authority-stamped set at once | Lead consultant, supervision consultant, document controller | R1 flag, R2 overlay | M | 02 §5.2, U-47 | Owner L-045 |
| U-68 | Handover readiness meter | One percentage and a list of what still blocks handover: authority certificates, snags, tests, O&M pack, countdown | Developer, PMC, main contractor PM | R1 | S | L-040 dossier, U-53, U-56 | Owner L-040, L-045 |
| U-69 | Expiry watchtower | One calendar of every expiring item: staff documents, company licences, permits, plant certificates, bonds, insurance | Every party's admin, HSE, PRO | R1 | M | U-62, G-14, 02 §5.1 | Owner L-046 |
| U-70 | Owner Monday brief | A fixed weekly digest (progress, delays and who, issues, deviations, variations, inspections, top blockers). AI narration is added in R5 | Developer director, PMC | R1 | S | U-10, 03 §8.3, U-64, U-65 | Owner L-045. Overlaps U-34 only for the narration |
| U-71 | Required documents per position | A template of documents each position must hold (for example HSE manager certificate, crane operator licence). Companies edit it | HR, PRO, HSE officer | R1 | S | U-62. Needs research of official requirements | UNVERIFIED per position. Check the municipality and MoHRE lists |
| U-72 | Ready-to-mobilise gate for subcontractors | A subcontractor shows "ready" only when its licence, insurance, staff documents, method statement and induction are valid | Main contractor PM, HSE, subcontractor PM | R2 | M | U-62, 06 R-5 | Owner L-046 |
| U-73 | Client decisions and selections log | Items waiting for the client (finishes, colours, scope choices) with due dates and the cost and time effect of lateness | Developer, PMC, consultant | R1 | S | 01 §5.1 | Leader. A common source of delay |
| U-74 | Order-by planner | Back-calculates order and submit-by dates from the programme, lead time and approval time. Flags long-lead items at risk | Main contractor, planner, procurement | R2 | M | U-52, U-54, 02 §5.3 | Leader |
| U-75 | Hired plant control | Off-hire reminders, signed daily operator timesheets, idle-cost alerts, reconciliation of the hire invoice with timesheets | Plant manager, QS, site manager | R3 (minimal R2) | M | 06 §4.3 `hire_agreement`, `plant_log` | Leader. Owner L-047 |
| U-76 | Critical lift plan record | Crane, load, radius, rigging, exclusion zone and appointed persons on one record linked to the permit and the crane certificate | Lifting supervisor, HSE, TPI | R2 | M | 04 §5.5, U-21 | Cranes need EIAC-accredited examination, [DM guideline GU48](https://www.dm.gov.ae/wp-content/uploads/2024/07/DM-HSD-GU48-ECLA2_Technical-Guidelines-for-Examination-and-Certification-of-Cranes-Hoists-Lifts-and-Other-Lifting-Equipment_V4.pdf). Wind limits come from the manufacturer and are UNVERIFIED for DM |
| U-77 | Lifting gear register with exam status | Slings, shackles and other gear tracked with examination dates and quarantine | Rigger, storekeeper, HSE | R2 | S | 06 §5.9 | DM GU48 covers "lifting equipment and gears" and a 12-month examination, see the guideline above |
| U-78 | Weather-triggered holds and alerts | Rules that raise a hold or alert on lifts, pours and hot works for wind, heat, dust or rain | HSE, site engineer, crane supervisor | R2 | M | U-17, 04 §5.5 | Re-examination after weather that affects stability, [DM Safety Guide](https://dmpmedia.dm.gov.ae/uploads/2026/07/Safety-Guide-for-Construction-Works.pdf). NCM has no documented public API ([NCM weather bulletins](https://www.ncm.gov.ae) are web and PDF). Check NCM and Bayanat before building |
| U-79 | Ramadan and summer work-pattern planner | The calendar switches to reduced hours and the summer ban window, shows the effect on durations and the overtime cost of night shifts | Planner, project manager, HR | R2 | M | 01 §6.6 calendars, 06 §6.3 | [Midday break 12:30 to 15:00, 15 June to 15 September, and Ramadan hours cut by 2](https://u.ae/en/information-and-services/jobs/sector-of-employment/employment-in-the-private-sector/working-hours) |
| U-80 | Labour accommodation compliance register | Camp licence, MoHRE system registration, space and facility checklist, inspection log | HR, camp boss, HSE | R3 | M | 06 BP-8.4.1 | [u.ae labour accommodation](https://u.ae/en/information-and-services/jobs/Sector-of-employment/employment-in-the-private-sector/labour-accommodation): employers with 50 or more workers on AED 1,500 or less must house them, at least 3 square metres each. Resolution 44 of 2022 was amended in 2024, so verify the current text |
| U-81 | Emiratisation target tracker | Target, half-year and year-end checkpoints, shortfall and the cost of missing it, per tenant company | HR director, company owner | R3 | S | 06 workforce | [u.ae Emiratisation](https://u.ae/en/information-and-services/jobs/Sector-of-employment/employment-in-the-private-sector/emiratis-employment-in-private-sector) and [MoHRE notice, Oct 2025](https://www.mohre.gov.ae/en/media-center/news/27/10/2025/mohre-urges-private-sector-companies-subject-to-emiratisation-policies-to-ensure-2025-targets-are): 2% a year for skilled jobs at 50 or more workers, 1% by 30 June. Contribution figures differ by year and are UNVERIFIED for 2027 |
| U-82 | Workforce compliance score | A per-organisation readiness score from visa, labour card, medical, induction and unemployment insurance status | Main contractor HR, PMC, HSE | R3 | M | U-62, 06 R-5 | [Unemployment insurance scheme](https://u.ae/en/information-and-services/jobs/Workplace-regulations/insurance/unemployment-insurance-scheme): the worker is fined AED 400 for missing it. Confirm the current rules |
| U-83 | Work-permit quota and manpower plan | Planned headcount by month against the establishment's quota and the permits and guarantees needed | HR, PRO, project manager | R3 | M | 06 workforce, 03 resource plan | [MoHRE work permit quotas](https://www.mohre.gov.ae/en/services/work-permit-quotas-for-establishments-2022) and [new work permit](https://www.mohre.gov.ae/en/services/recruiting-a-worker-from-overseas-2022). Validity and guarantee figures conflict between pages, so UNVERIFIED. Check a licensed PRO or the MoHRE service page |
| U-84 | Late-wage escalation monitor | Shows days since the wage due date and the MoHRE escalation steps per organisation, for the host and the subcontractor | HR, finance, main contractor PM | R3 | S | 06 §5.2 payroll | Spec 06 §7 UR-10, UR-11 (Resolution 340 of 2026). Re-read the MoHRE text before seeding |
| U-85 | Muster roll-call and site broadcast | Emergency and weather broadcast to site staff and foremen, with roll call and a missing-person list | HSE, security, foremen | R2 | M | U-09, ADR-0010, U-11 | PDPL controls apply to phone numbers (06 §7.1) |
| U-86 | Emergency contact tree and emergency organisation chart | Who does what in an emergency, with phone numbers and the Civil Defence and hospital contacts | HSE, security, project manager | R1 | S | U-61 | Leader |
| U-87 | Incident class extensions | Adds property damage, dangerous occurrence, utility strike and third-party claim, with an insurer notice clock | HSE, insurance officer, QS | R2 | S | 04 R-36, G-18 | Notice periods are policy data. UNVERIFIED |
| U-88 | Cube and sample QR labels | A QR on each cube links pour card, truck ticket, location and lab. The lab scans on collection | Site engineer, lab, QA/QC | R2 | S | U-55, 04 BP-6.3.1 | Leader |
| U-89 | Supplier price index | An internal price history by item from RFQs and POs, with a flag when a PO price is out of range | Procurement, QS, commercial manager | R3 | M | 05 RFQ, 06 PO | Leader. No official UAE index was used. If one is wanted, verify a source first |
| U-90 | Delivery note to goods receipt by OCR | A photo of the delivery note fills the goods receipt for check | Storekeeper | R3 | M | U-01, 06 BP-10.1.1, ADR-0008 | Leader |
| U-91 | Liquidated-damages exposure meter | Shows the accruing exposure for the contract if delay continues. Visible only to contract parties | Developer, PMC, main contractor | R2 | S | 05 BP-11.1.1, U-52, CON scope | Rates from the contract, not a rule |
| U-92 | Fuel and plant anomaly detection | Flags fuel use out of line with engine hours, and idle plant on site | Plant manager, QS | R3 | S | 06 `plant_log` | Leader |
| U-93 | Subcontractor early-warning radar | Combines labour on site against plan, wage status, document validity and delays into a traffic light | Main contractor PM, PMC | R3 | M | U-82, U-84, 03 | Leader |
| U-94 | Entity finance views | Consultant fee and invoice tracker, subcontractor receivables and cash view | Consultant finance, subcontractor QS | R2 to R4 | L | 05, 07 | Owner L-045. Needs a ruling on how far the product goes before the customer's ERP |
| U-95 | Contractor insurance adequacy check | Checks each policy against the minimums the contract states | Developer, PMC, insurance officer | R2 | S | 05 BP-14.2.1 | Contract terms, not a rule |
| U-96 | Authority submission pack builder | Compiles the documents an authority checklist asks for, with cover letter and transmittal | PRO, document controller | R2 | M | 02 §5.1, U-43 | Leader |
| U-97 | Photo audit sampling | The consultant samples geotagged photos against a claimed percent complete | Supervision consultant, PQS | R2 | S | U-18, 03 §5.4 | Leader |
| U-98 | Safety observation heat map | Observations and incidents by location, trade and time of day | HSE, project manager | R2 | S | 04 BP-7.3.2 | Leader |
| U-99 | Manpower shortfall alert | Daily labour against the planned histogram, by trade, with the responsible party | Planner, main contractor PM, PMC | R2 | S | 03 BP-5.3.1b, BP-5.1.3 | Leader |

That is 33 new features. Items U-61 to U-66 below come straight from the owner's messages and are not counted as brainstorm.

## 4. Proposed upgrades U-61 onwards, ordered by value per effort

Release shown is proposed and needs owner sign-off for R1. The L column names the owner instruction served.

| Id | Title | One line | L | Release | Effort |
| --- | --- | --- | --- | --- | --- |
| U-61 | Project organisation chart | Chart of the project's organisations and key named people, built from participants and roles, with owner, consultants, contractors and subcontractors by system | L-046 | R1 | S |
| U-62 | Staff and company document register | Register of staff and company documents for every party with expiry dates and restricted visibility. A document-type catalogue, no wage data | L-046 | R1 (R3 full) | M |
| U-63 | Share with PRO | A button on any expiring document that sends it to the organisation's PRO contact and opens a tracked task with status and receipt | L-046 | R1 | S |
| U-64 | Specification deviation and concession register | Request, justification, consultant decision, client decision where needed, linked to spec clause, submittal and NCR | L-045 | R1 | M |
| U-65 | Variation early-warning register | Potential change with cause, time and scope effect and status. Money attaches in R2 | L-045 | R1 | M |
| U-66 | Authority inspection visit log | Authority, type, date, outcome, comments, report and follow-up actions, visible to all parties | L-045 | R1 | S |
| U-68 | Handover readiness meter | One percentage and the blocking list for handover | L-045 | R1 | S |
| U-70 | Owner Monday brief | Weekly digest for the client, AI narration later | L-045 | R1 | S |
| U-73 | Client decisions and selections log | Open client decisions with due date and effect of delay | leader brainstorm | R1 | S |
| U-86 | Emergency contact tree | Emergency organisation chart and contacts | leader brainstorm | R1 | S |
| U-71 | Required documents per position | Position templates of required staff documents | L-046 | R1 | S |
| U-69 | Expiry watchtower | One calendar for every expiring item | L-046 | R1 | M |
| U-67 | Authority-approved drawing baseline and compare | Flag the stamped set and compare with submissions | L-045 | R1 flag, R2 overlay | M |
| U-77 | Lifting gear register | Gear examination status | leader brainstorm | R2 | S |
| U-87 | Incident class extensions | Property damage, dangerous occurrence, third-party claim | L-047 | R2 | S |
| U-88 | Cube and sample QR labels | Traceable samples | leader brainstorm | R2 | S |
| U-91 | Liquidated-damages exposure meter | Contract-scoped delay exposure | leader brainstorm | R2 | S |
| U-95 | Contractor insurance adequacy check | Policy against contract minimums | leader brainstorm | R2 | S |
| U-97 | Photo audit sampling | Sample photos against claimed progress | leader brainstorm | R2 | S |
| U-98 | Safety observation heat map | Hot spots by place, trade, time | leader brainstorm | R2 | S |
| U-99 | Manpower shortfall alert | Labour against plan | leader brainstorm | R2 | S |
| U-76 | Critical lift plan record | Lift plan linked to permit and crane certificate | L-047 | R2 | M |
| U-78 | Weather-triggered holds and alerts | Rules on wind, heat, dust, rain | leader brainstorm | R2 | M |
| U-79 | Ramadan and summer work-pattern planner | Calendar and cost effect of reduced hours | leader brainstorm | R2 | M |
| U-72 | Ready-to-mobilise gate | Subcontractor readiness check | L-046 | R2 | M |
| U-74 | Order-by planner | Order dates from programme and lead time | leader brainstorm | R2 | M |
| U-85 | Muster roll-call and site broadcast | Emergency and weather broadcast with roll call | leader brainstorm | R2 | M |
| U-96 | Authority submission pack builder | Compile authority packs | leader brainstorm | R2 | M |
| U-81 | Emiratisation target tracker | Target and checkpoints | leader brainstorm | R3 | S |
| U-84 | Late-wage escalation monitor | Days since wage due date and escalation steps | leader brainstorm | R3 | S |
| U-92 | Fuel and plant anomaly detection | Fuel and idle flags | leader brainstorm | R3 | S |
| U-75 | Hired plant control | Off-hire, timesheets, idle cost, invoice reconcile | L-047 | R3 (minimal R2) | M |
| U-82 | Workforce compliance score | Per-organisation readiness | L-046 | R3 | M |
| U-80 | Labour accommodation compliance register | Camp licence and checks | leader brainstorm | R3 | M |
| U-83 | Work-permit quota and manpower plan | Headcount against quota | L-046 | R3 | M |
| U-89 | Supplier price index | Internal price history and flags | leader brainstorm | R3 | M |
| U-90 | Delivery note to goods receipt by OCR | Photo to goods receipt | leader brainstorm | R3 | M |
| U-93 | Subcontractor early-warning radar | Traffic light per subcontractor | leader brainstorm | R3 | M |
| U-94 | Entity finance views | Consultant fees and subcontractor receivables | L-045 | R2 to R4 | L |

Also record these decisions for the owner or the leader:

- **Spec 06 timing.** Move the document register and expiry alerts (BP-8.1.1, BP-8.1.2) out of R3 for staff of all parties, as U-62. Keep payroll, wage data and gratuity in R3.
- **Spec 02.** Add U-66 to §5.1 and U-67 to §5.2.
- **Spec 04.** Add U-87 to R-36. Add the handover meter to the dossier.
- **G+10 study.** Dispatch one worker for the positions-per-party study (row 28) and feed the result to the role templates in spec 01 §3.4.
- **Owner questions.** None new. Row 30 and U-94 need a leader decision on how much entity finance is native.

## 5. R1 pressure note

The owner wants a great deal in R1 and in the demo. The buyer is the developer, the project owner or the consultant. They care about oversight, approvals and handover, not the contractor's payroll or ledger. So the demo should be wide and thin on that side, and honest about the rest.

**Must be in the demo, even if shallow and on synthetic data:**

- Persona entry and the role dashboard (U-60, U-40). It is the owner's own sales flow.
- The owner dashboard: handover countdown and progress chart, issues by responsible party, last meeting minutes, deviations, variations, inspections (U-41, U-53, U-38, U-64, U-65). It answers L-045 directly.
- The review chain with the stamp, markup, comment-to-action and the resubmission gate (U-46, U-47). It is the most visible differentiator.
- Staff-document expiry dashboard, share with PRO, and the organisation chart (U-62, U-63, U-61, U-69). It is cheap, it is the newest owner request, and it shows the "everything in one place" idea. The data needs only synthetic documents and a notification. Use no real identity numbers, and keep masking (06 R-2) in the demo too.
- Incident report with the statutory countdown (04 §5.6). It exists in the spec.
- Authority permit and inspection tracker with the handover readiness meter (02 §5.1, U-66, U-68).

**Safe to leave for later without hurting sales:**

- Payroll, WPS, gratuity, IPC engine, VAT and the ledger (R2 to R4). They need verified rules and professional review (spec 07 §7.7). A shallow fake of them would mislead and would not impress a developer.
- Full inventory, procurement and equipment hire money (R3). Show a screenshot of the roadmap and the U-51 delivery log instead.
- Native mobile apps, AI beyond hints, BIM, escrow (R2 to R5).

**Reasons.** The first group is mostly records, workflow and dashboards that the engine, attachments and permission model already support, so it is shallow in effort but deep in effect. The second group is large, rule-heavy and pays off only after a live project exists. The demo banner and release labels should say plainly which parts are planned, so a prospect is never told that something exists when it does not.
