# Document control

Controlled documents and their review chain (spec 02). Design:
`docs/design/02-document-control.md`. This is slice DC-0, the skeleton: no controllers, services or
tables yet. Slices DC-1 onward add them inside this directory.

## What is here

| File                                                | Job                                                                                                                     |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `document-control.module.ts`                        | The Nest module, listed in `modules/registry.ts`.                                                                       |
| `document-control.table-classes.ts`                 | Table class of each table this module owns. Empty until DC-1.                                                           |
| `document-control.numbering.ts`                     | The record types it numbers: series, default pattern and scope (design §2.2).                                           |
| `test/support/ref-write.rule.ts` (under `apps/api`) | Static rule on the syntax tree that flags `ref` writes in this module; it cannot see raw SQL, spreads or `Reflect.set`. |
| `index.ts`                                          | The only import path for other code.                                                                                    |

Problem codes and permission strings are in `packages/contracts/src/document-control/`. The web
route, navigation entry and locales are in `apps/web/src/features/document-control/`.

## Numbering

A record gets its number inside the transaction that issues it, from a transaction scoped to the
project:

```ts
await database.withScope({ tenantId, projectId }, async (tx) => {
  const number = await numbering.allocateNumber(tx, { projectId, series: seriesOf('rfi') });
  // insert the record with the number, in the same transaction
});
```

A rollback returns the number, so a series has no gaps. `NumberingService` formats
`<SERIES>-<PROJECT>-<seq>` and does not yet read `defaultPattern` or `scope`.

## Records from subcontractors

A subcontractor has no user (ledger L-061). The main contractor enters and submits its documents and
names it on the record. No slice may add a route, grant or work item for a subcontractor. See design
§1.3 and `docs/design/RULINGS.md` §14.

## Drawings for a company that joins

When a company becomes active on a project, the worker gives it the published drawings
(`register/issue-on-activation.consumer.ts`, RULINGS §29).

- **One drawing per transaction.** It locks the drawing, then writes the audit chain, the order of
  every user action. It waits for a publish or a withdrawal that is under way.
- **No transaction is held for the run.** It is an outside-effect consumer whose job store is the
  inbox: the inbox row is written when the run ends. A run that stops is delivered again and passes
  over what the company already holds. A run is retried after 10 minutes.
- **Either company loses its place.** Nothing more is given once the joining company is not active,
  and nothing of an originator that is not.

What it does **not** do. The manual way for each is
`POST .../drawings/{drawingId}/revisions/{revisionId}/issue` with `recipientOrgIds`, by the
originating company:

- Activations while document control is switched off are not replayed after it is switched on.
- Drawings passed over because their originator was not active, or their file not clean, are not
  given later.

**For the hand-over slice:** the consumer takes a drawing's originator from `drawings.owner_org_id`.
A slice that hands records to another company must move that column, or change this consumer.

## Controlled print of a drawing

`GET .../drawings/{drawingId}/revisions/{revisionId}/print` (`drawing:download`) returns a PDF made
for one person at one moment (`docs/design/cad-and-print.md` §5.2). It is stored nowhere. Each one is
a `drawing.printed` audit entry.

It is made from the **canonical copy** of the revision's file, in a compositor process of the API
(384 MiB, 30 s), one at a time and three waiting. The copy itself is made by the worker, so an
installation without `canonicalCopy` cannot print. A revision published before copies were made has
none: the issuing company's first print asks for it.

| Answer                                 | Meaning                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `422 DRAWING_CONVERSION_NOT_CONFIRMED` | A DXF is shared before its company confirmed the converted PDF (`…/conversion/confirm`).                                  |
| `409 DRAWING_PRINT_NOT_READY`          | The worker has not made the copy yet. If it stays, see the canonical copy job in `docs/runbooks/background-processes.md`. |
| `422 DRAWING_PRINT_UNAVAILABLE`        | Not a PDF, the copy failed, or the drawing is too large. The detail says which.                                           |
| `503 DRAWING_PRINT_BUSY`               | Too many at once.                                                                                                         |

## Run and test

```sh
pnpm --filter @pm/api exec vitest run document-control   # needs Docker for the integration test
```

## Troubleshooting

| Symptom                                             | Cause and fix                                                                                                                                                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `document control ref writes` test fails            | Every `ref` write outside the `ALLOWED` files in `ref-write.architecture.test.ts` is flagged, whatever the value. A slice that stores a number from `allocateNumber` adds its file there. The message names the file and line. |
| The check flags a `ref` that is not a record number | It reads syntax, not types. Rename the property, for example `clauseRef`.                                                                                                                                                      |
| `Document control has no registered record type`    | Add the type to `document-control.numbering.ts` before numbering it.                                                                                                                                                           |
| `SCOPE_MISMATCH` from numbering                     | The transaction is not `withScope` for that project.                                                                                                                                                                           |
| `PROJECT_CODE_MISSING` (422)                        | The project has no code. Set one, then retry.                                                                                                                                                                                  |
| Registry test says the module is not registered     | Add it to `MODULES` in `modules/registry.ts`, sorted by class name.                                                                                                                                                            |
