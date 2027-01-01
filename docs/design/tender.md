# Design: Project stages and the tender stage (R1)

- **Status:** Draft for the leader's review
- **Implements:** ledger L-049 (the tender stage), L-045 (the main contractor tenders its subcontracts and the owner may tender the MEP package separately), L-038 to L-040 (party model, money visibility), L-042 (scope ends at handover)
- **Reads with:** `docs/design/02-document-control.md` (PR #69, baseline sets in section 2.13), `docs/design/04-quality.md` (format), `docs/api/conventions.md` (PR #81), `docs/product/PARTIES.md` and ADR-0005 Amendment 4 (PR #62), ADR-0012 (key-management port), ADR-0013 (outbox), ADR-0014 (PR #43, workflow engine), ADR-0015 (PR #59, planner), ADR-0017 (PR #60, document jobs), spec 05 (commercial) and spec 02 (document control)
- **Binding rulings:** R1 to R9 of the leader brief (camelCase JSON and snake_case columns, `row_version` in `If-Match`, 409 only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`, 404 and `REFERENCE_INVALID`, project routes, one idempotency store, CON-derived data is CON, shared pieces only, one class per table)

This is a technical design, not a spec. It decides how the project stage model and the tender stage are built. It changes no spec, ADR or catalogue. Every change it needs is listed in section 13 as a request.

**Subcontract tenders have no bidder logins (L-061, RULINGS sections 14 and 18; amended 2026-12-23).** Subcontractors and suppliers have no user. This section prevails over the text below. It applies to tenders of kind `subcontract` only. The bidders of `main_contract` and `mep_contract` tenders are possible main contractors, and keep the limited tender login.

- Nobody invited has a user, an invitation login, a notification or a calendar feed. Nothing is sent to them by the platform, and the database never sets a `pm_bidder` principal for a `subcontract` tender.
- The invitation names a record-only organisation. The main contractor's runner sends the package, and takes questions and answers, outside the app.
- The runner enters each bid received, also after the deadline and until the opening if it arrived on time (section 4.5). Until the opening a bid is shown only as received, also to the person who typed it. A correction is a new version.
- An award creates no user and no administrator. The winner is appointed as a `record_only` participant.

The owner's words (L-049): "tender is basically the second stage in any project. First is the client assigning a consultant, then the project goes into design stage. After design stage, it goes into tender stage. After tender stage, it goes into contractors and everything. The tender drawings, which are from the consultant, will be uploaded from that time. Usually at tender, the consultant starts giving the drawings and everything to many contractors, they start quoting, then they do comparison, and then they finally award the project to a main contractor, and then the rest follows."

## 0. Decisions in one page

| # | Decision | Why |
| --- | --- | --- |
| D1 | The project has one **stage**: `appointment`, `design`, `tender`, `award`, `construction`, `handover`. It is a column on `projects` with an append-only transition log. A stage allows or blocks whole families of records through a generated **stage gate matrix** that the policy service reads (condition A10). A missing matrix entry refuses startup | The owner's order of events. "No site records before award" must be enforced in one place, not remembered by each module |
| D2 | The tender module `tendering` owns **tenders**, one engine for three kinds: `main_contract`, `mep_contract` (owner tenders MEP directly, L-045) and `subcontract` (a main contractor tenders, contract-scoped) | One engine (R8). The spec 05 R2 RFQ engine becomes a later consumer (section 13) |
| D3 | Drawings, specifications and the BOQ are **not stored again**. The package refers to document-control revisions that carry the suitability code `IFT` (issued for tender). Issuing freezes a `baseline_sets` row of kind `tender` through the document-control port. No second register | PR #69 section 2.13.1 already models the tender baseline set |
| D4 | Bidders are **not participants**. A bidder of a `main_contract` or `mep_contract` tender is an invited guest organisation with a **tender-scoped principal** (an invited subcontractor has no principal, L-061). Its requests run as a separate database role, `pm_bidder`, which has no grant on any project table. It can read only the tender tables (class `TND`, new) | A bidder must never read project-visible (WSH) rows such as the drawing register or contract headers. A missing grant is stronger than a policy that filters |
| D5 | A tender is reached by a **tender membership**, `tender_party`, like `contract_party`. Host-side roles: `employer`, `runner`, `pmc`, `pqs`, `evaluator`. Bid prices are class CON with **scope = tender**, readable only by the commercial roles (`employer`, `runner`, `pmc`, `pqs`). A subcontract tender has only the main contractor's participants, so the consultant and the client never see its prices (L-039) | L-039 and L-049 |
| D6 | **Sealed bids by encryption, not only by policy.** Bid content is encrypted in the application with a per-bid data key wrapped under a per-tender key from the key-management port. Only the opening procedure can unwrap it, only after the deadline and after a quorum of two distinct people confirm. Before opening **no row of bid content exists**: the bid is one ciphertext. Opening decrypts it and writes the rows. Host roles have no column grant on the ciphertext | Nobody, including the host's administrators, can read a bid early through the application or through SQL as `pm_app`. Residual risk: section 4.6 |
| D7 | Clarifications are two tables. A **question** is visible to the asker and the runner. A **published Q&A** is visible to every bidder and carries no link to the asker | Federal Law 11/2023 Art. 20(3) and Abu Dhabi Standards 10.15 A2 (section 3) |
| D8 | Addenda are numbered issues of the package. Each is acknowledged by each bidder. A bid cannot be submitted against an old issue | Federal Art. 19(3) and 21, Abu Dhabi 10.15 A3 |
| D9 | Evaluation is staged: technical, then commercial. `envelope_mode` is `single` or `two_envelope`. With `two_envelope`, the commercial envelope of a bidder that fails the technical stage is **never opened** | Abu Dhabi 10.17 and 10.18. A client profile can make `two_envelope` the default |
| D10 | Award is the ADR-0014 template `tendering.award`. Executing it, in the approver's own transaction, appoints the winner as a participant, creates the contract header (WSH, no amounts), the contract parties, the contract value and the awarded BOQ lines (CON), binds the frozen tender baseline sets to the contract, closes the other bidders and advances the stage | One transaction, no system actor, no half-awarded state |
| D11 | Late bids are refused. In a `subcontract` tender a bid received on time but typed late is not a late bid (section 4.5). Bid validity, bid bond percentage and bond validity are per-tender settings with no built-in constant | Abu Dhabi 10.15 A6. The research found no single private-sector value (section 3) |

## 1. Scope

### 1.1 In R1

- The stage model and its gate (section 2).
- Tenders of the three kinds, the package, invitations, a pre-bid meeting record, clarifications, addenda with acknowledgement, bid submission, sealed bids and the opening record, bid bond metadata, technical and commercial comparison with normalisation, the recommendation, the owner's approval, award and the outcome notices (sections 4 to 9).
- A bidder portal limited to one tender (`/v1/me/tender-invitations` and the tender routes), for `main_contract` and `mep_contract` tenders.
- For `subcontract` tenders, the runner's entry of the bids received (sections 4.5 and 7.1).

### 1.2 Deferred or owned elsewhere

| Item | Owner | When |
| --- | --- | --- |
| Contractor-side tender pursuit (bid/no-bid, rate build-up, markup, win and loss) | Spec 05 §5.1 (the contractor's own `tender`) | R2. It is renamed `bid_pursuit` (section 13) so the word "tender" means one thing |
| Purchase RFQs and supplier quotations | Spec 05 §5.2, spec 06 | R2 and R3. They may reuse this engine as new kinds |
| Contract sum, priced BOQ items, IPC valuation | Spec 05 `boq` and `contracts` | R2. R1 hands over a contract value row and the awarded priced lines |
| Nominated subcontractor tenders run by the client | Owner question m | Not R1. Until the owner answers, nominated subcontract prices stay hidden from the client (HANDOVER question m) |
| Bid bond register with expiry alerts | Spec 05 BP-14.1.1a | R2. R1 stores the bond metadata of each bid |
| Public read-out of prices at opening | Government clients | Not R1. Open question Q-T3 |
| Electronic bid submission by email or paper | none | Out of scope for `main_contract` and `mep_contract` tenders: a bidder submits through the platform. For `subcontract` tenders the runner enters what arrived |

### 1.3 Non-goals

- No auction, no reverse auction, no automatic award. Software computes and ranks. A human recommends and the owner approves.
- No unit sales and no post-handover phase (L-042, L-049). The last stage is `handover`.

## 2. Project stages

### 2.1 The stage model

| Stage | Starts when | Ends when | Who moves it |
| --- | --- | --- | --- |
| `appointment` | The project is created by the host | A lead consultant participant is active (the client has assigned the consultant) | Platform. Guard G1 |
| `design` | G1 | The first `main_contract` or `mep_contract` tender is **issued** | The tendering module, through the `ProjectStages` port. Guard G2 |
| `tender` | G2 | A main-contract tender is **awarded** | Tendering, in the award transaction. Guard G3 |
| `award` | G3 | The commencement of the works is recorded on the main contract (the Engineer's commencement notice, spec 05) | Contracts module, through the port. Guard G4 |
| `construction` | G4 | The handover dossier is opened because the works are substantially complete (spec 04) | Handover module. Guard G5 |
| `handover` | G5 | The taking-over certificate is issued and the project is closed | Handover module |

Guards:

- **G1.** At least one participant of type `lead_consultant` in state `active`.
- **G2.** A tender of kind `main_contract` **or** `mep_contract` has an `issued` status with a frozen baseline set of kind `tender`. A `design` project may also hold **drafts** of tenders. **MEP-first:** an owner who tenders the MEP package before the main contract moves the project to `tender` on the first issue of either kind. Issuing the main-contract tender afterwards changes nothing (the project is already in `tender`).
- **G3.** The award instance of a **`main_contract`** tender closed `approved` and the award transaction committed. **An awarded `mep_contract` tender does not satisfy G3**: if the MEP package is awarded first, the project stays in `tender` until the main contract is awarded, and the MEP contractor is a participant from its award on.
- **G4.** `contracts.commencement_date` is set on the main contract (a spec 05 request).
- **G5.** Defined by spec 04. This design only needs the stage to exist.

**Opening move.** A project that joins when work is already under way goes from `appointment` straight to its stage, once, as its first transition, with a reason and an audit event, by whoever may advance stages. Nothing returns to `appointment`, so the database allows it only as the first move.

**Opening after G1.** A project that joins under way must not get stuck because its consultant accepted first. The opening move is also allowed from `design` when the only history row is the G1 move itself (`guard_met`, `appointment` to `design`, evidence of kind `participant`). It goes forward only, once, with a reason. The database guard holds the same rule.

**Consultant host (L-043).** The developer side, meaning the types `developer` and `pmc` and not the cost consultant, opens and marks early works. The policy holds that limit: the `project_stage` row of spec 01 section 3.4.1 and the narrowing of section 3.7. Where the host is the lead consultant and no developer on the project has a login, the host's lead consultant does both. All of these must hold, read in the same transaction as the write:

1. The project's host participant (`participant.is_host`, at most one per project, set when the project is created and never changed) has the type `lead_consultant` and is `active`.
2. The caller acts for that participant's organisation, as `lead_consultant`, with the role `lead_consultant_design_manager`.
3. No participant of type `developer` or `pmc` on the project has `access_mode = 'user'` and a status other than `removed`. A cost consultant does not count: it cannot open a stage, so counting it would lock the project. Both types always have a login today, so any appointment of one that is not removed counts, invited included.

No other consultant may, and a project without a host mark gives no consultant anything. `reopen` is unchanged.

**Employer without a login (decided by the leader, 2027-01-01; not built).** Because the buyer may be a consultant (L-084), an owner tender must be possible when the developer does not sign in: where the project's host is the active lead consultant and no developer on the project has a login, the employer may be an active record-only developer and the host consultant is the runner, and in no other case. It cannot be built yet: the party model gives every developer a login (`participants_access_mode_by_type`). Slice L61-RECORD (records of parties without a login) allows a record-only developer and adds this rule to the employer check of the service and of `tenders_check_runner()`.

An MEP consultant host gets nothing here. The permission is held by every lead consultant design manager, so `GET .../stage` also returns `mayOpen` and `mayMarkEarlyWorks`: what this caller's command would change now, from the same function the commands use.

**The host mark.** `participant.is_host` is false by default, allowed only on `developer`, `pmc`, `lead_consultant` and `mep_consultant`, at most once per project, and never changed after the insert, for any role.

**Open.** Nothing sets the mark yet. The project creation slice sets it, and checks that the host's organisation is the installation's own company. Until then the consultant rule grants nothing. A route that adds a participant must never accept `is_host`: only project creation sets it.

A project can go **back** one step only through `POST .../stage/reopen` with a reason, a permission and an audit entry:

- `tender` to `design`, only when **no `main_contract` or `mep_contract` tender is `awarded`** and no tender is `issued` (the owner cancels the open tenders and the consultant revises the design).
- `award` to `tender`, never. An awarded contract is ended by the contract's own process, not by the stage.

An owner who tenders the MEP package after the main contractor started does so while the project is in `construction`: the `mep_contract` kind is allowed from `design` to `construction`, so stage `tender` is the **main** tender's stage and a later MEP tender does not move the project backwards. A project in a later stage never moves to an earlier one because of a new tender.

Tables:

- **`projects.stage`** (text, CHECK in the six values, default `appointment`). `projects` already carries `row_version`. A stage change is an `UPDATE` through the port only. Inserting the transition row is what moves the column: a trigger applies it, and another refuses any other change of the column.
- **`project_early_works`** (class WSH, insert-only): one row per project, with the evidence, who and when. See section 2.3.
- **`project_stage_transitions`** (class WSH, insert-only): `from_stage`, `to_stage`, `reason_code` (`guard_met`, `reopened`, `opening`), `reason` (text, required for `reopened` and `opening`), `evidence_ref` (`{kind, id}`, for example the tender and award instance), `changed_by`, `changed_at`. A trigger refuses UPDATE and DELETE. It feeds the owner's timeline (L-045: progress against the handover date).

### 2.2 How the stage gates records (condition A10)

The policy service gets one more ABAC condition, **A10 "stage allows"**. Each catalogue resource has an `allowedStages` list in the generated policy data, a sibling of the generated ceiling data (HANDOVER: "policy evaluates ceilings by party class from generated data"). A request on a project resource is refused when `projects.stage` is not in the list for that resource and action. It fails closed:

- A resource without an `allowedStages` entry makes **startup fail** (the same check that refuses a route without a permission).
- A refusal is `422 STAGE_GATE_CLOSED`. The body names the resource and the current stage. It is not `403`, because the caller has the permission and the project's state is what blocks the action (R3).
- **Reads are never gated by stage.** A record that exists stays readable when the stage moves on. The matrix gates `create`, `edit`, `submit`, `issue` and the other writes.
- The check is in the application, not in row level security: a stage change would otherwise need a session variable for every request, and the rows themselves stay valid and readable. A contract test enumerates every route and asserts that its resource has an entry. A second test asserts the matrix rows of section 2.3.

### 2.3 The matrix (record families by stage)

`W` = writes allowed, `-` = writes blocked (reads still work). The resources named are the catalogue resources of the owning spec.

| Record family | appointment | design | tender | award | construction | handover |
| --- | --- | --- | --- | --- | --- | --- |
| Project set-up, participants, invitations (spec 01) | W | W | W | W | W | W |
| Design drawings and specifications, WIP and shared (spec 02) | - | W | W (revisions for addenda) | W (as-issued sets) | W | W (as-built) |
| Authority approvals, design stage (spec 02 §2.13.4) | W | W | W | W | W | W |
| Tender package, invitations, clarifications, addenda, bids (this design) | - | W (draft only) | W | W (`mep_contract` and `subcontract` kinds) | W (same) | - |
| Contract header and contract parties (spec 05) | - | - | - | W | W | W |
| Contractor submittals and RFIs (spec 02) | - | - | - | W (mobilisation, material and shop submittals) | W | W |
| Baseline programme (spec 03) | - | - | - | W | W | - |
| Site records: daily log, inspection requests, deliveries, NCRs, snags (specs 03, 04, 06) | - | - | - | - | W | W |
| Variations, deviations, EOT records (spec 05) | - | - | - | - | W | W |
| IPC and subcontractor payments (spec 05, R2) | - | - | - | - | W | W |
| Handover dossier (spec 04): built during construction, so that guard G5 can be met | - | - | - | - | W | W |
| Safety and people on site: incidents, HSE observations, permits to work, toolbox talks, heat and midday records, weather, lifting plans, attendance, timesheets | W | W | W | W | W | W |
| Meeting actions; consultant fee payments | W | W | W | W | W | W |

**Safety and people records are never refused because of a stage.** An accident does not wait for one.

**Early works.** Piling and shoring usually start while the main contract is still in tender. A project may carry an early-works mark (who, when, the evidence; append-only and audited). With it, site records, variations, payments, contracts, submittals and the baseline programme are writable from `design` on. Without it the matrix above stands.

Two rules sit on the matrix: without the early-works mark no site record exists before `construction`, and a tender record cannot be created in `construction` unless its kind is `mep_contract` or `subcontract`. The `StageGate` test of section 10 proves both.

## 3. UAE practice and sources

Every claim is **VERIFIED official** (the text was read), **INDUSTRY source** or **UNVERIFIED** (do not rely on it). The research is in the session notes of the worker. The design uses it only where listed.

| Claim | Source | Status | Used in |
| --- | --- | --- | --- |
| The federal Procurement System must ensure privacy, confidentiality, security and safety of procedures (Art. 8(3)) | [Federal Law 11/2023](https://www.mof.gov.ae/wp-content/uploads/2024/01/Federal-Law-No.-11-of-2023-on-Procurements-in-the-Federal-Government.pdf) | VERIFIED official | D6 |
| Clarifications and amendments extend the deadline when needed (Art. 19(3)). All competing suppliers are told of inquiries and answers without the source (Art. 20(3)). A pre-bid meeting on request, with notes made available to all (Art. 20(4)). No bid may be opened after a cancellation decision (Art. 21(1)) | Federal Law 11/2023 (same URL) | VERIFIED official: the author re-read the English text of Arts. 8(3), 19(3), 20(3) and (4), 21(1), 22(4) and (5), 27, 29 and 38 on 2026-12-07 | D7, D8, section 4.7 |
| Evaluation only on the criteria, mechanism and weights announced in the tender (Art. 22(4)-(5)). All bidders are notified of the award (Art. 27(1)). An unsuccessful supplier may ask for the reasons (Art. 29). Grievance: 5 working days against a pre-award decision and 5 days against the award decision itself (Art. 38(1)) | Federal Law 11/2023 | VERIFIED official (re-read by the author, as above) | section 4.8, 4.9, D9 |
| The reasons for failure must be answered within **10 business days** ([Cabinet Resolution 122/2024](https://www.mof.gov.ae/wp-content/uploads/2024/12/MoF-English-Procurement-Bylaws-11.12.2024.pdf) Art. 33(1)) | Cabinet Resolution 122/2024 | Reported by the research worker from the text. **UNVERIFIED by the author** (not re-read). Law Art. 29 says only "within the period set out in the Executive Regulations" | section 8.3 |
| Public opening "by the Committee, using traditional or electronic means" on the stated date and time (Art. 32(a)). The opening records serial numbers, checks documents and bonds, lists bids and totals, highlights unpriced items and reservations (Art. 32(c)) | [Dubai Law 12/2020](https://dlp.dubai.gov.ae/Legislation%20Reference/2020/Law%20No.%20(12)%20of%202020%20Concerning%20Contracts%20and%20Warehouse%20Management%20in%20the%20Government%20of%20Dubai.html) | VERIFIED official | section 4.6, opening record |
| Bid validity set in the documents, extendable by up to 60 days (Art. 30). Bid bond not above 2 percent of the estimated value, valid for the validity plus 30 days (Art. 31). Tenders committee with quorum and signed minutes (Art. 19). Late bids only by a reasoned committee decision | Dubai Law 12/2020 | VERIFIED official (the article number of the late-bid rule is UNVERIFIED) | D11, section 4.4 |
| Bids are time-stamped in the Procurement Gate and late bids are not accepted. Opening is electronic and disclosed only to the Tendering Committee. Technical evaluation and report, then commercial evaluation of technically qualified suppliers. Unsuccessful suppliers are notified | [Abu Dhabi Procurement Standards V1.0](https://www.ku.ac.ae/wp-content/uploads/2025/01/Abu-Dhabi-Procurement-Standards.pdf) 10.15 to 10.18 and 10.24 | VERIFIED text, read on a university mirror, not a government host | D9, D11, `opening_mode` |
| A federal public bid opening, a federal bid bond percentage, a two-envelope rule, a standstill period, a formal debrief and a record retention period in any of the three jurisdictions | none found | UNVERIFIED | Configurable, never a constant. Questions Q-T2 and Q-T3 |
| How the government portals seal electronic bids | none found | UNVERIFIED | D6 is our own design from the legal requirements above |
| Contract formed by the Letter of Tender plus the Letter of Acceptance. The 2017 order of precedence is Contract Agreement, Letter of Acceptance, Letter of Tender, Contract Data, Special Provisions, General Conditions. "Appendix to Tender" became "Contract Data" | Taylor Wessing, CMS, Norton Rose Fulbright and an ADB training deck (secondary) | **INDUSTRY source.** Check against the FIDIC text before encoding | section 4.9 (tender documents become the baseline) |
| Pre-bid meetings and site visits are common, sometimes mandatory | Public analogue verified above. Private practice not sourced | Public VERIFIED, private UNVERIFIED | `tender_meetings` |
| Bid validity "typically 90 days" | not supported. One source says 270 to 365 days in the Middle East, one Dubai notice used 150 | The 90 days is UNVERIFIED | `bid_validity_days` is a required setting with no default |
| Invitation to selected bidders, BOQ-priced comparison, normalisation of qualifications, the consultant running the tender, the QS preparing the BOQ and the tender report, the owner approving the award | no source | UNVERIFIED industry practice (design assumptions, confirm with the owner and a UAE QS) | whole design |

**Consequences for the design.**

- `opening_mode` is `committee_only` (Abu Dhabi and private practice) or `public_readout` (Dubai government style). R1 builds `committee_only`. `public_readout` is Q-T3, because it reads prices to bidders and the leader's ruling says bidders never see each other's bids.
- A client profile sets the grievance window, the reasons-on-request period, the bond cap and the retention period. R1 stores them as tender settings and enforces none of them by law.
- Late bids are refused. A later release can add a reasoned committee decision. For `subcontract` tenders, section 4.5 says how a bid received late is recorded.

## 4. Data model

### 4.1 Conventions

- **Code layout.** One NestJS module `tendering` in `apps/api/src/modules/tendering/`, with sub-modules `tenders`, `package`, `invitations`, `clarifications`, `addenda`, `bids`, `sealing`, `opening`, `evaluation`, `award` and `stages`. Each follows Standards §2 (transport, application, domain, infrastructure). Domain code is pure: state guards, normalisation arithmetic, ranking, the deadline rule. Other modules reach it only through its ports and events (ADR-0004). Schema files live in `apps/api/src/platform/database/schema/tendering/`.
- **Tables** are plural `snake_case`. Ids are `uuid`. Enums are `text` with `CHECK`. Timestamps are `timestamptz` (UTC). Money is `<name>_minor bigint` plus `currency char(3)` (glossary C-33), and appears **only** in CON tables.
- **Common envelope** on every table: `id`, `tenant_id`, `project_id`, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version`. Foreign keys are composite and start with `tenant_id`. `ENABLE` and `FORCE ROW LEVEL SECURITY` on every table. Update is `UPDATE ... SET row_version = row_version + 1 WHERE id = $1 AND row_version = $2`, and a zero-row result is `409 STALE_VERSION`. On the wire the client sends `If-Match` and reads `rowVersion` and `ETag` (R2).
- **Free text** is `body` plus `lang`, or `title_en` and `title_ar` with at least one non-blank. Free text on a non-CON row calls the platform money guard **`MoneyGuard.check(field, text)`** (API conventions §7.8, the blocker design PR #79) and returns `422 MONEY_IN_TEXT`.
- **Numbers** come from `NumberingService.allocateNumber(tx, {recordType, projectId, context})` (R8), allocated at issue and never reused. Registered patterns: `tender` `TND-{PROJ}-{SEQ:3}`, `tender_addendum` `ADD-{TND}-{SEQ:2}`, `tender_published_qa` `QA-{TND}-{SEQ:3}`. **Bids are not registered with `NumberingService`**: `bids.ref` is derived inside `seal_bid_envelope` from `serial_no` (section 4.4), so it is allocated by **serial of receipt** under the tender lock and never by company name. `{TND}` is the tender reference, which is not a secret.
- **No money in a WSH, TEN or TND row** (R7). The fitness test of Amendment 4 fails the build if one appears. The estimate, bonds, prices, adjustments and the award sum are CON.

### 4.2 Access model: roles, the tender membership and the new class

**Three request identities.**

| Identity | Database role | Sets | Reads |
| --- | --- | --- | --- |
| Host-side participant (client, PMC, PQS, consultant, or, for a subcontract tender, the main contractor) | `pm_app` | `app.tenant_id`, `app.project_id`, `app.party_org_id`, `app.participant_id` (ADR-0005 Amendments 2 and 4) | Per class, as today |
| Invited bidder | **`pm_bidder`** (new) | `app.tenant_id`, `app.project_id`, `app.tender_id`, `app.party_org_id` (the bidder organisation), `app.principal_kind = 'bidder'` | Only the tables below, only its own tender and organisation |
| Awarded winner | `pm_app` | As a participant from the award transaction on | Normal participant access, plus its own bid |

A `subcontract` tender has no invited-bidder identity: the resolver refuses its kind, so every bidder request on it answers `404 NOT_FOUND`.

The resolver sets `app.tender_id` for a bidder only after it finds an **active** `tender_invitations` row for the caller's organisation and the tender in the path. A request header or body value is never trusted, the same trust model as `app.project_id`.

**Why a separate role.** A WSH table is "visible within the project". A bidder inside the project would read the drawing register, the contract headers and every other project-visible row. A policy that filters bidders out has to be added to every table, and one missed table is a leak. The role `pm_bidder` has `GRANT SELECT` only on the tender tables in section 4.3 and nothing else. A fitness test runs as `pm_bidder` against **every table in the registry** and asserts zero rows or a permission error, so a new project table cannot reach a bidder by accident.

**Why not a participant with `access_mode`.** The party model already lets a participant be record-only (`access_mode = 'record_only'`, PR #62). It does not help here. A participant of any mode is a member of the project, so every WSH row (the drawing register, contract headers, site status) is readable by it by definition (L-039: site status is project-visible). Narrowing a participant to tender data would need a filter on every project table, and one missed table is a leak. A bidder is also not yet a party to anything: it may lose, and then it must leave no trace in the project's membership, dashboards, org chart or participant lists. A separate role, whose grants are the whole list of tables it can reach, is the only control that fails safe.

**How the bidder principal is resolved (pooler-safe).**

- **User and session read path.** A bidder user is a `users` row in the host tenant that belongs to an `organisations` row (L-043, A-2). The session holds `identityId`, `activeTenantId` and that tenant's `userId` (ADR-0005 Amendment 1, ADR-0011). Sign-in and the session read are the ordinary ones. The tender picker `/v1/me/tender-invitations` calls the registered `SECURITY DEFINER` function `tenders_for_user()`, which reads the tenant from the transaction setting `app.tenant_id` (never from an argument), the user from the session, and returns only invitation ids, tender ids, project ids and titles for active invitations of the user's organisation. It is a new entry in the fitness registry's list of definer functions (pinned `search_path`, `EXECUTE` revoked from `PUBLIC`, mutation tests), as ADR-0016 search is.
- **Context before the resolver (N1).** The request context sets `app.tenant_id` and `app.party_org_id` **from the session**, once, in the API core, before any resolver runs (the rule that `app.*` settings are set once by the API core). The resolver reads them and never receives them from a header, a body or an argument.
- **The resolver** (`resolveBidderPrincipal`) is also a registered `SECURITY DEFINER` function. It reads the tenant from the transaction setting, takes the tender id from the path, and checks for an active `tender_invitations` row for the caller's organisation. Only if it finds one does the request open its transaction with `SET LOCAL ROLE pm_bidder` and set `app.project_id`, `app.tender_id`, `app.party_org_id` and `app.principal_kind` with `set_config(name, value, true)`. `SET LOCAL ROLE` and `set_config(..., true)` end with the transaction, so a transaction-pooled connection (the Neon pooler, HANDOVER) never carries the role to another request. A request that fails the check never leaves `pm_app` and gets `404 NOT_FOUND`.
- **Outcome mode (F2).** The resolver has a second mode, used only by `GET .../outcome` and by the tender list. When the caller's organisation has a **closed** invitation and a `tender_outcome_notices` row for it, the resolver sets `app.principal_kind = 'bidder_outcome'` (not `'bidder'`) and the same `SET LOCAL ROLE pm_bidder`. Every `pm_bidder` policy requires `principal_kind = 'bidder'` **and** an active invitation, **except** the policy on `tender_outcome_notices`, which accepts either kind and the caller's own organisation. An outcome principal therefore reads that one table and nothing else, and the policy service's `bidder` ceiling for it is `tender_invitation:view` only. A closed invitation in any other mode returns `404 NOT_FOUND`.
- **How `tenders_for_user()` lists closed tenders.** It returns one row per invitation of the user's organisation: `invitationId`, `tenderId`, `projectId`, `title` and a `state` of `active` or `closed`. For a closed one it also returns the outcome label (`awarded` or `not_successful`) and nothing else (no bid, no names, no amounts). The tender picker shows closed tenders in a separate "Outcomes" list that links only to the outcome notice. The demo covers it (section 11).
- **Onboarding** (the tenant onboarding design; not for `subcontract` tenders, whose invited companies are `record_only`): a new invitation kind `tender_guest`, and a new organisation `access_mode = 'tender_guest'`, are set when the runner invites an organisation that has no standing in the tenant. They mean "may sign in and see only its own tender invitations". At award the winner's organisation moves from `tender_guest` to a participant appointment (section 4.9). For the losers, `tender_guest` stays and the invitation closes, so they keep only their outcome notice.
- **Own rows only.** A bidder reads only its **own** `organisations` row and the `users` rows of its own organisation. It reads no other organisation or user row of the tenant (a `pm_bidder` policy on both, `org_id = app.party_org_id`), so the host's directory is never exposed.
- **Policy ceiling.** The policy service evaluates the principal kind `bidder` against the party class **`bidder`**, whose ceiling is exactly: `tender_package:view`, `tender_invitation:view` and `edit`, `tender_clarification:view` and `create`, `tender_addendum:view` and `edit`, `tender_bid:create`, `edit`, `submit` and `withdraw` (section 13.3). Every other resource is refused for this principal with `403 FORBIDDEN`, as a second wall behind the missing grants.

**Class `TND` (tender-scoped), new.** One more class beside TEN, WSH, GRT, PRV and CON (request RQ-1, an ADR-0005 amendment).

- Every `TND` table has `tender_id NOT NULL`.
- **Policies are role-scoped (`TO pm_app`, `TO pm_bidder`), so a role evaluates exactly one predicate. There is no `OR`.**
- The `pm_app` policies: a **permissive** policy `tenant_project_scope TO pm_app` (tenant and project predicates), and a **restrictive** policy `tender_membership TO pm_app` (a `tender_party` row for `app.participant_id`, any role). The restrictive policy is AND-ed with the permissive one, so there is no `OR`.
- The `pm_bidder` policy: tenant, project, `tender_id = app.tender_id` and, on bidder-owned tables, `bidder_org_id = app.party_org_id`.

**`tender_party`** (class TND, no amounts; membership like `contract_party`, but **readable by members only**: B2 of the leader review):

```sql
CREATE TABLE tender_party (
  tenant_id      uuid NOT NULL,
  project_id     uuid NOT NULL,
  tender_id      uuid NOT NULL,
  participant_id uuid NOT NULL,
  role           text NOT NULL CHECK (role IN
                   ('employer','runner','pmc','pqs','evaluator')),
  PRIMARY KEY (tenant_id, tender_id, participant_id, role)
);
-- pm_app: SELECT only, and only rows of tenders on which app.participant_id holds a role.
-- A participant who is on no role of the tender reads zero rows, so a consultant cannot
-- learn that a subcontract tender exists. pm_bidder has no grant.
-- The policy reads the membership through a pinned SECURITY DEFINER helper
-- is_tender_member(tender_id) that takes the tenant and participant from the
-- transaction settings, so the policy does not recurse into itself.
-- Writes go through SECURITY DEFINER function tender_set_party(),
-- which checks that the caller is the employer or runner of the tender.
-- A deferred constraint trigger fails the commit unless the tender has an employer and a runner.
```

Roles:

- `employer`: the organisation that will sign the contract (the owner participant for a main or MEP tender, the main contractor participant for a subcontract tender).
- `runner`: the party that issues, answers and evaluates (the lead consultant or the PMC for a main or MEP tender, the contractor's procurement staff for a subcontract tender).
- `pmc`, `pqs`: optional, bid-price readers who act for the employer.
- `evaluator`: scores technical criteria. **An evaluator sees no prices.**

The commercial roles are `employer`, `runner`, `pmc`, `pqs`. A CON-tender policy tests membership with `role IN ('employer','runner','pmc','pqs')`. That is one set test, not a disjunction of predicates.

**Class `CON` with scope `tender`.** Same shape as the contract-scoped policy of Amendment 4, with `tender_party` in place of `contract_party` and `tender_id` in place of `contract_id`. Every CON-tender table has `tender_id NOT NULL` and **no `contract_id`**. At award the winner's values are written again into CON rows keyed by `contract_id` (section 4.9). The registry entry for each table says `CON(scope=tender)` or `CON(scope=contract)`. The fitness test accepts exactly one scope key per CON table (RQ-1).

### 4.3 Table registry (one class each)

| Table | Class | `pm_bidder` reads? | Purpose |
| --- | --- | --- | --- |
| `tenders` | TND | Yes, its own tender, while its invitation is active | Header |
| `tender_party` | TND (members read only) | No | Host-side membership |
| `tender_openers` | TND | No | Who may confirm an opening |
| `tender_project_summaries` | WSH | No | Project-visible stage tile for `main_contract` and `mep_contract` tenders. **Not written for subcontract tenders** |
| `tender_issues`, `tender_issue_items` | TND | Yes | The package as issued, and each addendum issue |
| `tender_boq_items` | TND | Yes | The quantities-only BOQ |
| `tender_criteria` | TND | Yes | Announced evaluation criteria and weights (Federal Art. 22) |
| `tender_meetings`, `tender_meeting_attendance` | TND | Meetings yes, attendance only its own | Pre-bid meeting |
| `tender_invitations` | TND | Its own row only | Invitation, acknowledgement and access state |
| `tender_questions` | TND | Its own questions only | Bidder question (the asker is known) |
| `tender_published_qas` | TND | Yes | Anonymous Q&A |
| `tender_addenda` | TND | Yes | Addendum header, with the issue it created |
| `tender_addendum_acks` | TND | Its own only | Acknowledgements |
| `bid_envelopes` | TND | Its own row. **No grant to `pm_app` on `ciphertext` or `wrapped_dek`** | The sealed bid |
| `bid_receipts` | TND (tender members read) | No | `subcontract` tenders: when and how each bid or withdrawal was received (section 4.5) |
| `tender_opening_receipts` | TND | No | The late entries and late receipts of the opening record (section 4.6) |
| `bids` | TND | Its own row | Header and status of a bid, no amounts |
| `bid_technical_answers` | TND | Its own row | Technical content, written at opening. Evaluators read it only after `bid_technical_releases` has a row for the bid |
| `bid_technical_releases` | TND | No | The runner's price check before evaluators see a bid (section 4.5) |
| `bid_clarification_requests` | TND | Its own only | Evaluator question to one bidder |
| `bid_qualifications` | **CON(tender)** | No | Exclusions, assumptions, deviations, priced alternatives |
| `bid_boq_lines` | **CON(tender)** | No | The priced lines, written at opening |
| `bid_securities` | **CON(tender)** | No | Bond type, issuer, reference, amount, validity |
| `bid_normalisations` | **CON(tender)** | No | Evaluator adjustments |
| `tender_estimates` | **CON(tender)** | No | The consultant's estimate, if entered |
| `tender_evaluations`, `tender_scores` | TND | No | Technical scoring and report status |
| `tender_collusion_signals` | TND | No | Informational flags written at opening (identical file hashes across bids) |
| `tender_recommendations` | TND | No | Recommended bidder, reason (no amounts) |
| `tender_recommendation_commercial` | **CON(tender)** | No | Recommended sum and normalised ranking |
| `tender_outcome_notices` | TND | Its own row, **also after access ends** | Award or regret notice |
| `bid_comparison` | none, `security_invoker` view | No | Read model of section 4.8 |
| `tender_award_boq_lines`, `tender_award_sum` | **CON(contract)** | The winner only, as a participant | Handed to spec 05 at award (section 4.9) |
| `project_stage_transitions` | WSH | No | Section 2.1 |

### 4.4 Tender, package and invitations

**`tenders`** (TND).

| Column | Type | Notes |
| --- | --- | --- |
| `kind` | text | `main_contract`, `mep_contract`, `subcontract`. CHECK. Immutable |
| `ref` | text NULL | `TND-...`, allocated at issue. Draft shows `draft_ref` |
| `title_en`, `title_ar` | text | Scope title |
| `parent_contract_id` | uuid NULL | Required for `subcontract`: the main contract it will sit under. The contract header is WSH, so the id is not secret. NULL otherwise |
| `scope_label` | text NULL | For `mep_contract` and `subcontract` (for example `MEP`, `CCTV`). Not money |
| `contract_form` | text NULL | `fidic_red`, `fidic_yellow`, `fidic_silver_epc`, `bespoke` (spec 05 attribute, PR #62). Copied to the contract at award |
| `status` | text | Section 5.1 |
| `envelope_mode` | text | `single` or `two_envelope` |
| `opening_mode` | text | `committee_only` (R1). `public_readout` is rejected until Q-T3 |
| `issue_date`, `clarification_deadline`, `bid_deadline` | date, timestamptz, timestamptz | `bid_deadline` is a UTC instant. The UI shows Asia/Dubai |
| `bid_validity_days` | integer NOT NULL | No default. A tender cannot be issued without it |
| `bid_security_required` | boolean | Whether a bond is required |
| `bid_security_pct` | numeric(5,2) NULL | A percentage, not an amount. NULL when no bond |
| `bid_security_validity_days` | integer NULL | |
| `min_bidders` | integer NOT NULL DEFAULT 1 | A tenant default can raise it. A tender with fewer submitted bids than `min_bidders` can be opened only with a recorded reason |
| `evaluation_method` | text | `lowest_compliant` or `weighted` |
| `weight_technical_pct`, `weight_commercial_pct` | integer NULL | Required for `weighted`, sum 100 |
| `acknowledgement_required` | boolean DEFAULT true | Section 4.7 |
| `current_issue_no` | integer | The issue number the package is at |
| `workflow_instance_id`, `workflow_cycle` | uuid NULL, integer NULL | The award instance. No FK (ADR-0014 D1) |
| `awarded_bid_id`, `awarded_at` | uuid NULL, timestamptz NULL | |
| `cancel_reason` | text NULL | |

Constraints: `UNIQUE (tenant_id, project_id, ref) WHERE ref IS NOT NULL`, `UNIQUE (tenant_id, id)`. `CHECK (kind <> 'subcontract' OR parent_contract_id IS NOT NULL)`. `CHECK (evaluation_method <> 'weighted' OR weight_technical_pct + weight_commercial_pct = 100)`. `bid_deadline` can only be moved **later**, through an addendum (trigger).

**`tender_issues`** (TND, insert-only): `issue_no` (0 for the first issue, then one per addendum), `reason`, `issued_by`, `issued_at`, `baseline_set_ids uuid[]`. **`tender_issue_items`** (TND, insert-only): `issue_id`, `item_kind` (`drawing`, `specification`, `boq`, `conditions`, `other`), `drawing_revision_id` or `document_version_id` (exactly one, CHECK), `sheet_ref`, `file_sha256`, `supersedes_item_id` NULL.

**Issued for tender, and no second register.**

- The consultant uploads and revises drawings and specifications in the **document-control** register (WIP, shared, published, PR #69 section 2.3). The package builder lists only revisions whose `status_code` is **`IFT`** (issued for tender) and whose container is `published`. `IFT` is a seeded value of the project's suitability-code list (request RQ-6). A revision without it is refused: `422 ITEM_NOT_ISSUED_FOR_TENDER`.
- Issuing calls the document-control port `BaselineSets.freeze(tx, {kind: 'tender', disciplineId, items})` for each discipline. The result is a frozen `baseline_sets` row, and the item hashes are recorded on `tender_issue_items.file_sha256`. An addendum that changes a sheet publishes a new revision (still `IFT`), freezes a **new** baseline set with `supersedes_set_id` set, and adds an item with `supersedes_item_id` (PR #69 section 2.13.1: "a change is a new set").
- **Files are linked, never copied.** A document is attached to its `tender_issue_item` through the ADR-0007 attachment link. The pipeline asks the tender module's `canView(principal, tender_issue_item)` for a download, so a bidder reads only what its tender issued (assumption A-1, section 13).
- **The BOQ.** `tender_boq_items` (TND): `issue_no`, `item_no`, `section`, `description_en`, `description_ar`, `uom`, `quantity numeric(18,4)`, `wbs_node_id` NULL, `is_provisional` boolean, `is_alternative` boolean. **Quantities only, no rate.** The consultant or the PQS imports it from an XLSX through an import job (ADR-0007, the pipeline validates the file). The priced version is the bidder's own (section 4.5). Quantities are a spec 02 Q-14 "quantities-only file for non-parties" fact, not money.
- A tender that spans disciplines holds several baseline sets and one `tender_issues` row.
- **A main contractor's subcontract tender** uses the same tables with `kind = 'subcontract'`. The package items are drawings and documents from the same register that the main contractor already reads as a participant. The main contractor needs read access (A3 and A4 apply). The PMC or consultant cannot see the subcontract tender, because it has no `tender_party` row (D5).

**`tender_invitations`** (TND): `bidder_org_id` (an `organisations` row of the host tenant, a guest), `status` (`invited`, `acknowledged`, `declined`, `lapsed`, `withdrawn_by_runner`), `access_state` (`active`, `closed`), `invited_by`, `invited_at`, `responded_at`, `decline_reason`, `bid_contact_user_id` (the person who will become the first administrator if the bidder wins; always NULL for a `subcontract` tender, with a CHECK or trigger that enforces it). Unique `(tenant_id, tender_id, bidder_org_id)`.

- The runner invites organisations. For `main_contract` and `mep_contract`, a bidder organisation that has no users yet gets the invitation flow of spec 01 §5.5 (the organisation and users are rows in the host tenant, L-043). For `subcontract`, the runner names a `record_only` organisation: no user, no invitation flow, nothing sent. Its invitation stays `active` until the runner records that the company declined.
- A user of the bidder organisation sees only invitations addressed to its organisation (`pm_bidder` policy).
- **One organisation can bid once per tender.** A joint venture bids as one organisation of type `jv` (ADR-0005 Amendment 3).
- A guest organisation **never sees which other organisations were invited.** The runner sees them all.

**`tender_meetings`** (TND): `kind` (`pre_bid`, `site_visit`), `scheduled_at`, `location_text` or `link`, `is_mandatory`, `minutes_item_id` NULL. **`tender_meeting_attendance`** (TND): `meeting_id`, `bidder_org_id`, `attended`, `recorded_by`. When minutes exist they are published as an addendum-type issue item so every bidder gets them (Federal Art. 20(4)).

**`tender_criteria`** (TND): `kind` (`technical`, `commercial`), `label_en`, `label_ar`, `max_score`, `weight_pct`, `is_pass_fail`, `sort`. They are fixed at issue and change only by addendum (Federal Art. 22: only the announced criteria).

### 4.5 Bids

**Subcontract tenders (L-061).** The runner types each bid received, so the steps below that a bidder takes are taken by the runner, with these differences:

- There is no draft and no read-back. One entry is one complete version, validated and sealed in the same request, and `TenderSeal.readOwn` is never used. The runner sees line errors before the version is sealed, and afterwards only that the bid was received. A correction is a new version.
- **Receipt.** With every entry the runner states when the company's bid or withdrawal was received (`receivedAt`), the channel (`email`, `hand`, `courier`, `other`), who received it, and attaches the original (`422 BID_ORIGINAL_MISSING`). `receivedAt` may not be later than the database clock (`422 RECEIPT_TIME_IN_FUTURE`).
- **On time** means `receivedAt` is before `bid_deadline`. Anything received at or after the deadline is late.
- **Received on time, entered after the deadline.** It is accepted until the opening. The runner gives a reason (`422 LATE_ENTRY_REASON_REQUIRED`). The entry is marked entered late, written to the audit chain (`bid.entered_late`) and listed in the opening record.
- **Received late.** It is recorded as late (`bid.received_late`), with a reason, and is not refused. Only the receipt and the sealed original are kept, also for a company that has no bid. No content is typed, no envelope is written, the original is never opened, and it stays out of the evaluation and of the `min_bidders` count. It does not replace or withdraw a version received on time. The opening record lists it as late.
- **After the opening** nothing can be entered or changed (`422 TENDER_ALREADY_OPENED`). "The opening" is the first one: in `two_envelope` mode, the technical opening.
- **The order of typing does not decide.** Every entry and withdrawal is stored. What counts for a bid is its on-time receipt with the latest `receivedAt` (between equal times, the later entry). If that receipt is a bid, its envelopes are the version that counts. If it is a withdrawal, no version counts. So an entry or a withdrawal with an earlier `receivedAt` than the one that counts is stored, and replaces and withdraws nothing. `bids.status` follows this rule (`submitted` or `withdrawn`), and a withdrawn bid becomes `submitted` again when a later-received bid is entered.
- **What the seal can and cannot do.** The runner who types a bid knows its content, and so knows every bid entered. The seal does not protect against the runner. It protects against other readers, and against a change to an entered version: a change is a new version, and every version is kept. The runner could still enter a new version before the opening with a false receipt time. The controls are the attached original, the reason, the audit chain and the list in the opening record.
- The write goes through a definer of its own, `seal_received_bid`, with its own owner role, `pm_seal_received` (section 4.5, grants below). It is callable by `pm_app` only. It takes the invitation and the receipt facts, and takes the `tenders` row lock. It then checks in SQL that the tender is `subcontract` and `issued` or `closed` (so not yet opened and not cancelled), that the caller holds `runner` on it, that the invitation is active, and that `receivedAt` is not in the future. It decides from the database clock and `bid_deadline` whether the receipt is late or the entry is late, never from a flag the caller sends. It inserts one `bid_receipts` row. For a bid received on time it also inserts the envelope rows, and on the first one creates the bid with its serial number by the rule of `seal_bid_envelope` (serial numbers follow the order of entry). It joins the registered definer functions of this section, with mutation tests. `seal_bid_envelope` itself stays closed to `pm_app`.
- The audit event `bid.submitted` names who typed each version, in the same transaction. There is no receipt to give a bidder.
- **`bid_receipts`** (TND, insert only): `invitation_id`, `bidder_org_id`, `bid_id` (NULL for a late receipt), `entry_no` (per invitation, assigned under the tender lock), `action` (`bid`, `withdrawal`), `received_at`, `channel`, `received_by`, `original_file_id`, `original_sha256` (of the stored ciphertext), `original_wrapped_dek`, `entered_by`, `entered_at` (database clock), `entered_late`, `received_late`, `reason`. It holds no bid content. `pm_seal_received` reads and inserts, `pm_seal` reads, nobody updates. Only the purge deletes. `pm_app` reads it under two policies, the permissive `tenant_project_scope` and the restrictive `tender_membership`, so only tender members see it, and it has no column grant on `original_wrapped_dek`. `reason` and `received_by` are free text: the money guard checks them (`422 MONEY_IN_TEXT`).
- **The original and its key.** For a bid received on time the original is one of the files of the commercial envelope, so it is encrypted with that envelope's data key and listed in its manifest. A late receipt has no envelope: its original gets a data key of its own, wrapped under the tender key and kept in `original_wrapped_dek`. Nothing unwraps it. A CHECK requires that column exactly when `received_late` is true.
- `TenderSeal.open` decrypts only the version that counts of each bid. `write_opened_rows` takes the lock, works out the versions that count itself, and compares the pairs (envelope id, `ciphertext_sha256`) with the pairs it was given. If they differ, because an entry, a replacement or a withdrawal was made during decryption, it refuses (`422 OPENING_SET_CHANGED`), nothing is opened, and the opening starts again. Versions that do not count stay sealed.
- Sealed files are uploaded by the runner and nobody can download them before the opening.

**Bid composition.** A bid has two envelopes, `technical` and `commercial`. In `single` mode both are opened at the same opening. A bid holds:

- **Technical envelope:** a method statement and other documents (files), the proposed completion duration in days, key staff and subcontractors as named text, answers to each pass-or-fail criterion.
- **No prices in the technical envelope, by rule and by check.** Evaluators score the technical envelope and must not see prices (section 4.8). The module enforces it in three steps: (1) the platform money guard `MoneyGuard.check(field, text)` runs on **every bidder-authored free-text field** (technical answers, key-staff text, question text, clarification answers, qualification titles) when the bid is submitted, and returns `422 MONEY_IN_TEXT` with the field path, so a bidder cannot put a price in text that the evaluators will read (the guard covers text, as it does elsewhere in the platform); (2) it cannot read prices inside uploaded files, so a technical **file** is classed `technical` by the bidder and is **not released to evaluators automatically**; (3) after the technical opening, the **runner** (a commercial role) reads the technical content first and records a **release** (`bid_technical_releases`, TND: `bid_id`, `released_by`, `released_at`, `price_found` boolean, `redaction_note`). Evaluators read a bid's technical answers and files only after its release. If the runner finds a price, it marks `price_found` and either asks the bidder for a redacted file through a clarification request or records that the price was ignored. The check is a human control, and the release row is its evidence.
- **Commercial envelope:** the priced BOQ, the total, the programme-related prices, qualifications and exclusions, the bid bond details, and any alternative offers.

**`bids`** (TND). Written when the bidder first saves a draft.

| Column | Notes |
| --- | --- |
| `bidder_org_id` | The author organisation. The `pm_bidder` policy tests it |
| `status` | **Seal-only:** `draft`, `submitted`, `withdrawn`, `opened`. Written only by `seal_bid_envelope` and `write_opened_rows` (section 5.2) |
| `disposition` | `NULL` until opening, then `qualified`, `disqualified`, `ranked`, `awarded`, `unsuccessful`. Written by `pm_app` (evaluators under `tender_evaluation:review` for `qualified`, `disqualified` and `ranked`; the award execution, in the **approver's transaction**, for `awarded` and `unsuccessful`). A CHECK refuses a disposition on a bid that is not `opened`. A **trigger accepts `awarded` or `unsuccessful` only while the award instance is closing**: the engine hook `onClosed` sets `app.workflow_closing_instance` (to the award instance id, `set_config(..., true)`, transaction-local), and the trigger compares it with `tenders.workflow_instance_id` and refuses otherwise, so a request cannot set an award state by hand |
| `serial_no` | Integer, assigned **at submission** by order of receipt under the tender row lock. Used in the opening record instead of the company name. NULL on a draft |
| `ref` | **Derived inside `seal_bid_envelope`** from `serial_no` under the tender lock: `BID-<tender ref>-<serial zero-padded to 2>`. It does not use `NumberingService` (the serial is already gap-free under the lock) |
| `issue_no_basis` | The issue number the bidder prepared against. A submit needs the current issue (section 4.7) |
| `submitted_at`, `withdrawn_at` | Server time, never the client's |
| `opened_at` | NULL until opening |
| `envelope_receipt_sha256` | Computed **by the definer** when the **last required envelope** of the bid is sealed: SHA-256 over the stored `ciphertext_sha256` of each envelope in kind order (`commercial`, `technical`). It is returned to the bidder as the receipt and is never a hash of plaintext |
| `disqualified_reason` | NULL until disqualified |

**`bid_envelopes`** (TND, one row per `(bid, kind, version_no)`). Each save, submission or replacement inserts a row. The content of a row is never updated; only `state` and `opened_at` change. In a `subcontract` tender `version_no` is the `entry_no` of the receipt.

| Column | Notes |
| --- | --- |
| `kind` | `technical` or `commercial` |
| `version_no` | Integer, per bid and kind |
| `ciphertext` | `bytea`. AES-256-GCM of the canonical JSON payload. Additional authenticated data is `tender_id ‖ bid_id ‖ kind ‖ version_no ‖ issue_no`, so a ciphertext cannot be moved to another bid or tender |
| `wrapped_dek` | The data key wrapped under the **tender key** (section 4.6) |
| `key_id` | `tender:{tenderId}`. The key id on the key-management port |
| `ciphertext_sha256`, `size_bytes` | Metadata. `pm_app` has `SELECT` on these only |
| `file_manifest` | **Not a column.** The list of attached files, `{documentVersionId, sha256, name, sizeBytes}`, is **inside the ciphertext**. A file name or hash outside the envelope would leak what a bidder offers, and identical hashes across two bids would reveal collusion before opening |
| `state` | `draft`, `submitted`, `withdrawn`, `opened` |
| `opened_at` | |

**Grants and policies for `pm_seal` (F1).** `pm_seal` is a **definer-owner role, not a login role and not a role any request switches to.** There is **no second `SET LOCAL ROLE`**: a bidder request runs as `pm_bidder`, a host request as `pm_app`, and each calls a **seal definer**. `seal_bid_envelope` and `write_opened_rows` are owned by `pm_seal`; `seal_received_bid` is owned by `pm_seal_received` (below). All are registered `SECURITY DEFINER` functions of this design. A function runs with its owner's privileges for its own statements only. The seal definers read the tenant and the tender from the transaction settings (`app.tenant_id`, `app.tender_id`), take no tenant argument, pin `search_path`, and have `EXECUTE` revoked from `PUBLIC` (ADR-0016 condition h is the pattern; ruling R10: **no new FORCE exception**, so every table below keeps `FORCE ROW LEVEL SECURITY` and each owner role is subject to a policy on each).

| Table | `pm_app` | `pm_bidder` | `pm_seal` (policy `TO pm_seal`: tenant and tender predicates only) |
| --- | --- | --- | --- |
| `bid_envelopes` | `SELECT` on the metadata columns `id`, `tender_id`, `bid_id`, `kind`, `state`, `ciphertext_sha256`, `size_bytes`, `opened_at`. **No** `ciphertext`, **no** `wrapped_dek`, no write | `SELECT` own row (own org), all columns, while `state IN ('draft','submitted')`. **No write** | `SELECT`, `INSERT`, `UPDATE` (`state`, `opened_at`) |
| `bids` | `SELECT` (TND `pm_app` policy), and **`UPDATE (disposition, disqualified_reason, row_version)` only** (see the split below) | `SELECT` own row. **No write** | `INSERT`, and `UPDATE (status, serial_no, ref, submitted_at, withdrawn_at, opened_at, envelope_receipt_sha256)`. **`status` is seal-only** |
| `bid_boq_lines`, `bid_qualifications`, `bid_securities`, `bid_technical_answers` | `SELECT` (CON(tender) or TND policy, only after opening) | none | `INSERT` only, and only when `tender_openings.status = 'opened'` for that envelope kind (the child-insert trigger of section 4.6) |
| `tenders` | `SELECT`, and the module's normal writes, **except** that a trigger refuses any move into `technical_opened` or `opened` (below) | `SELECT` own tender | `SELECT`, and **`UPDATE (status, row_version)`** with a policy `TO pm_seal` (tenant and tender predicates only). `SELECT ... FOR UPDATE` needs the `UPDATE` privilege and an `UPDATE` policy under FORCE RLS, so this grant is also what lets `pm_seal` take the tender lock. `seal_bid_envelope` only **locks** the row and never changes it. `write_opened_rows` **moves `tenders.status` to `technical_opened` or `opened`** and bumps `row_version` by the normal optimistic update. No trigger bumps `row_version` when the lock is taken. The deadline tick, the opening, the award and every other writer take the **same** row lock (section 4.11) |
| `tender_openings` | `SELECT`, **`INSERT (tender_id, envelope_kind, scheduled_for, quorum_required, requested_by)`** (the stored `status` takes its default `awaiting`) and **`UPDATE (reason, scheduled_for)`**. **`pm_app` has no grant on `status` or `opened_at`** | none | `SELECT`, and `UPDATE (status, opened_at)` with a policy `TO pm_seal` (tenant and tender predicates only): `write_opened_rows` is the only writer of `status = 'opened'` and `opened_at`. The stored status is `awaiting` or `opened`. `blocked` (section 4.6) is a **derived label** computed on read from the unmet precondition, not a stored value |
| `tender_opening_entries`, `tender_opening_entries_commercial` | `SELECT` | none | `INSERT` only (the opening record, written by `write_opened_rows`) |
| `bid_envelopes` (state columns) | `SELECT` (metadata columns) | none | `UPDATE (state, opened_at)`, so `write_opened_rows` can move envelopes to `opened`. Same `TO pm_seal` policy as above |
| `tender_opening_confirmations` | `SELECT`, and the module's writes | none | **`SELECT` only**, so `write_opened_rows` can count the quorum and check the different-roles rule. Policy `TO pm_seal`: tenant and tender predicates only |
| `tender_party` | members read only | none | **`SELECT` only**, for the different-roles check of the quorum. Policy `TO pm_seal`: tenant and tender predicates only |
| `tender_invitations` | `SELECT`, and the module's writes | own row | **`SELECT` only**, so `seal_bid_envelope` can find the active, acknowledged invitation. Policy `TO pm_seal`: tenant and tender predicates, plus `bidder_org_id = app.party_org_id` |
| `tender_addendum_acks` | `SELECT`, and the module's writes | own rows | **`SELECT` only**, so `seal_bid_envelope` can refuse a submit while an acknowledgement is pending. Policy `TO pm_seal`: tenant and tender predicates, plus `bidder_org_id = app.party_org_id` |
| `tender_evaluations` | `SELECT`, and the module's writes | none | **`SELECT` only**, so `write_opened_rows` can see that the technical evaluation was approved. The per-bid technical result is `bids.disposition = 'qualified'` (readable above). Policy `TO pm_seal`: tenant and tender predicates only |
| `tender_collusion_signals` (new, class TND) | `SELECT` | none | `INSERT` only: the identical-file-hash flags written at opening (section 4.6). Policy `TO pm_seal`: tenant and tender predicates only |
| `bid_receipts` | `SELECT`, without `original_wrapped_dek` (tender members) | none | **`SELECT` only**, so `write_opened_rows` can work out the versions that count and list late entries. Policy `TO pm_seal`: tenant and tender predicates only |
| `tender_opening_receipts` | `SELECT` (tender members) | none | `INSERT` only. Policy `TO pm_seal`: tenant and tender predicates only |

**`pm_seal_received`** is a second definer-owner role: no login, member of no role, owner of `seal_received_bid` only. It has its own policies, one per table and command, and each is limited to the tenant, the tender and a tender of kind `subcontract` (a predicate on `tenders.kind`; on the other tables an `EXISTS` on that tender, which the role sees only when its kind is `subcontract`). The conditions are joined with AND. The policies of `pm_seal` stay as above; a separate role keeps each role with one permissive policy per command, since two would act as an OR (RULINGS section 2).

| Table | `pm_seal_received` |
| --- | --- |
| `tenders` | `SELECT`, and `UPDATE (row_version)` only so that it can take `FOR UPDATE`; it changes nothing |
| `tender_party`, `tender_invitations` | `SELECT` |
| `bids` | `SELECT`, `INSERT`, `UPDATE (status, serial_no, ref, submitted_at, withdrawn_at, envelope_receipt_sha256)` |
| `bid_envelopes` | `SELECT`, `INSERT` |
| `bid_receipts` | `SELECT`, `INSERT` |

The three seal definers:

1. **`seal_bid_envelope(bid_id, kind, ciphertext, wrapped_dek, ciphertext_sha256, size_bytes, action)`**, callable by `pm_bidder` only (`EXECUTE` granted to `pm_bidder`, revoked from `pm_app`). The application encrypts the envelope **before** it calls the function (section 4.11). The function (a) reads `app.tender_id`, `app.party_org_id` and `app.principal_kind = 'bidder'`, (b) takes the `tenders` row lock with `SELECT ... FOR UPDATE`, (c) **reads `clock_timestamp()` after the lock is held** and checks `clock_timestamp() < bid_deadline` and `status = 'issued'`, in the same transaction as the write, (d) checks the bid belongs to `app.party_org_id`, (e) inserts a new envelope version row and, for `action = 'submit'`, the bid's `serial_no`, **`ref` (derived from `serial_no`)**, `submitted_at` and, once the last required envelope of the bid is sealed, **`envelope_receipt_sha256` computed over the stored per-envelope `ciphertext_sha256` values**. It returns the receipt (`serialNo`, `envelopeReceiptSha256`), never content. **`action` values:** `save_draft`, `submit`, `replace` (a new envelope version before the deadline), `withdraw` and `reconfirm` (the stale-basis confirmation of section 4.7). **Every action takes the same lock and reads the same clock**: a withdraw or replace that gets the lock after the deadline is refused `422 BID_DEADLINE_PASSED` like a submit, and a `save_draft` after the deadline is refused too. A request that arrived before the deadline but got the lock after it is refused: the lock order, not the arrival time, decides.
2. **`write_opened_rows(opening_id, rows)`**, callable by `pm_app` only. The application has already unwrapped and decrypted (`TenderSeal.open`). The function (a) re-checks **in SQL** that the tender is `closed` (`clock_timestamp()` read after the lock is held is at or after `bid_deadline`), not `cancelled`, that the `tender_openings` row has a quorum of distinct confirmations and is not already `opened` (`OPENING_ALREADY_DONE`), and for the commercial envelope of a `two_envelope` tender that the bid is technically qualified. **The steps run in this order, because the child-insert trigger of section 4.6 refuses inserts before the opening is `opened`:** (a) take the `tenders` lock and run the re-checks above; (b) set `tender_openings.status = 'opened'` and `opened_at`, and move `tenders.status` to `technical_opened` or `opened`, bumping `row_version`; (c) insert the opened rows in serial order; (d) move the `bids` and `bid_envelopes` to `opened`. A failure anywhere rolls the whole transaction back. **`TenderSeal.open` returns the decrypted rows in memory and writes nothing; `write_opened_rows` is the only writer of opened rows, and `pm_app` has no `INSERT` on any of them.** **`write_opened_rows` takes the `tenders` row lock itself, first, before any other row, in the order of section 4.11**, and re-reads the opening status under that lock. A rogue or buggy caller therefore cannot write opened rows early, even with a valid application session.
3. **`seal_received_bid(invitation_id, receipt, envelopes, original_wrapped_dek)`**, callable by `pm_app` only, owned by `pm_seal_received`. Its checks and writes are in "Subcontract tenders" above.

**The other four definers, with their owners, tables and policies (R10).** Each is owned by a named non-login role that is subject to FORCE RLS, with a policy `TO <owner>` on every table it touches, carrying the tenant predicate (and the tender predicate where the function is about one tender) and nothing else:

| Function | Owner role | Reads | Writes | Policy `TO <owner>` (tenant and tender predicates only) |
| --- | --- | --- | --- | --- |
| `is_tender_member(tender_id)` | `pm_tender_party` | `tender_party` | none | `tender_party`: tenant and `tender_id = argument` for `SELECT` |
| `tender_set_party(tender_id, rows)` | `pm_tender_party` | `tender_party`, `tenders` (`kind`, `status`), `participants` (the caller's class and org) | `tender_party` | `tender_party`: tenant and tender for `SELECT`, `INSERT`, `DELETE`. `tenders` and `participants`: tenant, `SELECT` only. It checks in SQL that the caller holds `employer` or `runner` on the tender |
| `resolveBidderPrincipal(tender_id, mode)` | `pm_tender_auth` | `tender_invitations`, `tender_outcome_notices`, `tenders` (`id`, `project_id`, `status`, `kind`; it refuses a `subcontract` tender) | none (it only returns the principal values the application sets with `set_config`) | the three tables: tenant and tender for `SELECT`, plus `app.party_org_id` equality on the invitation and the notice |
| `tenders_for_user()` | `pm_tender_auth` | `tender_invitations`, `tender_outcome_notices`, `tenders` (`id`, `project_id`, `title_en`, `title_ar`, `kind`; it leaves out every `subcontract` tender), `users`, `organisations` (the caller's own rows) | none | tenant only on `tenders`, `users`, `organisations` (it lists across tenders, so there is no tender predicate), and org equality on the invitation and the notice. The list never carries a name or an amount |

`pm_tender_party`, `pm_tender_auth`, `pm_seal` and `pm_seal_received` are **members of no other role and own nothing but these functions**. A bidder or host request never switches to them.

**The job role `pm_tender_job` (N2).** The closing tick and the retention purge are not requests, so they run as one registered job role, `pm_tender_job`, in the same way `pm_timer` and `pm_relay` do (ADR-0014 D4, ADR-0013). It has a fitness-registry entry and these grants only: `SELECT` and `UPDATE (status, row_version)` on `tenders` (the tick moves `issued` to `closed`, and a trigger refuses any other transition by this role), `UPDATE (status)` on `tender_invitations` (`lapsed` at the deadline, not for a `subcontract` tender), and, for the purge, `DELETE` on the tables of section 4.10 plus `SELECT` on `tenders` and `bids`. Each table has a policy `TO pm_tender_job` with the **tenant** predicate and the **tender** predicate taken from the claimed job row, nothing else. The tick takes the tender lock first like every other writer. **Mutation tests:** remove a `TO pm_tender_job` policy and the registry lint fails; add a grant of `UPDATE (status)` on `bids` to the job role and the registry lint fails; let the tick move a tender to `opened` and the transition trigger fails the test.

**The complete sets (R10 covers every table a definer reads, because FORCE RLS shows an owner zero rows without a policy).**

- `seal_bid_envelope` **reads** `tenders`, `tender_invitations`, `tender_addendum_acks`, `bids`, `bid_envelopes`. It **writes** `bid_envelopes` (insert, and update of `state`), `bids` (insert and update of `status`, `serial_no`, `ref`, `submitted_at`, `withdrawn_at`, `envelope_receipt_sha256`) and takes the `tenders` lock (`FOR UPDATE`, no write).
- `write_opened_rows` **reads** `tenders`, `tender_openings`, `tender_opening_confirmations`, `tender_party`, `tender_evaluations`, `bids`, `bid_envelopes`, `bid_receipts`. It **writes** `bid_boq_lines`, `bid_qualifications`, `bid_securities`, `bid_technical_answers`, `tender_opening_entries`, `tender_opening_entries_commercial`, `tender_collusion_signals`, `tender_opening_receipts` (all insert), `tender_openings` (`status`, `opened_at`), **`tenders` (`status`, `row_version`: the move to `technical_opened` or `opened`)**, `bids` (`status`, `opened_at`), `bid_envelopes` (`state`, `opened_at`) and takes the `tenders` lock first.

- `seal_received_bid` **reads** `tenders`, `tender_party`, `tender_invitations`, `bids`, `bid_envelopes`, `bid_receipts`. It **writes** `bid_receipts` and `bid_envelopes` (insert), `bids` (insert, and update of the columns above) and takes the `tenders` lock first. Every one of these has a `TO pm_seal_received` policy.

Every table in the first two lists has a `TO pm_seal` policy with the tenant and tender predicates only (the invitation and acknowledgement tables add the `app.party_org_id` equality).

`is_tender_member`, `tender_set_party`, `seal_bid_envelope`, `seal_received_bid`, `write_opened_rows`, `resolveBidderPrincipal` and `tenders_for_user` are **entries in the fitness registry's list of definer functions** (pinned `search_path`, `EXECUTE` revoked from `PUBLIC`, no tenant argument, owner role named). **Mutation tests:** drop the deadline check from `seal_bid_envelope` and AC-6 fails; drop the status check from `write_opened_rows` and IS-4 fails; grant `EXECUTE` of either to the wrong role and the registry lint fails; remove `TO pm_seal` from a policy and the registry lint fails; make a definer accept a tenant argument and the lint fails; remove the `FOR UPDATE` lock from `seal_bid_envelope` and a concurrent double-submit test fails (two bids receive the same `serial_no`); **swap `clock_timestamp()` for `now()` (or `statement_timestamp()`) in `seal_bid_envelope` and a lock-delayed submit test fails** (the test holds the tender lock from another transaction past the deadline, starts a submit before it, and expects `BID_DEADLINE_PASSED`); **drop the `tenders` transition trigger and a `pm_app` update of `tenders.status` to `opened` succeeds, a `pm_app` insert of a tender with `status = 'opened'` succeeds (the insert path), and a `pm_app` move of an `opened` tender back to `issued` succeeds (the move out of an opened status), so each test that expects a refusal fails; drop the child-insert trigger and IS-4 fails**; **remove the `app.workflow_closing_instance` check and a `pm_app` update of `bids.disposition` to `awarded` outside the award hook succeeds, so the test fails**; remove the shared lock from the closing tick and a tick-versus-submit race test fails (the tender closes with a bid inserted after the deadline); remove a `TO <owner>` policy from any of the seven definers' tables, drop the `kind = 'subcontract'` predicate from a `pm_seal_received` policy and an isolation test on a bidder tender fails, **remove any `TO pm_seal` policy, or add a table read to a definer body that has no policy for its owner, and the registry lint fails** (the lint parses each definer body for table names and compares them with the read and write sets declared above).

**Files in a bid.** A bidder attaches files through the ADR-0007 pipeline with `sealed = true`:

- The pipeline scans the file, then encrypts it with the bid's data key and stores the ciphertext. It runs **no** preview, thumbnail, OCR, search indexing or AI hint on a sealed file (they would leak content), and it excludes the file from the search index and from the assistant.
- The author can download its own sealed file while the bid is a draft or submitted. The host roles cannot download it at all.
- At opening the data key is re-wrapped under the project's normal storage key, the `sealed` flag is cleared, and the file follows the normal rules for tender-scoped attachments (host commercial roles and evaluators, per section 4.8).

**The priced BOQ.** The bidder prices lines in the UI grid or downloads the XLSX template, which an ADR-0017 document job generates from `tender_boq_items` and the current issue, and uploads it back:

- A submit-time check parses the XLSX (an import job) and compares it with the tender's lines: every line present, quantity and unit unchanged (`422 BID_QUANTITIES_ALTERED`), every non-provisional line priced (`422 BID_INCOMPLETE`, the response lists the line numbers, which is a bidder's own data), arithmetic recomputed. A bidder may leave a line unpriced only if it states why in a qualification, which opening records as an **unpriced item** (Dubai Art. 32(c)).
- **The parsed values are encrypted into the envelope.** No `bid_boq_lines` row exists before opening.
- **Parse before sealing; plaintext only in memory.** The upload is received by the sealed upload mode of the attachments pipeline. In that request the pipeline scans the file, hands the bytes to the bid parser **in the same process**, and encrypts the file and the parsed result with the bid's data key before anything is persisted. A plaintext copy never reaches object storage, a queue, a log or an outbox event. **Parsing happens at upload** (so the bidder sees line errors at once), bounded by file size and line limits (product defaults), and runs inline in the request. **Submit does not parse again**: it decrypts the draft in memory (`TenderSeal.readOwn`), re-validates completeness, and seals. There is no parse job and no queue payload. **No multipart spool to disk**: the upload is streamed in memory (a size cap refuses the rest), **request and response bodies are not logged** by the proxy or the app (a redaction rule on the route), and the **malware scanner runs in-process or as a loopback sidecar that persists nothing**. A log line, a span attribute, an error body and a dead-letter row carry ids and counts, never a cell value. The validation errors returned to the bidder (line numbers) go only to that bidder.
- **Demo key adapter.** The demo deployment (`DEPLOYMENT_PROFILE=demo`, synthetic data only) uses the **env-key demo adapter** of the key-management port (ADR-0011 names it for `SessionKeyProvider`). The adapter creates a **random key per tender** and wraps it under the **demo master key** (a validated configuration value kept out of the repository), then stores the wrapped key, so deleting the wrapped key destroys the tender key (section 4.10). The demo banner already says the data is synthetic. It gives the same wrapping interface and the same code path as production, and **no** time-lock or provider-side audit. The seal tests (IS-3 and IS-4) run against it. A production adapter must pass the same contract tests plus the provider's key-use restriction (ADR-0012).

**Bid security.** The bidder gives the bond's type (`bond`, `cheque`, `cash`), issuing bank, reference, amount and valid-until in the commercial envelope. At opening they become a `bid_securities` row (CON(tender)). The runner records the check as part of the opening record (valid, expired, missing). R1 does not hold the bond document as a register entry (spec 05 R2).

**Withdrawal and replacement.** Before the deadline a bidder can withdraw and replace its bid (for a `subcontract` tender, the runner records either one when the company asks, under the receipt rules above). Each replacement is a new envelope version for the same bid. In a bidder tender the latest `submitted` version is the bid. In a `subcontract` tender the version that counts is decided by time received (above), not by the order of entry. Earlier versions are kept until the retention period.

### 4.6 Sealing, the opening and the opening record

**The key.** At issue, the sealing module creates the tender key `tender:{tenderId}` on the **key-management port** of ADR-0012 (the same provider-neutral port that ADR-0011 narrows to `wrap` and `unwrap`). The port has only `wrap` and `unwrap`, so the tender key never leaves the provider. Each bid envelope gets a fresh data key that the module wraps with `wrap(dek, 'tender:{tenderId}')` and stores in `wrapped_dek`.

**Who can unwrap, and when.** Only one application function calls `unwrap`: `TenderSeal.open(tx, {tenderId, envelopeKind})`, plus `TenderSeal.readOwn(tx, {bidId})` for the author. Both are checked in code and by a static check that fails the build if another caller of `unwrap` appears in the module (the same style as the engine's table-ownership check).

`TenderSeal.open` refuses unless **all** of these hold:

1. The tender is `closed` (the deadline has passed by the **database clock**, `clock_timestamp() >= bid_deadline`, read after the tender lock is held, not the application clock) and not `cancelled` (Federal Law 11/2023 Art. 21(1): no submitted bid may be opened after a cancellation decision).
2. A `tender_openings` row exists for this `envelope_kind` with a **quorum** of confirmations. The default quorum is 2 distinct users. The two must belong to different `tender_party` roles when the tender has both an `employer` and a `runner` that are different organisations (client and consultant). In a subcontract tender, where both belong to the main contractor, the quorum is still two distinct users.
3. For the `commercial` envelope of a `two_envelope` tender: the technical evaluation was approved and the bid's `disposition` is `qualified`. **A bid that fails the technical stage keeps its commercial envelope sealed forever** (until retention ends).
4. If fewer than `min_bidders` bids were submitted, a reason is recorded on the opening.

The unwrap callers are therefore **only** `TenderSeal.open` (host, at opening) and `TenderSeal.readOwn` (the author's own draft read and the in-memory submit validation). There is no parse job. The static check lists exactly these two.

**Two triggers are the second wall.** (1) A **`BEFORE INSERT OR UPDATE`** trigger on `tenders` enforces the status rules. An **INSERT must start in `draft`** (any other initial status is refused for every role). **A move into an opened status (`technical_opened`, `opened`), a move between them, and any move out of an opened status back to `draft`, `issued` or `closed` is refused unless `current_user` is the seal definer's owner role** (`pm_seal`). The only moves out of an opened status that other roles may make are the forward lifecycle moves `opened` to `evaluating` and any open status to `cancelled` (section 5.1). **The one transition `pm_tender_job` may make is `issued` to `closed`.** A `pm_app` update to an opened status, or a `pm_app` insert with `status = 'opened'`, fails even with a valid session. (2) A child-insert trigger on `bid_boq_lines`, `bid_qualifications`, `bid_securities`, `bid_technical_answers` and the opening-entry tables refuses any insert unless `tender_openings.status = 'opened'` **for that envelope kind**. The same holds for `tender_opening_receipts`, written by the first opening. `write_opened_rows` therefore sets the opening to `opened` **first**, inside its transaction, and inserts after. A forged early call fails at (1) of the list above in the same SQL transaction, and a failure rolls the whole transaction back. The first wall is that no code path unwraps before the checks pass.

**Opening procedure** (state of the opening, `tender_openings`, class TND, `pm_app` only):

1. The tick job moves `issued` tenders to `closed` at `bid_deadline` and publishes `tender.closed` (ids only).
2. The runner starts an opening (`POST .../openings`) for `technical` or `single` or `commercial`. The row holds `envelope_kind`, `scheduled_for`, `status` (`awaiting_quorum`, `opened`, `blocked`), `opened_at`, `quorum_required`, `reason` (for fewer than `min_bidders`). **`blocked` versus `awaiting_quorum`:** `awaiting_quorum` means every precondition is met and the opening only waits for confirmations. `blocked` means a precondition **outside the quorum** is unmet: fewer than `min_bidders` submitted bids and no reason recorded yet, or (commercial opening of a `two_envelope` tender) the technical qualification not yet approved. Confirmations are refused while `blocked` (`OPENING_QUORUM_NOT_MET` with `blocked` in the body), and the opening returns to `awaiting_quorum` as soon as the reason is recorded or the approval closes.
3. Each opener confirms (`POST .../openings/{id}/confirmations`) with a **fresh step-up authentication** (ADR-0014 D6). A `tender_opening_confirmations` row (TND): `opening_id`, `user_id`, `participant_id`, `tender_party_role`, `confirmed_at`, `auth_level`, `ip_hash`. One user counts once.
4. When the quorum is met the same request calls `TenderSeal.open`. `TenderSeal.open` decrypts each submitted envelope in **serial order** of receipt **in memory only** and returns the decrypted rows. It writes nothing. It then calls `write_opened_rows` (section 4.5), the **only writer** of opened rows, which in one transaction writes the CON and TND rows and the **opening record** entries, moves the bids and envelopes to `opened`, and sets the opening status and `opened_at`. The files' data keys are re-wrapped in the same request. In a `subcontract` tender the request, as `pm_app`, also marks `lapsed`, in the transaction of `write_opened_rows`, every invitation that was not declined and has no version that counts.
5. The decryption is audited per envelope (`tender.envelope_opened`, ids only, no content) together with the unwrap in the key provider's own audit trail.

**The opening record** (`tender_opening_entries`, class TND for the non-money facts, with the money facts in `tender_opening_entries_commercial`, CON(tender)): one row per bid in serial order, following the Dubai Art. 32(c) form:

- `serial_no`, `received_at`, `envelope_kind`, `documents_complete` (every required document present), `bond_status` (`valid`, `expired`, `missing`, `not_required`), `unpriced_item_count`, `reservation_count` (qualifications flagged `reservation`), `disposition` (`accepted`, `disqualified_incomplete`) with `reason`.
- Commercial: `total_minor` in figures (the words are produced by the document job), `currency`.
- For a `subcontract` tender the record has a second section, **late entries and late receipts**, after the bids. `write_opened_rows` writes one `tender_opening_receipts` row for each `bid_receipts` row that is entered late or received late: the company, the serial number (empty for a company with no bid), time received, channel, who received it, time entered, who entered it, which kind of late, and the reason. It holds no content. `received_at` of an entry is the time the runner stated.
- The record is signed off by the quorum, rendered as a document by an ADR-0017 job (template `tender_opening_record`, `commercialScope: tender`, request RQ-9), and stored under the tender. **The bidder's company name is on the record**, because the runner and the employer need it. It is never visible to other bidders.

**Residual risk, stated plainly.** The design stops every application path and every `pm_app` SQL path. Someone with **both** database superuser rights (able to run as the owner of the seal definers or to disable the triggers) and the right to call `unwrap` on the key provider could still decrypt early. That is a platform operator with production access, not a host administrator. Controls: the key provider restricts use of the tender key to the application's identity; every `unwrap` is in the provider's audit trail and in ours; where the provider supports a date condition on key use (for example a `aws:CurrentTime` condition in an AWS KMS key policy, UNVERIFIED for key policies, check at adapter time) the adapter sets it to the deadline; the threat model gets a new item (request RQ-10). A host that runs its own database (owner question g) gets the same guarantee against its staff only as far as the key provider is outside their control.

**Collusion between bidders is a residual risk the platform does not remove.** Bidders can agree prices outside the app. Sealing stops the host and other bidders reading a bid. It does not stop two bidders who talk. What R1 does: no bidder sees who else was invited or who asked a question; the manifest and hashes are inside the ciphertext, so nothing leaks before opening; and at opening the module compares file hashes across bids and flags identical files to the runner (`collusion_signals`, informational, no automatic action). Statistical bid analysis is not R1 (later release).

### 4.7 Clarifications and addenda

**Questions.** `tender_questions` (TND): `bidder_org_id`, `body`, `lang`, `status` (`asked`, `answered`, `withdrawn`, `rejected_out_of_scope`), `item_ref` (an optional `tender_issue_item_id`), `published_qa_id` NULL, `asked_at`. Visible to the asker (`pm_bidder`) and to host `tender_party` members. A `subcontract` tender has no rows here: the runner takes questions outside the app and records an answer straight as a published Q&A. **Asking is allowed until `clarification_deadline`** (`422 CLARIFICATION_WINDOW_CLOSED`).

**Published Q&A.** `tender_published_qas` (TND): `ref` (`QA-...`), `question_text` (the runner's **edited** wording with any identifying details removed), `answer_text`, `item_ref`, `published_at`, `published_by`, `answer_kind` (`clarification`, `addendum_required`), `addendum_id` NULL. **There is no column that names or links to the asker.** The only link is `tender_questions.published_qa_id`, readable by the asker and the host. Every bidder reads every published Q&A.

- Publication is in batches the runner chooses, so the time of publication does not point to the question time.
- The runner cannot publish a Q&A that still contains the asker's organisation name: the **module-owned** guard `containsOrganisationName(text, invitedBidderNames)` (not a platform guard) runs on `question_text` and returns `422 QA_NAMES_ASKER`. It is a guard rail, as `MONEY_IN_TEXT` is. The control is the structural split.
- An answer that changes the documents is marked `addendum_required` and links to the addendum that carries the change.

**Addenda.** `tender_addenda` (TND): `ref` (`ADD-...`), `issue_id` (the new `tender_issues` row), `summary_en`, `summary_ar`, `new_bid_deadline` NULL, `new_clarification_deadline` NULL, `issued_at`, `issued_by`. Issuing an addendum, in one transaction:

1. Creates a new `tender_issues` row and its items (new revisions and the baseline sets they supersede).
2. Increments `tenders.current_issue_no`. If `new_bid_deadline` is set it must be later than the old one (`422 DEADLINE_MOVE_EARLIER`).
3. Creates one `tender_addendum_acks` row per active invitation, `status = pending`.
4. Marks every submitted bid with `issue_no_basis < current_issue_no` as `stale_basis`.
5. Publishes `tender.addendum_issued` and plans notifications to all bidders (section 8.3).

For a `subcontract` tender, step 3 writes no rows and nothing is sent. The runner sends the addendum outside the app. A bid entered against an older issue is flagged `stale_basis` until the runner enters a new version, or the evaluator clears or disqualifies it.

**Acknowledgement** (not for `subcontract` tenders). `tender_addendum_acks` (TND): `addendum_id`, `bidder_org_id`, `status` (`pending`, `acknowledged`), `acknowledged_by`, `acknowledged_at`. **A bid cannot be submitted** while any addendum is `pending` for the bidder (`422 ADDENDUM_NOT_ACKNOWLEDGED`, with the addendum refs). A **stale** submitted bid is flagged and the bidder gets a warning. It must either re-submit or **re-confirm** (acknowledge, state that the bid stands, no new content) before the deadline. An unconfirmed stale bid at the deadline is opened with the flag `stale_basis`, and the evaluator must clear or disqualify it. The system warns the runner when an addendum is issued within `addendum_min_days` of the deadline (a tenant setting, no built-in value) and offers to extend, as Federal Art. 19(3) requires "when needed".

### 4.8 Comparison

**Roles in evaluation.** `evaluator` scores technical criteria and cannot see prices. `employer`, `runner`, `pmc` and `pqs` see prices after the commercial opening.

**Technical.** `tender_evaluations` (TND): `stage` (`technical`, `commercial`), `status` (`open`, `submitted`, `approved`), `report_document_job_id` NULL, `chair_participant_id`. `tender_scores` (TND): `evaluation_id`, `bid_id`, `criterion_id`, `evaluator_user_id`, `score`, `pass`, `note`, `submitted_at`.

- **Blind scoring.** An evaluator sees only its own scores until it has submitted all of them. The chair sees all scores after every evaluator submitted. This is an industry practice (UNVERIFIED as a UAE rule). It is a policy rule in the module, enforced by the repository's query, because scoring is not secret from the host at the database level.
- A bid can be **technically qualified** or **disqualified** (with a reason from a closed list: `non_responsive`, `fails_pass_fail_criterion`, `incomplete_documents`, `bond_invalid`, `other` with note).
- The technical result is a report generated by an ADR-0017 job, reviewed in the engine template `tendering.technical_qualification` (section 6).

**Commercial.** A security-invoker read model `bid_comparison` (a view over `bid_boq_lines`, `tender_boq_items`, `bid_normalisations` and `bids`) gives, for each BOQ line and each **technically qualified** bid: the bidder's rate and amount, the lowest compliant rate, the spread from the lowest, and flags (`missing`, `unpriced`, `qualified`, `abnormally_low` and `abnormally_high` against the optional estimate). Everything in it is CON(tender): only the commercial roles can read it. An evaluator or a bidder reads zero rows.

**Normalisation** (`bid_normalisations`, CON(tender)): `bid_id`, `boq_line_id` NULL, `kind` (`arithmetic_correction`, `omission_added`, `exclusion_priced`, `qualification_priced`, `provisional_sum_adjusted`, `alternative_excluded`, `programme_adjustment`, `other`), `amount_minor` (signed), `currency`, `source` (`system` for arithmetic, `evaluator`), `entered_by_participant_id`, `note`. The system writes the `arithmetic_correction` rows itself (recomputed quantity times rate against the stated amount). An evaluator treats each `bid_qualifications` row: `accept`, `price_in` (adds a normalisation row), `reject` (disqualifies) or `clarify` (creates a `bid_clarification_requests` row to that bidder only). **A normalisation can change the ranking. It never changes what the bidder submitted:** `bid_boq_lines` is insert-only.

**Ranking.** The module computes `normalised_total = submitted_total + sum(normalisations)` for each qualified bid, and the rank:

- `lowest_compliant`: ascending normalised total.
- `weighted`: `technical_score_pct × weight_technical + price_score_pct × weight_commercial`, with `price_score_pct = lowest_normalised / this_normalised × 100`. The method and weights are in the tender documents (Federal Art. 22(4)-(5)). **The module does not apply a method the tender did not announce.**
- Output is a ranking and the reasons, written to `tender_recommendation_commercial`. A human chooses the recommended bidder, which need not be rank 1 but then needs a reason (Dubai Art. 35 allows the next lowest "if more compliant" with a reasoned decision).

**Bid clarification requests** (`bid_clarification_requests`, TND): evaluator question to one bidder, `body`, `answer_body`, `status`. The bidder can answer text and files (for a `subcontract` tender the runner records the answer it received), but **cannot change prices or quantities** through it. An answer that changes a price is refused by the evaluator as a new submission (`422 BID_CHANGE_AFTER_OPENING`). Government rules on negotiation (Dubai Arts. 35 and 36) are UNVERIFIED for private clients.

**Evaluation report.** A document job (`tender_evaluation_report`, `commercialScope: tender`) renders the technical and commercial comparison for the employer. The file is CON(tender): only the commercial roles can read it. A version without prices is not produced in R1.

### 4.9 Award

**The recommendation.** `tender_recommendations` (TND): `recommended_bid_id`, `reason_en`, `reason_ar` (no amounts, guard `MONEY_IN_TEXT`), `status`, `evaluation_report_ref`. `tender_recommendation_commercial` (CON(tender)): `recommended_total_minor`, `normalised_rank`, `estimate_minor` NULL, `reason_commercial` (price-bearing text).

**Approval** is the ADR-0014 template `tendering.award` (section 6). The approver is a participant of class `developer` (the owner, or the PMC under its delegated authority, PR #62). The **commercial** block is `{scope: {kind: 'tender', id}, facts: {recommendedTotalMinor}, thresholds: {pmcAuthorityMinor}}` (request RQ-3, because the engine's block names `contractId`, and no contract exists before award).

**Award execution.** The engine's `onClosed` handler, with outcome `approved`, runs `TenderAward.execute(tx, ...)` **inside the approving participant's transaction**. This matters: Amendment 4's contract trigger requires `app.participant_id` of a `developer`-class participant to create a `main` contract (`contract_stamp_creator`). A subcontract award runs in the contractor-side approver's transaction. Steps, all in one transaction:

1. **Appoint the winner as a participant.** `Participants.appoint(tx, {orgId, partyType, appointedByParticipantId, contractedByParticipantId})` (spec 01 §5.5, a tenancy port). Type: `main_contractor` for `main_contract` and `mep_contract` (with an attribute `discipline_scope` for MEP), `domestic_subcontractor` for `subcontract`. For the owner's two kinds the first administrator is the bid's `bid_contact_user_id`. A `subcontract` award appoints a `record_only` participant: no user and no administrator (L-061).
2. **Create the contract header** (class WSH, **no amounts**): `kind` `main` for the owner's two kinds and `subcontract` for the third, with `contract_form`, `reference`, `title` from the tender and `parent_contract_id` for a subcontract. The header's `created_by_participant_id` is the approver (stamped by the trigger). See RQ-4 for the owner's MEP contract.
3. **Create the contract parties.** Through the definer function `add_contract_party(...)`: `employer` and `contractor` (the two contracting participants), and the `engineer`, `pmc` and `pqs` rows copied from the tender's `tender_party` roles. A subcontract gets only employer (the main contractor) and contractor (the subcontractor).
4. **Write the contract value** (CON(contract)): `tender_award_sum` (`contract_id`, `currency`, `awarded_total_minor`, `source_tender_id`, `source_bid_id`) and the winner's priced lines as `tender_award_boq_lines` (`contract_id`, `item_no`, `description`, `uom`, `quantity`, `rate_minor`, `amount_minor`). Spec 05's `boq` module reads them through its port in R2 (spec 05 P-09). The tender-scope rows stay where they are.
5. **Bind the baseline.** `BaselineSets.bindToContract(tx, {contractId, setIds, role: 'contract_documents'})`: the frozen tender baseline sets become the contract baseline (PR #69 section 2.13.1). The priced BOQ is **not** a baseline file for non-parties: the set carries the quantities-only file, and the priced version is CON (PR #69 Q-14). Disputes later cite the **frozen sets and their hashes**.
6. **Close the other bids and invitations.** Every other bid gets `disposition = 'unsuccessful'` (written in the approver's transaction, section 4.5) and its invitation's `access_state` becomes `closed`. The winner's invitation becomes `closed` too, because the winner now acts as a participant.
7. **Create the outcome notices** (none for a `subcontract` tender; `tender_outcome_notices`, TND, one per bidder: `outcome` `awarded` or `not_successful`, `notice_text`, `created_at`).
8. **Advance the stage.** For a `main_contract` tender: `ProjectStages.advance(tx, 'award', {evidence})`. A `mep_contract` or `subcontract` award does not move the stage.
9. **Publish** `tender.awarded` and `contract.created` (ids only).

**What the winner gets.** It is a participant with the contract parties row. It can read the contract value and its own priced BOQ as a contract party. The winner reads no other bid. A subcontract winner has no login, so the main contractor holds its records.

**What unsuccessful bidders keep** (`main_contract` and `mep_contract`). They read their own outcome notice and nothing else from the tender. **Records are retained** by the host under the tender's retention setting: all bid ciphertext and rows, the opening record, the comparison, the recommendation, the engine instance and the audit trail. Nothing is deleted at award.

**Notifying unsuccessful bidders** (never for `subcontract`) is an ADR-0015 notification class `tender.outcome` planned by the planner from the `tender.awarded` event. Plan-time authorisation uses `canView(recipient, tender_outcome_notice)`, which is a **narrow** rule (the notice is addressed to the recipient's organisation and exists). This works after access ends. A planner whose rule were "recipient can view the tender" would suppress the notice, because access closed in the same transaction. This is request RQ-8.

**Cancel and re-tender.** The runner can cancel before award with a reason. The employer approves a cancellation when the tender is past `closed`. After cancellation no envelope can be opened (Federal Law 11/2023 Art. 21(1), which allows cancellation **before the submission deadline**). Cancelling a tender **after** it has closed is **our own rule for private clients**: it needs the employer's approval and a reason. Whether a government client may cancel after the deadline is UNVERIFIED (the Executive Regulations were not read). A re-tender is a **new** tender that refers to the old one (`supersedes_tender_id`, a nullable column on `tenders`). Bidders get a fresh invitation.

### 4.10 Retention, legal hold and purge (B5)

- **Setting.** `tenders.retention_years` (integer NOT NULL). **Default 10**, counted from the award or cancellation date. No UAE period for tender records was found (section 3), so the default is a **leader decision aligned with the 10-year audit-log period (D-14)**, to be confirmed by counsel (Q-T2). A client profile may raise it. It cannot go below the audit period for the records the audit log refers to.
- **What the purge removes.** After the period, the **purge job** `tender_retention_purge` (a daily repeatable job, ids only) removes, for each eligible tender: all `bid_envelopes` ciphertext and wrapped data keys, the bid rows and their CON(tender) children of **unsuccessful and withdrawn** bids, the sealed files (the originals of late receipts with their wrapped keys included), the `bid_receipts` rows, the Q&A rows and the invitation rows. It then asks the key-management port to **schedule destruction of the tender key** (a `scheduleDestroy` call, request RQ-13), which makes any copy of **never-opened** ciphertext in a backup unreadable (crypto-shredding, ADR-0019). **It protects only envelopes that were never opened.** Once an envelope is opened its content is rows in plaintext tables and files re-wrapped under the project's normal storage key, so destroying the tender key does nothing for them. Those leave backups only by **backup expiry** plus the **re-purge on restore** below.
- **What it keeps.** For the **winning** bid: the `bids` row, its opened rows (`bid_boq_lines`, `bid_qualifications`, `bid_securities`, `bid_technical_answers`, `bid_normalisations`), its files (now under the normal storage key), the awarded rows `tender_award_boq_lines` and `tender_award_sum`, and the frozen tender baseline sets. They follow the **contract's** retention, because they are contract documents. Also kept whole, under the contract's retention: the opening record, the evaluation report, the recommendation and the award instance. **These decision records still contain the unsuccessful bidders' totals** (opening record, comparison in the report), so the purge removes the bids' own rows and files, not the figures quoted inside the decision records. The audit log keeps identifiers and hashes only (D-14).
- **The clock for a tender that is neither awarded nor cancelled.** The period runs from the award or cancellation date. **An open tender is never purged.** A tender with no award or cancellation for longer than the tenant's `tender_idle_alert_days` (a setting, no built-in value) is reported to its runner and to the host administrator by a notification. A host administrator who finds it abandoned cancels it (reason `abandoned`), which starts the clock. The purge job does not cancel anything itself.
- **Demo adapter.** The env-key demo adapter creates a **random key per tender**, wraps it under the demo master key, and stores the wrapped key in the key table. `scheduleDestroy(keyId)` **deletes the wrapped key**, so the retention test (a purged tender's unopened ciphertext cannot be decrypted) runs in the demo and in CI with no cloud provider.
- **Personal data (D-14).** Bid contacts and evaluator names are personal data. A PDPL erasure request against a person is answered by pseudonymising `bid_contact_user_id`, `entered_by` and the evaluator ids on retained rows, not by deleting the bid.
- **Legal hold.** `tenders.legal_hold` (boolean, set by the host administrator with a reason, audited) blocks the purge. A tender with an open grievance or dispute can be held.
- **Backups.** Restoring a backup must not resurrect purged tenders: ADR-0019's restore procedure re-runs the purge job after a restore. For opened data that re-purge, and backup expiry, are the **only** protection (see the crypto-shredding limit above).
- **Tests:** (1) a tender past its period is purged except the winning bid and the decision records; (2) a tender on hold is not purged; (3) an open tender is never purged and is reported after `tender_idle_alert_days`; (4) a restored backup that contains a purged tender is purged again by the restore procedure, and the restored **unopened** ciphertext cannot be decrypted because the wrapped key is gone; (5) the restored **opened** rows are removed by the re-purge, not by key destruction (the test asserts the rows exist before the re-purge and do not after).

### 4.11 Concurrency and idempotency

- **One row lock per tender, taken first by every writer of tender state.** Issue, addendum issue, **cancel, evaluation start, recommendation and the engine decision**, bid save-draft, submit, replace, withdraw and reconfirm (every `seal_bid_envelope` action), the tick close, opening confirmation, `write_opened_rows` and award all take `SELECT ... FOR UPDATE` on the `tenders` row **first**, before any child row. Both templates, `tender_award` and `tender_technical_qualification`, register **`lockRecord` returning the `tenders` row lock** (ADR-0014 D8: lock (1) on every path), so the order is always **tender, then instance, then step**. Two requests on one tender therefore serialise.
- **Submit against the deadline: one clock, the database's** (bidder tenders; a `subcontract` entry follows the receipt rules of section 4.5). The expensive work happens **before** any lock: the application encrypts the envelope and parses and validates the BOQ (at upload and again in memory when the bidder presses submit). Then `seal_bid_envelope` takes the `tenders` row lock, reads `clock_timestamp()` and checks it is before `bid_deadline` **in that same transaction**, and inserts. The closing tick takes the **same** lock, so **whichever transaction holds the lock first wins**: a submit that gets the lock after the deadline gets `422 BID_DEADLINE_PASSED`, and a tick that gets it first closes the tender. There is no "in flight" state, no request-start timestamp and no grace period. `received_at` is `clock_timestamp()` read under the lock (not `now()` or `statement_timestamp()`, which are fixed at the start of the transaction or statement and would let a lock-delayed submit through). The UI warns the bidder as the deadline approaches and states that the server clock decides.
- **Submit against an addendum.** An addendum takes the lock, so a submit either commits before it (and is flagged `stale_basis`) or after it (and is refused `ADDENDUM_NOT_ACKNOWLEDGED`). It never commits against a half-issued package.
- **Serial numbers** are assigned under the same lock, so two bids never get one `serial_no`.
- **Opening.** `POST .../openings` for an envelope kind that is already `opened` returns `422 OPENING_ALREADY_DONE`. A second confirmation by the same user is idempotent (the unique key is `(opening_id, user_id)`). The confirmation that reaches the quorum runs `TenderSeal.open` and `write_opened_rows` in **their own transaction** under the lock. A concurrent confirmation waits, finds the opening done, and returns the same record. **If `TenderSeal.open` fails** (a key-provider outage, a failed unwrap), the transaction rolls back, **no opened row is written**, the opening stays `awaiting_quorum` with its confirmations kept, `pm.tender.opening_attempts_total{result="failed"}` counts it, and the next confirmation or `POST .../openings/{openingId}/retry` runs it again. Nothing is half-opened.
- **Idempotency-Key (R6).** Required on every `POST` of section 7: issue, addendum issue, invitation, question, bid submit, withdraw, reconfirm, opening, confirmation, opening retry, normalisation and recommendation. A retried **bid submit** with the same key replays the stored `2xx` and does not allocate a second serial number. A retried **confirmation** replays. A retried **open** that already committed replays the stored response. A `retry` on an opening that is already `opened` returns `422 OPENING_ALREADY_DONE`. The route contracts declare `idempotency: 'required'` and the stored response is the receipt (`envelopeReceiptSha256`, `serialNo`, never content).
- **Optimistic concurrency.** Every `PATCH` and every command on a versioned record uses `If-Match` (R2). The tender header, the evaluation row and the recommendation carry `row_version`.

## 5. State machines

### 5.1 Tender

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> issued: issue (package frozen, invitations sent)
    issued --> closed: deadline reached (system tick)
    issued --> cancelled: cancel
    closed --> technical_opened: technical opening confirmed (two_envelope)
    closed --> opened: opening confirmed (single)
    closed --> cancelled: cancel
    technical_opened --> opened: commercial opening confirmed
    technical_opened --> cancelled: cancel
    opened --> evaluating: evaluation started
    evaluating --> recommended: recommendation submitted
    recommended --> evaluating: approval returns it (revise_and_resubmit)
    recommended --> awarded: owner approves, award executed
    recommended --> cancelled: owner rejects and cancels
    awarded --> [*]
    cancelled --> [*]
```

| Transition | Who | Guard (own 422 code) |
| --- | --- | --- |
| draft to issued | Runner (`tender_package:issue`) | At least one item and every item `IFT` (`ITEM_NOT_ISSUED_FOR_TENDER`); BOQ present when a BOQ is required (`TENDER_PACKAGE_EMPTY`); criteria set; `bid_validity_days` set; `bid_deadline` in the future; at least one invitation; stage in the matrix (`STAGE_GATE_CLOSED`) |
| issued to closed | System tick at `bid_deadline` | Database clock |
| closed to technical_opened or opened | Openers (quorum) | Section 4.6 (`OPENING_TOO_EARLY`, `OPENING_QUORUM_NOT_MET`, `TENDER_CANCELLED`) |
| opened to evaluating | Runner | At least one bid opened |
| evaluating to recommended | Runner | Every submitted bid has a disposition; technical scoring submitted by all evaluators (`EVALUATION_INCOMPLETE`); the recommended bid is qualified (`RECOMMENDATION_NOT_COMPLIANT`) |
| recommended to awarded | The award instance closing `approved` | Engine outcome. The handler executes section 4.9 |
| any open state to cancelled | Runner, with employer approval past `closed` | Reason required |

`STEP_NOT_OPEN` (409) comes only from the engine when a decision targets a step that is not open.

### 5.2 Bid

The **`status`** column is seal-only: `draft` to `submitted` (before the deadline; a `subcontract` entry, until the opening) to `opened` (at opening), and `draft` or `submitted` to `withdrawn` before the deadline. After the deadline a bid cannot be withdrawn by the bidder (forfeiture rules belong to the bond, spec 05). The **`disposition`** column, written by `pm_app` and only on an `opened` bid, runs `qualified` or `disqualified`, then `ranked`, then `awarded` or `unsuccessful`. The two columns never share a writer.

| Transition | Guard |
| --- | --- |
| draft to submitted | Invitation active and `acknowledged` (`BIDDER_NOT_ELIGIBLE`; a `subcontract` entry goes straight to `submitted`, needs only an active invitation and skips the addendum check); `clock_timestamp() < bid_deadline`, read after the tender lock is held (`BID_DEADLINE_PASSED`; for a `subcontract` entry the guard is instead that the tender is not yet opened and `receivedAt` is not after the deadline, section 4.5); no pending addendum ack (`ADDENDUM_NOT_ACKNOWLEDGED`); BOQ complete and quantities unchanged (`BID_INCOMPLETE`, `BID_QUANTITIES_ALTERED`); required bond details present when `bid_security_required` (`BID_SECURITY_MISSING`) |
| submitted to withdrawn or replaced | Before the deadline. For a `subcontract` entry: received on time, recorded before the opening |

### 5.3 Invitation, question and addendum acknowledgement

- **Invitation:** `invited` to `acknowledged` or `declined` or `lapsed` (at the deadline with no response; for a `subcontract` tender the runner records `declined`, and `lapsed` means no bid was received on time. The tick does not mark it at the deadline: the request that makes the first opening does, as `pm_app`). `access_state` is `active` until award or cancel, then `closed`.
- **Question:** `asked` to `answered` (published) or `rejected_out_of_scope` (with a reason shown to the asker only) or `withdrawn`.
- **Addendum acknowledgement:** `pending` to `acknowledged`.

## 6. Workflow use (ADR-0014)

Two record types, registered at boot with `registerRecordType`:

| Record type | Template key | Steps (in order) | Notes |
| --- | --- | --- | --- |
| `tender_technical_qualification` | `tendering.technical_qualification` | `chairReview` (permission `tender_evaluation:review`), then `employerNoObjection` when `facts.envelopeMode = two_envelope` (`tender_award:approve`) | Used for `two_envelope`. Approving it lets the commercial envelope of the **qualified** bidders be opened. Outcomes: `approved`, `revise_and_resubmit`. No deemed outcome |
| `tender_award` | `tendering.award` | `pqsCheck` (when `facts.hasPqs`; `tender_evaluation:review`), `pmcApproval` (when `commercial.recommendedTotalMinor` is not above `threshold.pmcAuthorityMinor` and `facts.hasPmc`; `tender_award:approve`), `employerApproval` (always when the PMC step does not apply, else not; `tender_award:approve`) | The shape follows ADR-0014 D10. The template holds **no amount**. Outcomes: `approved`, `rejected`, `revise_and_resubmit`, `request_clarification`. `signature_required` on the approval steps (U-14). Step-up required (D6). **Maker-checker:** `actor_not: ["instance.submitter"]` on every approval step, so the runner who recommends cannot approve. No `allow_deemed` (money, D2) |

Facts in `factsPublic`: `tenderKind`, `envelopeMode`, `hasPqs`, `hasPmc`, `evaluationMethod`, short codes only. The engine **instance and plan of `tender_award` is a commercial instance** (D9): it is granted only to organisations on the tender's commercial `tender_party` rows, so a non-member never learns an owner-approval step exists. For a subcontract tender that means the consultant and the client cannot see the instance (L-039). The work items of the approvers use `work_item_con`. Titles carry no amounts.

**`onClosed(approved)`** executes the award (section 4.9). **`onReturned`** with `revise_and_resubmit` puts the tender back to `evaluating`. **`onStepCancelled`** revokes the instance grants. All hooks are idempotent and throw on failure so the transaction rolls back (ADR-0014 D1).

## 7. API

Conventions: `docs/api/conventions.md`. Project routes sit under `/v1/projects/{projectId}` (R5). Every `POST` that creates or commands requires `Idempotency-Key` (R6). Every `PATCH` and command on a versioned record requires `If-Match` (`428 PRECONDITION_REQUIRED` if missing, `409 STALE_VERSION` if stale). Lists are keyset-paginated. Permissions are `resource:action` and are requests until the catalogue has them (section 13).

### 7.1 Host side (`pm_app`)

| Route | Permission | Notes |
| --- | --- | --- |
| `POST /tenders`, `GET /tenders`, `GET /tenders/{tenderId}`, `PATCH /tenders/{tenderId}` | `tender_package:create`, `view`, `edit` | Draft only for `PATCH` |
| `PUT /tenders/{tenderId}/party` | `tender_package:edit` | Replaces the `tender_party` set through the definer function |
| `POST /tenders/{tenderId}/boq-imports` | `tender_package:edit` | Starts the import job. Result under the project's jobs |
| `POST /tenders/{tenderId}/items`, `DELETE /tenders/{tenderId}/items/{itemId}` | `tender_package:edit` | Draft only |
| `PUT /tenders/{tenderId}/criteria` | `tender_package:edit` | Draft only |
| `POST /tenders/{tenderId}/invitations`, `DELETE .../invitations/{invitationId}` | `tender_invitation:create`, `edit` | |
| `POST /tenders/{tenderId}/issue` | `tender_package:issue` | Freezes the baseline sets, allocates `ref`, creates the key, sends invitations |
| `POST /tenders/{tenderId}/cancel` | `tender_package:cancel` | Reason required |
| `POST /tenders/{tenderId}/meetings`, `PATCH .../meetings/{meetingId}`, `PUT .../meetings/{meetingId}/attendance` | `tender_package:edit` | |
| `GET /tenders/{tenderId}/questions`, `POST .../questions/{questionId}/answer`, `POST .../questions/{questionId}/reject` | `tender_clarification:view`, `answer` | Answer creates a draft Q&A |
| `POST /tenders/{tenderId}/published-qas/publish` | `tender_clarification:publish` | Publishes a batch |
| `POST /tenders/{tenderId}/addenda`, `POST .../addenda/{addendumId}/issue` | `tender_addendum:create`, `issue` | |
| `GET /tenders/{tenderId}/addenda/{addendumId}/acks` | `tender_addendum:view` | Who has acknowledged |
| `POST /tenders/{tenderId}/openings`, `POST .../openings/{openingId}/confirmations`, `POST .../openings/{openingId}/retry`, `GET .../openings/{openingId}` | `tender_bid:open` (the retry needs it too, plus a fresh step-up) | Step-up on confirmations. `GET` of the record is allowed to any `tender_party` member |
| `GET /tenders/{tenderId}/bids` | `tender_bid:view` | Before opening: ids, `serial_no`, status and receipt time only (no content, no bidder name for non-runner roles) |
| `GET /tenders/{tenderId}/bids/{bidId}` | `tender_bid:view` | After opening only (`422 BID_SEALED` before) |
| `GET /tenders/{tenderId}/comparison` | `tender_price:view` | The `bid_comparison` read model |
| `POST /tenders/{tenderId}/evaluations`, `PUT .../evaluations/{evaluationId}/scores`, `POST .../evaluations/{evaluationId}/submit` | `tender_evaluation:create`, `score`, `review` | |
| `POST /tenders/{tenderId}/bids/{bidId}/normalisations` | `tender_price:edit` | CON(tender) |
| `POST /tenders/{tenderId}/bids/{bidId}/clarification-requests` | `tender_evaluation:create` | |
| `POST /tenders/{tenderId}/recommendation` | `tender_award:recommend` | Starts the `tender_award` instance. Decisions use the engine route `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions` |
| `POST /tenders/{tenderId}/invitations/{invitationId}/bid`, `.../bid/files`, `.../bid/withdraw` | `tender_bid:create`, `withdraw` | `subcontract` tenders only, runner only. Enters or withdraws a bid received, with `receivedAt`, channel, `receivedBy`, the original and, after the deadline, a reason (section 4.5); a repeat of the first is a new version. The catalogue gives these actions to the bidder alone today (section 13.3) |
| `GET /stage`, `POST /stage/reopen` | `project_stage:view`, `reopen` | Section 2.1. `advance` is a port, not a route |

### 7.2 Bidder side (`pm_bidder`)

These routes serve `main_contract` and `mep_contract` tenders. A `subcontract` tender answers `404 NOT_FOUND` on all of them.

| Route | Permission (class `bidder`) | Notes |
| --- | --- | --- |
| `GET /v1/me/tender-invitations` | `tender_invitation:view` | Across projects of the caller's organisation. Tenant-level `me` route (conventions 1.2 rule 3) |
| `POST /v1/projects/{projectId}/tenders/{tenderId}/invitation/acknowledge`, `.../decline` | `tender_invitation:edit` | |
| `GET .../tenders/{tenderId}` and `GET .../issues`, `GET .../issues/{issueNo}/items`, `GET .../items/{itemId}/download`, `GET .../boq-items` | `tender_package:view` | Only issues up to the current one |
| `GET .../published-qas`, `GET .../meetings` | `tender_clarification:view`, `tender_package:view` | |
| `POST .../questions`, `GET .../questions` | `tender_clarification:create`, `view` | Own questions |
| `GET .../addenda`, `POST .../addenda/{addendumId}/acknowledge` | `tender_addendum:view`, `edit` | |
| `GET .../boq-template` | `tender_bid:create` | Starts the XLSX template job |
| `PUT .../bid/draft`, `POST .../bid/files`, `POST .../bid/submit`, `POST .../bid/withdraw`, `POST .../bid/reconfirm`, `GET .../bid` | `tender_bid:create`, `edit`, `submit`, `withdraw` | The bidder reads its own bid (`TenderSeal.readOwn`) |
| `GET .../clarification-requests`, `POST .../clarification-requests/{id}/answer` | `tender_bid:edit` | |
| `GET .../outcome` | `tender_invitation:view` | Allowed **after** access closes |

A bidder cannot use any other project route: the database role has no grant (D4), and the policy service refuses the principal kind on every resource outside the `bidder` ceiling.

### 7.3 Problem codes added to `packages/contracts`

All `422` unless stated. `409` is used only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS` (R3). A missing or hidden id in a path or a scoping query is `404 NOT_FOUND`; in a body it is `422 REFERENCE_INVALID` (R4).

| Code | Status | Title | When |
| --- | --- | --- | --- |
| `STAGE_GATE_CLOSED` | 422 | Stage does not allow this action | The project stage is not in the resource's `allowedStages` (section 2.2). Body names the resource and the stage |
| `STAGE_TRANSITION_BLOCKED` | 422 | Stage change not allowed | A stage guard (G1 to G5) is not met, or the reopen rule forbids it |
| `ITEM_NOT_ISSUED_FOR_TENDER` | 422 | Item is not issued for tender | A revision without the `IFT` code or not in the published container |
| `TENDER_PACKAGE_EMPTY` | 422 | Tender package incomplete | No items, no BOQ where required, or no criteria |
| `TENDER_NOT_DRAFT` | 422 | Tender can no longer be edited | The tender is past `draft` |
| `TENDER_NOT_OPEN_FOR_BIDS` | 422 | Tender is not open for bids | Status is not `issued` |
| `TENDER_CANCELLED` | 422 | Tender was cancelled | No opening or bid action after cancellation |
| `BIDDER_NOT_ELIGIBLE` | 422 | Bidder cannot bid on this tender | Invitation not active or not acknowledged |
| `BID_DEADLINE_PASSED` | 422 | Bid deadline has passed | Judged by `clock_timestamp()` read after the tender lock is held, in the same transaction as the write. A request that arrived before the deadline but got the lock after it is refused. Not used for `subcontract` entries |
| `RECEIPT_TIME_IN_FUTURE` | 422 | Time of receipt is in the future | A `subcontract` entry with `receivedAt` after the database clock |
| `LATE_ENTRY_REASON_REQUIRED` | 422 | A reason is needed | A `subcontract` entry or receipt made after the deadline without a reason |
| `BID_ORIGINAL_MISSING` | 422 | The original is not attached | A `subcontract` entry without the company's original |
| `TENDER_ALREADY_OPENED` | 422 | Bids have been opened | A `subcontract` entry or withdrawal after the first opening |
| `OPENING_SET_CHANGED` | 422 | Bids changed during the opening | The versions that count are not those that were decrypted. The opening starts again |
| `BID_SEALED` | 422 | Bid is sealed | A host read of bid content before its opening |
| `BID_INCOMPLETE` | 422 | Bid is incomplete | Missing priced lines. The body lists line numbers (to the author only) |
| `BID_QUANTITIES_ALTERED` | 422 | Bid changed a quantity or unit | Quantities differ from the issued BOQ |
| `BID_SECURITY_MISSING` | 422 | Bid security details missing | `bid_security_required` and no bond details |
| `BID_CHANGE_AFTER_OPENING` | 422 | Bid cannot change after opening | A clarification answer that changes a price |
| `ADDENDUM_NOT_ACKNOWLEDGED` | 422 | Addendum not acknowledged | Lists the addendum refs |
| `DEADLINE_MOVE_EARLIER` | 422 | Deadline cannot move earlier | An addendum set an earlier deadline |
| `CLARIFICATION_WINDOW_CLOSED` | 422 | Clarification period has ended | After `clarification_deadline` |
| `QA_NAMES_ASKER` | 422 | Published answer names the asker | `containsOrganisationName` matched |
| `OPENING_TOO_EARLY` | 422 | Opening is before the deadline | Database clock |
| `OPENING_QUORUM_NOT_MET` | 422 | Opening quorum not met | Fewer distinct confirmations than required |
| `OPENING_ALREADY_DONE` | 422 | Envelope already opened | A second opening of the same envelope kind |
| `EVALUATION_INCOMPLETE` | 422 | Evaluation is incomplete | Scores or dispositions missing |
| `RECOMMENDATION_NOT_COMPLIANT` | 422 | Recommended bid is not qualified | The recommended bid is disqualified or not qualified |
| `NORMALISATION_NOT_ALLOWED` | 422 | Role may not enter price adjustments | A role without `tender_price:edit` |
| `MONEY_IN_TEXT` | 422 | Free text contains a monetary amount | Existing platform code (PR #79). Also applied to bidder-authored text |

`403 FORBIDDEN` is for a missing permission or a bidder on a non-bidder resource. Each code is registered in `packages/contracts` with this status and title, and a contract test fails if a route returns a code that is not registered.

## 8. Events, ports, notifications, audit

### 8.1 Events produced (thin, ADR-0013: ids and status only)

| Event | Payload | Consumers |
| --- | --- | --- |
| `project.stage_changed` | `projectId`, `from`, `to` | Dashboards, progress, the matrix cache |
| `tender.issued` | `tenderId`, `kind`, `issueNo` | `tender_party`-scoped consumers only: notifications (invitations), search for members |
| `tender.addendum_issued` | `tenderId`, `addendumId`, `issueNo` | Notifications |
| `tender.qa_published` | `tenderId`, `qaId` | Notifications |
| `tender.closed` | `tenderId` | Runner reminder, opening prompt |
| `tender.opened` | `tenderId`, `envelopeKind` | Evaluation work items |
| `tender.recommended` | `tenderId`, `instanceId` | Engine (already in-transaction), notifications |
| `tender.awarded` | `tenderId`, `contractId`, `participantId` | `tender_party`-scoped consumers only: notifications (`tender.outcome`) |
| `contract.created` | `contractId`, `kind` | **Project-wide consumers** (the WSH contract header, no amounts): contracts, dashboards, spec 02 baseline, spec 03 (the baseline programme prompt) |
| `tender.cancelled` | `tenderId` | Notifications |

**Every `tender.*` event reaches only `tender_party`-scoped consumers (N5).** Project-wide consumers (dashboards, progress, the matrix cache) never read a `tender.*` event. They read the WSH tile `tender_project_summaries` for owner-run tenders and the `contract.created` event of the WSH contract header, and nothing else, so a subcontract tender is invisible to them. **Events about CON(tender) records are CON** (ADR-0015 D5 and ADR-0013): the envelope carries ids and status, and is consumed only by `tender_party`-scoped consumers. No event carries a price or a bidder name. The bidder's identity appears in no event of a tender whose bids are sealed.

### 8.2 Ports

**Provided:** `ProjectStages.advance(tx, to, evidence)` and `ProjectStages.current(projectId)`; `Tenders.get(tenderId)` (ids, kind, status) for dashboards. **Required:**

| Port | From | Use |
| --- | --- | --- |
| `NumberingService.allocateNumber` | platform (R8) | Tender, addendum and Q&A refs (bid refs are derived in the definer) |
| `WorkflowEngine` | ADR-0014 | Section 6 |
| `Planner` events | ADR-0015 | Section 8.3 |
| `DocumentJobs.request(commercialScope)` | ADR-0017 | BOQ template, opening record, evaluation report |
| `BaselineSets.freeze`, `BindToContract` | document control (PR #69) | Section 4.4 and 4.9 |
| `KeyManagement.wrap`, `unwrap` | ADR-0012 | Section 4.6 |
| `Participants.appoint`, `ContractParty.add` | tenancy and spec 05 | Section 4.9 |
| `Blockers` | blocker register | **Not used.** A tender has no blockers in R1 |
| Attachments pipeline | ADR-0007 | Sealed files, item files |

### 8.3 Notifications (ADR-0015)

Classes, all produced by the planner from the events above: `tender.invitation` (to the invited organisation's `bid_contact_user_id` and its tender users), `tender.addendum` (**mandatory** for bidders: cannot be muted), `tender.qa_published`, `tender.deadline_reminder` (to bidders with no submitted bid, at 7 days, 2 days and 1 day before; the offsets are tenant defaults, not constants), `tender.closed`, `tender.opening_due`, `tender.outcome`, `tender.approval_requested` (the engine's work item).

- A `subcontract` tender sends nothing to the companies invited: no `tender.invitation`, `tender.addendum`, `tender.qa_published`, `tender.deadline_reminder` or `tender.outcome`, and no calendar entry or feed (L-061). The main contractor's own `tender_party` members still get theirs.
- A notification to a **bidder** is authorised at plan time by `canView(recipient, tenderRecord)` for the bidder's own organisation (request RQ-8). Rows hold ids, never content (ADR-0015).
- A notification about a **CON(tender)** record goes only to `tender_party` commercial members, through `recipientsFrom: tender_party` (a sibling of `recipientsFrom: contract_party`).
- **Unsuccessful bidders** are told by `tender.outcome`, whose plan-time rule is the narrow notice rule of section 4.9. Notices carry no price. Federal Law 11/2023 Art. 29 gives an unsuccessful supplier the right to ask for the reasons (the 10 business days of Cabinet Resolution 122/2024 Art. 33 is UNVERIFIED by the author, section 3), so the notice names a contact. The design stores no rejection scores.

### 8.4 Audit

Written in the same transaction (R-37): `tender.issued`, `tender.item_added`, `tender.invited`, `tender.addendum_issued`, `tender.qa_published`, `bid.submitted` (hash of the ciphertext, no content), `bid.entered_late`, `bid.received_late`, `bid.withdrawn`, `tender.opening_confirmed`, `tender.envelope_opened` (per bid, ids only), `bid.disposition`, `tender.recommended`, `tender.awarded`, `tender.cancelled`, `stage.changed`. The audit log keeps ids and hashes only (D-14).

**Titles and scope labels** of a tender never go into an audit entry or a log line. An entry names
the fields that changed, never their text.

**Open for the slice that builds the audit read route.** The client's tenant administrator and
read-only auditor hold `audit_log:view` over the whole tenant, and neither the client, the PMC nor a
consultant may learn that a subcontract tender exists (RULINGS section 18). That route must leave out
every `tender.*` entry, and every entry whose record is a tender, for a caller who is not on the
tender. Membership is asked in the database (`public.is_tender_member`), and the route needs a test
with the host company's auditor.

### 8.5 Attachments, signatures, documents, search

- **Attachments (L-016).** Tender items, Q&A, addenda and meeting minutes accept ADR-0007 attachments. Bid files are sealed (section 4.5).
- **Signatures (U-14).** The approval steps of `tendering.award` need a signature event. The opening record is signed by the openers' confirmations.
- **Search (U-02).** The package, addenda and published Q&A are searchable by host members and by the bidders of the tender. Bid content, sealed files and every CON(tender) row are **excluded from the index** until a CON policy for search exists (HANDOVER: CON records stay out of search).
- **AI hints (ADR-0008 Amendment 2).** Sealed files are never sent to the assistant or the hint pipeline. After opening, the hint pipeline may read tender files only under the project's opt-in setting and only by the roles that may read the file.

## 9. Money visibility

The two bidder columns apply to `main_contract` and `mep_contract` tenders. An invited subcontractor reads nothing.

| Data | Client (employer) | PMC, PQS | Lead consultant (runner) | Other consultants, evaluators | Main contractor | Bidder (own) | Other bidders |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Package, addenda, published Q&A | Yes | Yes | Yes | Yes (consultants through grants, evaluators through `tender_party`) | No before award (it is a bidder, not yet) | Yes | Yes |
| Who was invited | Yes | Yes | Yes | No | No | Own row only | No |
| A question and who asked it | Yes | Yes | Yes | No | n/a | Own only | No |
| Sealed bid before opening | No | No | No | No | n/a | Own (author) | No |
| Bid content after opening (technical) | Yes | Yes | Yes | Evaluators: yes | n/a | Own | No |
| **Bid prices after opening** | Yes | Yes | Yes | **No** | n/a | Own | **No** |
| Normalisation, ranking, estimate | Yes | Yes | Yes | **No** | n/a | **No** | **No** |
| Evaluation report (file) | Yes | Yes | Yes | **No** | n/a | **No** | **No** |
| Award sum and awarded BOQ lines | Yes (employer on the contract) | Yes | Yes (engineer on the contract) | **No** | Winner: yes | Winner: yes | **No** |
| Outcome notice | n/a | n/a | n/a | n/a | n/a | Own | **No** |

For a **subcontract tender**, the only `tender_party` rows are main-contractor participants. The client, the PMC, the consultants and the supervision team see **no** tender row, no price, no bidder name and no instance. The consultant learns of a subcontractor's schedule through the WSH records and the `Blockers` port after award, never through this module (L-039). The subcontract itself then follows spec 05.

The project-visible tile `tender_project_summaries` (WSH) shows, for owner-run tenders only: kind, title, status, `bid_deadline`, `current_issue_no` and the **count** of submitted bids (never names, never amounts). It feeds the owner's timeline (L-045). A subcontract tender writes no row.

## 10. Tests and acceptance criteria

### 10.1 Isolation tests (the ones the owner will ask about)

| # | Test |
| --- | --- |
| IS-0 | On a `subcontract` tender no invited company can get a principal: the resolver refuses, `tenders_for_user()` lists nothing, and no notification or feed entry is planned |
| IS-1 | As `pm_bidder`, `SELECT` from every table in the registry that is not a bidder-readable tender table fails or returns zero rows. The test iterates the registry, so a new table is covered on the day it lands |
| IS-2 | Two bidders on one tender. Bidder A cannot read B's `bids`, `bid_envelopes`, `tender_questions`, `tender_invitations`, acknowledgements or clarification requests. Bidder B's published Q&A of A's question carries nothing that names A |
| IS-3 | Before opening, as `pm_app` with every role, `SELECT ciphertext` and `SELECT wrapped_dek` fail on `bid_envelopes`. `bid_boq_lines`, `bid_qualifications`, `bid_securities` have no rows. As the **host administrator** and as the **tenant administrator**, the same |
| IS-4 | An `INSERT` into `bid_boq_lines` before opening fails on the trigger, and `write_opened_rows` called before the deadline, without a quorum, or for a second time fails inside SQL |
| IS-5 | An evaluator reads zero rows from every CON(tender) table and from `bid_comparison` |
| IS-6 | In a **subcontract** tender, the client, PMC, lead consultant and supervisor read zero rows from every tender table and the engine instance, and the project summary has no row |
| IS-7 | After the award of a `main_contract` or `mep_contract` tender, an unsuccessful bidder reads only its outcome notice. A request for any other tender route returns `404 NOT_FOUND` (R4) |
| IS-8 | For those two kinds, the winner as a participant reads the contract value and its own lines, and no other bid |
| IS-9 | A `contract_party` of the awarded contract that is not on the tender's commercial `tender_party` set cannot read the tender-scope bid rows |

### 10.2 Behaviour tests and acceptance criteria

| # | Criterion |
| --- | --- |
| AC-1 | A project in `appointment` has no active lead consultant. Creating a drawing is refused `STAGE_GATE_CLOSED`. After a lead consultant is active the stage is `design` and the drawing is allowed |
| AC-2 | In `design`, a daily log create is refused `STAGE_GATE_CLOSED` and an RFI from a contractor is refused. The matrix test of section 2.3 asserts every row |
| AC-3 | Issuing a tender moves a `design` project to `tender`. Awarding a `main_contract` tender moves it to `award`. A `construction` project with a new `mep_contract` tender stays in `construction` |
| AC-4 | A drawing revision without `IFT` is refused `ITEM_NOT_ISSUED_FOR_TENDER`. Issuing freezes a `baseline_sets` row of kind `tender`. No second register table exists |
| AC-5 | A bidder user of an invited organisation sees only that tender's issues, items, Q&A and own rows. A user of a non-invited organisation gets `404 NOT_FOUND` |
| AC-6 | A bid whose transaction gets the tender lock at or after `bid_deadline` (by `clock_timestamp()`) is refused `BID_DEADLINE_PASSED`, even if the request arrived earlier or the client clock is earlier. Withdraw, replace and save-draft follow the same rule. This is the rule for bidder tenders; `subcontract` entries follow AC-25 to AC-27 |
| AC-7 | A bid with a missing priced line is refused `BID_INCOMPLETE` and lists the line numbers. A bid that changes a quantity is refused `BID_QUANTITIES_ALTERED` |
| AC-8 | An addendum issued after a bid was submitted marks the bid `stale_basis`. Submitting a new bid before acknowledging is refused `ADDENDUM_NOT_ACKNOWLEDGED`. Re-confirming clears the flag |
| AC-9 | An addendum cannot move the deadline earlier (`DEADLINE_MOVE_EARLIER`). A later deadline is accepted and every bidder gets a mandatory notification |
| AC-10 | A bidder question after `clarification_deadline` is refused. A published Q&A has no column or join that returns the asker. `containsOrganisationName` blocks a publish that names it |
| AC-11 | Opening before the deadline fails `OPENING_TOO_EARLY`. One confirmation is `OPENING_QUORUM_NOT_MET`. Two confirmations by the same user count once. Two distinct users open the bids in serial order and the opening record lists serial numbers, bond status, unpriced items and reservations |
| AC-12 | In `two_envelope` mode, the commercial envelope of a bidder that failed the technical stage stays sealed. A direct call to `TenderSeal.open` for its envelope fails |
| AC-13 | After a tender is `cancelled`, no envelope can be opened |
| AC-14 | The comparison shows, per BOQ line, the lowest rate and a flag for each missing, unpriced or qualified line. A `price_in` treatment adds a normalisation row and changes the normalised total, not the submitted total |
| AC-15 | `weighted` ranking applies exactly the announced weights. Changing weights after issue is possible only by addendum |
| AC-16 | The runner who recommends cannot approve the award (`SEGREGATION_OF_DUTIES`). The PMC approves up to its limit and the owner above it |
| AC-17 | Award, in one transaction: the winner becomes a participant, a WSH contract header exists with no amount column, `contract_party` has employer, contractor and engineer, a CON `tender_award_sum` and the winner's lines exist, the baseline sets are bound, the other bids are `unsuccessful`, the invitations are `closed`, and the stage is `award`. A forced failure in step 5 rolls back all of it |
| AC-18 | Every unsuccessful bidder gets one outcome notification (the planner dedupes on redelivery) and reads its notice after access has closed |
| AC-19 | The fitness test finds no money column in a WSH, TEN or TND table and no nullable `tender_id` or `contract_id` on a CON table |
| AC-20 | No outbox event, notification row, work item title or audit field of a CON(tender) record contains an amount or a bidder name |
| AC-21 | A subcontract tender run by the main contractor: the runner invites by name, enters each bid, and open, evaluate and award work with only contractor-side participants. No user, invitation, notification or feed entry is created for an invited company, and the award creates no user. Before the deadline the person who typed a bid reads back only that it was received. A correction is a new version. A consultant request returns `404 NOT_FOUND` |
| AC-22 | The tick job closes a tender at the deadline. A tender restarted tick is idempotent |
| AC-23 | Race: a cancel and an opening confirmation that would open the same tender run concurrently. One wins under the tender lock. If the cancel wins, `write_opened_rows` fails `TENDER_CANCELLED` and nothing opens. If the open wins, the cancel is refused |
| AC-24 | Race: an approver's engine decision and a runner's new recommendation run concurrently. They serialise on the tender lock (tender, then instance). A decision against a recommendation that was superseded is refused, and the award never executes against a stale instance |
| AC-25 | `subcontract`: a bid received before the deadline and entered after it, before the opening, is accepted. Without a reason it fails `LATE_ENTRY_REASON_REQUIRED`, without the original `BID_ORIGINAL_MISSING`. It is marked entered late, `bid.entered_late` is in the audit chain, the opening record lists it, and it is evaluated |
| AC-26 | `subcontract`: a bid received at or after the deadline, also from a company with no other bid, is recorded as late and not refused. No envelope is written, its original is sealed under the tender key and never opened, it is not ranked or counted in `min_bidders`, and it does not replace an on-time version. The opening record lists it in the section of late entries and late receipts, with no serial number if the company has no bid |
| AC-27 | `subcontract`: `receivedAt` in the future fails `RECEIPT_TIME_IN_FUTURE`. After the first opening every entry, correction, withdrawal and late receipt fails `TENDER_ALREADY_OPENED`. An entry, a replacement or a withdrawal made while an opening is decrypting makes `write_opened_rows` fail `OPENING_SET_CHANGED`, and the retry uses the new set |
| AC-28 | `subcontract`, entries typed in the wrong order: the bid received on Tuesday is typed first and the one received on Monday second. Both are stored, and Tuesday's counts, is decrypted and is evaluated. A withdrawal received on Monday and typed last withdraws nothing. A withdrawal received on Wednesday leaves no version that counts, even if it is typed before Tuesday's bid |

### 10.3 Mutation checks for the independent reviewer

Remove the `TO pm_bidder` scoping and IS-2 must fail. Add a grant on `bid_envelopes.ciphertext` to `pm_app` and IS-3 must fail. Drop the opening-status trigger and IS-4 must fail. Add an `OR` branch to a CON(tender) policy and the policy lint must fail. Call `unwrap` from a new module and the static check must fail.

### 10.4 Observability

Counters and spans, with names the observability ADR lists explicitly: `pm.tender.bids_submitted_total`, `pm.tender.opening_attempts_total{result}`, `pm.tender.late_bid_rejected_total`, `pm.tender.envelope_unwrap_total{kind}`, `pm.tender.stage_gate_refused_total{stage,resource}`. A log line for an opening carries `tenderId`, `openingId` and the count, never a name or an amount. An alert fires on any `envelope_unwrap` outside an opening or a `readOwn`.

## 11. Demo seed (one tender, three bidders)

The demo project is **Larkspur Heights Tower** (`docs/design/demo-seed/`). The seed owner adds a file `14-provisional-tender.yaml` (slots 06, 12 and 13 belong to the organisation, responsibility and emergency files) with this content (a proposal; the seed checker and schema are not changed here). Names are fictional and already in `02-parties.yaml` where possible. Every price is synthetic.

```yaml
# Demo tender for the MEP package of Larkspur Heights Tower (synthetic data only).
schema_version: 1
tenders:
  - id: 'tnd-mep-package'
    kind: 'mep_contract'
    title: 'MEP installations package'
    runner: 'lead-alder-finch'          # consultant runs the tender
    employer: 'dev-cedar-plateau'
    pqs: 'qs-brasswell'
    envelope_mode: 'two_envelope'
    bid_deadline_day: -430               # relative to the sandbox clone day
    bid_validity_days: 120
    currency: 'AED'
    items:
      - { kind: 'drawing', ref: 'LHT-MEP-001', code: 'IFT' }
      - { kind: 'specification', ref: 'SPEC-MEP-15', code: 'IFT' }
      - { kind: 'boq', lines: 6 }
    bidders:
      - id: 'bid-palmcool'
        company: 'dom-palmcool-mep'      # existing seed organisation
        technical: 'qualified'
        total_aed: 4180000
        qualifications: ['excludes builder work in connection (priced in at 62000)']
      - id: 'bid-bluefin'
        company: 'bidder-bluefin-services'   # new fictional company, guest
        company_name: 'Bluefin Mechanical Services LLC'
        technical: 'qualified'
        total_aed: 3990000
        qualifications: ['one unpriced line', 'commissioning excluded (priced in at 95000)']
      - id: 'bid-saltmarsh'
        company: 'bidder-saltmarsh-engineering'
        company_name: 'Saltmarsh Engineering Contracting LLC'
        technical: 'disqualified'        # fails a pass-fail criterion: commercial envelope stays sealed
        total_aed: 3610000
    clarifications:
      - { asker: 'bid-bluefin', published: true, addendum: 1 }
    addenda: [{ no: 1, moves_deadline_days: 7 }]
    outcome: { awarded: 'bid-palmcool', approved_by: 'pmc-northgate' }
```

After the award, the demo visitor who entered as Bluefin (`not_successful`) sees the tender in the "Outcomes" list and can open **only** the outcome notice, and any other tender route answers `404 NOT_FOUND`. The story the demo shows: the lowest price (`bid-saltmarsh`) was never opened because it failed the technical stage. After normalisation, `bid-bluefin` (3,990,000 + 95,000 + the priced unpriced line) is compared with `bid-palmcool` (4,180,000 + 62,000), the consultant recommends the better-value bid, and the PMC approves it within its limit. A visitor entering as Palmcool sees only its own bid and the package. As Bluefin it sees its own outcome notice. As the consultant it sees all three technical bids, and as the developer it sees the prices.

## 12. Slice plan

| Slice | Contents | Depends on |
| --- | --- | --- |
| T-0 | `projects.stage`, `project_stage_transitions`, the `ProjectStages` port, A10 and the stage matrix with the two tests | API core, policy service |
| T-1 | Tender header, `tender_party`, `TND` class, `pm_bidder` role, `tender_project_summaries`, IS-1 | ADR-0005 Amendment 5 (RQ-1) |
| T-2 | Package: items from document control, baseline freeze, quantities-only BOQ import, criteria, invitations | PR #69 slice DC-1 (baseline sets) |
| T-3 | Clarifications, published Q&A, addenda, acknowledgements, the notification classes | ADR-0015 |
| T-4 | Bids: drafts, sealed envelopes, files with `sealed = true`, submit, withdraw, template job; the runner's entry of subcontract bids (`seal_received_bid`, `bid_receipts`), tests AC-21 and AC-25 to AC-28 on entry. Mutation: drop the future-time check or the tender-status check from `seal_received_bid` and AC-27 fails | ADR-0007, ADR-0012 port, ADR-0017 |
| T-5 | Sealing and opening: quorum, `TenderSeal.open`, the opening record with the late entries (AC-25 to AC-28) | T-4 |
| T-6 | Evaluation: scores, technical report, comparison view, normalisation, ranking | T-5 |
| T-7 | Award: engine templates, execution transaction, outcome notices, tests AC-16 to AC-18 | ADR-0014, spec 05 ports |
| T-8 | Subcontract kind and its isolation tests (IS-0, IS-6, AC-21), no bidder logins (L-061), demo seed | T-7 |

Each slice is one PR within the size limit of the standards, with its own migration and restore note.

## 13. Open questions, requests and spec edits

### 13.1 Questions for the owner (business)

| # | Question | Proposal |
| --- | --- | --- |
| Q-T1 | May the owner tender the MEP package separately **after** the main contractor started? The design allows it (stage `construction`) | Yes, as L-045 says |
| Q-T2 | How long must tender records be kept? No UAE period was found | Default 10 years from award or cancellation, aligned with the audit log (D-14), a leader decision to be confirmed by counsel (section 4.10) |
| Q-T3 | Government clients (Dubai Law 12/2020 Art. 32(a)) open bids **in public** and read the prices. Our rule says bidders never see each other's bids. Do we support a public read-out mode for government clients? | Not in R1. Add `public_readout` for a client that is bound by that law, with the leader's ruling lifted for that tender only |
| Q-T4 | Minimum number of bidders. Many clients want three | A tenant setting with a warning, not a block |
| Q-T5 | Should unsuccessful bidders get their own scores or only a notice and a contact? | Notice and contact in R1. The reasons-on-request right (Federal Art. 29) is handled by the runner outside the app |

### 13.2 Questions and requests for the leader (technical)

| # | Request |
| --- | --- |
| RQ-1 | **ADR-0005 Amendment 5.** (a) A class `TND` for tender-scoped tables, with role-scoped policies and the role `pm_bidder`, which has no grant on any project table. (b) CON gains a scope key: `contract_id` **or** `tender_id`, never both and never nullable, with `tender_party` as the membership. (c) The fitness test iterates the registry as `pm_bidder` (IS-1). (d) A third role `pm_seal`, and `pm_seal_received` for `subcontract` entry, that **owns** the two seal definer functions and is never logged into or switched to (no second `SET LOCAL ROLE`), with a policy `TO pm_seal` on each sealed table carrying tenant and tender predicates only and no FORCE exception (R10). Without it, bidders must be participants and the WSH rows are exposed to them |
| RQ-2 | **Policy service.** Condition A10 "stage allows", generated `allowedStages` data, a principal kind `bidder` with its own ceiling (a party class `bidder`, which is a tender guest and not a participant), and a startup failure for a resource without a stage entry |
| RQ-3 | **ADR-0014 D9.** The `commercial` block takes `scope: {kind: tender or contract, id}` so an award can be planned before a contract exists. The instance grants follow the scope's membership |
| RQ-4 | **Spec 05.** Confirm that a project can have **more than one** `main` contract (the owner's direct MEP contractor, L-045), with a `scope_label`. Add `commencement_date` (guard G4). Name the CON table for the contract sum, or accept `tender_award_sum` and `tender_award_boq_lines` as its R1 rows |
| RQ-5 | **Tenancy.** A port `Participants.appoint` callable from an award transaction in the approver's session, and a guest bidder organisation with its first administrator as `bid_contact_user_id` (a `subcontract` award appoints a `record_only` participant instead) |
| RQ-6 | **Spec 02.** Seed the suitability code `IFT` ("issued for tender"). Add the port `BaselineSets.freeze` and `bindToContract` and the link table `contract_baseline_sets` (WSH). Confirm that a tender drawing issue needs no `copy` grant, because the bidder reads files through the tender item |
| RQ-7 | **ADR-0007.** A record-owner authoriser for attachments (`canView(principal, ownerRecord)`), the `sealed` upload mode (scan, then encrypt with a supplied data key, no preview, index or AI), and re-wrapping the data key at opening |
| RQ-8 | **ADR-0015.** A recipient kind `bidder` and a plan-time rule that works when access has closed (the notice rule). `recipientsFrom: tender_party` |
| RQ-9 | **ADR-0017.** `commercialScope` gains `tender`, with the same visibility as the CON(tender) policy |
| RQ-10 | **Threat model.** Add a sealed-bid item (residual risk of section 4.6), the early-unwrap alert, and the `pm_bidder` grant test |
| RQ-11 | **Integration map.** Event ids for the eight events of section 8.1. A new notification class list |
| RQ-13 | **ADR-0012 key port and ADR-0019.** A `scheduleDestroy(keyId)` call on the key-management port for crypto-shredding, the purge job's restore rule, and the env-key demo adapter's role in the tender contract tests |
| RQ-12 | **Clock.** The deadline rule uses the database clock. State the NTP requirement for the database host in ADR-0012 |

### 13.3 Catalogue requests (spec 01 section 3.3)

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

No permission below is used until the catalogue has it.

| Resource | Actions | Release | Notes |
| --- | --- | --- | --- |
| `tender_package` | `view`, `create`, `edit`, `issue`, `cancel` | R1 | Runner. `view` also for bidders (class `bidder`) |
| `tender_invitation` | `view`, `create`, `edit` | R1 | |
| `tender_clarification` | `view`, `create`, `answer`, `publish` | R1 | `create` is the bidder's question |
| `tender_addendum` | `view`, `create`, `issue`, `edit` | R1 | `edit` is the bidder's acknowledgement |
| `tender_bid` | `view`, `create`, `edit`, `submit`, `withdraw`, `open` | R1 | `view` for host roles after opening |
| `tender_evaluation` | `view`, `create`, `score`, `review` | R1 | |
| `tender_price` | `view`, `edit` | R1 | High-sensitivity (S1). Commercial roles only |
| `tender_award` | `view`, `recommend`, `approve`, `reject` | R1 | |
| `project_stage` | `view`, `reopen` | R1 | |

For `subcontract` tenders the runner (main contractor staff) also needs to enter and withdraw the bids received: a catalogue request on `tender_bid:create` and `withdraw`.

Role bundles: `tender_runner` (consultant), `tender_evaluator` (technical only, **no** `tender_price`), `tender_employer` (owner, PMC, PQS), `tender_bidder` (class `bidder`).

### 13.4 Spec edits this design needs

- **Spec 01:** add the stage model and the A10 condition to §3.2 and §5.5; add the catalogue rows above; add the party class `bidder` and the principal kind `bidder` to §3.7 and PARTIES; add `pm_bidder`, `pm_seal` and `pm_seal_received` to §4.6; add `projects.stage`.
- **Spec 02:** `IFT` suitability code; `BaselineSets` ports; add tender drawing issue to §2.13.1 with the tender-scoped download rule; Q-14 answered (quantities-only file is the baseline item, the priced file is CON).
- **Spec 05:** rename the contractor-side `tender` resource and entity to `bid_pursuit`; rewrite the §5.2 RFQ text so `rfq` with `purpose = subcontract` is this engine's `subcontract` kind and `purpose = tender` becomes `estimating` (supplier quotes during a contractor's bid pursuit); amend glossary C-5 and C-31 accordingly; add `commencement_date`; accept the contract-sum rows of §4.9 or name the table; add multiple `main` contracts.
- **ADR-0005, 0007, 0014, 0015, 0017:** the requests RQ-1 and RQ-3 and RQ-7 to RQ-9.
- **Glossary:** `tender`, `tender package`, `bidder`, `addendum`, `opening`, `sealed bid`, `normalisation`, `stage`.

### 13.5 Assumptions to confirm

| # | Assumption |
| --- | --- |
| A-1 | Attachments inherit authorisation from their owner record through an authoriser the owner module registers (ADR-0007), so the tender item can authorise a bidder and the document-control grants are not needed |
| A-2 | Guest organisations and their users are rows in the host tenant (L-043), so an invited bidder needs no tenant of its own and a winner becomes a participant without a data move |
| A-3 | Bidder users can enter by the ordinary sign-in and see a tender picker (`/v1/me/tender-invitations`) before they have any project role |
| A-4 | The key-management port exposes per-tender key ids with no cost model problem at the number of tenders a client runs (tens a year) |
