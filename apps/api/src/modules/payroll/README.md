# Payroll

Design: [`docs/design/payroll.md`](../../../../../docs/design/payroll.md). The arithmetic is
`@pm/payroll`; this module keeps its results.

## What is here

| File                    | Holds                                                      |
| ----------------------- | ---------------------------------------------------------- |
| `payroll.schema.ts`     | `pay_run` and `pay_line`, private to the employing company |
| `pay-run.store.ts`      | Keeps a month's calculation and reads it back              |
| `pay-run.repository.ts` | The queries                                                |
| `line-figures.ts`       | What of a line is sealed, and in which form                |
| `pay-run.errors.ts`     | Every reason a run is refused                              |
| `payroll.module.ts`     | The switchable part `payroll`, which needs staff documents |

There is no route yet: `PayrollModule` only names the part in the module registry. The slice that
adds the routes provides `PayRunStore` there, decides who may calculate and read (`payroll:prepare`, `payroll:view`), and audits each read.

## Rules to keep

- No amount is a column. Parts, totals, blockers and warnings are sealed under the person's data
  key, bound to their row.
- A company pays only workers it both holds and employs. The database refuses any other.
- One run for each company and month. Its lines are replaced while it is `draft` or `calculated`,
  and frozen after that, in the database as well. The database also holds the order of the states.
- Erasing a person destroys their key: their line stays and its figures can no longer be read.

## When something fails

| Seen                                   | Look at                                            |
| -------------------------------------- | -------------------------------------------------- |
| `PayRunError` with `reason`            | `pay-run.errors.ts`; `workerIds` names the workers |
| Constraint `pay_run_closed`, `_frozen` | The run moved on; lines are no longer written      |
| `CryptoError` on reading               | The key service; the log names table, row and key  |
