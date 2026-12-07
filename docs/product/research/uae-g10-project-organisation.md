# UAE G+10 residential project: organisation, positions and role catalogue

- **Research date:** 2026-12-07.
- **Ledger:** L-045 (the owner asked for a G+10 case study of the positions in every entity), with L-039 and L-040 (money hidden along the subcontract chain, authorities record-only), L-043 (the host is the consultant or the project owner) and L-026 (labourers are records, not users).
- **Purpose:** feed spec 01 section 3 (role grants and ceilings), the party catalogue (`docs/product/PARTIES.md`, PR #62) and the document control and finance specs.
- **Status:** research input, not a decision. Nothing here changes a spec.
- **Builds on:** `docs/product/research/uae-project-lifecycle.md` (cited as "lifecycle §n"). This file adds the people inside each entity. It does not repeat the stages, the contract forms or the authority flows.

## How to read this document

- **Verified** means I fetched the page or PDF and read the passage. Each such claim carries a link.
- **Search summary only** means the claim appeared in a web search result but I could not fetch the page. It is also listed under "Claims marked UNVERIFIED".
- **Assumption** means my own modelling choice for the case study. It is not a UAE rule.
- **Industry source** means a recruiter posting, a vendor blog or a trade-press commentary. No official source exists for that point.
- Headcounts are my assumptions for the peak of construction on the reference project below. They are not statutory. Where a statutory minimum exists it is quoted separately.
- Stage letters: **D** design, **T** tender and award, **C** construction, **X** testing and commissioning, **H** handover. Lifecycle §1 has the full ten-stage model.
- Portal action codes: **C** creates or submits, **R** reviews or inspects, **A** approves or certifies, **V** views only.
- Money codes: **No** never sees or handles money, **View** reads money it is entitled to, **Prep** prepares money documents, **Appr** approves or pays. Every "No" is a rule, not a gap.

## 1. Reference project and assumptions

All figures in this section are **assumptions** unless a link says otherwise.

| Item | Assumption | Basis |
| --- | --- | --- |
| Building | Residential apartment building, ground plus 10 floors, one basement and a podium car park, about 120 to 150 apartments | Assumption |
| Gross floor area | About 22,000 m² including basement and podium | Assumption |
| Location | Dubai mainland, regulated by Dubai Municipality (DM) | Assumption |
| Construction duration | 22 months, plus design and tender before it | Assumption |
| Construction value | About AED 120 million, from 22,000 m² at AED 5,500 per m² | Rate: [Turner & Townsend, 2025 asset-type average for Dubai high-rise apartments](https://marketintelligence.turnerandtownsend.com/uaemi-2025/construction-cost-performance). The source does not say whether it is gross floor area or gross internal area, so treat the total as an order of magnitude |
| Contract form | Red-Book-style construction contract: the consultant designs and supervises, the contractor builds (lifecycle §2.4) | Assumption |
| Owner | A private developer with an in-house project team, selling off plan, so the escrow track of lifecycle §2.1 applies | Assumption |
| Contractor class | A Dubai building contractor needs the category that allows G+12, which is the second of four: it must employ at least two civil execution engineers (one with 7 years, one with 5 years of experience) with at most 15,000 m² each | [DM building contracting criteria](https://dmpmedia.dm.gov.ae/uploads/2024/02/6.-Contracting-Criteria-for-licensing-and-evaluating-Building-Contracting-Steel-Contracting.pdf) and [Administrative Resolution No. 253 of 2021, Schedule 4](https://dlp.dubai.gov.ae/Legislation%20Reference/2021/Administrative%20Resolution%20No.%20%28253%29%20of%202021%20Approving%20the%20Technical%20Qualification%20Requirements%20and%20Criteria.html). G+4 would be the third category, so a G+10 forces the second |
| Peak site workforce | About 400 workers on site in one shift in the finishing peak, across all companies | Assumption. It falls in the 150 to 500 band of the safety staffing tables in the [DM Code of Construction Safety Practice](https://dmpmedia.dm.gov.ae/uploads/2023/11/Code-of-Safety-ENG_.pdf) |

**Reference scenario.** To size the portal, the case study uses the widest split of entities: owner with a project management consultant (PMC) and a cost consultant (PQS), a main architectural consultant, a separate MEP consultant, a main contractor, a separate MEP contractor, and subcontractors under both contractors. Section 2.12 shows how the numbers move if firms merge.

**Stage activity by entity.** "Y" means the entity has people working on the project in that stage (assumption, consistent with lifecycle §4).

| Entity | D | T | C | X | H |
| --- | --- | --- | --- | --- | --- |
| Owner and developer | Y | Y | Y | Y | Y |
| PMC | Y | Y | Y | Y | Y |
| PQS (cost consultant) | Y | Y | Y | | Y |
| Main consultant, design team | Y | Y | Y (support) | Y | Y |
| Main consultant, supervision team | | | Y | Y | Y |
| MEP consultant, design | Y | Y | Y (support) | Y | Y |
| MEP consultant, supervision | | | Y | Y | Y |
| Main contractor | | Y (bid) | Y | Y | Y |
| MEP contractor | | Y (bid) | Y | Y | Y |
| Subcontractors | | Y (priced by the contractor) | Y | Y | Y (O&M documents) |
| Record-only specialists | Y (soil, survey) | | Y | Y | |

## 2. Entities and their positions

### 2.1 Owner and developer (party type `developer`, class `developer`)

The owner and the developer are the same party: the investor (owner brief L-045). Dubai's permit flow treats the owner, the engineering firm and the contractor as the three signatories, for example when a firm or contractor is replaced during a project ([Administrative Resolution No. 275 of 2024](https://dlp.dubai.gov.ae/Legislation%20Reference/2024/Administrative%20Resolution%20No.%20%28275%29%20of%202024%20Replacing%20Engineering%20Firms%20and%20Contracting%20Companies.html)). Off-plan registration and escrow are in lifecycle §2.1 [S3, S12 there].

| Position | Reports to | Count | Stages | Portal action | Money | Mandatory registration |
| --- | --- | --- | --- | --- | --- | --- |
| Executive sponsor (managing director or board member) | Board | 1 | D T C X H, occasional | V (dashboard), A (variations above a threshold) | Appr at contract level | None for the person. The company holds a trade licence and, for off-plan sales, project registration at the land department (lifecycle §2.1) |
| Development or project director | Executive sponsor | 1 | D T C X H | A, R | Appr | None |
| Client project manager | Development director | 1 | D T C X H | R, A (non-financial), V | View (certified amounts of the main contract) | None |
| Client technical or project engineers | Client project manager | 2 | D C X H | R, V, create snags | No | Practice: a registered engineer. UNVERIFIED that any rule requires it |
| Contracts and legal manager | Development director | 1 | T C H | C (notices), V | View contract values | None |
| Finance manager | Executive sponsor | 1 | D T C H | A (pays certified payment applications) | Appr | None specific to construction |
| Accountant | Finance manager | 1 | C H | Prep payments | Prep | None |
| Document controller | Client project manager | 1 | D T C X H | C (transmittals, registers), V | No | None |

Optional and outside the count: a sales and escrow officer, used for off-plan escrow in spec 05 R4.

Total: **9 portal users.**

**Must never see (L-039):** the prices, rates and payments of any subcontract, and anything that reveals the main contractor's margin. The owner does see the main contract and the consultant agreements.

### 2.2 Project management consultant (party type `pmc`, class `developer`)

The PMC is appointed by the owner when the owner has no in-house team of that depth. PARTIES.md puts it in class `developer` because it acts for the client within a delegation record. The registration route in Dubai is the engineering consultancy activity "Projects Management Engineering and Technical Feasibility Studies Services" (code 742138), which asks for a bachelor in architecture, civil, electrical or mechanical engineering and 10 years of experience ([DM consultancy staff requirements](https://dmpmedia.dm.gov.ae/uploads/2024/02/1.-Engineering-Consultancy-Activity-Technical-Staff-Requirements.pdf)).

| Position | Reports to | Count | Stages | Portal action | Money | Registration |
| --- | --- | --- | --- | --- | --- | --- |
| PMC project manager | Client project manager | 1 | D T C X H | R, A within the delegation | Appr within the delegation | Firm: DM consultancy activity 742138. Engineers: Society of Engineers membership and the Dubai competency exam (section 2.4) |
| Deputy project manager or construction manager | PMC project manager | 1 | C X H | R, V | No | Same |
| Planning engineer | PMC project manager | 1 | D C | R (baseline, delay analysis), V | No (time only) | Same |
| Contracts and cost engineer | PMC project manager | 1 | T C H | R, V | View (main contract values) | Same |
| Document controller | PMC project manager | 1 | D T C X H | C, V | No | None |
| Technical and HSE coordinator | PMC project manager | 1 | C X | R, V | No | None |

Total: **6.**

### 2.3 Cost consultant, PQS (party type `cost_consultant`, class `developer`)

The firm is registered under "Structural Quantity Surveying Services" (code 742137), which asks for a bachelor in civil engineering and 5 years of experience ([DM consultancy staff requirements](https://dmpmedia.dm.gov.ae/uploads/2024/02/1.-Engineering-Consultancy-Activity-Technical-Staff-Requirements.pdf)). Whether a given PQS firm registers under that code is UNVERIFIED. Check with the firm's trade licence.

| Position | Reports to | Count | Stages | Portal action | Money | Registration |
| --- | --- | --- | --- | --- | --- | --- |
| PQS principal | Client project manager or PMC | 1 (part-time) | D T C H | R, A (valuations, variations) | Appr | As above |
| Senior quantity surveyor | PQS principal | 1 | D T C H | Prep, R | Prep | As above |
| Quantity surveyor | Senior quantity surveyor | 1 | C H | Prep | Prep | As above |

Total: **3.** **Must never see:** subcontract prices of the main contractor (L-039). The PQS values the main contract only.

### 2.4 Main consultant: design team and supervision team (party types `lead_consultant`, `supervision_consultant`)

The brief calls it the main consultant: the architect and lead designer, who also holds the structural design in this case. It becomes the host of the project when it is the first organisation on the platform (L-043).

**Registration facts for the whole entity (Dubai):**

- A consultancy firm must hold a Dubai trade licence and be registered with DM as an engineering office ([DM licensing standards page](https://www.dm.gov.ae/municipality-business/consultants-and-contractors-licensing-standards/)).
- Architectural design consultancy for up to G+12 needs an architecture graduate with 7 years of experience (code 742170). Construction engineering services up to G+12 needs a civil graduate with 7 years (code 742103) ([DM consultancy staff requirements](https://dmpmedia.dm.gov.ae/uploads/2024/02/1.-Engineering-Consultancy-Activity-Technical-Staff-Requirements.pdf)). Other relevant activities in the same document: surveying engineering (742105), foundations and soil mechanics (742104), building facades cladding design (742174), landscape architecture (742111), interior design (742110), and buildings and civil works inspection engineering (100119).
- Every engineer must be a member of the Society of Engineers in the UAE and must have passed the technical competency exams prescribed in Dubai ([Resolution 253 of 2021, Schedule 4 notes](https://dlp.dubai.gov.ae/Legislation%20Reference/2021/Administrative%20Resolution%20No.%20%28253%29%20of%202021%20Approving%20the%20Technical%20Qualification%20Requirements%20and%20Criteria.html) and the [DM building contracting criteria](https://dmpmedia.dm.gov.ae/uploads/2024/02/6.-Contracting-Criteria-for-licensing-and-evaluating-Building-Contracting-Steel-Contracting.pdf)). Both documents state it for contractors' engineers. The Dubai Municipality page says Resolution 253 also applies to engineers at consultancy firms, with the consultancy staffing numbers left to the 1998 bylaw ([DM licensing standards page](https://www.dm.gov.ae/municipality-business/consultants-and-contractors-licensing-standards/)). I did not read the 1998 bylaw text.
- During construction, the consultant's registered engineers must file periodic site inspection reports through Dubai BPS, at least one every two weeks, and the consultant must follow up each direction it gives the contractor ([DM Circular 11-6-1 of 2021](https://dmpmedia.dm.gov.ae/uploads/2024/11/11-6-1-The-periodical-inspection-and-reviewing-of-the-building-sites.pdf)).
- On site the consultant must also staff safety: for a site with more than 150 and up to 500 employees per shift, one safety officer, and a part-time safety officer from 1 to 150 ([DM Code of Construction Safety Practice, Table 2](https://dmpmedia.dm.gov.ae/uploads/2023/11/Code-of-Safety-ENG_.pdf)). This is the 2023 edition of the Code. A 2026 Safety Guide exists (Administrative Resolution No. 112 of 2026) that I did not read, so the tables may have changed (search summary only: [Dubai Legal Portal](https://dlp.dubai.gov.ae/Legislation%20Reference/2025/Decree%20No.%20%2819%29%20of%202025%20Concerning%20Safety%20in%20Construction%20Work.html) cites the Code as the legal basis).

**Design team** (office based, with a smaller team during construction):

| Position | Reports to | Count | Stages | Portal action | Money | Registration |
| --- | --- | --- | --- | --- | --- | --- |
| Principal or lead consultant (engineer of record) | Owner | 1 | D T C X H | A (drawings, instructions), R | View (contract values for certifying roles only) | Society of Engineers and exam for engineers |
| Project architect or design manager | Principal | 1 | D T C X H | C, R (design RFIs, architectural submittals), A (delegated) | No | Same |
| Architects | Project architect | 2 | D T C | C (IFC drawings), R | No | Same |
| Structural design engineer | Principal | 1 | D T C | C, R (structural submittals, rebar drawings) | No | Same, civil bachelor |
| Document controller (office) | Project architect | 1 | D T C X H | C (issues and transmittals), V | No | None |
| Accounts officer | Principal | 1 | D T C H | Prep (own fee invoices) | Prep own fee invoices only | None |

**Supervision team** (site based, construction to handover):

| Position | Reports to | Count | Stages | Portal action | Money | Registration |
| --- | --- | --- | --- | --- | --- | --- |
| Resident engineer, team leader | Principal | 1 | C X H | A (inspection requests, submittals), R, A (progress and certificates) | View (certifies together with the quantity surveyor) | Society of Engineers and exam. Firm: activity 742103 |
| Assistant resident engineer | Resident engineer | 1 | C X H | R | No | Same |
| Civil and structural site engineers | Resident engineer | 2 | C X H | R (works inspection requests, material inspection), create non-conformance reports | No | Same |
| Architectural site engineer | Resident engineer | 1 | C X H | R | No | Same |
| Inspectors (structure, finishes and envelope, external works) | Resident engineer | 3 | C X H | R (inspect), create snags and non-conformance reports | No | Practice: diploma or experience. UNVERIFIED |
| Supervision quantity surveyor | Resident engineer | 1 | C H | Prep, R (measurement, payment certificate) | View and Prep (main contract valuation) | PQS-type registration is UNVERIFIED |
| Consultant safety officer | Resident engineer | 1 | C | R (contractor HSE) | No | Safety officer: diploma, 3 years on construction sites, and a qualification certificate from an approved safety training company ([Code, section 2.11](https://dmpmedia.dm.gov.ae/uploads/2023/11/Code-of-Safety-ENG_.pdf)) |
| Survey inspector | Resident engineer | 1 | C | R (setting out) | No | Firm activity 742105 |
| Site document controller | Resident engineer | 1 | C X H | C, V | No | None |

Totals: design **7**, supervision **12**, main consultant **19.**

**Must never see (L-039):** subcontract prices and the contractor's margin. The accounts officer must not see main contract values at all, only the consultant's own fee agreement. Only certifying roles (resident engineer, supervision quantity surveyor, principal) see the main contract's payment amounts.

### 2.5 MEP consultant (party type `design_subconsultant`, specialism `mep`, with supervision)

Sometimes the same firm as the main consultant. When it is a separate firm, the owner appoints it directly, so it counts as a consultant to the owner (PARTIES.md §2.2 treats the appointer as an attribute).

**Registration facts (Dubai):** building mechanical engineering services (742124, mechanical graduate, 5 years), buildings electrical engineering services (742171, electrical graduate, 5 years), fire safety and protection engineering services (742162, mechanical or electrical graduate, 5 years), communication engineering services for ELV and data (742121, 5 years) ([DM consultancy staff requirements](https://dmpmedia.dm.gov.ae/uploads/2024/02/1.-Engineering-Consultancy-Activity-Technical-Staff-Requirements.pdf)). Fire and life-safety drawings go to Dubai Civil Defence through authorised consultants, and the UAE Fire and Life Safety Code of Practice is required for the project (search summary only: [DCD approval of drawings](https://www.dcd.gov.ae/portal/en/item/16-approval-of-drawings.jsp), page returned 503 to me). DEWA enrolment as "Consultant - Electrical" with a Dubai trade licence naming the activity is needed for electrical design submissions (search summary only: [DEWA enrolment page](https://dewa.gov.ae/en/about-us/service-guide/general-information/enrollment-of-consultants-contractors), page returned 403 to me).

| Position | Reports to | Count | Stages | Portal action | Money | Registration |
| --- | --- | --- | --- | --- | --- | --- |
| MEP lead engineer | Owner (or main consultant if a sub-consultant) | 1 | D T C X H | A (MEP drawings, MEP submittals), R | View (certifying roles only) | Society of Engineers and exam. Firm: 742124 or 742171 |
| HVAC design engineer | MEP lead | 1 | D T C | C, R | No | Mechanical bachelor |
| Electrical design engineer | MEP lead | 1 | D T C | C, R | No | Electrical bachelor. DEWA consultant enrolment (search summary only) |
| Plumbing and fire design engineer | MEP lead | 1 | D T C | C, R | No | Firm: 742162. Civil defence authorised consultant (search summary only) |
| MEP resident engineer | MEP lead | 1 | C X H | A (MEP inspection requests), R | View (certifies the MEP part of payment applications) | As above |
| Mechanical site engineer (HVAC) | MEP resident engineer | 1 | C X | R | No | As above |
| Plumbing and fire site engineer | MEP resident engineer | 1 | C X | R | No | As above |
| Electrical site engineer | MEP resident engineer | 1 | C X | R | No | As above |
| ELV and BMS site engineer | MEP resident engineer | 1 (part-time) | C X | R | No | Communication engineering 742121 |
| MEP inspector | MEP resident engineer | 1 | C X | R (inspect), create snags | No | Practice. UNVERIFIED |
| Document controller | MEP lead | 1 | D T C X H | C, V | No | None. Often shared with the main consultant |
| Accounts officer | MEP lead | 1 | D T C H | Prep own fee invoices | Own fee only | None |

Total: **12.** Same money rules as the main consultant.

### 2.6 Main contractor (party type `main_contractor`, class `contractor`)

**Registration facts (Dubai):**

- Building contracting (activity 452001) needs building permits issued directly by DM, with degrees and classification ([DM contracting activities classification](https://dmpmedia.dm.gov.ae/uploads/2024/02/4.-Contracting-Activities-Classfication.pdf)).
- G+12 is the second category: at least 2 civil execution engineers (7 and 5 years), at most 15,000 m² per engineer. The table also lists a labour standard of 160 m² per labourer and a minimum of 70 (my reading of the table). It also requires worker accommodation in Dubai for at least 50 per cent of the workforce ([DM building contracting criteria](https://dmpmedia.dm.gov.ae/uploads/2024/02/6.-Contracting-Criteria-for-licensing-and-evaluating-Building-Contracting-Steel-Contracting.pdf)).
- At the licence stage, a contractor in the G+12 class must appoint one senior safety officer (Table 3). On site, 150 to 500 employees per shift needs at least 1 safety inspector and 1 safety officer, and 500 to 1,000 adds a senior safety officer (Table 4) ([Code of Construction Safety Practice](https://dmpmedia.dm.gov.ae/uploads/2023/11/Code-of-Safety-ENG_.pdf)).
- Senior safety officer: an engineering degree, at least 5 years on construction sites and an accredited qualification certificate (section 2.10). Safety officer: a diploma, 3 years and a certificate (2.11). Safety inspector: secondary school or technical certificate, 2 years and a certificate (2.12) (same Code).
- The permit needs a contractor insurance policy. It runs from the permit to one year after the completion certificate for building work ([Executive Council Resolution No. 28 of 2022](https://dlp.dubai.gov.ae/Legislation%20Reference/2022/Executive%20Council%20Resolution%20No.%20%2828%29%20of%202022%20Concerning%20the%20Insurance%20Policy%20Required.html), search summary only. [Resolution 275 of 2024](https://dlp.dubai.gov.ae/Legislation%20Reference/2024/Administrative%20Resolution%20No.%20%28275%29%20of%202024%20Replacing%20Engineering%20Firms%20and%20Contracting%20Companies.html) confirms the insurance requirement when a contractor is replaced).
- Cranes, hoists and lifting equipment: a full inspection every 12 months by a DM-accredited inspection body. Personal and material hoists every 6 months. Scaffolds every 6 months. Every machine operator tested every 12 months by an accredited body ([Code, section 2.15](https://dmpmedia.dm.gov.ae/uploads/2023/11/Code-of-Safety-ENG_.pdf)).
- Wages are paid through the Wage Protection System of the Ministry of Human Resources and Emiratisation, and work permits for new hires are suspended for a non-compliant employer (search summary only: [MOHRE Ministerial Resolution No. 340 of 2026](https://www.mohre.gov.ae/assets/download/1f19ab7b/Ministerial%20Resolution%20No.%200340%20of%202026.pdf.aspx), [work permits](https://u.ae/en/information-and-services/jobs/Sector-of-employment/employment-in-the-private-sector/work-permits)).
- Dubai BPS requires the contractor and consultant to attach a "site reviewing file" with the permits, demarcation certificate, the consultant's inspection reports, a record of **all subcontractors working on site**, thermal insulation materials record, soil bearing letter, pile load tests, concrete test results and equipment safety certificates ([DM Circular 11-3-1 of 2021](https://dmpmedia.dm.gov.ae/uploads/2024/11/11-3-1-Site-reviewing-file.pdf)). These are the mandatory fields the owner asked for.

| Position | Reports to | Count | Stages | Portal action | Money | Registration |
| --- | --- | --- | --- | --- | --- | --- |
| Project director (part-time, several projects) | Company management | 1 | T C X H | A, V | Appr (project budget, subcontract awards) | None |
| Project manager | Project director | 1 | T C X H | C (submissions), A (internal), V | Prep, View (contract, subcontracts) | Engineer registration if the person is one of the licensed engineers |
| Construction manager | Project manager | 1 | C X | C (inspection requests), V | No by default | Same |
| Senior site engineer | Construction manager | 1 | C X H | C (inspection requests, daily reports, submittals) | No | Society of Engineers, exam, civil bachelor, 7 years if used as the category engineer |
| Site engineers (civil and architectural) | Senior site engineer | 5 | C X | C | No | Society of Engineers and exam for engineers. At least one civil engineer with 5 years |
| Project engineers (technical coordination, RFIs) | Project manager | 2 | C X H | C (RFIs, submittals) | No | Same |
| Technical office engineer (shop drawings) | Project manager | 1 | C | C (shop drawings) | No | Same |
| Site surveyor | Senior site engineer | 1 | C | C (setting out, as-built survey), drawing pins | No | Practice. UNVERIFIED that a licence is required |
| Survey assistant | Site surveyor | 1 | C | C (readings) | No | None |
| Planner | Project manager | 1 | C X H | C (programme, progress) | No (time only) | None |
| Commercial manager | Project director | 1 | T C H | C (payment applications, variations), A (internal) | Appr (all subcontract money) | None |
| Quantity surveyors | Commercial manager | 2 | C H | Prep (payment applications, valuations, back-charges) | Prep | None |
| QA/QC engineer | Project manager | 1 | C X H | C (ITPs, inspection requests, NCR responses) | No | Same engineer rules |
| QC inspectors | QA/QC engineer | 2 | C X | C | No | None |
| Lab technician | QA/QC engineer | 1 | C | C (test results) | No | Practice: cube and field tests are normally done by an external accredited lab (UNVERIFIED which labs) |
| HSE team: senior safety officer, safety officer, 2 safety inspectors | Project manager | 4 | C X | C (permits to work, incident and observation records) | No | Code section 2.10 to 2.12 above |
| Procurement engineer | Commercial manager | 1 | T C | Prep (purchase orders, material submittals with the supplier) | View and Prep own purchases | None |
| Storekeepers | Procurement engineer | 2 | C X | C (material receipts, inspection of delivered material) | No | None |
| Permits liaison (PRO) | Project manager | 1 | D C X H | C (permits, NOCs, uploads of authority documents, L-040) | No | None. The PRO acts as the contact with the municipality, civil defence and utilities |
| Timekeeper and HR | Project manager | 1 | C | C (attendance, worker records) | No wage values | Work permits under the labour law (search summary only, link above) |
| Document controller and assistant | Project manager | 2 | T C X H | C, V | No | None |
| Project accountant | Commercial manager | 1 | C H | Prep (payments, retention, tax invoices) | Prep | None |
| Payroll and WPS officer | Finance manager (head office) | 1 | C | Prep (payroll files) | Wages only | MOHRE Wage Protection System (search summary only) |
| General foremen and foremen | Construction manager | 10 | C X | C (daily crews, hazards, toolbox attendance) | No | None found. UNVERIFIED |

Total: **45 portal users.** Workers on the main contractor's own payroll: about 120 as records, plus about 10 chargehands (section 2.10).

**Must never see:** the other subcontractors' prices and rates (one subcontractor must not see another's), the owner's other finances. **Must be hidden from others:** its subcontract prices, its internal budget and its margin (L-039).

### 2.7 MEP contractor (separate package contractor)

When the MEP contractor is separate, there are two cases and the money rule differs.

- **Contracted directly by the owner** (a parallel contractor). Its contract is a main contract in its own right. The owner and the consultants see its price and payments, and the main contractor does not. The platform currently has no party type for it. See "Implications" item 3.
- **Contracted by the main contractor** (an MEP package). It is a subcontract. Its prices are hidden from the consultants and the owner (L-039).

The positions are the same in both cases.

**Registration facts (Dubai):** electrical fitting contracting (activity 453014) needs an electrical bachelor with 2 years or an electrical technician diploma with 5 years ([DM technical staff table](https://dmpmedia.dm.gov.ae/uploads/2024/02/5.-Contracting-Activity-and-Technical-Staff-Requirements.pdf)). Central gas distribution (453025) needs a mechanical bachelor with 3 years, solar energy systems (453023) an electrical or renewable energy bachelor with 4 years (same table). The DM classification list I read has no separate air-conditioning, plumbing or fire fighting activity. Where those are licensed (probably by the Department of Economic Development) is UNVERIFIED. Check the trade licence activity list. DEWA enrols electrical contractors, with a trade licence, a qualification and at least one year of supervision experience, and a list of technical staff on visas (search summary only: [DEWA enrolment page](https://dewa.gov.ae/en/about-us/service-guide/general-information/enrollment-of-consultants-contractors)).

| Position | Reports to | Count | Stages | Portal action | Money | Registration |
| --- | --- | --- | --- | --- | --- | --- |
| MEP project manager | Company management | 1 | T C X H | C, A (internal) | Prep, View own contract | Engineer rules (Society of Engineers and exam) |
| HVAC site engineers | MEP project manager | 2 | C X | C | No | Mechanical bachelor |
| Plumbing, drainage and fire site engineers | MEP project manager | 2 | C X | C | No | Mechanical bachelor |
| Electrical site engineers | MEP project manager | 2 | C X | C | No | Electrical bachelor |
| ELV and BMS coordinator | MEP project manager | 1 | C X | C | No | Electrical or communication bachelor |
| MEP coordinator and technical office | MEP project manager | 2 | C | C (coordination and shop drawings) | No | None |
| Planner | MEP project manager | 1 | C X | C | No | None |
| Quantity surveyor | MEP project manager | 1 | C H | Prep | Prep | None |
| QA/QC engineer and inspector | MEP project manager | 2 | C X | C | No | Engineer rules |
| HSE officer and inspector | MEP project manager | 2 | C X | C | No | Code section 2.11 and 2.12 |
| Storekeeper | MEP project manager | 1 | C | C | No | None |
| Document controller | MEP project manager | 1 | T C X H | C, V | No | None |
| Project accountant | MEP project manager | 1 | C H | Prep | Prep | None |
| Foremen (HVAC, plumbing, fire, electrical) | MEP site engineers | 6 | C X | C | No | See subcontract table |

Total: **25.** About 70 workers as records, plus about 6 chargehands.

### 2.8 Subcontractors, by system

A subcontractor reaches the portal through the contractor that employs it. Submittals, requests for inspection and RFIs from a subcontractor flow to the consultant through the main contractor (the owner's own description in L-045: "directly from him or through a subcontractor"). The subcontractor sees site status of its own work and its own subcontract money only.

Counts in the tables are portal users at peak, then workers as records. The worker numbers do not all coincide: the case study assumes the peak concurrent site total is about 400 (section 1). Engineers includes the manager. "Other" is a quality, safety or document role.

**Civil and building side (under the main contractor, or the owner for enabling work):**

| System | Employed by | Eng | Foremen | Other | Portal users | Workers | Notes and registration |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Shoring and piling | Owner (enabling) or main contractor | 1 | 2 | 1 | 4 | 12 | DM activity 451005 "Piling and Foundation Contracting": civil bachelor, 5 years ([DM technical staff table](https://dmpmedia.dm.gov.ae/uploads/2024/02/5.-Contracting-Activity-and-Technical-Staff-Requirements.pdf)). Pile load and integrity test results go into the BPS site file ([Circular 11-3-1](https://dmpmedia.dm.gov.ae/uploads/2024/11/11-3-1-Site-reviewing-file.pdf)) |
| Excavation and dewatering | Same | 0 | 2 | 0 | 2 | 15 | DM activity 451003 "Land Digging, Filling and Leveling Works": civil or architectural bachelor or civil diploma, 2-year (bachelor) or 5-year (diploma) experience (same table) |
| Waterproofing and insulation | Main contractor | 1 | 2 | 0 | 3 | 20 | No DM activity found. Thermal insulation record is a BPS site file item ([Circular 11-3-1](https://dmpmedia.dm.gov.ae/uploads/2024/11/11-3-1-Site-reviewing-file.pdf)) |
| Post-tensioning | Main contractor | 1 | 1 | 0 | 2 | 10 | DM activity 453015 "Pre-stressed Concrete Contracting": civil or architecture bachelor, 3 years (same table) |
| Facade, curtain wall, glazing and cladding | Main contractor | 6 | 2 | 2 | 10 | 40 | DM activity 454023 "Exterior Building Cladding Contracting": civil bachelor, 3 years. Facade design is a consultancy activity (742174). Large, with its own technical office and document controller |
| Joinery and doors | Main contractor | 1 | 2 | 0 | 3 | 25 | DM activity 454009 "Interior Decoration" or fit-out activities: bachelor or diploma, short experience (same table) |
| Gypsum and ceilings | Main contractor | 1 | 1 | 0 | 2 | 30 | As above |
| Flooring, tiles and stone | Main contractor | 1 | 1 | 0 | 2 | 35 | As above |
| Painting and coatings | Main contractor | 1 | 1 | 0 | 2 | 35 | As above |
| Aluminium and metalwork (railings, louvres) | Main contractor | 1 | 2 | 0 | 3 | 15 | DM activity 452008 "Steel Constructions Contracting" if structural. Otherwise licence activity UNVERIFIED |
| Lifts | Main contractor, often nominated | 2 | 1 | 1 | 4 | 8 | Lift testing and certification follows DM technical guidance under Local Order No. 61 of 1991 (search summary only: [DM guideline GU48](https://www.dm.gov.ae/wp-content/uploads/2025/02/DM-HSD-GU48-ECLA2_Technical-Guidelines-for-Examination-and-Certification-of-Cranes-Hoists-Lifts-and-Other-Lifting-Equipment_V5.pdf)). Whether DM runs a separate approved-lift-company list is UNVERIFIED |
| Landscape and swimming pool (podium) | Main contractor | 1 | 2 | 0 | 3 | 20 | DM activity 454013 "Landscaping Works": civil, architecture or interior bachelor (1 year) or diploma (3 years) ([DM technical staff table](https://dmpmedia.dm.gov.ae/uploads/2024/02/5.-Contracting-Activity-and-Technical-Staff-Requirements.pdf)) |
| Scaffolding | Main contractor | 0 | 1 | 1 | 2 | 25 | DM activity 454008 "Scaffolding Contracting": civil or architecture bachelor, 5 years (same table). Every scaffold is inspected every 6 months by an inspection body ([Code, section 2.15](https://dmpmedia.dm.gov.ae/uploads/2023/11/Code-of-Safety-ENG_.pdf)) |
| Blockwork and plaster (labour-only) | Main contractor | 0 | 2 | 0 | 2 | 60 | Often a labour supplier. DM's block and interlock register applies ([Circular 11-3-1](https://dmpmedia.dm.gov.ae/uploads/2024/11/11-3-1-Site-reviewing-file.pdf)) |
| **Civil subtotal** | | **17** | **22** | **5** | **44** | **350** | |

**MEP side (under the MEP contractor, or the main contractor if MEP is in its scope):**

| System | Eng | Foremen | Other | Portal users | Workers | Notes and registration |
| --- | --- | --- | --- | --- | --- | --- |
| HVAC: chilled water, ducting, fan coils | 3 | 2 | 0 | 5 | 40 | Licence activity UNVERIFIED (see section 2.7). The district cooling provider's approval is a likely requirement for towers. UNVERIFIED, check with the project |
| Plumbing and drainage | 1 | 2 | 0 | 3 | 30 | Licence activity UNVERIFIED. DEWA water approvals UNVERIFIED |
| Fire fighting (sprinklers, standpipes) and fire pumps | 2 | 2 | 0 | 4 | 20 | Dubai Civil Defence approval of the installing company, an approved fire fighting supervisor on staff, and products from the approved product register (search summary only: [DCD company approval](https://www.dcd.gov.ae/portal/en/e-services/company-approval-services), page returned 503 to me) |
| Fire alarm and voice evacuation | 1 | 1 | 1 | 3 | 8 | Same Civil Defence company approval (search summary only) |
| LV switchboards and transformer or generator hookup | 2 | 1 | 0 | 3 | 10 | DEWA-enrolled electrical contractor. Private 11 kV substation work asks the electrical engineer, safety engineer and supervisor to pass a DEWA interview (search summary only: [DEWA substation requirements](https://www.dewa.gov.ae/-/media/Files/PVT/Mandatory-requirements-for-enlisting-as-DEWA-approved-Private-11KV-Substation-Contractors.ashx)) |
| Cabling, containment and lighting | 2 | 2 | 0 | 4 | 40 | DM activity 453014 and DEWA enrolment, as in section 2.7 |
| CCTV and access control | 1 | 1 | 1 | 3 | 10 | SIRA licence for "installing security devices and equipment" (Law No. 12 of 2016). Individual roles of security system engineer, inspector, technician and operator each carry a SIRA identification card, valid two years, and the card must be displayed on site ([SIRA Resolution No. 1 of 2018](https://dlp.dubai.gov.ae/Legislation%20Reference/2018/Resolution%20No.%20%281%29%20of%202018.html)). CCTV design approval is also a completion document in DDA zones (lifecycle §3.2) |
| Data, PA, IPTV and MATV, intercom | 1 | 2 | 0 | 3 | 12 | Telecom operator approval is UNVERIFIED. The telecom regulator's type approval covers equipment, not installers (search summary only) |
| Building management system | 2 | 0 | 0 | 2 | 5 | None found |
| Gas (central LPG) | 1 | 1 | 0 | 2 | 6 | DM activity 453025: mechanical bachelor, 3 years. Civil Defence approves LPG contracting firms (search summary only, DCD link above) |
| Pipe and duct insulation | 0 | 2 | 0 | 2 | 15 | None found |
| Testing, balancing and commissioning | 2 | 0 | 0 | 2 | 4 | None found |
| Lightning protection and earthing | 1 | 0 | 0 | 1 | 6 | None found |
| **MEP subtotal** | **19** | **16** | **2** | **37** | **206** | |

Add one commercial or accounts login for each larger subcontractor (those with four or more users): **6** across the list (shoring, facade, lifts, HVAC, fire fighting, cabling). Subcontractor total: **43 + 37 + 6 = 87 portal users**, of whom 38 are foremen or supervisors. The worker records add to 556, which is more than the peak concurrent figure because the trades overlap only partly.

**Must never see:** other subcontractors' prices, the main contract price and the contractor's margin. A subcontractor does see its delays and site status in the project programme.

### 2.9 Record-only specialists and third parties

They do not log in during R1 (lifecycle §7). They produce the documents that fill the mandatory fields.

| Party | What it produces | Who uploads it in R1 | Mandatory registration |
| --- | --- | --- | --- |
| Soil investigation firm | Geotechnical report for design and foundations | Consultant or contractor | DM consultancy activity 742104 "Foundations and Soil Mechanics Engineering Services": civil bachelor, 5 years ([DM consultancy staff requirements](https://dmpmedia.dm.gov.ae/uploads/2024/02/1.-Engineering-Consultancy-Activity-Technical-Staff-Requirements.pdf)) |
| Testing laboratory | Cube, compaction, steel and material tests | Contractor lab technician or the consultant's inspector | Accreditation. UNVERIFIED which body DM recognises. The DM Central Laboratory page exists (search summary only: [DM Central Laboratory](https://www.dm.gov.ae/municipality-business/dubai-central-laboratory/)) |
| Third-party inspection body | Crane, hoist, scaffold, operator and pressure-vessel certificates | Contractor | An inspection body approved and accredited by Dubai Municipality ([Code, section 2.15](https://dmpmedia.dm.gov.ae/uploads/2023/11/Code-of-Safety-ENG_.pdf)) |
| Land surveyor | Demarcation, setting-out confirmation, as-built survey | Contractor surveyor | Construction demarcation certificate from DM is a BPS site file item ([Circular 11-3-1](https://dmpmedia.dm.gov.ae/uploads/2024/11/11-3-1-Site-reviewing-file.pdf)). Firm activity 742105 |
| Authorities (municipality, civil defence, utilities, telecom, roads, security regulator) | Permits, NOCs, inspection results, completion certificates | Main contractor PRO (L-040) | Not applicable |
| Insurer and bonding bank | Contractor's insurance policy and bonds | Contractor | The permit requires the policy ([Executive Council Resolution No. 28 of 2022](https://dlp.dubai.gov.ae/Legislation%20Reference/2022/Executive%20Council%20Resolution%20No.%20%2828%29%20of%202022%20Concerning%20the%20Insurance%20Policy%20Required.html), search summary only) |

From R2, the testing laboratory and the inspection body each get about 2 logins (assumption), so **+4 users** in R2.

### 2.10 Foremen, chargehands and labourers

- **Foreman and general foreman.** A user with a login, normally on a phone. Counted in the entity tables above: 10 (main contractor), 6 (MEP contractor), 38 (subcontractors), so **54 in total**. They run the crew, record daily crews, raise hazards and take toolbox talk attendance (spec 01 §3.4.2 Foreman). No statutory foreman registration was found in a UAE source. UNVERIFIED. Check with the contractor's HR practice.
- **Chargehand (leading hand).** A senior labourer who leads a gang of 5 to 10. About 16 on this project (10 main contractor, 6 MEP contractor) plus the subcontractors' own. Industry practice, UNVERIFIED as a formal grade. Proposal: a worker record with a `crew_lead` flag and optional phone login limited to the foreman template's field actions.
- **Labourers and tradesmen.** Records, not users (L-026). A labourer must hold a work permit from the labour ministry (search summary only: [work permits](https://u.ae/en/information-and-services/jobs/Sector-of-employment/employment-in-the-private-sector/work-permits)). Machine and crane operators are tested every 12 months by an accredited inspection body, and the certificate is a worker record ([Code, section 2.15](https://dmpmedia.dm.gov.ae/uploads/2023/11/Code-of-Safety-ENG_.pdf)). Their wages are private to the employer's payroll, and the portal must never expose them to other companies.

### 2.11 Summary of the reference scenario

| Entity | Portal users | Worker records |
| --- | --- | --- |
| Owner and developer | 9 | 0 |
| PMC | 6 | 0 |
| PQS | 3 | 0 |
| Main consultant (design 7, supervision 12) | 19 | 0 |
| MEP consultant | 12 | 0 |
| Main contractor | 45 | about 120 (plus about 10 chargehands) |
| MEP contractor | 25 | about 70 (plus about 6 chargehands) |
| Subcontractors, civil and MEP | 87 | 556 (not all on site at once) |
| **Total, R1** | **206** | about 400 at peak, 746 over the project |
| Testing lab and inspection body, from R2 | +4 | 0 |

Of the 206, **54 are foremen or supervisors** and about **150 are engineers, managers and office staff**. The peak concurrent figure of 400 is an assumption.

### 2.12 How the numbers move

| Variant | Change | Effect on portal users |
| --- | --- | --- |
| One consultant firm covers architecture and MEP | Shared document controller and accounts officer, one principal | about -3 |
| Main contractor does MEP itself | Removes the 25 MEP contractor users, adds about 13 (MEP manager, 5 MEP engineers, coordinator, QA/QC, 5 MEP foremen) to the main contractor | about -12 |
| No PMC and no PQS | The owner's own team carries the roles | -9 |
| Design-and-build or EPC form | Design team moves under the contractor (lifecycle §2.4) | About the same, different parties |
| Larger tower (above G+12) | First category: three engineers at 10, 7 and 5 years, 18,000 m² each, and a senior safety officer plus a safety officer at the licence stage ([DM building contracting criteria](https://dmpmedia.dm.gov.ae/uploads/2024/02/6.-Contracting-Criteria-for-licensing-and-evaluating-Building-Contracting-Steel-Contracting.pdf), [Code, Table 3](https://dmpmedia.dm.gov.ae/uploads/2023/11/Code-of-Safety-ENG_.pdf)) | Larger |

## 3. The document controller in each entity

A document controller (DC) in the UAE receives, registers, classifies, distributes, tracks and archives project documents under the project's document control procedure, issues transmittals as the audit record of what was sent, to whom, when and at what status, and keeps numbering and revision status current ([industry source: Talentera](https://www.talentera.com/en/blog/document-controller-job-description-uae-construction-engineering/)). The same source lists the registers as drawings, material and technical submittals, method statements, RFIs, inspection requests, non-conformance reports, site instructions, meeting minutes, correspondence and close-out records, and names common platforms (Aconex, SharePoint, Autodesk Construction Cloud, Procore, Asite, ProjectWise) and client portals. The DC reports to a project manager, QA/QC manager, engineering manager or a document control manager.

**Numbering.** I found no UAE standard for project, originator or discipline codes. Practice is whatever the client's or contractor's document control procedure says (industry source, same link and job postings). The configurable per-project numbering in spec 02 §4.2 fits. UNVERIFIED as a UAE-wide pattern. To check, ask one government client and one large developer for their document control procedure.

| Entity | What the DC logs | Transmits to | Receives from | Hands over to |
| --- | --- | --- | --- | --- |
| Owner and developer | Contracts, consultant and contractor appointments, correspondence, owner's authorisations, authority originals such as the permit and NOCs, approvals of variations | Consultant, contractor, PMC | Everyone's formal letters, handover package | Facility operator or the owner's operations team at handover (recipient only, L-042) |
| PMC | Review comments, reports, minutes it issues, client-side correspondence | Owner, consultant, contractor | Contractor and consultant reports | Owner |
| Main consultant (office) | Issued drawings and specifications by revision, design change notices, instructions, RFI responses, design review comments | Contractor DC, MEP consultant, authorities through the contractor PRO (L-040) | Contractor submissions routed by the site DC, MEP drawings | Site DC, owner at handover |
| Main consultant (site) | Incoming contractor submittals, RFIs and inspection requests, outgoing review codes and responses, non-conformance reports, site instructions, minutes | Reviewers (resident engineer, inspectors, discipline engineers) and back to the contractor DC | Contractor DC | Office DC, owner |
| MEP consultant | MEP drawings, MEP submittals and review codes, MEP RFIs | Contractor and MEP contractor DCs, main consultant | MEP contractor DC | Main consultant, owner |
| Main contractor | The master register for the site: IFC drawings received, shop drawings, material submittals (MAS), method statements, RFIs, inspection requests, subcontractor submissions, permits, NOCs, the BPS site reviewing file ([Circular 11-3-1](https://dmpmedia.dm.gov.ae/uploads/2024/11/11-3-1-Site-reviewing-file.pdf)), as-builts, O&M manuals | Consultant site DC (all formal submissions), subcontractor DCs and foremen (controlled copies) | Consultant (IFC, comments, instructions), subcontractors (submissions), authorities through the PRO | Consultant and owner at handover (as-builts, O&M, warranties, training records) |
| MEP contractor | MEP shop drawings, coordination drawings, MEP material submittals, test and commissioning records | Contractor DC or consultant, depending on the contract | Consultants | Main contractor or owner |
| Subcontractor | Its own submittals, drawings, test sheets and O&M, small subcontractors often through the contractor DC | The contractor DC (never the consultant directly) | Contractor DC | Contractor DC |

**Rules the app should keep.**

- A subcontractor's document goes to the consultant through the main contractor, in line with the chain in L-045.
- Each DC sees only documents for which it is a party to the transmittal or its organisation is on the distribution list. Contract documents with money (subcontract agreements and priced BOQs) sit in the contract-scoped class (L-039), so a consultant DC never receives them.
- Review codes A to D and revision numbering are already in spec 02 §5.3 and §4.2.

## 4. Finance staff in each entity and what each must not see

L-039 is the rule: subcontract prices, payments and anything from which the main contractor's margin could be derived are visible only to that subcontract's parties. Site status, delay events and daily reports stay visible up the chain.

| Entity | Finance positions | What they handle | Must not see |
| --- | --- | --- | --- |
| Owner and developer | Finance manager, accountant, contracts manager | Pays certified payment applications of the main contract and fees of the consultants, retention held, bonds received, escrow releases in off-plan projects (spec 05 R4) | Subcontract prices and payments. The contractor's internal budget and margin. Wages of the contractor's workers |
| PMC | Contracts and cost engineer | Reviews payment applications and variations for the client under its delegation | Subcontract prices. The PMC's own fee agreement is separate from the main contract |
| PQS | Principal, senior QS, QS | Values the main contract, checks payment applications and variations for the client | Subcontract prices |
| Main consultant | Accounts officer, supervision QS, resident engineer | Accounts: own fee invoices only. QS and RE: measure and certify the main contract's payment applications | The accounts officer must not see contract values at all. QS and RE must not see subcontract prices |
| MEP consultant | Accounts officer, MEP resident engineer | Same as above for its own fee and for the MEP part of payment certificates | Same |
| Main contractor | Commercial manager, quantity surveyors, project accountant, payroll and WPS officer, procurement engineer | The main contract payment application, subcontract awards, valuations, retention, back-charges, purchase orders, VAT invoices, payroll (wages by the Wage Protection System, search summary only) | One subcontractor's prices from another. Wages are visible only to the payroll role. The main contractor sees the owner's contract but not the owner's other finances |
| MEP contractor | Quantity surveyor, project accountant | If direct to the owner: its own payment applications to the owner. If under the main contractor: its subcontract valuations | If direct: it must not see the main contractor's prices or its subcontractors. If a subcontract: it must not see the main contract or other subcontracts |
| Subcontractors | Commercial or accounts officer (larger ones) | Valuation to the main contractor, retention, back-charges received, variations on its subcontract | The main contract, other subcontracts, the contractor's margin |
| Nominated subcontractors | As a subcontractor | As a subcontractor | Until the owner decides question m, hidden from the owner and consultants like any subcontract |

## 5. Consolidated role catalogue proposal

Table columns: party type (ids from PARTIES.md), role, plain-words sketch, money access (Y or N), typical count on the reference G+10. "Maps to" names the spec 01 §3.4 role that exists today, or **new** where none does. All counts are assumptions at peak construction.

| Party type | Role | Permission sketch in plain words | Money | Count | Maps to (spec 01 §3.4) |
| --- | --- | --- | --- | --- | --- |
| developer | Executive sponsor | Sees dashboards. Approves major variations and contract-level items | Y | 1 | New (view and approve subset of Project director) |
| developer | Development or project director | Approves submittals, variations and delay claims. Sees progress and issues | Y | 1 | Project director |
| developer | Client project manager | Reviews, comments, creates snags, approves non-financial items, joins weekly meetings | Y (view) | 1 | Developer representative or Development manager |
| developer | Client technical engineer | Reviews and views. Creates snags. No approvals of money | N | 2 | Developer representative |
| developer | Contracts and legal manager | Prepares notices and contract correspondence | Y (contract values) | 1 | Legal officer |
| developer | Finance manager | Approves payments of certified amounts | Y | 1 | Developer finance |
| developer | Accountant | Prepares payments | Y | 1 | Developer finance (restricted) |
| developer | Document controller | Registers, transmittals for the owner | N | 1 | **New** (no developer document controller template) |
| pmc | PMC project manager | Acts for the client within a delegation record | Y (within delegation) | 1 | New (PARTIES.md delegation) |
| pmc | PMC construction manager | Reviews site work, snags, meetings | N | 1 | New |
| pmc | PMC planning engineer | Baseline and delay analysis | N | 1 | New (Planner, read side) |
| pmc | PMC contracts and cost engineer | Reviews payment applications and variations | Y | 1 | New |
| pmc | PMC document controller | Registers and transmittals | N | 1 | New |
| pmc | PMC technical and HSE coordinator | Reviews technical and HSE items | N | 1 | New |
| cost_consultant | PQS principal | Reviews and signs valuations, variations | Y | 1 | New (no PQS template) |
| cost_consultant | PQS quantity surveyor | Prepares valuations | Y | 2 | Consultant quantity surveyor |
| lead_consultant | Principal (engineer of record) | Approves drawings, issues instructions, reviews | Y (certifying) | 1 | Lead consultant or design manager |
| lead_consultant | Design manager or project architect | Answers design RFIs, reviews submittals | N | 1 | Lead consultant or design manager |
| lead_consultant | Design architect or engineer | Creates and revises drawings, answers RFIs | N | 3 | New (Design engineer) |
| lead_consultant | Consultant document controller (office) | Issues drawings, transmittals, registers | N | 1 | Consultant document controller |
| lead_consultant | Consultant accounts officer | Invoices its own fees only | Y (own fee only) | 1 | **New** (restricted, no contract values) |
| supervision_consultant | Resident engineer | Reviews, inspects, certifies progress and payments, runs the site team | Y (certifying) | 1 | Resident engineer |
| supervision_consultant | Assistant resident engineer | Reviews, inspects | N | 1 | Resident engineer (narrowed) |
| supervision_consultant | Site engineer (civil, architectural) | Inspects works, material inspections, raises non-conformance reports | N | 3 | Inspector or Resident engineer (narrowed) |
| supervision_consultant | Inspector | Inspects, raises snags and non-conformance reports | N | 3 | Inspector |
| supervision_consultant | Supervision quantity surveyor | Measures and prepares certificates | Y | 1 | Consultant quantity surveyor |
| supervision_consultant | Consultant HSE adviser | Reviews contractor HSE records | N | 1 | Consultant HSE adviser |
| supervision_consultant | Survey inspector | Checks setting out | N | 1 | New (Inspector, survey scope) |
| supervision_consultant | Site document controller | Receives contractor submissions, issues responses | N | 1 | Consultant document controller |
| design_subconsultant (MEP) | MEP lead engineer | Approves MEP drawings and MEP submittals | Y (certifying, MEP part) | 1 | Lead consultant or design manager (MEP scope) |
| design_subconsultant (MEP) | MEP design engineer | Creates MEP drawings, answers RFIs | N | 3 | New (Design engineer) |
| design_subconsultant (MEP) | MEP resident engineer | Reviews and inspects MEP, certifies MEP part | Y | 1 | Resident engineer (MEP scope) |
| design_subconsultant (MEP) | MEP site engineer | Inspects MEP works | N | 4 | Inspector (MEP scope) |
| design_subconsultant (MEP) | MEP inspector | Inspects, raises snags | N | 1 | Inspector |
| design_subconsultant (MEP) | MEP document controller | Registers and transmittals | N | 1 | Consultant document controller |
| design_subconsultant (MEP) | MEP accounts officer | Invoices its own fees | Y (own fee only) | 1 | **New** (as above) |
| main_contractor | Project director | Oversees. Approves subcontract awards and budget | Y | 1 | Project manager (wider scope) |
| main_contractor | Project manager | Submits, runs the project, invites subcontractors | Y | 1 | Project manager |
| main_contractor | Construction manager | Directs site work, requests inspections | N | 1 | **New** (PM without commercial) |
| main_contractor | Site engineer, including senior | Daily reports, inspection requests, submittals | N | 6 | Site engineer |
| main_contractor | Project engineer | Technical coordination, RFIs, submittals | N | 2 | Site engineer (office scope) or New |
| main_contractor | Technical office engineer | Prepares shop drawings | N | 1 | **New** |
| main_contractor | Site surveyor and assistant | Setting out, as-built survey, drawing pins | N | 2 | Surveyor |
| main_contractor | Planner | Programme, progress, delay events | N | 1 | Planner |
| main_contractor | Commercial manager | Payment applications, variations, subcontracts | Y | 1 | Commercial manager (R2) |
| main_contractor | Quantity surveyor | Valuations, back-charges | Y | 2 | Quantity surveyor |
| main_contractor | QA/QC engineer | ITPs, inspection requests, non-conformance responses | N | 1 | QA/QC engineer or manager |
| main_contractor | QC inspector | Records inspections | N | 2 | QA/QC engineer (narrowed) |
| main_contractor | Lab technician | Records test results | N | 1 | Lab technician |
| main_contractor | HSE staff | Permits, incidents, observations, toolbox talks | N | 4 | HSE officer, HSE manager |
| main_contractor | Procurement engineer | Purchase orders, supplier submittals | Y (own purchases) | 1 | Procurement officer (R3) |
| main_contractor | Storekeeper | Receives and inspects material | N | 2 | Storekeeper |
| main_contractor | Permits liaison (PRO) | Maintains permits, NOCs and uploads of authority documents | N | 1 | Permits liaison (PRO) |
| main_contractor | Timekeeper and HR | Attendance, worker records, no wages | N | 1 | Timekeeper or HR |
| main_contractor | Document controller | Master registers, transmittals, controlled copies | N | 2 | Contractor document controller |
| main_contractor | Project accountant | Payments, retention, tax invoices | Y | 1 | Project accountant (R4) |
| main_contractor | Payroll and WPS officer | Payroll files | Y (wages only) | 1 | Contractor HR (payroll), WPS submitter (R3) |
| main_contractor | General foreman and foreman | Daily crews, hazards, toolbox attendance on a phone | N | 10 | Foreman |
| main_contractor (package MEP) | MEP project manager | As project manager for the MEP package | Y | 1 | Project manager |
| main_contractor (package MEP) | MEP site engineer | Daily reports, inspection requests | N | 7 | Site engineer |
| main_contractor (package MEP) | MEP coordinator and technical office | Coordination and shop drawings | N | 2 | **New** |
| main_contractor (package MEP) | MEP planner, QA/QC, HSE, storekeeper, DC | Same as the main contractor equivalents | N | 7 | As main contractor |
| main_contractor (package MEP) | MEP quantity surveyor and accountant | Valuations and payments | Y | 2 | Quantity surveyor, Project accountant |
| main_contractor (package MEP) | MEP foreman | Same as foreman | N | 6 | Foreman |
| domestic or nominated subcontractor | Subcontractor project manager or engineer | Submits, requests inspections, applies for payment on its own subcontract | Y (own) | 36 | Subcontractor PM, Site engineer |
| domestic or nominated subcontractor | Subcontractor foreman or supervisor | Same as foreman | N | 38 | Subcontractor foreman |
| domestic or nominated subcontractor | Subcontractor HSE, QC or document coordinator | Records safety and quality items, controlled documents | N | 7 | Subcontractor HSE representative, **New** for document controller |
| domestic or nominated subcontractor | Subcontractor commercial or accounts officer | Valuations and payments on its own subcontract | Y (own) | 6 | Spec 07 names it. No spec 01 template |
| testing_lab, tpi_agency (R2) | Laboratory or inspection user | Uploads certificates only for requests assigned to it | N | 4 | Testing laboratory user |
| host tenant | Tenant admin and read-only auditor | Admin only, and read-only audit | N | 2 (assumption) | Tenant admin, Read-only auditor |

**Totals.** R1 portal users on the reference project: **206**, with 54 foremen or supervisors. With the two tenant roles the total is 208. From R2 the labs and the inspection body add 4. Workers: about 400 at peak and 746 over the project, all records.

**By entity:** owner 9, PMC 6, PQS 3, main consultant 19, MEP consultant 12, main contractor 45, MEP contractor 25, subcontractors 87.

## 6. Differences in other emirates

Lifecycle §1.1 and §3 already list the authority and permit differences. This section covers only what changes people and registrations.

| Emirate | What changes for roles and registrations | Source |
| --- | --- | --- |
| Abu Dhabi | Engineers carry a professional grade: Intern, Practitioner, Professional or Expert Engineer, under Administrative Decision 113/2025 of 1 December 2025. Each grade needs an approved qualification, exams and a mix of experience and professional development units. What each grade may sign is not stated in the news item. Firms are classified through the municipality's electronic classification system, which assigns the engineers to the activities of the category. A 2026 circular says supervision consultants and contractors share liability for non-compliance and that the consultant and contractor jointly sign certified technical reports, with contractors notifying the supervision consultant before major phases | [DMT grades announcement](https://www.dmt.gov.ae/en/Media-Centre/News/DMT-New-Engineers-Professional-Grades-and-Enhanced-Standards), [DMT classification and occupation guide](https://www.dmt.gov.ae/-/media/Project/DMT/DMT/E-Library/2021/Classification-and-Occupation-Services-and-Procedures-Guide-ENG_V04.pdf), [industry source: Circular No. 9 of 2026 commentary](https://uaeahead.com/circular-9-2026-abu-dhabi-construction/) (the primary circular page did not load) |
| Sharjah | The municipality issues an engineer card. The application needs an attested engineering certificate for new cards, and civil and architectural engineers sit a site test. A building permit file includes the consultant contract and licence, the consultant engineer card, the contractor's licence and the contractor engineer card. The consultant also handles approvals with the local utility (search summary only, utility regulations copy). | Search summary only: [Sharjah Municipality FAQ](https://portal.shjmun.gov.ae/en/FAQ/Pages/Home.aspx), [required documents](https://portal.shjmun.gov.ae/en/eservices/Attachements/Required_Documents.pdf) |
| Free zones (Dubai) | The zone authority's own rules apply. Lifecycle §3.2 has the DDA completion documents (including a SIRA CCTV approval and a civil defence certificate) | Lifecycle §3.2 |
| Dubai | Rules above. Dubai also has a 2025 law on construction safety (Decree No. 19 of 2025) that applies the Safety Code to every contractor and consulting firm, in all zones including free zones | [Decree No. 19 of 2025](https://dlp.dubai.gov.ae/Legislation%20Reference/2025/Decree%20No.%20%2819%29%20of%202025%20Concerning%20Safety%20in%20Construction%20Work.html) (Article 4 read) |

**Consequence for the app.** The registration or qualification of a person and a firm is a **record with an issuing authority, a number and an expiry**, not a hard-coded Dubai rule. The data model needs: firm classification (authority, activity code, category), person registration (body, membership number, grade, test passed, card number and expiry) and the check that the firm's staff meet the category minimum (for example 2 civil engineers in a Dubai G+12 contractor).

## Implications for the app

Status key: **Covered** (cite section), **Partly covered** (what is missing), **Gap**. Module files are `docs/product/modules/0N-*.md` on origin/main. PARTIES.md is on the branch of PR #62.

1. **Money follows the contract holder, not the trade.** An MEP contractor appointed by the owner is a direct contractor. The same MEP firm under the main contractor is a subcontract. The platform needs the contract's counterparty to decide visibility, so the party model needs a second contractor row with a package attribute (for example `mep`). *Partly covered:* PARTIES.md §1 point 4 (contract-scoped `CON` class) and §2.3 (`enabling_contractor`), but there is no direct-MEP-contractor type. Spec 05 §3.1.
2. **Spec 05 §3.1 conflicts with L-039.** Its `subcontract` row gives the developer "summary totals only, if the contract allows". L-039 hides subcontract money from the client and the consultant, including derived totals. *Gap (conflict to resolve in the spec 05 follow-up).* Spec 07 §3.1 lists "Consultant / PMC" as one party, while PARTIES.md puts the PMC in class `developer`.
3. **Add the missing role templates.** From section 5: developer document controller, PMC roles, PQS principal, design engineer, consultant accounts officer (restricted to its own fee), construction manager, technical office engineer, MEP coordinator, subcontractor document controller, subcontractor commercial officer. *Partly covered:* spec 01 §3.4.2 and §3.4.3 already cover about 70 per cent. Spec 02 §3.1 lists a subcontractor document controller, but spec 01 §3.4.2 has no template for it.
4. **Mandatory government fields per project.** Section 2.6 lists the Dubai BPS site reviewing file and the periodic inspection report (at least one every two weeks). The owner wants these as mandatory referenced documents. *Partly covered:* spec 02 §5.1 (permit and NOC lifecycle) and spec 03 §7.5 (the `dxb.dm.periodic_inspection` profile, shipped as `template_pending`) cover the report and the NOC. There is no per-project checklist that blocks handover until each mandatory document exists, and the site reviewing file items (subcontractor record, thermal insulation record, soil bearing letter, pile tests, concrete results) are not listed as required records.
5. **Person and firm registrations.** Society of Engineers membership, exam status, firm classification category (for example Dubai Category 2 for G+12, with 2 engineers), SIRA cards, civil defence company approval, DEWA enrolment. *Partly covered:* spec 01 §6.10 and §4.2 hold only the organisation's trade licence number and expiry. Nothing holds a person's registration or a firm's classification. *Gap* for person and classification records, and for a check that a subcontractor's licence activity matches its trade.
6. **Safety staffing rules.** The Code gives staff numbers by employees per shift for contractor and consultant. *Partly covered:* spec 04 §3.1 has HSE officer, HSE manager and consultant HSE adviser roles. The senior safety officer, safety officer and safety inspector grades and the Table 2 and Table 4 minimums are not modelled. Rule pack data (ADR-0006), with the 2026 Safety Guide to be read first.
7. **Subcontractor register for the site file.** BPS wants a record of every subcontractor working on site. *Partly covered:* spec 01 §5.5 (participant lifecycle) holds the participants. It needs a link to the licence activity and the work package.
8. **Document controller flows per entity.** Section 3. *Covered:* spec 02 §4.2 (numbering), §5.2 (CDE containers), §5.3 (submittals with review codes), §5.5 (instructions, transmittals). *Partly covered:* the rule that a subcontractor's documents reach the consultant only through the main contractor, and that a DC never receives contract documents with money, is not stated as a visibility rule.
9. **Foremen, chargehands and workers.** *Covered:* spec 01 §3.4.2 (Foreman, L-026 labourers as records) and spec 06 §3.2 (workforce). *Gap:* chargehand and the `crew_lead` flag, and the foreman's lack of a statutory grade (UNVERIFIED).
10. **Scale and cost of the portal.** About 206 R1 users on one G+10, of whom 54 are foremen on phones and about 87 belong to subcontractors. Licences are per owner deployment, so subcontractor onboarding by the main contractor (spec 01 §5.5, invite) is the main driver of load. *Covered:* spec 01 §8.4 (subcontractor foreman on a phone) and §5.5. *Gap:* no onboarding bulk flow for 20 or more subcontractors at once is specified.
11. **Authorities record-only.** *Covered:* L-040, PARTIES.md §2.4, spec 02 §5.1.
12. **Other emirates.** Section 6 says the registration model must be data. *Partly covered:* spec 03 §7.5 (report profiles per authority) is data driven. The person and firm registration model above is not.

## Sources

Official or primary (fetched and read):

- Dubai Municipality: [Consultants and contractors licensing standards](https://www.dm.gov.ae/municipality-business/consultants-and-contractors-licensing-standards/), [Engineering consultancy staff requirements](https://dmpmedia.dm.gov.ae/uploads/2024/02/1.-Engineering-Consultancy-Activity-Technical-Staff-Requirements.pdf), [Contracting activities classification](https://dmpmedia.dm.gov.ae/uploads/2024/02/4.-Contracting-Activities-Classfication.pdf), [Contracting activity and technical staff table](https://dmpmedia.dm.gov.ae/uploads/2024/02/5.-Contracting-Activity-and-Technical-Staff-Requirements.pdf), [Building contracting criteria](https://dmpmedia.dm.gov.ae/uploads/2024/02/6.-Contracting-Criteria-for-licensing-and-evaluating-Building-Contracting-Steel-Contracting.pdf), [Circular 11-3-1 site reviewing file](https://dmpmedia.dm.gov.ae/uploads/2024/11/11-3-1-Site-reviewing-file.pdf), [Circular 11-6-1 periodic inspection](https://dmpmedia.dm.gov.ae/uploads/2024/11/11-6-1-The-periodical-inspection-and-reviewing-of-the-building-sites.pdf), [Code of Construction Safety Practice](https://dmpmedia.dm.gov.ae/uploads/2023/11/Code-of-Safety-ENG_.pdf).
- Dubai Legal Portal: [Administrative Resolution No. 253 of 2021](https://dlp.dubai.gov.ae/Legislation%20Reference/2021/Administrative%20Resolution%20No.%20%28253%29%20of%202021%20Approving%20the%20Technical%20Qualification%20Requirements%20and%20Criteria.html), [Administrative Resolution No. 275 of 2024](https://dlp.dubai.gov.ae/Legislation%20Reference/2024/Administrative%20Resolution%20No.%20%28275%29%20of%202024%20Replacing%20Engineering%20Firms%20and%20Contracting%20Companies.html), [SIRA Resolution No. 1 of 2018](https://dlp.dubai.gov.ae/Legislation%20Reference/2018/Resolution%20No.%20%281%29%20of%202018.html), [Decree No. 19 of 2025](https://dlp.dubai.gov.ae/Legislation%20Reference/2025/Decree%20No.%20%2819%29%20of%202025%20Concerning%20Safety%20in%20Construction%20Work.html).
- Abu Dhabi Department of Municipalities and Transport: [professional grades for engineers](https://www.dmt.gov.ae/en/Media-Centre/News/DMT-New-Engineers-Professional-Grades-and-Enhanced-Standards), [classification and occupation services guide](https://www.dmt.gov.ae/-/media/Project/DMT/DMT/E-Library/2021/Classification-and-Occupation-Services-and-Procedures-Guide-ENG_V04.pdf).

Industry sources (fetched and read):

- [Turner & Townsend, Global construction market intelligence 2025, UAE](https://marketintelligence.turnerandtownsend.com/uaemi-2025/construction-cost-performance).
- [Talentera, document controller job description, UAE](https://www.talentera.com/en/blog/document-controller-job-description-uae-construction-engineering/).
- [UAE Ahead, commentary on Abu Dhabi Circular No. 9 of 2026](https://uaeahead.com/circular-9-2026-abu-dhabi-construction/).

Seen in search results only (page not fetched or fetch failed):

- [DEWA enrolment of consultants and contractors](https://dewa.gov.ae/en/about-us/service-guide/general-information/enrollment-of-consultants-contractors) (403), [DEWA 11 kV substation contractor requirements](https://www.dewa.gov.ae/-/media/Files/PVT/Mandatory-requirements-for-enlisting-as-DEWA-approved-Private-11KV-Substation-Contractors.ashx).
- [Dubai Civil Defence company approval](https://www.dcd.gov.ae/portal/en/e-services/company-approval-services) (503), [DCD approval of drawings](https://www.dcd.gov.ae/portal/en/item/16-approval-of-drawings.jsp) (503).
- [Executive Council Resolution No. 28 of 2022](https://dlp.dubai.gov.ae/Legislation%20Reference/2022/Executive%20Council%20Resolution%20No.%20%2828%29%20of%202022%20Concerning%20the%20Insurance%20Policy%20Required.html).
- [MOHRE Ministerial Resolution No. 340 of 2026](https://www.mohre.gov.ae/assets/download/1f19ab7b/Ministerial%20Resolution%20No.%200340%20of%202026.pdf.aspx), [UAE government portal, work permits](https://u.ae/en/information-and-services/jobs/Sector-of-employment/employment-in-the-private-sector/work-permits).
- [DM guideline GU48 on cranes, hoists and lifts](https://www.dm.gov.ae/wp-content/uploads/2025/02/DM-HSD-GU48-ECLA2_Technical-Guidelines-for-Examination-and-Certification-of-Cranes-Hoists-Lifts-and-Other-Lifting-Equipment_V5.pdf), [DM Central Laboratory](https://www.dm.gov.ae/municipality-business/dubai-central-laboratory/).
- [Sharjah Municipality FAQ](https://portal.shjmun.gov.ae/en/FAQ/Pages/Home.aspx), [Sharjah required documents](https://portal.shjmun.gov.ae/en/eservices/Attachements/Required_Documents.pdf).

Repository documents relied on: `docs/product/research/uae-project-lifecycle.md` (§1, §2.1, §2.4, §3.2, §4, §7), `docs/product/modules/01-platform-core.md` (§3.4, §4.2, §5.5, §6.10, §8.4), `docs/product/modules/02-document-control-and-approvals.md` (§3.1, §4.2, §5.1 to §5.5), `docs/product/modules/03-planning-progress-and-meetings.md` (§7.5), `docs/product/modules/04-quality-hse-and-handover.md` (§3.1), `docs/product/modules/05-commercial-and-contracts.md` (§3.1), `docs/product/modules/06-resources-and-supply-chain.md` (§3.2), `docs/product/modules/07-finance-and-tax.md` (§3.1), `docs/LEDGER.md` (L-039, L-040, L-043), and `docs/product/PARTIES.md` on the branch `claude/p1-party-model`.

## Claims marked UNVERIFIED

| Claim | Why unverified | How to check |
| --- | --- | --- |
| The 1998 bylaw sets staffing for consultancy firms | Resolution 253 says it applies, but I did not read the bylaw text | Read [Administrative Resolution No. 51 of 1998](https://dlp.dubai.gov.ae/Legislation%20Reference/1998/Administrative%20Resolution%20No.%20%2851%29%20of%201998%20Issuing%20the%20Implementing%20Bylaw%20of%20Local%20Order%20No.%20%2889%29%20of%201994.html) and Resolution 255 of 2021 |
| Labour standard "160 m² per labourer, minimum 70" for the G+12 category | My reading of a bilingual table | Check the English column of the DM criteria PDF with a DM officer |
| The Code's safety tables are current | A 2026 Safety Guide (Administrative Resolution No. 112 of 2026) and a 2025 OHS practitioner certification scheme appeared in search results and were not read | Read both on the Dubai Legal Portal and the DM site |
| DEWA enrolment categories and requirements | Page returned 403 | Open the DEWA enrolment page and the consultant and contractor guide in a browser |
| Civil Defence approval of installers, approved fire fighting supervisor, product register | Pages returned 503 | Open the DCD company approval pages in a browser |
| Executive Council Resolution 28 of 2022 insurance duration | Seen in a search summary and in Resolution 275 | Read the Dubai Legal Portal English text |
| MOHRE wage protection rules and the 2026 resolution numbers | Search summary only | Open the MOHRE resolution |
| Lift contractor approval list at DM and Local Order 61 of 1991 | Search summary only | Ask DM (800900) or search Dubai BPS |
| Licence activities for HVAC, plumbing and fire fighting contractors | Not in the DM list I read | Check the Dubai economic department activity list |
| District cooling provider approval for towers | Practice, not checked | Ask a Dubai developer |
| Telecom operator approval of ELV installers | Search found only equipment type approval | Ask du and e& for their contractor listing |
| Abu Dhabi grades: what each may sign; Circular No. 9 of 2026 content | The news item gives no detail, and the commentary is an industry source | Open the DMT circular in a browser |
| Sharjah engineer card and consultant duties | Search summary only | Open the Sharjah Municipality pages |
| A PQS firm registers under activity 742137 | Inference from the activity name | Check the firm's licence |
| No statutory foreman or chargehand grade | I found none; absence is not proof | Ask a Dubai contractor's HR and the labour ministry |
| Typical headcounts for every entity | Assumptions for a case study, no UAE source gives staffing for a G+10 | Interview one Dubai developer, one consultant and one contractor with a recent G+10 |
| Document numbering has no UAE standard | I found none | Ask for two client document control procedures |

## Pages to verify in a real browser

- [DEWA enrolment of consultants and contractors](https://dewa.gov.ae/en/about-us/service-guide/general-information/enrollment-of-consultants-contractors) and [the enrolment guide](https://dewa.gov.ae/-/media/Files/Builder/Enrollment-Guide/Builder-Enrollment-Consultant-and-Contractor-Guide.ashx) (403 to cloud fetches).
- [Dubai Civil Defence company approval](https://www.dcd.gov.ae/portal/en/e-services/company-approval-services) and [approval of drawings](https://www.dcd.gov.ae/portal/en/item/16-approval-of-drawings.jsp) (503).
- [DM Central Laboratory page](https://www.dm.gov.ae/municipality-business/dubai-central-laboratory/) and DM's list of approved inspection bodies.
- [The Dubai Legal Portal text of Administrative Resolution No. 112 of 2026](https://dlp.dubai.gov.ae/Legislation%20Reference/2026/Administrative%20Resolution%20No.%20%28112%29%20of%202026%20Approving%20the%20Safety%20Guide%20for%20Construction%20Works.pdf) and the DM OHS practitioner certification scheme (search result only).
- [Sharjah Municipality portal FAQ and required documents](https://portal.shjmun.gov.ae/en/FAQ/Pages/Home.aspx).
- The Abu Dhabi circular behind [the UAE Ahead commentary](https://uaeahead.com/circular-9-2026-abu-dhabi-construction/) on the DMT news pages.
- Job boards (Gulf Talent, Bayt) returned 403 to cloud fetches. Staffing and duties for resident engineer and document controller roles can be checked there.

## Deviations from the brief

- The brief asked for a table per entity with "stages when active". I gave the per-position stage letters and one entity-by-stage matrix in section 1.
- The brief asked for Abu Dhabi and Sharjah differences. I confirmed Abu Dhabi engineer grades and one 2026 circular (the latter only through commentary), and Sharjah only through search summaries. Both are marked UNVERIFIED.
- I found no UAE source that gives staffing for a G+10, so every headcount is an assumption. The only statutory minimums are the Dubai category 2 engineer numbers, the labour standard and the safety staff tables.
- Job-board pages returned 403, so the document controller practice rests on one fetched industry article and on search summaries.
