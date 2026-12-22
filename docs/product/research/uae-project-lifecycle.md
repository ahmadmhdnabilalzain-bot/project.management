# UAE construction project lifecycle and parties by stage

- **Research date:** 2026-12-07.
- **Ledger:** L-044 (the owner asked how a project proceeds in the UAE for residential, industrial and commercial work), L-042 (start to handover only), L-043 (the project host is the consultant or the project owner), L-040 (authorities never log in), L-038 (every party type).
- **Purpose:** settle the party catalogue (`docs/product/PARTIES.md`, PR #62) and the first-release (R1) party scope.
- **Status:** research input, not a decision. Nothing here changes a spec.

## How to read this document

Every regulatory or authority claim carries a source tag such as [S3]. Sources are listed in section 8 with the access date. A claim with no tag is practice knowledge, and it is marked **UNVERIFIED** where it could matter. Official pages that returned an error to a cloud fetch are listed under "Pages to verify in a real browser".

Two limits apply:

- Several detailed procedures (Dubai BPS, Dubai Municipality permit steps, Civil Defence submissions) sit behind pages that did not load or did not show the step list. The stage model below therefore leans on the pages that did load and marks the rest.
- Fees, timelines and form numbers change. They are quoted only where an official page showed them, and they are not meant to be copied into a rule pack (ADR-0006) without a browser check.

## 1. Stage model

The platform covers **start to handover** (L-042). Ten stages are used here. Stage numbers are the column headings of the matrix in section 4.

| No. | Stage | What happens | Typical output |
| --- | --- | --- | --- |
| S1 | Feasibility, land and plot | The developer secures the plot, checks zoning and plot rules, appoints a lead consultant and often a PMC and cost consultant | Plot ownership or lease, master developer NOC where there is one, feasibility and budget |
| S2 | Design and design approvals | Concept, schematic and detailed design. Authority design reviews run alongside (planning, fire and life safety, sustainability rating) | Approved drawings, tender package |
| S3 | Tender and award | Tender, bid evaluation, negotiation, contract signature, bonds and insurance | Signed contract, performance bond, advance payment guarantee, contractor's all-risks policy |
| S4 | Permits and NOCs | Building permit and the NOCs of the utilities, civil defence, roads and others. In Dubai the application runs through the Dubai BPS portal [S1] | Building permit, stamped drawings, NOCs |
| S5 | Mobilisation and enabling works | Site set-up, site permits, demolition, excavation, shoring and piling, temporary utilities | Site established, enabling works complete |
| S6 | Construction | Substructure, superstructure, envelope, MEP, finishes, with inspections at hold points | Work inspections (WIR), material approvals, payment certificates |
| S7 | Testing and commissioning | Systems tested and commissioned, third-party inspections, snagging | Test certificates, commissioning reports, snag lists |
| S8 | Authority completion | Joint inspection by the authorities, then the completion certificate and utility connections [S1] | Building completion certificate, civil defence certificate, utility connections |
| S9 | Handover and taking-over | Handover dossier, O&M manuals, as-builts, training, taking-over certificate | Taking-over certificate, handover pack |
| S10 | Close-out (outside current scope) | See section 6 | Not modelled |

### 1.1 Emirate differences

| Emirate | Building authority and portal | Notes | Status |
| --- | --- | --- | --- |
| Dubai (mainland) | Dubai Municipality (DM). Applications go through Dubai BPS. The portal splits the process into the building permit with plot demarcation, then a unified inspection by all government entities, then the completion certificate and connections [S1] | Agencies review the application and upload the NOCs they require, and DM issues the permit [S1] | Portal text from a search summary. The portal page itself returned 503. UNVERIFIED in detail |
| Dubai (free zones and special zones) | The zone authority acts as building authority. Trakhees (Ports, Customs and Free Zone Corporation) issues building permits in its zones, such as JAFZA [S4]. The Dubai Development Authority (DDA) issues the building completion certificate in its zones, applied for by the contractor [S5] | A free-zone permit can need an authority-specific HSE permit as well [S4] | Trakhees scope in a third-party guide only. UNVERIFIED which zones. DDA step list read from its page |
| Abu Dhabi | Department of Municipalities and Transport (DMT). The Binaa platform replaces the older paper permit flow, launched June 2025 with new private villas first [S6]. Other statutory authorities (civil defence, utilities, roads) give approvals before the permit [S7] | The Estidama Pearl rating is tied to the permit and to the completion certificate: a design rating before the building permit, a construction rating before the completion certificate [S8] | Binaa phase plan beyond villas UNVERIFIED. Estidama rule read from the 2010 manuals and a search summary, so the current rule is UNVERIFIED |
| Sharjah | Sharjah Municipality. A consultant verifies the building against the approved drawings and issues a completion certificate before the owner applies for the building completion certificate [S9]. Civil defence completion certificates are on the checklist for commercial and industrial buildings [S9] | Contractor licence and contractor engineer card are required [S9] | Official pages were thin. UNVERIFIED beyond these points |
| Northern emirates (Ajman, Umm Al Quwain, Ras Al Khaimah, Fujairah) | Each has its own municipality. Ras Al Khaimah's RAKEZ publishes guidance on development permits and NOCs for its free zone [S10] | Not researched in depth | UNVERIFIED. Treat as "municipality permit plus civil defence plus utilities", and confirm per project |

**Takeaway for the product.** The stage shape is the same everywhere: design approval, permit, inspection, completion certificate. The authority names, portal names and NOC lists differ. The platform should model the NOC and permit as a record type with an issuing authority chosen from a list (spec 02 NOC lifecycle), not hard-code one emirate's flow.

## 2. By project type

### 2.1 Residential

| Sub-type | What differs |
| --- | --- |
| Villa | Small team: owner, a consultant, a contractor. Dubai Municipality publishes a separate permit procedure for residential villas, private and investment [S2]. Little or no PMC |
| Low-rise and mid-rise | Developer, lead consultant, supervision consultant, main contractor with domestic subcontractors. Standard Dubai route with civil defence approval before permit and before completion [S11] |
| High-rise | Adds specialist consultants (structural peer review, façade, vertical transport, fire and life safety), a PMC, a cost consultant, and heavier civil defence and traffic approvals. A traffic impact study and SIRA CCTV design approval appear among the DDA completion documents (villas excluded for SIRA) [S5] |
| Master community | A **master developer** sets plot rules and issues a no-objection to each plot developer. Dubai's project registration asks for a main developer NOC where applicable [S3]. Infrastructure is built first, often by an enabling or infrastructure contractor. Many sub-developers build on plots |

**Off-plan residential** (units sold before completion) adds a financial track that runs beside construction.

- **Dubai.** The developer registers the project with the Dubai Land Department (DLD) through the Oqood portal and opens an escrow account at an account custodian. Conditions include freehold or long-term lease land, prior developer registration in Trakheesi, approved project plans, final building permits, and a 30 per cent guarantee met by 30 per cent construction, a bank guarantee or a cash deposit [S3]. The DLD fee and other details are on the page and are not repeated here. Disbursements from the escrow account are tied to DLD technical reports that show construction progress [S12].
- **Abu Dhabi.** Law No. 3 of 2015 requires a dedicated escrow account with an approved trustee for each off-plan project, and Law No. 2 of 2025 amended it. Decision No. 24 of 2025 lets the regulator approve withdrawals before the 20 per cent completion threshold in qualifying cases [S13]. These facts come from law-firm commentary, not the primary texts, so they are UNVERIFIED until checked on the DMT or ADREC pages.
- **Effect on the platform.** The escrow bank approves releases against certified progress. That makes the progress certificate and the independent technical report evidence for a third party. The owner has asked whether the bank logs in (owner question i). PARTIES.md treats it as record-only by default.

**Contract forms.** Villas and small works often use a short lump-sum contract. Mid- and high-rise work commonly uses a FIDIC-based construction contract. See 2.4.

### 2.2 Commercial

| Sub-type | What differs |
| --- | --- |
| Offices | Core and shell first, then tenant fit-out as separate packages. Fit-out needs its own landlord approval and often its own authority approvals (UNVERIFIED which). Many fit-out contractors, each with their own consultant |
| Retail and mall | Anchor tenants and fit-out dominate the programme. Tenant coordination and handover per unit is large. The developer's tenant fit-out guidelines are part of the contract documents |
| Hotel | An operator (brand) issues design standards and sign-off. It is a party with approval rights during design and commissioning. UNVERIFIED as a general rule, but standard in practice. Pre-opening and operator takeover overlap with testing and commissioning |

Commercial projects usually use a FIDIC-style construction or design-and-build contract. A commercial developer may also use a construction manager or a PMC with several packages.

### 2.3 Industrial

| Sub-type | What differs |
| --- | --- |
| Warehouse and logistics | Fast, light permit route. Often inside a free zone, so the zone authority is the building authority. JAFZA publishes a development control regulation for industrial facilities (updated July 2025 on its page) [S14]. Civil defence still applies |
| Factory | Adds process equipment installation, environmental and industrial licences, and utility capacity (power, water, gas). The owner often signs a design-and-build or EPC contract with one contractor |
| Process plant | Adds a **process licensor or technology vendor** who supplies the process design and performance guarantees. Heavy commissioning phases (mechanical completion, pre-commissioning, commissioning, performance test). Environmental clearance is a gate in Dubai for industrial projects [S2a] |

**Industrial zones.** A free-zone authority sets plot, design and permit rules.

- Trakhees is the building authority in JAFZA and other Trakhees zones. The JAFZA rules define a building permit as one issued by the civil engineering department of the authority [S4].
- KEZAD (Abu Dhabi): its one-stop shop follows the investor's building permit on the Abu Dhabi municipality portal, and KEZAD reported a shorter building permit review cycle [S15]. The page is undated and the figures are historical. KEZAD's own design-review procedure was not found. UNVERIFIED.
- Dubai Industrial City: nothing official was found on who issues the permit there. UNVERIFIED. Check with the zone operator.

### 2.4 Contract forms

FIDIC describes the three main forms by who does the design [S16]:

| Form | When FIDIC says to use it |
| --- | --- |
| Red Book (Construction) | The employer does most of the design and an Engineer administers the contract |
| Yellow Book (Plant and Design-Build) | The contractor does most of the detailed design to the employer's requirements |
| Silver Book (EPC/Turnkey) | The contractor takes total design and construction responsibility for a fixed price and time, often with no Engineer |

What this means for parties:

- **Red:** the lead consultant designs, and a supervision consultant or the lead consultant acts as the Engineer. The consultant-contractor-developer approval loop (L-023) is strongest here.
- **Yellow and design-and-build:** the contractor employs the designer. The design sub-consultants are then appointed by the **contractor**, not by the lead consultant. PARTIES.md has `design_subconsultant` appointed by `lead_consultant`, so this case needs a second appointer. See section 7.1.
- **Silver and EPC:** there may be no Engineer. The developer's side is a PMC or the employer's representative. The review chain has fewer consultant steps.
- Which edition (1999 or 2017) a UAE project uses varies, and the UAE amends FIDIC with particular conditions. UNVERIFIED as a general statement.

### 2.5 Decennial liability (all types)

The new Civil Transactions Law (Federal Decree-Law No. 25 of 2025) carries the ten-year joint liability of contractor and engineer in Articles 821 to 824, from 1 June 2026. The existing repository verification covers this (`docs/product/research/regulatory-verifications.md`, item 1). It matters for handover records: the 10-year period runs from handover to the employer, so the platform's handover date is a legally relevant date.

## 3. Stage detail by emirate (permit stages)

This section keeps the stage detail that the official pages did show.

### 3.1 Dubai mainland

1. **Design submission and approval.** Consultant prepares drawings. Authority reviews them through Dubai BPS, and agencies upload their NOCs [S1].
2. **Building permit.** DM issues the permit and stamps the drawings. The consultant or contractor reports on site and the contractor is registered with DM (contractor registration is covered by DM licensing standards pages) [S1, S2].
3. **Construction inspections.** DM carries out technical inspections of under-construction sites [S2]. NOCs must be obtained before any work starts on site [S17].
4. **Completion.** Once the contractor or consultant reports completion, a joint team of authorities inspects, the completion certificate is issued, and connections are made [S1]. DM's legal text bars a completion certificate unless a valid fire safety certificate was issued [S11].

### 3.2 Dubai free zones

In a DDA zone, the contractor applies for the building completion certificate after: structural completion inspection approval, final land demarcation approval, an accepted third-party building survey report (not for villas) and major comments closed. The required documents include the civil defence certificate, an approved traffic impact study, the main consultant's compliance certificate, sewerage connection approval, the owner's NOC and, outside villas, SIRA CCTV design approval [S5].

In a Trakhees zone, a building permit comes from the Trakhees civil engineering department. Master plan and development control regulation approval is a separate earlier step [S4].

### 3.3 Abu Dhabi

Other statutory authorities give approvals, and the building permit follows from the municipality [S7]. The Estidama design rating precedes the building permit, and the construction rating precedes the completion certificate [S8]. Binaa is the digital platform for permits [S6].

## 4. Party-by-stage matrix

**Mode key.**

- **Login:** a party that works in the platform.
- **Record:** tracked as a record. Another party uploads its documents. Nobody from it logs in.
- **Out:** out of scope, with the reason.

"In PARTIES.md" says whether the type exists in the catalogue on PR #62. New means this document found it missing.

| Party | In PARTIES.md | Mode | S1 Feasibility | S2 Design | S3 Tender | S4 Permits | S5 Mobilise | S6 Construct | S7 Test and commission | S8 Authority completion | S9 Handover |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Developer / client (project owner) | `developer` | Login | Secures plot, sets budget, appoints team | Approves design | Awards contract | Signs applications as owner, owner NOC | Hands over site | Approves variations, pays | Witnesses key tests | Gives owner NOC for completion [S5] | Takes over, signs taking-over |
| Master developer | New | Record | Issues plot rules and NOC | Approves design against community rules | – | Main developer NOC [S3] | – | Monitors compliance | – | – | – |
| PMC (client's representative) | `pmc` | Login | Often appointed | Reviews design | Runs tender | Tracks permits | Checks mobilisation | Manages contractor and consultant | Oversees | Oversees | Runs handover |
| Cost consultant / PQS | `cost_consultant` | Login | Budget estimate | Cost plan | Bills of quantities, tender evaluation | – | – | Verifies valuations, variations | – | – | Final account support |
| Lead design consultant (EoR) | `lead_consultant` | Login | Feasibility input | Designs, coordinates, applies for design approvals | Prepares tender documents | Applies for the permit in practice (UNVERIFIED) | – | Reviews submittals and RFIs, issues instructions | Reviews test results | Issues compliance certificate [S5] | Reviews as-builts |
| Design sub-consultants (structural, MEP, façade, acoustic, vertical transport, BIM) | `design_subconsultant` | Login | – | Design in their discipline | – | Support permit | – | Review in their discipline | Support | – | – |
| Fire and life safety consultant | `design_subconsultant` (specialism) | Login | – | Designs and submits to civil defence | – | Civil defence approval [S11] | – | Reviews | Witnesses tests | Supports civil defence certificate | – |
| Landscape consultant | New (specialism `landscape` missing) | Login | – | Designs | – | – | – | Reviews | – | – | – |
| Sustainability consultant (Estidama Pearl or Al Sa'fat) | `design_subconsultant` (specialism) | Login | – | Design rating [S8] | – | Rating precedes permit in Abu Dhabi [S8] | – | Construction audit [S8] | – | Rating precedes completion [S8] | – |
| Supervision consultant | `supervision_consultant` | Login | – | – | – | – | Checks mobilisation | Inspects, signs WIRs and MIRs, raises NCRs | Witnesses | Reports completion | Verifies snags |
| Enabling works contractor | `enabling_contractor` | Login | – | – | Tenders for its package | – | Demolition, excavation, shoring, piling | – | – | – | – |
| Main contractor | `main_contractor` | Login | – | May design (D&B) | Tenders, signs, provides bonds | Uploads authority permits and NOCs (L-040), contractor registration | Mobilises, site permits | Builds, submits, applies for payment | Tests and commissions | Applies for completion (contractor applies in DDA zones [S5]) | Compiles handover dossier |
| EPC contractor | New (maps to `main_contractor`, form is a contract attribute) | Login | – | Designs and procures | Fixed-price tender | Applies for permits | Mobilises | Builds | Leads commissioning | Applies | Hands over with performance tests |
| Process licensor / technology vendor (industrial) | New | Record | – | Supplies process design | – | – | – | Supplies equipment | Performance guarantee tests | – | Hands over process documentation |
| Nominated subcontractor | `nominated_subcontractor` | Record only (L-061) | – | Early input | Nominated by client | – | Mobilises | Works in package | Tests its works | – | Submits own O&M |
| Domestic subcontractor | `domestic_subcontractor` | Record only (L-061) | – | – | Priced by main contractor | – | Mobilises | Works in package | Tests its works | – | Submits own O&M |
| Specialist MEP contractor | `domestic_subcontractor` or `nominated_subcontractor` (specialism `mep`) | Record only (L-061) | – | May do contractor design | – | – | – | Installs MEP | Commissions MEP | – | O&M and training |
| Fit-out contractor | `domestic_subcontractor` or a main contractor (specialism `fit_out`) | Record only as a subcontractor (L-061), login as a main contractor | – | Tenant design | Tenders | Fit-out approvals (UNVERIFIED) | – | Fits out | Tests | Completion for fit-out | Handover of fit-out |
| Supplier / vendor | `supplier` | Record only (L-061) | – | – | – | – | – | Delivers, submits material approvals | – | – | O&M documents |
| Manpower agency | `manpower_agency` | Record only (L-061) | – | – | – | – | – | Supplies labour | – | – | – |
| Testing laboratory | `testing_lab` | Login (R2) | Soil investigation | – | – | – | – | Tests materials | Tests | – | – |
| Third-party inspection agency (TPI) | `tpi_agency` | Login (R2) | – | – | – | – | – | Inspects plant and cranes | Inspects | Third-party survey report in DDA zones [S5] | – |
| Commissioning agent (CxA) | `commissioning_agent` | Login (R3) | – | Reviews design for commissioning | – | – | – | Witnesses | Verifies MEP commissioning | – | Reports |
| FM operator | `fm_operator` | Login (R3, but outside current scope after handover, L-042) | – | May review design | – | – | – | – | Takes over during commissioning | – | Receives handover pack |
| Insurer and broker (contractor's all-risks policy) | New | Record | – | – | Policy evidence is a tender and award condition (UNVERIFIED) | – | Evidence of cover | Claims | – | – | Cover ends at handover |
| Bonding bank or surety | New | Record | – | – | Issues performance and advance payment bonds (UNVERIFIED) | – | – | Bond reductions | – | – | Bond return (close-out) |
| Project-finance lender and its technical adviser | New | Out | Funds the project | – | – | – | – | Draws funds | – | – | – |
| Escrow bank / agent (off-plan) | `escrow_bank` | Record | – | – | – | Escrow account opened with project registration [S3] | – | Releases funds against technical reports [S12] | – | – | Final release |
| Municipality (DM, DMT, Sharjah) | `authority` (municipality) | Record | Plot rules | Design review | – | Issues permit [S1] | – | Inspects [S2] | – | Joint inspection and completion certificate [S1] | – |
| Free-zone authority (Trakhees, DDA, KEZAD) | `authority` (`planning_or_free_zone`) | Record | Plot allocation | Master plan and design approval [S4] | – | Issues permit in its zone [S4] | – | Inspects | – | Issues completion certificate [S5] | – |
| Civil defence (Dubai, Abu Dhabi, Sharjah) | `authority` (civil_defence) | Record | – | Fire and life safety design approval [S11] | – | NOC | – | Inspects | Witnesses fire tests (UNVERIFIED) | Issues civil defence certificate [S5] | – |
| Utilities (DEWA, TAQA entities, SEWA, du and e&) | `authority` (utility, telecom) | Record | Capacity enquiry | – | – | NOCs | Temporary connections | – | – | Final connections [S1] | – |
| Roads and transport authority (RTA, Abu Dhabi Mobility) | `authority` (other) | Record | – | Traffic impact study review [S5] | – | Access and road NOC (UNVERIFIED) | – | – | – | – | – |
| Security regulator (SIRA, Dubai) | `authority` (other) | Record | – | CCTV design approval [S5] | – | – | – | – | – | CCTV approval is a completion document [S5] | – |
| Land department (DLD, ADREC) | `authority` (other) | Record | Title and survey | – | – | Project registration for off-plan [S3] | – | Technical reports [S12] | – | – | Unit registration (outside scope, L-042) |
| Dispute board or adjudicator | New | Out | – | – | – | – | – | Appointed on dispute (UNVERIFIED for the FIDIC 2017 board name) | – | – | – |
| Legal counsel | – | Out | Reason: advisory, no project workflow | – | – | – | – | – | – | – | – |

**Reading the matrix.** The two rows with the most actions per stage are the main contractor and the lead consultant, and the review chain between them is the heart of R1 (L-023). The rows marked Record are the ones the main contractor must keep current (L-040).

## 5. Documents and hand-offs

| Stage | Document or event | From | To | Notes |
| --- | --- | --- | --- | --- |
| S1 | Master developer NOC | Master developer | Developer | Needed for registration of an off-plan project where applicable [S3] |
| S2 | Design drawings and reports | Lead consultant | Authorities | Reviewed before the permit [S1, S11] |
| S2 | Sustainability rating submission | Sustainability consultant | Rating body | Abu Dhabi [S8] |
| S3 | Tender documents and bids | Consultant, contractors | Developer, PMC | Includes bill of quantities |
| S3 | Contract, bonds, insurance evidence | Contractor, bank, insurer | Developer | Bonds and CAR insurance are UNVERIFIED as universal conditions |
| S4 | Permit application and NOCs | Consultant or contractor | Authority | Agencies upload the NOCs they require in Dubai BPS [S1] |
| S4 | Building permit, stamped drawings | Authority | Applicant | Contractor uploads to the platform (L-040) |
| S5 | Site mobilisation plan, method statements | Contractor | Supervision consultant | Approval before work |
| S5 | Permit to work, HSE permits | Contractor | Authority, consultant | Zone-specific HSE permit exists in Trakhees zones [S4] |
| S6 | Material submittal (MAS), shop drawings | Contractor, subcontractor | Consultant | Review codes A to D (PARTIES.md) |
| S6 | RFI | Contractor | Consultant | Response with drawing changes |
| S6 | Inspection request (WIR), material inspection (MIR) | Contractor | Supervision consultant | Hold points |
| S6 | NCR, snag | Consultant | Contractor | Closed with evidence |
| S6 | Payment application, payment certificate | Contractor, cost consultant | Developer | Contract scoped (CON) |
| S6 | Variation, instruction | Consultant, developer | Contractor | Cost, time and scope effects |
| S6 | Delay notice, extension of time claim | Contractor | Consultant, developer | Time part is visible up the chain (L-039) |
| S6 | Weekly meeting minutes and actions | Consultant | All parties | L-024 |
| S6 | Progress report | Contractor | Developer, consultant | L-025 |
| S6 | Escrow release evidence | Developer team | Escrow bank | Dubai: DLD technical reports [S12] |
| S7 | Test certificates, inspection tags | Lab, TPI | Contractor, consultant | Uploaded by contractor until R2 |
| S7 | Commissioning reports | Commissioning agent or contractor | Consultant, developer | |
| S8 | Structural completion inspection, land demarcation, third-party survey report | Authority, TPI | Contractor | DDA prerequisites [S5] |
| S8 | Civil defence certificate, sewerage approval, owner NOC, compliance certificate | Authorities, owner, lead consultant | Contractor, authority | DDA required documents [S5] |
| S8 | Building completion certificate | Authority | Contractor, developer | [S1, S5] |
| S9 | As-builts, O&M manuals, warranties, training records | Contractor, subcontractors | Developer, FM operator | The handover dossier |
| S9 | Taking-over certificate | Developer, consultant | Contractor | Starts the defects liability period (see section 6) |

## 6. Post-handover close-out (outside current scope, owner question l)

The owner has not decided whether the platform covers anything after handover. L-042 says start to handover only. For information, UAE practice after taking-over usually includes:

- a **defects liability period** with defect notification and rectification (length is set by the contract, UNVERIFIED);
- the **final account** and final payment certificate;
- **retention release**, often half at taking-over and half at the end of the defects liability period (UNVERIFIED, contract dependent);
- **performance bond return** at the end of the defects liability period (UNVERIFIED);
- the ten-year liability period under the Civil Transactions Law, which runs from handover [S18] (see 2.5).

Rentals, residents, unit buyers and facility management are out of scope (L-042) and are not described here.

## 7. Recommendation for R1 parties

R1 serves the contractor, consultant and developer approval loops (L-023), weekly meetings (L-024) and the progress report (L-025). The test used: a party is a login party in R1 if it takes part in one of those loops. Otherwise it waits or is a record.

| Party | R1 decision | Reasoning |
| --- | --- | --- |
| Developer / client | Login | Approval loop owner and recipient of the progress report |
| PMC | Login | Acts for the client and attends weekly meetings. PARTIES.md puts it in R1 |
| Cost consultant (PQS) | Login | Verifies payment applications. Needed for the commercial loop |
| Lead consultant | Login | Reviews submittals and RFIs. Can be the project host (L-043) |
| Supervision consultant | Login | Signs inspections. Can be the project host (L-043) |
| Design sub-consultants | Login for those the lead consultant invites | They review in their discipline. Small R1 pilot can start with the lead consultant only |
| Enabling contractor | Login | Same workflows as the main contractor on its own package |
| Main contractor | Login | The submitting party in every loop |
| Nominated and domestic subcontractors | Record only (L-061) | The main contractor enters their records. Their delays stay visible to consultant and client (L-039) |
| Testing lab, TPI | Wait for R2 | Contractor or supervisor records their results in R1 |
| Supplier, manpower agency | Wait for R3 | Material approvals pass through the contractor in R1 |
| Commissioning agent, FM operator | Wait for R3 | Their loops come late in the project. FM operator after handover is outside current scope (L-042) |
| Escrow bank | Record | Developer uploads release confirmations. Owner question i is open |
| Authorities (municipality, civil defence, utilities, free-zone authority, others) | Record | L-040. The main contractor uploads |
| Master developer | Record | Issues an NOC and plot rules. Tracked as an uploaded NOC |
| EPC and design-and-build contractor | Login, as `main_contractor` | Needs a contract form attribute and a designer appointed by the contractor |
| Insurer, broker, bonding bank | Record | Policy and bond documents are tracked and uploaded by the contractor |
| Process licensor, project-finance lender, dispute board, legal counsel | Out for R1 | Outside the approval, meeting and progress loops |

### 7.1 Gaps in the current catalogue (PARTIES.md, PR #62)

1. **Design sub-consultant appointed by the contractor.** In Yellow Book and design-and-build contracts the designer is appointed by the contractor. The catalogue has the appointer fixed as `lead_consultant`. Add `main_contractor` (or a contractor's designer type) as a second possible appointer.
2. **Master developer.** Missing. Model it as an authority-like record party or a developer subtype. It issues plot rules and an NOC [S3].
3. **Specialisms.** The specialism list lacks `landscape`, `interior_design`, `traffic`, `surveying` and `cost`. Landscape and interior design are common in commercial and residential.
4. **Contract form.** There is no contract-form attribute (FIDIC Red, Yellow, Silver, bespoke) that would drive who acts as the Engineer. Add it on the contract.
5. **EPC contractor and process licensor.** EPC maps to `main_contractor`. The process licensor is missing. It is industrial only and can wait.
6. **Insurer, broker and bonding bank.** Missing. Record-only parties for policy and bond documents.
7. **Project-finance lender and its technical adviser.** Missing. Out of R1.
8. **Adjudicator or dispute board.** Missing. Out of R1.
9. **Authority kinds.** `authority_kind` lacks entries for a roads and transport authority, a security regulator (SIRA) and a land department (DLD, ADREC) or real estate regulator. `other` covers them, but the list should name them because they appear in the completion and escrow flows [S3, S5].
10. **Hotel operator (brand).** Missing. It approves design and commissioning on hotel projects (UNVERIFIED). It is a login candidate for R3.

## 8. Sources

All accessed 2026-12-07. "Read" means the page loaded and the claim was read from it. "Summary" means the claim came from a search-result summary only.

| Tag | Source | How read | Used for |
| --- | --- | --- | --- |
| S1 | Dubai BPS, [About Dubai BPS](https://dubaibps.dm.gov.ae/en/Pages/About-Dubai-BPS.aspx), and Dubai Municipality [services](https://www.dm.gov.ae/dubai-municipality-services/) | Search summary only. The page returned 503 | Three-step process, agencies upload NOCs, joint inspection before completion |
| S2 | Dubai Municipality [building permit steps](https://www.dm.gov.ae/municipality-business/building-permit-steps/) | Read, overview only | Procedures exist per building type (villa, industrial, multi-storey), technical inspections, contractor registration |
| S2a | Dubai Municipality [Environmental Clearance guidance](https://dmpmedia.dm.gov.ae/uploads/2024/05/1.-Guidance-on-the-Environmental-Clearance-EC-Requirements-for-Development-Infrastructure-Industrial-Projects-in-the-Emirate-of-Dubai.pdf) | Title only | Environmental clearance for industrial projects. UNVERIFIED content |
| S3 | Dubai Land Department, [Register Project](https://dubailand.gov.ae/en/eservices/register-project/) | Read | Oqood, escrow, Trakheesi, 30 per cent guarantee, main developer NOC |
| S4 | Trakhees and JAFZA documents on [pcfc.ae](https://pcfc.ae/en/Pages/FIO-Information.aspx) and [JAFZA development control regulation](https://www.jafza.ae/resource-centre/downloads/apm-development-control-regulation-industrial) | Search summary only | Trakhees building permit, HSE permit, master plan approval |
| S5 | Dubai Development Authority, [Building Completion Certificate](https://dda.gov.ae/planning-development/construction/inspections-completions/building-completion-certificate) | Read | Prerequisites and documents for completion |
| S6 | Abu Dhabi DMT, [Binaa launch](https://www.dmt.gov.ae/en/Media-Centre/News/Binaa-Construction-Permits-Platform-Launched) | Read | Binaa platform, June 2025, villas first |
| S7 | Abu Dhabi permitting commentary, [DLA Piper guide](https://www.dlapiperrealworld.com/law/countries/united-arab-emirates-abu-dhabi/zoning/validity-of-permissions-and-enforcement/enforcement.html) | Summary only. Law firm, not official | Sequence of authority approvals then permit. UNVERIFIED |
| S8 | Abu Dhabi DMT, [Pearl Building Rating System, Version 1.0](https://www.dmt.gov.ae/-/media/Project/DMT/DMT/E-Library/0001-Manuals/PBRS/PBRS-Version-10.pdf) | Summary only. 2010 manual | Design rating before permit, construction rating before completion. Current rule UNVERIFIED |
| S9 | Sharjah Municipality [service directory](https://shjmun.gov.ae/servicedirectory/details/683d3a96ff3e1753c064e6fe) and [building completion service](https://malihamun.shj.ae/en/services/building-completion-certificate) | Summary only | Consultant completion certificate, civil defence certificate, contractor licence. Officially thin |
| S10 | RAKEZ, [guidance for development permits and NOC](https://rakez.com/upload/managedocument/guidance-for-obtaining-development-permits-and-noc_20241206161552.pdf) | Title only | Existence of free-zone guidance in Ras Al Khaimah |
| S11 | Dubai Municipality, [fire prevention legal text](https://www.dm.gov.ae/wp-content/uploads/2024/11/5-1-1-Concerning-Fire-Prevention.pdf) and DDA [final design approval](https://dda.gov.ae/planning-development/design/final-design-approval) | Summary only | No completion certificate without a fire safety certificate. Civil defence design approval before permit in DDA zones |
| S12 | Dubai Land Department, [escrow account activation](https://dubailand.gov.ae/en/eservices/request-to-activate-an-escrow-account/) | Summary only | Disbursement tied to DLD technical reports |
| S13 | Abu Dhabi escrow: [King & Spalding](https://www.kslaw.com/news-and-insights/abu-dhabi-offplan-20-escrow-guarantees-and-governance-in-a-maturing-market) and [A&O Shearman](https://www.aoshearman.com/en/insights/abu-dhabis-new-escrow-and-off-plan-sales-regime-from-momentum-to-regulated-delivery) | Summary only. Law firms | Law 3 of 2015, Law 2 of 2025, Decision 24 of 2025. UNVERIFIED |
| S14 | JAFZA [development control regulation, industrial](https://www.jafza.ae/resource-centre/downloads/apm-development-control-regulation-industrial) | Title only | Exists, updated July 2025 on the page |
| S15 | KEZAD Group, [building permit news](https://www.kezadgroup.com/en/news-and-media/2013/07/01/oss-at-kizad-pushes-the-limits-to-acquire-faster-building-permits-for-their-investors) | Summary only. Historical | One-stop shop tracks the municipal permit |
| S16 | FIDIC, [which FIDIC contract should I use](https://fidic.org/bookshop/about-bookshop/which-fidic-contract-should-i-use) | Read | Red, Yellow and EPC/Turnkey usage. The page describes the 1999 suite |
| S17 | Dubai Municipality, [Safety Guide for Construction Works](https://dmpmedia.dm.gov.ae/uploads/2026/07/Safety-Guide-for-Construction-Works.pdf) | Summary only | NOCs before work starts |
| S18 | Repository, `docs/product/research/regulatory-verifications.md`, item 1 | Read | Civil Transactions Law articles 821 to 824 |

### 8.1 Claims marked UNVERIFIED and how to check them

| Claim | How to check |
| --- | --- |
| Step list of Dubai BPS and DM procedures by building type | Open the DM permit procedure documents in a browser and compare with section 3.1 |
| Which Dubai free zones Trakhees covers, and who permits Dubai Industrial City | Ask the zone operators, or check the Trakhees and zone pages |
| Estidama design and construction rating timing today | Check current DMT Estidama pages and Binaa guidance |
| Abu Dhabi escrow rules (Law 3 of 2015, Law 2 of 2025, Decision 24 of 2025) | Read the texts on the DMT, ADREC or Abu Dhabi legislation pages |
| Sharjah stage sequence | Sharjah Municipality portal and Sharjah Civil Defence |
| Northern emirates | Each municipality's own portal |
| Bonds, CAR insurance, retention release, defects period, performance bond return as general practice | Contract forms in use, and counsel |
| FIDIC 2017 dispute board name and particular conditions in the UAE | FIDIC 2017 text |
| Hotel operator approval rights, fit-out approvals, roads NOC for access | Project practice, confirm with a UAE consultant |
| Civil defence witness of fire tests | Civil defence submission guidance for each emirate |
| Registered consultant applies for the permit | Owner's words in PARTIES.md and local practice. Confirm on the official sites |

### 8.2 Pages to verify in a real browser

These did not load or showed only an overview in cloud fetches. Use the owner's local session (L-027).

- <https://dubaibps.dm.gov.ae/en/Pages/About-Dubai-BPS.aspx> (HTTP 503)
- <https://www.dm.gov.ae/wp-content/uploads/2020/06/Multi-Story_Building-Permits-Procedures.pdf> (the fetch tool did not return the steps)
- <https://www.dm.gov.ae/municipality-business/building-permit-steps/> (overview only, procedure documents are linked from it)
- <https://www.dmt.gov.ae/-/media/Project/DMT/DMT/E-Library/0001-Manuals/PBRS/PBRS-Version-10.pdf> and the current Estidama pages
- Abu Dhabi escrow decisions on <https://www.dmt.gov.ae/en/Media-Centre/News/DMT-Issues-Regulatory-Decisions-to-Enhance-Transparency-and-Governance-in-Real-Estate-Sector>
- <https://shjmun.gov.ae/servicedirectory/details/683d3a96ff3e1753c064e6fe> and the Sharjah Civil Defence pages
- Trakhees client procedures on <https://pcfc.ae>, and the Dubai Industrial City and KEZAD investor pages
- DEWA, RTA, Abu Dhabi Mobility and Abu Dhabi Civil Defence NOC pages (not searched in this pass)

## 9. Deviations from the brief

- PR #62's branch is `claude/p1-party-model`. The brief named `claude/p1-party-catalogue-v2`, which does not exist. PARTIES.md was read from the former.
- The ledger entries L-042 to L-044 are not on the branch this worktree started from. Their content was taken from the brief and from HANDOVER.md.
- No Dubai Law 8 of 2007 text was read. The escrow claims use DLD service pages.
- DEWA, RTA, Abu Dhabi Civil Defence and Abu Dhabi Estidama current pages were not read directly. They are listed above for verification.
