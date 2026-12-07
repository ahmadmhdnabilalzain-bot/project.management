# Party catalogue (v2 party model)

- **Status:** Draft, proposed by the party-model worker. Release assignments are **proposed, owner sign-off** (business question h). Access modes for authorities and the escrow bank are **owner to confirm** (business question i).
- **Ledger:** L-023 (all parties), L-026 (RBAC plus ABAC), L-038 (every party on a UAE project, each with its own dashboard; being recorded in leader PR #52).
- **Decisions recorded in:** `docs/decisions/0005-multi-tenancy-access-control-and-data-residency.md`, Amendment 4. Spec 01 sections 2, 3.4.1, 3.4.5, 3.6, 4.2, 5.5, 6 and 8.8 carry the rules.
- **Reading order:** section 1 is the model in one page. Section 2 is the catalogue, one table per tier. Section 3 is the dashboard widget catalogue. Section 4 is commercial visibility. Section 5 is the UAE references. Section 6 lists the changes each module spec must make. Section 7 is the self-check.

## 1. The model in one page

1. **Party class** is the access ceiling. There are nine: `developer`, `consultant`, `contractor`, `subcontractor`, `supplier` (the five existing ids, unchanged) and `verifier`, `financier`, `authority`, `operator` (new, because no existing ceiling fits). Spec 01 section 3.4.1 holds one ceiling column per class.
2. **Party type** is the specific appointment, such as `pmc` or `nominated_subcontractor`. Each type belongs to exactly one class, inherits its ceiling and may only **narrow** it (spec 01 section 3.4.5). Specialisms and authority kinds are **attributes** of a type, not new types.
3. **Appointment.** The type lives on `participant`, which is per project. One organisation may hold several participant rows on one project (for example lead consultant and supervision consultant). A user acts as one participant at a time and can switch.
4. **Contract scope.** Every commercial record carries a `contract_id`. A user sees it only if their participant is one of the two contracting parties or holds a role on that contract (table class `CON`, ADR-0005 Amendment 4).
5. **Dashboards.** One dashboard engine. Each party type has a default template of widgets. The landing page is the template filtered by the user's effective permissions.
6. **Access mode.** A party is either a **platform user** (people log in) or **record-only** (the project team tracks its permits, certificates and decisions on its behalf, and nobody from it logs in). In R1 authorities and the escrow bank are record-only.

### 1.1 Class and type map

| Class (ceiling) | Types |
| --- | --- |
| `developer` | `developer` |
| `consultant` | `pmc`, `cost_consultant`, `lead_consultant`, `design_subconsultant` (attribute `specialism`), `supervision_consultant` |
| `contractor` | `main_contractor`, `enabling_contractor` |
| `subcontractor` | `nominated_subcontractor`, `domestic_subcontractor` |
| `supplier` | `supplier`, `manpower_agency` |
| `verifier` | `testing_lab`, `tpi_agency`, `commissioning_agent` |
| `financier` | `escrow_bank` |
| `authority` | `authority` (attribute `authority_kind`) |
| `operator` | `fm_operator` |

**Old ids.** The ids `consultant`, `contractor` and `subcontractor` become class ids. Existing rows migrate to the **default type of their class**, so old data stays valid: `consultant` to `lead_consultant`, `contractor` to `main_contractor`, `subcontractor` to `domestic_subcontractor`, and `developer` and `supplier` to themselves. The migration sets `party_type`, and `party_class` is derived. An administrator can retype a participant afterwards (an audited change).

**Attributes.**

- `specialism` (only on `design_subconsultant`): `structural`, `geotechnical`, `facade`, `acoustic`, `vertical_transport`, `fire_life_safety`, `sustainability`, `bim`. `bim` also covers the BIM Manager. The structural and geotechnical consultants are design sub-consultants with these specialisms. A project may hold several rows, one per firm.
- `authority_kind`: `municipality`, `civil_defence`, `utility`, `telecom`, `planning_or_free_zone`, `other`. The authority itself is a named organisation (see the table in 2.4).

## 2. Catalogue by tier

Column notes. **Appointed by** is the `appointed_by_participant_id` (the participant that appoints and can end the appointment). **Counterparty** is who it signs its contract with (the other `contract_party` on its contract). **R1 mode** is `user` (people log in) or `record` (record-only). **Release** is when the type becomes usable, proposed. Arabic names are drafts for an Arabic reviewer. Widget ids (W01 and so on) are defined in section 3. "Financial" says which commercial records the type sees (section 4 is the rule).

### 2.1 Client and financial tier

| Type id | Name (en / ar) | Class | Appointed by | Counterparty | R1 mode | What it does on the platform | Default widgets | Financial visibility | Release |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `developer` | Developer / Client (Employer) / المطور (صاحب العمل) | `developer` | none (project owner) | main contractor, lead consultant, PMC, cost consultant | user | Approves, monitors, instructs variations, pays. Escrow, sales and handover are spec 05 R4 | W01, W02, W03, W04, W13, W14, W15, W29, W12, W22, W09 | Contracts where it is the employer side: main contract, consultant agreements, PMC and PQS appointments. Not downstream subcontract terms | R1 |
| `pmc` | Project Management Consultant (PMC) / مستشار إدارة المشروع | `consultant` | `developer` | `developer` | user | The client's representative. Manages the lead consultant and the main contractor, reviews and certifies on the client's behalf | W01, W02, W32, W03, W04, W05, W06, W14, W15, W22, W09 | Contract role `pmc` on the main contract and on the consultant agreements it manages. Sees certified amounts, not contractor cost build-ups | R1 |
| `cost_consultant` | Cost Consultant / Quantity Surveyor (PQS) / مستشار التكاليف (مساح الكميات) | `consultant` | `developer` | `developer` | user | Independent of the contractor. Verifies valuations, IPCs and variations for the client | W01, W32, W14, W15, W29, W30, W17 | Contract role `pqs` on the main contract and on each NSC subcontract it is asked to value. Full read of valuations on those contracts | R1 |
| `escrow_bank` | Escrow Account Trustee / Bank / بنك حساب الضمان (الأمين) | `financier` | `developer` (by the escrow agreement) | `developer` | **record** | Releases buyer funds against certified milestones. The project team records the milestone certificates submitted to it and its release decisions | W26 (team view) | Read-only on the milestone and progress certificates submitted for escrow release, and nothing else (when guest access exists, R5) | R1 record, R4 guest read (escrow module is spec 05 R4) |

### 2.2 Design and specialist engineering tier

| Type id | Name (en / ar) | Class | Appointed by | Counterparty | R1 mode | What it does on the platform | Default widgets | Financial visibility | Release |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `lead_consultant` | Lead Design Consultant / Engineer of Record (EoR) / الاستشاري الرئيسي (مهندس السجل) | `consultant` | `developer` | `developer` | user | Registered with the municipality. Issues design, reviews submittals and RFIs, coordinates sub-consultants, approves drawings | W01, W02, W27, W06, W05, W07, W08, W22, W03 | Its own consultant agreement only. Contract role `engineer` on the main contract if the contract names it | R1 |
| `design_subconsultant` | Design sub-consultant (structural, geotechnical, facade, acoustic, vertical transport, fire and life safety, sustainability, BIM) / استشاري تخصصي | `consultant` | `lead_consultant` | `lead_consultant` | user | Designs and reviews inside its `specialism`. Scope is limited by A3 (discipline) | W01, W02, W27, W06, W05, W07 (own discipline) and W28 (sustainability) | Its own agreement with the lead consultant. Sees no client or contractor commercial records | R1 |
| `supervision_consultant` | Supervision Consultant / استشاري الإشراف | `consultant` | `developer` | `developer` | user | Site supervision. Inspects, signs off WIRs and MIRs, raises NCRs, verifies snags. Often the lead consultant (two rows, one organisation), sometimes a separate firm | W01, W02, W07, W08, W11, W04, W22, W09, W10 | Contract role `engineer` or `administrator` on the main contract when named. Certifies quantities, not rates | R1 |

### 2.3 Execution and supply-chain tier

| Type id | Name (en / ar) | Class | Appointed by | Counterparty | R1 mode | What it does on the platform | Default widgets | Financial visibility | Release |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `enabling_contractor` | Enabling Works Contractor (demolition, excavation, shoring and piling) / مقاول الأعمال التمهيدية | `contractor` | `developer` | `developer` | user | Executes before or beside the main contract under its own contract with the client. Same site workflows as a main contractor, scoped to its works | W01, W02, W03, W04, W07, W05, W06, W10, W19, W14 | Its own contract (two parties: client and itself). Nothing about the main contract | R2 |
| `main_contractor` | Main Contractor / المقاول الرئيس | `contractor` | `developer` | `developer` | user | Delivers the works. Submits, requests inspections, applies for payment, manages subcontractors and suppliers | W01, W02, W03, W04, W05, W06, W07, W08, W10, W14, W15, W17, W18, W19, W20, W30 | Main contract, every subcontract and supply order it signs, and its own back-charges. Never the client's other contracts | R1 |
| `nominated_subcontractor` | Nominated Subcontractor (NSC) / مقاول من الباطن معيّن | `subcontractor` | `developer` (nominates), then `main_contractor` (contracts) | `main_contractor` | user | Chosen by the client, managed under the main contractor. Lifecycle: nominated, then contracted (spec 01 section 5.5) | W01, W02, W03, W07, W05, W06, W10, W19, W14 (own account), W18 | Its own subcontract and payment applications. The client sees the nomination, the NSC contract sum, the amounts certified for it in the IPC and its evidence-of-payment status (**proposed, owner to confirm**, section 4.3) | R1 (login). Nomination and subcontract workflow R2 (spec 05) |
| `domestic_subcontractor` | Domestic Subcontractor / مقاول من الباطن | `subcontractor` | `main_contractor` | `main_contractor` | user | Hired and managed by the main contractor. Works inside its packages | W01, W02, W03, W07, W05, W06, W10, W19, W14 (own account) | Its own subcontract only. The client and consultants never see its prices | R1 |
| `supplier` | Supplier / Vendor / المورد | `supplier` | `main_contractor` or `domestic_subcontractor` (the buyer) | the buyer | user (R3) | Delivers bulk materials and long-lead equipment. Receives purchase orders, submits material submittals and delivery notes | W01, W20, W06, W14 (own orders) | Its own purchase orders and invoices only | R3 (existing rule) |
| `manpower_agency` | Manpower Supply Agency / وكالة توريد العمالة | `supplier` | `main_contractor` or a subcontractor | the hirer | user (R3) | Licensed temporary labour. Maintains its workers' records and certificates, receives deployments and timesheet confirmations | W01, W19 (own workers) | Its own supply agreement, timesheets and invoices. Wages of its workers stay private to the agency (class PRV, spec 06) | R3 (spec 06 labour is R2 for the contractor side) |

### 2.4 Inspection, testing and regulatory tier

| Type id | Name (en / ar) | Class | Appointed by | Counterparty | R1 mode | What it does on the platform | Default widgets | Financial visibility | Release |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `testing_lab` | Third-party testing laboratory (cubes, compaction, tensile strength, water) / مختبر فحص مستقل | `verifier` | `main_contractor` or `developer` | the appointer | **record** in R1, user in R2 | Issues test results against samples. R1: the contractor or supervisor records the report and attaches the certificate. R2: the lab uploads results itself | W23, W01 | Its own order only | R2 (login). R1 record |
| `tpi_agency` | Third-party inspection agency (TPI): cranes, hoists, operator licences / جهة تفتيش مستقلة | `verifier` | `main_contractor` | `main_contractor` | **record** in R1, user in R2 | Inspects and certifies plant and operators. Spec 06 plant certificates | W23 (inspections), W10, W01 | Its own order only | R2 |
| `commissioning_agent` | Independent Commissioning Agent (CxA) for LEED, Estidama or Al Sa'fat MEP verification / وكيل التشغيل التجريبي المستقل | `verifier` | `developer` | `developer` | user | Verifies MEP commissioning, witnesses tests, raises deficiencies. Spec 04 tests and commissioning | W24, W28, W11, W01 | Its own appointment only | R3 |
| `authority` | Government authority or utility (see list below) / جهة حكومية أو شركة مرافق | `authority` | `main_contractor` or `lead_consultant` (the applicant) | none | **record** | Issues permits, NOCs, inspections results and completion certificates. The project team tracks each application, fee and decision | W12 (team view) | None. Fees appear on the NOC record only to parties with `noc:view_fee` | R1 record. Guest portal later (R5, owner to confirm) |
| `fm_operator` | Facilities Management (FM) operator / مشغل إدارة المرافق | `operator` | `developer` | `developer` | user | Takes over during testing and commissioning, runs the defects liability period (DLP), receives O&M manuals and the handover pack | W25, W24, W11, W01, W21 | Its own FM agreement only | R3 |

**Authorities covered** (each is an organisation with `party_type = authority` and an `authority_kind`): Dubai Municipality (DM, `municipality`), Department of Municipalities and Transport Abu Dhabi (DMT, `municipality`), Trakhees (`planning_or_free_zone`), Dubai Civil Defence (DCD, `civil_defence`), Abu Dhabi Civil Defence (ADCD, `civil_defence`), DEWA and ADDC (`utility`), Etisalat and du (`telecom`). Other authorities (for example RTA, RERA for escrow and registration) use `other` until a kind is justified.

## 3. Dashboard widget catalogue

A widget declares the permissions it needs (all of them) and the data scope it reads. The widget never reads more than the policy service returns for the user (spec 01 R-63). Widgets are named here so the dashboards design can build on a stable list. Rendering is out of scope.

| Id | Widget | Permission(s) | Data scope |
| --- | --- | --- | --- |
| W01 | My Work | `my_work:read` | the user's own items |
| W02 | Ball in court | `ball_in_court:read` | records waiting on the user's organisation |
| W03 | Progress against plan | `progress:view` | the participant's scope (A2, A4) |
| W04 | Programme health | `schedule:view` | project |
| W05 | Open RFIs | `rfi:view` | records granted to the participant (A2) |
| W06 | Submittals status | `submittal:view` | A2, A3 |
| W07 | Inspections (WIR, MIR) | `wir:view` or `mir:view` | A2, A3, A4 |
| W08 | NCRs | `ncr:view` | A2, A4 |
| W09 | HSE KPIs | `hsekpi:view` | project (developer, PMC) or own organisation |
| W10 | Permits to work | `ptw:view` | A2, A4 |
| W11 | Snags and deficiencies | `snag:view` | A2, A4 |
| W12 | NOC and permit tracker | `noc:view` | project |
| W13 | Contract summary | `contract:view` | `CON`: contracts of the participant |
| W14 | Payment applications and IPCs | `ipc:view` or `subcontract_payment:view` | `CON` |
| W15 | Variations | `variation:view` | `CON` |
| W17 | Retention and bonds | `bond:view` | `CON` |
| W18 | Subcontract status | `subcontract:view` | `CON` |
| W19 | Manpower and attendance | `man_hours:view` | A2 (own organisation) |
| W20 | Deliveries and orders | `po:view` | `CON` |
| W21 | Handover documents | `document:view` | A1, A2 |
| W22 | Meetings and actions | `meeting_action:view` | A1, A2 |
| W23 | Test and inspection results | `labtest:view` | A2 |
| W24 | Testing and commissioning | `tc:view` | project |
| W25 | DLP defects | `dlp:view` | project |
| W26 | Escrow milestones (team view in R1) | `escrow_drawdown:view` | `CON` |
| W27 | Drawing register status | `drawing:view` | A2, A3 |
| W28 | Sustainability and green | `green:view` | project |
| W29 | Cost against budget | `budget:view` | the participant's own budget (PRV) |
| W30 | Delay events and EoT claims | `eot_claim:view` | `CON` |
| W32 | Approval queue with SLA clock | `approval_step:review` | steps assigned to the user or role (A6) |

**Landing rule.** On entering a project the dashboard is the party-type template (the widget ids in the tables above) minus every widget whose permissions the user lacks. The user may personalise (reorder, hide, add from the catalogue) **only within what their permissions allow**. A widget is never shown with partial data to hide its permission gap.

**Project picker.** After login the picker lists every project the identity participates in. It is built from the tenants returned by `tenants_for_identity()` and, in each tenant, the user's `participant` rows through their memberships. Each entry shows project name, host organisation, and **the user's party type on that project** (and the organisation, when the user belongs to several). A user with two participants on one project (for example lead and supervision consultant of the same organisation) sees both and switches between them; the dashboard, My Work and permissions follow the chosen participant. The last choice is remembered per project.

## 4. Commercial visibility (contract scope)

### 4.1 Rule

1. Every commercial record carries `contract_id`: spec 05 contracts, payment applications, IPCs, variations, back-charges and final accounts, and spec 07 invoices, payments and retention on those contracts.
2. A contract has **exactly two contracting participants** (employer side and contractor side) and **zero or more contract roles**: `engineer` or `certifier`, `pmc`, `pqs`, `administrator`.
3. A user sees a contract-scoped record only if their **participant** is a contracting party or holds a role on that contract, **and** they hold the permission.
4. Upstream parties do not see downstream terms. The client never sees main contractor to domestic subcontractor prices.
5. Each organisation's internal finance (payroll, accounting, tax, margins; specs 06 and 07) is private to that organisation (class PRV) and is not a contract record.

### 4.2 Who holds what

- **Contract records** live in the **project's host tenant** (ADR-0005). They are class `CON`.
- **Each party's own ledger** (its books, payroll, tax, bank profile) lives in **that party's own tenant**, if it has one, and is never joined to the host tenant by the database. The two sides meet through exports and projections (the pattern of ADR-0005 Amendment 3, partner statement). A party with no tenant of its own keeps only what it needs as PRV rows in the host tenant, owned by its organisation.

### 4.3 Special cases

| Case | Rule | Status |
| --- | --- | --- |
| NSC (nominated subcontractor) | The client sees the nomination, the NSC contract sum, the amounts certified for the NSC inside the main contractor's IPC, and the evidence-of-payment status. It does not see the full main contractor to NSC account (valuation detail, back-charges, retention terms) | **Proposed, owner to confirm.** FIDIC 1999 Red Book clause 5 has four sub-clauses: 5.1 (definition), 5.2 (objection to nomination), 5.3 (payments to nominated Subcontractors) and 5.4 (evidence of payments). The structure is confirmed by the table of contents in the FIDIC users' guide ([Totterdill, chapter 13](https://www.emerald.com/books/book/15018/chapter/86160471/Chapter-13-Clause-5-RB-Nominated-Subcontractors)). **UNVERIFIED:** the wording of 5.3 and 5.4 (that the Engineer may ask for evidence that the NSC was paid and that the Employer may pay direct on non-payment). FIDIC texts are paid and were not read |
| Escrow bank | Read-only on the milestone and progress certificates submitted for escrow release, and nothing else | Proposed. See section 5 for the law |
| Employer-side roles | `pmc` and `pqs` see the contracts they hold a role on, not every contract of the client | Proposed |
| Same organisation in two roles | Each participant row has its own contract roles. The organisation does not merge them | Rule |

## 5. UAE references

Every claim below has a source or is marked UNVERIFIED. "Accessed" is 2026-12-07.

| Topic | What is stated | Source | Status |
| --- | --- | --- | --- |
| Dubai escrow law | Law No. (8) of 2007 concerns escrow accounts for real estate development in Dubai. Developers selling off-plan keep buyer payments in a project account at an approved bank that acts as escrow trustee | Dubai Legislation Portal, [Law No. (8) of 2007](https://dlp.dubai.gov.ae/Legislation%20Reference/2007/Law%20No.%20%288%29%20of%202007.html) (found by search, **page body not read**) | The title and scope are from search results. **UNVERIFIED:** article-level duties (RERA approval of the bank, periodic statements to RERA, 5 per cent retention after completion) come from press and law-firm summaries. Counsel to confirm |
| Abu Dhabi escrow | Law No. 3 of 2015 regulates off-plan sales and requires a dedicated escrow account with an approved trustee. Law No. 2 of 2025 amended it, and withdrawals wait for 20 per cent completion unless ADREC approves earlier access (Decision No. 24 of 2025) | Search results from law firms ([A&O Shearman](https://www.aoshearman.com/en/insights/abu-dhabis-new-escrow-and-off-plan-sales-regime-from-momentum-to-regulated-delivery), [Al Tamimi](https://www.tamimi.com/law-update/the-real-estate-issue/articles/abu-dhabi-administrative-resolution-no-24-of-2025-new-mechanism-allows-qualifying-developers-earlier-access-to-escrow-funds/)) and the regulator news item ([DMT](https://www.dmt.gov.ae/en/Media-Centre/News/DMT-Issues-Regulatory-Decisions-to-Enhance-Transparency-and-Governance-in-Real-Estate-Sector)) | **UNVERIFIED** against the official gazette text. The regulator news page was not read |
| NSC under FIDIC | See section 4.3 | FIDIC 1999 Red Book clause 5 | UNVERIFIED (wording) |
| Authorities | DM, DMT, Trakhees, DCD, ADCD, DEWA, ADDC, Etisalat and du as permit and certificate issuers | Integration map and `docs/product/modules/02-document-control-and-approvals.md` section 5.1 (NOC lifecycle) | Names are as used in the owner's list. Official pages for each were **not** re-verified in this PR. UNVERIFIED |
| Engineer of Record registration with the municipality | The lead consultant is registered with the municipality | Owner's list | UNVERIFIED. The exact registry and its rules differ by emirate and need the local session to confirm on the official sites |
| Green building schemes | Al Sa'fat (Dubai) and Estidama (Abu Dhabi) are the green-building rating systems that a commissioning agent verifies | Owner's list | UNVERIFIED |

## 6. Per-spec impact list

The leader dispatches follow-ups from this list. This PR edits only spec 01. Section names are those on `main` at the time of writing, and the spec-edit worker confirms them.

| Spec | Section | Change |
| --- | --- | --- |
| 02 Document control | 3.1 (roles) and 8.1 (journeys by party) | Add journeys for PMC, cost consultant, lead consultant, supervision consultant and authority (record-only). Replace the party column keys with party classes where needed |
| 02 | 4.1 `transmittal`, distribution | Recipients are participants (not organisations), so a second participant of one organisation can be addressed separately. Authorities and escrow bank are recipient-only records |
| 02 | 5.1 and 6.1 (permit and NOC lifecycle) | The issuer is a participant of type `authority` with `authority_kind`. Applicant is the appointing participant. Add a "received from authority" evidence step for record-only authorities |
| 03 Planning, progress, meetings | 3.1, 8.1 and the reporting sections | Attendees and distribution use party types. The government progress report names the lead consultant, PMC and supervision consultant separately |
| 04 Quality, HSE, handover | 5.4 and 6.2 (lab test result) | `testing_lab` is a participant (record-only in R1, user in R2). `labtest` rows carry `lab_participant_id` |
| 04 | 5.2 (WIR and MIR) and 3.1 | Supervision consultant is the inspector. Add the TPI as inspector for plant and lifting |
| 04 | 5.7, 5.8 and 5.9 (snagging, TOC, DLP) and 6.7 | `fm_operator` takes the DLP helpdesk. `commissioning_agent` witnesses `tc` tests and raises deficiencies. Both need their ceilings |
| 04 | 6.6 (sustainability) | Commissioning agent and sustainability sub-consultant roles on `green` |
| 05 Commercial | 3.1, 3.4 and every entity in section 4 | Add `contract_id` and the class `CON` tag to contract, IPC, variation, EoT, back-charge, subcontract, subcontract payment, final account entities. Add `contract_party` and `contract_role` |
| 05 | 5.3 (IPC certification) | Certification chain is contract roles: contractor, `pqs` verifies, `engineer` or `pmc` certifies, employer approves. The NSC amounts inside the IPC are exposed to the client as in section 4.3 (owner to confirm) |
| 05 | 5.4 (subcontractor payment certificate) | Separate domestic from nominated flow. NSC: nomination, then contract, then evidence of payment |
| 05 | 5.10 (escrow drawdown) and 5.11 | Escrow bank is a record-only `financier` participant. The bank's release decision is recorded by the developer's team. Read-only guest access later |
| 06 Resources and supply chain | 3.2 (role matrix) and vendor sections (5.10, 6.4) | `supplier` and `manpower_agency` are party types. Manpower agency labour records and deployment (minimal deployment record is already planned for R2). Supplier access starts in R3 |
| 06 | 5.9 (plant and certificate) | TPI is a `verifier` participant that certifies plant and operators |
| 07 Finance and tax | 3.1 and sections 5.1, 5.2 | Invoices, payments and retention carry `contract_id`. A party's internal books are PRV in its own tenant. Payment records between contract parties are `CON` |
| All | permission tables | New resources are not added by this model. The ceilings per class are in spec 01 section 3.4.1. Roles that list a new class must stay inside that class's ceiling |

## 7. Self-check: every party of the owner's list appears

| Owner's item | Type id |
| --- | --- |
| Developer / Client (Employer) | `developer` |
| Project Management Consultant (PMC) | `pmc` |
| Cost Consultant / Quantity Surveyor (PQS) | `cost_consultant` |
| Escrow Account Trustee / Bank | `escrow_bank` |
| Lead Design Consultant / Engineer of Record (EoR) | `lead_consultant` |
| Structural consultant | `design_subconsultant`, specialism `structural` |
| Geotechnical consultant | `design_subconsultant`, specialism `geotechnical` |
| Facade | `design_subconsultant`, specialism `facade` |
| Acoustic | `design_subconsultant`, specialism `acoustic` |
| Vertical Transportation | `design_subconsultant`, specialism `vertical_transport` |
| Fire and Life Safety (Civil Defence approvals) | `design_subconsultant`, specialism `fire_life_safety` |
| Sustainability (Al Sa'fat or Estidama) | `design_subconsultant`, specialism `sustainability` |
| BIM Manager | `design_subconsultant`, specialism `bim` |
| Supervision Consultant | `supervision_consultant` |
| Enabling Works Contractor | `enabling_contractor` |
| Nominated Subcontractors (NSCs) | `nominated_subcontractor` |
| Domestic Subcontractors | `domestic_subcontractor` |
| Suppliers and Vendors | `supplier` |
| Manpower Supply Agencies | `manpower_agency` |
| Third-party testing laboratories | `testing_lab` |
| Third-party inspection agencies (TPI) | `tpi_agency` |
| Independent Commissioning Agent (CxA) | `commissioning_agent` |
| Government authorities and utilities (DM, DMT, Trakhees, DCD/ADCD, DEWA, ADDC, Etisalat/du) | `authority`, one organisation per authority |
| Facilities Management (FM) operator | `fm_operator` |

The main contractor, who anchors the execution tier, is `main_contractor`. 18 types and 8 specialisms cover the 24 items above.

## 8. Open questions for the owner

- **h. Releases per party type.** The release column in section 2 is a proposal. Sign it off with the R1 scope.
- **i. Authority and escrow bank logins.** R1 treats them as record-only (no login). Do you want a read-only guest login for them later, and from which release?
- **NSC visibility.** Confirm that the client sees the nomination, the NSC contract sum, the amounts certified for the NSC and the evidence-of-payment status, and not the full main contractor to NSC account.
