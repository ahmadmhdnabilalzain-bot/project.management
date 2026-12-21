# Product vision

## One line

The single operating system for a UAE construction project. Everyone on the
project works in it: the investor (owner and developer), consultants
and contractors. Subcontractors, suppliers and labourers are on record and have
no login (L-061, RULINGS §14). The product has three portals: client side,
consultant and main contractor. It covers the project from tender to
handover, so no site needs another tool (L-016). The scope ends at handover
(L-042). The year after handover is decided per customer (L-049).

## Who it serves

All parties work on the **same project record** and each sees what their role
permits (L-023). Each signs in to one of the three portals: they pick their
party and enter their user name and password, and the account, not the pick,
decides their rights (L-061). The client and the consultant never see the amount
of a contractor's payment claim, only its stage, due date, delay and holder
(L-062). Subcontractor money is visible to the main contractor alone.

| Party | Typical roles | What they do in the product |
| --- | --- | --- |
| **Investor (owner and developer)** | Development manager, project director, finance | The owner and the developer are one party type, the investor (L-045). Approve or reject what is raised to them, watch progress against the handover date, issues, delays and who causes them, deviations, variations and inspection results, payment claim status, fines, active labour on site and meeting minutes, and accept handover. May appoint a main and an MEP consultant, and a main and an MEP contractor, directly |
| **Consultant / PMC** | Main and MEP consultants, resident engineer, inspectors, document controller, QS | Run the design and the tender, compare bids and recommend the award, review and approve submittals, answer RFIs, inspect (WIR/MIR), issue NCRs and instructions, decide deviations, certify progress, confirm the steps of payment claims (never amounts, L-062) |
| **Bidders (tender stage)** | Invited contractors | Limited guests during tender: receive the tender package, ask clarifications, submit sealed bids. They never see each other's bids (L-049) |
| **Main / EPC contractor** (and MEP contractor) | PM, site engineers, planners, QA/QC, HSE, QS, storekeepers, HR/timekeepers | Execute and record: submit, report daily, manage labour, procurement, plant, cost and claims |
| **Subcontractors and suppliers** | None in the product | Record only, no login (L-061). The main contractor enters and submits their WIRs, drawings, labour lists and documents, and names them on each record |
| **Authorities (indirect)** | DM, DDA, DMT, Civil Defence, DEWA… | Not users. Their permits, NOCs and report formats are tracked and produced by the product |

Every organisation has its own document controller, staff and finance, and runs
its own side of the project in the product (L-045).

Business model: each client gets its own copy of the product and its own
installation, hosted in the UAE (L-059). Clients never share a server or a
database. The code is proprietary (L-021).

## Product principles

These apply to every module and are checked in every spec and review.

1. **Every record is attachable** (L-016). Any record (RFI, NCR, DSR, PO, worker, crane, meeting) takes files, photos, drawings, video and voice notes. Attachments are versioned, previewed, searchable (including OCR text) and never lost (ADR-0007).
2. **Every record is linkable.** An NCR links to its WIR, drawing, subcontractor, back-charge and meeting action. Links run both ways and appear on both records.
3. **Every record is located.** Records can be tied to the project hierarchy (plot › zone › building › floor › unit) and pinned on drawings.
4. **Every record is auditable.** Who did what and when, on which device, and which version they saw. Approvals carry signatures. The history is immutable.
5. **Every decision has an owner and a clock.** Workflows have assignees, SLAs and escalation. "Ball in court" is visible to every party.
6. **Bilingual by default.** Full English and Arabic UI with right-to-left layout. Official outputs (letters, reports, permits) are bilingual. Worker-facing content also comes in workers' languages.
7. **Works on site.** Field capture is designed for phones, gloves, sunlight and basements. It is offline-first in native apps.
8. **UAE rules are data, not code.** Authorities, rates, calendars, overtime, VAT and report formats live in effective-dated rule packs per emirate, with sources cited (ADR-0006).
9. **Cross-module integrity.** The product enforces what paper can't. A permit to work can't go to an uncertified operator. A PO is flagged if the supplier's trade licence has expired. Work on a hold point can't proceed before sign-off. Nobody builds from a superseded drawing.
10. **AI-ready, human-decided.** AI is a chat assistant on every screen for every party, and review hints on drawings, specifications and submittals (L-017, L-048, L-049, ADR-0008). The assistant answers only from recorded project data, under the asking user's access rules. Hints advise like an auditor and never block. AI suggests and drafts; people approve.

## Release strategy

Releases are vertical slices that a real project can use. Each one ends with a
pilot on a live project. Native offline apps arrive in R2. R1 is responsive web
designed for phones.

| Release | Theme | Scope (module specs in `modules/`) |
| --- | --- | --- |
| **R1** | Collaborate & control the site | Platform core (01): organisations, multi-party projects, roles, attachments, approval engine, notifications, audit, search, bilingual UI, dashboards, the three portals and party-first sign-in (L-061). **Tender stage** (L-049): issue to bidders, sealed bids, comparison, award. Document control and approvals (02): CDE and drawing register, submittals, RFIs, instructions and correspondence, transmittals, NOC/authority tracker. Site operations (03, 04): daily site reports, **live site progress report in government formats** (L-025), **weekly site meetings** (L-024), QA/QC (ITP, WIR, MIR, NCR), HSE core and **incidents**, snagging. **Variation, specification deviation and extension-of-time records** (L-045; their valuation is R2). **Payment claim status tracker** (stage, due date, days late, holder; L-061, L-062). **Authority visit windows and fines** (L-061). **Staff and company documents with expiry alerts, the share-with-PRO hand-off and the project organisation chart** (L-046). A staff document is private to the employing organisation, and other parties see only a status. **Material samples as submittals** with photos as submitted and as approved, shown to the client once approved, with a mismatch found on site raised as a deviation or an NCR (L-050). **AI assistant widget on every screen** for every party, and review hints: class (a) in R1, class (b) in R1 if its accuracy gate passes, classes (c) and (d) in R2 or later (L-048, L-049). Investor and consultant monitoring dashboards, and the demo entry (demo profile only). |
| **R2** | Plan, measure & get paid | Scheduling (P6/MSP import, baselines, lookahead, EVM), BOQ and estimation, contracts, IPCs, valuation of variations and EOT claims, subcontracts and back-charges, bonds and insurance, risk register, native mobile apps (offline-first) |
| **R3** | Resources & supply chain | Workforce compliance, attendance and productivity, payroll and WPS, procurement, imports and customs, inventory, concrete, plant and fleet, camps and transport |
| **R4** | Finance, compliance & handover | Project accounting and cost control, VAT and corporate-tax engine, multi-currency, PDC register, sustainability (Al Sa'fat, Estidama), T&C, handover and its document pack, warranty documents as part of the handover pack (no alerts after handover, L-042, L-049), disputes vault, developer escrow, ERP integrations |
| **R5** | Deeper AI | Drawing and BOQ reading, submittal-versus-spec checks, letter and report drafting, deeper questions over project data (L-017). The assistant widget and the first review hints arrive earlier (L-048). Production use of AI on a client's records needs owner question k answered yes. The demo runs it on synthetic data |

**Scope notes.**

- **Everything about the project (L-047).** Incidents, finance, HR, inventory, purchasing, logistics and equipment hire (for example cranes) are in scope. The deep engines that need verified rules (payroll, WPS, VAT, the ledger, full inventory) come in later releases, and the demo labels what is planned and what is built.
- **Unit sales to buyers are out of scope** (L-049). They belong to real estate agencies.
- **After handover.** The defects liability period, final account, last retention release and bond return are not included now. They are decided per customer (L-049), so there is no DLP helpdesk in this plan.

## Assumptions to validate with the owner

- The progress-report "government standard" (L-025) means the formats used by RERA/DLD (escrow is out of scope, L-055), DM/DDA and DMT. The field-operations spec will verify which apply and in what format. A template from the owner would settle it.
- R1 pilots in Dubai first, and other emirates' rule packs follow. The model supports every emirate from day one.
- Customers expect their data to stay in the UAE (UAE PDPL, Federal Decree-Law No. 45 of 2021, and government-client contract terms). See ADR-0005.

## Non-goals for now

- Replacing a full corporate general ledger in R1–R3. Project-level cost and commercial control are native, and GL posting goes to the customer's ERP. Whether to build a native GL is an R4 decision.
- Unit sales to buyers, property rentals, residents and facility management (L-042, L-049).
- The year after handover: defects liability period, final account, last retention release and bond return. Decided per customer (L-049).
- Design authoring (CAD/BIM modelling). We view, mark up, link and extract; we don't author models.
