# R1 module build plan

The owner signed off R1 and said "the demo need to be perfect" (L-052), then added device attendance (L-053). The platform core is nearly done, but almost no module code exists. This plan cuts R1 into vertical slices that the leader can dispatch to 10 to 20 workers at once, demo first.

- **Written:** 2026-12-07, from `main` at `2369fb9` plus the open PRs #122, #123, #132, #134, #136, #137 and #139. Whether each open PR has merged by the time you read this is UNVERIFIED. Re-check the list with `gh api repos/.../pulls?state=open`.
- **Inputs:** every file in `docs/design/` (slice plans quoted by section), `docs/design/RULINGS.md` (binding), `docs/product/r1-coverage.md`, `docs/product/r1-scope-signoff.md`, `docs/design/demo-persona-entry.md`, `docs/design/demo-seed/`, and ADR-0007, ADR-0014, ADR-0015, ADR-0017 and ADR-0020.
- **Sizes** are the plan author's estimate, UNVERIFIED until a worker starts. S is up to about 500 changed lines, M up to about 1,000, L up to about 1,500. Anything bigger is already split.
- **How to read a slice:** `Cov` is the R1 coverage row (`docs/product/r1-coverage.md`). `Demo` is a demo story id from section 5. `Class` is the table class (RULINGS §2). `-a` is API, migration and seed hook with an API-level end-to-end test. `-b` is the web screens with a Playwright test of the demo step. Each half ships alone: `-a` is reachable through the API, and `-b` only needs its own `-a` to be on main.
- **A slice never edits:** `docs/LEDGER.md`, `docs/HANDOVER.md`, `docs/ROADMAP.md`, `docs/decisions/`, `docs/product/r1-coverage.md`. A needed change to those is written in the PR description for the leader.

## 0. Leader rulings and status (2026-12-07)

This section overrides anything below that disagrees with it.

- **Accepted** as the build order. Each brief cites the slice id and its row here.
- **Wave 0 is dispatched.** P-HOT went to a worker on 2026-12-07, and the P-CON design is being written. The remaining wave 0 slices are briefed as workers free up.
- **Risk 3 is closed.** #140 makes the review stamp and the automatic transmittal R1 in design 02 (§2.4.4a and §2.8), and adds the pre-submission checks (§2.4.7).
- **Migration lane (section 5).** P-MIG builds the draft lane as a spike first. The fixed merge order of RULINGS §7 stays until P-MIG has merged and its renumber script has renumbered at least one real migration.
- **Overlapping owners (risk 5).** One owner each, recorded in RULINGS §5:
  - `authority_inspections` belongs to the authority design (AA-4), and quality S4 reads it through the module's port;
  - `project_person` belongs to staff documents SD-4;
  - the shared AI tables belong to the project assistant AS-0, and AI hints AIH-1 adds only its own tables.
- **P-CON is designed** in `docs/design/contracts-minimal.md`, with the rulings in RULINGS §6. It splits into P-CON-1 (schema, policies, definers, role, fitness, ports, test fixtures) and P-CON-2 (routes, `contract_date_entries` and `ContractDates`, events, seeder). P-CON-1 merges after #134 and replaces its provisional `contract_party` (design §7). P-CON-1 also ties each subcontractor to its appointer, so only that main contractor manages a record-only subcontractor's attendance devices: narrow `overseenOrgIds` and the trigger `attendance_device_acting_organisation` (ADR-0005, last amendment).
- **New slice P-PTY.** The party catalogue v2 (L-038, spec 01) is designed but not built: `main` still has the five old party types and no `party_class`. P-PTY lands the migration, enums and fitness. It blocks P-CON-1 and every slice that checks a party class.
- **Seed slot clashes** are fixed by seed wave 1 (gap A), which renumbers the files.

## 1. Platform prerequisites

What each module needs, and what is still missing on `main`. `Main` means merged at `2369fb9`. `Open` means an open PR that the leader merges first.

| Id | Piece | State | Needed by | Action |
| --- | --- | --- | --- | --- |
| PL-1 | Scope platform: `withScope`, `TABLE_CLASSES`, fitness rules (#125) | Main | all | none |
| PL-2 | Policy service, `@pm/policy`, generated permission catalogue | Main | all | The catalogue is generated from spec 01 §3.3. Every design lists catalogue requests (CR-xx). One batch PR lands them all (P-CAT below) |
| PL-3 | Outbox, consumers, idempotency store, If-Match, `NumberingService` | Main | all | none |
| PL-4 | Attachments slice 1 (class TEN) | Main | none alone | Slice 2 (`grt_`, `con_`, `prv_` siblings, scanning, #123) is **Open** and is a hard prerequisite of every GRT module (RULINGS §6 Attachments, document control, material samples, client decisions, staff documents) |
| PL-5 | Auth-session BFF API (#198, replaces #122) | Open | M01, every web slice | The web still uses `features/auth/fake-auth.ts` and `oidc.ts` bearer tokens. P-WEB2 swaps it |
| PL-6 | Approval and workflow engine slice 1 (#134): pure core, persistence, `lockRecord`, no routes | Open | M02, M05, M13, M14, M15, M16, M17, M12 | Slice 2 is missing (P-ENG2): routes, decisions, delegation, clarification, template publish, first consumer |
| PL-7 | Device attendance slice 1 (#132) | Open | M10 | none |
| PL-8 | Telemetry S2 key list (#136) | Open | all | Modules register their `pm.*` keys in their own file (section 4) |
| PL-9 | Notification planner, My Work inbox, email sandbox (ADR-0015) | **Missing** | M02, M05, M06, M09 | P-NTF1 to P-NTF3 |
| PL-10 | Document jobs and renderer (ADR-0017) | **Missing** | M03 stamps, M02 transmittal sheet, M06 minutes, M04 report, M12 | P-DOC1, P-DOC2 |
| PL-11 | Record grants: `record_party_grant` and its functions (ADR-0005 Amendment 2) | **Missing** (no table or function on main) | M02, M05, M06, M07, M11, M16, M17 | P-GRT |
| PL-12 | Contract header, `contract_party`, CON policy, `Contracts.forParticipant`, `ContractDates` (ADR-0005 Amendment 4, RULINGS §5) | **Missing**, and no design owns the minimal R1 contract header (risk 1) | M13, M07 S5b, M08 S7, M14 T-7, M15 TOC, DC-14 | P-CON, after a one-page design |
| PL-13 | `MoneyGuard` and the `MONEY_IN_TEXT` code | **Missing** (RULINGS §4 calls it platform) | every WSH, GRT or TND free-text write | P-MG |
| PL-14 | Calendar service (`addBusinessTime`, spec 01 §6.6) | **Missing** (no code under `apps/api/src`) | M06 S4 and S5, M04, M17 D4 | P-CAL |
| PL-15 | Key port extension (`sign`, `publicKey`, data keys) and field encryption | UNVERIFIED (`platform/events/key-port.ts` exists, the rest is not seen) | M03 S2, M11 SD-2 | P-KEY |
| PL-16 | Web foundation: project route group, per-feature route entries, per-feature locale namespaces, permission gates (`shell/permissions.tsx`) | Partly. `features/*/nav-entry.ts` is already a glob registry. Routes are listed by hand in `app/router.tsx` and locale resources in `i18n/resources.ts` | every web slice | P-HOT |
| PL-17 | Search (ADR-0016), SSE (ADR-0015 slice 4), full read-model engine (dashboards S2) | **Missing** | none of the anchor stories | Out of the demo path. Modules skip their search registration until ADR-0016 lands |

### 1.1 Platform slices

| Id | Delivers | Needs | Size | Owns |
| --- | --- | --- | --- | --- |
| P-HOT | The hot-spot fixes of section 4 (module registry, table-class aggregation, web route entries, locale glob, per-module role SQL, per-module contracts barrels, seed contributor interface) | main | M | `apps/api/src/modules/registry.ts`, `app.module.ts`, `platform/database/table-classes.ts`, `apps/web/src/app/{router,navigation}.tsx`, `i18n/resources.ts`, `.gitattributes` |
| P-MIG | The draft-migration lane and the renumber script of section 5, with the unit test | main | S | `apps/api/drizzle/drafts/`, `scripts/renumber_migrations.*`, `migrations-journal.test.ts` |
| P-CAT | One PR that lands every permission string and role-template change the designs request (the CR-xx lists of designs 02, 03, 04, 06, blocker, dashboards, authority, staff documents, variations, tender, handover, material samples, forms, attendance), regenerated | designs | M | spec 01 §3.3 and §3.4, `packages/policy/generated`. Leader or one worker, not parallel |
| P-WEB2 | Web auth swap to the BFF session, cookie client without a bearer token, project route group `/projects/$projectId/...`, picker | #198 and the first two parts of sign-in slice 2, P-HOT | M | `apps/web/src/features/auth`, `apps/web/src/api` |
| P-ENG2 | Engine slice 2: decision routes under `/v1/projects/{id}`, delegation, clarification, project template publish, the `WorkItem` read for My Work, first consumer registration (the M02 submittal template) | #134 | L | `apps/api/src/modules/platform/workflow` |
| P-NUM | A stored number pattern per project and record type, set through a permission. A later change applies to new numbers only (spec 02, AC-45). The sequence scope and its counter never change after the first issued number, so that no number repeats, in `NumberingService` | PL-3 | S | `apps/api/src/platform/numbering` |
| P-NTF1 | ADR-0015 slices 1 to 3: registry, planner consumer, in-app list and unread count | PL-3 | L | `apps/api/src/modules/platform/notifications` |
| P-NTF2 | ADR-0015 slices 5 and 6: My Work read side, `WorkItemSource` port | P-NTF1, P-ENG2 | M | same |
| P-NTF3 | ADR-0015 slices 7 and 8: `EmailTransport`, SMTP adapter, sandbox-only mail for the demo (T-22 of demo design), EN and AR templates | P-NTF1 | M | same, `packages/` templates |
| P-DOC1 | ADR-0017 S1 to S3: renderer service, template package, renderer adapter, PDF/A | PL-3 | L | `packages/doc-templates`, `infra/` renderer, `platform/documents/renderer` |
| P-DOC2 | ADR-0017 S4 and S5: job tables, routes, worker, `ExportWriter` | P-DOC1, #123 | L | `platform/documents/jobs` |
| P-GRT | `record_party_grant`, `record_party_grant` and the other grant definer functions, GRT policy helpers, fitness | PL-1 | M | `platform/grants`, migration draft |
| P-CON | Contract header (WSH, no amounts), `contract_party`, definer `add_contract_party`, CON restrictive policy helper, `Contracts.forParticipant`, `ContractDates` over `contract_date_entries` | PL-1, one-page design | L | `modules/contracts` |
| P-PTY | Party catalogue v2: `party_class`, the new party types, appointments as spec 01 and `docs/product/PARTIES.md` define them, enums in `tenancy-enums.ts`, fitness | main | M | `platform/tenancy`, migration |
| P-MG | `MoneyGuard.check`, `MONEY_IN_TEXT`, the 40-string guard table, a Zod refinement helper | `packages/contracts` | S | `platform/money-guard` |
| P-CAL | Calendar service over the weekend and holiday rules, tenant setting | PL-1 | S | `platform/calendar` |
| P-SCAN | The free virus scanner of L-064 beside the API, its signature updates, the size limit check, and a job that scans waiting files again. Production does not start without it (RULINGS, "Uploads and the virus scanner"). Before the first client installation | none | M | `modules/attachments/scan`, `infra/helm` |
| P-INSTALL | Set-up of an installation after its first administrator: companies, people, project roles and invitations through routes; the trades, the staff document list and the site checklists by one repeatable command; the seed runner, which refuses any installation that is not marked a demo; the check at start that production storage has object lock (ADR-0007 Amendment 1, decision 6); the decision whether stored objects need per-tenant encryption or the encryption of the storage provider is enough | first administrator (migration 0064) | L | `platform/installation`, `modules/tenancy` |
| P-KEY | Key port `sign` and `publicKey`, per-person data keys, column encryption helper | ADR-0012 | S | `platform/crypto` |

### 1.2 Slices added for L-061 and L-062

These are additions to section 2. The leader places them in the waves. Each ships its demo seed and an end-to-end test.

| Id | Delivers | Needs | Size |
| --- | --- | --- | --- |
| L61-PORTAL | Three portals (client side, consultant, main contractor) with their navigation, landing dashboard and widget set from the module registry, and the party-first sign-in page with the wrong-party message and redirect. The party choice never reaches an authorisation decision | P-WEB2, P-HOT | M |
| L61-RECORD | Record-only subcontractors and suppliers: remove their logins and catalogue roles, move their document and device rights to the main contractor in the same PR, and update the seed, the seed checker and the demo personas | P-CAT, P-PTY, P-GRT | L |
| L62-PAY-a | Payment claim tracker: `payment_claim` (GRT) and `payment_claim_amount` (PRV), steps, due and late notices, the R1 `ipc` grants, a test that no other party reads or derives an amount (spec 05 section 5.0) | P-CON-1, P-NTF1, P-CAL | M |
| L62-PAY-b | Tracker screens per portal and the demo story of a late claim | L62-PAY-a, L61-PORTAL | M |
| L61-VISIT | Authority visit window: the two columns, the booking rule, the three notices and the overdue report item (authority design, AC-AA-44 and 45). Ships inside M12 inspections | M12-3a, P-NTF1 | S |
| L61-FINE | Light fines in R1, pulled forward from M12-4a: cause, authority, responsible party and amount, with the amount in `authority_penalty_amounts` (GRT), closed to the consultant | M12-3a | S |
| L61-WIDGET | Widgets W14 (claim status), W47 (fines) and W19 (labour counts by trade and company). Labour counts use a counts-only permission (`attendance_headcount:view`); a company-and-trade cell of fewer than five people is folded, not only a small total | M09-3a, L62-PAY-a, L61-FINE, M10-3a, L61-PEOPLE | M |
| L61-PEOPLE | Short design of how the database keeps named people and their status from a consultant or client host. Needed before L61-WIDGET, M11-4a and M10-2a | - | S |
| L61-DELIV | Delivery log and site stock lite (material delivered on site), from `docs/design/deliveries-and-site-stock.md`. The design exists and section 2 has no slice for it | P-HOT, M07-3a | M |
| L61-SITE | The consultant records its own site inspections (for example a weekly slab inspection) with photos and findings. No design covers a consultant-initiated inspection yet: a design comes first, probably as a forms-builder template | M18-2 | M |

R1 light accounting is the claim tracker and the existing cost records. Reading documents in R1 is OCR text for search.

### 1.3 Slices added for L-059 and L-060

| ID | Slice | Depends on | Size |
| --- | --- | --- | --- |
| L59-ONE | Start-up guard: refuse to serve with more than one tenant outside `local` and `demo` (registered definer for the count) | PA-1. **Now** | S |
| L59-SWITCH | Module on/off on the module registry: hides navigation, refuses routes, stops jobs, keeps data. Designed before the next module slices | P-HOT. **Before the next module slices** | M |
| L59-VERSION | Client name, release version and commit in the health output for administrators and in every log line | - . **Now** | S |
| L59-RELEASE | Release, client-copy and upgrade runbook, including how client-only migrations are numbered, how a security fix reaches every client copy and by when, secrets per client, backup and restore per client, and support access | -. **Before the first client copy** | M |

## 2. Slice list

Design slice ids stay in brackets so a worker can open the design section. Order inside a module is the build order. "fake" means the slice builds against the port with a fake, as the design says.

### M01 Demo entry and seed loader (`docs/design/demo-persona-entry.md`, `demo-seed/`)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M01-1a | §3, §4, §5 | Profile guard layers L1 to L5, `/api/demo/config`, `POST /api/demo/projects`, sandbox-as-tenant registry (definer functions, demo-only migration set), visitor cookie, caps, tests T-1 to T-8, T-13 to T-18 | #122, PL-1 | U-60 | DS-1 | TEN registry | L |
| M01-2a | §6.3 | Dataset loader: parse and validate once at boot, date offsets, UUIDv5 ids, `DemoSeedContributor` interface, silent side effects (`seed = true`), placeholder PDFs. Seeds project, WBS, organisations, participants, personas, role assignments (files 01 and 02) | M01-1a, P-HOT, P-GRT | U-60 | DS-1 | WSH, TEN | L |
| M01-3b | §2 | Four screens, the permanent banner, "Switch persona", "Start over", landing on the persona dashboard | M01-1a, P-WEB2 | U-60 | DS-1 | - | M |
| M01-4a | §5.2, §8 T-19 to T-22 | 24-hour expiry job, purge, weekly reset, quotas, Turnstile, sandbox mail, demo-profile disables (portal links, API keys) | M01-2a | U-60 | DS-1 | - | M |
| M01-5 | §8 T-23 to T-28 | Acceptance run: every persona signs in and opens its default dashboard, L-039 end to end (T-24). Runs last, after the module seeds | all modules in the wave | U-60 | all | - | M |

### M02 Document control and the review chain (`docs/design/02-document-control.md` §8)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M02-1 | §8 DC-0 | Module skeleton, problem codes, registry entries, `NumberingService` registrations, ref-write static check | main | U-45 | - | WSH | S |
| M02-2a | DC-1 | `drawings`, `drawing_revisions`, containers, revision codes, publish transaction, watermark and print renditions through the document port, seed of 8 drawings, and a database guard so that only `NumberingService` writes `ref` | M02-1, P-NUM, #123, P-GRT, P-DOC1 | U-45 | DS-2 | GRT | L |
| M02-3a | DC-2 | `markup_layers`, annotations, `review_comments`, `submittal_stamp_events`, the stamp port (fake until M03-8), sealing triggers, flatten job | M02-2a | U-46, U-47 | DS-2 | GRT | M |
| M02-4a | DC-3 | `submittals`, revisions, review steps, kinds MAS and shop drawing, default chain `02.submittal_review`, submit, recall, register query, seed of 12 submittals in every state | M02-1, P-ENG2, P-GRT | U-45 | DS-2 | GRT | L |
| M02-5a | DC-4 | `review_actions`, close and verify, the resubmission gate `RESUBMISSION_ACTIONS_OPEN`, review code labels | M02-4a | U-46 | DS-2 | GRT | M |
| M02-6a | DC-5 | Chain settings, kinds `specification`, `method_statement`, `rams`, `drawing`, `material_sample` hook (through the `MaterialSamples` port, null until M16), forwarding stamp rule (Q-12) | M02-4a, M02-3a | U-47, U-48a | DS-2 | GRT | M |
| M02-7a | DC-3b | Routing rules, `baseline_sets` (quantities only), authority-approved set flag, `DeviationRegister` port (null) | M02-2a | U-67 | DS-8 | GRT, CON sibling later | M |
| M02-8a | DC-8 | Transmittals, distribution lists, issue transaction, receipts, **automatic transmittal on every hand-off** (U-43, see risk 4), `transmittal` sheet job | M02-4a, P-DOC2 | U-43 | DS-2 | GRT | M |
| M02-9a | DC-6 | RFIs, responses, SLA, clarification pause, seed of the RFIs | M02-4a, P-CAL | U-45 | DS-2 | GRT | M |
| M02-10a | none (U-49a has no design, risk 3) | Pre-submission checks: title block, revision, file name, stamp. Needs a short design first | M02-4a | U-49a | DS-2 | - | S |
| M02-11b | §8 web note, no web design exists (risk 7) | Register and drawing viewer, markup canvas, review workspace | M02-2a, M02-3a, P-WEB2 | U-45, U-46 | DS-2 | - | L |
| M02-12b | same | Submittal register with per-party status, submit and review dialogs, comment actions and the gate screen, stamp placement | M02-5a, M02-6a | U-45, U-46, U-47 | DS-2 | - | L |
| M02-13b | same | Transmittal builder and receipts, RFI screens | M02-8a, M02-9a | U-43 | DS-2 | - | M |

Not in the R1 sign-off, so not in these waves: DC-7 correspondence, DC-9 external links, DC-10 pins and QR, DC-12 permit expiry, DC-13 reports and BIM links, DC-14 priced BOQ (U-48b is R2). DC-11 and DC-11b move to M12 (design `authority-approvals-and-inspections.md` §13.1 takes the register).

### M03 Signatures and company stamps (`docs/design/digital-signatures-basic.md` §12.4)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M03-1 | S1 | `@pm/signature-core`: JCS, statement builder, intent texts, evidence envelope, verifier. No I/O | none | U-47 | DS-2 | - | M |
| M03-2 | S2 | Key port `sign` and `publicKey`, development adapter, `signature_key`, rotation job | P-KEY | U-47 | DS-2 | TEN | S |
| M03-3a | S3, S4 | Schema, append-only triggers, challenge and commit services, step-up guard, `SignableRecordPort` | M03-1, M03-2, M02-1 (child-of-record policy, D-2), PL-5 | U-47 | DS-2 | GRT | L |
| M03-4a | S5, S6 | Engine `bind` in the decision transaction, verification, history and verify endpoints | M03-3a, P-ENG2 | U-47 | DS-2 | GRT | M |
| M03-5a | S7, S8 | PDF signature block and verification code, **organisation stamps** (objects, signatory list, application, rendition record) | M03-3a, P-DOC2, M02-3a | U-47 | DS-2 | GRT | L |
| M03-6b | S10 | Signature dialog, mark pad (drawn, typed), stamp setup screen, RTL | M03-3a, P-WEB2 | U-47 | DS-2 | - | M |
| M03-7a | S9 | Revocation and supersession events. Later wave, not on the anchor path | M03-4a | U-47 | - | GRT | S |

### M04 Live progress, baseline and handover countdown (`docs/design/live-progress-report.md` §13)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M04-1 | S1 | Pure domain package: rounding, weights, roll-up, planned curves, lag and forecast, golden vectors WE-1 to WE-9 | none | U-52, U-53 | DS-3 | - | M |
| M04-2a | S2, S3 | Tables, append-only triggers, entry and verification commands, `ProgressGate`, live overview and nodes, seed of 9 packages (54.5% against 60.9%) | M04-1, PL-1 | U-41 | DS-3 | WSH | L |
| M04-3a | S4 | Baseline CSV import, weight sets, baseline lock, planned curves. Seed gap: no baseline activity list (r1-coverage U-52) | M04-2a, #123 | U-52 | DS-3 | WSH | M |
| M04-4a | S5 | Series read model, S-curve route, nightly reconcile | M04-3a | U-41 | DS-3 | WSH | M |
| M04-5a | S6 | Milestones, handover countdown (290 days), look-ahead, alert evaluator, delay alerts to consultant and developer (L-039) | M04-4a, P-NTF1 | U-53 | DS-3 | WSH | L |
| M04-6b | S9 | Progress table, S-curve chart with data table, client oversight tiles W36 and W37, baseline import screen | M04-4a, M09-3, P-WEB2 | U-41, U-52, U-53 | DS-3 | - | L |
| M04-7a | S7, S8 | Freeze, snapshot, certification, generic report, XLSX and evidence pack (L-025). Later wave | M04-5a, P-ENG2, P-DOC2 | L-025 | - | WSH | L |

### M05 Blockers and responsibility matrix (`docs/design/blocker-register.md` §10, `responsibility-matrix.md` §11, PR #137)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M05-1a | B1 | `blockers`, `blocker_updates`, `raise`, `canView`, `Blockers` port, no-price guard, numbering, seed blk-001 to blk-004 | P-MG | U-38 | DS-6 | WSH | M |
| M05-2a | B2, B3 | `01.blocker` template, clear and confirm, work items, summary, `listForActivity`, lateness job | M05-1a, P-ENG2 | U-38 | DS-6 | WSH | M |
| M05-3a | RM1, RM2 | `responsibility_rows`, resolver, `Blockers.raise` change (PR #137, UNVERIFIED until merged) | M05-1a | U-39 | DS-6 | WSH | M |
| M05-4b | B4, RM3 | Notification templates EN and AR, blocker screens, raise form with pre-fill, W35 widget | M05-2a, P-NTF1, M09-3, P-WEB2 | U-38, U-39, U-40 | DS-6 | - | M |

### M06 Meetings, actions and daily logs (`docs/design/03-meetings-and-daily-logs.md` §8)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M06-1a | S1 | `site_project_settings`, weather (manual adapter), `WeatherDays`, E-19 | main | - | - | WSH | S |
| M06-2a | S5 | Series, meetings, agenda, attendees, generator, holiday handling, `GET /v1/me/meetings`, `.ics`, seed of 3 meetings | P-GRT, P-CAL | U-44 | DS-6 | GRT | L |
| M06-3a | S6 | Minutes versions, items, `03.mom_approval`, deemed guard, `LatestMinutes.get`, minutes PDF through the job | M06-2a, P-ENG2, P-DOC1 | U-44 | DS-6 | GRT | L |
| M06-4a | S7 | Actions, carry-forward, My Work fan-out, reminders, seed of 7 actions | M06-3a, P-NTF2 | U-44 | DS-6 | GRT | M |
| M06-5b | W2, W3 | Meetings, minutes editor, actions register, "my meetings", combined calendar (U-44, needs the missing design, risk 5) | M06-4a, P-WEB2 | U-44 | DS-6 | - | L |
| M06-6a | S2 to S4 | Daily site report core, evidence, workflow, lock hash, amendments | M06-1a, P-ENG2, P-CAL | - | DS-5 (manpower) | WSH, GRT | L |
| M06-7a | S8 | Report inputs, blocker links, search hook | M06-6a, M05-1a | - | - | WSH | M |
| M06-8b | W1 | Phone-first daily report entry, offline queue | M06-6a | - | DS-5 | - | L |

### M07 Quality: inspections, NCR, snags (`docs/design/04-quality.md` §8)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M07-1 | S1 | Skeleton, registry entries, `visibleInspections`, problem codes | main | - | - | WSH | S |
| M07-2a | S2, S3 | WIR core, booking, result, hold points, engine template `04.wir_inspection`, seed of 6 inspections | M07-1, P-ENG2, M18-5a (checklist host, fake until then) | U-44 | DS-6 | WSH | L |
| M07-3a | S4 | MIR, external records, `authority_inspections` host records (see M12-4a, one owner, risk 6) | M07-2a | U-66 | DS-8 | WSH | M |
| M07-4a | S5 | NCR, CAPA, `cost_state`, **G-24 close rule in R1** (r1-coverage conflict, PR #139 may settle it) | M07-2a, M05-1a | G-24 | DS-17 | WSH | L |
| M07-5a | S6, S7 | Snags, floor-plan pins, burn-down | M07-4a, M02-2a | - | - | WSH | L |
| M07-6b | W1 to W3 | Inspector queue, WIR, NCR and snag screens | M07-4a, P-WEB2 | U-44, G-24 | DS-6, DS-17 | - | L |
| M07-7a | S5b | `ncr_costs` (CON) | M07-4a, P-CON | G-24 | - | CON | M |

### M08 HSE core, incidents and emergency tree (`04-hse-core.md` §8, `04-hse-incidents.md` §11, `emergency-contact-tree.md` §12)

Spec 04 and L-047 put these in R1, but they are not rows of the sign-off list. They are late and not on the anchor path. List only; not planned into waves 1 to 4 except as fillers.

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M08-1a | H1 to H3 | Permits to work: types, evaluator, decisions, expiry sweep | P-ENG2, P-NTF1 | - | - | WSH | L |
| M08-2a | H4 to H8 | Talks, inductions, observations, HSE inspections, midday and heat, read port | M08-1a, M18-5a, M11-3a | - | - | WSH, GRT | L |
| M08-3a | incidents S1 to S5 | Report, cases, private data (PRV, one definer), rules and notices, workflow | P-ENG2, P-KEY | L-047 | - | WSH, PRV | L |
| M08-4a | incidents S6 to S8 | Stoppage, costs (CON), statistics | M08-3a, P-CON | L-047 | - | CON | L |
| M08-5a | EM1 to EM5 | Emergency tree, poster, kiosk projection, screens (PR #137) | M11-6a | U-86 | DS-9 | WSH | M |

### M09 Dashboards (`docs/design/dashboards-and-reports.md` §10)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M09-1 | S0 | `packages/contracts/src/dashboards`: widget definition, registry validation, catalogue lint | none | U-40, U-41 | DS-16 | - | S |
| M09-2 | S3 | `packages/charts` (line, area, S-curve, bar), accessible figure with table, widget grid and tiles, loading, empty and error states | none | U-41 | DS-3 | - | L |
| M09-3a | S1 | `DashboardQueryService`, `GET .../dashboards/default`, `.../widgets/{id}/data`, proof widgets W01 and W02 | M09-1, PL-1 | U-40 | DS-16 | WSH | M |
| M09-4a | S4 | The ten party templates, landing rule, preferences, project picker hand-off | M09-3a, M09-2 | U-40, U-41 | DS-3, DS-16 | WSH | M |
| M09-5b | S3 web, S4 | Dashboard page, widget frame, persona landing | M09-4a, P-WEB2 | U-40, U-41 | DS-1, DS-3 | - | M |
| M09-6a | S2, S5 to S8 | Read-model engine, portfolio, exports, schedules, aggregate-leak suite. S8 is the R1 exit gate. Later wave | M09-4a, P-DOC2, every provider | U-40 | - | WSH | L |

Each module slice that owns a widget adds the widget provider and its leak-suite oracle row in its own slice (design §10.1 "Per-module"). Those files live in the module, not in M09.

### M10 Site attendance from devices (`docs/design/06-site-attendance.md` §12)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M10-1 | slice 1 | Registry, enrolment, signed ingest (#132, running) | Open | item 36 | DS-5 | GRT | done |
| M10-2a | slice 2 | `attendance_events`, decisions, headcount, review queue, manual events, co-sign, idempotency on (device, seq) | M10-1, M11-4a (`project_person`) | item 36 | DS-5 | GRT | L |
| M10-3a | slice 4 | Presence, muster, late, absent, headcount and manpower routes, `AttendanceManpower.get`, muster export job | M10-2a, P-DOC2 | item 36 | DS-5 | GRT | M |
| M10-4a | slice 5 | Generic push contract, CSV import and mapping. No vendor adapter and no pull mode in R1 (L-055) | M10-2a | item 36 | DS-5 | GRT | M |
| M10-5a | slice 6 | **Demo simulator** (demo profile only), seed `11-provisional-attendance.yaml`, scripted demo run (AM-15) | M10-3a, M01-2a | item 36 | DS-5 | - | M |
| M10-6b | slice 7 | Registry, enrolment approval, review queue, live list, muster, late and absent, headcount tiles | M10-3a, P-WEB2 | item 36 | DS-5 | - | L |
| M10-7a | slice 3 | Kiosk route, IndexedDB queue, authorisation list job. Later wave, not on the anchor path | M10-2a | item 36 | - | - | L |

### M11 Staff and company documents, PRO, organisation chart (`docs/design/staff-and-company-documents.md` §15.1)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M11-1a | SD-1 | `document_type`, `staff_role`, `document_requirement`, 49-type seed catalogue | main | U-71 | DS-9 | TEN | M |
| M11-2a | SD-2, SD-3 | `person_record`, `person_document`, encryption, masked read, reveal, verification, `company_document` | M11-1a, #123, P-KEY | U-62 | DS-9 | PRV | L |
| M11-3a | SD-4 | `project_person` roster (WSH), `person_induction_state` (GRT), refresh functions, counts with the 5-person threshold | M11-2a, P-GRT | U-62, item 36 | DS-5, DS-9 | WSH, GRT | L |
| M11-4a | roster carve-out (author's proposal, UNVERIFIED with the design owner) | `person_record` core plus `project_person` only, no documents, so attendance can start before SD-2 is done. Seeds the 40 workers | M11-1a, P-GRT, L61-PEOPLE | item 36 | DS-5 | WSH | M |
| M11-5a | SD-5, SD-6 | Expiry items, sweep, alerts, PRO role, cases, share action | M11-3a, P-NTF1 | U-63, U-69 | DS-9 | PRV | L |
| M11-6a | SD-7 | `project_position`, holders, chart, gaps | M11-1a | U-61 | DS-9 | WSH | M |
| M11-7b | SD-8 | Document register, expiry calendar, PRO inbox, chart screen | M11-5a, M11-6a, P-WEB2 | U-61 to U-63, U-69, U-71 | DS-9 | - | L |
| M11-8a | SD-9 | Seed files 06 and 07 loaded through the contributor | M11-3a, M01-2a | U-61 to U-69 | DS-9 | - | S |

M11-4a and SD-4 overlap. The leader asks the design owner which one stands before dispatch, so the two are never both built.

### M12 Authority approvals and inspections (`docs/design/authority-approvals-and-inspections.md` §12)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M12-1a | AA-1 | Rule key families, demo pack, `authority_requirements`, generator job | `@pm/rules` | U-66 | DS-8 | WSH, TEN | M |
| M12-2a | AA-2, AA-3 | `authority_documents`, obtainer rule, gates, `StageGate`, `HandoverGate`, waiver template | M12-1a, P-ENG2, M02-1 | U-66 | DS-8 | WSH | L |
| M12-3a | AA-4 | Inspections, attendees, actions, engine template, seed of 2 inspections | M12-2a | U-66 | DS-8 | WSH | M |
| M12-4a | AA-5 to AA-8 | Casting windows, clocks, soil, certified items. Later wave | M12-2a | - | - | WSH, PRV | L |
| M12-5b | AA-9 | Register board, inspection calendar, readiness screens, seed file 08 | M12-3a, P-WEB2 | U-66, U-67 | DS-8 | - | M |

### M13 Variations, deviations and EOT (`docs/design/variations-and-deviations.md` §14)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M13-1a | V0, V1 | Skeleton, `ownerRequired` truth table, approval policies, `variations`, `variation_commercial` (CON), link tables, numbering | P-CON, P-GRT, P-MG | U-65 | DS-7 | WSH, CON | L |
| M13-2a | V2 | Engine chain, `onStepDecided` re-plan, prior approval, signature binding | M13-1a, P-ENG2, M03-3a (signature port, fake until M03-4a) | U-65 | DS-7 | WSH, CON | L |
| M13-3a | V3 | Deviations, owner rule, conversion, close rules, NCR links through the port | M13-2a, M02-7a | U-64 | DS-7 | WSH, CON | M |
| M13-4a | V4 | EOT record, `DelayClaimLinks`, weather end-to-end | M13-2a, M04-5a | EOT | DS-7 | WSH, CON | M |
| M13-5a | V5 | `OwnerApprovals` port, owner queue, widgets W15a, W15b, W40, W41 | M13-4a, M09-3a | U-64, U-65, EOT | DS-3, DS-7 | WSH | M |
| M13-6b | V5 web | Owner approvals queue, variation, deviation and EOT screens | M13-5a, P-WEB2 | U-64, U-65, EOT | DS-7 | - | L |
| M13-7a | V6, V7 | Subcontract variations, documents, notifications. Later wave | M13-2a | - | - | CON | L |

### M14 Tender (`docs/design/tender.md` §12)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M14-1a | T-0, T-1 | `projects.stage`, stage transitions, `TND` class, `pm_bidder` and `pm_seal` roles, project summaries | PL-1 | tender | DS-10 | TND | L |
| M14-2a | T-2, T-3 | Package, baseline freeze, quantities-only BOQ import, criteria, invitations, clarifications, addenda | M14-1a, M02-7a, P-NTF1 | tender | DS-10 | TND | L |
| M14-3a | T-4, T-5 | Sealed bids, opening with quorum, the shared lock rule (RULINGS §6) | M14-2a, #123, P-DOC1 | tender | DS-10 | TND | L |
| M14-4a | T-6, T-7 | Evaluation, comparison, award template, execution transaction that brings the main contractor in | M14-3a, P-ENG2, P-CON | tender | DS-10 | TND, CON | L |
| M14-5b | web (no web slice in design, risk 7) | Bidder portal, comparison, award approval, seed `tdr-main-works` | M14-4a, P-WEB2 | tender | DS-10 | - | L |

### M15 Handover and taking-over (`docs/design/handover-and-taking-over.md` §12)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M15-1a | HO-S1, HO-S2 | Settings, attestations, checklist, package items, rounds, `grt_` and `con_` siblings | #123, P-GRT | U-68 | DS-11 | WSH, GRT | L |
| M15-2a | HO-S3, HO-S4 | Item review templates, forwarding with the review stamp (hard dependency ER-10 on the engine), the readiness meter and blocking list | M15-1a, P-ENG2, M12-2a | U-68 | DS-11 | WSH | L |
| M15-3a | HO-S5 to HO-S7 | TOC request and gate, certificate with signature, sections | M15-2a, M03-4a, P-CON | U-68 | DS-11 | WSH | L |
| M15-4b | HO-S9 | Meter widget, blocking list, TOC screens, seed rows (r1-coverage U-68 gap) | M15-2a, P-WEB2 | U-68 | DS-11 | - | M |
| M15-5a | HO-S8 | Package issue through transmittals, external link. Later wave | M15-3a, M02-8a | - | - | GRT | M |

### M16 Material samples (`docs/design/material-samples.md` §11)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M16-1a | MS-0, MS-1 | Skeleton, `sample_details`, usage locations, facade routes, sample log | M02-6a (kind), #123 | U-100 | DS-4 | GRT | M |
| M16-2a | MS-2 | `approved_samples`, versions, areas, publication links (the sanctioned R9 exception), supersession, withdrawal | M16-1a | U-100 | DS-4 | GRT | L |
| M16-3a | MS-3, MS-4 | Custody, approved-photo confirmations, retraction definer, register reads, `forLocation`, W42 | M16-2a, M09-3a | U-100 | DS-4 | GRT | L |
| M16-4a | MS-5, MS-6 | Installed-material check, `DeviationRegister.raise(sample_mismatch)`, MIR link | M16-2a, M13-3a, M07-3a | U-100 | DS-4 | WSH | M |
| M16-5b | §7.6 | Sample submittal screens, approved-sample gallery on the client side, check form | M16-3a, M02-12b | U-100 | DS-4 | - | L |
| M16-6 | MS-7 | Seed `06-material-samples.yaml` (rename needed, risk 8) and the acceptance run | M16-3a | U-100 | DS-4 | - | S |

### M17 Client decisions and Monday brief (`docs/design/client-decisions-and-owner-brief.md` §11)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M17-1a | D1, D2 | Five tables, API, links, options, attachments by role | #123, P-GRT, P-MG | U-73 | DS-12 | GRT | L |
| M17-2a | D3, D4 | Engine lifecycle, due dates from baseline, overdue blocker | M17-1a, P-ENG2, M04-3a, M05-1a | U-73 | DS-12 | GRT | L |
| M17-3a | D5, D6 | Widget, reads, seed of two decisions | M17-2a, M09-3a | U-73 | DS-12 | GRT | M |
| M17-4a | B1 to B4 | Owner Monday brief: dataset, ten sections, schedule kind, delivery by the planner | M17-3a, M13-5a, M04-5a, P-DOC2, P-NTF3 | U-70 | DS-12 | WSH | L |
| M17-5b | web | Decisions log and brief screens | M17-3a, P-WEB2 | U-70, U-73 | DS-12 | - | M |

### M18 Forms builder (`docs/design/forms-builder.md` §9)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M18-1 | FS-1, FS-2 | `@pm/forms`: DSL schema, lint, expression engine (opening commit is the proof of concept) | none | U-07 | - | - | L |
| M18-2 | FS-3 | Compile, resolve, validate, hash, JSON Schema export, conformance vectors | M18-1 | U-07 | - | - | M |
| M18-3a | FS-4, FS-5 | Definitions and submissions API, storage, publish, immutability | M18-2, #123, M03-1 (signature port, fake) | U-07 | DS-6 | TEN, GRT | L |
| M18-4b | FS-6 | Web renderer: all field types, repeat sections, RTL | M18-2, P-WEB2 | U-07 | DS-6 | - | L |
| M18-5a | FS-8 | `registerFormHost`, `FormsPort`, seeded WIR, MIR and PTW checklists | M18-3a, P-ENG2, M07-2a | U-07 | DS-6 | GRT | M |
| M18-6b | FS-7 | Builder UI. Later wave | M18-4b | U-07 | - | - | M |

### M19 Project assistant (`docs/design/project-assistant.md` §12)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M19-1a | AS-0, AS-1 | Shared AI settings and budget tables (ADR-0008 Amendment 1 S1 is not built, risk 9), gate service, port and fake adapter, tool executor, output guard | PL-1, PL-2 | assistant | DS-13 | TEN | L |
| M19-2a | AS-2, AS-3 | Conversations (PRV narrowed by participant), tools 1 to 8 over the read ports of M02, M05, M06, M07 | M19-1a, M02-4a, M05-2a, M06-4a | assistant | DS-13 | PRV | L |
| M19-3a | AS-4, AS-8 | Tools 9, 11, 12 as modules land, the demo fake script and `10-provisional-assistant.yaml` | M19-2a, M04-2a, M13-5a, M11-5a | assistant | DS-13 | - | M |
| M19-4b | AS-6 | Widget on every screen: launcher, panel, citations, EN and AR | M19-2a, P-WEB2 | assistant | DS-13 | - | L |
| M19-5a | AS-5, AS-7 | Real Claude adapter, evaluation harness. Not needed for the demo (the fake script answers) | M19-2a | assistant | - | - | L |

### M20 AI review hints (`docs/design/ai-review-hints.md` §12.2)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M20-1a | AIH-1, AIH-2 | Settings and switches, catalogue loader, `CodeCorpusPort` with an invented fixture corpus | M19-1a | hints | DS-14 | TEN | M |
| M20-2a | AIH-3, AIH-4 | Run pipeline with the fake adapter, `ai_hints` (GRT), routes, read-time scope | M20-1a, M02-4a, M02-3a | hints | DS-14 | GRT | L |
| M20-3a | AIH-5, AIH-9 | Adopt, dismiss, feedback, planted-defect demo sheets (not in the seed yet), panel and opt-in screen | M20-2a, M02-11b | hints | DS-14 | - | L |
| M20-4a | AIH-6 to AIH-8 | Evaluation, class (a) gate, class (b), monitoring. Production prerequisites, not the demo | M20-2a | hints | - | - | L |

### M21 In-app chat and threads (`docs/decisions/0020-in-app-chat.md` Implementation plan)

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M21-1a | slices 1, 2 | Table class MBR, `app.user_id`, `chat_is_member`, reach rule in `@pm/policy` (fails closed) | ADR-0005 amendment accepted (risk 10), PL-2 | U-42 | DS-15 | MBR | L |
| M21-2a | slice 3 | Conversations and messages API, hash chain, rate limits | M21-1a | U-42 | DS-15 | MBR | L |
| M21-3a | slices 4, 5 | Planner types, record threads, channels, seeded conversation (r1-coverage U-42 gap) | M21-2a, P-NTF1, P-ENG2 | U-42 | DS-15 | MBR | L |
| M21-4b | slice 7 | Conversation list, composer, informal-chat banner, convert to record | M21-3a, P-WEB2 | U-42 | DS-15 | - | L |

### M22 Tenant onboarding and host admin (`docs/design/tenant-onboarding-and-host-admin.md` §15.1)

Narrowed by L-059: S7 (operator plane) and sign-in across hosts are not built. S2 becomes a first-administrator deployment job, and offboarding is export and hand-back of one installation.

Not a sign-off row and not needed for the demo (the demo entry creates sandbox tenants itself). It is the Phase 6 pilot path. Listed so it is not forgotten: S1 contracts (S), S2 provisioning (M), S3 and S3b invitations (L), S4 accept flow (M, needs #122), S5 to S6 directory and resolver (L), S7 operator plane (L), S8 offboarding (M), S9 web (L), S10 review. Plan after wave 4.

### M23 Specified against submitted, dates, send and action checks (`docs/design/specified-against-submitted.md`)

Added on 2026-12-23 for gaps U-101 to U-105. The leader accepted the design (its section 10) and put U-101 to U-106 into R1. It is product work that starts after the demo (section 3.8). The gap analysis (`docs/product/gap-analysis-dubai-flow.md`) and the design arrive with [pull request 430](https://github.com/ahmadmhdnabilalzain-bot/project.management/pull/430); merge it before the first brief. U-106 is not covered by these slices: its scope is the record and the decision only, and it has no design yet.

Ids are `M23-*` because a migration draft name must match the pattern of `scripts/check_migration_drafts.py`. The design's own id is in brackets.

| Id | Design § | Delivers | Needs | Cov | Demo | Class | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M23-1a | §2.1 to §2.3 (SAS-1a) | Requirement drafts, systems, revisions, clauses, makers and certificates, CSV import, issue with a hash, read API, catalogue strings | M02-6a (`spec_sections`) | U-101 | - | PRV, WSH | M |
| M23-1b | §2.2 (SAS-1b) | Screens: import, edit, issue, read | M23-1a, P-WEB2 | U-101 | - | - | M |
| M23-2a | §2.4, §2.5 (SAS-2a) | Offer on a submittal revision, pin at submit, comparison by rule, reviewer reasons, snapshot, accepted equal, deviation for an unlisted maker | M23-1a, `@pm/spec-compare` on `main`, M13-1a for the deviation | U-101 | - | GRT, WSH | M |
| M23-2b | §2.4 (SAS-2b) | Offer form and comparison panel on the review page, differences between revisions | M23-2a, M02-12b | U-101 | - | - | M |
| M23-3a | §2.3 (SAS-3) | `requirements` baseline item, change bases, tender PDF | M23-1a, M02-7a | U-101 | - | GRT | S |
| M23-4a | §3.2, §3.3 (SAS-4a) | Review due on submittal steps, `redateStep` (engine request E-1), resubmission date, extensions, overdue job, no acceptance by silence | M02-4a, engine timers (on `main`), P-CAL | U-103 | - | GRT | M |
| M23-4b | §3.2, §3.3 (SAS-4b) | Screens for the dates and the overdue lists | M23-4a, M02-12b | U-103 | - | - | S |
| M23-5a | §3.1 (SAS-5) | Submission schedule: table, import, views, screen | M23-1a, M23-4a, P-WEB2 | U-102 | - | WSH | M |
| M23-6a | §4 (SAS-6a) | Subcontractor contacts with a second-person check, send with attachments, print pack, transmittal, job | M02-8a, P-NTF3, P-DOC2, the ADR-0015 amendment (design §4.5, written by the leader) | U-104 | - | PRV | L |
| M23-6b | §4 (SAS-6b) | Contact and send screens | M23-6a, P-WEB2 | U-104 | - | - | S |
| M23-7a | §5.2 (SAS-7a) | Check day, checker, recorded checks, flag, assign now, filters | M06-4a | U-105 | - | GRT | S |
| M23-7b | §5.2 (SAS-7b) | Actions page and check dialog | M23-7a, M06-5b | U-105 | - | - | S |

## 3. Waves

A wave is a set of slices that can run in parallel without touching one file. A slice enters a wave only when every dependency is on `main` or in a **previous** wave. Wave 0 is the leader's preparation. Waves 1 to 3 hold at most 20 slices each (L-029). Slices run in a worker's own worktree and branch `claude/p<phase>-<slice-id>`.

### 3.1 Wave 0: preparation (about a week, mostly the leader and a few workers)

- Merge #122, #123, #132, #134, #136, then #137 and #139 (designs).
- **P-HOT**, **P-MIG** and **P-CAT** land first, one at a time, before any wave 1 slice starts. They fix the hot spots of section 4 and the migration lane of section 5. The three small platform slices **P-MG**, **P-CAL** and **P-KEY** run beside them, because they own separate directories and many wave 1 and wave 2 slices need them.
- A one-page design for **P-CON** (the minimal R1 contract header). The owner of the design is the leader (risk 1).
- Answer or rule on the blocking questions of section 6 (risks 1 to 5).

### 3.2 Wave 1: dependencies on main, the open PRs and wave 0 (20 slices)

| Slice | One line | Disjoint because |
| --- | --- | --- |
| P-WEB2 | Web auth swap, project route group | owns `web/features/auth`, `web/api` |
| P-ENG2 | Engine routes, delegation, publish | owns `modules/platform/workflow` |
| P-NUM | Stored number patterns | owns `platform/numbering` |
| P-NTF1 | Notification planner and in-app list | owns `modules/platform/notifications` |
| P-DOC1 | Renderer, template package, adapter | owns `packages/doc-templates`, `platform/documents/renderer`, `infra/` renderer |
| P-GRT | Record grants and functions | owns `platform/grants` |
| P-CON | Contract header and CON policy | owns `modules/contracts` (needs the one-page design) |
| M01-1a | Demo sandbox API and guards | owns `modules/demo` |
| M02-1 | Document control skeleton | owns `modules/document-control` root |
| M03-1 | `@pm/signature-core` | owns `packages/signature-core` |
| M04-1 | Progress domain package | owns `packages/progress` |
| M05-1a | Blockers table and port | owns `modules/blockers` |
| M06-1a | Site settings and weather | owns `modules/site/weather` |
| M07-1 | Quality skeleton | owns `modules/quality` root |
| M09-1 | Dashboard contracts | owns `packages/contracts/src/dashboards` |
| M09-2 | Charts and widget frame | owns `packages/charts`, `web/components/widgets` |
| M11-1a | Staff document catalogue | owns `modules/staff-documents` root |
| M12-1a | Authority rule data and generator | owns `modules/authority-approvals` root, `packages/rules` additions |
| M14-1a | Tender stage and TND class | owns `modules/tender` root |
| M18-1 | `@pm/forms` DSL and expression engine | owns `packages/forms` |

M10 attendance slice 2 waits for the roster (`project_person`), so it is wave 3. M03-2 waits for P-KEY and M06-2a for P-GRT, so both are wave 2.

### 3.3 Wave 2: after wave 1 is merged (20)

P-NTF2, P-NTF3, P-DOC2, M01-2a, M02-2a, M02-3a (stamp port fake), M02-4a, M03-2, M04-2a, M05-2a, M06-2a, M07-2a (checklist host fake), M09-3a, M11-2a, M11-4a, M12-2a, M13-1a, M17-1a, M18-2, M19-1a.

Where two slices of one module run in the same wave they own disjoint subdirectories: `document-control/{drawings,markup,submittals}` for M02-2a, M02-3a and M02-4a, and `staff-documents/{person,roster}` for M11-2a and M11-4a. M11-2a and M11-4a overlap (risk 13), so the leader dispatches only one of the two until the design owner answers.

### 3.4 Wave 3 (20)

M01-3b, M01-4a, M02-5a, M02-6a, M02-7a, M02-8a, M02-9a, M03-3a, M04-3a, M04-4a, M05-3a, M06-3a, M07-4a, M09-4a, M10-2a, M11-3a, M15-1a, M18-3a, M21-1a, and one slot for the leader's pick.

### 3.5 Wave 4: screens and cross-module slices (20)

M02-10a, M02-11b, M02-12b, M03-4a, M03-5a, M03-6b, M04-5a, M04-6b, M05-4b, M06-4a, M07-6b, M09-5b, M10-3a, M11-5a, M11-6a, M12-3a, M13-2a, M14-2a, M16-1a, M17-2a.

### 3.6 Wave 5 (20)

M02-13b, M04-7a, M06-5b, M06-6a, M08-1a, M10-5a, M10-6b, M11-7b, M12-5b, M13-3a, M13-4a, M14-3a, M15-2a, M16-2a, M17-3a, M18-4b, M18-5a, M19-2a, M20-1a, M21-2a.

### 3.7 Wave 6 and after: the rest, rolling

M01-5, M03-7a, M06-7a, M06-8b, M07-5a, M07-7a, M08-2a to M08-5a, M09-6a, M10-4a, M10-7a, M11-8a, M12-4a, M13-5a to M13-7a, M14-4a, M14-5b, M15-3a to M15-5a, M16-3a to M16-6, M17-4a, M17-5b, M18-6b, M19-3a to M19-5a, M20-2a to M20-4a, M21-3a, M21-4b, then M22.

A wave number is the earliest wave a slice can start in. The leader does not wait for a wave to finish: the moment a slice's dependencies merge, it starts, and the critical path of section 6 decides which waiting slice gets the free worker first.

### 3.8 After the demo: the M23 slices

These slices are not on the demo path of section 6. Each starts when the demo has been given and its "Needs" are on `main`. When two can start, take them in this order:

1. M23-4a (SAS-4a): small, and the review dates of design 02 are not set by any earlier slice.
2. M23-1a, then M23-2a, then M23-2b: the comparison of what was specified with what was submitted.
3. M23-7a: the check on meeting actions.
4. The rest: M23-1b, M23-4b, M23-5a, M23-3a, M23-6a, M23-6b, M23-7b.

M23-1b can run beside M23-2a, because they own different directories.

## 4. Shared hot spots and how to avoid conflicts

All of these are fixed once, in P-HOT, before wave 1.

| Hot spot | Problem | Fix |
| --- | --- | --- |
| `apps/api/src/app.module.ts` | Every module adds an import and an `imports` entry | Replace with `modules/registry.ts`: one import and one array entry per line, sorted. **Leader ruling: no `merge=union`**, because a union merge can silently produce duplicate or broken TypeScript. A one-line conflict in a sorted file is easy to resolve, and a unit test fails on an unsorted, duplicate or unregistered module |
| `platform/database/table-classes.ts` (one `TABLE_CLASSES` map) | Every table is added here | Each module exports `<module>.table-classes.ts`. P-HOT composes them and the fitness test reads the composition. A duplicate table name across modules fails |
| `packages/contracts/src/index.ts`, `routes.ts`, `problem.ts`, event contracts | Every module adds codes, routes and events | One folder per module (`contracts/src/<module>/`), one barrel line each. Problem codes stay in the module folder. `docs/api/conventions.md` §6.3 names one owner per code, so no two slices define the same code |
| Permission catalogue (spec 01 §3.3, `packages/policy/generated`) | Designs request about 100 strings | P-CAT lands them all first. After that a slice that needs a string changes the catalogue in its own PR only if the leader approved the CR, and `scripts/gen_permission_catalogue.py` output is regenerated, never hand-edited |
| `apps/web/src/app/router.tsx` | Routes are written by hand | P-HOT adds `features/<name>/route-entry.ts`, loaded by glob like `nav-entry.ts` is, and returns a lazy route under the project route group. The page code stays a lazy chunk (no page import from an entry file) |
| Web locale files and `i18n/resources.ts` | Namespaces are listed by hand | One namespace per feature (`locales/{en,ar}/<feature>.json`), discovered by glob. The existing locale parity test stays the gate. Shared strings stay in `common.json`, which only the shell owner edits |
| Demo seed: `demo-seed/*.yaml`, `seed.schema.json`, `scripts/check_demo_seed.py` | Many slices extend one schema and one checker. File names clash (risk 8) | One YAML file per module (renamed to module numbers, see risk 8). The schema splits into `seed.schema.d/<module>.json`, merged by the checker (small change to the checker, in P-HOT). Each slice adds its own contributor `modules/<m>/demo-seed.ts` (`DemoSeedContributor { id, after[], seed(ctx) }`). M01-2a orders them by `after`. The loader never calls HTTP |
| `infra/docker/postgres/init/01-roles.sql` | Roles for definers and jobs (`pm_seal`, `pm_bidder`, `pm_attendance_authlist`, `pm_workflow_definer`) | One file per module, `infra/docker/postgres/init/NN-<module>.sql`. CI applies them in name order |
| `render.yaml`, Helm chart, `.gitleaksignore` | Rare edits | Leader only |
| Platform ports (`Blockers`, `NumberingService`, `MaterialSamples`, `DeviationRegister`, `AttendanceManpower`, `ApprovedSamples`, `ContractDates`) | A consumer waits on the owner | The owner slice lands the port interface and a **null or fake implementation first** (small PR), then the real one. A consumer codes against the interface and fakes. Null implementations are named in the design (for example `DeviationRegister`, `MaterialSamples`) and the real wiring is a one-line registry change in the owner's PR |
| Engine template registrations | Every module registers templates | Each module registers through `registerWorkflowTemplates()` in its own file. The engine has no list of modules |

Two slices in the same wave must not own the same directory. Where one module has two parallel slices, the wave table above names the subdirectories each one owns, and the second one to merge rebases.

### 4.1 File ownership by module (the convention every brief states)

| Module | API | Web | Contracts and locale |
| --- | --- | --- | --- |
| M01 | `modules/demo` | `features/demo` | `contracts/src/demo`, `locales/*/demo.json` |
| M02 | `modules/document-control` | `features/document-control` | `.../document-control` |
| M03 | `modules/signatures`, `packages/signature-core` | `features/signatures` | `.../signatures` |
| M04 | `modules/progress`, `packages/progress` | `features/progress` | `.../progress` |
| M05 | `modules/blockers`, `modules/responsibility` | `features/blockers` | `.../blockers` |
| M06 | `modules/site` | `features/site` | `.../site` |
| M07 | `modules/quality` | `features/quality` | `.../quality` |
| M08 | `modules/hse` | `features/hse` | `.../hse` |
| M09 | `modules/dashboards`, `packages/charts` | `features/dashboards` | `.../dashboards` |
| M10 | `modules/attendance-devices` (exists), `modules/attendance` | `features/attendance` | `.../attendance` |
| M11 | `modules/staff-documents` | `features/staff-documents` | `.../staff-documents` |
| M12 | `modules/authority-approvals` | `features/authority` | `.../authority` |
| M13 | `modules/variations` | `features/variations` | `.../variations` |
| M14 | `modules/tender` | `features/tender` | `.../tender` |
| M15 | `modules/handover` | `features/handover` | `.../handover` |
| M16 | `modules/material-samples` | `features/material-samples` | `.../material-samples` |
| M17 | `modules/client-decisions` | `features/client-decisions` | `.../client-decisions` |
| M18 | `modules/forms`, `packages/forms` | `features/forms` | `.../forms` |
| M19 | `modules/assistant` | `features/assistant` | `.../assistant` |
| M20 | `modules/ai-hints` | `features/ai-hints` | `.../ai-hints` |
| M21 | `modules/chat` | `features/chat` | `.../chat` |
| M23 | `modules/document-control/{requirements,schedule,send}`, and `modules/site` for the action checks | `features/document-control`, `features/site` | `.../document-control`, `.../site` |

Tests live beside the code, and integration tests in `apps/api/test/<module>/`. Each module has one public entry file. No slice imports another module's internals (ADR-0004).

## 5. Migration numbering

RULINGS §7 numbers migrations in merge order and requires a journal `when` that is greater than every earlier entry. Several open PRs already claim numbers (#134 says 0008, which `main` now uses for the scope platform, and #122, #123 and #132 each add a migration), so the collision is already real.

**Proposal (P-MIG).** UNVERIFIED until the script is built and run against drizzle's snapshots.

1. A slice writes its migration as `apps/api/drizzle/drafts/<slice-id>.sql`, for example `drafts/M02-4a.sql`. It adds no journal entry and no snapshot.
2. The test harness (Testcontainers and the local PostgreSQL fallback) applies the numbered migrations, then every draft in a fixed order (sorted by slice id), so a slice's CI is green on its own branch.
3. At merge, the leader (or a merge-train bot) runs `scripts/renumber_migrations`: it moves the draft to the next `NNNN_<name>.sql`, appends the journal entry with `when` set to the previous entry plus one, regenerates the snapshot, and commits "chore: renumber migration". The renumber commit is the only change that touches the journal.
4. Drafts that are still open stay in `drafts/` and are re-applied on top, so a draft must not depend on another draft that has not merged. A slice that needs another slice's tables waits for it (the dependency columns already say so).
5. A CI check refuses a draft whose name is not a slice id, a PR with both a draft and a numbered migration, and a draft left on `main`.
6. The existing journal unit test (`migrations-journal.test.ts`) stays and also checks that `drafts/` is empty on `main`.
7. Merge train: migration PRs merge one at a time. The leader merges main into the next PR and renumbers, which is the rule in RULINGS §7 made mechanical.

Open point: drizzle needs a snapshot per migration only for `drizzle-kit generate`. If that command is not used for the hand-written SQL migrations, step 3 can drop the snapshot, which also removes the second conflict file. Check this in P-MIG (UNVERIFIED).

## 6. Demo critical path

The demo story ids, with the seed file and persona that show each one. Who clicks each step, and the
permission it needs, is in `docs/design/demo-seed/23-demo-stories.yaml`, which the seed checker enforces.

| Story | What the visitor does | Persona and seed |
| --- | --- | --- |
| DS-1 | Types a project name, picks party, company and role, lands on the dashboard (U-60) | `01-project.yaml`, `02-parties.yaml`, any persona |
| DS-2 | Stamped review chain: submit with company stamp, main contractor forwards with a stamp, consultant reviews "approved with comments", comments become actions, resubmission blocked until closed (U-43 to U-47, U-60) | Priya Castellano (submits for the CCTV subcontractor), Tomas Haddad (site actions), Yusuf Takahashi (document controller), Anouk Farouk (lead consultant), `03-documents-submittals-rfis.yaml` |
| DS-3 | Client oversight: 54.5% against 60.9%, slipping enclosure milestone, handover in 290 days, top delays, owner approvals (U-41, U-52, U-53) | Sami Al-Rahmani, `01-project.yaml` |
| DS-4 | Consultant approves a tile sample, the client sees it in the approved gallery (U-100) | Anouk Farouk, then the client; `15-provisional-material-samples.yaml`, the wall tile `smp-005` |
| DS-5 | Device attendance: live on-site list, muster, late workers, headcounts for the consultant and developer, daily report manpower (item 36) | Faris Delacroix, Moussa Ferreira, Nadia Voss, `11-provisional-attendance.yaml` |
| DS-6 | Meetings, minutes, actions and blockers across parties (U-38, U-44) | Faris Delacroix, Tomas Haddad, Ibrahim Novak, `04-operations.yaml` |
| DS-7 | Variation, deviation and EOT reach the owner for approval (U-64, U-65, EOT) | Tariq Bondarenko, Nadia Voss, `09-provisional-tender-and-variations.yaml` |
| DS-8 | Authority approvals and inspections, authority-approved set (U-66, U-67) | Faris Delacroix, `08-provisional-approvals.yaml` |
| DS-9 | Staff documents, PRO share, expiry calendar, organisation chart (U-61 to U-63, U-69, U-71) | Haruna Vasquez, Reema Fitzgerald, `06` and `07-provisional-*.yaml` |
| DS-10 | Tender: bids, comparison, award (read back on the awarded tender; the open tender comes with the tender slices) | Nadia Voss, `09-provisional-tender-and-variations.yaml` |
| DS-11 | Handover readiness meter and blocking list (U-68) | Sami Al-Rahmani, `18-provisional-handover.yaml` |
| DS-12 | Client decisions log, Monday brief (U-73, U-70) | Nadia Voss, seed rows missing |
| DS-13 | Assistant widget answers five questions (assistant) | any persona, `10-provisional-assistant.yaml` |
| DS-14 | AI hints on a planted-defect sheet (hints) | any uploader, seed sheets missing |
| DS-15 | Record threads and chat (U-42) | seed conversation missing |
| DS-16 | One subcontractor's package dashboard, read by the main contractor (U-40) | Tomas Haddad |
| DS-17 | NCR close with a back-charge decision (G-24) | Dina Karlsson, seed NCR missing |

### 6.1 Shortest ordered path to a clickable demo of the owner's anchor stories

The path is the minimum chain, ordered. Each step names the slices and the wave from section 3.

| Step | Gives | Slices (wave) |
| --- | --- | --- |
| 1 | Foundations: hot-spot fixes, migration lane, catalogue, small platform slices, merged open PRs | P-HOT, P-MIG, P-CAT, P-MG, P-CAL, P-KEY, #122, #123, #134 (wave 0) |
| 2 | Visitor can enter and see a dashboard (DS-1) | P-WEB2, M01-1a, P-GRT, M09-1, M09-2 (wave 1), M01-2a, M09-3a (2), M01-3b, M09-4a (3), M09-5b (4) |
| 3 | The stamped review chain (DS-2), the long pole | M02-1, P-NUM, P-ENG2, P-DOC1, P-NTF1, M03-1 (1), M02-2a, M02-3a, M02-4a, M03-2, P-DOC2 (2), M02-5a, M02-6a, M02-8a, M03-3a (3), M02-11b, M02-12b, M03-4a, M03-5a, M03-6b (4) |
| 4 | Client oversight (DS-3): progress, countdown, blockers, owner approvals | M04-1, M05-1a, P-CON (1), M04-2a, M05-2a, M13-1a (2), M04-3a, M04-4a (3), M04-5a, M04-6b, M05-4b, M13-2a (4), M13-3a, M13-4a (5), M13-5a, M13-6b (6) |
| 5 | Approved-sample gallery (DS-4), after M02-6a | M16-1a (4), M16-2a (5), M16-3a, M16-5b, M16-6 (6) |
| 6 | Device attendance (DS-5) | M11-4a (2), M10-1 (open PR), M10-2a (3), M10-3a (4), M10-5a, M10-6b (5), M06-6a (5) and M06-8b (6) for the daily report |
| 7 | Meetings, actions, blockers (DS-6) | M06-2a (2), M06-3a (3), M06-4a (4), M06-5b (5), with the blockers of step 4 |
| 8 | Acceptance run: every persona opens its dashboard, L-039 end to end, a scripted pass of every story | M01-4a (3), M01-5 (6) |

What the later waves add to the owner-named stories: DS-7 to DS-12 follow once step 4 is on main (M13, M12, M11, M14, M15, M17), then DS-13 to DS-15 (assistant, hints, chat). The cheapest cuts if the demo date is fixed are the ones in `docs/product/r1-scope-signoff.md` §6, in the order given there.

Estimated critical path: six waves for the anchor stories, with the longest serial chain through M02 (M02-1, M02-2a, M02-4a, M02-5a, M02-6a, M02-12b) plus M03-3a to M03-5a beside it. To shorten it, run M02-2a, M02-3a and M02-4a together (design 02 builds DC-3 against fakes) and M13-2a against the signature fake. This is UNVERIFIED until the first two M02 slices show how much code they share.

## 7. Risks and open questions

Citations are file and section. A slice that touches one of these waits for the leader's answer, or builds against the stated default.

1. **No design for the minimal contract header (P-CON).** `docs/design/04-quality.md` §8 "after the contracts slice", `docs/design/04-hse-incidents.md` §11 (S5) and `docs/design/tender.md` §12 (T-7) all assume a `contract` header, `contract_party` and `Contracts.forParticipant`. ADR-0005 Amendment 4 defines the tables, spec 05 puts the commercial core in R2, and no file in `docs/design/` owns the R1 slice. Variations (M13), NCR costs, incident costs, handover TOC and the tender award all block on it. Proposed default: a one-page design and the slice P-CON in wave 0 and 1. The seed (`05-money-and-permits.yaml`) also holds payment applications, which are R2 (spec 05), so the seed loads contracts and variations only, and the payments stay unloaded until R2 (UNVERIFIED which seed rows an R1 build can load).
2. **Record grants are not on main.** `record_party_grant` and its functions appear only in ADR-0005 (Amendment 2). Designs 02, 03, 04 and the staff documents design call them "built by the tenancy core". Nothing under `apps/api/src` or `drizzle/` defines them. P-GRT is the slice, and it blocks almost every GRT module.
3. **U-49a has no design.** `docs/product/r1-coverage.md` lists NO_SPEC. Design 02 holds only the stamp check `STAMP_NOT_CONFIGURED` (§2.4.4). M02-10a waits for a short design (`docs/product/gap-analysis-L041.md` §5.5 has proposed lines).
4. **Stamp and transmittal conflicts with the sign-off row.** `docs/design/02-document-control.md` §1.2 says a consultant review stamp is not in R1, and §2.8 builds a transmittal "from a list in one action" while the sign-off row (U-43) says "created automatically". The owner's anchor story is the stamped chain (U-47, U-60). Decide before M02-6a and M02-8a start. Proposed default: the main contractor's forwarding stamp is the only R1 stamp, and the transmittal is created automatically at each hand-off by the engine hook, with the from-list builder as the manual path.
5. **No design for the combined calendar (U-44), the delivery log (U-51) or the baseline activity seed (U-52).** `docs/product/r1-coverage.md` NO_SPEC and NO_DEMO rows. M06-5b ships the meetings half only. U-51 is not planned in any slice because `docs/design/03-meetings-and-daily-logs.md` §1.2 says "R1 has no delivery lines" (conflict with the sign-off row).
6. **Authority inspections have two owners.** The quality design S4 (`04-quality.md` §8) and design `authority-approvals-and-inspections.md` §12 (AA-4) both create `authority_inspections`. Assign it to M12 only and strike it from M07-3a, or the two slices collide on the table and the same migration.
7. **No web design for document control, tender and several modules.** `docs/design/02-document-control.md` §8 says web slices "are planned in the web design", and no such file exists. The tender and variations designs list no screens either (UNVERIFIED for variations §11). M02-11b, M02-12b, M02-13b and M14-5b are therefore briefed from the API sections and the demo stories. The leader should expect UX gaps and plan a design review per web slice (`ui-consistency` skills).
8. **Seed file names clash.** `docs/design/demo-seed/README.md` gives slot 06 to `06-provisional-organisation.yaml`, while `tender.md` §11 proposes `06-tender.yaml` and `material-samples.md` §10 proposes `06-material-samples.yaml`. Renumber the seed files per module in P-HOT, and update `scripts/check_demo_seed.py` and the schema with them. Files 06 to 10 are also `provisional_` and their field names may change when the module lands.
9. **AI shared tables have no owner yet.** `project-assistant.md` §12 AS-0 depends on "slice S1 of Amendment 1" (ADR-0008) and `ai-review-hints.md` §12.2 AIH-1 repeats the settings tables. Both create `ai_feature_settings` style tables. Assign one slice (M19-1a) and make M20-1a consume them.
10. **Chat needs an ADR-0005 amendment and a new table class.** `docs/decisions/0020-in-app-chat.md` Implementation plan: slices 1 and 2 wait for the amendment (class MBR, `app.user_id`). Owner question j (who may message whom) is answered by L-055: only a consultant may start a chat with the client side, and the client side may message anyone. Ship record threads first and direct chat later (`docs/product/r1-scope-signoff.md` §6). M21 stays in wave 3 only if the amendment is accepted by then.
11. **G-24 and U-65 conflicts.** `04-quality.md` §3.3 and §8 say `cost_state` is "always `not_assessed` until S5b", while G-24 wants a decision or estimate in R1. The sign-off row for U-65 says "without money", while `variations-and-deviations.md` §1.3 builds main-contract CON amounts in R1. PR #139 is open to settle both (UNVERIFIED).
12. **The `documents` module is not defined.** `02-document-control.md` §8 prerequisites and §6 (attachment links) name a "documents module with `document_versions`", and `material-samples.md` §11 names "the documents module". The code has an attachments module only. Treat "documents port" as the attachments siblings of #123 plus the renditions of P-DOC2 (UNVERIFIED).
13. **Roster overlap.** M11-4a is the author's carve-out so attendance can start before SD-2 and SD-4 are done. `06-site-attendance.md` §2.7 says `deployment` is `project_person` of the staff design (T-4). Confirm with the staff-documents design owner that a roster-only slice is acceptable, or accept that M10-2a waits for SD-4 and the key port.
14. **Platform capacity and merge load.** Platform slices (P-ENG2, P-NTF1, P-DOC1, P-GRT, P-CON) feed 80% of the module slices. If one slips, waves 3 and 4 starve. The leader should staff the platform slices with the strongest workers and review them first. Cloud sessions cap at about 8 (`docs/HANDOVER.md`), so waves of 20 need in-process workers for the rest, which merge through the leader branch one at a time.
15. **Unconfirmed sizes and counts.** Every size and the 20-slice wave counts are estimates. The first completed slice of each module recalibrates its siblings.
