# Design: Purchasing and stock (release 3, first part)

- **Status:** Draft for the leader. Implementers follow it slice by slice (section 9).
- **Date:** 2027-01-02
- **Spec:** `docs/product/modules/06-resources-and-supply-chain.md` section 5.3 to 5.7 and R-14 to R-23, R-33, R-50.
- **Stands on:** the delivery log and site stock design (`deliveries-and-site-stock.md`, L61-DELIV), which this design does not repeat; the material samples design; the permission catalogue.
- **Ledger:** L-039 (money stays with the parties to it), L-047 (purchasing is in scope), L-061 (suppliers have no login).
- **Not covered:** shipments, customs, landed cost, trade finance, stock valuation, wastage, transfers between projects, concrete, and posting to the accounts (R4, spec 07).

## 1. Scope

The chain is: a **requisition** from the site, **quotations** that the buyer records, a **comparison**, an **order** approved by a second person, **receipt** against the order, a **three-way match** with the supplier's invoice, and **returns**.

## 2. Decisions

| ID | Decision | Why |
| --- | --- | --- |
| PU-1 | Every table of this module is class **PRV**: the buying company owns the row and nobody else reads it, not the client side, a consultant, another contractor or the host. Requisitions too. | Prices stay inside the buying company. One class for the whole chain means no row derived from a price sits in a shared table (R7, R9). The others follow the material through the delivery log, which holds quantities only. |
| PU-2 | A **supplier** is a record of the buying company: name, trade licence number and expiry, tax number, contact, status (`proposed`, `approved`, `suspended`, `ended`). It starts as `proposed`; new details or a new licence date ask for a new approval; who the supplier is (name, licence and tax number) is fixed once one of its orders has left draft. It has no login and receives nothing from the platform by itself. It is not the project's directory of organisations. | L-061. Who a contractor buys from is commercially its own. |
| PU-3 | **Quotations are recorded by the buyer**, with the supplier's document attached. There is no bidding portal and no sealed period. | Suppliers have no login, so the buyer types every quote and a sealing rule would seal nothing. This departs from spec 06 section 5.4, which assumed the RFQ engine of spec 05. That engine is not built; if it is, a quotation gains a reference to it. |
| PU-4 | **Two people** approve what commits money, suppliers included: whoever approves never wrote, edited or sent any of the record, before or after a return. The database keeps the list of authors itself and refuses the approval. | Spec 06 R-20, and the standard maker-checker pair. Keeping only the last editor would let an earlier one approve their own figures. |
| PU-5 | **One price rule, for every record and file.** Unit prices, amounts, totals, VAT and every file a supplier sent (quotation, invoice) are read and downloaded only by a caller of the owning company who holds `po:create`, `po:approve`, `vendorinvoice:capture` or `vendorinvoice:approve`. The rule covers orders, quotations, the comparison, invoices and the match. A capturer of invoices without `po:view` reads the prices of the issued orders they match, through the invoice routes only. Everybody else with `po:view` sees items and quantities. | A site engineer and a storekeeper need to know what is coming, not what it costs. A rule per screen would leave a file or a download open. |
| PU-6 | Money is an integer in fils (`*_minor`) with one currency per order, `AED` by default. Line amount is quantity times unit price, rounded half up to the fils, computed by the database. The order total is the sum of its lines. No tax calculation in this release beyond a recorded VAT amount on the supplier invoice. | No floating point, one place for the arithmetic. VAT rules need verified data (RULINGS, rule packs). |
| PU-7 | **Receipt is the delivery log's job.** An order line is linked to a delivery line by a row this module owns; the delivery keeps only its free-text `po_ref`. Accepted quantity is what the delivery log accepted after its material inspection. | One record of what arrived (DS-4, DS-9). The link is private, so nothing tells another company which order a delivery belongs to. |
| PU-8 | **Stock stays the ledger of the delivery log**, quantity only. "Stock by place" is a sibling table there, not a second ledger here. A return to the supplier is the log's `returned` disposition or its `returned_to_supplier` adjustment; this module records the return against the order line so the match sees it. | No number of stock exists twice. |
| PU-9 | Every order line carries **needs material approval**, on by default. Such a line is **held** until it names a material submittal of the buying company with an approving code (A or B). A held line can be saved and submitted, and the order that holds it **cannot be issued**. Only the approver of the order can switch the flag off for a line, with a reason that is kept. The code of the submittal is read again at the moment of issue. The newest sent round decides. The approval is of the company's material submittal, not checked item by item, and the screen says so. A waiver lapses when the item, the submittal or the quantity (upwards) of its line changes; today every return to draft ends it. Every waiver is kept in `purchase_order_waiver`. | Spec 06 R-19. The gate is at the point money leaves, as the delivery design puts its gate at stock. A gate that needs the link would be passed by leaving the link out, and a code can change after approval of the order. |
| PU-10 | A line may name an **approved sample** of the sample register, once that register is merged. | The sample is what the delivered goods are compared with (L-050). |
| PU-11 | No link to a bill of quantities yet. The over-order check of R-14 to R-16 arrives with it. | The bill of quantities is not on `main`. |

## 3. Records

All carry `tenant_id`, `project_id`, `owner_org_id`, `created_at`, `updated_at`, `row_version`, composite foreign keys, forced RLS with the tenant and project policy and the restrictive `prv_owner_org` policy. Quantities are `numeric(18,3)`.

| Record | Holds | Reference |
| --- | --- | --- |
| `purchase_requisition` | needed-by date, location, purpose, status, who raised and who decided | `MR-<project>-<seq>` |
| `purchase_requisition_line` | line number, description, unit, quantity, submittal id | |
| `purchase_supplier` | PU-2 | |
| `purchase_quotation`, `_line` | requisition, supplier, their reference and date, validity, currency, unit price per requisition line, delivery time, payment terms, attachment | |
| `purchase_order` | supplier, currency, payment terms, delivery date and place, status, preparer, submitter, approver, the quotation chosen and why | `PO-<project>-<seq>` |
| `purchase_order_line` | requisition line, description, unit, quantity, unit price, amount, submittal id | |
| `purchase_receipt_link` | order line, delivery line, quantity returned | |
| `purchase_supplier_invoice`, `_line` | supplier's number and date, quantity, unit price, VAT amount, attachment | |

Numbers come from `NumberingService.allocateNumber`, in the project's `MR` and `PO` series like every record. A gap in a company's numbers therefore shows that others raised some, never which or what. A project whose pattern prints the originator has one series per company.

## 4. States

```mermaid
stateDiagram-v2
    direction LR
    state "Requisition" as R {
      [*] --> draft
      draft --> submitted: submit
      submitted --> approved: second person
      submitted --> draft: return with reason
      approved --> closed: every line ordered, or closed with a reason
      draft --> cancelled
    }
    state "Order" as O {
      [*] --> o_draft
      o_draft --> pending: submit
      pending --> o_approved: second person
      pending --> o_draft: return with reason
      o_approved --> o_draft: return before issue, drops the approval
      o_approved --> issued: issue (no held line, supplier allowed)
      issued --> o_closed: close
      o_draft --> o_cancelled
      o_approved --> o_cancelled: reason
      issued --> o_cancelled: reason, nothing received
    }
```

Receipt progress (`none`, `part`, `full`) is computed from the links, not stored as a state.

- An order takes lines only from approved requisitions of the same company and project, and never more than the requisition line still has to be ordered. The requisition line is locked while it is counted, so two buyers cannot order the same quantity.
- An approved order is not edited. A change is a return to draft before issue, which drops the approval.
- A supplier that is `suspended` or `ended`, or whose trade licence has expired on the day of issue, gets no order (R-21). There is no conditional state (a ruling that departs from R-21): a limit or a condition is a note the approver writes, shown when an order is raised to those who may see suppliers or prices.
- A suspension is lifted by somebody who may approve suppliers, and never by the person who proposed or suspended it. `ended` is final.
- A requisition closes by itself when an order is issued and all of it is then on issued or closed orders; only such a close opens again when an order is cancelled. Closed by hand, with a reason, it stays closed, and that is refused while a draft, pending or approved order takes from it. Closing an order needs a reason.
- A cancelled order gives its quantity back to the requisition lines, and a requisition that was closed by it is `approved` again. What a closed order never received does not come back: that takes a new requisition.

## 5. Comparison and three-way match

**Comparison** is read only: one row per requisition line, one column per quotation, with unit price, delivery time and whether the submittal of the line is approved. The lowest price is marked only among quotations of one currency, never chosen; quotations in different currencies stand side by side without a mark. Choosing a quotation that is not the lowest on a line needs a reason on the order.

**Match** (R-50), per order line, **cumulative**: the sum of the quantities of all invoices of that line is at most what was accepted and kept, and each unit price differs from the order by no more than the tolerance (default 2%). "Accepted and kept" is the accepted quantity of the delivery log less what was returned after acceptance (`returned_to_supplier`). A quantity rejected at inspection was never accepted and is not subtracted again. The result is `matched`, `quantity_over`, `price_differs` or `awaiting_receipt`, computed at read time. An invoice that does not match is recorded and flagged, and nothing is paid from here. A supplier invoice number that the company already recorded for that supplier is refused.

## 6. Who does what

The catalogue already has the strings and roles. Roles not named get nothing. Subcontractors have no login (L-061), so their roles matter only as records.

| Act | Permission | Roles that hold it |
| --- | --- | --- |
| Raise and submit a requisition | `mr:create`, `mr:submit` | site engineer, subcontractor PM |
| Review and approve a requisition | `mr:approve` | quantity surveyor |
| Close a requisition | `mr:close` | procurement officer |
| Record suppliers and quotations, suspend a supplier | `vendor:create`, `vendor:suspend`, `rfq:*` | procurement officer |
| Approve a supplier | `po:approve` | project manager, finance manager, project director. The procurement officer records and so proposes. |
| Prepare, submit, issue, cancel an order | `po:create`, `po:submit`, `po:issue`, `po:cancel` | procurement officer |
| Approve an order | `po:approve` | project manager, finance manager, project director |
| Receive | `grn:*` with `delivery:*` | storekeeper |
| Record a supplier invoice | `vendorinvoice:capture` | project accountant, developer finance |
| Approve a supplier invoice | `vendorinvoice:approve` | finance manager, developer finance |

Decided by the leader: whoever may approve the company's orders approves its suppliers, and never a person who proposed or edited that supplier. The database holds the rule. `vendor:approve` is not used: only a developer role holds it.

`po:create` and `po:approve` become money permissions in `money-roles.ts`, so giving a role that shows prices follows the money rule (RULINGS section 32). Approval tiers by value (R-20) come after the first slice: it has one approver who is a second person.

A developer or a consultant that buys for itself uses the same records and sees only its own.

## 7. API

Under `/v1/projects/{projectId}/purchasing`. Lists are cursor-paginated, the cursor signed and bound to the person and company. Changes carry `If-Match`. A record of another company is `404`.

| Route | Notes |
| --- | --- |
| `GET`, `POST /requisitions`, `GET`, `PATCH /requisitions/{id}` | Edit in draft only. |
| `POST /requisitions/{id}/submit`, `/approve`, `/return`, `/cancel`, `/close` | |
| `GET`, `POST /orders`, `GET`, `PATCH /orders/{id}` | Prices per PU-5. |
| `POST /orders/{id}/submit`, `/approve`, `/return`, `/issue`, `/cancel`, `/close`, `/waive-material-approval`, `/link-receipt`, `/unlink-receipt` | |
| `GET`, `POST`, `PATCH /suppliers`, `POST /suppliers/{id}/approve`, `/suspend`, `/end` | |
| `GET`, `POST /requisitions/{id}/quotations`, `GET /requisitions/{id}/comparison` | |
| `GET`, `POST /orders/{id}/receipts`, `GET`, `POST /orders/{id}/invoices` | |

Stable codes: `REQUISITION_STATE_INVALID`, `ORDER_STATE_INVALID`, `SECOND_PERSON_REQUIRED`, `ORDER_QUANTITY_EXCEEDS_REQUISITION`, `SUPPLIER_NOT_ALLOWED`, `MATERIAL_NOT_APPROVED`, `STALE_VERSION` (409).

## 8. Audit, logs and tests

Audit entries hold ids and the state change, never an amount, a supplier name or free text. Logs the same. No event leaves the module in the first slices.

Every slice proves, with a test that fails when the guard is removed: another company, the client side and a consultant read nothing (route and raw SQL); the preparer cannot approve (route and database); a caller with `po:view` alone receives no price in any response; two orders at once cannot exceed a requisition line; a held line stops issue. Each new route has one test through a signed-in session.

### Departures from spec 06

| Spec | Here |
| --- | --- |
| 5.3: a project engineer reviews a requisition technically before the quantity surveyor | One approval. The technical check is the material hold (PU-9). |
| R-18: at least three quotations above a threshold, else a justification and a higher approval | Not built. The comparison shows what there is. It comes with the approval tiers (P-PURCH6). |
| R-23: a fixed list of payment terms, a letter of credit linked to its instrument, a guarantee for a large advance | Payment terms are free text. Instruments and guarantees are outside this module (section 1, not covered). |

## 9. Slices

| Slice | Content | Waits for |
| --- | --- | --- |
| P-PURCH1 | Requisition, suppliers with their approval, and order, server side: PU-1, PU-4, PU-5, PU-6, section 4 without `closed`. | nothing |
| P-PURCH2 | The material hold (PU-9): the submittal of an order line, the waiver by the approver, the check at issue. The link to document control is a platform port, so an installation without it keeps every line held. | P-PURCH1 |
| P-PURCH2b | Quotations and comparison; attachments of both. Closing a requisition or an order. | P-PURCH1, private attachments |
| P-PURCH3 | Screens of requisition, order, suppliers, comparison. | P-PURCH1 |
| P-PURCH4 | Receipt against the order: links from delivery-log lines to order lines, quantities read from the log, one delivery line counted once, refused goods left out, no cancellation while receipts stand. | P-PURCH1, L61-DELIV |
| P-PURCH4b | Returns, recorded on the delivery line by the delivery log. | P-PURCH4 |
| P-PURCH5 | Supplier invoice and three-way match. | P-PURCH4, private attachments |
| P-PURCH6 | Approval tiers by value, reminders, My Work. | P-PURCH1 |
| P-PURCH7 | Approved sample link, stock by place. | sample register, L61-DELIV |

## 10. Open questions for the leader

1. Receipts read the delivery log through the port `platform/delivery-lines` (P-PURCH4), on branch `claude/p4-deliveries`.
2. Spec 07 owns the supplier invoice in R4. This design records a minimal one in R3 so that the match exists; R4 takes it over.
