# Design: Delivery log and site stock lite (R1)

- **Status:** Draft, written by a worker session for the leader. Implementers follow it slice by slice (section 10).
- **Date:** 2026-12-07
- **Upgrade:** U-51 (`docs/product/UPGRADES.md`). The owner kept both halves in R1 when signing off (L-052, `docs/product/r1-scope-signoff.md`).
- **Spec:** `docs/product/modules/06-resources-and-supply-chain.md` §5.6, §5.7 and R-33 (the full chain, R3), `docs/product/modules/04-quality-hse-and-handover.md` R-11 to R-13 (material inspection), and `docs/product/modules/02-document-control-and-approvals.md` R-26 (approval gates ordering).
- **Builds on:** the quality design (`docs/design/04-quality.md`, MIR), the material samples design (`docs/design/material-samples.md`, MS-10), the dashboards design (`docs/design/dashboards-and-reports.md`, W39 and W46), the blocker register (`docs/design/blocker-register.md`) and the leader rulings (`docs/design/RULINGS.md`).
- **Ledger:** L-016 (one tool for the whole site), L-039 (money stays with the contract parties), L-041 (the role dashboard shows deliveries and site inventory), L-042 (scope ends at handover), L-050 (approved samples), L-052 (R1 sign-off).
- **Not covered:** purchase orders, shipments, goods received notes with 3-way match, valuation, landed cost, stock transfers between projects, wastage and the material issue note as a priced document. They stay in R3 (spec 06). Section 9.2 gives the migration path.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 1. Scope and decisions

### 1.1 What this design settles

The sign-off row promises "a delivery log tied to approved materials, with a lite view of site stock". Two documents said the opposite:

| Document | What it said | What now holds |
| --- | --- | --- |
| `docs/design/03-meetings-and-daily-logs.md` §1.2 | "R3. R1 has no delivery lines." | Changed in the same PR. R1 has the delivery log of this design. The daily report still carries no delivery lines. |
| `docs/design/demo-persona-entry.md` §6.5 and its question 1 | "Site inventory is left out until stock ships." | Superseded by the leader's ruling for this PR (below). The owner of that file removes the sentence in its next edit. The demo shows the delivery log and site stock lite. |
| `docs/design/04-quality.md` §2.4 and EV-4 | The goods-receipt gate (R-12) and the quarantine flag (R-13) belong to spec 06 in R3, and E-29 stays R3. | The delivery log owns both in R1. EV-4 invites this: spec 06 asked for the MIR result earlier. Section 6.3 lists the one request to quality. |

The leader's ruling for this design: the delivery log and a quantity-only site stock are R1. Full inventory stays in R3.

### 1.2 Decisions at a glance

| ID | Decision | Section |
| --- | --- | --- |
| DS-1 | A **delivery** is one delivery note with one or more **lines**. Each line names the material, the unit and the quantity, and links to an approved material submittal (and sample, U-100) and to a MIR (spec 04). | 2 |
| DS-2 | A line with no approved submittal is **allowed and flagged**: it shows "no approved submittal" and its quantity never enters stock. Site reality is recorded, and the gate is on stock, not on the record. | 3.2 |
| DS-3 | **Stock lite is a quantity-only ledger.** On hand equals accepted receipts minus issues plus or minus manual adjustments. There is no price, value, rate, cost, currency or PO amount anywhere, so every table is **WSH** (R7 and the WSH rule: no amounts). | 2.3 |
| DS-4 | Quantity enters stock only when the line's **MIR is approved** (R-12, R-33). A rejected MIR **quarantines** the line (R-13). Quarantined quantity is never on hand, so it can never be issued. | 3.3 |
| DS-5 | The ledger is **append-only**. A mistake is corrected by an adjustment with a reason, never by an edit. | 2.3, 3.5 |
| DS-6 | The balance key is (project, holder organisation, approved material). The holder is the organisation that received the goods. This gives the A2 filter a column, and a viewer never sees another subcontractor's stock. | 2.3, 4 |
| DS-7 | No stock can go negative. The balance row is locked and a CHECK refuses a negative result. Two storekeepers issuing at once cannot both win. | 3.5 |
| DS-8 | Reads and writes go through this module's own tables. It reads submittal and MIR facts only through the public ports and thin events of documents and quality (ADR-0004). | 6 |
| DS-9 | R3 replaces the intake side (goods received note, shipment, PO) and adds valuation as **sibling CON tables** keyed on the lite ledger entry. It never adds a price column to a WSH table (R9). | 9.2 |

## 2. Data model

### 2.1 Conventions

Every table carries `tenant_id`, `project_id`, `created_at`, `updated_at` and `row_version` (R2), uses composite foreign keys that include `tenant_id` and `project_id`, enables and forces RLS, and indexes every foreign key. Columns are snake_case and JSON is camelCase (R1). Quantities are `numeric(18,3)`, never `float`. Dates are Asia/Dubai calendar dates, and "today" comes from the injected clock. Free text passes the money guard (`MONEY_IN_TEXT`) because every table here is WSH. A schema lint fails the build if a column in this module is named like a price, rate, value, amount, cost or currency.

The reference of a delivery is `DEL-<project code>-<seq>` from `NumberingService.allocateNumber` (R8), allocated in the insert transaction.

### 2.2 Tables

| Table | Class | Purpose | Key columns and constraints |
| --- | --- | --- | --- |
| `approved_materials` | WSH, **insert-only publication** | The approved material facts, published when a submittal is approved. One row per approved revision. A **registered, fitness-listed publication** and the **second sanctioned R9 exception**, the same pattern as the approved-sample publication (RULINGS §6, material samples): it is written only by the definer `publish_approved_material(submittal_id, approved_revision_no)` that the documents approval hook calls in the approval transaction, and never by a request or a consumer. **The definer takes no facts from its caller**: it reads the reference, name, specification section, brand, model, code and package from the approved GRT revision itself (3.7). | `submittal_id` (plain uuid), `source_kind` (`mas`, `material_sample`), `submittal_ref`, `material_name`, `spec_section`, `brand`, `model`, `wbs_node_id`, `discipline_id`, `approved_code` (`A`, `B`), `approved_revision_no`, `approved_at`. `UNIQUE (tenant_id, project_id, submittal_id, approved_revision_no)`. No price field. No UPDATE or DELETE grant. |
| `approved_material_retractions` | WSH, insert-only | **Takedown** of a published approval (withdrawn or superseded), an insert-only retraction row written by a definer, as in the sample publication. The current approval of a submittal is its highest revision with no retraction. | `approved_material_id`, `reason` (`superseded`, `withdrawn`), `retracted_at`. `UNIQUE (tenant_id, project_id, approved_material_id)`. |
| `deliveries` | WSH | The delivery note. | `ref`, `holder_org_id` (the receiving organisation), `supplier_name`, `supplier_org_id` NULL, `package_wbs_node_id`, `delivery_note_no` NULL, `po_ref` NULL (free text, no amount), `expected_on` date, `received_on` date NULL, `status` (`expected`, `received`, `cancelled`), `cancel_reason` NULL, `created_by`. `UNIQUE (tenant_id, project_id, ref)`. |
| `delivery_lines` | WSH | One material on one note. | `delivery_id`, `line_no`, `description`, `uom`, `expected_qty`, `received_qty` NULL, `batch_no` NULL, `submittal_id` NULL (plain uuid of the linked MAS or sample submittal), `approved_material_id` NULL (set when that submittal is approved), `mir_request_id` NULL (plain uuid, owned by quality), `line_state` (3.1), `disposition` NULL (`returned`, `scrapped`), `disposition_reason` NULL. `UNIQUE (delivery_id, line_no)`. |
| `site_stock_balances` | WSH | The running balance. One row per holder and approved material. **Only lines with an approved material are stock**: a line with no approved material has no balance row, and its quarantine status lives only on the delivery line. | `holder_org_id`, `approved_material_id`, `uom`, `on_hand` `CHECK (on_hand >= 0)`, `awaiting_inspection`, `quarantined`. `UNIQUE (tenant_id, project_id, holder_org_id, approved_material_id)`. The unit is fixed by the first receipt, and a later receipt in another unit is `422 STOCK_UNIT_MISMATCH`. |
| `site_stock_ledger` | WSH, append-only | Every movement. | `balance_id`, `movement_type` (`receipt`, `issue`, `adjustment`), `qty_delta` (signed, `CHECK (qty_delta <> 0)`), `uom`, `delivery_line_id` NULL, `issued_to_org_id` NULL, `issued_to_wbs_node_id` NULL, `location_node_id` NULL, `inspection_ref` NULL, `adjustment_kind` NULL, `reason` NULL, `actor_user_id`, `actor_org_id`, `occurred_on`, `recorded_at`. `CHECK` that an adjustment has a kind and a reason of at least 10 characters. |
| `delivery_attachments` | uses the attachments module | The delivery note photo and goods photos. | Role `delivery_note` and `delivery_photo` on a delivery (L-016, ADR-0007). A delivery with a received quantity needs at least one `delivery_note` attachment (3.2). |

No `UPDATE` or `DELETE` is granted on `site_stock_ledger` to the application role. `on_hand` changes only together with a ledger row, in the same transaction, by the module's own code. `awaiting_inspection` and `quarantined` change with line state (3.6). A nightly drift job (7.3) compares the two.

### 2.3 Why this is WSH, and what it does not hold

Quantities and status are site status, which stays visible up the chain. The prices, the PO value and the supplier invoice stay in spec 06 on the PO (CON, R3). A delivery that comes from a PO carries the PO number as free text only. Because nothing derived from a CON record lives here (R7, R9), no CON sibling table exists in R1.

## 3. Rules and state

### 3.1 Line states

```mermaid
stateDiagram-v2
    [*] --> expected: delivery created
    expected --> received: receive (quantity and delivery note photo)
    expected --> cancelled: cancel with reason
    received --> awaiting_inspection: request MIR
    awaiting_inspection --> accepted: MIR approved and material linked
    awaiting_inspection --> inspected_unlinked: MIR approved, no approved submittal
    inspected_unlinked --> accepted: material linked
    awaiting_inspection --> quarantined: MIR rejected
    quarantined --> awaiting_inspection: new MIR after rectification
    quarantined --> returned: dispose with reason
    quarantined --> scrapped: dispose with reason
```

The delivery header is `expected`, `received` or `cancelled`. A header shows **late** when `expected_on` is before today in Asia/Dubai and the status is still `expected`. Late is computed at read time from the injected clock, never stored, so a missed sweep cannot hide a late delivery.

### 3.2 Rules

| ID | Rule |
| --- | --- |
| DR-1 | A delivery names its holder organisation and package. The holder is the organisation that receives the goods. |
| DR-2 | Receiving needs a received quantity per line and at least one `delivery_note` attachment. A quantity above the expected quantity by more than the project tolerance (default 5%) is accepted and flagged `overDelivered`. It is not an error, because site reality wins. |
| DR-3 | A line links to a visible MAS or `material_sample` submittal. The log reads the submittal's reference, title and review code through the documents port. A viewer who cannot read the submittal sees "linked submittal (restricted)". |
| DR-4 | **Approval state** of a line is computed: `approved` (the linked submittal has a published approval in `approved_materials` with no retraction), `awaiting` (linked, not yet approved), `none` (no link, shown as the warning "no approved submittal") or `superseded` (the approval was retracted, replaced or withdrawn, shown as a warning). |
| DR-5 | A line is sent for MIR through a quality port (6.3). The MIR checks brand, model and batch against the approved material (spec 04 R-11, MS-10). A mismatch cannot be approved. |
| DR-6 | MIR approved and the line has an approved material: the line is `accepted` and one `receipt` ledger row is written. MIR approved with no approved material: the line is `inspected_unlinked` and nothing enters stock. Linking an approved material later completes it. |
| DR-7 | MIR rejected: the line is `quarantined` and its quantity counts in `quarantined`, never in `on_hand` (R-13 holds by construction). The storekeeper disposes of it as `returned` or `scrapped` with a reason. A new MIR after rectification moves it back to `awaiting_inspection`. |
| DR-8 | The receipt is written **once per line** (a partial unique index on `(delivery_line_id)` where `movement_type = 'receipt'`). A redelivered event or a repeated click cannot receive twice. |
| DR-9 | A MIR approves or rejects a whole line. A partly acceptable load is received as two lines. |
| DR-10 | A cancelled delivery cannot be received. A received line cannot be cancelled, only rejected through its MIR. |

### 3.3 Why stock waits for the MIR

Spec 04 R-12 says a MIR that is not Approved blocks the goods receipt from entering usable stock, and spec 06 R-33 says only accepted quantity enters stock. The lite log applies the same two rules, so the move to R3 changes the intake document and nothing about the meaning of "on hand".

### 3.4 Issuing

An issue takes quantity out of a balance for a package and location: `issued_to_org_id`, `issued_to_wbs_node_id`, an optional `location_node_id` and an optional `inspection_ref` (the WIR it supports). It needs `site_stock:issue`. It is refused with 422 `STOCK_INSUFFICIENT` when the quantity exceeds `on_hand`.

### 3.5 Adjusting and concurrency

An adjustment has a kind (`count_correction`, `damage_write_off`, `returned_to_supplier`, `found_stock`, `issue_correction`, `other`) and a reason. It needs `site_stock:adjust`. It is refused with 422 `STOCK_INSUFFICIENT` when it would make the balance negative.

Every write that changes a balance runs in one transaction that takes `SELECT ... FOR UPDATE` on the balance row, inserts the ledger row, updates the balance and checks the `CHECK`. Lock order is delivery line first, then balance. The module does not use the ADR-0014 engine, so its lock hook is not involved. Writes accept an `Idempotency-Key` (R6), because storekeepers work on poor connections and retry.

### 3.7 The publication definers (R10 checklist)

`publish_approved_material(submittal_id, approved_revision_no)` and `retract_approved_material(approved_material_id, reason)` follow RULINGS §3, with every item below.

| Item | Rule |
| --- | --- |
| Owner role | A dedicated NOLOGIN role, **`pm_material_pub`**. Both definers are owned by it. |
| Policies | `TO pm_material_pub` policies, tenant and project predicates only, read from transaction settings, on four things: `approved_materials` (INSERT), **`approved_materials` (SELECT, column-limited to the id, tenant and project, submittal id and revision, because the replay check of `publish_approved_material` and `retract_approved_material` both read it)**, `approved_material_retractions` (INSERT) and the **read of the approved submittal revision** (SELECT on the GRT revision rows the definer needs, column-limited). That makes **four policies**. The role holds only those grants. |
| Inputs | `publish_approved_material` takes **only `submittal_id` and `approved_revision_no`**. It reads every fact from the revision under its own role's policy and refuses any other source. No facts, ids of other tables or tenant arguments. |
| Tenant | No tenant argument. `publish_approved_material` reads the transaction's tenant. **`retract_approved_material` takes only `(approved_material_id, reason)`** and reads the tenant and project from that `approved_materials` row (found under the transaction's tenant, so a foreign id finds nothing). |
| Safety | `SET search_path` pinned, `EXECUTE` revoked from PUBLIC and granted to `pm_app` only, no dynamic SQL. |
| Registry | Both definers, the role and the four policies are entries in the fitness registry. The table pair is listed as the second sanctioned R9 exception. |
| Mutation tests | (a) a caller that supplies facts: the signature has no such parameter, and a test calls the function with a hand-built fact set through a raw connection and sees it refused; (b) replay: a second call for the same `(submittal_id, approved_revision_no)` is idempotent and writes one row; (c) a revision that is **not approved** (any state but code A or B closed): refused with no row; (d) the mutant that reads facts from an argument or widens the role's grants fails the suite; (e) the mutant that **drops the column-limited SELECT policy on `approved_materials`** makes `retract_approved_material` fail (it cannot find its row) and the replay check of `publish_approved_material` fail, and the suite catches both. |

### 3.6 Balance rows, counters and relinking

- **Creating the row.** The zero-balance row is created at **receive** or at the **MIR request**, whichever comes first, with `INSERT ... ON CONFLICT DO NOTHING` on `(tenant_id, project_id, holder_org_id, approved_material_id)`, and then `SELECT ... FOR UPDATE` on it. Two first receipts of the same material cannot race, and neither can lose a counter update.
- **The counters** move in the same transaction as the line state: `awaiting_inspection` rises when a linked line is received and falls when its MIR result arrives or the line is cancelled; `quarantined` rises on a rejected MIR and falls on disposal; `on_hand` rises only on the receipt row.
- **Linking later.** Linking a material to a received line adds its quantity to the new balance's `awaiting_inspection` (or `quarantined`, or writes the receipt if the line is `inspected_unlinked`) and takes the line's quantity out of no balance, because an unlinked line was in none. **Changing a link** subtracts the quantity from the old balance's counter and adds it to the new one, in one transaction, locking the two balance rows in id order. A line that is already `accepted` cannot be relinked (`422 LINE_ALREADY_ACCEPTED`), because its receipt is in the ledger. **Unlinking** is allowed only before acceptance and subtracts from the counter.
- **Drift job** (7.3) checks all three: `on_hand` against the ledger sum, and `awaiting_inspection` and `quarantined` against the sum of the line quantities in those states for that balance.

## 4. Permissions and visibility

> **Landed in P-CAT.** The six strings and the party table below are in spec 01 sections 3.3 to 3.4 (ceiling rows `delivery` and `site_stock`, branch `claude/p3-permission-catalogue`). The cost consultant (PQS) holds none.

New strings, listed for the spec 01 catalogue (section 8.1):

| String | Meaning |
| --- | --- |
| `delivery:view`, `delivery:create`, `delivery:edit` | See, record, edit, receive and cancel deliveries. |
| `site_stock:view` | See balances and the ledger. |
| `site_stock:issue`, `site_stock:adjust` | Issue and adjust. |

| Party | View | Create, edit, receive | Issue, adjust |
| --- | --- | --- | --- |
| Main contractor, enabling contractor | yes | yes | yes |
| Nominated and domestic subcontractor | own organisation | yes, own | yes, own |
| Supervision consultant, lead consultant | yes | no | no |
| Developer, PMC | yes | no | no |
| Cost consultant (PQS) | no (no need in R1) | no | no |

**Visibility is project-visible within the usual WSH filters.** A2 limits a contractor-side viewer to its own organisation (and, for the main contractor, the organisations the policy service already treats as its subcontracts, the same rule as RFIs). Consultants and the host see the whole project. A subcontractor never sees another subcontractor's deliveries or stock, which is what U-40 needs. The project total of a material is the sum over the rows the viewer can read (dashboards DB-6: no unscoped totals).

Writes need the holder organisation or its main contractor. Separation of duty: the user who raises a MIR for a line is not asked to approve it (quality's own rule, spec 04 §3.2).

## 5. API

Routes sit under `/v1/projects/{projectId}` (R5). Lists are cursor-paginated with a hard maximum. Concurrency uses `If-Match` with `row_version` (R2). A hidden or missing id is 404 `NOT_FOUND`, an id in a body that is hidden or missing is 422 `REFERENCE_INVALID`, and every other business rule is a 422 with its own code (R3).

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /deliveries` | `delivery:view` | Filters `status`, `late`, `approvalState`, `holderOrgId`, `packageId`, `from`, `to`. |
| `POST /deliveries` | `delivery:create` | Creates `expected` with lines. |
| `GET`, `PATCH /deliveries/{id}` | `delivery:view`, `delivery:edit` | `If-Match`. |
| `POST /deliveries/{id}:receive` | `delivery:edit` | Received quantities, batch numbers. `DELIVERY_NOTE_REQUIRED`. |
| `POST /deliveries/{id}:cancel` | `delivery:edit` | Reason required. |
| `PUT /deliveries/{id}/lines/{lineId}/material` | `delivery:edit` | Links or changes the submittal. `REFERENCE_INVALID` for a hidden or wrong-kind submittal. |
| `POST /deliveries/{id}/lines/{lineId}:request-mir` | `delivery:edit` and `mir:create` | Calls the quality port (6.3). `LINE_NOT_RECEIVED`. |
| `POST /deliveries/{id}/lines/{lineId}:dispose` | `delivery:edit` | `returned` or `scrapped`, reason required. `LINE_NOT_QUARANTINED`. |
| `GET /site-stock` | `site_stock:view` | One row per holder and material, with `onHand`, `awaitingInspection`, `quarantined`, `uom`. |
| `GET /site-stock/{balanceId}/ledger` | `site_stock:view` | Paged ledger. |
| `POST /site-stock/{balanceId}:issue` | `site_stock:issue` | `STOCK_INSUFFICIENT`. |
| `POST /site-stock/{balanceId}:adjust` | `site_stock:adjust` | `ADJUSTMENT_REASON_REQUIRED`, `STOCK_INSUFFICIENT`. |

**New stable codes** (422 unless stated): `DELIVERY_NOTE_REQUIRED`, `DELIVERY_NOT_EXPECTED`, `LINE_ALREADY_ACCEPTED`, `LINE_NOT_RECEIVED`, `LINE_NOT_QUARANTINED`, `STOCK_INSUFFICIENT`, `STOCK_UNIT_MISMATCH`, `ADJUSTMENT_REASON_REQUIRED`. `STALE_VERSION` is 409. Each has one owner in `docs/api/conventions.md` §6.3, which this module's slice D2 updates.

## 6. Events, ports and neighbours

### 6.1 Consumed

| Event | From | Effect |
| --- | --- | --- |
| `approved_materials.published.v1` and `approved_materials.retracted.v1` (thin, raised by the publication definers) | documents and material samples | Re-evaluate the approval state of linked lines and relink counters (3.6). They write nothing to the publication, which only the definers write. |
| E-29 `mir.result_recorded.v1` | quality | Moves the line (DR-6, DR-7) and writes the receipt, in one transaction, idempotent on `(delivery_line_id)`. |

### 6.2 Produced (thin, ids only, ADR-0013)

`delivery.received.v1`, `delivery.line_quarantined.v1`, `site_stock.changed.v1`. The dashboards dirty-mark consumer subscribes to the third. Nothing here carries a quantity in a log or an audit line beyond the ids.

### 6.3 Requests to other designs

| To | Request |
| --- | --- |
| `docs/design/04-quality.md` (EV-4) | Publish E-29 in R1, with the MIR result, the request id and the line reference. Offer `MaterialInspections.createDraft(tx, { deliveryLineId, submittalId, quantity, uom, deliveryRef })`, which creates a draft MIR prefilled from the approved material. Quality keeps the quarantine **flag** out of its own tables: this module owns it. |
| `docs/design/02-document-control.md` | Call `publish_approved_material` and `retract_approved_material` from the approval hook, in the approval transaction. Register both definers in the fitness list (RULINGS §6 and §3). |
| `docs/design/blocker-register.md` | Accept `delivery` as a linkable record kind, so a late delivery can be the blocking record of a blocker (the demo's blk-004). |
| `docs/design/dashboards-and-reports.md` | W46 and the W39 change (section 7.1). Done in this PR. |

## 7. Dashboards, audit, observability and threats

### 7.1 Dashboards

- **W46 Deliveries and site stock (lite)**: a tile (expected this week, late, awaiting inspection, quarantined) and a table (balances). It reads this module's list routes under the viewer's scope. Permissions `delivery:view` and `site_stock:view`, class L, WSH (A2).
- **W39 Materials pipeline** keeps its role (MAS approved, MIR inspected) and now reads the real delivered state from the log. W20 (deliveries and orders from the PO) stays CON and R3.

### 7.2 Audit

Audit entries hold ids and hashes only: `delivery.created`, `delivery.received`, `delivery.cancelled`, `delivery.line_linked`, `delivery.line_accepted`, `delivery.line_quarantined`, `delivery.line_disposed`, `site_stock.issued`, `site_stock.adjusted`. The reason text of an adjustment lives in the ledger row, not in the audit entry.

### 7.3 Observability and troubleshooting

- RED metrics per route. Gauges `deliveries_late` and `deliveries_awaiting_inspection` per project, with no quantity labels.
- **Drift job** (nightly, registered job role): for every balance, `on_hand` must equal the sum of its ledger `qty_delta`, and `awaiting_inspection` and `quarantined` must equal the sum of its lines' quantities in those states (3.6). A mismatch raises an alert and a blocker-free ops ticket. It never repairs silently.
- **Why is my quantity not in stock?** Check in order: the line state; the MIR result; whether the line is `inspected_unlinked`; whether the linked submittal has a published approval with no retraction in `approved_materials`; the publication definer ran in the approval transaction, the E-29 consumer lag and the dead-letter queue. The module README carries this list.

### 7.4 Threat summary

| Threat | Control |
| --- | --- |
| Tamper with history | Append-only ledger, no UPDATE or DELETE grant, drift job. |
| Negative stock by a race | Row lock and `CHECK (on_hand >= 0)`. Test with two concurrent issues. |
| Double receipt | One receipt per line, partial unique index, idempotent consumer. |
| Cross-subcontractor leak | A2 filter on every read and on the project total. Leak test AL-13 of the dashboards design. |
| Money in the log | No money columns, a schema lint, the money guard on free text. |
| A fake approved material | The approved facts come only from the publication definer, called by the documents approval hook, never from a request body or a consumer. |

## 8. Acceptance criteria

The three lines of `docs/product/gap-analysis-L041.md` §5.5 for U-51 are AC-U51-1 to AC-U51-3. The rest follow from the rules above.

| ID | Criterion | Test |
| --- | --- | --- |
| AC-U51-1 | A delivery line names an approved MAS (or an approved sample), or it shows the warning "no approved submittal". | Receive a line with no link: its `approvalState` is `none` and the warning shows. Link an approved MAS: the state is `approved` and the warning is gone. |
| AC-U51-2 | A rejected MIR marks the batch quarantined (spec 04 R-13). | Reject the MIR of a line with an approved material: the line is `quarantined`, the balance's `quarantined` rises, `onHand` is unchanged, and an issue of that quantity returns 422 `STOCK_INSUFFICIENT`. For a line with **no** approved material, the line is `quarantined` and no balance row exists or changes: its status lives only on the line. |
| AC-U51-11 | Counters follow relinking and never drift. | Link, change and unlink a material on a received line: each counter equals the sum of its lines, and the drift job reports nothing. Two first receipts of one material at once create one balance row and lose no quantity. |
| AC-U51-12 | A later receipt in a different unit is refused. | Receive steel in `kg`, then a second line of the same approved material in `t`: 422 `STOCK_UNIT_MISMATCH` on receive or on MIR approval, and no ledger row or counter changes. |
| AC-U51-3 | Quantities are project-visible, and no price is shown. | Every response and export of this module is scanned for the money schema lint list. A subcontractor sees only its own rows (A2). Consultants and the host see all rows. |
| AC-U51-4 | On hand equals accepted receipts minus issues plus or minus adjustments, per holder and approved material. | Property test: random sequences of receive, issue and adjust leave `on_hand` equal to the ledger sum. |
| AC-U51-5 | Quantity enters stock only when the MIR is approved. | A received line is `awaiting_inspection` and adds nothing to `on_hand`. Approving its MIR adds exactly the received quantity, once, even when E-29 is delivered twice. |
| AC-U51-6 | Stock never goes negative. | Two concurrent issues of the whole balance: one succeeds, one returns 422 `STOCK_INSUFFICIENT`. |
| AC-U51-7 | Every manual adjustment has a kind and a reason, and the ledger cannot be edited. | An adjustment without a reason returns 422 `ADJUSTMENT_REASON_REQUIRED`. The application role has no UPDATE or DELETE on the ledger. |
| AC-U51-8 | A late delivery shows as late without any sweep. | With the injected clock after `expected_on`, the list shows `late`. Rolling the clock back removes it. |
| AC-U51-9 | The log is on the dashboard of the people who need it. | The storekeeper, the subcontractor package view (U-40) and the supervision consultant show W46 with their own scope. |
| AC-U51-10 | A MIR for a delivery whose brand, model or batch differs from the approved material cannot be approved (spec 04 R-11). | Mismatch: approval is refused and the line stays `awaiting_inspection`. |

## 9. Demo data and the R3 path

### 9.1 Seed records the seed worker adds

The seed is `docs/design/demo-seed/04-operations.yaml`. This design does not edit it. Today it has 5 deliveries and no stock. Persona: Moussa Ferreira (`u-moussa`, storekeeper, Ironbark). Day offsets are from the clone day.

| Record | Fields |
| --- | --- |
| Change `dl-001` to `dl-005` | Add `package_ref` (a `work_packages:` id), `holder_company`, `delivery_note_no`, and `lines` with `description`, `uom`, `expected_qty`, `received_qty`, `submittal` (a `submittals:` id or null), `line_state`. |
| New submittals in `03-documents-submittals-rfis.yaml` | Three MAS records, because no seeded submittal matches these materials: `sub-013` "Apartment door frames, steel" (`closed_approved`, code A, `gc-ironbark`), `sub-014` "Chilled water pipe DN100" (`closed_approved`, code A, `mep-palmcool`), `sub-015` "Acoustic ceiling tiles" (`in_review`, `dom-meadowlark-ceilings`). |
| `dl-001` (acoustic ceiling tiles) | Holder `dom-meadowlark-ceilings`, submittal `sub-015` (awaiting approval), expected day `+4`, not received, line state `expected`. Shows the warning "awaiting approval". A material is not received before its submittal is approved. |
| `dl-002` (ELV conduit, late) | Package `work_packages:wp-security-elv`, holder `nsc-sentinel-vision` (change from `gc-ironbark`), expected day `-6`, no received day, submittal `null`, line state `expected`. Shows late and "no approved submittal". It is the blocking record of `blk-004`. |
| `dl-003` (curtain wall brackets, expected) | Submittal `null` (the seeded `sub-008` is a shop drawing, not a MAS), line state `expected`. |
| `dl-004` (chilled water pipe) | Holder `mep-palmcool`, submittal `sub-014`, received day `-10`, line state `awaiting_inspection`, MIR `inspections:mir-301`. |
| `dl-005` (door frames, rejected) | Submittal `sub-013`, line state `quarantined`, MIR `inspections:mir-302` with outcome `fail`, 48 nos in quarantine. |
| New `dl-006` | Reinforcement steel, grade and origin, holder `gc-ironbark`, submittal `sub-012` (`closed_approved`, code A), received day `-8`, 12,000 kg, line state `accepted`, MIR `inspections:mir-303`. This gives stock a real source. |
| New `inspections` | `mir-301` (status `scheduled`, scheduled day `+1`, for `dl-004`), `mir-302` (status `inspected`, outcome `fail`, for `dl-005`), `mir-303` (status `closed`, outcome `pass`, for `dl-006`). Requested by `u-dina`, inspected by `u-salma`. They also appear on the combined calendar (dashboards section 11). |
| New `site_stock` list | Three balances: holder `gc-ironbark`, material `sub-012`, unit `kg`, on hand `9200`; holder `mep-palmcool`, material `sub-014`, unit `m`, on hand `0`, awaiting inspection `420`; holder `gc-ironbark`, material `sub-013`, unit `nos`, on hand `0`, quarantined `48` (`dl-005`, whose line has an approved material). `dl-001`, `dl-002` and `dl-003` have no approved material and so no balance row. |
| New `site_stock_ledger` | Four rows on that balance: `receipt +12000` (day `-8`, `dl-006`), `issue -2500` to `wp-structure` (day `-5`), `issue -400` to `wp-structure` (day `-2`), `adjustment +100` (day `-1`, kind `count_correction`, reason "Recount after the weighbridge ticket"). On hand is 12000 - 2500 - 400 + 100 = 9200. |
| Checker rules | Every delivery line with a null submittal has `line_state` in `expected`, `received` or `inspected_unlinked`. Every ledger sum equals its balance. No key named like a price or value. A subcontractor-only delivery has a holder that is that subcontractor. |

Demo story: Moussa opens the delivery log and sees 6 deliveries: one late (`dl-002`, which blocks the CCTV first fix), one quarantined (`dl-005`), one awaiting inspection (`dl-004`), two expected (`dl-001`, which waits for its submittal, and `dl-003`), and the steel with its stock balance (`dl-006`). All three approval states show: approved, awaiting and none. Tomas (`u-tomas`) narrows the log to the CCTV subcontractor and sees only `dl-002`.

### 9.2 Path to R3

R3 adds the goods received note, shipment and PO (spec 06). The mapping:

| Lite | R3 |
| --- | --- |
| `deliveries` and `delivery_lines` | Become the intake side of a `grn`, keyed by the same `delivery_note_no`. Existing rows get a `grn_id` in an expand-then-contract migration. |
| `site_stock_ledger` | Becomes the quantity half of `stock_ledger`. Valuation arrives as a **sibling CON table** (`stock_ledger_value_con`, `contract_id NOT NULL`) keyed on the ledger entry (R9). The lite table never gets a price column. |
| `po_ref` free text | Becomes a link to the PO. |
| MIR gate | Unchanged, because the lite rules already follow R-12 and R-33. |

## 10. Slice plan and open points

### 10.1 Slices

| Slice | Scope | Depends on |
| --- | --- | --- |
| D1 | `approved_materials` and retractions as a fitness-registered publication, the definers (with mutation tests), tables and RLS. | The documents approval hook, material samples S-slice |
| D2 | Deliveries and lines, receive, cancel, numbering, attachments, error codes, list routes. | D1, NumberingService, attachments slice 2 |
| D3 | Link material, request MIR, E-29 consumer, receipt, quarantine, dispose. | D2, quality's E-29 and `createDraft` |
| D4 | Ledger, balances, issue, adjust, locking, idempotency, drift job. | D3 |
| D5 | Phone-first web screens: expected list, receive sheet with camera, issue sheet, stock list. | D2 to D4 |
| D6 | W46 and W39, blocker link kind. | D4, dashboards S1 |
| D7 | Hardening: leak test AL-13, concurrency and property tests, mutation checks, runbook. | D1 to D6 |

### 10.2 Open points

| ID | Question | Default here |
| --- | --- | --- |
| DS-Q1 | May the approved facts sit in a WSH table, visible project-wide, when the submittal is GRT? | **Closed by the leader.** Yes, as a registered, fitness-listed, insert-only publication with insert-only retractions, written by a definer. It is the second sanctioned R9 exception (RULINGS §6, as for approved samples). |
| DS-Q2 | Should a large adjustment need a co-signer (for example a site manager)? | No in R1. Every adjustment is reasoned and audited. Add a threshold if a pilot asks. |
| DS-Q3 | Should expected deliveries appear on the combined calendar (dashboards section 11)? | Not in R1. The calendar has five source kinds, and a delivery is not an invitation. |
