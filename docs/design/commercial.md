# Commercial: contracts and the money of a project (release 2)

- **Implements:** the R2 rows of `docs/product/later-releases-plan.md` on contracts, certificates,
  subcontracts, bonds and insurance, risk, cost codes and budget; spec 05 (BP-11, BP-14), U-95.
- **Rules it follows:** RULINGS sections 2, 8 and 14; L-039, L-042, L-049, L-055, L-061, L-062, L-086, L-090.
- **Builds on:** the contract register (`contracts-minimal.md`) and the claim tracker
  (`payment-claim-tracker.md`). Neither changes its walls.
- **Not in this design:** bill of quantities, variation and EOT valuation, insurance claim log, dispute
  matters, cash flow, VAT, the delay-damages exposure meter (U-91), final account, retention release and bond return after handover.

## 1. The walls

1. A payment claim shows the client side and the consultants its status only. No figure derived from a
   claim amount (claimed, certified, advance recovered, retention held, a reduced guarantee) is ever
   written to a row that another company reads (L-062).
2. Only the main contractor sees the money of a subcontract (L-055). A subcontractor has no login
   (L-061).
3. No company sees another company's internal finances: cost codes, budget, committed cost, forecast,
   risk cost (L-061, L-090).
4. An amount, a percentage of a value, a premium, a limit, a bank or policy number are money. Dates,
   periods, status and expiry are not.

Money and non-money never share a table, so a query, an export, an error or a count about status
cannot carry an amount. Money is whole fils (`bigint`, 0 to 9,000,000,000,000,000) with a currency.
Audit entries of money hold ids only, never a value or a hash of one. Errors name a field, never a
value. Free text on shared rows passes `MoneyGuard`.

## 2. Tables and who reads them

"Parties" means the companies on that contract in the register (`con_contract_party`): employer,
contractor, engineer, PMC, PQS, administrator. "Money side" means its employer and contractor
(`con_money_side`). For a subcontract both are the main contractor and the record-only subcontractor,
so only the main contractor reads it, and the client and consultants get 404.

| Table | Class | Holds | Reads it |
| --- | --- | --- | --- |
| `risk` | GRT `risk` | title, description, category, probability, impact, status, mitigation, owner seat | the owning company, and companies it shares the risk with |
| `risk_cost` | PRV, owner | cost impact, contingency held | the owning company only |
| `bond` | CON | kind, issuer name, issue date, expiry, required until, status | parties |
| `bond_value` | CON, money | value, bond number | money side |
| `insurance_policy` | CON | class, insurer name, period, insured parties, status | parties |
| `insurance_value` | CON, money | policy number, limit, deductible, premium | money side |
| `expiry_notice` | CON | which warning was sent for which expiry | parties |
| `contract_term` | CON, insert-only | a time or text term: key, value, effective date, clause | parties |
| `contract_money_term` | CON, money, insert-only | an amount or percentage term | money side |
| `contract_notice` | CON | kind, clause, served date, served on, reply due date, status | parties |
| `contract_event` | CON, insert-only | kind (site possession, commencement, taking-over), date | parties |
| `mobilisation_item` | CON | temporary facility or permit to start, first due date, due date, done date | parties |
| `cost_code`, `budget_line`, `cost_forecast` | PRV, owner | code tree, budget, forecast to complete | the owning company only |
| `commitment_allocation` | PRV, owner | share of a contract value on a cost code, for a contract the company employs | the owning company only |
| `subcontract_term`, `back_charge` | CON, money | versions of scope, pricing, pay-when-paid and the response window; cause, evidence, basis and amount of a charge | money side of the subcontract, which is the main contractor: a subcontractor has no login. Retention and advance rates are the contract's own terms (C-3) and are not held twice |
| `payment_certificate`, `_line` | PRV, owner | the computation behind a claim | the contractor that raised it |
| `subcontract_certificate`, `_line` | CON, money | the certificate of a subcontract | money side |

Consequences of these rows, each with its test:

- The client's own cost consultant reads bonds, policies and terms without any amount, and no budget
  or forecast.
- A consultant that is not on the contract in the register reads none of its bonds or notices.
- A subcontractor delay stays visible to all (it is a blocker or a delay event, not a row here); a
  back-charge is never visible outside the main contractor.
- A spec 05 "reduce the advance guarantee" proposal is computed on request for the contractor only
  and is never stored on `bond`.
- The developer and the consultants certify a claim step only (the tracker). They never read
  `payment_certificate`.

## 3. Permissions and modules

All from the catalogue of spec 01: `risk:*`, `bond:*`, `insurance_policy:*`, `contract_notice:*`,
`contract_event:*`, `budget:*`, `subcontract:*`, `back_charge:*`,
`mobilisation:*`, `subcontract_payment:*`, `ipc:*`. A permission opens an action; the
company's place on the contract or ownership of the record is checked as well. A view permission
never writes.

- Bond and insurance money also needs `contract:view_value`, or the right to keep that kind of
  record (`bond:edit`, `insurance_policy:edit`), and a company on the money side: the route asks the
  database, which refuses everybody else.
- Developer finance holds `budget:view` but no role of the developer holds `budget:edit`. Slice C-5
  adds it to spec 01 and regenerates the catalogue.
- Switchable product modules: `risk`, `securities` (bonds and insurance), `commercial-terms` (terms,
  notices, events, mobilisation; requires `contracts`), `budget`, `subcontracts`, `certificates`.

## 4. Behaviour

- **Risk.** Score = probability × impact, 1 to 25, computed, never stored. States `open`, `closed`.
  A risk is private until its company shares it with named project companies; sharing shows the row
  and never its cost. Only the owning company changes it. The contingency pool check of R-27 waits
  for tender markup and is not built.
- **Bonds and insurance.** A record of facts, kept by the contracting parties: `active`, then
  `released`, `called` or `cancelled`. An extension is a new expiry with its date and reason, kept as
  history. Warnings at 90, 60 and 30 days and daily from 14 days before expiry (R-24), sent once
  each by an hourly job like the claim reminder. A warning shows on the record, to who may open it,
  and is published as an event with ids only. A notification in the bell waits for a consumer that
  acts as a party of the contract (ADR-0005 R9): the planner may not read a CON record. It goes only
  to people who may view that record, so the slice that builds it also gives the Commercial manager
  `bond:view` in spec 01, who today would be warned of a bond they cannot open. No bond is returned
  because of handover, and none is tracked past it (L-049).
- **Short cover.** A policy or bond is marked `short` when it ends before the contract's current
  completion date plus any further period the contract requires (R-28, R-15), computed when read.
  That period is the term `defects_notification_period_days` of C-3; a contract without the term
  adds nothing (R-46). A bond's own required-until date, when set, is used instead.
- **Terms.** A closed list of keys in `@pm/contracts`, each marked money or not; the database checks
  that a key sits in its own table. No period has a default (R-46). A correction is a new row.
- **Notices.** The reply due date is served date plus the named period term, moved to a working day.
  The product records dates as facts and never says a claim is barred (R-47).
- **Budget.** Each company's own. Committed = its allocations of the values of every contract on whose
  money side it is the employer: a developer's main and consultancy contracts as much as a main
  contractor's subcontracts. Cost to complete
  = forecast minus committed, shown for its own rows only.
- **Back-charge.** Raised, notified, agreed or disputed, applied (R-22: evidence, costed basis and
  notice before applied). The subcontractor's answer is recorded by the main contractor.
- **Certificates.** Need the bill of quantities (`bill-of-quantities.md`, not yet on main:
  branch `claude/p5-boq-design`). The formulas and golden
  vectors of spec 05 section 6 run in a pure package. Claim lines and amounts stay private (L-062).

Files on these records (bond scan, policy) take the reading right of their money row. No file is
attached until the attachment service can bind one to a CON record; until then the slices take none.

## 5. Threats

| Threat | Guard |
| --- | --- |
| A consultant reads a bond value through a list, error, notice or audit | Sibling money table with `con_money_side`; one test per party on every route |
| An expiry warning or count reveals an amount | Warnings carry ids and dates only |
| A subcontract bond or charge shows to the client | Party policy of the subcontract; 404 test as client, consultant and another contractor |
| A shared risk leaks its cost | Cost in a PRV table; sharing grants the header only |
| Certificate data reaches an approval route | No approval tier reads an amount (RULINGS 14) |

## 6. Slices

Each is one branch from main and one pull request with migration draft, API, screens in English and
Arabic, demo data, a browser test, and one test through a real session for every party.

| Order | Slice | Branch | Needs | Done when |
| --- | --- | --- | --- | --- |
| C-1 | Risk register | `claude/p5-commercial-risk` | nothing | Each party keeps its risks, shares one, and no other company sees a cost |
| C-2 | Bonds and insurance | `claude/p5-commercial-bonds` | register | The contractor records a bond and a policy; the consultant sees expiry and no amount; a warning shows on the record at 30 days |
| C-3 | Terms, dates and notices, events | `claude/p5-commercial-terms` | register | A notice period term drives a due date; a consultant reads no money term |
| C-4 | Mobilisation checklist | `claude/p5-commercial-mobilisation` | C-3 | Site possession and temporary facilities are recorded and late ones show |
| C-5 | Cost codes and budget | `claude/p5-commercial-budget` | register | Each company keeps its budget and committed cost; the other parties get 404 |
| C-6 | Subcontracts and back-charges | `claude/p5-commercial-subcontracts` | register | Only the main contractor reads terms and charges; client and consultant get 404 or 403, never the row. Applying a charge and deemed acceptance come with C-7 |
| C-7 | Payment and subcontract certificates | `claude/p5-commercial-certificates` | BOQ, C-3, C-6 | Vectors 1 to 4 pass; no amount reaches another party |
