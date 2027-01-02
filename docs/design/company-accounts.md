# Company accounts (release 4)

Each company that works in an installation keeps its own books here, so that it needs no other
accounting tool (L-091). The client, the consultant and the contractor each have their own books.
Nobody reads another company's books.

- **Ledger:** L-091 (accounting is part of the product), L-016, L-062 and L-055 (money stays with
  the parties to it), L-092 (no built-in view across companies of one group).
- **Rules:** ADR-0006 (rule packs), RULINGS §2 (PRV), §13 (client copies), §32 (money roles).
- **Source spec:** [07-finance-and-tax](../product/modules/07-finance-and-tax.md). Its §13.1
  recommended posting to the client's ERP only. L-091 replaced that: the ledger is ours, and the
  export to another system stays as an option.
- **Not covered:** IFRS 15 and work in progress, FX revaluation, joint-venture shares, consultant
  fees, fixed assets and depreciation, transfer pricing documentation, e-invoicing transmission.
  Each is its own later slice.
- **Not built by this product** (the law puts it elsewhere): filing a return with the tax
  authority, the accredited e-invoicing provider, the banks.

Nothing here is tax or accounting advice. Every rate, threshold and treatment is **needs
professional review** until a named professional has signed it (§7).

## 1. Who sees what

| Rule | Decision |
| --- | --- |
| AC-1 | One set of books per company (organisation) of an installation. A company with one tax registration number has one set. |
| AC-2 | Every accounting table is class **PRV**, owned by the company, with the restrictive `prv_owner_org` policy. No grant rows are ever written for them, and no other company reads them: not the client, not the consultant, not the host. |
| AC-3 | The books belong to the company, not to a project. A line may name a project and a cost code; that gives nobody on the project access. |
| AC-4 | Only finance roles held in the company have the permissions (§8). The host's administrator holds none for a guest company, and none for the host's own books either (RULINGS: administrator roles never open money). |
| AC-5 | No amount, account name, supplier or customer leaves the module: events carry ids, the audit log holds a keyed hash of a posted entry, logs and search carry nothing, the assistant has no reader. |
| AC-6 | Whoever runs the database server can read everything in it. The existing sentence in the offer to a hosting client covers the books too (RULINGS §13). |

## 2. The ledger (double entry)

| Rule | Decision |
| --- | --- |
| LG-1 | Money is an integer number of fils. The functional currency is AED. |
| LG-2 | An entry has at least two lines. Each line is a debit or a credit of a positive amount. The debits equal the credits in AED, or the entry is refused. |
| LG-3 | A line in another currency also holds the currency, the foreign amount and the rate applied. The AED amount is what balances. Spec 07 R-24 asks for balance per currency as well; that holds for an export batch, but not for the books, where the exchange difference of a settlement is a line in AED alone. |
| LG-4 | A posted entry never changes and is never deleted. A mistake is corrected by a reversal, which names the entry it reverses and why, and then by a new entry. An entry is reversed once; a reversal is not reversed. |
| LG-5 | An entry typed by hand is prepared by one person and posted by another. An entry made from a document (§5) may be posted by one, and only when the owning module recorded a preparer and a different approver of it. Only the server sets the source. The date and the amounts of such a draft are locked; to change any of them the draft becomes a typed entry, which loses its source and needs two persons. |
| LG-6 | Entry numbers are sequential per company and have no gaps: a number is taken when the entry is posted, never for a draft. |
| LG-7 | One entry for each **source and event** (§5.1). Posting the same event of a document again is refused. After a reversal it may be posted again. |

**Chart of accounts.** Code, English and Arabic name, type (asset, liability, equity, income,
expense). An account may be a control account: receivable, payable, bank, output tax, input tax,
retained earnings. A line on a receivable or payable account names its customer or supplier.
An account may require a project. The company starts from a construction template that it edits.
An account that has lines is closed to new lines, never removed.

## 3. Periods and closing

| Rule | Decision |
| --- | --- |
| PD-1 | Periods are calendar months, in Dubai dates. The financial year is twelve of them; its first month is a setting of the company (January by default). |
| PD-2 | Months close in order. The books hold one mark: closed through month M. A month is closed when it is M or earlier, so a gap cannot exist. |
| PD-3 | A closed month takes no entry. A document dated in a closed month is posted into the first open month, keeps its own date and is marked **late** (spec 07 R-9). |
| PD-4 | Only the last closed month reopens, with a reason, by a person with `period:reopen`; the act is audited. |
| PD-5 | Year end: one closing entry moves the balance of every income and expense account into retained earnings, dated the last day of the year. The profit and loss statement leaves closing entries out, so a closed year still shows its result. |
| PD-6 | A year is closed only in an open month, only while no later year is closed, and only when there is something to close. A closed retained earnings account takes no closing line. |
| PD-7 | A closing entry is reversed in its own month only, so a closed month is reopened first; not while a later year is closed. It is then posted again. |
| PD-8 | A reversal is dated on or after its entry, is posted in the same month or a later one, and may use accounts closed since. A reversal dated in a closed month goes into the first open month and is marked late. |

**Opening balances.** A company that starts here types one opening entry, dated in its first month,
with the balances of its trial balance and the open items of each customer and supplier as their
own lines. Two persons, like any typed entry. The difference is not filled in for them: an entry
that does not balance is refused. The first month does not change after anything is posted.

## 4. Customers and suppliers

A customer or supplier is a record of the company's own books: either a company that is on a
project (linked, so that its names stay one) or one from outside. It holds the tax registration
number, the payment term and the currency. Nobody else sees it, also not the company it names.

The sub-ledger is the set of lines on the control account that name that party. An **allocation**
sets a receipt or payment against open lines of the same party and account; it moves no money and
can be undone. The aged list (current, 30, 60, 90 days and older) comes from what is not
allocated.

## 5. Where entries come from

Every project and cost code on a line must be one the company itself may see; the API asks the
owning module under the caller's scope and refuses another as not found.

Nothing crosses companies. A company's books are fed only by records that the same company owns.
The feed reads the source through a port of the owning module, under the owner's scope; events
carry ids only (AC-5). It makes a **draft** with the accounts the company mapped to that kind of
source, and a person posts it.

| Source | Gives | State of the source |
| --- | --- | --- |
| Payment claim (the contractor's own amount) | Contractor's books: receivable, income, output tax, retention held by the customer | On `main` (payment claims); the draft is made once the claim is certified or paid |
| Supplier invoice of purchasing | Payable, cost by project and cost code, input tax | Branch `claude/p5-purchasing-orders`, not merged. Purchasing keeps the invoice and the match; the books take the approved invoice over and do not record a second one |
| Pay run of payroll | Wage cost and wages payable, as totals per project and cost code. **No person is named in the books** | Branches `claude/p5-payroll-*`, not merged; `docs/design/payroll.md` leaves posting to this release |
| Budget and cost codes, bill of quantities | The codes a line may name | Branches `claude/p5-commercial-budget`, `claude/p5-boq-structure` |
| Typed by hand | Everything else: bank, rent, capital, and what the client pays | Here |

The client does not see the amount of a contractor's claim (L-062). So nothing in the client's
books reads it: no feed, suggestion, default, comparison, check or hint, and no port of payment
claims is given to the client's side. No entry of the client's books is made from it: the client's finance types the payable from the invoice that reaches the
client. Question AQ-1.

### 5.1 Events

| Source | Event | Entry |
| --- | --- | --- |
| Payment claim (contractor's books) | `accrual`: certified | Receivable and retention held, against income and output tax |
| | `payment`: recorded as paid | Bank against receivable |
| | `retention_release` | Receivable against retention held |
| Supplier invoice | `accrual`: approved | Cost and input tax against payable |
| | `payment`: recorded as paid | Payable against bank |
| Pay run | `accrual`: approved | Wage cost against wages payable |
| | `payment`: recorded as paid | Wages payable against bank |

A source is `{type, id, event}`. A module that has no such event yet adds none.

**Wages and one person.** A total per project and cost code can be one person's pay. A pay run
feeds the books only in totals that cover at least three people; smaller groups are added to the
total of the run without a project, and a run of fewer than three people is posted as one line
with no project at all. The books' readers hold no wage permission by that alone.

A source that is withdrawn or corrected after posting does not change the books: the feed raises
an item that asks for a reversal.

## 6. Bank

A bank account is a ledger account with the control kind `bank`. Statement lines are imported from
a file and each is matched to a posted line, or turned into a draft. A reconciliation states the
statement balance, the book balance and the unmatched lines that explain the difference. The
product moves no money.

## 7. VAT and corporate tax

Rates, thresholds and dates live in a rule pack `uae-company-tax`, never in code (ADR-0006). Each
entry holds the official source, the date it was read and, in its note, **needs professional
review**. It stays `verified: false` until a named professional signs, so a production
installation refuses to compute with it (`RULE_PACK_UNVERIFIED`); the demo computes and labels
the figure. Each computed figure stores the pack id, version and hash.

First entries, from [rule-pack-sources](../research/rule-pack-sources.md):

| Key | Value | Source row |
| --- | --- | --- |
| `vat.rate.standard` | 5% | V-1, Federal Decree-Law 8 of 2017, Art. 3 |
| `ct.rate.bands` | 0% up to AED 375,000 of taxable income, 9% above | C-1, Cabinet Decision 116 of 2022 |

- **Late entries:** an entry posted late because its month is closed counts in the VAT period of
  the month it is **posted** in, and the worksheet lists late entries apart with their own dates.
  Whether a correction must instead go to the authority as a voluntary disclosure is a person's
  call, and needs professional review (§11).
- **Tax code on a line:** standard, zero-rated, exempt, out of scope, reverse charge. The ledger
  keeps the code; which code applies is chosen by a person, from a default of the account.
- **VAT worksheet:** output tax, input tax, reverse charge and adjustments of a tax period, each
  figure drilling down to its entries. It is a **supporting schedule**, not the return form, which
  was not verified. The return is filed by a person in the authority's portal.
- **Corporate tax:** accounts carry a tag for costs that are not deductible (fines and penalties
  among them, C-3). The schedule starts from the accounting result, adds those back and applies
  the bands. It is labelled an estimate. Reliefs, losses and transfer pricing are not computed.

## 8. Permissions

The permission catalogue (spec 01 §3.3) already names the accounting actions. They are used as
they are. `journal:view` is the one new action, so that a person can read without preparing.
**Every one of them carries the own-company condition (A2)** in every role that holds it: it
never reaches another company's books.

| Permission | Allows | Company roles | Change to spec 01 |
| --- | --- | --- | --- |
| `journal:view` | Books, statements, lists | finance manager, developer finance, consultant finance, tax officer | New action |
| `journal:review` | Drafts, customers, suppliers, bank matching | finance manager, developer finance, consultant finance | Add to finance manager |
| `journal:approve` | Post and reverse | finance manager, developer finance, consultant finance | None |
| `period:close` | Close a month and a year | finance manager, developer finance, consultant finance | None |
| `period:reopen` | Reopen the last closed month | finance manager, consultant finance | None |
| `erp:configure` | Chart, mappings, financial year | finance manager, developer finance, consultant finance | None |
| `journal:export` | Files | finance manager, developer finance, consultant finance, tax officer | Add to tax officer |

- **The project accountant has no access to the books** (ruling of 2027-01-02): the role is given
  with a place on a project, and the books belong to the company. It gets no books permission.
- **A consultant gets a finance role (L-091):** `consultant_finance`, new in A2a. Every company
  that works here can then keep its books.
- **Finance roles in a company.** The books have no project, so a caller holds company roles only
  (RULINGS §15). The closed list of company roles holds no finance role today. A2a adds
  `finance_manager`, `developer_finance`, `consultant_finance` and `tax_officer` to it, with a
  database constraint and the screen that appoints them. They are money roles: the company's own
  administrator gives them, never to oneself, and the host gives none in a guest company
  (RULINGS §32). Held in a company, such a role adds nothing on a record of a project. Its other
  permissions reach the company's own records, which A2a lists and tests one by one before the
  role is added.

## 9. Export

Journal (the canonical batch of spec 07 §10), trial balance, account statement, profit and loss,
balance sheet, aged customers and suppliers, VAT worksheet. CSV and JSON first, Excel and PDF
through the exports of the platform (ADR-0017), English and Arabic. A journal export has a batch
id and the same request gives the same file. Connectors to SAP, Oracle, Dynamics and Odoo are
later slices. No claim is made to meet an audit-file format of the tax authority: it was not read.

## 10. Slices

| Slice | Content | Needs |
| --- | --- | --- |
| A1 | Ledger package `@pm/ledger`: chart, entry, posting, reversal, periods, year end, statements. Pure, no database | This design |
| A2a | Permissions of §8 and the finance roles held in a company, with their appointment | This design |
| A2b | Books: tables (PRV), chart, drafts, posting, periods, API; isolation tests for every other party | A1, A2a |
| A3 | Customers, suppliers, allocation, aged lists | A2b |
| A4 | Feeds: claims first, then purchasing and payroll as they merge | A2b, A3 |
| A5 | Bank statements and reconciliation | A2b |
| A6 | Rule pack `uae-company-tax`, VAT worksheet | A2b |
| A7 | Corporate tax schedule | A6 |
| A8 | Exports | A2b |
| A9 | Screens, English and Arabic | A2b onwards |

## 11. Needs professional review before a client keeps its books here

1. The two rates of §7, their dates and who they apply to (free zones, small business relief).
2. Which supplies of construction are zero-rated, exempt or under reverse charge, and the date of
   supply for progress payments and retention.
3. The construction chart of accounts and its mapping to the tax return and to IFRS.
4. How long records are kept (spec 07 V-16 is unverified).
5. Whether books kept here meet what an auditor and the authority require.

## 12. Open questions

| Id | Question | Recommendation |
| --- | --- | --- |
| AQ-1 | Answered 2027-01-02: yes. The product never fills in, suggests, compares or hints at the contractor's claim amount there. The client pays the contractor but does not see the claim amount in the product (L-062). May the client's finance type the payable in its own books, as here? | Yes: it is the client's own invoice and own payment, seen by nobody else. |
| AQ-2 | Answered 2027-01-02: one registration per company in the first release. Does one company ever hold two tax registrations (two branches with their own numbers)? | Not in the first release: one set of books per company. |
