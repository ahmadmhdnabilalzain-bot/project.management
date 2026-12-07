# Product vision

## One line

The single operating system for a UAE construction project. Everyone on the
project works in it: developer, consultant, main contractor and
subcontractors. It covers the whole lifecycle from tender to the end of the
defects liability period, so no site needs another tool (L-016).

## Who it serves

All parties work on the **same project record** and each sees what their role
permits (L-023):

| Party | Typical roles | What they do in the product |
| --- | --- | --- |
| **Developer / client** | Development manager, project director, finance, sales | Approve or reject, monitor live progress and cost, release payments and escrow, accept handover |
| **Consultant / PMC** | Resident engineer, inspectors, document controller, QS | Review and approve submittals, answer RFIs, inspect (WIR/MIR), issue NCRs and instructions, certify IPCs and progress |
| **Main / EPC contractor** | PM, site engineers, planners, QA/QC, HSE, QS, storekeepers, HR/timekeepers | Execute and record: submit, report daily, manage labour, procurement, plant, cost and claims |
| **Subcontractors** | PM, foremen, QS | Submit WIRs, shop drawings, labour lists and payment applications, and close NCRs and snags |
| **Authorities (indirect)** | DM, DDA, DMT, Civil Defence, DEWA… | Not users. Their permits, NOCs and report formats are tracked and produced by the product |

Business model: multi-tenant SaaS hosted in the UAE (L-020). The code is
proprietary (L-021).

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
10. **AI-ready, human-decided.** Documents are stored so a Claude-based assistant can read them later (L-017, ADR-0008). AI suggests and drafts; people approve.

## Release strategy

Releases are vertical slices that a real project can use. Each one ends with a
pilot on a live project. Native offline apps arrive in R2. R1 is responsive web
designed for phones.

| Release | Theme | Scope (module specs in `modules/`) |
| --- | --- | --- |
| **R1** | Collaborate & control the site | Platform core (01): organisations, multi-party projects, roles, attachments, approval engine, notifications, audit, search, bilingual UI, dashboards. Document control and approvals (02): CDE and drawing register, submittals, RFIs, instructions and correspondence, transmittals, NOC/authority tracker. Site operations (03, 04): daily site reports, **live site progress report in government formats** (L-025), **weekly site meetings** (L-024), QA/QC (ITP, WIR, MIR, NCR), HSE core, snagging. Developer and consultant monitoring dashboards. |
| **R2** | Plan, measure & get paid | Scheduling (P6/MSP import, baselines, lookahead, EVM), BOQ and estimation, contracts, IPCs, variations and EOT claims, subcontracts and back-charges, bonds and insurance, risk register, native mobile apps (offline-first) |
| **R3** | Resources & supply chain | Workforce compliance, attendance and productivity, payroll and WPS, procurement, imports and customs, inventory, concrete, plant and fleet, camps and transport |
| **R4** | Finance, compliance & closeout | Project accounting and cost control, VAT and corporate-tax engine, multi-currency, PDC register, sustainability (Al Sa'fat, Estidama), T&C, handover, warranties, DLP helpdesk, disputes vault, developer escrow and sales, ERP integrations |
| **R5** | AI assistant | Drawing and BOQ reading, submittal-versus-spec checks, letter and report drafting, natural-language questions over project data (L-017) |

## Assumptions to validate with the owner

- The progress-report "government standard" (L-025) means the formats used by RERA/DLD (escrow progress certification), DM/DDA and DMT. The field-operations spec will verify which apply and in what format. A template from the owner would settle it.
- R1 pilots in Dubai first, and other emirates' rule packs follow. The model supports every emirate from day one.
- Customers expect their data to stay in the UAE (UAE PDPL, Federal Decree-Law No. 45 of 2021, and government-client contract terms). See ADR-0005.

## Non-goals for now

- Replacing a full corporate general ledger in R1–R3. Project-level cost and commercial control are native, and GL posting goes to the customer's ERP. Whether to build a native GL is an R4 decision.
- Design authoring (CAD/BIM modelling). We view, mark up, link and extract; we don't author models.
