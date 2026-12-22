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
