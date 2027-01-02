# Bill of quantities (release 2)

- **Implements:** U-48b, U-115, spec 05 (BP-2.2.1, BP-2.2.2), L-062, L-086, L-090, L-091.
- **Rules it follows:** RULINGS section 2 (table classes, R7, R9), section 4, section 14.
- **Not in this design:** RFQ and quotations, markup and bid/no-bid, IPC lines, valuation of
  variations, cost codes. They build on the tables below.

## 1. What it does

A company keeps a bill of quantities on a project, fills it from an Excel or CSV file, sends a
revision of it through review, measures quantities on drawings into it, and builds up its rates.

## 2. Money walls

Quantities and prices never share a table. A query, an export or an error about quantities cannot
carry a price, because no price is in reach of it.

| Table | Class | Holds | Reads it |
| --- | --- | --- | --- |
| `boq_bill` | GRT | title, owner company, contract (the WSH header id) | its own company; after a submit, companies granted the bill |
| `boq_revision`, `boq_section`, `boq_item` | GRT child | item number, description, unit, quantity, kind | as the bill |
| `boq_item_price` | PRV, owner | `currency` and either `rate_minor` or `lump_sum_minor`, of the working revision | the owner company only |
| `boq_agreed_price` | CON, money side | the prices of a submitted revision, insert-only, same columns | the employer and the contractor of the contract |
| `boq_review_comment` | GRT child | comment, answer, closure; no amounts | as the bill |
| `boq_review_price_comment` | CON, money side | a comment of the employer on a price | the employer and the contractor of the contract |
| `drawing_scale`, `boq_measurement` | PRV, owner | calibration, points, result | the measuring company |
| `boq_rate_build_up`, `boq_rate_component` | PRV, owner | `currency`, components and their unit costs in `*_minor` | the owner company only |

- **Money is whole minor units** (`bigint` named `*_minor`, checked between 0 and
  9,000,000,000,000,000) with a `currency` code beside it (glossary C-33). The currency stands on
  the price rows and never on the bill. Release 2 accepts `AED`; another currency needs the
  second AED column of C-33 first. Quantities are `numeric(18,4)`, carried in code as scaled
  integers. No floating number touches either.
- **One price column for each kind of item.** A price row holds exactly one of the two
  (a check with `num_nonnulls`).

  | Kind | What it is | Quantity | Price column | Amount |
  | --- | --- | --- | --- | --- |
  | `measured` | work priced by its unit, counted items included | typed or measured | `rate_minor` | quantity times rate, rounded half up to one minor unit, computed and never stored |
  | `lump_sum` | one sum for the whole line | 1 | `lump_sum_minor` | the sum as typed |
  | `provisional` | a provisional sum | 1 | `lump_sum_minor` | the sum as typed |

- **Who sees a price.** The owner company. After a submit, the employer and the contractor of the
  contract: `boq_agreed_price` and `boq_review_price_comment` carry the policy `con_money_side`
  over the money-side roles of the contract (`employer`, `contractor`), as the contract value
  does. No other role on a contract reads them. A consultant, the PMC and the cost consultant never
  do, whatever their grant or role (PARTIES 4.4, RULINGS section 14). A bill with no contract has
  only `boq_item_price`: nobody outside its company sees it.
- **A subcontract bill** follows the same tables and stays with the main contractor: the client and
  the consultants get no grant, no step and no notice of it (L-055, L-061).
- **Permissions.** `boq:view`, `boq:create` and `boq:edit` exist. Slice 1 adds `boq:view_price`
  and `boq:edit_price`. Both are held by the contractor's commercial roles (quantity surveyor,
  estimator, commercial manager); the developer's project director and finance role hold
  `boq:view_price`. The project director alone holds `boq:approve`: a priced bill is approved for
  the employer by somebody who reads its amounts, and the finance role reads only. The
  developer's representative holds neither (RULINGS, "Contracts"). The consultant class ceiling
  holds neither, the party types `pmc` and `cost_consultant` are narrowed to hold neither, and a
  policy test says so. A role with `boq:view_price` is a money role. Rates of a build-up need
  `rate_buildup:*` as catalogued.
- **The priced file is private.** A file is read in memory and not stored. No import has a table of
  its own: the audit entry holds counts, and never a file name, a hash, a column mapping or a value.
  A later slice that keeps a source file keeps it private to the company that loaded it.
- **Free text** on GRT rows goes through `MoneyGuard`. A description that states an amount (a
  provisional sum written into the text) is refused at import with its row number and column; the
  sum belongs in the price column.
- **Errors** name a row, a column and a code. They never repeat the value of a cell.
- Audit entries of a price hold ids and counts only, never a value or a hash of one.

## 3. Structure

- A bill hangs under a project and, optionally, one contract. Its owner is the company that
  created it.
- A revision is `draft`, `submitted`, `returned`, `approved` or `superseded`. Only a draft changes.
  At most one draft per bill. A new revision copies the sections, items and working prices of the
  last one.
- Sections form a tree of at most 5 levels. An item has: `item_no` (unique in its revision),
  section, `description_en`, `description_ar`, `unit`, `quantity`, `kind` (`measured`,
  `lump_sum`, `provisional`), optional WBS node, sort order.
- An item keeps a `lineage_id` across revisions, so that a difference between two revisions and,
  later, an IPC line follow the same item.
- Bounds: 20,000 items in a revision, 20,000 rows in a file, 2,000 characters in a
  description. Lists are paged by keyset at 200. The parser takes a file of 5 MB; an upload through
  the API is held to about 700 KB by the body limit, as the structure import is.

## 4. One parser: `@pm/boq-sheet`

A package with no database and no framework, shared with tendering.

- `readSheet(bytes)`: xlsx or CSV to rows of text cells. Formulas are never evaluated: a cell
  gives its stored value. No XML entities. The file is untrusted, so memory and time are bounded by
  constants, whatever the file declares about itself: the file, the unpacked parts and their
  number, the rows, the cells of a row, all cells together, and the length of a cell (32,767
  characters, the limit of a spreadsheet).
- `parseBoqQuantities(rows, mapping?)`: sections and items. **Its result type has no price field
  and it never reads a price column**, so tendering and quantity-only users cannot receive one.
- `parseBoqRates(rows, mapping?)`: item number and price in minor units. Only the price import
  calls it. The amount column is read as a price only on a line that is itself a sum (lump sum or
  provisional, quantity 1 or empty); on a measured line it is a total and is never taken as a rate.
- The kind of a line follows its unit. `LS`, `sum` and `PS` are sums, and a quantity other than 1
  on them is a fault. `item` is a sum only when its quantity is 1 or empty; otherwise it is a
  counted item with a rate.
- The header row is found by known English and Arabic headings; a mapping overrides it.
- All or nothing: any fault returns every fault (row, column, code, up to 200) and no item.

## 5. Chain of review

The approval runs on the ADR-0014 engine with record type `boq_bill`, and the submitted revision is
named in the request. A step can grant only a record that holds grants or a part of it, and the
grants of a bill are on the bill. Because such a grant covers every revision, a draft revision is
read only by the company that owns the bill, and that company alone writes the bill.

1. The owner company submits. The working prices are copied to `boq_agreed_price` in the same
   transaction, when the bill has a contract. For a bill under the main contract, the client and
   the main consultants get `copy` grants and the named reviewer gets its step. A subcontract bill
   has no review chain with them.
2. The consultant reviews quantities, with the codes of a submittal (A approved, B approved with
   comments, C revise and resubmit, D rejected). It sees no price. BOQ-2 checks
   what the consultant reads, route by route.
3. The employer approves when the bill has a contract.
4. **Resubmission gate (U-46).** Each comment must be answered with a justification before the next
   revision can be submitted, and the reviewer accepts or sends back each answer. Otherwise 422
   `BOQ_COMMENTS_OPEN`.

- **Reason of a return.** The owner company and the author read it; anybody else only with
  `boq:view_price`, so an employer's reason never reaches the consultant.
- **One person never takes both steps,** whatever chain a tenant publishes.

A working price changed after the submit does not move the submitted one: the owner reads both,
and changes a working price only while the revision is a draft or under review. Nothing is approved
because time has passed.

## 6. Measuring on a drawing (U-115)

- A scale is set for one sheet (drawing revision and page) of one company: two points and the real
  distance, or a printed ratio such as 1:100 with the page size already measured
  (`drawing_revision_sheets`). The preferred way is the two points, because a print may be scaled.
- A measurement is `length`, `area` or `count`, with its points in page points, a label, an
  optional multiplier (a height turns a length into a wall area; a depth turns an area into a
  volume) and a deduction flag. The server computes the result from the points; a client never
  sends a result. A self-crossing area is refused.
- It may be linked to one item of a draft revision. "Carry into the bill" sets the item's quantity
  to the sum of its linked measurements, in the units of the item; a unit that does not fit is 422.
  The item then says it is measured, and from which revisions.
- A measurement stays on its drawing revision. When a newer revision is published, the item shows
  that its measurement is on a superseded drawing. Nothing is moved or recomputed by itself.
- Reading a drawing goes through the document-control port: no access to the drawing, no
  measurement on it.
- The quantity surveyor, the estimator and the commercial manager of a contractor therefore open
  and download drawings (`drawing:view`, `drawing:download`, and notes of their own with it).
  Which revisions their company holds stays with row security. Without this, nobody who may edit a
  bill could open the sheet to measure on.

## 7. Rate analysis

- One build-up per item of a draft revision, with components `labour`, `material`, `plant` and
  `subcontract`: name, unit, quantity per unit of the item (`numeric(18,6)`), unit cost in fils,
  wastage in basis points (material), and for labour a burden in basis points.
- The built-up rate is the sum of the components, each computed exactly and rounded once, at the
  end, half up. "Use this rate" writes `boq_item_price`, and the price then says it came from the
  build-up; typing a rate over it clears that mark.
- Private to the company. It is never submitted: only the resulting price is.
- A `subcontract` component takes a typed rate until the RFQ slice exists.

## 8. Threats

| Threat | Guard |
| --- | --- |
| A consultant reads rates through a list, export, history or error | Rates live in PRV and CON tables; a consultant is in neither policy. One HTTP test per party on every route |
| A contractor reads another contractor's bill or prices | Grants (GRT) and owner policy (PRV); 404 |
| A hostile file (zip bomb, XML entity, huge row) | Bounds in the parser, no entity expansion, parsed outside the row locks |
| A formula cell injects into a later export | Text is stored as typed; every export prefixes a cell that starts with `= + - @` |
| A price leaks through a total | Totals are computed only in the price routes, from the price table the caller can read |

## 9. Slices

Each is one branch and one pull request, stacked in this order. Each has API, screens in English
and Arabic, demo data, a browser test, and one test through a real session for every party.

| Slice | Branch | Content | Done when |
| --- | --- | --- | --- |
| BOQ-1 Structure and import | `claude/p5-boq-structure` | `@pm/boq-sheet`; bill, revision, section, item, price tables; `boq:view_price`, `boq:edit_price`; create, edit, import, price by hand or by file; register and bill screens; module switch `boq` | A 500-row file with one bad row saves nothing and names it; the fixed file saves all, sections kept. Only the company that owns the bill reads it: every other party gets 404 on every route |
| BOQ-2 Chain of review | `claude/p5-boq-review` | Submit, grants, agreed prices, codes, comments and the gate, revision compare, My Work and notices | The three-party walk: contractor submits, consultant returns with a comment, the gate holds, second revision approved by the client; the consultant reads items and quantities, and no price ever reaches it |
| BOQ-3 Measuring | `claude/p5-boq-measure` | Scale, length, area, count on the drawing page; link and carry; superseded mark | A room measured on the demo sheet sets the item's quantity; a new drawing revision marks it |
| BOQ-4 Rate analysis | `claude/p5-boq-rates` | Build-up, components, use as rate | A build-up gives the expected fils exactly; only the owner company can read it |

## 10. Not decided here

Whether the client's own cost consultant may see the main contract's rates when the owner opens
it (PARTIES 4.4 names it as the owner's choice). Until the owner asks for it: no.
