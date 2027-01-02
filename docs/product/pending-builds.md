# Pending builds

What is still to be built, as of 23 December 2026. This is the full list behind the short one in `docs/HANDOVER.md`. The leader sorted every slice of `docs/product/r1-build-plan.md` by looking at the code, the migrations and the open pull requests. It is a careful reading, not a test: check a slice in the code before you start it.

**What "built" means (L-107):** tested, proven in the running app, reviewed, and merged green on `main`. "On main" below says that the code is merged. Whether it is proven stands in `docs/testing/proof-of-main.md`, which the tester of `main` fills; until a slice stands there, it is not proven.

**Release 1:** 174 slices. 51 are on `main`, 22 are built in part, 5 sit in an open pull request, 4 were replaced by something else, and 92 are not started (corrected against the code on 1 January 2027). Slices differ a lot in size, so this is not a percentage of the work.

The demo shows areas that are not built as **example pages**: quality, safety, permits, authority approvals, materials, tender, claims, variations, decisions, handover, chat and more. They have no database and no routes. Anything sold on the strength of those pages, or of the two brochures (L-094, L-096), has to be built first.

## The plan to finish it

Six steps for release 1. Inside a step the lanes run side by side, one worker each; inside a lane the slices go in the order written. A step may start early where a worker is free, but not before the "Needs" of its slice in the build plan are on `main`. The order puts first what is nearly done, then what the buyer looks at first. A script checked that every pending slice stands in exactly one lane.

### Step 1: Close what is open

One worker for each lane. The step does not hold up the others (audit of the plan, 1 January 2027): these lanes need nothing from an open pull request and run beside it, as workers are free: platform (P-ENG2, P-NTF3, P-DOC2), dashboards (M09-3a), forms (M18-3a), programme (M04-4a), documents (M02-6a), people (M11-3a), variations (M13-1a), authorities (M12-2a), client decisions (M17-1a), handover (M15-1a), safety (M08-1a), chat (M21-1a) and the base of the assistant (M19-1a).

| Lane | What | Slices, in order |
| --- | --- | --- |
| Small rules first | The rule for the spelling of a discipline | none in the build plan |
| Meetings | #411, then #500, then #506: minutes, actions, screens | M06-3a, M06-4a, M06-5b |
| Site | #494 daily report; the screen of who answers for what | M06-6a, M05-2a, M05-4b |
| Inspections | #495 screens, #501 files, then hold points, demo data and timers | M07-2a |
| Set-up of an installation | #490 screens, #505 import, #348 hand-over of records | P-INSTALL |
| Documents of people | #503 | M11-7b |
| Drawings | #502 DXF, #449 notes, pins on the screen | none in the build plan |
| Rules | #416 the regulation reference | none in the build plan |

**Done when:** No pull request is older than the newest merge.

### Step 2: Finish the base and show what is already built

The server side of most of this exists.

| Lane | What | Slices, in order |
| --- | --- | --- |
| Platform | Delegation and the clarification pause; mail for notifications; export to PDF and XLSX | P-ENG2, P-NTF3, P-DOC2, P-MEDIA, P-SEARCH |
| Portals | Party-first sign-in page; companies without a login move to the main contractor | L61-PORTAL, L61-RECORD |
| Documents | More kinds and chains; checks before sending; baseline sets; transmittals and their screens | M02-6a, M02-10a, M02-7a, M02-8a, M02-13b, M02-14, M02-15 |
| Stamps | The register of company stamps with its signatories, and its screen | M03-4a, M03-5a, M03-6b |
| Claims | The screens of the claim tracker, without amounts for the client and the consultants (L-062) | L62-PAY-b |
| Programme | Curves, milestones, countdown, alerts, then the screens | M04-4a, M04-5a, M04-6b |
| People and attendance | Inductions, expiry dates and the PRO, example data; who is on site, late or absent, then the screens | M11-2a, M11-3a, M11-5a, M11-8a, M11-9, M10-3a, M10-6b |
| Dashboards | The query service, the ten party templates, the page | M09-3a, M09-4a, M09-5b |

**Done when:** Each of these areas replaces its example page in the demo, or adds a page, and a browser test walks it as three parties.

### Step 3: Quality, authorities, specified against submitted

What a consultant asks for first.

| Lane | What | Slices, in order |
| --- | --- | --- |
| Forms | Fill in and store a form, its screens, checklists for inspections | M18-3a, M18-4b, M18-5a |
| Quality | Material inspections, NCRs with their costs, snags, the screens; the own inspections of the consultant | M07-3a, M07-4a, M07-5a, M07-7a, M07-6b, L61-SITE |
| Site | What the daily report links to, its phone page, deliveries and stock | M06-7a, M06-8b, L61-DELIV |
| Authorities | Documents and gates, inspections, visit windows, fines, the screens | M12-2a, M12-3a, L61-VISIT, L61-FINE, M12-5b |
| Specified against submitted (L-083) | Requirements, the comparison, the schedule of submissions, the rest of sending, checks on meeting actions | M23-1a, M23-1b, M23-2a, M23-2b, M23-3a, M23-4a, M23-5a, M23-6a, M23-7a, M23-7b, M23-8, M23-9 |

**Done when:** A submittal shows by itself where it differs from the specification. An inspection goes from request to result with photos. The deviation of an unlisted maker follows with step 4.

### Step 4: Money, tender, samples, decisions, handover

What a developer pays for.

| Lane | What | Slices, in order |
| --- | --- | --- |
| Variations | Variations, deviations, extension of time, the approvals of the owner (L-086) | M13-1a, M13-2a, M13-3a, M13-4a, M13-5a, M13-6b |
| Tender | Package, sealed bids, comparison, award | M14-1a, M14-2a, M14-3a, M14-4a, M14-5b |
| Material samples | Log, approved gallery, check of what was installed | M16-1a, M16-2a, M16-3a, M16-4a, M16-5b, M16-6 |
| Client decisions | Decisions with dates, then the Monday brief | M17-1a, M17-2a, M17-3a, M17-4a, M17-5b |
| Handover | Package, readiness meter, certificate, the screens | M15-1a, M15-2a, M15-3a, M15-4b |

**Done when:** A project can be walked from tender to handover without an example page.

### Step 5: Safety, chat, assistant

| Lane | What | Slices, in order |
| --- | --- | --- |
| Safety | Permits to work, talks, incidents, emergency plan | M08-1a, M08-2a, M08-3a, M08-4a, M08-5a |
| Chat | Conversations, record threads, the screens | M21-1a, M21-2a, M21-3a, M21-4b |
| Assistant | Read-only answers with their source, then the real model (L-078) | M19-1a, M19-2a, M19-3a, M19-4b, M19-5a |
| Hints | Hints on drawings against the rules, then the evaluation | M20-1a, M20-2a, M20-3a, M20-4a |
| Attendance and widgets | Import from other systems, the simulator, the widgets on claims, fines and labour | M10-4a, M10-5a, L61-WIDGET |

**Done when:** No example page is left in the demo. AI answers only what it can prove from the reference, and stays off for government clients.

### Step 6: Ready for the first client

L59-RELEASE can start earlier, and has to be done before a client signs.

| Lane | What | Slices, in order |
| --- | --- | --- |
| Later parts of R1 | Revoking a signature, certified progress reports, portfolio and exports, the gate kiosk, casting windows, variations of subcontracts, handover by transmittal, the form builder | M03-7a, M04-7a, M04-8, M09-6a, M10-7a, M12-4a, M13-7a, M15-5a, M18-6b |
| Release and client copies | Tooling for a release, a copy for a client, an upgrade | L59-RELEASE |
| Hardening | The acceptance run of every person, security review, accessibility, speed, restore drill, host in the UAE, then a pilot on a live project (phase 6) | M01-5, P-GOV |

**Done when:** The exit criteria of phase 6 in `docs/ROADMAP.md`.

**Waits between lanes,** checked against the build plan: the screens of the programme (M04-6b) and the widget of who answers for what (M05-4b) need the dashboards (M09-3a), so the dashboards start first; the claim screens (L62-PAY-b) need the portals (L61-PORTAL); transmittals (M02-8a), company stamps (M03-5a) and the muster export (M10-3a) need the export (P-DOC2); deliveries (L61-DELIV) need material inspections (M07-3a); the check of installed material (M16-4a) needs deviations (M13-3a); the Monday brief (M17-4a) needs the approvals of the owner (M13-5a); hints (M20-1a) need the base of the assistant (M19-1a). Two slices of step 1 have a tail that waits: the checklist in an inspection for M18-5a, the expiry calendar on the staff pages for M11-5a. In step 3 the deviation part of M23-2a waits for M13-1a.

**Asked for, and without a slice until the audit of 1 January 2027.** They belong to release 1, come on top of the 174 slices, and stand in the lanes above. P-SEARCH comes before M11-9 and M23-9:

| New slice | What | Comes from | Step, lane |
| --- | --- | --- | --- |
| M02-14 | Instructions of the consultant and correspondence: letters, memos, acknowledgement | L-040, L-041, DC-7 | 2, Documents |
| M02-15 | A QR code on a drawing that says whether the revision is current | L-033, U-06, DC-10 | 2, Documents |
| P-MEDIA | Short videos and voice notes as evidence, scanned and limited in size | L-016, U-01 | 2, Platform |
| P-SEARCH | Text of documents, reading of scans in English and Arabic, one search over everything a person may see (ADR-0016) | U-02, PL-17, L-061 | 2, Platform; before the assistant |
| M11-9 | The assistant checks a staff document against its attachment and writes a note, never a block | L-057, RULINGS §10 | 2, People; after P-SEARCH |
| M23-8 | Approval of subcontractors and suppliers | U-106 | 3, Specified against submitted |
| M23-9 | The submittals that a specification book asks for, proposed line by line; a person accepts each | U-113 | 3, after M23-1a and P-SEARCH |
| M04-8 | The progress report in the format a government client asks for | L-025 | 6, Later parts |
| P-GOV | The checks GOV-01 to GOV-25 for a government client | L-030 | 6, Hardening |
| P-MFA | The second factor at sign-in: set it up, ask for it before a signature that needs it, recover it. Without it no variation and no handover certificate can be signed | L-107, found on 2 January | 2, Platform; before M13 and M15 |

**After release 1,** slice by slice in [later-releases-plan.md](later-releases-plan.md): R2 (planning, money, phone app), R3 (payroll, purchasing, stock, plant, 3D viewer), R4 (company accounts, tax), R5 (the assistant that reads drawings), then integrations. If a buyer asks for one of the parts named in the brochures, that part moves forward; the phone app and payroll are the likely ones.

**How each slice is built,** every time: a brief from `docs/AGENT_PLAYBOOK.md`; the migration as a draft; tests through a real session for every party, also for the one that must not see it; the page in English and Arabic from 390 to 1440 px; example data; a browser test of the story; one independent review, and a security review where rights, money or personal data are touched; clean checks; the number; the merge; the example page removed from the demo.

## Release 1, slice by slice

### Platform

On main: P-HOT, P-MIG, P-CAT, P-WEB2, P-NUM, P-NTF1, P-NTF2, P-DOC1, P-GRT, P-CON, P-PTY, P-MG, P-CAL, P-SCAN, P-KEY.

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| P-ENG2 | Engine slice 2: decision routes under `/v1/projects/{id}`, delegation, clarification, project template publish, the `WorkItem` read for My Work, first consumer registration (the M02 submittal template) | Part built | Decision routes, reassignment, timers and My Work are there. Delegation, the clarification pause and publishing a project template are not |
| P-NTF3 | ADR-0015 slices 7 and 8: `EmailTransport`, SMTP adapter, sandbox-only mail for the demo (T-22 of demo design), EN and AR templates | Part built | Mail to a subcontractor goes through a port that is off by default. Mail for notifications, and the templates in English and Arabic, are missing |
| P-DOC2 | ADR-0017 S4 and S5: job tables, routes, worker, `ExportWriter` | Part built | The copy of a PDF, the stamped file and the review sheet run as jobs. The general export (PDF, XLSX) is missing |
| P-INSTALL | Set-up of an installation after its first administrator: companies, people, project roles and invitations through routes; the trades, the staff document list and the site checklists by one repeatable command; the seed runner, which refuses any installation that is not marked a demo; the check at start that production storage has object lock (ADR-0007 Amendment 1, decision 6); the decision whether stored objects need per-tenant encryption or the encryption of the storage provider is enough | Part built | Commands and routes are there. Left: the screens (#490), the import on screen (#505), the mark that an installation is a demo, replacing a lost administrator, one person with two logins |

### From the decisions of the owner

On main: L62-PAY-a, L61-PEOPLE, L59-ONE, L59-SWITCH, L59-VERSION.

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| L61-PORTAL | Three portals (client side, consultant, main contractor) with their navigation, landing dashboard and widget set from the module registry, and the party-first sign-in page with the wrong-party message and redirect. The party choice never reaches an authorisation decision | Part built | Home, menu and rights follow the party. The party-first sign-in page with the wrong-party message is missing |
| L61-RECORD | Record-only subcontractors and suppliers: remove their logins and catalogue roles, move their document and device rights to the main contractor in the same PR, and update the seed, the seed checker and the demo personas | Part built | Companies on record get no users. Their roles in the catalogue, the move of document and device rights, and the example data are left |
| L62-PAY-b | Tracker screens per portal and the demo story of a late claim | Not started | All of it |
| L61-VISIT | Authority visit window: the two columns, the booking rule, the three notices and the overdue report item (authority design, AC-AA-44 and 45). Ships inside M12 inspections | Not started | All of it |
| L61-FINE | Light fines in R1, pulled forward from M12-4a: cause, authority, responsible party and amount, with the amount in `authority_penalty_amounts` (GRT), closed to the consultant | Not started | All of it |
| L61-WIDGET | Widgets W14 (claim status), W47 (fines) and W19 (labour counts by trade and company). Labour counts use a counts-only permission (`attendance_headcount:view`); a company-and-trade cell of fewer than five people is folded, not only a small total | Not started | All of it |
| L61-DELIV | Delivery log and site stock lite (material delivered on site), from `docs/design/deliveries-and-site-stock.md`. The design exists and section 2 has no slice for it | Not started | All of it |
| L61-SITE | The consultant records its own site inspections (for example a weekly slab inspection) with photos and findings. No design covers a consultant-initiated inspection yet: a design comes first, probably as a forms-builder template | Not started | A design comes first |
| L59-RELEASE | Release, client-copy and upgrade runbook, including how client-only migrations are numbered, how a security fix reaches every client copy and by when, secrets per client, backup and restore per client, and support access | Part built | The design is there (#203). The tooling for a release, a client copy and an upgrade is needed before the first client signs |

### M01 Demo

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M01-1a | Profile guard layers L1 to L5, `/api/demo/config`, `POST /api/demo/projects`, sandbox-as-tenant registry (definer functions, demo-only migration set), visitor cookie, caps, tests T-1 to T-8, T-13 to T-18 | Replaced | Replaced by the hosted demo with a card for each person (L-080) |
| M01-2a | Dataset loader: parse and validate once at boot, date offsets, UUIDv5 ids, `DemoSeedContributor` interface, silent side effects (`seed = true`), placeholder PDFs. Seeds project, WBS, organisations, participants, personas, role assignments (files 01 and 02) | Replaced | Replaced: `scripts/demo/` seeds the hosted demo |
| M01-3b | Four screens, the permanent banner, "Switch persona", "Start over", landing on the persona dashboard | Replaced | Replaced by the start page |
| M01-4a | 24-hour expiry job, purge, weekly reset, quotas, Turnstile, sandbox mail, demo-profile disables (portal links, API keys) | Replaced | Not needed while the demo is private |
| M01-5 | Acceptance run: every persona signs in and opens its default dashboard, L-039 end to end (T-24). Runs last, after the module seeds | Not started | Runs last |

### M02 Drawings, submittals, RFIs, transmittals

On main: M02-1, M02-2a, M02-3a, M02-4a, M02-5a, M02-9a, M02-11b, M02-12b.

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M02-6a | Chain settings, kinds `specification`, `method_statement`, `rams`, `drawing`, `material_sample` hook (through the `MaterialSamples` port, null until M16), forwarding stamp rule (Q-12) | Not started | All of it |
| M02-7a | Routing rules, `baseline_sets` (quantities only), authority-approved set flag, `DeviationRegister` port (null) | Not started | All of it |
| M02-8a | Transmittals, distribution lists, issue transaction, receipts, automatic transmittal on every hand-off (U-43, see risk 4), `transmittal` sheet job | Not started | All of it |
| M02-10a | Pre-submission checks: title block, revision, file name, stamp. Needs a short design first | Part built | The title block and the sheet number are read and compared. File name and stamp checks are missing |
| M02-13b | Transmittal builder and receipts, RFI screens | Part built | RFI screens are there; the transmittal builder and receipts are not |

### M03 Signatures and stamps

On main: M03-1, M03-2, M03-3a. In part: M03-4a (the signature and its history work; the routes that check a signature or a file, and the evidence bundle, are missing).

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M03-5a | PDF signature block and verification code, organisation stamps (objects, signatory list, application, rendition record) | Part built | The stamp is drawn on the file. The register of company stamps with its list of signatories is missing |
| M03-6b | Signature dialog, mark pad (drawn, typed), stamp setup screen, RTL | Part built | Signing is there. The screen to set up a company stamp is missing |
| M03-7a | Revocation and supersession events. Later wave, not on the anchor path | Not started | All of it |

### M04 Progress and programme

On main: M04-1, M04-2a, M04-3a.

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M04-4a | Series read model, S-curve route, nightly reconcile | Not started | All of it |
| M04-5a | Milestones, handover countdown (290 days), look-ahead, alert evaluator, delay alerts to consultant and developer (L-039) | Not started | All of it |
| M04-6b | Progress table, S-curve chart with data table, client oversight tiles W36 and W37, baseline import screen | Part built | Progress shows on the project page. The table, the S-curve and the import screen are missing |
| M04-7a | Freeze, snapshot, certification, generic report, XLSX and evidence pack (L-025). Later wave | Not started | All of it |

### M05 Site blockers and who answers for what

On main: M05-1a, M05-3a. In part: M05-2a (a blocker is raised, cleared and confirmed in its own way; its path through the approval engine, work items, the summary, the list for an activity and the job for lateness are missing).

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M05-4b | Notification templates EN and AR, blocker screens, raise form with pre-fill, W35 widget | Part built | The blocker screens are there. The widget and the screen of who answers for what are missing |

### M06 Site settings, meetings, daily report

On main: M06-1a, M06-2a.

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M06-3a | Minutes versions, items, `03.mom_approval`, deemed guard, `LatestMinutes.get`, minutes PDF through the job | Open pull request | #411 |
| M06-4a | Actions, carry-forward, My Work fan-out, reminders, seed of 7 actions | Open pull request | #500 |
| M06-5b | Meetings, minutes editor, actions register, "my meetings", combined calendar (U-44, needs the missing design, risk 5) | Open pull request | #506; the meeting screens themselves are on main |
| M06-6a | Daily site report core, evidence, workflow, lock hash, amendments | Open pull request | #494 |
| M06-7a | Report inputs, blocker links, search hook | Not started | All of it |
| M06-8b | Phone-first daily report entry, offline queue | Not started | All of it |

### M07 Quality: inspections, NCRs, snags

On main: M07-1.

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M07-2a | WIR core, booking, result, hold points, engine template `04.wir_inspection`, seed of 6 inspections | Part built | API and screens on main; files #501. Left, in four steps designed in #789: ITP-1 the inspection and test plan with its approval, ITP-2 the link from an inspection and the release of hold points, ITP-3 stopping progress at an unreleased hold point and the screens, ITP-4 witness points, templates and revisions. Demo data follow ITP-2; timers wait for the approval engine |
| M07-3a | MIR, external records, `authority_inspections` host records (see M12-4a, one owner, risk 6) | Not started | All of it |
| M07-4a | NCR, CAPA, `cost_state`, G-24 close rule in R1 (r1-coverage conflict, PR #139 may settle it) | Not started | All of it |
| M07-5a | Snags, floor-plan pins, burn-down | Not started | All of it |
| M07-6b | Inspector queue, WIR, NCR and snag screens | Not started | All of it |
| M07-7a | `ncr_costs` (CON) | Not started | All of it |

### M08 Health and safety

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M08-1a | Permits to work: types, evaluator, decisions, expiry sweep | Not started | All of it |
| M08-2a | Talks, inductions, observations, HSE inspections, midday and heat, read port | Not started | All of it |
| M08-3a | Report, cases, private data (PRV, one definer), rules and notices, workflow | Not started | All of it |
| M08-4a | Stoppage, costs (CON), statistics | Not started | All of it |
| M08-5a | Emergency tree, poster, kiosk projection, screens (PR #137) | Not started | All of it |

### M09 Dashboards

On main: M09-1, M09-2.

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M09-3a | `DashboardQueryService`, `GET .../dashboards/default`, `.../widgets/{id}/data`, proof widgets W01 and W02 | Not started | All of it |
| M09-4a | The ten party templates, landing rule, preferences, project picker hand-off | Not started | All of it |
| M09-5b | Dashboard page, widget frame, persona landing | Not started | All of it |
| M09-6a | Read-model engine, portfolio, exports, schedules, aggregate-leak suite. S8 is the R1 exit gate. Later wave | Not started | All of it |

### M10 Attendance

On main: M10-1, M10-2a.

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M10-3a | Presence, muster, late, absent, headcount and manpower routes, `AttendanceManpower.get`, muster export job | Not started | All of it |
| M10-4a | Generic push contract, CSV import and mapping. No vendor adapter and no pull mode in R1 (L-055) | Not started | All of it |
| M10-5a | Demo simulator (demo profile only), seed `11-provisional-attendance.yaml`, scripted demo run (AM-15) | Not started | All of it |
| M10-6b | Registry, enrolment approval, review queue, live list, muster, late and absent, headcount tiles | Not started | All of it |
| M10-7a | Kiosk route, IndexedDB queue, authorisation list job. Later wave, not on the anchor path | Not started | All of it |

### M11 Workers and staff documents

On main: M11-1a, M11-4a, M11-6a. In part: M11-2a (the routes to reveal a document number, to attach a scan, to offboard and to delete a draft are missing).

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M11-3a | `project_person` roster (WSH), `person_induction_state` (GRT), refresh functions, counts with the 5-person threshold | Part built | The roster of people on a project and the counts with the five-person threshold are there. The state of an induction is missing |
| M11-5a | Expiry items, sweep, alerts, PRO role, cases, share action | Not started | All of it |
| M11-7b | Document register, expiry calendar, PRO inbox, chart screen | Open pull request | #503 (company and staff documents). The expiry calendar and the inbox of the PRO are missing |
| M11-8a | Seed files 06 and 07 loaded through the contributor | Not started | All of it |

### M12 Authority approvals and inspections

On main: M12-1a. Nothing calls its job that refreshes the requirements: M12-2a connects it.

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M12-2a | `authority_documents`, obtainer rule, gates, `StageGate`, `HandoverGate`, waiver template | Not started | All of it |
| M12-3a | Inspections, attendees, actions, engine template, seed of 2 inspections | Not started | All of it |
| M12-4a | Casting windows, clocks, soil, certified items. Later wave | Not started | All of it |
| M12-5b | Register board, inspection calendar, readiness screens, seed file 08 | Not started | All of it |

### M13 Variations, deviations, extension of time

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M13-1a | Skeleton, `ownerRequired` truth table, approval policies, `variations`, `variation_commercial` (CON), link tables, numbering | Not started | All of it |
| M13-2a | Engine chain, `onStepDecided` re-plan, prior approval, signature binding | Not started | All of it |
| M13-3a | Deviations, owner rule, conversion, close rules, NCR links through the port | Not started | All of it |
| M13-4a | EOT record, `DelayClaimLinks`, weather end-to-end | Not started | All of it |
| M13-5a | `OwnerApprovals` port, owner queue, widgets W15a, W15b, W40, W41 | Not started | All of it |
| M13-6b | Owner approvals queue, variation, deviation and EOT screens | Not started | All of it |
| M13-7a | Subcontract variations, documents, notifications. Later wave | Not started | All of it |

### M14 Tender

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M14-1a | `projects.stage`, stage transitions, `TND` class, `pm_bidder` and `pm_seal` roles, project summaries | Part built | Project stages and the opening of a tender (S-1). The sealed classes follow with S-2 |
| M14-2a | Package, baseline freeze, quantities-only BOQ import, criteria, invitations, clarifications, addenda | Not started | All of it |
| M14-3a | Sealed bids, opening with quorum, the shared lock rule (RULINGS §6) | Not started | All of it |
| M14-4a | Evaluation, comparison, award template, execution transaction that brings the main contractor in | Not started | All of it |
| M14-5b | Bidder portal, comparison, award approval, seed `tdr-main-works` | Not started | All of it |

### M15 Handover

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M15-1a | Settings, attestations, checklist, package items, rounds, `grt_` and `con_` siblings | Not started | All of it |
| M15-2a | Item review templates, forwarding with the review stamp (hard dependency ER-10 on the engine), the readiness meter and blocking list | Not started | All of it |
| M15-3a | TOC request and gate, certificate with signature, sections | Not started | All of it |
| M15-4b | Meter widget, blocking list, TOC screens, seed rows (r1-coverage U-68 gap) | Not started | All of it |
| M15-5a | Package issue through transmittals, external link. Later wave | Not started | All of it |

### M16 Material samples

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M16-1a | Skeleton, `sample_details`, usage locations, facade routes, sample log | Not started | All of it |
| M16-2a | `approved_samples`, versions, areas, publication links (the sanctioned R9 exception), supersession, withdrawal | Not started | All of it |
| M16-3a | Custody, approved-photo confirmations, retraction definer, register reads, `forLocation`, W42 | Not started | All of it |
| M16-4a | Installed-material check, `DeviationRegister.raise(sample_mismatch)`, MIR link | Not started | All of it |
| M16-5b | Sample submittal screens, approved-sample gallery on the client side, check form | Not started | All of it |
| M16-6 | Seed `06-material-samples.yaml` (rename needed, risk 8) and the acceptance run | Not started | All of it |

### M17 Client decisions and the Monday brief

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M17-1a | Five tables, API, links, options, attachments by role | Not started | All of it |
| M17-2a | Engine lifecycle, due dates from baseline, overdue blocker | Not started | All of it |
| M17-3a | Widget, reads, seed of two decisions | Not started | All of it |
| M17-4a | Owner Monday brief: dataset, ten sections, schedule kind, delivery by the planner | Not started | All of it |
| M17-5b | Decisions log and brief screens | Not started | All of it |

### M18 Forms and checklists

On main: M18-1, M18-2.

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M18-3a | Definitions and submissions API, storage, publish, immutability | Part built | Templates and versions. Filling in and storing a form is missing |
| M18-4b | Web renderer: all field types, repeat sections, RTL | Not started | All of it |
| M18-5a | `registerFormHost`, `FormsPort`, seeded WIR, MIR and PTW checklists | Not started | All of it |
| M18-6b | Builder UI. Later wave | Not started | All of it |

### M19 Assistant

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M19-1a | Shared AI settings and budget tables (ADR-0008 Amendment 1 S1 is not built, risk 9), gate service, port and fake adapter, tool executor, output guard | Not started | #416 brings the regulation reference that it reads |
| M19-2a | Conversations (PRV narrowed by participant), tools 1 to 8 over the read ports of M02, M05, M06, M07 | Not started | All of it |
| M19-3a | Tools 9, 11, 12 as modules land, the demo fake script and `10-provisional-assistant.yaml` | Not started | All of it |
| M19-4b | Widget on every screen: launcher, panel, citations, EN and AR | Not started | All of it |
| M19-5a | Real Claude adapter, evaluation harness. Not needed for the demo (the fake script answers) | Not started | All of it |

### M20 AI hints

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M20-1a | Settings and switches, catalogue loader, `CodeCorpusPort` with an invented fixture corpus | Not started | All of it |
| M20-2a | Run pipeline with the fake adapter, `ai_hints` (GRT), routes, read-time scope | Not started | All of it |
| M20-3a | Adopt, dismiss, feedback, planted-defect demo sheets (not in the seed yet), panel and opt-in screen | Not started | All of it |
| M20-4a | Evaluation, class (a) gate, class (b), monitoring. Production prerequisites, not the demo | Not started | All of it |

### M21 Chat

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M21-1a | Table class MBR, `app.user_id`, `chat_is_member`, reach rule in `@pm/policy` (fails closed) | Not started | All of it |
| M21-2a | Conversations and messages API, hash chain, rate limits | Not started | All of it |
| M21-3a | Planner types, record threads, channels, seeded conversation (r1-coverage U-42 gap) | Not started | All of it |
| M21-4b | Conversation list, composer, informal-chat banner, convert to record | Not started | All of it |

### M23 Specified against submitted, dates, sending, action checks

On main: M23-4b, M23-6b. In part: M23-4a (the dates and the filter for late ones are there; moving a date, asking for and granting an extension, the history of dates and the job for late resubmissions are missing).

| Slice | What it is | State | What is missing |
| --- | --- | --- | --- |
| M23-1a | Requirement drafts, systems, revisions, clauses, makers and certificates, CSV import, issue with a hash, read API, catalogue strings | Not started | All of it |
| M23-1b | Screens: import, edit, issue, read | Not started | All of it |
| M23-2a | Offer on a submittal revision, pin at submit, comparison by rule, reviewer reasons, snapshot, accepted equal, deviation for an unlisted maker | Not started | The comparison rules exist as `@pm/spec-compare`; the demo shows them on example pages |
| M23-2b | Offer form and comparison panel on the review page, differences between revisions | Not started | All of it |
| M23-3a | `requirements` baseline item, change bases, tender PDF | Not started | All of it |
| M23-5a | Submission schedule: table, import, views, screen | Not started | All of it |
| M23-6a | Subcontractor contacts with a second-person check, send with attachments, print pack, transmittal, job | Part built | Sending an answer to a subcontractor is on main. The second-person check of a contact is there. The print pack and the transmittal are missing |
| M23-7a | Check day, checker, recorded checks, flag, assign now, filters | Not started | All of it |
| M23-7b | Actions page and check dialog | Not started | All of it |

## Release 1, wanted but without a slice in the plan

| What | Source | State |
| --- | --- | --- |
| Pins on drawings, on the screen | U-05, gap G4 | The API is on main; no screen |
| Notes on a drawing outside a review | L-077 | #449, built, needs a review |
| A DXF on a drawing or a submittal | L-077 | #502, built, needs a review |
| DWG to PDF | L-077 | Measured in `docs/design/cad-and-print.md`. Not built in before about 20 real drawings of the owner were tried. They are never committed |
| Hand-over of the records of a company that leaves | `docs/design/party-hand-over.md` | #348 |
| One rule for the spelling of a discipline | leader, 23 December | Not started. The spelling never decides access: one key in upper case in `@pm/policy`, every SQL filter compares with `upper(...)`, stored values stay, new records are written in upper case |
| Sheet viewers, charts and example pages keep the page standing when a part does not arrive | `shell/lazy-part.ts` | The overview and the project switcher do it since #507; the others can use the same helper |
| The assistant and the hints read the regulations | L-078 | #416 brings the reference and its checker |
| "The service is starting" instead of an endless "Loading" | the walk on the real server | Not started. Start in `apps/web/src/features/auth/session-gate.tsx` |
| Printing the page of an answered submittal gives an empty box | the walk on the real server | Not started. The saved files print correctly |
| A published drawing given to a company that joined later | #335 | The API is there; the notice and the screen are missing |
| Second factor at the sign-in | audit | The realms define no such flow |
| A client that owns its main contractor | L-091, L-092 | Programmed in that client's own copy when it buys |

## Later releases

| Release | What it brings | State |
| --- | --- | --- |
| R1 hardening and pilot (phase 6) | Security review, accessibility audit, speed budgets, backup and restore drill, the first client's installation in the UAE, a pilot on a live project | Not started |
| R2 (phase 7) | Primavera and MS Project import, bill of quantities, estimation, payment certificates with amounts, claims, bonds and insurance, risk register, **the phone app** that works offline, WhatsApp and push messages, open interface, a programme written in the app (U-114), measuring on a drawing (U-115), overlay of two revisions | Not started |
| R3 (phase 8) | **Payroll** with the wage protection file, workforce, purchasing, imports, stock, concrete, plant and fleet, camps, **the 3D model viewer** | Not started |
| R4 (phase 9) | **Company accounts**, VAT, corporate tax, committed cost, testing and commissioning, disputes, reading of bills (U-117) | Not started |
| R5 (phase 10) | The assistant that reads drawings, checks submittals against the specification, drafts in two languages, warns from the daily reports (U-116) | Not started |
| Phase 11 | Two-way Primavera, BIM and clashes, gate hardware, UAE PASS, business intelligence, telematics | Not started |

The payroll, wage, VAT and tax rules need a professional review before anybody relies on them (ADR-0006). Procore, Autodesk and Aconex are still to be compared in `docs/product/competitor-gaps.md`.

## Small things left over

- **Audit of the chain:** the alert rules for the daily verification.
- **Clean-up jobs:** the events of a client that left; a document job that stays stuck; the unused permission `worker_document:verify`; the rescan of stored files logs no cause.
- **Engine:** a host that holds no record of its project cannot reassign a step; a review chain without the contractor's own check answers with an error at submit; the contractor's own check has no due date; a recalled new round brings the old returned item back as overdue.
- **People:** a person with two logins on one project can approve what they handed in; the name of an attendee in old minutes is not reached when a person is erased (on the list for the lawyer).
- **Rules:** renewals, conditions and questions in the snapshot of the rule packs; a ruling for the entries that say "Abu Dhabi differs"; a protection rating read as a whole in `@pm/spec-compare`.
- **Marks:** marks inside the signed statement, and the stamp inside the empty stamp box of a sheet instead of on a strip below it.
- **Site checklists:** a safety professional and a native Arabic reader confirm the content before a real site uses it.
- **Documents to correct:** the table of ADR-0011 lacks the limit for `projects`; design 02 §2.6 has to follow RULINGS §32; module 07 §13.1 still words the scope the old way.
- **Setup:** the size of the server from which the virus scanner costs nothing extra (L-064); the production host in the UAE.
- **Example data:** a money preview says 61 % where the project page says 54.5 %; a register says "P01" where the sheet says "Rev A"; the counts on example pages differ from the real registers; the Arabic bar cuts the English project name when it is narrow; the list says "Frame" for the ground floor that the picture shows finished.
- **Notes from older reviews** (device attendance, observability, forms, permissions, engine, charts, migrations): none of them blocks. The list is in `docs/archive/handover-2026-12-23.md`, Recommendation 5 to 7. Give each to the next slice that touches its area.
