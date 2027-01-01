# Slice plan of the later releases

What releases 2 to 5 consist of, cut into pieces one worker can build. Written on 1 January 2027, when the audit of the plan (L-100) found that only release 1 was cut into slices.

**How sure this is.** The content comes from `VISION.md`, `UPGRADES.md`, `docs/ROADMAP.md` and the ledger. Sizes and needs are estimates. Before the first slice of a part is given to a worker, its design is written and its row here is made exact. A slice of size L may be cut further.

**What "Design" means:** the design document that exists in `docs/design`. "None" means that it has to be written first. The specifications in `docs/product/modules` say what a part does, not how it is built.

**Rules that hold for all of it:**

- After handover nothing is built in the master (L-042, L-049): no defects period, final account or last retention. Where an older document names them, the ledger wins.
- Rules on pay, wage files, VAT and corporate tax need a professional review before they go live (ADR-0006).
- The client and the consultants never see the money of subcontractors, and of a payment claim only its status (L-062).
- The two brochures show all of this as working (L-094, L-096): a part is sold only once it is built.

## R2: plan, measure, get paid

| Slice: content | Size | Needs | Design |
| --- | --- | --- | --- |
| Programme model: activities, links, calendars, critical path (U-114) | L | M04 | none |
| Programme editor and bars | L | model | none |
| P6/MSP import and export | L | model | none |
| Baselines, 2/4/6-week look-ahead, weekly plan (U-54) | M | model | none |
| Resource and cost loading, EVM, financial S-curve | L | model, BOQ, cost | none |
| BOQ import, structure, review chain (U-48b) | L | M02 | none |
| Measuring on drawings (U-115) | M | BOQ, viewer | none |
| Rate analysis, RFQ, markup, bid/no-bid (U-25) | L | BOQ, M14 | `tender.md` covers tender only |
| Contracts: terms, dates, notices, site handover, temporary facilities | M | contract header | `contracts-minimal.md`, partial |
| IPCs and certification cycle | L | BOQ, contracts, claims | `payment-claim-tracker.md`, partial |
| Variation and EOT valuation, delay evidence (U-23), LD meter (U-91) | L | M13, IPC | `variations-and-deviations.md`, partial |
| Subcontracts, their certificates, back-charges | L | IPC, NCR costs | none |
| Bonds, insurance, adequacy check (U-95) | M | contracts, expiry sweep | none |
| Risk register | S | none | none |
| Cost codes, budget, committed cost, cost to complete | L | BOQ, subcontracts | none |
| VAT invoices, TRN, e-invoice fields | L | IPC, rule pack | none |
| PDC, currencies, cash flow (U-24), journal export | M | IPC | none |
| Offline web drafts (U-57), then sync ADR | M | M06 | `offline-drafts.md`, partial |
| Phone app shell and offline sync | L | ADR | none |
| Push, WhatsApp; worker languages, translation (U-11, U-58) | M | notifications | none |
| Public API, webhooks; import kit (U-13, U-12) | L | auth | none |
| Plant and lifting: register, certificates, hire facts, lift plans, weather holds (U-75 to U-78) | L | M08 PTW | plant design S1 to S6 |
| Competency-aware permits (U-21) | S | M08, M11 | none |
| Testing and commissioning by system (U-107) | L | forms, M12 | none |
| Factory tests, design-stage approvals, coordination, mock-ups (U-109 to U-112) | L | M02, M07 | none |
| Site instruction log, email-in, lab booking, handover collection (U-50, U-59, U-55, U-56) | L | DC-7, M15 | none |
| Order-by planner, ready-to-mobilise gate (U-74, U-72) | M | programme, M11 | none |
| Logistics booking, photo/360/drone timeline, drawing overlay (U-19, U-20) | L | viewer | none |
| Ramadan/summer planner, broadcast, muster (U-79, U-85) | M | calendar, M10 | none |
| Incident classes, cube QR, photo sampling, safety heat map, manpower alert (U-87, U-88, U-97 to U-99) | M | M07, M08 | none |

## R3: resources and supply chain

| Slice: content | Size | Needs | Design |
| --- | --- | --- | --- |
| Worker master, certifications, expiry alerts | M | M11 | `staff-and-company-documents.md`, partial |
| Time allocation, productivity | M | attendance, WBS | `06-site-attendance.md`, partial |
| Overtime, leave, gratuity | L | reviewed rule pack | none |
| Payroll and WPS file; late-wage monitor (U-84) | L | previous row | none |
| Vendor prequalification, scorecards, price index (U-27, U-89) | M | M07 | none |
| Requisition, RFQ, purchase orders | L | BOQ, approvals | none |
| Trade finance, shipments, landed cost | L | PO | none |
| Goods receipt, 3-way match, delivery-note OCR (U-90) | L | PO, MIR | `deliveries-and-site-stock.md`, partial |
| Issues, transfers, wastage | M | receipts | none |
| Concrete pours | M | ITP | none |
| Plant log, maintenance, hire order, charges, reconciliation, anomalies (U-92) | L | R2 plant | plant design S7 to S9 |
| Camps, transport, accommodation register (U-80) | M | workers | none |
| Emiratisation, quotas, compliance score, early-warning radar (U-81 to U-83, U-93) | M | workforce | none |
| Lessons library (U-30) | S | search | none |
| IFC viewer, record links, clashes | L | licence decision | none |

## R4: finance, compliance, handover

| Slice: content | Size | Needs | Design |
| --- | --- | --- | --- |
| General ledger, payables, receivables, bank | L | R2, R3 cost | none |
| IFRS 15 and work in progress | L | ledger, IPC | none |
| VAT return, reverse charge, corporate tax, transfer pricing | L | ledger, tax review | none |
| FX revaluation, JV shares (U-26), feasibility/ROI, consultant fees (U-94) | L | ledger | none |
| Bill reading (U-117) | M | payables | none |
| ERP connectors | L | public API | none |
| Sustainability credits, waste, environmental logs, carbon (U-29) | L | forms, deliveries | none |
| IoT and telematics (U-22) | L | ingest API | none |
| Commissioning remainder, COBie, O&M, warranties (U-28) | L | R2 testing, M15 | `handover-and-taking-over.md`, partial |
| Disputes vault; UAE PASS | M | audit, signatures | none (UAE PASS research only) |

## R5: AI

| Slice: content | Size | Needs | Design |
| --- | --- | --- | --- |
| Evaluation sets, opt-in, residency gate | M | M19, M20 | `ai-review-hints.md`, partial |
| Drawing reading and revision comparison (U-31) | L | OCR | `title-block-reading.md`, partial |
| BOQ extraction and rate suggestions (U-32) | L | R2 BOQ | none |
| Submittal check against the specification (U-33); the reader itself (U-113) is M23-9 in release 1 | L | M23 | `specified-against-submitted.md`, partial |
| Bilingual drafting (U-34) | M | DC-7, M06 | none |
| Deeper data questions (U-35) | M | M19 | `project-assistant.md`, partial |
| Photo progress and hazards (U-36) | L | evidence photos | none |
| Contract questions, notice alerts (U-37) | L | notices register | none |
| Daily-report patterns (U-116) | M | M06 | none |

## Integrations

Phase 11, no design yet: two-way P6 (L, R2 import), gate and biometric adapters (L, attendance), BI connector (M, public API), BIM clashes and telematics (covered above).
