# Party catalogue (v2 party model)

- **Status:** Draft, proposed by the party-model worker. Release assignments are **proposed**. Owner question h is withdrawn (L-044): the leader sets the R1 party set after the lifecycle research in `docs/product/research/uae-project-lifecycle.md` and reconciles this catalogue against it, which may add types (for example an industrial process licensor or an EPC contractor). The escrow bank access mode and the NSC visibility setting are **owner to confirm** (business questions i and m).
- **Ledger:** L-023 (all parties), L-026 (RBAC plus ABAC), L-038 (every party on a UAE project, each with its own dashboard), L-039 (commercial values follow the contract, site status follows the project), L-040 (authorities are record-only, and the owner's four-tier permission hierarchy), L-042 (the app covers start to handover only: no rentals, residents or facility management), L-043 (only a consultant or the project owner hosts a project), L-044 (parties are derived from how UAE construction projects run, start to handover, for residential, industrial and commercial projects). The leader records them in the ledger.
- **Decisions recorded in:** `docs/decisions/0005-multi-tenancy-access-control-and-data-residency.md`, Amendment 4. Spec 01 sections 2, 3.4.1, 3.7, 3.6, 4.2, 5.5, 6 and 8.8 carry the rules.
- **Reading order:** section 1 is the model in one page. Section 2 is the catalogue, one table per tier. Section 3 is the dashboard widget catalogue. Section 4 is commercial visibility. Section 5 is the UAE references. Section 6 lists the changes each module spec must make. Section 7 is the self-check.

## 1. The model in one page

1. **Party class** is the access ceiling. There are nine: `developer`, `consultant`, `contractor`, `subcontractor`, `supplier` (the five existing ids, unchanged) and `verifier`, `financier`, `authority`, `operator` (new, because no existing ceiling fits). Spec 01 section 3.4.1 holds one ceiling column per class.
2. **Party type** is the specific appointment, such as `pmc` or `nominated_subcontractor`. Each type belongs to exactly one class, inherits its ceiling and may only **narrow** it (spec 01 section 3.7). Specialisms and authority kinds are **attributes** of a type, not new types. Each type also has one of the owner's four **tiers** (section 1.2), which is a dashboard and reporting attribute and grants nothing.
3. **Appointment.** The type lives on `participant`, which is per project. One organisation may hold several participant rows on one project (for example lead consultant and supervision consultant). A user acts as one participant at a time and can switch.
4. **Two visibility rules (L-039).** *Commercial values follow the contract:* every commercial record carries a `contract_id`, and a user sees it only if their participant is one of the two contracting parties or holds a role on that contract (table class `CON`, ADR-0005 Amendment 4). *Site status follows the project:* delays, progress, manpower, NCRs, WIRs, HSE events and snags stay visible up the chain (class WSH). A record that mixes both is split.
5. **Dashboards.** One dashboard engine. Each party type has a default template of widgets. The landing page is the template filtered by the user's effective permissions.
6. **Who hosts (L-043).** Only a participant of class `developer` or `consultant` can host a project: the project owner, or a consultant including a PMC. Every other party (contractors, subcontractors, suppliers, verifiers, the bank, authorities, FM) is a guest.
7. **Access mode.** A party is either a **platform user** (people log in) or **record-only** (nobody from it logs in and it has no dashboard). **Authorities are record-only (L-040), and so is the FM operator (L-042):** the main contractor uploads and maintains their permits, NOCs, inspection results and completion certificates, because government will not use an app it has not approved. The escrow bank is record-only by default (owner to confirm). Labs and TPI agencies log in and upload only for the requests assigned to them.

### 1.1 Class and type map

| Class (ceiling) | Types |
| --- | --- |
| `developer` | `developer`, `pmc`, `cost_consultant` (act for the client under delegated authority, L-040) |
| `consultant` | `lead_consultant`, `mep_consultant`, `design_subconsultant` (attribute `specialism`), `supervision_consultant` |
| `contractor` | `main_contractor`, `enabling_contractor` |
| `subcontractor` | `nominated_subcontractor`, `domestic_subcontractor` |
| `supplier` | `supplier`, `manpower_agency` |
| `verifier` | `testing_lab`, `tpi_agency`, `commissioning_agent`, `hotel_operator` |
| `financier` | `escrow_bank`, `insurer_broker`, `bonding_bank` |
| `authority` | `authority` (attribute `authority_kind`), `master_developer` |
| `operator` | `fm_operator` |

**Why PMC and PQS are in the `developer` class (L-040).** The owner places them in the ownership tier: they act for the client and approve budgets, IPCs, variations and milestones. In class `consultant` they would be capped at reviewer powers. In class `developer` they inherit the client ceiling, narrowed per type, and their authority is bounded by a **delegation record** on their `contract_party` role (`delegation_ref`, `approval_limit_minor`). The client keeps final approval wherever the contract says so (an approval step addressed to the client's own participant). Class plus narrowing means a type never exceeds its class ceiling. The cost of the choice: the `developer` ceiling gains `submittal:review` and `submittal:reject`.

### 1.2 The owner's tiers (L-040)

| Tier | Owner's entities | Types | Primary system interaction |
| --- | --- | --- | --- |
| Ownership | Client, PMC, Cost Consultant (PQS), Escrow Bank | `developer`, `pmc`, `cost_consultant`, `escrow_bank` | Approves budgets, IPCs, variations and high-level milestones |
| Consultancy | Lead Consultant, Architect, Structural, MEP, Specialists | `lead_consultant`, `design_subconsultant` (specialisms), `supervision_consultant` | Reviews drawings, MAS, RFIs, WIRs and NCRs. Issues Engineer's Instructions |
| Execution | Enabling Contractor, Main Contractor, MEP, NSCs, Subcontractors | `enabling_contractor`, `main_contractor`, `nominated_subcontractor`, `domestic_subcontractor` (specialism `mep`, among others) | Submits schedules, WIRs, material requests, manpower logs and IPC claims |
| Verification | 3rd-Party Labs, TPI Agencies, Authorities (DM, DCD, DEWA) | `testing_lab`, `tpi_agency`, `authority` | Uploads test certificates, inspection tags, permits and NOCs |
| Not in the owner's table (**proposed**) | | `supplier`, `manpower_agency`, `insurer_broker`, `bonding_bank` to execution. `commissioning_agent`, `hotel_operator`, `master_developer` and `fm_operator` to verification. Owner to confirm | |

**Interaction terms mapped to the catalogue.**

| Owner's term | Platform record | Spec |
| --- | --- | --- |
| MAS (material approval submittal) | `submittal` of kind MAS (review codes A to D). The `mir` is the inspection of material delivered to site, a different record | 02 §5.3 (`submittal`), 04 §5.2 (`mir`) |
| Engineer's Instruction (EI) | `instruction` of kind EI (and AI), `EI-<project>-<seq>`, with cost, time and scope effect flags. Exists in spec 02 §5.5 for the consultancy tier. **Check:** the permission catalogue has no `instruction` resource, so the spec 02 permission table uses a name that spec 01 §3.3 does not define. The spec-edit pass must add it or map it | 02 §3.1, §4.1, §5.5 |
| Inspection tags (TPI) | `plant_certificate` and the crane and hoist inspection records | 06 §5.9 (plant and certificate), 04 |
| Manpower logs | `man_hours`, `attendance_day` and the daily manpower in the DSR | 06 (workforce), 04 `man_hours`, 03 DSR |
| Test certificates | `labtest` | 04 §5.4 |
| Permits and NOCs | `noc` | 02 §5.1 |

**Old ids.** The ids `consultant`, `contractor` and `subcontractor` become class ids. Existing rows migrate to the **default type of their class**, so old data stays valid: `consultant` to `lead_consultant`, `contractor` to `main_contractor`, `subcontractor` to `domestic_subcontractor`, and `developer` and `supplier` to themselves. The migration sets `party_type`, and `party_class` is derived. An administrator can retype a participant afterwards (an audited change).

**Attributes.**

- `specialism` on `design_subconsultant`: `architecture`, `structural`, `geotechnical`, `mep`, `facade`, `acoustic`, `vertical_transport`, `fire_life_safety`, `sustainability`, `bim`, `landscape`, `interior_design`, `traffic`, `surveying`. `bim` also covers the BIM Manager. A project may hold several rows, one per firm.
- `specialism` on `nominated_subcontractor` and `domestic_subcontractor`: `mep`, `facade`, `fit_out`, `civil`, `other`. A fit-out contractor is a subcontractor with specialism `fit_out`.
- `authority_kind`: `municipality`, `civil_defence`, `utility`, `telecom`, `planning_or_free_zone`, `roads_transport`, `security_regulator` (SIRA in Dubai, relevant to CCTV subcontractors: the lifecycle research lists CCTV design approval as a completion document, [DDA building completion certificate](https://dda.gov.ae/planning-development/construction/inspections-completions/building-completion-certificate), read), `land_department` (off-plan registration and escrow, DLD or ADREC, [DLD Register Project](https://dubailand.gov.ae/en/eservices/register-project/)), `other`. The authority itself is a named organisation (see the table in 2.4).

## 2. Catalogue by tier

Column notes. **Appointed by** is the `appointed_by_participant_id` (the participant that appoints and can end the appointment). **Counterparty** is who it signs its contract with (the other `contract_party` on its contract). **R1 mode** is `user` (people log in) or `record` (record-only). **Release** is when the type becomes usable, proposed. Arabic names are drafts for an Arabic reviewer. Widget ids (W01 and so on) are defined in section 3. "Financial" says which commercial records the type sees (section 4 is the rule).

### 2.1 Client and financial tier

| Type id | Name (en / ar) | Class | Tier | Appointed by | Counterparty | R1 mode | What it does on the platform | Default widgets | Financial visibility | Release |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `developer` | Developer / Client (Employer) / المطور (صاحب العمل) | `developer` | ownership | none (project owner) | main contractor, lead consultant, PMC, cost consultant | user | Approves, monitors, instructs variations, pays. Escrow, sales and handover are spec 05 R4 | W01, W02, W03, W04, W13, W14, W15, W29, W12, W22, W09, W33, W34 | Contracts where it is the employer side: main contract, consultant agreements, PMC and PQS appointments. Not downstream subcontract terms | R1 |
| `pmc` | Project Management Consultant (PMC) / مستشار إدارة المشروع | `developer` | ownership | `developer` | `developer` | user | The client's representative. Manages the lead consultant and the main contractor, reviews and certifies on the client's behalf | W01, W02, W32, W03, W04, W05, W06, W14, W15, W22, W09, W33, W34 | Contract role `pmc` on the main contract and on the consultant agreements it manages, within its delegation (`delegation_ref`, `approval_limit_minor`, kept in the CON table `contract_party_authority`). Sees certified amounts on those contracts, never contractor cost build-ups or subcontract values (L-039) | R1 |
| `cost_consultant` | Cost Consultant / Quantity Surveyor (PQS) / مستشار التكاليف (مساح الكميات) | `developer` | ownership | `developer` | `developer` | user | Independent of the contractor. Verifies valuations, IPCs and variations for the client | W01, W32, W14, W15, W29, W30, W17 | Contract role `pqs` on the main contract and on the consultant agreements it values. Full read of valuations on those contracts. **Never** sees domestic subcontract, supplier or manpower-agency values (L-039). The NSC amounts inside the IPC follow the NSC exception (4.3) | R1 |
| `escrow_bank` | Escrow Account Trustee / Bank / بنك حساب الضمان (الأمين) | `financier` | ownership | `developer` (by the escrow agreement) | `developer` | **record** (default, **owner to confirm**, question i) | Releases buyer funds against certified milestones. The developer's team uploads the bank's milestone release confirmations and records the milestone certificates submitted to it | none (record-only, no dashboard; W26 is on the developer's dashboard) | Read-only on the milestone and progress certificates submitted for escrow release, and nothing else (when guest access exists, R5) | R1 record. R4 guest read if the owner agrees (escrow module is spec 05 R4) |
| `insurer_broker` | Insurer or broker (contractor's all-risks policy) / شركة التأمين أو الوسيط | `financier` | execution (proposed) | `main_contractor` | `main_contractor` | **record** | Issues the contractor's all-risks (CAR) policy and certificates. The project team uploads the policy documents to the `insurance_policy` record (spec 05). Bonds and CAR insurance as universal conditions are UNVERIFIED | none (no dashboard) | None | R1 record |
| `bonding_bank` | Bonding bank (performance bond, advance payment guarantee) / البنك مُصدر الضمانات | `financier` | execution (proposed) | `main_contractor` | `main_contractor` | **record** | Issues bonds and guarantees. The project team uploads them to the `bond` record (spec 05) | none (no dashboard) | None | R1 record |

### 2.2 Design and specialist engineering tier

| Type id | Name (en / ar) | Class | Tier | Appointed by | Counterparty | R1 mode | What it does on the platform | Default widgets | Financial visibility | Release |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `lead_consultant` | Lead Design Consultant / Engineer of Record (EoR) / الاستشاري الرئيسي (مهندس السجل) | `consultant` | consultancy | `developer` | `developer` | user | Registered with the municipality. Issues design, reviews submittals and RFIs, coordinates sub-consultants, approves drawings. May file design-stage permit applications (for example the building permit) through the narrowed `noc` grant (UNVERIFIED, section 5). Issues Engineer's Instructions | W01, W02, W27, W06, W05, W07, W08, W22, W03, W33 | Its own consultant agreement only. Contract role `engineer` on the main contract if the contract names it | R1 |
| `mep_consultant` | MEP Consultant (appointed directly by the owner) / استشاري الكهروميكانيك | `consultant` | consultancy | `developer` | `developer` | user | The owner appoints a main consultant (architecture, structure, civil) and an MEP consultant directly, each with its own consultancy contract and its own design and supervision staff (L-045), or one firm does both (two participant rows). Designs and reviews MEP and may file MEP design-stage approvals (UNVERIFIED, section 5). The contract form decides which consultant acts as the Engineer. A design sub-consultant with specialism `mep` is a different case: it is appointed by the lead consultant or the main contractor | W01, W02, W27, W06, W05, W07, W08, W22, W33 | Its own consultancy agreement only. Contract role `engineer` if the contract names it | R1 |
| `design_subconsultant` | Design sub-consultant (structural, geotechnical, facade, acoustic, vertical transport, fire and life safety, sustainability, BIM) / استشاري تخصصي | `consultant` | consultancy | `lead_consultant` (traditional, FIDIC Red) or `main_contractor` (FIDIC Yellow, design-and-build, EPC). The appointer is an attribute of the appointment | its appointer | user (invited by its appointer) | Designs and reviews inside its `specialism`. Scope is limited by A3 (discipline) | W01, W02, W27, W06, W05, W07 (own discipline) and W28 (sustainability) | Its own agreement with its appointer only. **Appointed by the contractor, it still sees no contractor commercial record**: visibility comes from `contract_party` on its own agreement, never from the appointer or the class. No client or contractor commercial records | R1 |
| `supervision_consultant` | Supervision Consultant / استشاري الإشراف | `consultant` | consultancy | `developer` | `developer` | user | Site supervision. Inspects, signs off WIRs and MIRs, raises NCRs, verifies snags. Often the lead consultant (two rows, one organisation), sometimes a separate firm | W01, W02, W07, W08, W11, W04, W22, W09, W10, W33 | Contract role `engineer` or `administrator` on the main contract when named. Certifies quantities, not rates | R1 |

### 2.3 Execution and supply-chain tier

| Type id | Name (en / ar) | Class | Tier | Appointed by | Counterparty | R1 mode | What it does on the platform | Default widgets | Financial visibility | Release |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `enabling_contractor` | Enabling Works Contractor (demolition, excavation, shoring and piling) / مقاول الأعمال التمهيدية | `contractor` | execution | `developer` | `developer` | user | Executes before or beside the main contract under its own contract with the client. Same site workflows as a main contractor, scoped to its works | W01, W02, W03, W04, W07, W05, W06, W10, W19, W14 | Its own contract (two parties: client and itself). Nothing about the main contract | R1 |
| `main_contractor` | Main Contractor / المقاول الرئيس | `contractor` | execution | `developer` | `developer` | user (covers EPC and design-and-build) | Delivers the works. Submits, requests inspections, applies for payment, manages subcontractors and suppliers | W01, W02, W03, W04, W05, W06, W07, W08, W10, W14, W15, W17, W18, W19, W20, W30, W33, W34 | Main contract, every subcontract and supply order it signs, and its own back-charges. Never the client's other contracts | R1 |
| `nominated_subcontractor` | Nominated Subcontractor (NSC) / مقاول من الباطن معيّن | `subcontractor` | execution | `developer` (nominates), then `main_contractor` (contracts) | `main_contractor` | user | Chosen by the client, managed under the main contractor. Lifecycle: nominated, then contracted (spec 01 section 5.5) | W01, W02, W03, W07, W05, W06, W10, W19, W14 (own account), W18 | Its own subcontract and payment applications. Hidden from the client, PMC and cost consultant by default like any subcontract (L-039). A per-project setting `nsc_client_visibility`, **off until the owner rules (question m)**, can expose the nomination, the NSC contract sum, the certified amounts and the evidence-of-payment status (section 4.5) | R1 login. Nomination and subcontract workflow R2 (spec 05) |
| `domestic_subcontractor` | Domestic Subcontractor / مقاول من الباطن | `subcontractor` | execution | `main_contractor` | `main_contractor` | user | Hired and managed by the main contractor. Works inside its packages | W01, W02, W03, W07, W05, W06, W10, W19, W14 (own account) | Its own subcontract only. The client and consultants never see its prices | R1 |
| `supplier` | Supplier / Vendor / المورد | `supplier` | execution (proposed) | `main_contractor` or `domestic_subcontractor` (the buyer) | the buyer | user (later) | Delivers bulk materials and long-lead equipment. Receives purchase orders, submits material submittals and delivery notes | W01, W20, W06, W14 (own orders) | Its own purchase orders and invoices only | Later (R3, existing rule) |
| `manpower_agency` | Manpower Supply Agency / وكالة توريد العمالة | `supplier` | execution (proposed) | `main_contractor` or a subcontractor | the hirer | user (later) | Licensed temporary labour. Maintains its workers' records and certificates, receives deployments and timesheet confirmations | W01, W19 (own workers) | Its own supply agreement, timesheets and invoices. Wages of its workers stay private to the agency (class PRV, spec 06) | Later (R3) |

### 2.4 Inspection, testing and regulatory tier

| Type id | Name (en / ar) | Class | Tier | Appointed by | Counterparty | R1 mode | What it does on the platform | Default widgets | Financial visibility | Release |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `testing_lab` | Third-party testing laboratory (cubes, compaction, tensile strength, water) / مختبر فحص مستقل | `verifier` | verification | `main_contractor` or `developer` | the appointer | **record** in R1 (the contractor or supervisor uploads for it) | R1: the contractor or supervisor uploads the report and certificate on its behalf. From R2 it logs in and uploads test certificates only for the requests assigned to it (A2, A6) | W23, W01 | Its own order only | R1 record. Login from R2 |
| `tpi_agency` | Third-party inspection agency (TPI): cranes, hoists, operator licences / جهة تفتيش مستقلة | `verifier` | verification | `main_contractor` | `main_contractor` | **record** in R1 (the contractor uploads for it) | R1: the contractor uploads the inspection tags on its behalf. From R2 it logs in and uploads inspection tags (plant and equipment certificates) only for the requests assigned to it. Spec 06 plant certificates | W23 (inspections), W10, W01 | Its own order only | R1 record. Login from R2 |
| `commissioning_agent` | Independent Commissioning Agent (CxA) for LEED, Estidama or Al Sa'fat MEP verification / وكيل التشغيل التجريبي المستقل | `verifier` | verification (proposed) | `developer` | `developer` | user (later) | Verifies MEP commissioning, witnesses tests, raises deficiencies. Spec 04 tests and commissioning | W24, W28, W11, W01 | Its own appointment only | Later (R3) |
| `authority` | Government authority or utility (see list below) / جهة حكومية أو شركة مرافق | `authority` | verification | `main_contractor` or `lead_consultant` (the applicant) | none | **record** (L-040: never invited, never logs in) | Issues permits, NOCs, inspection results and completion certificates. **The main contractor's users upload and maintain every authority record** (permit, NOC, inspection result, completion certificate), naming the issuing authority and the uploader. Authority certificates and NOCs are handover prerequisites (section 6, spec 04) | none (no dashboard; W12 and W34 are on the contractor's and developer's dashboards) | None. Fees appear on the NOC record only to parties with `noc:view_fee` | R1 record |
| `master_developer` | Master developer (master community) / المطور الرئيسي | `authority` | verification (proposed) | `developer` (the plot developer obtains its approval) | none | **record** | Sets plot rules and issues the no-objection certificate and design approvals for plots inside a master community. Tracked like an authority: the main contractor or developer's team uploads its NOCs and approvals. Dubai project registration asks for a main developer NOC where applicable ([DLD Register Project](https://dubailand.gov.ae/en/eservices/register-project/), read in the lifecycle research) | none (no dashboard) | None | R1 record |
| `fm_operator` | Facilities Management (FM) operator / مشغل إدارة المرافق | `operator` | verification (proposed) | `developer` | `developer` | **record** (L-042) | A recipient of handover documents only: O&M manuals, as-builts and training records, delivered by the project team. No login, no dashboard and no facility-management features. The product covers start to handover, with no rentals, residents or facility management | none (no dashboard) | None | Record-only permanently (L-042) |
| `hotel_operator` | Hotel operator (brand standards reviewer) / مشغل الفندق | `verifier` | verification (proposed) | `developer` | `developer` | user (later) | Reviews design and commissioning against brand standards on hospitality projects. Comments and uploads only. **UNVERIFIED** as a general UAE practice (lifecycle research) | W01, W02 | None | Later (R3 or after) |

**Authorities covered** (each is an organisation with `party_type = authority` and an `authority_kind`): Dubai Municipality (DM, `municipality`), Department of Municipalities and Transport Abu Dhabi (DMT, `municipality`), Trakhees (`planning_or_free_zone`), Dubai Civil Defence (DCD, `civil_defence`), Abu Dhabi Civil Defence (ADCD, `civil_defence`), DEWA and ADDC (`utility`), Etisalat and du (`telecom`). Other authorities (for example RTA, RERA for escrow and registration) use `other` until a kind is justified.

### 2.5 R1 party decision (leader, L-044)

Decided from the lifecycle research (`docs/product/research/uae-project-lifecycle.md`, sections 4 and 7). The release column in section 2 follows it.

| Group | Types |
| --- | --- |
| **Login in R1** | `developer`, `pmc`, `cost_consultant`, `lead_consultant`, `mep_consultant`, `supervision_consultant`, `design_subconsultant` (invited by its appointer), `enabling_contractor`, `main_contractor` (covers EPC and design-and-build), `nominated_subcontractor`, `domestic_subcontractor` |
| **Record-only in R1** (another party uploads their documents) | `testing_lab` and `tpi_agency` (login from R2), `authority`, `master_developer`, `insurer_broker`, `bonding_bank`, `escrow_bank` (owner question i) |
| **Later** | `supplier`, `manpower_agency`, `commissioning_agent` (R3), `hotel_operator` (R3 or after) |
| **Record-only permanently** | `fm_operator` (L-042) |

**Designer appointment.** A design consultant is appointed by the lead consultant (traditional contract, FIDIC Red) or by the main contractor (FIDIC Yellow, design-and-build, EPC). The appointer is an attribute of the appointment (`appointed_by_participant_id`), not fixed to `lead_consultant` (spec 01 R-69). The ceiling still holds: the designer stays in class `consultant`, and its commercial visibility comes only from `contract_party` on its own agreement, so a designer appointed by the contractor does not inherit contractor commercial visibility.

**Contract form.** The main contract carries a **contract-form attribute**: `fidic_red`, `fidic_yellow`, `fidic_silver_epc` or `bespoke`. It decides who acts as the Engineer and to whom the designer answers (FIDIC describes Red as employer design with an Engineer, Yellow as contractor design-build, and Silver as EPC with often no Engineer, [FIDIC, which contract to use](https://fidic.org/bookshop/about-bookshop/which-fidic-contract-should-i-use), read in the lifecycle research, which describes the 1999 suite). It is an attribute only. No workflow changes in this PR. Which edition (1999 or 2017) a UAE project uses, and the UAE particular conditions, are UNVERIFIED.

**Considered, not modelled** (out of scope for now): process licensor or technology vendor (industrial only), project-finance lender and its technical adviser, dispute board or adjudicator, legal counsel. The lifecycle research lists them as gaps for later releases.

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
| W26 | Escrow milestones (team view in R1) | `escrow_drawdown:view` | `CON` |
| W27 | Drawing register status | `drawing:view` | A2, A3 |
| W28 | Sustainability and green | `green:view` | project |
| W29 | Cost against budget | `budget:view` | the participant's own budget (PRV) |
| W30 | Delay events and EoT claims | `eot_claim:view` | `CON` |
| W32 | Approval queue with SLA clock | `approval_step:review` | steps assigned to the user or role (A6) |
| W33 | Delays by package or subcontractor | `delay_event:view` | WSH, project-wide (L-039). Shows the time and impact only. No amount, rate or margin-derivable field |
| W34 | Handover dossier checklist (authority certificates and NOCs) | `closeout:view` | project (spec 04 handover prerequisites) |
| W35 | Cross-party blockers (what another party's pending work blocks for me, for example a ceiling not ready blocks a CCTV installation) | `delay_event:view` | WSH, project-wide. Shows the blocking item, its owner, the date and the affected work, never an amount. R1 |

**Aggregate rule (R-65).** A widget computed over contract-scoped rows includes only the contracts the viewer's participant is a party to. W14, W15, W17, W18, W20, W26, W29 and W30 are CON. A consultant, PMC, cost consultant or client aggregate (totals, S-curve, earned value, cost reports, exports, search snippets, notifications, audit views) never includes subcontract, supplier or manpower-agency values. Test idea: seed one domestic subcontract with a price, sign in as each of consultant, PMC, PQS and client, request every dashboard, export, search and audit view, and assert that the price, any sum containing it and any count of its priced lines is absent.

**Landing rule.** On entering a project the dashboard is the party-type template (the widget ids in the tables above) minus every widget whose permissions the user lacks. The user may personalise (reorder, hide, add from the catalogue) **only within what their permissions allow**. A widget is never shown with partial data to hide its permission gap.

**Project picker.** After login the picker lists every project the identity participates in. It is built from the tenants returned by `tenants_for_identity()` and, in each tenant, the user's `participant` rows through their memberships. Each entry shows project name, host organisation, and **the user's party type on that project** (and the organisation, when the user belongs to several). A user with two participants on one project (for example lead and supervision consultant of the same organisation) sees both and switches between them; the dashboard, My Work and permissions follow the chosen participant. The last choice is remembered per project.

## 4. Commercial visibility and site status

### 4.1 Two rules (L-039)

> The owner: "the reason their financials are not connected is because simply a consultant shouldn't know how much margin is the main contractor making from the subcontractors. However, if there is a delay from subcontractor on site, the consultant should be aware of it along with the client."

1. **Commercial values follow the contract (class `CON`).** Every commercial record carries `contract_id`: spec 05 contracts, payment applications, IPCs, variations, EoT claims, back-charges and final accounts, and spec 07 invoices, payments and retention on those contracts. A contract has **exactly two contracting participants** (employer side and contractor side) and **zero or more contract roles**: `engineer` or `certifier`, `pmc`, `pqs`, `administrator`. A user sees a contract-scoped record only if their **participant** is a contracting party or holds a role on that contract, **and** they hold the permission. Prices, rates, contract sums, certified amounts, priced variations and anything from which the main contractor's margin can be derived (dashboard totals, cost reports, earned-value and S-curve widgets, exports, search snippets, notifications, audit views) are visible only to those parties.
2. **Site status follows the project (class WSH).** Subcontractor programme status, delays and slippage, delay notices, look-ahead progress, daily reports, manpower on site, NCRs, WIRs, HSE events and snags remain visible up the chain to the main contractor, the consultants (lead, supervision, PMC) and the client, under their normal permissions. **A delay raised by or attributed to a subcontractor reaches the consultant and the client.** The record is the spec 03 `delay_event`. The notification goes to the project's consultants and client when the event is created or its cause party is a subcontractor. The widget is **W33 "Delays by package or subcontractor"** on the default dashboards of the developer, PMC, lead consultant, supervision consultant and main contractor.
3. **Records that mix both are split** (4.2).
4. Each organisation's internal finance (payroll, accounting, tax, margins; specs 06 and 07) is private to that organisation (class PRV).

### 4.2 The split pattern (ADR-0005 Amendment 4)

A record with time **and** money is two rows written in one transaction and linked by id. The **WSH row** holds the time, the impact, the cause, the evidence and the status, and **never** an amount, a rate or a margin-derivable field. The **CON row** holds the cost and has the `contract_id`. The consultant reads the first and gets `404 NOT_FOUND` for the second. Record types that need it are in the impact list (section 6): spec 03 `delay_event`, spec 05 EoT claims, variations and back-charges, and spec 06 labour costs.

### 4.3 Who holds what

- **Contract records** live in the **project's host tenant** (ADR-0005). They are class `CON`.
- **Each party's own ledger** (its books, payroll, tax, bank profile) lives in **that party's own tenant**, if it has one, and is never joined to the host tenant by the database. The two sides meet through exports and projections (the pattern of ADR-0005 Amendment 3, partner statement). A party with no tenant of its own keeps only what it needs as PRV rows in the host tenant, owned by its organisation.

### 4.4 Visibility matrix

R = reads under its normal permissions. C = reads only the contracts it is a party to or holds a role on (class `CON`). Y = reads the project-wide record (WSH). N = no access. "Lead or supervision consultant" is one column. The NSC column shows the NSC as a subcontractor on its own contract. Proposed, owner to confirm where marked.

| Record family | Client | PMC | PQS | Lead or supervision consultant | Main contractor | NSC | Domestic subcontractor | Supplier |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Main contract, IPCs and certified amounts (client to main contractor) | C | C (delegated) | C | C if named `engineer` | C | N | N | N |
| Variations priced on the main contract | C | C | C | C if named `engineer` | C | N | N | N |
| Subcontract prices, payment applications, retention (main contractor to domestic subcontractor) | N | N | N | N | C | N | C (own) | N |
| NSC contract sum, certified amounts in the IPC, evidence of payment | N by default (C if `nsc_client_visibility` is on, owner question m) | N by default (same setting) | N by default (same setting) | N | C | C (own) | N | N |
| Full main contractor to NSC account | N | N | N | N | C | C (own) | N | N |
| Supply orders and invoices (main contractor or subcontractor to supplier) | N | N | N | N | C | C (own orders) | C (own orders) | C (own) |
| Manpower agency supply agreements and rates | N | N | N | N | C | C (own) | C (own) | N |
| Cost vs budget, margin, cash-flow, earned-value cost | C (client's own budget) | C | C | N | C (own) | N | N | N |
| NCR cost estimate and back-charge amount (cost part of an NCR) | C (client's own contract) | C | C | N (`ncr:view_cost` removed from the consultant class) | C | C (own) | C (own) | N |
| Delegation and approval limits of the PMC and PQS | C | C | C | N | N | N | N | N |
| Programme, look-ahead, progress and S-curve by percent complete (no money) | Y | Y | Y | Y | Y | Y (own packages) | Y (own packages) | N |
| Delay events, delay notices and "Delays by package or subcontractor" (time only) | Y | Y | Y | Y | Y | Y (own) | Y (own) | N |
| Time and impact part of a delay or EoT claim | Y | Y | Y | Y | Y | Y (own) | Y (own) | N |
| Cost part of a delay or EoT claim | C | C | C | N | C | C (own) | C (own) | N |
| Daily reports, manpower on site, attendance counts | Y | Y | Y | Y | Y | Y (own) | Y (own) | N |
| WIRs, MIRs, NCRs (no cost), snags | Y | Y | Y | Y | Y | Y (own) | Y (own) | Y (own MIR, NCR) |
| HSE observations, permits to work, incidents (no personal data) | Y | Y | Y | Y | Y | Y (own) | Y (own) | N |
| Submittals (MAS), RFIs, Engineer's Instructions | Y | Y | Y (view) | Y | Y | Y (own) | Y (own) | Y (own MAS) |
| Authority records: permits, NOCs, completion certificates (uploaded by the main contractor) | Y | Y | Y | Y | Y | N | N | N |
| NOC fees (`noc:view_fee`) | R | R | N | R | R | N | N | N |
| Handover dossier checklist | Y | Y | N | Y | Y | N | N | N |
| Test certificates and inspection tags (labs and TPI) | Y | Y | N | Y | Y | Y (own) | Y (own) | N |

Rows marked Y show **no amounts**. Where a family mixes time and money, the time part is Y and the money part is C (4.2).

### 4.5 Special cases

| Case | Rule | Status |
| --- | --- | --- |
| NSC (nominated subcontractor) | **Hidden by default (L-039):** the client, PMC and PQS do not see the NSC contract sum or the amounts certified for the NSC, like any subcontract. A per-project setting `nsc_client_visibility` (off) can later expose the nomination, the NSC contract sum, the certified amounts in the IPC and the evidence-of-payment status, never the full main contractor to NSC account | **Owner question m.** FIDIC 1999 Red Book clause 5 has four sub-clauses: 5.1 (definition), 5.2 (objection to nomination), 5.3 (payments to nominated Subcontractors) and 5.4 (evidence of payments). The structure is confirmed by the table of contents in the FIDIC users' guide ([Totterdill, chapter 13](https://www.emerald.com/books/book/15018/chapter/86160471/Chapter-13-Clause-5-RB-Nominated-Subcontractors)). **UNVERIFIED:** the wording of 5.3 and 5.4. FIDIC texts are paid and were not read |
| Escrow bank | Record-only by default. The developer's team uploads its milestone release confirmations. If it gets guest access later it reads only the milestone and progress certificates submitted for escrow release | Proposed, owner to confirm. See section 5 for the law |
| Employer-side roles | `pmc` and `pqs` see the contracts they hold a role on, within the client's delegation, not every contract of the client | Proposed |
| Same organisation in two roles | Each participant row has its own contract roles. The organisation does not merge them | Rule |

## 5. UAE references

Every claim below has a source or is marked UNVERIFIED. "Accessed" is 2026-12-07.

| Topic | What is stated | Source | Status |
| --- | --- | --- | --- |
| Dubai escrow law | Law No. (8) of 2007 concerns escrow accounts for real estate development in Dubai. Developers selling off-plan keep buyer payments in a project account at an approved bank that acts as escrow trustee | Dubai Legislation Portal, [Law No. (8) of 2007](https://dlp.dubai.gov.ae/Legislation%20Reference/2007/Law%20No.%20%288%29%20of%202007.html) (found by search, **page body not read**) | The title and scope are from search results. **UNVERIFIED:** article-level duties (RERA approval of the bank, periodic statements to RERA, 5 per cent retention after completion) come from press and law-firm summaries. Counsel to confirm |
| Abu Dhabi escrow | Law No. 3 of 2015 regulates off-plan sales and requires a dedicated escrow account with an approved trustee. Law No. 2 of 2025 amended it, and withdrawals wait for 20 per cent completion unless ADREC approves earlier access (Decision No. 24 of 2025) | Search results from law firms ([A&O Shearman](https://www.aoshearman.com/en/insights/abu-dhabis-new-escrow-and-off-plan-sales-regime-from-momentum-to-regulated-delivery), [Al Tamimi](https://www.tamimi.com/law-update/the-real-estate-issue/articles/abu-dhabi-administrative-resolution-no-24-of-2025-new-mechanism-allows-qualifying-developers-earlier-access-to-escrow-funds/)) and the regulator news item ([DMT](https://www.dmt.gov.ae/en/Media-Centre/News/DMT-Issues-Regulatory-Decisions-to-Enhance-Transparency-and-Governance-in-Real-Estate-Sector)) | **UNVERIFIED** against the official gazette text. The regulator news page was not read |
| NSC under FIDIC | See section 4.3 | FIDIC 1999 Red Book clause 5 | UNVERIFIED (wording) |
| Authorities | DM, DMT, Trakhees, DCD, ADCD, DEWA, ADDC, Etisalat and du as permit and certificate issuers | Integration map and `docs/product/modules/02-document-control-and-approvals.md` section 5.1 (NOC lifecycle) | Names are as used in the owner's list. Official pages for each were **not** re-verified in this PR. UNVERIFIED |
| Design-stage approvals (for example the building permit) by the registered consultant | In practice the registered design consultant often applies for the building permit and other design-stage approvals, and the main contractor is responsible for the construction-stage NOCs and permits and for uploading authority records (L-040) | Owner's words (L-040) and general practice | **UNVERIFIED** on an official authority site (for example Dubai Municipality building permit guidance). The model allows it as a narrowed grant (`noc:create`, `edit`, `submit` for `lead_consultant` only) and does not change who is primarily responsible |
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
| 04 | 5.7, 5.8 and 5.9 (snagging, TOC, DLP) and 6.7 | **Remove the DLP helpdesk and its tickets (`dlp`) and the unit handover to buyers (`buyer_handover`)** (L-049: no post-handover phase, no unit sales). Spec 01 already removed the roles that held them. `fm_operator` is a record-only recipient of the handover documents (O&M manuals, as-builts, training records), permanently (L-042). `commissioning_agent` witnesses `tc` tests and raises deficiencies. Remove any text that makes the FM operator a user |
| 04 and 02 | Unit QR and "occupant defect reporting" (04 around 5.9 and 12, 02 open question 9) | Closed by L-042: no occupant, resident or rental function. The unit QR gives a sign-in prompt only. Delete the "pending owner decision" wording |
| 04 | Section 4 `ncr`, `backcharge_link.estimated_cost_minor`, field-sensitivity row for NCR cost (line about `ncr:view_cost`) | **Split pattern.** The NCR is WSH. The cost estimate and back-charge amount are a CON row on the contract of the responsible party. Remove "developer and consultant with `ncr:view_cost`": the consultant class no longer holds it, and the developer sees only the cost on contracts it is party to. The Resident engineer role loses `ncr:view_cost` (done in spec 01) |
| 02 | `instruction` and `noc` (checked) | The `instruction` carries cost, time and scope **flags**, not amounts, so it stays WSH. `noc:view_fee` is an authority fee, not a subcontract price. Neither leaks. If an instruction later carries a priced effect, it uses the split pattern |
| 04 | 6.6 (sustainability) | Commissioning agent and sustainability sub-consultant roles on `green` |
| 05 Commercial | 3.1, 3.4 and every entity in section 4 | Add `contract_id` and the class `CON` tag to contract, IPC, variation, EoT, back-charge, subcontract, subcontract payment, final account entities. Add `contract_party` and `contract_role` |
| 05 | 5.3 (IPC certification) | Certification chain is contract roles: contractor, `pqs` verifies, `engineer` or `pmc` certifies, employer approves. The NSC amounts inside the IPC are exposed to the client only if `nsc_client_visibility` is on (default off, owner question m) |
| 05 | 5.4 (subcontractor payment certificate) | Separate domestic from nominated flow. NSC: nomination, then contract, then evidence of payment |
| 05 | 5.10 (escrow drawdown) and 5.11 | Escrow bank is a record-only `financier` participant. The bank's release decision is recorded by the developer's team. Read-only guest access later |
| 06 Resources and supply chain | 3.2 (role matrix) and vendor sections (5.10, 6.4) | `supplier` and `manpower_agency` are party types. Manpower agency labour records and deployment (minimal deployment record is already planned for R2). Supplier access starts in R3 |
| 06 | 5.9 (plant and certificate) | TPI is a `verifier` participant that certifies plant and operators |
| 07 Finance and tax | 3.1 and sections 5.1, 5.2 | Invoices, payments and retention carry `contract_id`. A party's internal books are PRV in its own tenant. Payment records between contract parties are `CON` |
| 03 | `delay_event` (section 4) and the delay notice | **Split pattern (L-039).** The time, impact, cause and evidence stay a WSH record visible up the chain. Any cost or claim amount moves to a CON row in spec 05. Add the notification to the project's consultants and client when a delay is attributed to a subcontractor, and the widget W33 |
| 05 | EoT claims, variations, back-charges (sections 5.5, 5.7) | **Split pattern.** The time and impact part of an EoT claim or priced variation is WSH. The cost part is a CON row with `contract_id`. Subcontractor variations never expose their price upward |
| 05 | Contract roles | The delegation and approval limit for the `pmc` and `pqs` roles live in the CON table `contract_party_authority` (not in `contract_party`, which is WSH and holds no amounts). The approval engine addresses the client's own participant for final approval where the contract says so |
| 06 | Labour costs (workforce, payroll, rates) | **Split pattern.** Man-hours and attendance counts on site are WSH and visible up the chain. Wages, rates and agency charges are CON or PRV and never reach the consultant or the client |
| 07 | Dashboards, cost reports, earned value | Aggregates exclude contract values the viewer is not a party to (R-65). Add the leak test to the finance acceptance criteria |
| 02 | Section 5.5 `instruction` | The Engineer's Instruction exists. The permission catalogue has no `instruction` resource, so add it (or map it to `correspondence`) when spec 02 is edited. Issuing is a consultancy-tier act. MAS is `submittal` of kind MAS |
| 02 | Section 5.1 and 6.1 (NOC lifecycle) | `noc:create`, `edit`, `submit`, `record_decision` and `close` belong to the contractor class (main contractor primarily responsible). The lead consultant has the narrowed `create`, `edit`, `submit` for design-stage approvals (UNVERIFIED). Each authority record names the issuing `authority` participant and the uploader. Authority participants are never invited |
| 04 | Handover (sections 5.7, 5.8, 6.7) | **Handover dossier checklist (L-040).** Per project and emirate profile, a list of the authority certificates and NOCs required (for example civil defence completion certificate, utility connection approvals, municipality completion certificate). Handover completion is **blocked** until each item is uploaded by the main contractor or **waived with a reason** by a named approver. Add widget W34. The list per emirate is rule-pack data (ADR-0006), UNVERIFIED until the local session confirms it on official sites |
| 04 and 06 | Lab and TPI (sections 5.4, 6.2, 5.9) | `testing_lab` and `tpi_agency` log in (verification tier). They create records only for requests assigned to them (A2, A6). Inspection tags map to `plant_certificate` |
| 06 | Manpower logs (attendance, daily manpower) | Execution tier uploads them. Counts are WSH, money is CON or PRV |
| 05 | `contract` entity | **Define the `contract` header as class WSH** (project-visible, no amounts), as in ADR-0005 Amendment 4: `id`, `tenant_id`, `project_id`, `kind`, `contract_form`, `reference`, `title`, `created_by_participant_id`, `created_xid`, `row_version`. The contract value and every money column move to CON tables. `created_xid` and `created_by_participant_id` are stamped by triggers and immutable. Creating a contract needs `contract:create`, and a deferred constraint requires one `employer` and one `contractor` party at commit. Add the contract-form attribute (`fidic_red`, `fidic_yellow`, `fidic_silver_epc`, `bespoke`). Attribute only: who acts as the Engineer and who the designer answers to are rules for a later edit. Bonds and CAR policies (`bond`, `insurance_policy`) are uploaded by the project team for the record-only `bonding_bank` and `insurer_broker` |
| 05 | `contract:create` scope by kind (ADR-0005 Amendment 4) | The creator must be on the employer side of the kind it creates. The table below is the rule the contract entity and its creation flow follow |
| 05 | `contract.parent_contract_id` | Add the column (required for `subcontract`, `supply` and a `consultancy` that appoints a sub-consultant, null for `main` and a direct `consultancy`). A developer-class participant is rejected as a party on any contract with a parent, and a consultant-class participant on any such contract except a `consultancy`, until owner question m is answered |
| 05 | Section 3.1 (developer sees summary totals for subcontracts) | Conflicts with L-039: those totals are hidden from the developer, consultants, PMC and PQS. PR #88 is correcting spec 05. The follow-up must remove any developer or consultant view of subcontract, supply or manpower totals, including summary tiles |
| 02 | `permit_fee.amount_minor` | The fitness rule bans money columns on WSH tables. Spec 02 holds the authority fee as `permit_fee.amount_minor`. Classify it: an authority fee is not a subcontract price, so either exempt it by name with the reason, or move it to a CON row if the contractor re-charges it. Decide in the spec 02 edit |
| 03 | `evm_snapshot` (BAC, EV, AC) and `resource_assignment` | Money columns on tables that spec 03 treats as project-wide. Move the cost figures to CON, or derive them from main-contract BOQ rates only, and keep percent-complete and schedule values in WSH. `project.currency` stays, exempt by name (a setting, not an amount) |
| 03 | `evm:view_cost` for the consultant (around line 176, R2) | Cost figures the consultant or client sees come only from main-contract BOQ rates, never from subcontract or contractor-internal costs (L-039, R-65) |
| 02 | NOC and design approvals | The master developer's NOC and design approvals are `noc` records issued by a `master_developer` participant, uploaded by the developer's team or the main contractor. Add `authority_kind` values `roads_transport`, `security_regulator` and `land_department` to the NOC and permit sections. The SIRA CCTV approval is a completion document |
| 05 and 02 | Design appointment | A design consultant appointed by the main contractor (FIDIC Yellow, design-and-build, EPC) answers to the contractor. Its agreement is a contract with the contractor as the employer side. Spec 02 review chains then start at the contractor, and the lead consultant or Engineer reviews |
| All | permission tables | New resources are not added by this model. The ceilings per class are in spec 01 section 3.4.1. Roles that list a new class must stay inside that class's ceiling |

### 6.1 Who may create which contract kind

| Kind | Creator | Parent contract |
| --- | --- | --- |
| `main`, `consultancy`, `other` | Owner tier: class `developer` (developer, PMC) | none |
| `subcontract` | The contractor party of its parent contract (the main contractor for a subcontract of the main contract). The parent is a `main` or `subcontract` contract | required |
| sub-subcontract | The subcontractor party of its parent, who holds `contractor` on that parent | required (a subcontract) |
| `consultancy`, parentless | Owner tier (class `developer`), for a consultant it appoints directly | none |
| `consultancy` with a parent | The contractor party of the parent: the lead consultant (traditional, FIDIC Red) or the main contractor (FIDIC Yellow, design-and-build, EPC). The sub-consultant (class `consultant`) is the `contractor` party | required (a `main` or `consultancy` contract) |
| `supply` | The contractor party of its parent contract | required |

A subcontractor creating `kind = 'main'` is refused. On every contract with a parent a developer-class participant is never a party, and a consultant-class participant is a party only on a `consultancy`, so supply and manpower contracts under a main contract are hidden from the client and the consultants too. The trigger checks the parent's tenant, project and kind, and `add_contract_party` checks that the party class matches the contract kind (a `main` contract's contractor must be class `contractor`).

## 7. Self-check: every party of the owner's list appears

| Owner's item | Type id |
| --- | --- |
| Developer / Client (Employer) | `developer` |
| Project Management Consultant (PMC) | `pmc` |
| Cost Consultant / Quantity Surveyor (PQS) | `cost_consultant` |
| Escrow Account Trustee / Bank | `escrow_bank` |
| Lead Design Consultant / Engineer of Record (EoR) | `lead_consultant` |
| Architect | `design_subconsultant`, specialism `architecture` |
| MEP consultant | `mep_consultant` (owner-appointed). A designer with specialism `mep` under the lead consultant is `design_subconsultant` |
| MEP subcontractor | `domestic_subcontractor` or `nominated_subcontractor`, specialism `mep` |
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
| Facilities Management (FM) operator | `fm_operator` (record-only) |
| *Added from the lifecycle research (L-044):* master developer, insurer or broker, bonding bank, hotel operator | `master_developer`, `insurer_broker`, `bonding_bank`, `hotel_operator` |

The main contractor, who anchors the execution tier, is `main_contractor`. 23 types and the specialisms cover the 27 items of the owner's list and the four additions above.

## 8. Open questions for the owner

- **h. (withdrawn, L-044).** The R1 party set is the leader's call after the lifecycle research.
- **i. Escrow bank login.** Default: record-only, the developer's team uploads the bank's milestone release confirmations. Do you want a read-only guest login for the bank later, and from which release? (Authorities are settled by L-040: record-only, uploaded by the main contractor.)
- **Tiers outside the owner's table.** The tier of `supplier`, `manpower_agency`, `commissioning_agent` and `fm_operator` is proposed, because the owner's table does not list them.
- **m. NSC visibility.** By default the client, PMC and PQS do **not** see a nominated subcontractor's contract sum or certified amounts (L-039). Should the client see the nomination, the NSC contract sum, the certified amounts and the evidence-of-payment status? The per-project setting `nsc_client_visibility` stays off until you rule.
