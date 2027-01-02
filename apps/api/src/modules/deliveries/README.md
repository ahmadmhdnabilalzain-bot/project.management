# Deliveries

The delivery log of a project (design `docs/design/deliveries-and-site-stock.md`). A delivery note is
recorded with its lines, received with a scanned photo of the note, changed or cancelled while it is
expected, and marked late by the UAE calendar.

A received line is linked to its material inspection. An approval takes the goods into stock, a
rejection quarantines them. Stock is quantities only: an append-only ledger and one balance per
recording company, holder and approved material.

## Where to look

| File                          | Holds                                                    |
| ----------------------------- | -------------------------------------------------------- |
| `delivery.access.ts`          | Who reads which deliveries, and who writes               |
| `delivery.service.ts`         | The rules of recording, receiving and cancelling         |
| `delivery.input.ts`           | What may be named on a delivery, and the check of it     |
| `delivery.views.ts`           | The shapes a screen reads and the rows a request becomes |
| `delivery.repository.ts`      | Storage, narrowed by the reader's scope                  |
| `delivery.notifications.ts`   | Who is told that goods failed inspection                 |
| `delivery.describe.ts`        | What a notice shows of a delivery                        |
| `delivery.controller.ts`      | The routes, idempotency and versions                     |
| `delivery-line.controller.ts` | The routes of one received line                          |
| `delivery.http.ts`            | What the two controllers share                           |
| `delivery.attachments.ts`     | The photo of the note and of the goods                   |
| `line-inspection.service.ts`  | Linking an inspection, applying its result, disposal     |
| `line-material.service.ts`    | Naming the material of a line recorded without one       |
| `stock-keeper.ts`             | The only code that changes stock on hand                 |
| `stock.service.ts`            | Reading stock, issues and corrections                    |
| `stock.repository.ts`         | Balances and ledger, narrowed by the reader's scope      |

Approved materials come through `platform/materials/approved-materials.ts`. The quality module
registers the source; with inspections switched off there is nothing to name, and the log works.

## When something is refused

| Code                            | Why                                                              |
| ------------------------------- | ---------------------------------------------------------------- |
| `DELIVERY_NOTE_REQUIRED`        | No attached file has passed the virus scan yet                   |
| `DELIVERY_LINES_MISMATCH`       | A receipt must give every line once                              |
| `DELIVERY_NOT_EXPECTED`         | The delivery is already received or cancelled                    |
| `REFERENCE_INVALID`             | The work package, holder or material is not the caller's to name |
| `404` on a delivery that exists | The caller neither recorded nor holds it                         |
| `INSPECTION_DOES_NOT_COVER`     | Other material, unit or quantity; already used; or too old       |
| `STOCK_INSUFFICIENT`            | An issue or correction would take more than is on hand           |
| `STOCK_UNIT_MISMATCH`           | The material is already kept in another unit                     |

## Why is my quantity not in stock?

Look in this order: the line's state; the result of its inspection; whether the line has an approved
material (an `inspected_unlinked` line is not stock until it names one); an audit event
`delivery.line_released`, which means the inspection no longer matched the goods when it was
decided. A line received without a material takes one later (`PUT .../lines/{lineId}/material`,
audit `delivery.material_linked`); goods that had passed go into stock then.

Every change writes an audit event `delivery.*` on the delivery's id.
