# Gap analysis: "everything on the project" (L-041)

- **Status:** Draft for the leader and the spec owners. Nothing here changes a spec. Every R1 change is **proposed** and **needs owner sign-off**.
- **Ledger:** L-041 (owner message, summarised by the leader; the verbatim text lands in `docs/LEDGER.md` with leader PR #52), L-014 to L-040 for context.
- **Party model:** `docs/product/PARTIES.md` from open PR #62 (branch `claude/p1-party-model`). Party types are cited by name and may change when that PR changes.
- **Not designed here.** Other sessions own these designs. This file only records the gaps against them: document control (spec 02), meetings and daily logs (spec 03), quality (spec 04), the live progress report, forms, dashboards, digital signatures, notifications (ADR-0015, PR #59), search (PR #63), document generation (PR #60), in-app chat (ADR-0020) and AI review hints (an ADR-0008 amendment).
- **New upgrades.** U-38 to U-60, appended to `docs/product/UPGRADES.md`.

## 1. The goal in one paragraph

The owner wants the platform to hold literally everything about a construction
project, so nobody needs email, a phone call or a trip to another office. The
owner cannot list every case and asked the tech lead to "upgrade it to the
max". So this file works from the other end. It walks through a normal working
day for 15 people across the four owner tiers, and at every step asks one
question: is this step already in a spec, or does the person still have to
leave the platform?

## 2. Method and key

1. Write a day-in-the-life walkthrough per persona (section 4).
2. Map each step to a spec section, or mark it a gap.
3. Group the gaps into upgrades (section 5) and propose a release for each.
4. Put every proposed R1 change in its own table (section 7) for the owner.

**Key for the walkthrough tables.**

- **Covered** means a spec section already holds the step. The cite is `spec NN §x.y`.
- **Partial** means the spec has the record but not the behaviour the owner described. The upgrade says what is missing.
- **GAP** means no spec holds it. The upgrade id (U-38 and up) is the proposed fix.
- A release letter in brackets, for example (R2), is where the **existing** spec ships the step. The proposed release of a new upgrade is in section 5.

**Money rule (L-039).** Commercial values follow the contract. Site status
follows the project. Where an upgrade carries both, the table in section 5 says
which part is which. The platform splits a record that mixes them (PARTIES §1).

## 3. L-041 coverage table

Every bullet of the owner's message maps to spec sections, a new upgrade, or both.

| # | L-041 bullet | Where the specs stand today | Gap | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Demo entry for selling: type a project name, pick a party, then a company, then a role, then enter | Tenant and project onboarding is a wizard for a real customer (spec 01 §8.1). The demo environment is decided in ADR-0012. No spec describes a seeded sales entry | GAP. No guest entry, no "pick a party then a company then a role" screen, no demo data set | U-60 |
| 2a | Role dashboard shows drawings and specifications for the person | Dashboards exist as widgets per party type (PARTIES §3, spec 01 §9). Drawing register and CDE are spec 02 §5.2 | Partial. No widget "drawings and specifications that apply to me", filtered by trade and location | U-40 |
| 2b | Documents, tasks | My Work (spec 01 §5.2), submittals and RFIs (spec 02 §5.3, §5.4) | Covered for tasks. Documents "for me" is the same gap as 2a | U-40 |
| 2c | Their progress: where they are, what is pending | Progress (spec 03 §5.4) is per zone and activity. Subcontractor sees only its own packages (spec 03 §1) | Partial. No single "my package" view that joins progress, pending approvals and blockers | U-40 |
| 2d | Site inventory and material arrival | Stock, GRN and shipment tracking are R3 (spec 06 §5.6, §5.7). Material delivery inspection (MIR) is R1 (spec 04 §5.2) | GAP in R1. Nothing records "this material arrived" before R3 | U-51 |
| 2e | Weekly-meeting notes for them | Meetings, minutes, action items, carry-forward (spec 03 §5.2, §5.3, §8.4) | Partial. Notes are published to attendees. No "only the items about me" filter on the dashboard | U-40 |
| 2f | Blocking issues between parties (a ceiling not ready stops a CCTV install) | DSR hindrances feed the delay-event register (spec 03 §4.2, BP-5.3.1e). Look-ahead constraints read RFIs, submittals and permits (spec 03 R-23) | GAP. No record for "party A blocks party B", no assignment to the responsible party, no clock | U-38, U-39 |
| 3a | Subcontractor submits a drawing with a company stamp | Submittal flow starts at Draft to Submitted (spec 02 §5.3). Signatures are drawn or typed (spec 01 U-14) | GAP. No company stamp library and no stamp applied to the sheet | U-47 |
| 3b | Main contractor reviews, then the consultant | Contractor check, then consultant review (spec 02 §5.3 diagram) | Covered | none |
| 3c | Markups and notes on the drawing | Markup layers, separate from the original (spec 02 §4.1 `markup_layer`, R-22) | Covered. Review comment as a separate, trackable item is not (see 3e) | U-46 |
| 3d | Review codes: approved, approved with comments, rejected | Codes A, B, C, D (spec 02 §5.3). The WIR uses Approved, Approved with comments, Rejected (spec 04 §5.2) | Partial. Four codes against the owner's three. Mapping A, B, and C or D is a labelling choice. See question Q1 | U-46 |
| 3e | Each comment becomes an action assigned to the submitter | WIR comments become tracked actions (spec 04 §5.2, R-51). Submittals have no such rule | GAP for submittals | U-46 |
| 3f | Resubmission blocked until every action is closed with a justification | WIR has it (spec 04 R-51). A submittal only blocks a new revision while In review (spec 02 R-28) | GAP for submittals | U-46 |
| 3g | Same flow for specifications, BOQs and material submittals | MAS and shop drawings are submittals (spec 02 §5.3). A specification section is the source of a MAS, not a reviewed item. BOQ is spec 05 (R2) | GAP for specification and BOQ review. MAS gets the flow from U-46 | U-48, U-46 |
| 4 | AI hints on drawings for uploaders and reviewers (hints only) | AI drawing reading is R5 (U-31). Submittal check against spec is R5 (U-33). ADR-0008 sets the boundary | GAP for hints in the upload step. Rule-based checks can ship before AI | U-49 |
| 5a | Inspections shown to the people involved | WIR and MIR notify the inspector and requester (spec 04 §5.2). Meetings invite attendees (spec 03 §4.4) | Partial. No calendar view of "inspections and meetings I am in", no invite file | U-44 |
| 5b | Meetings shown to the people involved | Same as 5a | Partial | U-44 |
| 6 | In-app chat: contractor to consultant, consultant to client | Notifications only (spec 01 §5.3). Comment threads on minutes (spec 03 `minutes_comment`) and on reviews | GAP. No chat, no record-linked discussion. ADR-0020 is the design owner | U-42 |
| 7a | Client remote oversight: progress | Live progress report (spec 03 §5.4, §7.6). Developer dashboard (spec 01 §8.3) | Covered in R1 | none |
| 7b | Client remote oversight: issues | Open RFIs, NCRs, snags widgets (PARTIES §3 W05, W08, W11). No cross-party issue view | Partial | U-38, U-41 |
| 7c | Client remote oversight: time to handover | TOC and DLP are R4 (spec 04 §5.8). The contract completion date is in spec 05 (R2) | GAP in R1. No countdown | U-53 |
| 7d | Client remote oversight: timeline adherence | Baselines, EVM and SPI are R2 (spec 03 §4.5, §5.6) | GAP in R1 | U-52, U-53 |
| 7e | Baseline programme loaded at project start, system flags delays | Schedule import (P6, MSP) is R2 (spec 03 §4.5) | GAP in R1. A pilot with no schedule has no delay flag | U-52 |

## 4. Day-in-the-life walkthroughs

Fifteen personas. The first fourteen are the ones the brief names. The
fifteenth is the sales demo presenter, because L-041 bullet 1 is a user too.

### 4.1 Subcontractor PM (CCTV and security) — `nominated_subcontractor` or `domestic_subcontractor`, specialism `other`, tier Execution

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Opens the dashboard and sees drawings, specifications, tasks, progress, deliveries and meeting notes that concern the CCTV package | Dashboard widgets W01, W02, W03, W06, W07 (PARTIES §3). Own packages only (spec 03 §1) | Partial. No package-scoped view with deliveries and meeting notes | U-40 |
| 2 | Submits the CCTV shop drawing with the company stamp | Submit (spec 02 §5.3). Basic signature (spec 01 U-14) | GAP stamp | U-47 |
| 3 | Gets comments back from the main contractor, then the consultant, and must clear every one before resubmitting | Contractor check and review (spec 02 §5.3). Respond to a comment is a journey (spec 02 §8.1) | GAP. Comments are not tracked actions and nothing blocks the resubmission | U-46 |
| 4 | Cannot install cameras because the ceiling in room 3.04 is not ready | Hindrance in the DSR (spec 03 BP-5.3.1e). Verbal call to the main contractor | GAP. No blocker record against the ceiling trade | U-38 |
| 5 | Orders cameras and wants to know the MAS is approved before the supplier ships | MAS code A or B releases ordering (spec 02 §5.3, R-26). Procurement gate is R3 | Partial. The warning exists, the delivery side does not | U-51 |
| 6 | Requests an inspection of the conduit before the ceiling closes | WIR with slot (spec 04 §5.2) | Covered. Calendar view of the slot | U-44 |
| 7 | Attends the weekly meeting and gets action items | Spec 03 §5.2, §5.3 | Covered | none |
| 8 | Sends a payment application | Subcontractor payment certificate (spec 05 §5.4) (R2) | Covered (R2). Money follows the subcontract only (L-039) | none |

### 4.2 Main contractor project manager — `main_contractor`, tier Execution

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Opens the dashboard: overdue approvals, who holds what, programme health | W02, W03, W04 (PARTIES §3). Ball in court (spec 01 §5.1) | Covered. Programme health needs a baseline in R1 | U-52 |
| 2 | Sees all open blockers between subcontractors and who must clear each | None | GAP | U-38, U-39 |
| 3 | Checks every submittal and its status per party in one place | Counts and ageing by owner (spec 02 §9). No per-party stage matrix | Partial | U-45 |
| 4 | Gets a letter from the consultant asking for the revised programme | Letters with receipt (spec 02 §5.5) | Covered | none |
| 5 | Sends an instruction to a subcontractor about a change in scope | Instructions are the consultant's EI and AI (spec 02 §5.5) | GAP. Contractor-to-subcontractor site instruction and its cost and time flag | U-50 |
| 6 | Reports the days left to handover to the client | Contract completion date is a term (spec 05 §4, R2). No countdown | GAP | U-53 |
| 7 | Uploads authority permits and NOCs (L-040) | Permit and NOC lifecycle (spec 02 §5.1, R-10) | Covered | none |
| 8 | Messages the consultant about a delayed review | None | GAP | U-42 |

### 4.3 Main contractor site engineer — `main_contractor`, tier Execution

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Opens My Work on a phone | Spec 01 §5.2, §8.4 | Covered | none |
| 2 | Writes the daily site report with weather, manpower, machinery, photos | Spec 03 §5.1 (BP-5.3.1a to e), U-17, U-18 | Covered | none |
| 3 | Raises an RFI from the drawing with a pin | Spec 02 §5.4, §5.6, §8.1 | Covered | none |
| 4 | Requests a WIR for a slab pour and picks the slot | Spec 04 §5.2 | Covered. Calendar view | U-44 |
| 5 | Checks that next week's activities are ready: drawing approved, material arrived, permit valid | Look-ahead constraints (spec 03 R-23). Material and manpower are manual flags in R2 | Partial. R1 has a manual look-ahead list only | U-54, U-51 |
| 6 | Works in the basement with no signal | Pages cache the last drawing (spec 02 §8.2). Offline capture is R2 (spec 01 §8.10) | GAP for R1. A drafted DSR or photo can be lost | U-57 |
| 7 | Logs a phone call with the consultant that changed the work | None | GAP | U-50 |

### 4.4 Main contractor document controller — `main_contractor`, tier Execution

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Checks a new subcontractor package for completeness (2 working days) | Contractor check (spec 02 §5.3) | Covered | none |
| 2 | Runs a completeness check on the file: title block, revision, naming, stamp | None. Required fields are checked at submit (spec 02 R-24) | GAP. Drawing-level checks before submit | U-49 |
| 3 | Forwards to the consultant and the system sends a transmittal | Transmittals with receipt (spec 02 §5.5, §6.4) | Partial. Hand-offs inside a chain do not create a transmittal on their own | U-43 |
| 4 | Keeps the register of every submittal with its status at each party | Register and dashboard (spec 02 §9) | Partial | U-45 |
| 5 | Sends documents to an authority by secure link | Spec 01 §3.6, spec 02 §8.1 | Covered | none |
| 6 | Imports a specification section list and tracks which sections have submittals | Spec section is a link source (spec 02 §8.1 "Submit MAS from spec section") | Partial. No register of sections with their submittal coverage | U-48 |
| 7 | Receives a client email with an instruction | None | GAP. Inbound email as a record | U-59 |

### 4.5 Main contractor storekeeper — `main_contractor`, tier Execution

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Scans the PO QR when the truck arrives, counts, photographs the delivery note | GRN and goods receipt (spec 06 §5.7, §8.1) (R3) | Covered, but R3 | none |
| 2 | Checks the material has an approved MAS | MIR must be Approved before stock (spec 04 R-12). MAS gate is R3 (spec 02 R-26) | GAP in R1 | U-51 |
| 3 | Sees which deliveries are expected this week | Shipment board (spec 06 §5.6) (R3) | GAP in R1 | U-51 |
| 4 | Issues material to a crew | Material issue note (spec 06 §5.7, BP-10.1.2) (R3) | Covered (R3) | none |
| 5 | Works offline in a store with no signal | Offline-first native app (spec 06 §8.2) (R2/R3) | Covered (R3). R1 pilot has none | U-57 |
| 6 | Sees the stock on the dashboard of the people who need it | Not defined | GAP | U-40, U-51 |

### 4.6 Foreman — `domestic_subcontractor` or `main_contractor` field role, tier Execution

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Scans the room QR, sees records for the room | Spec 01 §8.4, §8.9 | Covered | none |
| 2 | Takes a photo and voice note, pins on the drawing, drafts a WIR | Spec 01 §8.4, spec 02 §5.6 | Covered | none |
| 3 | Sees whether the drawing on the wall is current | Spec 02 §8.1 (QR currency check, signed in) | Covered | none |
| 4 | Reports a hazard for the crew | Spec 04 §8.1 (foreman reports for labourers) | Covered | none |
| 5 | Tells the supervisor the next room is not ready | Phone call | GAP | U-38 |
| 6 | Sees today's inspections and who attends | None | Partial | U-44 |
| 7 | Does all of this in a basement without signal on the R1 web app | Spec 01 §8.10 (R2) | GAP for R1 | U-57 |
| 8 | Is Urdu-, Hindi- or Malayalam-speaking and reads a short task text | Worker content in six languages (spec 01 §8.11, U-11) (R2) | Covered (R2) | none |

### 4.7 Consultant resident engineer — `supervision_consultant`, tier Consultancy

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Opens My Work, overdue first | Spec 01 §5.2, §8.2 | Covered | none |
| 2 | Reviews a MAS with markups, codes it, signs | Spec 02 §5.3, §8.1 | Covered | none |
| 3 | Writes ten comments and wants each tracked until the contractor answers | WIR has it. Submittal does not | GAP | U-46 |
| 4 | Accepts a justification for a closed comment | Not defined for submittals | GAP | U-46 |
| 5 | Inspects work against a slot booked by the contractor | Spec 04 §5.2 | Covered. Calendar view | U-44 |
| 6 | Sees which submittals are late and at which party | Ball in court (spec 01 §5.1) | Partial | U-45 |
| 7 | Raises an NCR | Spec 04 §5.3 | Covered | none |
| 8 | Chats with the contractor PM about a review | None | GAP | U-42 |
| 9 | Counter-signs the DSR | Spec 03 §5.1, §8.2 | Covered | none |

### 4.8 Lead consultant or architect — `lead_consultant`, tier Consultancy

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Publishes a new drawing revision and sends a transmittal | Spec 02 §5.2, §8.1 | Covered | none |
| 2 | Assigns each sub-consultant (structural, MEP, facade) to review its own discipline | A3 discipline condition (PARTIES §2.2). Reviewer assignment by discipline (spec 02 §5.3) | Partial. No project-level matrix of default reviewer per trade, discipline and location | U-39 |
| 3 | Answers an RFI | Spec 02 §5.4 | Covered | none |
| 4 | Issues an Engineer's Instruction with cost or time effect | Spec 02 §5.5 | Covered | none |
| 5 | Reviews the spec section against a MAS | Spec 02 §5.3. AI check is R5 (U-33) | Covered. Spec-section review itself is a gap | U-48 |
| 6 | Gets AI hints on a drawing before codes are issued | None. R5 (U-31, U-33) | GAP for the hint display on review | U-49 |
| 7 | Reads a note from the client by chat | None | GAP | U-42 |

### 4.9 Client representative — `developer`, tier Ownership

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Opens the project from anywhere and sees progress, issues, days to handover, timeline adherence | Progress (spec 03 §7.6), developer dashboard (spec 01 §8.3) | Partial. No handover countdown, no adherence KPI | U-41, U-53 |
| 2 | Sees where the project is late against the baseline programme | Baseline and SPI are R2 | GAP in R1 | U-52 |
| 3 | Sees which party blocks which, without phoning anyone | None | GAP | U-38 |
| 4 | Approves a sample finish | Developer approval step (spec 02 §5.3) | Covered | none |
| 5 | Approves a variation | Spec 05 §5.5 (R2) | Covered (R2). Money follows the contract (L-039) | none |
| 6 | Reads the minutes of the weekly meeting | Spec 03 §5.2 | Covered | none |
| 7 | Messages the consultant to ask about a delay | None | GAP | U-42 |
| 8 | Gets a scheduled weekly PDF | Spec 01 §8.3, §9 | Covered | none |

### 4.10 PMC — `pmc`, class `developer`, tier Ownership

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Monitors the lead consultant's review turnaround and the contractor's response | Approval turnaround report (spec 01 §9) | Covered | none |
| 2 | Escalates a blocker that sits with the main contractor | None | GAP | U-38 |
| 3 | Certifies on the client's behalf within a delegation limit | Delegation record on the contract role (PARTIES §1.1). IPC chain (spec 05 §5.3) (R2) | Covered (R2) | none |
| 4 | Sees the cost effect of an Engineer's Instruction the day it is issued | Cost effect flag (spec 02 §5.5). Amounts follow the contract (L-039) | Covered for the flag. Amounts R2 | none |
| 5 | Checks timeline adherence per package | R2 | GAP in R1 | U-52, U-53 |
| 6 | Reads and answers in chat | None | GAP | U-42 |

### 4.11 PQS — `cost_consultant`, class `developer`, tier Ownership

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Reviews the monthly IPC | Spec 05 §5.3, §8.2 (R2) | Covered (R2) | none |
| 2 | Values variations | Spec 05 §5.5 (R2) | Covered (R2) | none |
| 3 | Reviews the BOQ items the contractor submits for a new scope | BOQ is spec 05 (R2). No review chain for a BOQ revision | GAP | U-48 |
| 4 | Checks that a delivered quantity matches what is claimed | GRN and stock (spec 06 §5.7) (R3) | Covered (R3) | none |
| 5 | Sees NSC amounts in the IPC but not domestic subcontract prices | PARTIES §4.3, §2.1 | Covered. Money follows the contract (L-039) | none |
| 6 | Asks the contractor QS a question about a line | None | GAP | U-42 |

### 4.12 Testing laboratory — `testing_lab`, class `verifier`, tier Verification

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Sees only the test requests assigned to it | A2, A6 (PARTIES §2.4). Login is R2 | Covered (R2). Until R2 the contractor records the result | none |
| 2 | Sees the cube set due dates on a calendar | Cube register (spec 04 §8.1) | Covered | none |
| 3 | Books a sample collection with the site | None | GAP | U-55 |
| 4 | Uploads the certificate and the result | Lab test (spec 04 §5.4) | Covered | none |
| 5 | Sees a failed result raise an NCR | Spec 04 §5.3, §5.4 | Covered | none |
| 6 | Needs to ask the engineer which element a cube belongs to | None | GAP | U-42 |

### 4.13 MEP nominated subcontractor engineer — `nominated_subcontractor`, specialism `mep`, tier Execution

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Submits MEP shop drawings, MAS and a method statement with RAMS | Spec 02 §5.3 (MS and RAMS fork to HSE) | Covered | none |
| 2 | Clears coordination comments from three parties, then resubmits | Spec 02 §5.3 | GAP on tracked actions | U-46 |
| 3 | Is blocked by the structural opening not being sleeved | None | GAP | U-38 |
| 4 | Waits for a long-lead chiller. Needs to see where it is | Shipment board (spec 06 §5.6) (R3) | GAP in R1 | U-51 |
| 5 | Books the crane and the loading bay | Logistics booking (spec 06 §5.11, U-19) (R2) | Covered (R2) | none |
| 6 | Collects O&M manuals as equipment is approved | None before R4 | GAP | U-56 |
| 7 | Joins the MEP coordination meeting | Spec 03 §4.4 (`technical_coordination`) | Covered | none |
| 8 | Submits a payment application | Spec 05 §5.4 (R2) | Covered (R2). Visible to its contracting parties only | none |

### 4.14 FM operator — `fm_operator`, class `operator`, tier Verification (proposed)

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Joins during testing and commissioning | Spec 04 §5.8, PARTIES §2.4 (R3) | Covered (R3) | none |
| 2 | Collects O&M manuals, warranties, as-builts in a structured way | COBie and FM export (U-28) (R4) | GAP for collection during construction | U-56 |
| 3 | Runs the defects liability period | DLP helpdesk (spec 04 §5.9) (R4) | Covered (R4) | none |
| 4 | Sees the handover date and what is still open | None | GAP | U-53 |
| 5 | Receives a defect report from an occupant | Pending owner decision (question e in HANDOVER) | Open business question | none |
| 6 | Asks the contractor about a punch item | None | GAP | U-42 |

### 4.15 Sales demo presenter — platform vendor staff, not a party type

| # | A normal day | Where it lives | Status | Upgrade |
| --- | --- | --- | --- | --- |
| 1 | Opens the demo, types a project name, picks a party, a company, then a role, and enters | Demo environment (ADR-0012). No spec | GAP | U-60 |
| 2 | Switches role live to show the consultant's and the client's view | A user acts as one participant at a time and can switch (PARTIES §1) | Partial. Switch is for real users. No demo-only quick switch | U-60 |
| 3 | Shows a full submittal loop with a stamp, comments and a blocked resubmission | Needs U-46, U-47 | GAP | U-60 |
| 4 | Shows a blocker and the client's countdown | Needs U-38, U-53 | GAP | U-60 |
| 5 | Shows that data is synthetic and resets | Permanent demo banner, synthetic data only (HANDOVER, leader decisions) | Covered | none |

## 5. The new upgrades

IDs continue after U-37. Release is the **proposed** earliest delivery.
"Specs changed" says which spec owners should edit. "Money" applies L-039.

### 5.1 Cross-party coordination

| ID | Upgrade | Why it matters | Release | Specs changed | Parties served | Money (L-039) |
| --- | --- | --- | --- | --- | --- | --- |
| U-38 | **Cross-party issue and blocker register.** One record: "party A cannot do X because party B has not done Y". It has a location, a linked activity, the blocking party, the blocked party, a clock, a status, and the escalation path. It shows as the blocked party's "I am stopped" list and the blocking party's "I am holding someone" list. It can create a delay-event record | The owner's own example: an unfinished ceiling stops the CCTV install. Today it lives in phone calls | R1 | 01 (entity, engine, dashboard widget), 03 (delay-event link, look-ahead), 02 and 04 (auto-create from open RFI or WIR) | Every execution party, consultancy, `developer`, `pmc` | Status is site status, visible up the chain. A cost claim from a blocker follows the contract (spec 05) |
| U-39 | **Responsibility matrix and auto-routing.** A per-project table: for each trade, discipline and location, who is the responsible party, the default reviewer and the escalation contact. Blockers and reviews route by it | A blocker "assigned to the responsible party" needs a defined responsible party | R1 | 01 (entity, role assignment), 02 (reviewer defaults), 03 | `main_contractor`, `lead_consultant`, `pmc` set it, all parties use it | None |
| U-40 | **My Package dashboard.** A role dashboard that shows, for the person's trade and location: drawings and specifications that apply, documents, tasks, progress (where they are, what is pending), deliveries and site inventory, meeting notes addressed to them, and the blockers that stop or involve them | The owner's role-dashboard bullet. Builds on the widget catalogue | R1 | 01 (§9, dashboards), PARTIES §3 (new widgets), 02, 03, 04 | All login parties | Quantities and status are site status. Prices only where the contract allows (spec 05, 06) |
| U-41 | **Client remote-oversight view.** A `developer` and `pmc` dashboard template: progress, open issues and blockers, days to handover, timeline adherence, and top delays with the responsible party | The owner's "remote oversight" bullet | R1 | 01 (§9), PARTIES §3, 03 | `developer`, `pmc`, `cost_consultant` | Progress is site status. No contractor cost build-ups (L-039) |
| U-42 | **Record-linked discussion and in-app chat.** Threads on any record (a submittal, an RFI, a blocker) that all parties on the record can read. Direct and group chat between contractor and consultant, and consultant and client, with party rules. Messages are records: searchable, attachable, audited, never lost | The owner wants no email and no phone. ADR-0020 is the design owner | R1 | 01 (§5.3, new §), ADR-0020, 02, 03, 04 | All login parties | None. A message that states a price is a letter, not chat. See question Q3 |
| U-43 | **Automatic transmittal on every cross-party hand-off.** When a submittal moves from subcontractor to contractor to consultant, or a drawing is issued, the platform creates the transmittal with a receipt. No hand-built transmittal for the normal flow | Receipts and dates are evidence | R1 | 02 (§5.5, §6.4) | `main_contractor`, `lead_consultant`, subcontractors | None |
| U-44 | **Inspection and meeting calendar.** One calendar of "inspections and meetings I am in" with invite files, slot proposals and reminders, filtered to the people involved. Inspection booking shows free slots and who attends | The owner's "shown to the people involved" bullet | R1 | 03 (§4.4), 04 (§5.2), 01 (§5.3) | All login parties | None |

### 5.2 Review chain: submittals, drawings, specifications, BOQs

| ID | Upgrade | Why it matters | Release | Specs changed | Parties served | Money (L-039) |
| --- | --- | --- | --- | --- | --- | --- |
| U-45 | **Submittal register with status per party.** One register of every submittal, with a column for each party in the chain (subcontractor, contractor, consultant, client) showing its state and age. Filter by trade, spec section and location | A document controller works from a register, not from a queue | R1 | 02 (§5.3, §9) | `main_contractor`, `lead_consultant`, `supervision_consultant`, `pmc`, `developer`, subcontractors | None |
| U-46 | **Review comment to action, and the resubmission gate.** Each comment on a submittal (drawing, MAS, MS and RAMS, spec section, BOQ revision) becomes a tracked action assigned to the submitter. The submitter closes it with a justification. The reviewer accepts or rejects the closure. A resubmission is blocked until every action is closed and accepted. This reuses the WIR pattern (spec 04 R-51) | The owner's central rule. The WIR already works this way, the submittal does not | R1 | 02 (§5.3, §6.3, R-28), 01 (§5.1 engine), 04 (pattern reuse) | `main_contractor`, subcontractors, `lead_consultant`, `design_subconsultant`, `supervision_consultant` | None |
| U-47 | **Company stamps and review stamps.** Each organisation keeps a stamp image per authorised signer. A submission carries the sender's stamp, and a review result adds a review stamp with the code, date and reviewer. Stamps are part of the immutable file version and the audit record | The owner asks for a company stamp. Paper practice uses stamps | R1 | 02 (§4.1, §5.3), 01 (U-14 signatures) | All submitting and reviewing parties | None |
| U-48 | **Specification sections and BOQs in the same chain.** A specification section list (source of MAS) and a BOQ revision (R2) can be submitted, reviewed, commented and resubmitted in the same chain as a MAS. A register shows each section and its submittals | The owner says the same flow applies to specifications, BOQs and material submittals | R1 (specification sections), R2 (BOQ) | 02 (§4.1, §5.3), 05 (BOQ in R2) | `lead_consultant`, `main_contractor`, `cost_consultant` | BOQ rates follow the contract (CON). Spec sections carry no price |
| U-49 | **Pre-submission checks and AI review hints.** Before submit, rule-based checks on the file (title block present, revision matches, filename scheme, stamp present, required fields). Later, AI hints for the uploader and the reviewer. **Hints only, a person decides** | Fewer returned packages. The AI part rides on ADR-0008 and U-31, U-33 | R1 (rule-based checks), R5 (AI hints) | 02 (§5.3, §11), ADR-0008 amendment | `main_contractor`, subcontractors, consultants | None |
| U-50 | **Site instruction and verbal-instruction log.** A contractor-to-subcontractor site instruction with acknowledgement, location, and flags for cost and time effect, linked to a possible variation. A log entry for a phone call or a verbal order, confirmed by the other party within a set time | Spec 02 §5.5 has the consultant's EI and AI. It has no record for instructions further down the chain or for verbal ones | R1 | 02 (§5.5), 05 (§5.5 link to variations) | `main_contractor`, subcontractors, consultants | The cost-effect flag is project-visible. Amounts follow the contract (CON) |

### 5.3 Site, supply and progress

| ID | Upgrade | Why it matters | Release | Specs changed | Parties served | Money (L-039) |
| --- | --- | --- | --- | --- | --- | --- |
| U-51 | **Material delivery log tied to submittal approval, with site inventory lite.** A simple record: what arrived, when, for which approved MAS, with delivery note photo and the MIR link. The log shows approved, awaiting and not-yet-approved materials. A running quantity on site per material. The full GRN, stock and shipment tracking stay R3 | The owner wants site inventory and material arrival on the dashboard in R1. R3 is too late for a pilot | R1 (lite), R3 (full) | 06 (§5.7, new lite record), 04 (§5.2 MIR), 02 (R-26) | `main_contractor`, subcontractors, `supervision_consultant`, `developer` | Quantities and status are project-visible. Prices stay in spec 06 on the PO (CON) |
| U-52 | **Baseline programme load and delay alerts.** At project start the contractor loads the baseline programme. R1 takes a simple activity list with planned dates and weight from Excel. R2 adds P6 and MSP import. The platform compares physical progress to the baseline and flags delayed activities, with the responsible party | The owner says the baseline is loaded at start and the system flags delays | R1 (lite, Excel), R2 (P6, MSP, baselines, EVM) | 03 (§4.5, §5.4, §5.6), 01 (WBS entity) | `main_contractor` loads. `developer`, `pmc`, consultants read | Dates and progress are site status. No cost values |
| U-53 | **Handover countdown and timeline adherence.** A project and package countdown to the contract completion date and the milestone dates. A simple adherence figure (planned against actual progress) and a forecast completion date. R2 uses SPI | The owner wants "time to handover" and "timeline adherence" for the client | R1 (lite), R2 (SPI-based forecast) | 03 (§5.4, §9), 05 (contract dates), 04 (§5.8) | `developer`, `pmc`, `main_contractor`, `fm_operator` | Dates only. The contract sum is CON |
| U-54 | **Weekly work plan, look-ahead commitments and percent plan complete.** A trade-level weekly plan that each subcontractor commits to, with constraint status (drawing, material, permit, blocker) and a percent-plan-complete score | Look-ahead is a manual list in R1. Trades need to commit and be measured | R2 | 03 (§4.5, R-23), 02, 04, 06 | `main_contractor`, subcontractors | None |
| U-55 | **Test and inspection scheduling for labs and TPI.** Sample collection and inspection visit booking, with the site and the element, and a calendar for the lab | A lab needs to book, not phone | R2 | 04 (§5.4), 06 (§5.9, §5.11) | `testing_lab`, `tpi_agency`, `main_contractor` | None. The lab order value follows its contract |
| U-56 | **O&M, warranty and as-built collection during construction.** As each MAS is approved, the platform lists the O&M manual, warranty and as-built still owed. The pack builds itself for the FM operator | Handover is a collection problem, not a final-month problem | R2 | 02 (§5.3), 04 (§5.8), U-28 | `main_contractor`, subcontractors, `fm_operator` | Warranty values follow the contract |

### 5.4 Access, language and entry

| ID | Upgrade | Why it matters | Release | Specs changed | Parties served | Money (L-039) |
| --- | --- | --- | --- | --- | --- | --- |
| U-57 | **Offline-tolerant capture in R1 web.** Save drafts of a DSR, WIR, snag and photo on the device when there is no signal, and send when it returns. A web-app install with a retry queue. Native offline apps stay R2 | R1 pilots will meet basements and stores with no signal. R2 native offline is too late for them | R1 | 01 (§8.10), 02 (§8.2), 03 (§5.1) | All field roles | None |
| U-58 | **Cross-language comment translation.** A comment or chat message in Arabic can be shown in English and the other way round, marked as machine translated. Official outputs stay bilingual as written by a person (spec 01 R-33) | Parties write in their own language. Records must stay readable to every party | R2 | 01 (§8.11), ADR-0008 | All login parties | None |
| U-59 | **Email-in and call log.** A project address that turns a forwarded email into a correspondence record with its attachments, linked to the right records. A call-note entry for a phone call | The owner wants nobody to need email. Some parties will still send it | R2 | 02 (§5.5), 01 (§5.4) | All parties | None |
| U-60 | **Demo entry for selling.** A guest entry with a project name, then party, company and role, then straight in. Demo data covers a full submittal loop with a stamp, a blocker and the client's countdown. A quick role switch for the presenter | The owner's first L-041 bullet | R1 (the demo environment) | 01 (§8.1 new journey), ADR-0012 (demo profile) | Vendor sales staff, prospects | Synthetic data only |

## 6. Required topics, one by one

| Topic the brief names | Where it stands | Upgrade |
| --- | --- | --- |
| Cross-party issue and blocker register (who blocks whom, assigned to the responsible party) | Not in any spec | U-38, U-39 |
| Submittal register with status per party | Counts and ageing only (spec 02 §9) | U-45 |
| Resubmission gate | Only for WIR (spec 04 R-51) | U-46 |
| Transmittals | In spec 02 §5.5, §6.4, with receipt | U-43 (automatic) |
| RFIs | In spec 02 §5.4, R-29 to R-31, with SLA | none. A chat link, U-42 |
| Site instructions | Consultant EI and AI only (spec 02 §5.5) | U-50 |
| Inspection booking | WIR slot (spec 04 §5.2). No calendar | U-44 |
| Material delivery against submittal approval | MIR gate (spec 04 R-12). Delivery and MAS link is R3 (spec 02 R-26) | U-51 |
| Look-ahead plans | Manual list in R1, full R2 (spec 03 R-23) | U-54 |
| Handover countdown | None in R1 | U-53 |
| Baseline against actual, with delay alerts | R2 (spec 03 §4.5, §5.6) | U-52 |
| Mobile and offline | R1 web, R2 native (spec 01 §8.10) | U-57 |
| Arabic and English | Covered (spec 01 §8.11, BP-17.1.1). Comment translation not covered | U-58 |
| Record-linked discussion | Not in any spec | U-42 |

## 7. R1 changes needing owner sign-off

R1 scope is the owner's decision. Each row below changes what ships in R1, so
none of it is final until the owner signs off.

| Upgrade | What changes in R1 | Spec to edit | Cost of saying yes | Cost of saying no |
| --- | --- | --- | --- | --- |
| U-38 Blocker register | A new record and two dashboard lists | 01, 03 | New entity, new engine template, new widget | The owner's CCTV and ceiling case stays a phone call |
| U-39 Responsibility matrix | A per-project table | 01, 02 | A setup step for every project | Blockers have no default assignee |
| U-40 My Package dashboard | New widgets and a trade-scoped view | 01, PARTIES §3 | Many widgets depend on data that ships later (stock, material) | Dashboards show only R1 records |
| U-41 Client oversight view | One dashboard template | 01, 03 | Needs U-52 and U-53 to be meaningful | Client sees progress only |
| U-45 Submittal register per party | One register view | 02 | A read model over the engine | A document controller keeps a spreadsheet |
| U-46 Comment to action, resubmission gate | New rule on every submittal kind | 02, 01 | Rework of the submittal state machine | Resubmission is unguarded |
| U-47 Company stamps | A stamp library and rendering on the PDF | 02, 01 | PDF rendering work. Legal acceptance of an electronic stamp is UNVERIFIED | Paper stamp is scanned in |
| U-48 Specification sections in the chain | One more reviewed kind | 02 | New kind and a section register | Specifications are reviewed outside the platform |
| U-49 Pre-submission rule checks | Basic file checks before submit | 02 | Rules must be tuned per project | More returned packages |
| U-43 Automatic transmittal | Auto-create transmittals on hand-off | 02 | Noise if every step sends one. Needs a quiet default | Transmittals stay manual |
| U-50 Site instruction and call log | A new record kind | 02, 05 | New numbering and permissions | Instructions down the chain stay on paper |
| U-44 Inspection and meeting calendar | One calendar view and invite files | 03, 04, 01 | Calendar and slot rules | Each party reads its own notifications |
| U-51 Delivery log and inventory lite | A small log in R1, before the full R3 supply chain | 06, 04, 02 | Must be replaced by R3 GRN. Needs a migration path | No material arrival in R1 |
| U-52 Baseline and delay alerts (lite) | Excel baseline and a delay flag | 03 | Extra data entry at project start | Client cannot see delay in R1 |
| U-53 Handover countdown (lite) | A date and a counter | 03, 05, 04 | Needs the contract dates before spec 05 (R2) | No countdown |
| U-42 Discussion and chat | Threads and chat | 01, ADR-0020 | Moderation, retention, notification volume | Parties keep using WhatsApp and email |
| U-57 Offline-tolerant web | Draft queue in R1 web | 01, 02, 03 | Sync and conflict rules earlier than R2 | Field loss of data in basements |
| U-60 Demo entry | A demo-only entry | 01, ADR-0012 | Demo data upkeep | Sales demo needs manual setup |

**Size warning.** This list is large for one release. L-034 says speed first.
A suggested cut if the owner wants R1 smaller: keep U-38, U-39, U-46, U-47,
U-45, U-42, U-60 (the owner's own examples and the sales demo). Move U-40 and
U-41 to a thin first version using R1 records only. Defer U-48 (BOQ part),
U-49 (rule checks), U-43, U-44, U-51, U-52, U-53 and U-57 to R2 unless the
pilot customer needs them. This is a recommendation, not a decision.

## 8. Edit list for spec owners

| Spec | Add or change |
| --- | --- |
| 01 platform core | `blocker` and `responsibility_matrix` entities (U-38, U-39). Dashboard widgets for My Package and client oversight (U-40, U-41). Record-linked discussion and chat (U-42). Offline-tolerant R1 web (U-57). Demo entry journey (U-60). Comment translation (U-58) |
| 02 document control | Submittal register with per-party status (U-45). Comment to action and the resubmission gate, R-28 amended (U-46). Stamps (U-47). Specification sections and BOQ in the chain (U-48). Pre-submission checks and AI hints (U-49). Automatic transmittals (U-43). Site instruction and call log (U-50). Email-in (U-59) |
| 03 planning and meetings | Blocker to delay-event link (U-38). Baseline load and delay flag (U-52). Handover countdown (U-53). Weekly work plan and PPC (U-54). Calendar (U-44) |
| 04 quality | Calendar and inspection slots (U-44). Lab and TPI scheduling (U-55). O&M collection (U-56). Reuse of R-51 as the shared pattern (U-46) |
| 05 commercial | BOQ revision in the review chain (U-48). Link from site instruction to variation (U-50). Contract dates feed the countdown (U-53) |
| 06 resources and supply chain | Delivery log lite, and its replacement by the GRN (U-51) |
| 07 finance | No change from this analysis |
| PARTIES.md | New widgets for U-38, U-40, U-41 and U-44. No new party type |

## 9. Open business questions for the owner

1. **Q1.** Review codes. The platform uses A, B, C, D (spec 02 §5.3). Your message names three results: approved, approved with comments, rejected. Do you want three codes on screen, with C and D both shown as "rejected", or four?
2. **Q2.** Who may close a review comment: the submitter with a justification and the reviewer accepts, or the reviewer closes it alone?
3. **Q3.** In-app chat between contractor and consultant: may the client read it, or is it private between the two parties? May a chat message count as a formal instruction, or must it be a letter or instruction record?
4. **Q4.** Do you want the stamp to be a picture of the company stamp, or only a typed company name and date? Does any authority or client you serve reject an electronic stamp? (We could not verify this. See section 10.)
5. **Q5.** Site inventory in R1: is a simple "what arrived, for which approved material" log enough for the pilot, or must it show stock quantities per store?
6. **Q6.** Baseline programme in R1: will the pilot contractor give you the programme as an Excel list, or only as a Primavera or Microsoft Project file?
7. **Q7.** R1 size. Section 7 adds 18 changes. Which ones must a pilot have? The suggested cut is in the size warning.

## 10. Deviations and UNVERIFIED items

- **No regulatory fact is stated** in this file, so no source was fetched.
- **UNVERIFIED:** whether UAE authorities, municipalities and clients accept an electronic company stamp on a submitted drawing, or require a wet or digital-certificate stamp. This affects U-47. The owner can ask a pilot client. Counsel should confirm before go-live.
- **UNVERIFIED:** the L-041 summary is the leader's, not the owner's exact words. The ledger entry is not merged yet (PR #52). If the exact wording differs, section 3 needs a second pass.
- **UNVERIFIED:** `docs/product/PARTIES.md` is a draft in PR #62. Party types are cited by name, so a rename means a find and replace here.
- **Spec files** are under `docs/product/modules/`, not `docs/specs/` as the brief said. The cites use `spec NN` for `NN-*.md` in that folder.
- **Verification count.** The brief says to run `grep -c '^### U-'` on `docs/product/UPGRADES.md`. That file lists upgrades as table rows, so the count is 0 before and after. The PR description gives the row count of `^| U-` as well.
