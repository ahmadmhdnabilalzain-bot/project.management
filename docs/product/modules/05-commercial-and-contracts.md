# 05. Commercial and contracts

- **Spec owner:** worker session (Sonnet)
- **Blueprint coverage:** sections §2, §11, §14, §16 of `docs/product/source/uae-construction-pm-module-blueprint.md`
- **Upgrades covered:** U-24, U-25, U-26 (`docs/product/UPGRADES.md`)
- **Ledger:** L-016, L-020, L-021, L-023, L-025, L-026 (every party is first-class, role plus context access, attachments on every record), L-039 (subcontract money is hidden from the client and the consultant), L-042 (scope ends at handover), L-045 (variations, deviations and EOT records in R1), L-049 (no unit sales, no post-handover close-out for now), L-055 m (no subcontract money for the client side or the consultant), L-061 (subcontractors on record, payment notifications), L-062 (no payment claim amounts for the client or the consultant)
- **Status:** Draft

## 1. Purpose and outcomes

This module group takes a project from the first feasibility sum and tender, through contract administration, variations, extensions of time and payment certification, to disputes and, for developers, escrow. It stops at handover (L-042). Selling units to buyers is not part of the platform (L-049), and neither is the close-out after handover for now (section 2). The client side, the consultant and the main contractor work on the same contract record and each sees only what its role and context allow (L-023, L-026).

**Record-only parties (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this spec says a subcontractor or supplier creates, submits, sees or is notified of something, the main contractor does it on its behalf, names it on the record, and nothing is sent to it. Bidders at tender stage keep their limited login.

**Payment claim amounts (L-062).** Neither the client side nor the consultant sees the amount of a contractor's payment claim. Section 5.0 is the rule and prevails over any other sentence of this spec.

| Party | What this module group does for them | Measurable outcome (target to validate in the R2 pilot) |
| --- | --- | --- |
| **Developer / client** | Approves or rejects variations, specification deviations and extension-of-time decisions that the contract reserves to the owner (from R1), and confirms the payment step of claims (status from R1, certificates from R2; never an amount, L-062). Sees committed cost and cash-flow from its own books only. Tracks bonds and insurance of the contractor. In R4: feasibility pro-forma and escrow drawdowns | Every record waiting for the owner has a visible clock. Zero IPCs approved with an arithmetic error. Bond and insurance expiries flagged at least 60 days ahead |
| **Consultant / PMC** | Reviews quantities against inspected progress, confirms the certification step of claims (no amounts, L-062), assesses variations and EOT claims, and certifies completion percentages for escrow | IPC review time falls against the pilot baseline. Every certified line shows its evidence trail (WIR, progress record, measurement sheet) |
| **Main / EPC contractor** | Builds tenders from first principles, converts won tenders to budgets, prepares IPCs automatically from measured progress, manages subcontracts, back-charges, claims, bonds, insurance and risk | IPC preparation time falls against the pilot baseline. No time-barred claim for lack of a notice clock. Cash-flow forecast available monthly |
| **Subcontractor** | No user (L-061). The main contractor enters its payment applications, variations and claims | The main contractor's per-subcontract balance and status are visible in one place. Disputed deductions carry evidence |

Outcomes that are common to all parties:

- One calculation engine for valuations, so the same inputs give the same IPC amount everywhere (golden vectors in section 6.3).
- Contract terms are data (effective-dated, per contract), so a payment period, retention percentage, notice or claim period, Engineer authority limit or owner-approval threshold is never hard-coded (ADR-0006).
- Commercially sensitive data (tender margins, internal cost build-ups, subcontract rates) never reaches a party that must not see it (section 3.3).
- The system records notices and their dates as facts. It never decides whether a claim is time-barred (rule R-47).

## 2. Scope by release

Release assignment follows the table in `VISION.md`, as changed by L-045 and L-049: the commercial core is R2, but the variation register, the specification-deviation register and the extension-of-time record with their approval chains move to R1, and valuation into payment certificates stays R2. Escrow, the disputes vault and joint ventures are R4. Unit sales to buyers are not part of the platform (L-049). The close-out after handover is not included now (L-049). Proposed deviations are listed in section 13. The R1 records, states and tables are designed in `docs/design/variations-and-deviations.md` (PR #83), which owns that detail. This spec states the scope, the rules and the regulatory basis. "Ref" is the blueprint ID defined in `docs/product/README.md`.

| Capability | Blueprint ref (BP-x.y.z) / Upgrade | Release (R1–R5) | Notes |
| --- | --- | --- | --- |
| Land acquisition cost, registration fees and master-developer infrastructure charges in the feasibility pro-forma | BP-2.1.1 | R4 | Developer view. DLD sale-registration fee is a rule-pack parameter (section 7, UAE-3). Proposed R4 (section 13, Q-T1) |
| Design, supervision and specialist consultant fee schedules | BP-2.1.2 | R4 | Fee schedule per consultant as percentage of construction cost or lump sum, phased over time |
| Feasibility cash flow, ROI and IRR modelling | BP-2.1.3 | R4 | Shares the cash-flow engine of U-24. Formulas in section 6.7 |
| BOQ import and structuring (CESMM, POMI, NRM2 or custom, via Excel or XML) | BP-2.2.1 | R2 | Import wizard with column mapping and validation. Excel first, XML after a format decision (Q-T2) |
| First-principles rate analysis | BP-2.2.2 | R2 | Rate build-up per BOQ item from four component types (next four rows) |
| Rate component: labour | BP-2.2.2a | R2 | Trade, output norm, basic wage, allowances and visa, airfare and gratuity burden. Wage inputs are sensitive (section 3.3) |
| Rate component: material | BP-2.2.2b | R2 | Base price, wastage percentage, delivery and import duty, unloading |
| Rate component: plant and equipment | BP-2.2.2c | R2 | Ownership or rental rate, fuel, operator cost, maintenance factor |
| Rate component: subcontract packages | BP-2.2.2d | R2 | Lump sum or measured rate taken from a selected `quotation` |
| RFQ portal with side-by-side quote comparison | BP-2.2.3 | R2 | One RFQ engine owned by the `boq` module: `rfq`, `rfq_invite` and `quotation`, with `purpose` = `tender`, `purchase` or `subcontract` (glossary C-5). Spec 06 (R3) consumes it and adds vendor rules. Supplier and subcontractor portals via U-08 |
| Markup, tender adjudication and conversion of a won tender to a project budget | BP-2.2.4 | R2 | Configurable overheads, contingency, financing cost and profit. Formulas in section 6.2 |
| Site handover certificate from client or master developer | BP-2.3.1 | R2 | `mobilisation` records site possession: the signed possession certificate and its date. It starts the contract time if the contract says so. This is not the taking-over certificate (spec 04) |
| Temporary facilities set-up: offices, hoarding permits, bilingual signboards, temporary power and water, site security | BP-2.3.2 | R2 | Checklist with authority permit tracking (`permit`, `PRM-`). Authority permits link to spec 02 (NOC tracker), and their status arrives by E-16. Signboard rules are a rule pack item (UAE-17, UNVERIFIED) |
| Contract administration: value, commencement, time for completion, defects notification period, LD cap | BP-11.1.1 | R2 | Contract register for FIDIC 2017 Red, Yellow and Silver Books and bespoke forms (section 4) |
| Monthly valuations (IPCs) | BP-11.1.2 | R2 | Computation engine in section 6.1. Consultant and developer certification is first-class |
| IPC input: measured work or milestone percentage | BP-11.1.2a | R2 | Quantity × rate, or lump-sum percentage. Quantities link to approved progress (spec 03) and WIRs (spec 04) |
| IPC input: materials on site (MOS) | BP-11.1.2b | R2 | MOS percentage is a contract parameter. Needs verified storage, insurance and an approved MIR (spec 04) |
| IPC input: approved variation orders | BP-11.1.2c | R2 | Only VOs in status Approved (or Instructed with provisional value, if the contract allows) |
| IPC deductions: advance recovery, retention, previous certificates, client back-charges | BP-11.1.2d | R2 | Exact formulas in section 6.1 |
| Payment claim status: stage, due date, days late, holder, notifications (L-061, L-062) | BP-11.1.2e | R1 | Section 5.0. The amount is private to the contractor |
| Certification cycle: contractor → consultant → developer, with payment due date and late-payment alerts | BP-11.1.2e | R2 | Workflow 5.3. Consultant and client confirm steps and dates, never amounts (L-062). Payment period and suspension notice period come from the contract, not code |
| Subcontract agreements: lump sum, re-measured, labour-only, with scope matrix | BP-11.2.1 | R2 | Scope matrix says who supplies materials, scaffolding, cranage and power |
| Subcontract payment certificates with retention, advance recovery and pay-when-paid linkage | BP-11.2.2 | R2 | Workflow 5.4. Pay-when-paid enforceability is UNVERIFIED (UAE-11), so the feature is off by default |
| Contra-charges (back-charges) with automated deduction | BP-11.2.3 | R2 | Workflow 5.7. Links NCR, DSR, material issue note and safety fines |
| Change register: variation requests, instructions, quotations and agreed values, with the owner's approval where the contract reserves it | BP-11.3.1 | R1, R2 | R1: the register and the approval chain (contractor, consultant, owner), as records. R2: valuation of an approved variation into an IPC (section 6.1, R-6). Workflow 5.5 |
| EOT record and decision, then prolongation claims linked to delay events and the critical path | BP-11.3.2 | R1, R2 | R1: the EOT record, the delay events it relies on, the responsible party, the days decided and the owner's acceptance. R2: notice clocks, the claim bundle, prolongation formulas (section 6.5) and applying an approved EOT to the completion date. Workflow 5.6. Delay events and their evidence chain (U-23) are owned by spec 03 |
| Specification-deviation register: a record of every departure from the approved specifications, drawings and bills of quantities, with the owner's approval where the contract reserves it | L-045 | R1 | Section 4 and the variations design. A deviation with a cost or time effect converts to a variation. The cost part is contract-scoped (L-039) |
| Contract notices register: notices served, who they were served on, deadline clocks, proof | Supports BP-11.3.1 and BP-11.3.2 (glossary C-19) | R2 | `contract_notice` is owned here. Letters flagged as contractual notices (E-15) create or update it. In R1 the EOT record and the variation record hold the notice date, the clause reference and who was served as plain fields entered by hand, with no clock (section 5.6) |
| Bonds register: tender, performance, advance-payment (amortising) and retention bonds | BP-14.1.1 | R2 | Single register with expiry and extension tracking |
| Tender or bid bond tracking | BP-14.1.1a | R2 | Typical 2–5% is a tenant default, not a rule |
| Performance bond tracking | BP-14.1.1b | R2 | Typical 10% of contract sum, valid to taking-over per contract |
| Advance payment guarantee that amortises as the advance is recovered | BP-14.1.1c | R2 | Reduction formula in section 6.1 and rule R-26 |
| Retention bond used in place of cash retention | BP-14.1.1d | R2 | Linked to the retention ledger. Cash retention is reduced when a retention bond is accepted |
| Project insurance policies (CAR, TPL, workmen's compensation and employer's liability, plant, PI) | BP-14.2.1 | R2 | Policy register with insured parties, limits, deductibles and periods |
| Renewal alerts, endorsement tracking for EOT, insurance claim log | BP-14.2.2 | R2 | An approved EOT creates an endorsement task. A claim can be opened from a reported incident (E-33) |
| Risk register: probability × impact, owners, contingency allocation | BP-14.3.1 | R2 | Five-by-five matrix. Contingency link to tender markup and project budget |
| Arbitration and adjudication vault with immutable audit trail | BP-14.3.2 | R4 | Packaging for DIAC, arbitrateAD (Abu Dhabi) and ICC. Legal-hold basics from ADR-0007 are available from R2 (Q-T3) |
| RERA (Dubai) and DMT (Abu Dhabi) escrow management | BP-16.0.1 | R4 | Parent item. Dubai (DLD and RERA) and Abu Dhabi (DMT policy, ADREC technical reports) rule packs (UAE-1, UAE-6) |
| Escrow management: milestone completion certified by the consultant drives drawdown requests | BP-16.0.1a | R4 | Workflow 5.10. Dubai and Abu Dhabi rule packs (UAE-1, UAE-6) |
| Off-plan unit sales collections against construction milestones | BP-16.0.1b | Out of scope | Removed (L-049): selling units to buyers belongs to real estate agencies and is not part of the platform. Escrow stays (BP-16.0.1, BP-16.0.1a) |
| Unit customisation options, handover notices, snagging appointments, title deed and Oqood prerequisites | BP-16.0.2 | Out of scope | Removed (L-049): a buyer feature. Handover of the building from the contractor to the client stays in spec 04 |
| Cash-flow forecasting from schedule, IPCs, payment terms and PDCs | U-24 | R2 | Contractor and developer views. PDC maturities from spec 07 |
| Bid/no-bid scoring and win/loss analytics | U-25 | R2 | Weighted scorecard with knock-out criteria |
| Joint-venture projects with partner shares in cost and revenue | U-26 | R4 | Hosted by the lead partner's tenant, partners join as participants (ADR-0005) |
| Final account and release of retention | Supports BP-11.1.2d | Out of scope | There is no post-handover phase (L-049). The platform ends at handover (L-042). Retention is held during construction (section 6.1) |
| Pre-qualification inputs for subcontract awards | Supports BP-2.2.3 | R3 | Vendor scorecards are U-27 (spec 06). RFQ invitations may only go to vendors with a valid trade licence |

## 3. Users, roles and permissions

Permissions are `resource:action` entries (ADR-0005). The role grants the action. Attribute conditions narrow the scope. Deny by default. Labourers are not users (L-026).

### 3.1 Role matrix

Legend: **C** create, **V** view, **E** edit (own drafts), **S** submit, **R** review or assess, **A** approve, reject, certify or instruct (`ipc:certify` and `variation:instruct` are the only non-standard actions, adopted into spec 01 section 3.3), **X** close, **Ex** export, **–** no access. "own" means the actor's own organisation's records. Rows marked **P** are project-scoped and rows marked **O** are organisation-scoped.

| Resource | Scope | Developer | Consultant | Contractor |
| --- | --- | --- | --- | --- |
| `contract` register | P | V, A (own approval steps) | V | C, E, V, X |
| `ipc` (client IPC) | P | V (status), A (payment step), Ex (status) | V (status), A (certification step), Ex (status) | C, E, S, V, Ex |
| `subcontract` | P | – | – | C, E, A, V, X |
| `subcontract_payment` (SPC) | P | – | – | C, R, A |
| `variation` (PV, VI, VO) | P | V, A (owner steps only) | V, R, A (instruct and assess) | C, E, S, V |
| `eot_claim` | P | V, A (owner acceptance) | V, R, A (assess) | C, E, S, V |
| `back_charge` | P | – | V (main-contract back-charges only) | C, E, A, X |
| `bond` | P | V (beneficiary view) | V | C, E, V |
| `insurance_policy` | P | V | V | C, E, V |
| `risk` | P | V, C, E (own risks) | V, C, E | C, E, V |
| `tender` and `rate_buildup` | O | – | – | C, E, V, A (bid approval) |
| `rfq` | O | – | – | C, E, V, A |
| `bid_decision` | O | – | – | C, E, V, A |
| `feasibility_model` | O | C, E, V, A | – | – |
| `escrow_account` and drawdown | P | C, E, S, V, A | V, R, A (certify completion) | V (milestones only) |
| `dispute_matter` | P | C, E, V (own side) | V (if party) | C, E, V (own side) |
| `jv_venture` | O | – | – | C, E, V, A (per partner) |
| `cashflow_forecast` | O or P | V (developer forecast) | – | C, E, V |

Notes:

- There is no subcontractor column: subcontractors have no user (L-061).
- `ipc:certify` and `ipc:approve` confirm a step of a payment claim. Neither gives any access to its amount (section 5.0).
- A reviewer acts only on a record in review that is assigned to them (workflow-state condition).
- Developer and consultant approval and certification of variations, deviations and EOT decisions are first-class from R1, and of IPCs from R2 (L-023, L-045). They use the platform approval engine (U-03).
- The developer's approval step exists only when the contract requires it: above the Engineer's authority limit, in an owner-reserved category, or where no limit has been entered (section 5.5, R-48).
- Subcontract money is hidden from the developer and the consultant (L-039). A subcontract variation or payment is visible only to the main contractor (the subcontractor has no user), so the developer and consultant columns for `subcontract`, `subcontract_payment` and the subcontract side of `variation` and `eot_claim` hold no access.
- Delegation is allowed with an expiry and is audited.

### 3.2 Attribute conditions (ABAC)

| Condition | Applies to | Effect |
| --- | --- | --- |
| Project membership | All project-scoped resources | No access outside the projects a user belongs to |
| Organisation | `subcontract`, `subcontract_payment`, `rfq`, `back_charge` | Only the owning organisation reads them. A record-only subcontractor or supplier has no user (L-061). A bidder sees only its own |
| Discipline or trade | `variation`, `eot_claim` | A consultant's MEP reviewer assesses only MEP lines |
| Location scope | Variations | Reviewer sees lines for assigned zones, buildings or floors |
| Record ownership | Drafts | Only the author edits a draft |
| Workflow state | All workflows | Actions only exist in the allowed states (section 5) |
| Value threshold | `variation`, bonds, PO-linked awards, and the contractor's own internal claim approval | Approval steps scale by amount. Thresholds are tenant configuration. No client-side or consultant step of a payment claim has a value tier, because a tier reveals the amount band (L-062) |
| Sensitivity level | Fields (section 3.3) | Field is hidden or masked unless the permission is held |

### 3.3 Field sensitivity

| Class | Examples | Who may see | Handling |
| --- | --- | --- | --- |
| **S2 Commercial** (class from spec 01 section 3.5) | Contract rates, IPC lines and amounts (raising contractor only, L-062), VO values, subcontract rates and values, back-charge amounts, supplier quotes, bond numbers, escrow account details | Roles with commercial clearance, inside their organisation or contract scope | Masked (`••••`) otherwise. Every view of an S2 export is logged |
| **S1 Party-internal** (class from spec 01 section 3.5) | Tender margin, profit percentage, head-office overhead, internal rate build-up and its cost inputs, bid/no-bid scores, other bidders' prices, JV partner internal costs, notes marked internal | Owning organisation only. Margin fields also need `margin:view` (defined in spec 01 section 3.3, owned by spec 07) | Hidden from the developer, consultant and subcontractor. Never exported with client reports. Access is logged |
| **S0 Public within project** | Status, dates, EOT days, bond and insurance expiry dates | Anyone with `view` on the record | Normal audit |

Rules for handling:

- **A contractor's payment claim amount is readable only by the contractor that raised it (L-062).** That covers claimed, certified and paid figures, claim lines, and any attached document that shows them. No total, percentage, export, search result, notification or assistant answer that another party can read is derived from them (section 5.0).
- The client sees contract rates (S1). It does not see how they were built (S1). So the client can estimate a claim from rates and visible progress. That is an accepted limit: an estimate, never the claim. A rate build-up is owned by the contractor tenant and never joins the shared project record.
- **Subcontract money is never shown to the developer or the consultant (L-039).** That covers prices, rates, contract sums, payment applications, certified amounts, back-charge amounts, and any total or chart from which the main contractor's margin on a subcontract could be worked out. It applies to lists, dashboards, reports, exports, search and notifications. The contract has no switch that turns it off. A subcontractor's delay is a site fact, not money: the time effect (days, cause, responsible party) reaches the consultant and the client under their normal permissions. A record that carries both time and money is split, and the cost part is contract-scoped. A nominated subcontractor is treated the same: the client side and the consultants see none of its money (L-055 m).
- Excel and PDF exports respect field masks. A report built from S1 or S2 fields requires `report:export` plus the commercial clearance or ownership that unmasks those fields, and is watermarked with user and time.
- Attachments inherit the sensitivity of the parent record (ADR-0007).

### 3.4 Permission catalogue

Adopted into spec 01 §3.3 on 2026-12-07. This spec uses only the strings in that catalogue. Needs the catalogue does not yet cover are listed here as requests to spec 01.

#### Catalogue requests

| Request | Reason | Interim position |
| --- | --- | --- |
| New resource `contract_notice` with `view`, `create`, `edit` | Notices are a new entity (glossary C-19) | Covered by `contract:view` and `contract:edit` until the catalogue has it |
| New resource `contract_event` with `view`, `create` | Manual taking-over events (integration map G-09) | Covered by `contract:edit` |
| Rename `rate_buildup` to `rate_build_up` | Canonical table name (glossary C-32). The `sales_contract` entry no longer applies (L-049) | The catalogue name stays in use here |
| Correct the release column: `mobilisation` is R2 here and `feasibility_model` is R4 here | The catalogue lists `mobilisation` as R4 and `feasibility_model` as R2 | No release moves in this edit (question Q-T16) |

## 4. Domain model

Table names are singular `snake_case`, as set in `docs/product/GLOSSARY.md` (C-32). The `PascalCase` forms used in earlier drafts map mechanically (`BoqItem` is `boq_item`).

All entities carry `tenant_id` (the host organisation), `project_id` where project-scoped, audit columns, and a status. Entities that take **A** (attachments through the documents module, ADR-0007), **L** (links to other records, both directions), **Loc** (location in the project hierarchy and optional drawing pin) and **Au** (immutable audit entries) are marked. Calculations record the rule-pack and contract-term version they used (ADR-0006).

Conventions that apply to every entity below:

- **Money** is stored as `<name>_minor` (an integer in minor units) plus a `currency` code. When the currency is not AED, the AED amount is stored alongside (glossary C-33). Field names never carry a unit word such as fils.
- **Identifiers** follow `<TYPE>-<SCOPE>-<SEQ>`, and the word in angle brackets is the scope of the number: tenant, tender, contract, subcontract, project, policy or sale agreement (glossary C-23).
- **Approvals** run on the platform `workflow_instance` (spec 01). A domain table stores the outcome the engine writes (certified amount, review result) and a `workflow_instance_id`. It has no approval fields of its own (glossary C-21).
- **Units of measure** are `uom`. A place is an `lbs_node` (glossary C-29).

| Entity (table) | Module | Identifier (scope) | Key fields | A | L | Loc | Au |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `feasibility_model` | `contracts` | `FSB-<tenant>-<seq>` | land cost, fee schedule, revenue plan, scenario set, outputs (ROI, IRR, NPV) | Yes | Yes | Plot | Yes |
| `tender` | `boq` | `TND-<tenant>-<seq>` | client, closing date, bond requirement, status, bid score, outcome | Yes | Yes | – | Yes |
| `boq_import` and `boq_item` | `boq` | `BOQ-<tender or contract>-<item no.>` | Consultant roles read items and quantities only: rates and amounts sit in a separate row they cannot read. Source file, format, item no., description, `uom`, quantity, `rate_minor`, `amount_minor`, section, `wbs_node_id` | Yes | Yes | Yes | Yes |
| `rate_build_up` and `rate_component` | `boq` | `RBU-<boq item>` | component type (labour, material, plant, subcontract), quantity or hours per `uom`, `unit_cost_minor`, wastage, burden, trade (`trade_id`) | Yes | Yes | – | Yes |
| `rfq` | `boq` | `RFQ-<scope>-<seq>` (scope is the tender or project code) | `purpose` (`tender`, `purchase` or `subcontract`), scope lines, deadline, status | Yes | Yes | – | Yes |
| `rfq_invite` | `boq` | Part of its `rfq` | invited organisation (`organisation_id`), invite and response dates, compliance flag | Yes | Yes | – | Yes |
| `quotation` | `boq` | `QT-<seq>` (spec 06 §4.2 numbering) | `rfq_id`, vendor organisation, quotation lines (`rate_minor`, `currency`), validity, exclusions | Yes | Yes | – | Yes |
| `tender_markup` | `boq` | `MKP-<tender>-<ver>` | preliminaries, overhead %, contingency %, financing cost, profit %, version | Yes | Yes | – | Yes |
| `bid_decision` | `boq` | `BID-<tender>` | criteria scores, weights, knock-outs, decision, approver | Yes | Yes | – | Yes |
| `mobilisation` | `contracts` | `MOB-<project>` | site possession certificate, date, facility checklist, authority permits (`permit`, spec 02) | Yes | Yes | Yes | Yes |
| `contract` | `contracts` | `CTR-<project>-<seq>` | form (FIDIC 2017 Red, Yellow, Silver, FIDIC 1999 books, government forms, bespoke), contract-form attribute (decides who acts as the Engineer and which example periods apply), parties, value, currency, commencement, time for completion, defects notification period, LD rate and cap, retention terms, advance terms, payment terms, governing law, forum. The Engineer's authority limit and the owner-approval threshold are contract data, held in the per-contract approval policy that the variations design defines (`contract_approval_policies`) | Yes | Yes | – | Yes |
| `contract_term` | `contracts` | `CTM-<contract>-<key>` | key, value, effective-from, source clause reference, source page, verified-by (published as E-41) | Yes | Yes | – | Yes |
| `contract_notice` | `contracts` | `NTC-<contract>-<seq>` | clause reference (entered by the user), notice kind, deadline clock (a contract term, never a code value), served date, **served on** (one or more of: the Engineer, the employer, another party named in the contract), proof, source `letter_id` (spec 02), linked record (variation, delay event or EOT claim), status | Yes | Yes | – | Yes |
| `contract_event` | `contracts` | `CEV-<contract>-<seq>` | event type (taking-over), date, source (manual in R2 and R3, E-37 and E-38 from R4), evidence | Yes | Yes | – | Yes |
| `ipc` | `contracts` | `IPC-<contract>-<nn>` | period end, cumulative figures (`_minor`), deductions, net, status, due date, `workflow_instance_id` | Yes | Yes | Yes (lines) | Yes |
| `ipc_line` | `contracts` | `IPC-<contract>-<nn>-<line>` | `boq_item_id`, previous quantity, this-period quantity, cumulative quantity, `rate_minor`, value, evidence links | Yes | Yes | Yes | Yes |
| `mos_entry` | `contracts` | `MOS-<contract>-<seq>` | material, invoice value, MOS %, delivered, incorporated, insured, storage `lbs_node_id`, MIR reference (spec 04) | Yes | Yes | Yes | Yes |
| `advance_payment` | `contracts` | `ADV-<contract>` | amount, paid date, recovery method, guarantee link | Yes | Yes | – | Yes |
| `retention_ledger` | `contracts` | `RET-<contract>` | retained to date, cap, releases, retention bond link | – | Yes | – | Yes |
| `subcontract` | `contracts` | `SCT-<contract>-<seq>` | subcontractor (`organisation_id`), value, type (lump sum, re-measured, labour-only), scope matrix, pay-when-paid mode, retention, advance | Yes | Yes | Yes | Yes |
| `sub_payment` (subcontract payment certificate) | `contracts` | `SPC-<subcontract>-<nn>` | same structure as `ipc`, plus pay-when-paid state, `workflow_instance_id` | Yes | Yes | Yes | Yes |
| `back_charge` | `contracts` | `BC-<project>-<seq>` | subcontractor, cause, evidence, `amount_minor`, notice date, agreed amount, status | Yes | Yes (`ncr`, `dsr`, `min` (material issue note)) | Yes | Yes |
| `potential_variation` | `contracts` | `PVR-<contract>-<seq>` | description, estimated cost and time, early-warning date, `contract_notice_id` | Yes | Yes | Yes | Yes |
| `variation_instruction` | `contracts` | `VI-<contract>-<seq>` | `instruction_id` (spec 02 `instruction`, which must carry a cost or time effect), issuer, date, basis | Yes | Yes | Yes | Yes |
| `variation_order` | `contracts` | `VO-<contract>-<seq>` | proposal cost, proposal time, assessed value, agreed value, status, `workflow_instance_id` | Yes | Yes | Yes | Yes |
| `eot_claim` | `contracts` | `EOT-<contract>-<seq>` | `delay_event_ids` (spec 03 `delay_event`), delay cause class and responsible party (section 6.9), `contract_notice_id` (R2) or the hand-entered notice date and served-on fields (R1), days claimed, days assessed, cost claimed (contract-scoped), status, `workflow_instance_id` | Yes | Yes | Yes | Yes |
| `bond` | `contracts` | `BND-<contract>-<seq>` | type, issuing bank, bond number, value, beneficiary, issue date, expiry, extension requests | Yes | Yes | – | Yes |
| `insurance_policy` and `insurance_claim` | `contracts` | `POL-<project>-<seq>`, `ICL-<policy>-<seq>` | class, insurer, limit, deductible, period, insured parties, endorsements. A claim also holds `incident_ref` (spec 04 `incident`) | Yes | Yes | Yes | Yes |
| `risk` | `contracts` | `RSK-<project>-<seq>` | probability, impact, score, owner, mitigation, cost exposure, contingency | Yes | Yes | Yes | Yes |
| `dispute_matter` | `contracts` | `DSP-<project>-<seq>` | forum, stage, notices, claim value, evidence packs, legal hold | Yes | Yes | – | Yes |
| `escrow_account` and `escrow_drawdown` | `contracts` | `ESC-<project>`, `ESD-<project>-<seq>` | emirate, account trustee, account reference, stage schedule (each stage references a spec 03 `milestone_id`), certified completion (`progress_report_id` and `milestone_id`), requested and released amounts | Yes | Yes | Plot | Yes |
| `jv_venture` and `jv_share` | `contracts` | `JV-<tenant>-<seq>` | partners, share percentages (sum 100%), lead partner, liability type | Yes | Yes | – | Yes |
| `cashflow_forecast` | `contracts` | `CFF-<scope>-<ver>` | monthly inflows and outflows, assumptions, scenario, version | – | Yes | – | Yes |

**Claim chain visibility (L-062).** `ipc`, `ipc_line`, `mos_entry`, the recovery entries of `advance_payment` and `retention_ledger` are derived from a claim, so they are private to the raising contractor (PRV). Retention alone would give away the gross claim. The other parties read the claim's status record (`payment_claim`, section 5.0) and the contract terms, which include the advance amount and its guarantee. Where this section or the permission matrix gives another party a view or a step on an `ipc`, it means the status record.

The three variation tables above are the entity view of this spec. The variations design (`docs/design/variations-and-deviations.md`, PR #83) replaces them in R1 with one `variation` record that has a visible part (WSH) and a contract-scoped part (CON), so the variation's existence and days reach the project while its amounts stay contract-scoped. Where the two differ, the design wins and this table follows when the design merges (question Q-T21). The specification-deviation tables and the owner-approval policy are defined there too.

Delay events are owned by spec 03 (`delay_event`, `DEL-<project>-<seq>`, glossary C-1). This spec does not redefine them. An `eot_claim` references them, and the `DelayEventLogged` state in workflow 5.6 means "a delay event has been received from spec 03".

Relationships that must exist as two-way links:

```mermaid
erDiagram
    TENDER ||--o{ RFQ : requests
    RFQ ||--o{ RFQ_INVITE : invites
    RFQ ||--o{ QUOTATION : receives
    CONTRACT ||--o{ IPC : valued_by
    CONTRACT ||--o{ SUBCONTRACT : has
    CONTRACT ||--o{ VARIATION_ORDER : changed_by
    CONTRACT ||--o{ EOT_CLAIM : extended_by
    CONTRACT ||--o{ BOND : secured_by
    CONTRACT ||--o{ CONTRACT_NOTICE : serves
    CONTRACT ||--o{ CONTRACT_EVENT : records
    CONTRACT ||--o| ADVANCE_PAYMENT : may_have
    IPC ||--|{ IPC_LINE : contains
    IPC_LINE }o--|| BOQ_ITEM : measures
    VARIATION_ORDER }o--o{ IPC : included_in
    VARIATION_INSTRUCTION }o--|| INSTRUCTION : orders
    SUBCONTRACT ||--o{ SUB_PAYMENT : valued_by
    SUB_PAYMENT }o--o| IPC : pay_when_paid_on
    BACK_CHARGE }o--|| SUBCONTRACT : charged_to
    BACK_CHARGE }o--o| NCR : caused_by
    DELAY_EVENT ||--o{ EOT_CLAIM : supports
    CONTRACT_NOTICE }o--o| LETTER : sourced_from
    EOT_CLAIM }o--o{ BOND : forces_extension_of
    EOT_CLAIM }o--o{ INSURANCE_POLICY : forces_endorsement_of
    INSURANCE_CLAIM }o--o| INCIDENT : arises_from
    ESCROW_ACCOUNT ||--o{ ESCROW_DRAWDOWN : releases
    ESCROW_DRAWDOWN }o--|| PROGRESS_REPORT : certified_by
    ESCROW_DRAWDOWN }o--|| MILESTONE : stage
```

`DELAY_EVENT`, `PROGRESS_REPORT`, `MILESTONE`, `INSTRUCTION`, `LETTER`, `NCR` and `INCIDENT` are owned by specs 02, 03 and 04. They appear only as link targets.

### 4.1 Module split

Spec 05 is two code modules (ADR-0004, `docs/product/INTEGRATION_MAP.md` section 4): `boq` and `contracts`. The split keeps the synchronous (port) dependency graph free of cycles.

| Module | Entities | Workflows | Why |
| --- | --- | --- | --- |
| `boq` | `tender`, `boq_import`, `boq_item`, `rate_build_up`, `rate_component`, `rfq`, `rfq_invite`, `quotation`, `tender_markup`, `bid_decision` | 5.1 Tender, bid/no-bid and award. 5.2 RFQ and quotation comparison (the one RFQ engine for tender, purchase and subcontract, glossary C-5) | BOQ and the RFQ engine are lower-level data that specs 03, 06 and the contracts module read. They must not depend on contract administration |
| `contracts` | `feasibility_model`, `mobilisation`, `contract`, `contract_term`, `contract_notice`, `contract_event`, `ipc`, `ipc_line`, `mos_entry`, `advance_payment`, `retention_ledger`, `subcontract`, `sub_payment`, `back_charge`, `potential_variation`, `variation_instruction`, `variation_order`, `eot_claim`, `bond`, `insurance_policy`, `insurance_claim`, `risk`, `dispute_matter`, `escrow_account`, `escrow_drawdown`, `jv_venture`, `jv_share`, `cashflow_forecast` | 5.3 to 5.10 (5.11 is withdrawn) | Contract administration, certification, claims, security instruments and the developer's escrow and feasibility |

The integration map names the headline contents of each module. Entities it does not name (`feasibility_model`, `mobilisation`, `insurance_*`, `risk`, `dispute_matter`, `jv_*`, `cashflow_forecast`) are placed in `contracts` because they depend on contract data and none of them is read by `boq` (question Q-T14).

Ports and events between the two modules and with the rest of the product:

| Direction | Mechanism | What it carries | Rule |
| --- | --- | --- | --- |
| `contracts` → `boq` | Port P-09 `BoqItems.read(contractOrTender, filter)` (solid edge) | BOQ items, rates, quantities, wastage, `wbs_node_id` for IPC lines, variation pricing and contract set-up from a won tender | The only synchronous edge between the two modules. It points from `contracts` to `boq` |
| `boq` → `contracts` | Event E-48 `rfq.awarded`, with `purpose` | The awardee and lines. `contracts` creates the subcontract when `purpose` is `subcontract` | Event only, so the solid graph has no cycle |
| `boq` → other modules | Event E-48 | Spec 06 creates the purchase order when `purpose` is `purchase` | Spec 06 supplies vendor rules (technical compliance, vendor status) and does not own an RFQ table |
| `contracts` → other modules | Events E-41 to E-47 and E-49, ports P-10 and P-06 | See section 10 | Spec 03 reads BOQ through P-09 and `contracts` data through events |
| other modules → `contracts` | Ports P-05, P-07, P-08, P-11 and the events listed in section 10 | Accepted quantity, tax status, invoice and PDC data, weather days | `contracts` calls these ports. It never calls back into a producer from an event handler |

Open items on the seam are in section 13 (Q-T15: no event hands the converted tender budget to spec 07).

## 5. Workflows and states

General rules for every workflow below:

- Every transition writes an audit entry: actor, role, organisation, device, timestamp, record version, the before and after status, and the reason where one is required.
- "Ball in court" is shown to every party: the record names the role and organisation that must act next (principle 5 in `VISION.md`).
- SLA clocks use contract parameters (for example "certification period"). The product ships no statutory default for them. A contract cannot be activated until the parameters it needs are entered. Reminders fire at 50%, 80% and 100% of a clock and escalate to the named escalation role on breach. These reminder percentages are product behaviour, not legal values.
- Notifications use the hub (U-09): in-app and email in R2, push and WhatsApp when available.

### 5.0 Payment claim status (R1, L-061, L-062)

R1 has a light tracker of the contractor's payment claims. It records steps and dates. The certificate itself (measurement, deductions, certified amount) stays R2, and certifying and paying an amount happens outside the product.

| Part | Holds | Table class | Who reads it |
| --- | --- | --- | --- |
| `payment_claim` | number, period, stage, due date, current holder, and each step with who did it and when | GRT, granted to the client side, the consultants on the contract and the contractor that raised it | The granted parties. Another contractor on the project reads nothing |
| `payment_claim_amount` | the claimed amount, any claim lines and any attached document that shows them | PRV, owner organisation = the raising contractor | The raising contractor only |

- Stages follow workflow 5.3: Draft, Submitted, UnderReview (with the consultant), Certified (with the client), ClientQuery, ClientApproved, Returned and Paid. `Overdue` is derived from the due date.
- Days late = today minus the due date, in the project time zone, while the claim is not `Paid`. The holder is the role and organisation that must act next.
- The due date is entered by hand in R1. From R2 it is computed from the contract term (R-13).
- Permissions: `ipc:view` (status), `ipc:submit` (contractor), `ipc:certify` (consultant step), `ipc:approve` (client step). None of them opens the amount row. The database enforces this with the table class, not the screen.
- Notifications go to the client side, the consultant and the main contractor a set number of days before the due date (project setting, default 7) and on the first day late. A late or stuck claim names the step and the holder. No notification carries an amount.
- No value derived from a claim amount appears in any total, percentage, chart, export, search result, assistant answer or audit view that another party can read.
- The client side and the consultant see that a claim exists even before it has an amount.
- A claim is raised by a contractor under its own contract with the client. A claim is never a subcontract claim.
- The contractor records that a claim was paid and on which date. The other parties have no paid step.
- A person can still type an amount into a chat message, a letter or a note. The control is the platform money guard (`MoneyGuard.check`, `docs/api/conventions.md`), which refuses an amount with a currency marker in free text on shared records. It does not catch a number with no currency marker, an amount written in words, or an amount inside an attached file or image.
- A certificate or document rendered for another party (ADR-0017) contains no amount.
- A tax invoice shows the claim amount, so `taxinvoice` records are read by the issuing organisation only. An invoice for a claim reaches the client outside the product, or as an entry the client's finance staff make in their own books. The product never shows the contractor's row to another party.
- The developer cash flow forecast (section 6.6) takes nothing from a claim amount. It uses the developer's own entries and the contract terms.

### 5.1 Tender, bid/no-bid and award (R2)

```mermaid
stateDiagram-v2
    [*] --> Registered
    Registered --> BidNoBid: scorecard started
    BidNoBid --> NoBid: decision no-bid
    BidNoBid --> Estimating: decision bid
    Estimating --> RfqOut: RFQs sent
    RfqOut --> Estimating: quotes in
    Estimating --> MarkupReview: estimate complete
    MarkupReview --> Submitted: bid approved
    MarkupReview --> Estimating: returned
    Submitted --> Won: client award
    Submitted --> Lost: client decision
    Won --> Converted: tender to budget
    NoBid --> [*]
    Lost --> [*]
    Converted --> [*]
```

| Transition | Role allowed | SLA clock | Notifications | Audit detail |
| --- | --- | --- | --- | --- |
| Registered → BidNoBid | Tender manager | None | Bid committee | Tender metadata |
| BidNoBid → Estimating or NoBid | Bid approver (`bid_decision:approve`) | Decision before the clients' bid-closing date minus a tenant buffer | Tender team | Scores, weights, knock-outs, approver |
| Estimating → RfqOut | Estimator | Quotation deadline per RFQ | Invited vendors | RFQs, invitee list |
| Estimating → MarkupReview | Estimator | None | Commercial manager | Estimate version, hash of build-ups |
| MarkupReview → Submitted | Bid approver | Before bid closing | Tender team | Markup version, final price, bond reference |
| Submitted → Won or Lost | Tender manager | None | Bid committee | Outcome, winning price if known (feeds U-25) |
| Won → Converted | Commercial manager | Within the tenant's mobilisation target | Project team | Budget snapshot (immutable) |

### 5.2 RFQ and quotation comparison (R2)

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Issued: invite vendors
    Issued --> Open: first quotation
    Open --> Closed: deadline reached
    Closed --> Evaluated: comparison complete
    Evaluated --> Awarded: vendor selected
    Evaluated --> Reissued: clarification round
    Reissued --> Open
    Awarded --> [*]
```

| Transition | Role allowed | SLA clock | Notifications | Audit detail |
| --- | --- | --- | --- | --- |
| Draft → Issued | Estimator, procurement lead | None | Invitees by portal and email | Scope documents, invitee list (valid trade licence checked) |
| Issued → Open → Closed | System, vendor | Quotation deadline | Reminders to vendors at 50% and 80% | Each quotation submission with time and IP |
| Closed → Evaluated | Estimator | Evaluation target set per RFQ | Commercial manager | Comparison matrix, technical compliance flag per vendor |
| Evaluated → Awarded | Commercial manager | None | Selected and unsuccessful vendors | Selected quotation, reason for selection. Publishes E-48 `rfq.awarded` with `purpose` |

This is the one RFQ engine of the product. The `purpose` field says what an award creates: nothing for `tender` (the quotation feeds a rate build-up), a purchase order in spec 06 for `purchase`, and a `subcontract` in the `contracts` module for `subcontract`. Each consumer reacts to E-48. Spec 06 supplies vendor rules (technical compliance, vendor status) and owns no RFQ table.

Quotation comparison matrix: rows are scope lines, columns are vendors, and cells hold unit rates and totals normalised to a common currency and scope. The matrix flags the lowest compliant price per line, missing lines, qualifications and exclusions. Other vendors' prices are never visible to a vendor.

### 5.3 IPC certification: contractor → consultant → developer (R2)

The consultant and the client confirm steps and dates in this workflow. They never enter, see or receive an amount (L-062, section 5.0). The computation in section 6.1 runs for the contractor alone.

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Submitted: contractor submits
    Submitted --> UnderReview: consultant accepts for review
    Submitted --> Returned: incomplete
    UnderReview --> Certified: consultant certifies
    UnderReview --> Returned: corrections needed
    Returned --> Draft: contractor revises
    Certified --> ClientApproved: developer approves payment
    Certified --> ClientQuery: developer queries
    ClientQuery --> UnderReview: consultant responds
    Certified --> Overdue: due date passed
    ClientApproved --> Overdue: due date passed
    Certified --> Paid: payment received
    ClientApproved --> Paid: payment received
    Overdue --> Paid: payment received
    Paid --> [*]
```

| Transition | Role allowed | SLA clock (contract parameter) | Notifications | Audit detail |
| --- | --- | --- | --- | --- |
| Draft → Submitted | Contractor QS (`ipc:submit`) | Submission by the contract's valuation date | Certifier (consultant) | Period, step, and in the contractor's private record the calculation inputs, rule-pack and term versions and totals hash |
| Submitted → UnderReview or Returned | Certifier (consultant) | Acceptance check clock (if the contract has one) | Contractor QS | Reason when returned |
| UnderReview → Certified | Consultant (`ipc:certify`) | Certification period from receipt (clause per contract) | Contractor QS, developer | Step, date, actor. No amount |
| UnderReview → Returned | Consultant | As above | Contractor | Reason |
| Certified → ClientApproved | Developer finance (`ipc:approve`) | Developer internal approval target | Contractor commercial manager | Approver and date |
| Certified → ClientQuery | Developer | Pauses the developer clock only if the contract says so | Consultant | Query text |
| Certified (event) | System, once the contractor has recorded the certified figures in its private record | Immediate | Spec 07 (event E-42 `ipc.certified`) | The event carries ids, the stage and dates, and never an amount (integration map E-42). A consumer that needs figures reads the private row under its own access. Spec 07 creates the tax-invoice draft and runs its own 14-day clock from the date of supply |
| Certified or ClientApproved → Overdue | System | Due date per contract term `due_basis` (certificate date by default, or invoice receipt if the contract says so) plus the payment period | Contractor, developer, consultant (no amount) | Overdue days. A late-payment charge stays in the contractor's private record |
| Certified, ClientApproved or Overdue → Paid | System, on E-65 `payment.recorded` from spec 07 (direction receipt, `record_ref` this IPC) | None | All parties (no amount) | Receipt reference, bank, value date and amount stay in the contractor's books. Nobody sets `Paid` by hand in R2, because spec 07 owns payment and PDC records |

Approvals on the IPC run on the platform approval engine (template `05.ipc_certification`, section 5.12). The IPC states track certification and payment only. The tax invoice is a linked spec 07 `TaxInvoice` with its own status. Its timing is owned by spec 07, and nothing in this workflow waits for the invoice. The invoice status is shown to the contractor as a read-only link.

Late-payment alerts (BP-11.1.2e):

- **Pre-due warning** to the developer at the tenant-configured number of days before the due date.
- **Overdue alert** on the day after the due date, then repeating at the configured cadence.
- **Contractual-right notice clock**: where the contract gives the contractor a right to suspend or to claim financing charges after non-payment, the system starts a clock using the notice period from the contract (the FIDIC suspension clause number is UNVERIFIED, UAE-13). The system alerts the contractor when a notice can be served. It never serves one automatically.
- The accrued late-payment charge is shown to the contractor only, and only if the contract term exists. The legal interest position is UNVERIFIED (UAE-12).

### 5.4 Subcontractor payment certificate (R2)

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Submitted: main contractor enters and submits
    Submitted --> Measured: contractor QS measures
    Measured --> Certified: contractor PM certifies
    Measured --> Returned: dispute or corrections
    Returned --> Draft
    Certified --> AwaitingClient: pay-when-paid on
    Certified --> Payable: pay-when-paid off
    AwaitingClient --> Payable: condition met or long-stop reached
    Payable --> Paid: payment recorded
    Paid --> [*]
```

| Transition | Role allowed | SLA clock | Notifications | Audit detail |
| --- | --- | --- | --- | --- |
| Draft → Submitted | Contractor QS (`subcontract_payment:submit`), for the named subcontractor | Submission by the subcontract valuation date | Contractor QS | Quantities claimed, evidence |
| Submitted → Measured | Contractor QS | Measurement period per subcontract | None (record-only party) | Measured quantities, differences with reasons |
| Measured → Certified | Contractor PM or commercial manager | Certification period per subcontract | Contractor finance | Gross, deductions, net, back-charges applied. Publishes E-43 `spc.certified`. An award or an amendment of the subcontract publishes E-47 `subcontract.changed` |
| Certified → AwaitingClient | System | Starts only if pay-when-paid mode is not `none` | Contractor finance | Linked IPC, expected condition |
| AwaitingClient → Payable | System | E-65 receipt on the linked IPC, or the long-stop date | Contractor finance | Event that released it (receipt reference or long-stop) |
| Payable → Paid | System, on E-65 `payment.recorded` from spec 07 (direction payment, `record_ref` this certificate) | Payment period per subcontract | Contractor finance | Payment or PDC reference (spec 07) |

Certification check (cross-module integrity): on `Measured → Certified` the system checks the subcontractor's trade licence and tax registration number status. Rule R-21 implements spec 07 R-30: certification is warned or blocked per tenant policy when the licence has expired or the TRN status is `INVALID`. There is no separate hold state. An expired insurance certificate (spec 06) or an open stop-work notice (spec 04) shows as a warning on the certificate and does not change this rule.

### 5.5 Variations: PV → VI → VO (R1 register and approval chain, R2 valuation)

```mermaid
stateDiagram-v2
    [*] --> PotentialVariation
    PotentialVariation --> Instructed: variation instruction issued
    PotentialVariation --> Withdrawn: not pursued
    Instructed --> ProposalSubmitted: contractor submits cost and time
    ProposalSubmitted --> Assessed: consultant assesses
    ProposalSubmitted --> ReturnedForRevision: more information
    ReturnedForRevision --> ProposalSubmitted
    Assessed --> Approved: developer approves
    Assessed --> Rejected: developer rejects
    Approved --> Valued: value added to IPC
    Rejected --> Disputed: contractor disputes
    Disputed --> Approved: agreed
    Valued --> [*]
    Withdrawn --> [*]
```

| Transition | Role allowed | SLA clock | Notifications | Audit detail |
| --- | --- | --- | --- | --- |
| New → PotentialVariation | Any contractor or consultant user with `variation:create`, or the main contractor on behalf of a named subcontractor (L-061) | In R2, a notice clock starts at awareness. The period comes from the contract term register and is never a code value (R-46). In R1 the awareness date is a plain field | Contractor commercial manager, consultant | Awareness date, cause, estimated impact |
| PotentialVariation → Instructed | Consultant or developer with `variation:instruct` | None | Contractor | Instruction reference, scope |
| Instructed → ProposalSubmitted | Contractor commercial manager | Proposal period per contract | Consultant | Cost build-up, time impact |
| ProposalSubmitted → Assessed | Consultant QS | Assessment period per contract | Developer | Assessed value, assessed days, reasons |
| Assessed → Approved or Rejected | Developer (`variation:approve`), only where the contract requires an owner step (R-48) | Approval target | Contractor, consultant | Approved value, signature (U-14) |
| Approved → Valued | System at IPC build | Next IPC | Contractor QS | IPC line created |

**Owner approval is contract data.** The Engineer's authority limit and the owner-approval threshold for variations are contract data, not product constants. They sit in the per-contract approval policy of the variations design (`contract_approval_policies`). A variation goes to the owner when its value is above the Engineer's authority limit, when its cause is one the contract reserves to the owner, or when the contract has no limit entered (fail closed). Statutory ground: for a lump-sum contract the new Civil Transactions Law denies a price increase for design changes unless the employer is at fault or authorised the change and agreed the increase (Art. 829(2), UAE-19). The owner's authorisation is therefore the default for price, which is why the owner sees variations. Developer and government contracts often add a prior-approval rule by their particular conditions. A typical limit value was not found and is UNVERIFIED industry practice, so the product ships none.

**Who acts as the Engineer is a contract attribute.** The consultant, the PMC or another party acts as the Engineer according to the contract form recorded on the `contract` (section 4). A variation instruction can be issued only by the party the contract names as the Engineer, or by the employer.

A potential variation can be prompted by an answered RFI with a cost or time flag (E-12), an instruction with an effect flag (E-14) or a minuted decision with `contractual_flag` (E-26). The prompts are suggestions only. A user raises the record. A variation instruction needs a spec 02 `instruction` that carries a cost or time effect (glossary C-20). When a variation order is approved, the module publishes E-44 `vo.approved`.

### 5.6 EOT record, decision and prolongation claim (R1 record and decision, R2 claim workflow)

```mermaid
stateDiagram-v2
    [*] --> DelayEventLogged
    DelayEventLogged --> NoticeServed: notice of claim served
    DelayEventLogged --> Lapsed: notice window missed (R2)
    NoticeServed --> ClaimSubmitted: fully detailed claim
    ClaimSubmitted --> UnderAssessment: consultant assesses
    UnderAssessment --> Determined: consultant determines
    Determined --> Accepted: developer accepts
    Determined --> Rejected: developer rejects
    Accepted --> Applied: completion date revised
    Rejected --> Disputed: contractor disputes
    Applied --> [*]
```

| Transition | Role allowed | SLA clock | Notifications | Audit detail |
| --- | --- | --- | --- | --- |
| New → DelayEventLogged | System, on E-23 `delay_event.logged` from spec 03 (raised by a contractor planner or site engineer there) | Awareness clock starts (R2) | Contractor commercial manager | Delay event id, start date, cause class (section 6.9), responsible party, evidence chain links (U-23). The delay event itself is owned by spec 03 |
| DelayEventLogged → NoticeServed | Contractor commercial manager | Notice window per contract (R2) | Consultant, developer | Notice letter (attached), date served, **who it was served on** (the Engineer, the employer, or both). The `contract_notice` record (from E-15 when the letter is flagged as a contractual notice) is the proof that the notice was served and on whom |
| NoticeServed → ClaimSubmitted | Contractor commercial manager | Detailed-claim window per contract | Consultant | Fragnet and analysis (spec 03), days, cost |
| ClaimSubmitted → UnderAssessment → Determined | Consultant | Assessment period per contract | Developer | Assessed days and cost, method |
| Determined → Accepted or Rejected | Developer (`eot_claim:approve`) | Decision target | Contractor | Decision and reason |
| Accepted → Applied | System | Immediate | Planner, bond and insurance owners | Revised completion date. Publishes E-45 `eot.applied`, which creates the baseline revision task in spec 03. Triggers bond and policy validity checks (section 6) |
| DelayEventLogged → Lapsed | System (R2) | When the notice window ends and no notice was served | Contractor | The system records the lapse as a fact: the window, the dates and the clause reference entered by the user. Whether the claim is barred is a legal question and is not decided by the system (R-47) |

**What R1 builds.** The record, the delay events it relies on, the cause class and responsible party, the days claimed, the date the notice was served and on whom (entered by hand with the clause reference), the consultant's determination of days and the owner's acceptance. R1 has no notice clock and no `Lapsed` state, and the screen says that no notice period is being checked. Applying an accepted EOT to the completion date and the baseline (E-45), the claim bundle and the prolongation formulas are R2 (see the variations design, section 1.4).

**Notice and claim periods are contract data (R-46).** The notice windows and the detailed-claim window come from the contract term register, with the clause reference the user enters. The product ships no default. FIDIC 1999 sub-clause 20.1 is reported to set 28 days for the notice and 42 days for the fully detailed claim. FIDIC 2017 sub-clause 20.2 is reported to keep 28 days for the notice, to bind both parties, and to allow 84 days for the fully detailed claim. These figures are examples taken from law-firm commentary. The FIDIC text is licensed and was not read, so they are UNVERIFIED (UAE-13), and a contract may amend them in its particular conditions.

**Notices go to the employer as well (R-47).** Under the new Civil Transactions Law the contractor must tell the employer, not only the Engineer, in two cases: a defect in employer-supplied materials or another factor that hinders the work (Art. 816(3)), and, in a unit-price contract with a bill of quantities, a needed excess over the estimated quantities and the expected increase, failing which the right to recover the excess lapses (Art. 828(1)). Both are in UAE-19. The `contract_notice` record therefore stores who was served. The system records notice dates as facts and never decides whether a claim is time-barred.

### 5.7 Back-charge (R2)

```mermaid
stateDiagram-v2
    [*] --> Raised
    Raised --> NoticeIssued: notice to subcontractor
    NoticeIssued --> Agreed: subcontractor agrees
    NoticeIssued --> Disputed: contractor records the subcontractor's dispute
    NoticeIssued --> Deemed: response window ends
    Disputed --> Agreed: resolved
    Disputed --> Withdrawn: dropped
    Agreed --> Applied: deducted in next SPC
    Deemed --> Applied: deducted in next SPC
    Applied --> [*]
    Withdrawn --> [*]
```

| Transition | Role allowed | SLA clock | Notifications | Audit detail |
| --- | --- | --- | --- | --- |
| Raised → NoticeIssued | Contractor site manager or QS | Notice period per subcontract | None (the consultant sees the delay, never the charge) | Cause, evidence (photos, NCR, DSR, material issue note), costed amount and its basis |
| NoticeIssued → Agreed or Disputed | Contractor QS, recording the subcontractor's answer | Response window per subcontract | Contractor commercial manager | Response and comments |
| NoticeIssued → Deemed | System | Window ends | Main contractor | `Deemed` status needs a subcontract term that allows it. Otherwise the record stays open |
| Agreed or Deemed → Applied | System at SPC certification | Next SPC | Contractor finance | Amount deducted, SPC reference. Publishes E-46 `backcharge.applied` |

### 5.8 Bond lifecycle (R2)

```mermaid
stateDiagram-v2
    [*] --> Requested
    Requested --> Issued: bank issues
    Issued --> Accepted: beneficiary accepts
    Accepted --> ExtensionDue: expiry approaching
    ExtensionDue --> Accepted: extension received
    Accepted --> ReductionRequested: amortisation or milestone
    ReductionRequested --> Accepted: reduced
    Accepted --> Released: returned or cancelled
    Accepted --> Called: demand made
    Called --> [*]
    Released --> [*]
```

| Transition | Role allowed | SLA clock | Notifications | Audit detail |
| --- | --- | --- | --- | --- |
| Requested → Issued | Contractor finance | Bank turnaround target | Contractor commercial manager | Bank, number, value, validity, wording attached |
| Issued → Accepted | Developer (beneficiary) | Acceptance target | Contractor | Acceptance note |
| Accepted → ExtensionDue | System | Alerts at 90, 60 and 30 days before expiry (tenant-configurable) and a daily alert from 14 days | Contractor finance, commercial manager, developer | Days to expiry, required validity |
| ExtensionDue → Accepted | Contractor finance | Before expiry | Developer | New expiry and amendment attached |
| Accepted → ReductionRequested | System or contractor | After an IPC that recovers the advance | Developer | Computed reduced value (rule R-26) |
| Accepted → Released | Developer | Per `contract_event` (taking-over). There is no bond return after handover (L-049) | Contractor | Release letter attached. The `contract_event` is recorded by hand. E-37 `toc.certified` and E-38 `toc.accepted` supersede the manual record from R4 |
| Accepted → Called | Developer | None | All | Demand letter attached. A call opens a dispute matter task |

### 5.9 Dispute matter (R4)

```mermaid
stateDiagram-v2
    [*] --> Notified
    Notified --> AmicableSettlement: negotiation
    AmicableSettlement --> Settled: agreement
    AmicableSettlement --> Adjudication: referred to board or adjudicator
    Adjudication --> Settled: decision accepted
    Adjudication --> Arbitration: notice of dissatisfaction or no agreement
    Arbitration --> AwardIssued: award
    AwardIssued --> Enforcement: enforcement or challenge
    Settled --> Closed
    Enforcement --> Closed
    Closed --> [*]
```

| Transition | Role allowed | SLA clock | Notifications | Audit detail |
| --- | --- | --- | --- | --- |
| New → Notified | Commercial manager or legal (`dispute_matter:create`) | Notice window per contract | Own legal team | Notice letter, contract clause entered by the user |
| Notified → AmicableSettlement | Legal | Contract's amicable period | Own legal team | Meeting minutes attached |
| → Adjudication | Legal | Referral window per contract | Own legal team | Referral document and party list |
| → Arbitration | Legal | Window per contract or notice | Own legal team | Forum (DIAC, arbitrateAD, ICC, other), seat, rules edition, request date |
| AwardIssued → Enforcement | Legal | Statutory time limits (UNVERIFIED) | Own legal team | Award attached |

Vault rules: a matter holds an immutable evidence index (document version IDs and hashes). Legal hold blocks purge of every linked record (ADR-0007). Each side sees only its own side's workspace and shared bundles. An export of the chronology and bundle is logged.

### 5.10 Escrow drawdown (R4)

```mermaid
stateDiagram-v2
    [*] --> MilestoneDue
    MilestoneDue --> CompletionCertified: consultant certifies percentage
    CompletionCertified --> RequestDrafted: developer drafts drawdown
    RequestDrafted --> SubmittedToTrustee: submitted to trustee or authority
    SubmittedToTrustee --> Released: funds released
    SubmittedToTrustee --> Queried: query raised
    Queried --> SubmittedToTrustee: answered
    Released --> Reconciled: bank statement matched
    Reconciled --> [*]
```

| Transition | Role allowed | SLA clock | Notifications | Audit detail |
| --- | --- | --- | --- | --- |
| MilestoneDue → CompletionCertified | Consultant (escrow is out of scope, L-055: no permission string) | Tenant target | Developer finance | Certified percentage, inspection date, evidence (photos, report). Source is E-21 `progress_report.certified` (the certified spec 03 `progress_report`, glossary C-16) or E-22 `milestone.certified` for a stage. The drawdown stores `progress_report_id` and `milestone_id` |
| → RequestDrafted | Developer finance | None | Developer project director | Amount computed from the stage schedule and the rule pack |
| → SubmittedToTrustee | Developer finance | Authority or trustee turnaround | Consultant | Submission package, reference |
| → Released | Developer finance | None | Developer, contractor (milestone visible) | Release amount, date, bank reference. Publishes E-49 `escrow_drawdown.released` |
| → Reconciled | Developer finance | Monthly | Finance | Statement import and match |

In Abu Dhabi the completion evidence is a technical report from an ADREC-approved consultancy, and the early-access route by bank guarantee is an optional pre-step flagged UNVERIFIED (UAE-6). In Dubai the evidence feeds the DLD technical report request and the trustee's milestone check (spec 03 section 7). The product produces the consultant's progress certificate and evidence pack. It cannot produce the authority's own report.

### 5.11 Off-plan sale, collections and unit handover (withdrawn)

Withdrawn under L-049. Selling units to buyers is the work of real estate agencies and is not part of the platform. The sections that held the sale workflow, the buyer instalments and the unit handover are removed. The number 5.11 is kept so that references from other documents stay stable.

### 5.12 Approval-engine registrations

Every approval above runs on the platform approval engine (glossary C-21). The registrations follow the integration map (section 2.4).

| Record type | Template key | States covered | Acting roles | Status |
| --- | --- | --- | --- | --- |
| IPC | `05.ipc_certification` | Submitted, UnderReview, Certified, ClientApproved, ClientQuery | Contractor submits, consultant QS certifies (`ipc:certify`), developer approves payment, consultant answers a client query | Declared |
| Subcontract payment certificate | `05.spc_certification` | Submitted, Measured, Certified | The contractor enters the subcontractor's application, the contractor QS measures, the contractor PM certifies. The pay-when-paid wait is a business condition and not a step | Proposed |
| Variation (PV, VI, VO) | `05.variation` | Instructed, ProposalSubmitted, Assessed, Approved | Consultant or developer instructs, contractor proposes, consultant assesses, developer approves | Declared |
| EOT claim | `05.eot` | ClaimSubmitted, UnderAssessment, Determined, Accepted | Contractor commercial manager, consultant determines, developer accepts. Serial, with notice-window clocks | Declared |
| Back-charge | `05.backcharge` | NoticeIssued, Agreed, Disputed, Deemed | Contractor issues and records the subcontractor's answer. Response window with deemed acceptance | Proposed |
| Bond acceptance and release | `05.bond` | Issued, Accepted, Released | Beneficiary (developer). Single step | Proposed |
| Tender bid or no-bid, award | `05.bid_decision` | BidNoBid, MarkupReview | Approver inside the contractor organisation. Single step, internal visibility | Proposed |
| Escrow drawdown | `05.escrow_drawdown` | CompletionCertified, RequestDrafted | Consultant certifies completion (escrow is out of scope, L-055: no permission string), developer drafts and approves. Serial | Proposed (R4) |

## 6. Business rules and validations

All money rounds half-up to 2 decimal places per line, in the contract currency. Percentages are stored as exact decimals. The statutory parameters come from rule packs and the contractual parameters come from the contract term register. "Contract term" means a value the user enters once per contract, with its clause reference.

### 6.1 IPC computation (BP-11.1.2, a to e)

Cumulative method. For IPC number `n`, all figures are cumulative to the valuation date unless marked "period".

| Symbol | Meaning | Source |
| --- | --- | --- |
| `Qcum(i,n)` | Cumulative measured quantity of BOQ item `i` | Measurement lines linked to approved progress and WIRs |
| `r(i)` | Contract rate of item `i` | BOQ |
| `LS(k)`, `p(k,n)` | Lump-sum item value and cumulative percentage complete | BOQ and progress |
| `M(n)` | Measured work | `Σ Qcum(i,n) × r(i)  +  Σ p(k,n) × LS(k)` |
| `MOS(n)` | Materials on site balance | `mos_pct × Σ verified invoice value of materials delivered, not yet incorporated` |
| `VO(n)` | Approved variations to date | `Σ approved VO value valued to date` (only `Approved`, or `Instructed` with a provisional value if the contract allows) |
| `OA(n)` | Other additions | Dayworks, price adjustment, other contract entitlements |
| `G(n)` | Gross valuation | `M(n) + MOS(n) + VO(n) + OA(n)` |
| `Cadj` | Adjusted contract sum | `Accepted contract amount + Σ approved VO value` |
| `Ret(n)` | Retention to date | `min( ret_rate × RetBase(n), ret_cap_pct × Cadj )` with `RetBase(n) = G(n)` unless the contract states another base |
| `ARcum(n)` | Advance recovered to date | Method A below or method B below, never above the advance paid |
| `BC(n)` | Back-charges deducted to date | Sum of `Applied` or agreed client-side deductions |
| `OD(n)` | Other deductions to date | Liquidated damages, supplied materials, other contract deductions |
| `PC(n-1)` | Previously certified valuation | Cumulative net valuation certified in IPC 1 to `n-1` (excluding the advance payment itself, which has its own certificate) |

Formulas:

```text
Cumulative net valuation  N(n) = G(n) - Ret(n) - ARcum(n) - BC(n) - OD(n)
Net amount this IPC (before VAT)  Net(n) = N(n) - PC(n-1)

Advance recovery method A (pro rata to gross valuation):
  ARcum(n) = min( Advance, Advance × G(n) / Cadj )

Advance recovery method B (linear between start and end thresholds):
  S = start_pct × Cadj ;  E = end_pct × Cadj ;  the input is rejected unless E > S
  ARcum(n) = Advance × clamp( (G(n) - S) / (E - S), 0, 1 )

Rounding: each line amount rounds half-up to 2 decimal places.
  ARcum(n) is computed unrounded and rounded once, after which Ret(n), N(n) and Net(n) use the rounded value.

Retention is held during construction. Its release after taking-over is part of the close-out after handover and is not included now (L-049).
```

VAT is computed on the tax invoice by the VAT engine in spec 07. This module delivers `Net(n)`, the retention movement and the period's VAT-relevant components (work, MOS, VO, retention) in structured form. The time-of-supply treatment is UNVERIFIED here and owned by spec 07.

There is no retention release or bond return after handover (L-049). The taking-over `contract_event` is entered by hand in R2 and R3 and comes from E-37 and E-38 from R4 (integration map G-09).

### 6.2 Tender, rate build-up and markup (BP-2.2)

```text
Labour cost per hour (trade t)  = (basic + allowances + visa and permit + medical + airfare accrual + gratuity accrual) / productive hours
Labour cost per unit             = Σ ( crew_t × hours per unit_t × cost per hour_t )
Material cost per unit           = Σ ( qty per unit × base price × (1 + wastage %) + delivery + duty + unloading )
Plant cost per unit              = Σ ( hours per unit × ( hire or ownership rate + fuel + operator ) × (1 + maintenance factor) )
Subcontract cost per unit        = selected quote value / BOQ quantity, or the measured rate
Direct unit cost  D(i)           = labour + material + plant + subcontract

Tender build-up
  DC  = Σ D(i) × BOQ quantity(i)
  SP  = site preliminaries (time-related and fixed)
  S1  = DC + SP
  S2  = S1 × (1 + HO %)                  head-office overhead
  S3  = S2 + contingency % × S2          or the risk-register allocation (R-27)
  S4  = S3 + financing cost              from the cash-flow forecast: average funding need × rate × duration
  Bid = S4 × (1 + profit %)
Spread to BOQ items pro rata to direct cost, or by a user "spread" profile. The system flags an unbalanced bid when any item rate differs from its pro rata value by more than a tenant tolerance.
```

Tender-to-budget conversion: the project budget per cost code is `D(i) × quantity` plus the preliminaries cost codes. Overhead, profit and contingency do not become cost-code budgets. Contingency moves to the risk register as the allocated reserve. The conversion writes an immutable snapshot (version, hash, user).

### 6.3 Golden vectors for the IPC engine

These vectors are fixed test data for CI. Amounts are AED.

**Vector 1: normal valuation (retention below cap).**

| Input | Value |
| --- | --- |
| Original contract sum | 10,000,000.00 |
| Approved VOs to date | 300,000.00 (so `Cadj` = 10,300,000.00) |
| Advance paid, method A | 1,000,000.00 |
| Retention | 10% of gross, cap 5% of `Cadj` |
| `M(3)` | 4,200,000.00 |
| MOS: verified invoices 500,000.00 at 75% | 375,000.00 |
| `VO(3)` | 300,000.00 |
| Back-charges to date | 20,000.00 |
| `PC(2)` | 2,500,000.00 |

Expected: `G(3)` = 4,875,000.00. `Ret(3)` = min(487,500.00; 515,000.00) = 487,500.00. `ARcum(3)` = 1,000,000 × 4,875,000 / 10,300,000 = 473,300.97. `N(3)` = 4,875,000.00 − 487,500.00 − 473,300.97 − 20,000.00 = 3,894,199.03. `Net(3)` = 3,894,199.03 − 2,500,000.00 = **1,394,199.03**.

**Vector 2: retention cap binds.** Same contract with `G` = 9,000,000.00. Uncapped retention is 900,000.00, the cap is 515,000.00, so `Ret` = **515,000.00**. `ARcum` = 1,000,000 × 9,000,000 / 10,300,000 = **873,786.41**.

**Vector 3: amortising advance guarantee after Vector 1.** Guarantee value outstanding = 1,000,000.00 − 473,300.97 (the once-rounded `ARcum`) = **526,699.03**. Re-checked: the unrounded outstanding value is 526,699.0291, which rounds to the same figure.

**Vector 4: LD cap.** With LD rate per day entered as a contract term and a cap of 10% of `Cadj`, the maximum LD is 10% × 10,300,000.00 = **1,030,000.00**. Accrued LD never exceeds this. Re-checked: no rounding is involved.

**Vector 5: IRR.** Annual cash flows −100, +60, +60 give IRR = **13.07%** (tolerance 0.01 percentage points).

### 6.4 Business rules

Rules marked **(X)** are cross-module integrity rules (principle 9 in `VISION.md`).

| ID | Rule | Test hint |
| --- | --- | --- |
| R-1 | An IPC cannot be submitted unless the contract has all required terms (payment period, retention, advance terms, valuation date, currency) | Submit with a missing term, expect rejection naming the term |
| R-2 | `Net(n)` follows the formulas in section 6.1 and the golden vectors in section 6.3 exactly. Per-line amounts round half-up to 2 decimal places and `ARcum` is rounded once. Method B needs `E > S` | Run vectors 1 to 4 in CI. Enter method B with `E` ≤ `S`, expect rejection |
| R-3 | Cumulative quantity `Qcum(i,n)` is never lower than the previously certified quantity unless a credit reason is recorded | Submit a lower quantity, expect a required reason |
| R-4 **(X)** | A measured line is limited to the quantity of work accepted through approved WIRs or approved progress for its location, read through port P-05 `AcceptedQuantity.get` (fed by E-20 and E-27). Mode is block, warn or off per contract | Claim above accepted quantity: expect block or warning per mode |
| R-5 | Cumulative quantity above the BOQ quantity is allowed only with a flag "over-measure" and consultant comment | Claim 110% of BOQ quantity |
| R-6 | Only VOs in status `Approved` (or `Instructed` with provisional value if the contract allows) can appear in an IPC. A VO appears in exactly one cumulative line | Add an unapproved VO, expect rejection |
| R-7 **(X)** | MOS requires: an approved MIR for the material (spec 04, E-29 `mir.result_recorded`; until it is live in R3 the evidence is attached by hand), proof of insurance, a storage location, and title or ownership evidence. MOS is removed from the MOS balance when the material is incorporated into measured work | Incorporate material and check no double count in `G` |
| R-8 | Retention never exceeds the cap. When a retention bond is accepted, cash retention is reduced by the bond's covered amount | Vector 2 and a bond acceptance test |
| R-9 | Advance recovery never exceeds the advance outstanding, and recovery never starts before the advance is paid | Pay no advance, expect `ARcum` = 0 |
| R-10 | A certified IPC is immutable. A correction is a new IPC or an adjustment in the next IPC, never an edit | Try to edit a certified IPC, expect rejection |
| R-11 | The consultant confirms certification or returns the claim with a reason. It records no amount and no line figure (L-062) | Return without a reason, expect rejection. Read the claim amount as a consultant, expect 404 |
| R-12 | The developer can confirm payment approval only on a `Certified` claim. It records the step and date, never an amount (L-062) | Approve a claim that is not `Certified`, expect rejection |
| R-13 | `Due date = base date + payment period`, where the base date is the certificate date unless the contract term `due_basis` names another event (for example invoice receipt, read from the linked spec 07 invoice). Overdue alerts follow section 5.3. Invoice status and PDC maturities are read through port P-08. The IPC never waits for an invoice to be certified or approved | Move the clock and check alerts |
| R-14 **(X)** | A performance bond valid until at least the required validity must exist before the first IPC is certified, if the contract requires one (warn or block per contract) | Certify without a bond |
| R-15 | An EOT in status `Applied` revises the completion date. The system then lists every bond and policy whose validity ends before the revised date plus the defects notification period | Apply an EOT and check the list |
| R-16 **(X)** | An applied EOT creates tasks to extend the bonds and endorse the insurance policies concerned (BP-14.2.2) | As above |
| R-17 | LD accrued is `min( LD rate per day × days late, LD cap )` and is shown as a forecast deduction. It becomes a deduction only when certified | Vector 4 |
| R-18 | A subcontract payment is limited so that the cumulative certified amount does not exceed the subcontract value plus approved subcontract variations | Exceed the value, expect rejection |
| R-19 | Pay-when-paid mode is `none`, `proportional` or `full`. `proportional` releases `SPC net × (client amount received ÷ client amount certified)` for the linked IPC. `full` releases when the linked IPC is paid in full. A long-stop date releases the rest if the contract has one. The mode can be set only when the contract is marked as legally reviewed (UAE-11) | Receipt of 60% of the IPC releases 60% in proportional mode |
| R-20 | Pay-when-paid defers payability only. It never reduces the amount certified, and the deferred amount is shown as a liability to the subcontractor | Defer an SPC and check the certified net is unchanged |
| R-21 **(X)** | Single implementation of spec 07 R-30. A subcontract cannot be awarded to an organisation with an expired trade licence. A subcontract payment certificate cannot be certified (`Measured → Certified`) when the payee's trade licence has expired (E-05 `organisation.licence_status_changed`) or its TRN status is `INVALID` (E-69 `party_tax.status_changed`, port P-07). The tenant policy is `warn` or `block`. In `block` mode certification is refused with the reason, and in `warn` mode a user with permission can proceed with a recorded reason | Expire the licence, set policy to block, expect refusal. Set policy to warn, expect a warning and a recorded override |
| R-22 | A back-charge needs an evidence attachment, a costed basis and a notice to the subcontractor before it can be applied | Apply a back-charge with no notice |
| R-23 | A back-charge applied to a subcontract can be repeated on the client IPC as a deduction only where the client contract allows it (flag on the back-charge) | Client-side flag test |
| R-24 | A bond expiring before the required validity raises alerts at 90, 60 and 30 days and then daily from 14 days. The tenant can change the day counts | Set expiry and check alerts |
| R-25 | A bond's value must equal the percentage in the contract term (performance bond) within a tenant tolerance, or the register shows a mismatch | Create a mismatched bond |
| R-26 | Advance payment guarantee value after IPC `n` = `Advance − ARcum(n)`. A reduction request is proposed after each IPC and is sent only on user action (section 6.3, vector 3) | Vector 3 |
| R-27 | Risk score = probability × impact on a five-by-five scale. Expected monetary value = probability % × cost impact. Allocated contingency can never exceed the tender contingency pool | Allocate more than the pool, expect rejection |
| R-28 | A policy's period must cover the contract completion date plus any period the contract requires. A shortfall shows on the register | Apply an EOT and check the shortfall |
| R-29 | A dispute record can reference only records the user can see, and linking places a legal hold on them (ADR-0007) | Purge a held record, expect refusal |
| R-30 | Notice clocks for variations, claims and back-charges are created from contract terms. A missing term blocks activation of the clock and raises a configuration task | Contract without a notice term |
| R-31 | Escrow release requested ≤ the amount allowed by the stage schedule at the consultant-certified completion percentage, using the rule pack (UAE-1, UAE-6) | Request above the allowed amount |
| R-32 | Withdrawn (L-049): buyer instalments are not part of the platform. The number is kept | – |
| R-33 | Withdrawn (L-049): unit handover to a buyer is not part of the platform. The number is kept | – |
| R-34 | JV partner shares sum to exactly 100% and apply from the effective date. Changing a share is effective-dated and audited | Shares of 60 and 30, expect rejection |
| R-35 | Every list and export of S1 and S2 fields respects the field masks in section 3.3 | Export as a consultant, expect masked cells |
| R-36 | Currency conversion on foreign-currency items uses the rate source and date set on the contract. The AED peg to USD is a rule pack value (spec 07) | Convert a USD item |
| R-37 | Bid scoring: a failed knock-out criterion forces `no-bid` unless an approver records an override with a reason | Fail a knock-out and try to proceed |
| R-38 | Imported BOQ rows must have item number, `uom`, quantity and rate or amount. Row-level errors are reported and nothing is half-imported | Import a file with one bad row |
| R-39 | Every record in section 4 supports attachments, links, audit and, where marked, location. Every status change needs the actor's role permission | Attachment and audit smoke test per entity |

Rules added in the reconciliation pass (glossary and integration map):

| ID | Rule | Test hint |
| --- | --- | --- |
| R-40 | An `rfq` has a `purpose` of `tender`, `purchase` or `subcontract`, and an award publishes E-48 with that purpose. Only a `subcontract` award can create a `subcontract` | Award a `purchase` RFQ, expect no subcontract |
| R-41 | A letter flagged as a contractual notice (E-15) creates or updates one `contract_notice`. A notice window counts as met only when a `contract_notice` with a served date exists inside it | Issue a flagged letter inside and outside the window |
| R-42 | A `contract_event` for taking-over is entered by hand in R2 and R3. From R4, E-37 and E-38 supersede a manual entry for the same event. | R4: E-37 arrives after a manual entry, expect the event record to supersede it |
| R-43 | Cash-flow inputs from other modules arrive as events (E-24, E-52, E-53, E-65, E-66, E-70). The forecast does not call other modules. Invoice and PDC data are read through port P-08 | Block the event feed and check the forecast marks the inputs as stale |
| R-45 | An approved `variation_order` publishes E-44. A `variation_instruction` can reference only a spec 02 `instruction` with a cost or time effect | Reference an instruction with no effect |

Rules added by the research corrections (L-039, L-045, L-049):

| ID | Rule | Test hint |
| --- | --- | --- |
| R-46 | Notice periods, detailed-claim periods and every other contractual time period are contract terms with a clause reference. No period is hard-coded. The FIDIC 2017 84-day detailed claim and the FIDIC 1999 28 and 42 days are examples in this spec only | Search the code for a numeric notice period, expect none. Activate a contract with no notice term, expect a configuration task (R-30) |
| R-47 | A `contract_notice` records its clause reference, its served date and **who was served**, including the employer (Art. 816(3) and Art. 828(1), UAE-19). The system records notice dates as facts. It never decides that a claim is time-barred, and no screen, alert or export says a claim is barred | Serve a notice on the Engineer only and check the record shows the employer was not served. Let a window pass, expect `Lapsed` with the dates and no 'barred' wording |
| R-48 | The Engineer's authority limit and the owner-approval threshold for variations are contract data. A variation or deviation needs the owner step when its value is above the limit, its cause is reserved to the owner, or no limit is entered (fail closed). A lower assessment cannot remove an owner step that the contractor's own figure triggered | Variation above, at and below the limit. Contract with no limit entered |
| R-49 | A subcontract's money is visible only to its parties. The developer and the consultant never see a subcontract price, payment, back-charge amount or any total that exposes the main contractor's margin, and no contract switch changes this (L-039, L-055 m). A subcontractor's delay (days, cause, responsible party) is visible to them | Open a subcontract variation as a consultant, expect 404. Read the dashboard totals, expect no subcontract amount |
| R-50 | A delay cause class is one of the classes in section 6.9. Weather is evidence. Time entitlement is decided only in the EOT record, never by the delay class or the weather reading | Log a weather delay, expect no automatic days. Decide days in an EOT record |
| R-51 | A contractor's programme is accepted with a **notice of no-objection** from the Engineer, and the wording on screen is 'notice of no-objection'. The period after which no-objection is deemed given is a contract term (`programme.no_objection_deemed_days`) and is never a code value. Spec 03 owns the programme record. This spec owns the term | Submit a programme, let the contract's period pass, check the deemed state follows the term |
| R-52 | A contractor's payment claim amount, its lines and any attachment showing it are readable only by the contractor that raised it, and no value derived from them reaches another party (L-062) | As client and consultant, read, export and search a claim, expect status only. Read the row directly as their database scope, expect nothing |

### 6.5 EOT and prolongation formulas

The contract states which method applies. The system supports each of the following. They are common industry methods, not statutory rules, and are not verified against a primary source here (UNVERIFIED, Q-B4). The Eichleay formula originated in US contract practice, and whether UAE contracts or tribunals accept it is UNVERIFIED.

```text
Site (time-related) prolongation per day  = monthly time-related preliminaries cost ÷ 30
Site prolongation claim                    = site cost per day × days of compensable delay

Head-office overhead, percentage method (contract percentage):
  HO claim = HO % × ( Cadj ÷ contract period in days ) × days of delay

Head-office overhead, Emden-type formula:
  HO claim = ( HO and profit % × Cadj ÷ contract period in days ) × days of delay
  where HO and profit % = total head-office overhead and profit ÷ total turnover over the period

Head-office overhead, Eichleay-type formula (US-origin method, kept UNVERIFIED for UAE use):
  Allocable overhead = ( contract billings ÷ total billings for the period ) × total overhead for the period
  Daily overhead = allocable overhead ÷ days of performance ;  HO claim = daily overhead × days of delay
```

Compensable days exclude concurrent contractor-caused delay and the days a rule or the contract says are excluded. Weather days come from port P-11 `WeatherDays.query(projectId, period, thresholds)`, which reads the contemporaneous DSR weather evidence (U-17, spec 03). The thresholds are a contract term with the key `adverse_weather.thresholds` (published in E-41), so a contract defines what counts as an adverse day. Relief for weather is usually time only under FIDIC and needs conditions that are exceptionally adverse against climatic data. Cost needs another basis, such as an amended clause, and many UAE contracts amend or delete the weather clause, so the contract wording decides. The weather reading is evidence for the EOT record. It never grants time on its own (R-50).

### 6.6 Cash-flow forecasting rules (U-24)

```text
Inflow(month m) = Net IPC for valuation month v, received in month m = v + certification lag + payment lag
Outflow(m)      = subcontract payments (after pay-when-paid timing) + supplier payments by PO terms (spec 06)
                  + payroll (spec 06) + overheads + bond and insurance premiums + VAT settlement (spec 07)
Retention release and advance recovery follow section 6.1 and the contract events.
PDC maturities from spec 07 override payment-lag assumptions for the cheques they cover.
Net cash(m) = Inflow(m) - Outflow(m) ;  Cumulative cash ; Peak funding need = - min(cumulative cash)
```

Inputs arrive as events and are never called synchronously: the locked schedule (E-24), approved payroll runs (E-52), purchase order status (E-53), recorded payments and PDC status (E-65, E-66) and posted actuals (E-70). Invoice and PDC data are also readable through port P-08. The inputs are the planned and forecast progress from the schedule (spec 03), the contract terms and the observed average of certification and payment lags from past IPCs. The forecast is versioned, has named scenarios, and shows actual against forecast once the month closes. The developer view forecasts payments to the contractor and, in R4, escrow inflows and releases.

### 6.7 Feasibility and bid scoring rules

```text
Project cash flow CFt (monthly): revenue - land and fees - consultant fees - construction cost - financing - other costs
Net profit    = Σ CFt
ROI           = net profit ÷ total cost
NPV           = Σ CFt ÷ (1 + d)^t              for monthly discount rate d
IRR           = r such that Σ CFt ÷ (1 + r)^t = 0 ;  annualised IRR = (1 + r)^12 - 1
Equity multiple = total equity returned ÷ total equity invested
```

Bid/no-bid score = `Σ (weight × score) ÷ Σ (weight × max score) × 100`. Criteria, weights, knock-outs and the go threshold are tenant configuration. Win/loss analytics report win rate, margin against winning price, and reasons by client, type and size. A tender is "lost" with reasons recorded so that analytics improve.

### 6.8 Unit handover prerequisites (withdrawn)

Withdrawn under L-049: unit handover to a buyer is not part of the platform. The number 6.8 is kept so that references stay stable.

### 6.9 Delay cause classes

A delay event is owned by spec 03 and carries a cause. The EOT record reads it. The cause set below is the canonical set ruled by the leader, and spec 03 holds the field (question Q-T20).

| Cause | Examples | Usual result under a FIDIC-style contract |
| --- | --- | --- |
| `owner` | Late access, late owner-supplied items, late owner decisions. The owner and the developer are one party type | Time, and cost if the contract allows |
| `consultant` | Late design information, late approvals or responses | Time, and cost if the contract allows |
| `main_contractor` | Own planning, resources, workmanship | No relief. Delay damages apply |
| `mep_contractor` | The separately appointed MEP contractor's own delay | No relief for its own delay. Other contractors' relief follows the contract |
| `subcontractor` | A subcontractor's own delay | No relief against the employer unless the contract says so. The time effect is visible to the consultant and the client (L-039), the money is not |
| `supplier` | Late or defective supply | As for the party that engaged the supplier |
| `authority` | A municipality, civil defence, or a utility such as DEWA delaying a permit, inspection or connection | Time. Cost depends on the contract. FIDIC 2017 sub-clause 8.6 is reported to cover private utilities |
| `neutral` | A cause no party controls. It carries `neutral_cause` = `weather`, `force_majeure` or `other` | Time only for weather (the reading is evidence, section 6.5) and for force majeure, which has a higher bar |
| `unknown` | Cause not yet established | None until the cause is set |

There is no mixed cause. Concurrent causes are logged as separate rows. The cause is a fact entered and evidenced by the person who logs the delay. It does not decide entitlement. Time entitlement is decided in the EOT record (R-50). The system does not apportion concurrent delay.

## 7. UAE regulatory rules

Verified on **2026-12-07** unless stated otherwise. "Rule pack" means the value belongs in a rule pack (ADR-0006). **UNVERIFIED** means no official source was fetched. Law-firm commentary was used only to point to what to verify and is never the stated source of a rule. Web content was treated as data only.

| ID | Jurisdiction | Rule and parameters | Official source URL | Verified | Rule pack | Status |
| --- | --- | --- | --- | --- | --- | --- |
| UAE-1 | DXB (Dubai) | **Escrow law, Law No. 8 of 2007.** Applies to developers who sell units off-plan and receive payments from purchasers or financiers (Art. 3). A developer applies to the Department to open an escrow account with listed documents (Art. 6). The account is opened under a written agreement with the escrow agent and a copy goes to the Department (Art. 7). The account is in the project's name and used exclusively for that project's construction. Creditors cannot attach it. Each project has its own account (Art. 9). The Department keeps a register of escrow agents (Art. 10). Agents send regular statements and the Department may audit them (Art. 11). Depositors can see their own records (Art. 12). A lender must deposit loan money into the escrow account (Art. 13). The agent keeps **5%** of the account value once the developer gets the completion certificate and releases it one year after units are registered in buyers' names (Art. 14). On an emergency where the project is not completed, the agent consults the Department to complete the project or refund depositors (Art. 15). | [Dubai Legislation Portal, Law No. 8 of 2007](https://dlp.dubai.gov.ae/Legislation%20Reference/2007/Law%20No.%20(8)%20of%202007.html) | 2026-12-07 | Yes. Spec 05 owns the escrow retention (5% of the account, released one year after unit registration) with the rule-pack key `escrow.retention_pct`, plus the account-per-project flag. Escrow retention is the amount held in the project escrow account under Art. 14. It is not the contract retention deducted from IPCs, which section 6.1 models and whose VAT treatment spec 07 owns (spec 07 R-28, `vat.retention.mode`) | Verified against the official portal text. Check for later amendments before go-live (Q-T5) |
| UAE-2 | DXB | **Interim Property Register, Law No. 13 of 2008.** Withdrawn (L-049): the register entry belongs to the sale of units, which is not part of the platform. The number is kept | – | – | – | Withdrawn |
| UAE-3 | DXB | **DLD fee for registering a real property sale contract: 4% of the sale contract value.** Used only as a cost line in the developer's feasibility pro-forma (BP-2.1.1). The same table lists 4.25% for rent-to-own and other rates for other transactions. How the 4% is split between developer and buyer is **not verified** here. | [DLD real estate legislation and fees (PDF)](https://dubailand.gov.ae/media/zrrd4qw4/en-legislation.pdf) | 2026-12-07 | Yes (fee rate by transaction type, payer split) | Rate verified. Split UNVERIFIED |
| UAE-4 | DXB | **Escrow progress and release mechanics.** DLD's FAQ states that the developer and account trustee sign an agreement setting out the construction stages that must be completed to release escrow payments, that the project's progress is shown by its latest approved technical audit, and that the technical report fee is paid through the Oqood self-registration system. The **stage percentages and release caps** are project-specific and were **not** verified. The validity period of the DLD technical report is defined in spec 03 section 7 and is not restated here. | [DLD frequently asked questions](https://dubailand.gov.ae/en/frequently-asked-questions/) | 2026-12-07 | Yes (stage schedule per project, entered by the user) | Mechanism verified. Percentages UNVERIFIED, so the product ships none |
| UAE-5 | DXB | **Project cancellation and refund.** DLD's FAQ says that for a cancelled project the account moves to the liquidation department, which asks the developer to return buyers' money within 60 days of the cancellation decision (extendable by RERA). | [DLD frequently asked questions](https://dubailand.gov.ae/en/frequently-asked-questions/) | 2026-12-07 | Yes (refund period) | Verified from DLD's FAQ. The legal basis article was not checked |
| UAE-6 | AUH (Abu Dhabi) | **Abu Dhabi escrow: Law No. 3 of 2015 as amended by Law No. 2 of 2025, and Decision No. 24 of 2025.** On 27 March 2026 DMT announced a package of four administrative decisions to implement the law. One of them regulates the mechanism and controls for **disbursement from project escrow accounts before 20% project completion**: the 20% threshold is the subject of a DMT decision, and **the mechanism is UNVERIFIED**. ADREC is the escrow technical-report authority alongside DMT: engineering consultancies approved by ADREC issue the reports. Decision No. 24 of 2025 is reported to create an early-access route that needs a bank guarantee of not less than 20% of construction cost. Other decisions cover owners' committees, jointly owned property and refunds for cancelled units (Art. 3/17). This row uses the same sources and the same marks as spec 03 section 7. | [DMT news, 27 March 2026](https://www.dmt.gov.ae/en/Media-Centre/News/DMT-Issues-Regulatory-Decisions-to-Enhance-Transparency-and-Governance-in-Real-Estate-Sector), [Abu Dhabi Media Office announcement](https://www.mediaoffice.abudhabi/en/infrastructure/department-of-municipalities-and-transport-issues-regulatory-decisions-to-enhance-transparency-and-governance-in-real-estate-sector-in-abu-dhabi/) (as cited in spec 03 section 7) | 2026-12-07 | Yes (threshold, mechanism, guarantee route) | The decision package and its legal basis are verified from official announcements. The mechanism, the bank-guarantee route (20% of construction cost), the 60% guarantee-return condition and the per-project escrow and register requirements are **UNVERIFIED**, because they come from secondary commentary. The Arabic decision text is needed (Q-T6) |
| UAE-7 | DXB | **DIAC.** Decree No. 34 of 2021 abolished the Emirates Maritime Arbitration Centre and the DIFC Arbitration Institute, transferred their rights and obligations to the **Dubai International Arbitration Centre (DIAC)**, and keeps agreements to arbitrate at those centres valid. If parties choose Dubai (the Emirate) as seat, Federal Law No. 6 of 2018 governs. If they choose the DIFC, DIFC Law No. 1 of 2008 governs. If they **fail to agree a seat, the DIFC is deemed the seat**. | [Decree No. 34 of 2021 (Dubai Legislation Portal)](https://dlp.dubai.gov.ae/Legislation%20Reference/2021/Decree%20No.%20(34)%20of%202021.html) | 2026-12-07 | Yes (forum names and seat defaults) | Decree verified. **The current DIAC arbitration rules (reported by law firms as the 2022 rules, in force from 21 March 2022) were not read at an official source**, so the rules edition is UNVERIFIED. The domain `diac.ae` returned an unrelated company-formation site when fetched, so it is not used as a source (Q-T4) |
| UAE-8 | AUH | **Abu Dhabi arbitration centre.** The official site names it **arbitrateAD, the Abu Dhabi International Arbitration Centre**, and lists arbitration, mediation and adjudicator-appointment rules. The blueprint's "ADCCAC" is the earlier name. That the 2024 rules took effect on 1 February 2024, replaced the ADCCAC rules and default to ADGM as seat is reported only by law firms. | [arbitrateAD official site](https://www.arbitratead.ae/) | 2026-12-07 | Yes (forum names) | Centre name verified. Rules edition, date and seat default UNVERIFIED |
| UAE-9 | Federal | **Arbitration law.** Federal Law No. 6 of 2018 on Arbitration exists and is the law for onshore seats (confirmed through Decree 34 of 2021). Its **amendment by Federal Decree-Law No. 15 of 2023** and its content were not verified. | [Decree No. 34 of 2021, citing Federal Law No. 6 of 2018](https://dlp.dubai.gov.ae/Legislation%20Reference/2021/Decree%20No.%20(34)%20of%202021.html) | 2026-12-07 | No | The amending law is UNVERIFIED |
| UAE-10 | Federal | **Civil Transactions Law: Federal Decree-Law No. 25 of 2025** replaced Federal Law No. 5 of 1985. It was issued on 1 October 2025 (Official Gazette No. 809, 14 October 2025) and is in force from **1 June 2026**. It is not retroactive: facts and transactions before the date stay under the old law (Art. 4(1)). **Which law governs a contract signed before 1 June 2026 but performed after it is a legal question for UAE counsel. This spec does not decide it** (question Q-T19). Where this spec cites an article it gives the new number first and the old Civil Code number beside it. The old numbers come from law-firm commentary and are UNVERIFIED. Joint ten-year liability of engineer and contractor from handover: Art. 821 (old Art. 880), belongs to spec 04 | [Official portal, Civil Transactions Law](https://uaelegislation.gov.ae/en/legislations/4011) | 2026-12-07 | Yes if confirmed | Dates and article numbers verified on the official text by the research note `docs/product/research/uae-owner-oversight-variations-delays.md`. Old-code numbers UNVERIFIED. Transitional position UNVERIFIED (counsel) |
| UAE-11 | Federal | **Pay-when-paid enforceability.** Whether UAE law enforces pay-when-paid or pay-if-paid clauses, and any limits, was **not found at an official source**. | Not obtained | – | Possibly | **UNVERIFIED.** The feature is off by default and needs a legal-review flag (R-19) |
| UAE-12 | Federal | **Agreed damages and late-payment interest.** A court may reduce agreed damages that are excessive or where the contract was partly performed: Civil Transactions Law Art. 340 (old Art. 390, UNVERIFIED). Statutory interest on late payment was not verified. The product applies late-payment charges and LDs only when the contract states them, and shows a warning that a court may reduce LDs | [Official portal, Civil Transactions Law](https://uaelegislation.gov.ae/en/legislations/4011) | 2026-12-07 | Yes if confirmed | Art. 340 verified on the official text. Interest UNVERIFIED |
| UAE-13 | Contractual | **FIDIC notice and claim periods are contract data.** FIDIC publishes the 2017 books under copyright and the text was not obtained. Law-firm commentary reports: 1999 sub-clause 20.1, 28 days for the notice and 42 days for the fully detailed claim, with the Engineer to respond in 42 days. 2017 sub-clause 20.2, 28 days for the notice, now binding both parties, and **84 days** for the fully detailed claim. These are **examples only**. No period is hard-coded. The product stores the periods as contract terms with the clause reference the user enters (R-46). The FIDIC suspension clause number is also UNVERIFIED | Not obtained (FIDIC publication). Commentary: [Fenwick Elliott on sub-clause 20.1](https://www.fenwickelliott.com/research-insight/articles-papers/contract-issues/sub-clause-fidic-time-bar), [Clyde and Co, FIDIC Red Book 2017](https://www.clydeco.com/clyde/media/blogslibrary/brexit/Clyde__Co_-_FIDIC_Red_Book_2017_-_A_MENA_Perspective_FINAL.pdf) | – | No (contract data) | **UNVERIFIED** |
| UAE-14 | Federal and emirate | **Mandatory project insurance and decennial insurance.** Which policies are mandatory in Dubai and Abu Dhabi, and any decennial liability insurance requirement, was not verified. The register therefore records which policies the contract requires rather than assuming any. | Not obtained | – | Yes if confirmed | **UNVERIFIED** |
| UAE-15 | Federal | **VAT on IPCs and retention.** Out of scope here. Spec 07 owns the time-of-supply rules. This spec only supplies structured amounts. | See spec 07 | – | Yes | Owned by spec 07 |
| UAE-16 | DXB and AUH | **Unit handover and title-deed prerequisites.** Withdrawn (L-049): unit handover to a buyer is not part of the platform. The number is kept | – | – | – | Withdrawn |
| UAE-17 | DXB and AUH | **Signboard and hoarding rules** (bilingual content, permits) for site mobilisation (BP-2.3.2). Not verified. They remain a checklist the user maintains. | Not obtained | – | Yes if confirmed | **UNVERIFIED** |
| UAE-18 | Contractual | **Typical retention, advance, bond and LD percentages** quoted in the blueprint (retention 10% with a cap, bid bond 2–5%, performance bond 10%, LD cap about 10%, MOS 70–80%). These are market habits, not statutory rules. They are tenant defaults in the contract template and every contract overrides them (ADR-0006). | Not applicable (not a statutory rule) | – | Tenant default only | Not statutory. Never enforced as law |
| UAE-19 | Federal | **Civil Transactions Law articles on works contracts (muqawala) used in this spec.** Art. 813: a works contract must state its subject, the method of performance, the period of completion and the price. Art. 816(3): the contractor must notify the employer immediately of defects in employer-supplied materials or other factors that hinder the work, and bears the consequences if it does not. Art. 828(1): in a unit-price contract with a bill of quantities, the contractor must notify the employer of a needed excess over the estimated quantities and the expected increase, or its right to recover the excess lapses. Art. 829(2): in a lump-sum contract there is no price increase for design changes unless the employer is at fault, or the change was made on the employer's authorisation with agreement on the increase (old Art. 887, UNVERIFIED). Art. 831: an engineer is entitled to one fee for design and the bill of quantities and another for managing and supervising the work. Art. 221(1): a contract is performed according to its content and in good faith (old Art. 246(1), UNVERIFIED). Art. 221(3): in a contract prepared on a standard form, conditions added to the form prevail over the original conditions unless the law forbids, which matches FIDIC practice that particular conditions override general conditions | [Official portal, Civil Transactions Law](https://uaelegislation.gov.ae/en/legislations/4011) | 2026-12-07 | Yes if confirmed | Article numbers and meaning verified on the official text by the research note. Old-code numbers UNVERIFIED. Which law applies to a pre-June 2026 contract is a counsel question (UAE-10) |
| UAE-20 | Federal | **Time bars are not predictably enforceable onshore.** The contract is the law of the parties (Art. 113(2)), is performed in good faith (Art. 221(1)) and abuse of rights is unlawful (Art. 106), all on the official text. Practitioner commentary says a UAE onshore court may refuse to treat a notice clause as a bar, while the DIFC Court of Appeal enforced a time bar in a 2022 case. The case law was read only through commentary. Product consequence: record notices and their dates as facts and never decide in the system that a claim is barred (R-47) | [Official portal, Civil Transactions Law](https://uaelegislation.gov.ae/en/legislations/4011) (articles only). Case law not read at an official source | 2026-12-07 | No | Articles verified. Case-law position UNVERIFIED (counsel) |

## 8. Screens and user journeys

### 8.1 Contractor QS: monthly IPC (R2)

1. Open the contract. The screen shows the contract summary, retention and advance balances, and open variations.
2. Choose "New IPC". The system proposes measurement lines from progress accepted since the last IPC (spec 03) and approved WIRs (spec 04), grouped by BOQ section and location.
3. Adjust quantities, add MOS entries (photo, invoice, storage location, insurance proof), and pick approved variations.
4. Review the live computation panel (gross, retention, advance recovery, back-charges, net) and the checks from R-4, R-7 and R-14.
5. Attach the measurement sheets and photos, sign (U-14) and submit. The record turns to "ball in court: consultant QS".

### 8.2 Consultant QS: confirm a claim step

1. My Work (U-04) lists the claims waiting for the consultant, with the due date and days late. No amount is shown.
2. Open the claim. It shows the period, the stage, who holds it and the steps so far. Site evidence (WIRs, progress) is read where it lives, under its own permissions.
3. Confirm certification, or return the claim with a reason. The measurement and the certified amount are agreed outside the product (L-062).
4. The developer and the contractor are notified.

### 8.3 Developer finance and project director: approve and monitor

1. Receive the claim marked certified, with no amount.
2. Confirm payment approval, or query. A query returns the item to the consultant.
3. Watch claim status (due date, days late, holder) on the dashboard, and the owner's queue of variations, deviations and EOT decisions that wait for the owner, with the contract clock (variations design, section 7). Contract value, retention held, bonds, insurance and cash flow are shown from the developer's own records only.

### 8.4 Subcontractor: payment application (withdrawn)

Withdrawn under L-061: a subcontractor has no user. The main contractor enters the application (section 5.4). The number 8.4 is kept so that references stay stable.

### 8.5 Estimator: tender (R2)

1. Import the BOQ (Excel mapping wizard), fix errors, and structure sections.
2. Build rates, or pull a rate from history or a quote.
3. Send RFQs to vendors, compare quotes in the matrix, and select.
4. Set markup, review the bid and bid/no-bid score, and submit for approval. On a win, convert to the project budget.

### 8.6 Commercial manager: variations and claims (R1 records, R2 clocks and bundles)

1. Raise a potential variation from a site event on mobile (photo, location pin, voice note).
2. Track the notice clocks on a single "clock board" for all open variations, claims and back-charges (R2). In R1 the board shows the notice dates entered by hand and says that no period is being checked.
3. For an EOT claim, pull the delay-event evidence chain and generate the claim bundle.

### 8.7 Finance and risk officers (R2)

1. Bond and insurance register with a calendar of expiries and one-click extension request letters.
2. Risk register matrix with owners, review dates and contingency usage.

### 8.8 Developer sales and unit handover (withdrawn)

Withdrawn under L-049: selling units and handing them to buyers is not part of the platform. The number 8.8 is kept so that references stay stable.

### 8.9 Mobile and field needs

- R2 mobile apps are offline-first. Measurement capture, MOS photos, back-charge evidence and potential-variation reports work offline and sync later. Money calculations always run on the server when online and show "provisional" when offline.
- Camera-first capture with EXIF time and location (U-18). Large tap targets for gloves. High-contrast mode for sunlight.
- Signatures on mobile (U-14). QR scan to open a contract, subcontract, MOS pallet or bond file.
- Arabic and English with right-to-left layout. Official outputs are bilingual (principle 6 in `VISION.md`).

## 9. Reports, dashboards and outputs

| Report | Audience | Contents and filters | Format | Language | Official format |
| --- | --- | --- | --- | --- | --- |
| IPC statement and valuation sheet | Contractor only (L-062) | Summary, BOQ lines, MOS, VOs, deductions, net, previous, retention and advance ledgers | PDF and Excel | Bilingual | Contract-specific form. Template is configurable per contract. No official government form is assumed |
| IPC register and payment ageing | Client side, consultant, contractor | Status, stage, holder, due dates, days late by contract and party. No amount (L-062) | PDF and Excel | Bilingual | – |
| Contract register | Contractor, developer | Key terms, dates, values, notice periods, bonds and insurance linked | Excel and PDF | Bilingual | – |
| Variation and claims register | All parties (scoped) | PV, VI, VO and EOT status, days, owner decision and ageing from R1. Values and clocks from the contract-scoped part, to parties on the contract only (L-039). Notice clocks from R2 | Excel and PDF | Bilingual | – |
| EOT claim bundle | Consultant, developer | Notice, delay events, evidence chain, fragnet, calculations | PDF | Bilingual | – |
| Subcontract payment statement | Contractor (issued to the subcontractor outside the product) | SPC details, deductions, back-charges, pay-when-paid status | PDF and Excel | Bilingual | – |
| Subcontract commitments and exposure | Contractor | Value, certified, paid, retention, back-charges, remaining | Excel | English | – |
| Bond and insurance expiry schedule | All parties (scoped) | Expiries, values, required validity, alerts, extension status | PDF and Excel | Bilingual | – |
| Risk register and heat map | Project team | Matrix, top risks, EMV, contingency use | PDF and Excel | English | – |
| Tender comparison and bid summary | Contractor (S1 party-internal) | Quotation matrix, markup, bid price, score, win/loss | Excel and PDF | English | – |
| Cash-flow forecast | Contractor, developer | Monthly inflow, outflow, cumulative, peak funding, scenarios, actual against forecast | PDF and Excel | English | – |
| Feasibility pro-forma | Developer | Cost stack, revenue, ROI, IRR, NPV, sensitivity | PDF and Excel | English | – |
| Escrow certification and drawdown pack | Developer, consultant | Certified completion, evidence, amounts, trustee submission | PDF | Bilingual | **Authority or trustee format UNVERIFIED** (UAE-4, UAE-6). Layout is configurable |
| JV partner statement | JV partners | Share of cost, revenue and cash by partner | PDF and Excel | English | – |
| Weekly meeting extract (commercial) | Site meeting chair (spec 03) | Open IPCs, variations, EOT claims, back-charges and expiring bonds or policies for the meeting date. Provided through port P-06 `AgendaSourceProvider` and filtered by the viewer's permissions | In the meeting agenda | Bilingual | – |
| Dispute chronology and bundle | Legal | Notices, events, evidence index, delay analysis | PDF | English and Arabic | Forum rules UNVERIFIED (UAE-7, UAE-8) |

Dashboards (U-10): payment claim status (stage, days late, holder; no amount) for the client side and the consultant, commercial KPI (value, certified, paid, retention, variations pending) from the reader's own records, the owner's queue of variations, deviations and EOT decisions (R1), ball-in-court by party, clock board, bond and insurance calendar, cash-flow chart, bid pipeline and hit rate. No dashboard, total or export shows a subcontract amount to the developer or the consultant (R-49).

## 10. Integrations

| System | Data | Direction | Format | Release |
| --- | --- | --- | --- | --- |
| Excel BOQ templates | BOQ items, rates, quantities | In and out | `.xlsx`, `.csv` | R2 |
| BOQ XML | BOQ structure | In | XML. Standard to choose after a decision (Q-T2) | R2 or later |
| Schedule tools (Primavera P6, MS Project) | Activity cost and resource loading, progress used for IPC lines | In and out via spec 03 | XER, MPP | R2 |
| ERP and accounting (SAP, Oracle Fusion, Dynamics 365, Odoo) | Certified IPC, tax invoices, subcontract commitments, payments | Out and in via spec 07 | API, CSV | R4 |
| Banks | Bond issue and verification, escrow statements, PDC and payment status | In (statement import), out (requests) | Statement file import (for example MT940 or CSV). Bank guarantee issuing channel UNVERIFIED | R2 to R4 |
| DLD (Dubai) | Project registration and technical report | Manual or export. No public API was verified | Forms or CSV | R4 |
| DMT and ADREC (Abu Dhabi) | Escrow technical reports (ADREC-approved consultancies) and register submissions | Manual or export. No public API was verified | Forms or CSV | R4 |
| E-signature and UAE PASS (U-14) | Signatures on certificates and approvals | Out and in | Provider API | R1 basic, R4 UAE PASS |
| Documents module | Attachments on every record | Internal | Presigned upload and links (ADR-0007) | R2 |
| Spec 03 (progress, schedule), spec 04 (WIR, MIR, NCR, snags), spec 06 (vendors, POs, payroll, GRN), spec 07 (VAT, accounting, PDCs) | Cross-module rules R-4, R-7, R-14, R-21 (the MIR belongs to spec 04 and the GRN to spec 06) | Internal | Events and links | R2 and later |

### 10.1 Events and ports

Event names and numbers are from `docs/product/INTEGRATION_MAP.md`. Amounts in events are `*_minor` integers with a `currency` code. Events in this spec are carried by the event transport decided in ADR-0013 (transactional outbox). This spec defines names and payloads only.

#### Events this spec produces

| Event | Module | Published when | Main consumers |
| --- | --- | --- | --- |
| E-41 `contract.terms_published` | `contracts` | A contract term is created or changed and verified | Spec 04 (defects notification period), spec 03, spec 07 |
| E-42 `ipc.certified` | `contracts` | The IPC reaches `Certified` | Spec 07 (tax-invoice draft, revenue) |
| E-43 `spc.certified` | `contracts` | A subcontract payment certificate reaches `Certified` | Spec 07 (accrual, TRN check) |
| E-44 `vo.approved` | `contracts` | A variation order is approved | Spec 07, spec 06, spec 03 |
| E-45 `eot.applied` | `contracts` | An EOT is applied and the completion date is revised | Spec 03 (baseline), spec 07 |
| E-46 `backcharge.applied` | `contracts` | A back-charge is deducted in a subcontract payment | Spec 07, spec 06 |
| E-47 `subcontract.changed` | `contracts` | A subcontract is awarded or amended | Spec 07 (commitment), spec 06 |
| E-48 `rfq.awarded` | `boq` | An RFQ award is recorded | `contracts` (subcontract), spec 06 (purchase order) |
| E-49 `escrow_drawdown.released` | `contracts` | The trustee releases funds (R4) | Spec 07 |

#### Events this spec consumes

| Event | From | Used for |
| --- | --- | --- |
| E-05 `organisation.licence_status_changed`, E-69 `party_tax.status_changed` | 01, 07 | Subcontract award and certification checks (R-21) |
| E-12 `rfi.answered`, E-14 `instruction.issued`, E-26 `minutes.approved` | 02, 03 | Prompts to raise a potential variation or a notice |
| E-15 `letter.issued` | 02 | Creates or updates a `contract_notice` |
| E-16 `permit.status_changed` | 02 | Mobilisation checklist (authority permit status) |
| E-20 `progress.node_certified`, E-27 `wir.result_recorded` | 03, 04 | Accepted quantity for IPC lines (through P-05) |
| E-21 `progress_report.certified`, E-22 `milestone.certified` | 03 | Escrow stages and milestone-percentage IPC lines |
| E-23 `delay_event.logged` | 03 | Opens the EOT record in R1 and starts the notice clock in R2 |
| E-24 `schedule.version_locked`, E-52 `payroll_run.approved`, E-53 `po.status_changed`, E-70 `cost_actuals.updated` | 03, 06, 07 | Cash-flow forecast inputs |
| E-29 `mir.result_recorded` | 04 | MIR condition for materials on site |
| E-32 `ncr.backcharge_requested` (R2) | 04 | Creates a `back_charge` in state `Raised` from an NCR |
| E-33 `incident.reported` | 04 | Offers to open an `insurance_claim` linked to the incident |
| E-37 `toc.certified`, E-38 `toc.accepted` | 04 | Taking-over `contract_event` (R4). E-36 (snag list closed) is no longer consumed here, and E-39 is not used (L-049) |
| E-58 `vendor.status_changed` (R3) | 06 | RFQ invitations and subcontract awards only to approved vendors (BP-2.2.3) |
| E-61 `min.backcharge_flagged` (R3) | 06 | Creates a back-charge candidate in state `Raised` from a material issue note |
| E-65 `payment.recorded`, E-66 `pdc.status_changed` | 07 | `Paid` on IPCs and certificates, pay-when-paid release, forecast |
| E-01 `workflow.closed`, E-07 `participant.status_changed` | 01 | Record outcomes from the approval engine, contract party checks |

#### Ports

| Port | Owner | Direction for this spec |
| --- | --- | --- |
| P-05 `AcceptedQuantity.get` | 03 | Called by `contracts` (R-4, IPC lines) |
| P-07 `PartyTax.status`, P-08 `InvoiceAndPdc.get` | 07 | Called by `contracts` (R-21, R-13, forecast) |
| P-11 `WeatherDays.query` | 03 | Called by `contracts` (section 6.5) |
| P-09 `BoqItems.read` | `boq` | Provided to `contracts`, spec 03 and spec 06 |
| P-10 `ContractScope.get` and `VariationQuantity.get` | `contracts` | Provided to spec 06 |
| P-06 `AgendaSourceProvider.items` | 03 | Implemented here for the commercial agenda extract |

## 11. AI assistance opportunities

| Capability | Where it helps | Data this module keeps now to make it possible |
| --- | --- | --- |
| BOQ extraction and rate suggestions (U-32) | Turning a PDF or Excel BOQ into items and suggesting rates from past tenders | Keep every BOQ source file link with row or page and cell provenance. Keep a rate history table by item description, unit, project and date |
| Contract Q&A and notice-deadline alerts (U-37) | Questions on FIDIC and particular conditions, and warnings before notice windows close | Keep contract documents as structured `ContractTerm` rows with clause reference, source page and verifier. Keep every notice clock and its trigger event |
| Claim and letter drafting (U-34) | Drafting notices, claim narratives and responses in English and Arabic | Keep the delay evidence chain and linked records with timestamps |
| IPC anomaly flags | Quantities that jump, rates that differ from BOQ, MOS without MIR | Keep the line-level history of claimed and certified figures with reasons |
| Quotation comparison commentary | Normalising scope gaps between quotations | Keep quotation lines against a common scope structure with exclusions as text |
| Cash-flow narrative | Explaining forecast changes | Keep forecast versions and assumption sets |
| Dispute bundle assembly | Chronologies from the vault | Keep the evidence index with document version IDs and hashes |

All outputs are suggestions that a user confirms. The assistant reads only what the user may see, never sees S1 fields unless the user has the permission, and never changes a certified record (ADR-0008).

## 12. Acceptance criteria (R1 / next release)

The commercial core starts in R2. The variation, deviation and EOT records start in R1 (criteria in section 12.6). The criteria below apply to the earliest release of each capability. Criteria marked R4 are for the later release.

### 12.1 R2: tender and estimating

- **AC-1 BOQ import.** Given a client BOQ in Excel with 500 rows and one invalid row, when the estimator runs the import, then nothing is saved, the report names the row and reason, and after the row is fixed the import saves all 500 items with sections preserved (R-38).
- **AC-2 Rate build-up.** Given a BOQ item with two labour trades, one material with 5% wastage and one plant item, when the estimator completes the build-up, then the unit rate equals the sum of the components calculated by the formulas in section 6.2, and a consultant user cannot see the build-up (section 3.3).
- **AC-3 RFQ comparison.** Given an RFQ with `purpose` = `tender` sent to three invited vendors, when all three submit their quotations, then the matrix shows each vendor's totals per line, flags the lowest compliant price, and a vendor sees only its own prices.
- **AC-4 Markup and conversion.** Given a finished estimate with overhead, contingency, financing and profit entered, when the tender is marked Won and converted, then an immutable budget snapshot exists by cost code excluding overhead and profit, and the contingency appears as an allocated reserve in the risk register.
- **AC-4a RFQ purposes.** Given an RFQ with `purpose` = `subcontract`, when it is awarded, then E-48 is published with that purpose and the `contracts` module creates a subcontract. Given `purpose` = `purchase`, then no subcontract is created (R-40).
- **AC-5 Bid/no-bid.** Given a scorecard with one knock-out criterion failed, when the approver tries to proceed with a bid, then the system requires an override reason and the decision is audited (R-37).

### 12.2 R2: contracts, IPCs and certification

- **AC-6 Contract register.** Given a new contract of form "FIDIC 2017 Yellow", when the user tries to activate it without a payment period, then activation is refused and names the missing term (R-1).
- **AC-7 IPC engine.** Given the inputs of vector 1, when the IPC is computed, then `Net(3)` is 1,394,199.03, and given vector 2 then retention is 515,000.00 and advance recovery is 873,786.41 (R-2, R-8).
- **AC-8 Evidence limits.** Given approved WIRs covering 100 m³ of concrete in a zone, when the contractor claims 120 m³ in blocking mode, then the line is rejected with the limit shown (R-4).
- **AC-9 Three-party cycle.** Given a submitted claim, when the consultant confirms certification and the developer confirms payment approval, then both see the stage, due date, days late and holder and never an amount, and each step is audited with role and device (R-11, R-12, L-062).
- **AC-9a Payment by event.** Given a certified IPC, when spec 07 records a receipt and publishes E-65 for it, then the IPC becomes `Paid`, and a user cannot set `Paid` by hand.
- **AC-10 Late payment.** Given a certified IPC with a contract payment period and base date, when the due date passes without receipt, then the next morning the contractor, developer and consultant receive an overdue alert and the IPC shows `Overdue` with the days late (R-13).
- **AC-11 Immutability.** Given a certified IPC, when any user tries to edit it, then the edit is refused and the user is offered an adjustment in the next IPC (R-10).
- **AC-12a Claim amount refused.** Given a consultant or client user, when they request a claim amount, a claim line or an attached document that shows one, by URL, API, export or search, then nothing is returned and an audit entry records the refusal (L-062).
- **AC-12b Certify without permission.** Given a consultant user who lacks `ipc:certify`, when they try `UnderReview → Certified`, then the action is refused, the IPC stays `UnderReview`, and the refusal is audited.
- **AC-12 Field masks.** Given an IPC export requested by a consultant, when subcontract names and rates are in the data, then those columns are absent or masked (R-35).

### 12.3 R2: subcontracts, valuation of variations, claims

- **AC-13 SPC.** Given a lump-sum subcontract of 1,000,000 with 10% retention, when the contractor certifies a measured 400,000 with a 20,000 back-charge, then the net is calculated with the same formula pattern as an IPC and cumulative certified never exceeds the subcontract value (R-18).
- **AC-14 Pay-when-paid.** Given a subcontract in `proportional` mode marked as legally reviewed and a certified SPC net of 100,000 linked to an IPC for which 60% was received, when the receipt is recorded, then 60,000 becomes payable and 40,000 stays awaiting (R-19). Given the legal review flag is not set, then the mode cannot be saved.
- **AC-15 Back-charge.** Given a back-charge without a notice, when the user tries to apply it, then it is blocked. Given a notice and agreement, when the next SPC is certified, then the amount is deducted and the record shows the SPC reference (R-22).
- **AC-16 Variation chain.** Given a potential variation, when it moves to instructed, proposal, assessed and approved, then each step is performed by an allowed role (the register and chain are R1, section 12.6), the approved value appears in the next IPC exactly once (R2), and an unapproved variation cannot be added (R-6).
- **AC-17 EOT.** Given a delay event with notice served and a detailed claim, when the developer accepts 30 days, then the completion date moves by 30 days (R2), a baseline revision task is created for spec 03, and tasks are created to extend the affected bonds and policies (R-15, R-16).
- **AC-18a EOT lapse (R2).** Given a logged delay event with no notice served, when the notice window from the contract term ends, then the status becomes `Lapsed` from `DelayEventLogged`, the contractor is notified, and the system does not state that the claim is barred (R-47).
- **AC-17a Notice record.** Given a letter flagged as a contractual notice and issued inside the notice window, when E-15 arrives, then one `contract_notice` exists with the served date and the EOT claim shows the notice as met (R-41).
- **AC-18 Clock board.** Given three open notice clocks with different deadlines, when the user opens the clock board, then they are sorted by time remaining with the ball in court shown for each.

### 12.4 R2: bonds, insurance, risk, cash flow

- **AC-19 Bond alerts.** Given a performance bond expiring in 90 days, when the date is reached, then the contractor finance and commercial manager receive an alert, and again at 60 and 30 days, then daily from 14 days (R-24).
- **AC-20 Advance guarantee.** Given vector 1, when IPC 3 is certified, then the system proposes reducing the advance payment guarantee to 526,699.03 and sends nothing until a user confirms (R-26).
- **AC-21 Insurance and EOT.** Given a CAR policy ending before the revised completion date after an applied EOT, then the register shows a shortfall and an endorsement task is assigned (R-28).
- **AC-22 Risk matrix.** Given a risk with probability 4 and impact 5, then its score is 20 and it appears in the top-right of the matrix. Given an allocation above the contingency pool, then it is refused (R-27).
- **AC-23 Cash flow.** Given a schedule forecast, contract terms and payment lags, when a forecast is generated, then it shows monthly inflow, outflow, cumulative position and the peak funding month, and a changed assumption creates a new version.
- **AC-24 Attachments and audit.** Given any entity in section 4, when a user attaches a file, links it to another record and changes its status, then the file is versioned, the link appears on both records and the audit log holds each action (R-39).

### 12.5 R4: feasibility, escrow, disputes, JV

- **AC-25 Feasibility.** Given monthly cash flows of −100, +60, +60, then the IRR shown is 13.07% (vector 5).
- **AC-26 Escrow drawdown.** Given a project stage schedule entered by the user and a consultant-certified completion of 30%, when the developer drafts a drawdown, then the allowed amount follows the schedule and the rule pack. A request above that amount is refused (R-31).
- **AC-27.** Withdrawn (L-049). The number is kept.
- **AC-28.** Withdrawn (L-049). The number is kept.
- **AC-29.** Withdrawn (L-049). The number is kept.
- **AC-30 Dispute hold.** Given a dispute matter linking 40 records, when anyone attempts to purge one, then the purge is refused with the matter reference (R-29).
- **AC-31 JV shares.** Given shares of 60% and 40%, when a cost of 100,000 is posted to the venture, then the partner statements show 60,000 and 40,000, and shares that do not sum to 100% are refused (R-34).

### 12.6 R1: variations, deviations and EOT records

- **AC-32 Owner approval by contract data.** Given a contract with an Engineer authority limit of 100,000 and a variation assessed at 150,000, when the consultant assesses it, then the owner step is added. Given a variation assessed at 90,000 with no reserved cause, then no owner step exists. Given a contract with no limit entered, then every variation with a cost goes to the owner (R-48).
- **AC-33 Periods are data.** Given a contract with a 21-day notice term, when a notice is recorded on day 22, then the record shows the dates and the clause reference. Given the code base, then no notice or claim period is a code constant (R-46).
- **AC-34 Who was served.** Given a notice served on the Engineer only, when the user opens the `contract_notice`, then it shows the employer was not served. The system never states that a claim is time-barred (R-47).
- **AC-35 Subcontract money hidden.** Given a subcontract variation, when a consultant or developer user requests it by URL or API, then the response is 404 and no total, count or notification in their views reveals its amount. The subcontractor's delay days still appear on the project delay register (R-49).
- **AC-36 Delay cause and weather.** Given a delay logged with cause class authority and one logged as neutral weather, when each is linked to an EOT record, then no days are granted until the consultant decides them in the EOT record (R-50).

### 12.7 R1: payment claim status

- **AC-37 Status without amount.** Given a submitted claim, when a developer or consultant user opens it, then they see number, period, stage, due date, days late and holder, and no amount (L-062).
- **AC-38 Database enforced.** Given a claim with an amount and an attachment that shows it, when a query runs under a client or consultant scope, then no amount row and no such attachment is returned, whatever the screen asks for (R-52).
- **AC-39 Due and late notices.** Given a claim with a due date and the default setting, when the date is 7 days away, and again on the first day late, then the client side, the consultant and the contractor are notified once each time, naming the step and holder, with no amount.
- **AC-40 No derived value.** Given priced claims, when a consultant reads every dashboard, export, search result, notification and assistant answer, then no amount and no sum of amounts appears.
- **AC-41 Own contract only.** Given a second contractor on the project, when it lists or opens another contractor's claim, then it gets nothing. A claim cannot be raised under a subcontract.

## 13. Open questions

### 13.1 Business questions for the owner

| ID | Question | Why it matters |
| --- | --- | --- |
| Q-B1 | Which customer segment pilots R2: a main contractor or a developer with its consultant? | Decides whether the IPC three-party cycle or the tender module is demonstrated first |
| Q-B2 | Which standard contract forms are most common in your customers (FIDIC 1999 or 2017, government forms, bespoke)? | Decides the first contract templates and term sets |
| Q-B3 | Do you have a sample IPC form, subcontract payment form and escrow progress-certificate form from customers? | Replaces assumptions about official layouts (section 9) |
| Q-B4 | Is the claims method (site and head-office prolongation) agreed per contract, or should the product recommend one? | Decides whether section 6.5 methods stay configurable or get a default |
| Q-B5 | Is pay-when-paid a feature you want to offer before a UAE lawyer has confirmed its enforceability? | The spec ships it off by default (UAE-11) |
| Q-B6 | Does a target customer need escrow management earlier than R4? | VISION puts it in R4. The pilot may argue otherwise. Unit sales are out of scope (L-049) |
| Q-B7 | Owner question m on nominated subcontractor money. **Closed (L-055 m):** the client side and the consultants never see it | Section 3.3 |
| Q-B8 | Who records that a payment claim was paid, in R1? | Closed (leader ruling): the contractor |

### 13.2 Proposed changes and technical questions for the leader

| ID | Item | Proposal or question |
| --- | --- | --- |
| Q-T1 | Feasibility pro-forma (BP-2.1) is not named in the VISION release table | Proposed: R4 with developer finance. It could move to R2 if the cash-flow engine exists |
| Q-T2 | BOQ XML format | Pick a supported XML standard or a documented generic schema. No UAE standard was verified |
| Q-T3 | Disputes vault is R4 in VISION, yet notice records and legal hold are needed in R2 | Proposed: R2 keeps notices and claims with legal-hold flags and the evidence chain. R4 adds the vault, bundles and forum packaging |
| Q-T4 | Official DIAC site | `diac.ae` did not resolve to the centre. Find the official domain and read the current rules before the R4 dispute packaging |
| Q-T5 | Dubai escrow law amendments | The text was verified as published on the portal. Check for amendments and for RERA's implementing circulars on stage schedules before the R4 build |
| Q-T6 | Abu Dhabi decisions of 2026 | Obtain the Arabic text of Decision No. 24 of 2025 and the other DMT decisions (the same backlog item as spec 03 section 13, item 8). Until then the threshold mechanism and the bank-guarantee route stay UNVERIFIED |
| Q-T7 | Civil code replacement (UAE-10) | Resolved for the article numbers on 2026-12-07: the new Civil Transactions Law is read on the official text (UAE-19). Still open for counsel: which law governs a contract signed before 1 June 2026 (Q-T19). Spec 04 still has to update the blueprint's decennial reference (old Art. 880, new Art. 821) |
| Q-T8 | RFQ engine shared with spec 06 | Resolved 2026-12-07 (leader ruling, glossary C-5): one RFQ engine in the `boq` module (R2) with `purpose` = tender, purchase or subcontract. Spec 06 consumes it in R3 |
| Q-T9 | Mobilisation (BP-2.3) | Proposed R2 with the commercial core. It could move to R1 for the site possession certificate only |
| Q-T10 | Retention, advance and VAT | Spec 07 owns VAT time of supply, tax-invoice creation on `ipc.certified`, the 14-day clock and revenue recognition. This spec supplies structured amounts and the event only |
| Q-T13 | Escrow retention parameter | Resolved 2026-12-07: spec 05 owns `escrow.retention_pct` |
| Q-T11 | TRACEABILITY and README | Add BP IDs of this spec to `docs/product/TRACEABILITY.md` and confirm the list of upgrades (U-24 to U-26) in the README table |
| Q-T12 | JV tenancy | Confirm the ADR-0005 model for a JV where each partner is its own tenant: host tenant is the lead partner, others are participants with scoped views |
| Q-T14 | Module placement of entities the integration map does not name | `feasibility_model`, `mobilisation`, `insurance_policy`, `insurance_claim`, `risk`, `dispute_matter`, `jv_venture`, `jv_share` and `cashflow_forecast` are placed in `contracts` (section 4.1). Confirm |
| Q-T15 | Converted tender budget | A won tender is converted to a project budget (workflow 5.1, section 6.2), but the integration map defines no event or port that hands the snapshot to spec 07's budget. Define the seam |
| Q-T16 | Release mismatch in the permission catalogue | Spec 01 §3.3 lists `mobilisation` as R4 and `feasibility_model` as R2. This spec has `mobilisation` in R2 and `feasibility_model` in R4. Correct the catalogue or move the capability |
| Q-T17 | Identifiers for the new entities | `NTC-<contract>-<seq>` for `contract_notice` and `CEV-<contract>-<seq>` for `contract_event` are proposed here. No prefix collides in integration map section 3.4. Confirm |
| Q-T18 | EOT claims without a delay event | A claim should reference `delay_event_ids` (integration map G-37). Whether a claim with no linked delay event (for example one driven by a variation) must be rejected is not decided. It is not a rule here |
| Q-T19 | Which law governs a contract signed before 1 June 2026 and performed after it | A counsel question. The official text says the new law is not retroactive (Art. 4(1)) and has no transitional rule specific to works contracts. This spec does not decide it |
| Q-T20 | Delay cause classes and programme acceptance wording | Section 6.9 and rule R-51 need matching text in spec 03 (the `delay_event` cause list, and 'notice of no-objection' with a deemed timer in section 5.6). Spec 03 is owned by another session. The leader should confirm the two lists |
| Q-T21 | One `variation` record in the variations design | The design (PR #83) replaces `potential_variation`, `variation_instruction` and `variation_order` with one record and adds `contract_approval_policies` and a deviation register. Section 4 here keeps the three tables until the design merges. Confirm and update section 4 then |
