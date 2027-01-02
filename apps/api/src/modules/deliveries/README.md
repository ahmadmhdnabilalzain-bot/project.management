# Deliveries

The delivery log of a project (design `docs/design/deliveries-and-site-stock.md`). A delivery note is
recorded with its lines, received with a scanned photo of the note, changed or cancelled while it is
expected, and marked late by the UAE calendar. Site stock is a later slice.

## Where to look

| File                      | Holds                                                    |
| ------------------------- | -------------------------------------------------------- |
| `delivery.access.ts`      | Who reads which deliveries, and who writes               |
| `delivery.service.ts`     | The rules of recording, receiving and cancelling         |
| `delivery.input.ts`       | What may be named on a delivery, and the check of it     |
| `delivery.views.ts`       | The shapes a screen reads and the rows a request becomes |
| `delivery.repository.ts`  | Storage, narrowed by the reader's scope                  |
| `delivery.controller.ts`  | The routes, idempotency and versions                     |
| `delivery.attachments.ts` | The photo of the note and of the goods                   |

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

Every change writes an audit event `delivery.*` on the delivery's id.
