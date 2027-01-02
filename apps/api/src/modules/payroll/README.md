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
| `pay-run.controller.ts` | The company routes of a month's run                        |
| `pay-run.service.ts`    | Reading a run, and taking a step, both audited             |
| `pay-run.steps.ts`      | Who may take which step, without a database                |
| `pay-run.actor.ts`      | The person and company a request acts for                  |
| `pay-profile.*`         | Pay terms: revisions, the sealed wage, list and save       |
| `pay-calculation.*`     | A month from terms and gate records; `days.ts` is pure     |
| `pay-rules.ts`          | The figures of a month from the released labour pack       |
| `payroll.module.ts`     | The switchable part `payroll`, which needs staff documents |

## Routes and who takes each step

All are company routes under `/v1/organisations/{organisationId}/pay-runs/{month}`.

| Route                         | Permission        | Held by, in the company                                 |
| ----------------------------- | ----------------- | ------------------------------------------------------- |
| `GET`                         | `payroll:view`    | Contractor HR (payroll), finance manager, WPS submitter |
| `POST submit`                 | `payroll:prepare` | Contractor HR (payroll)                                 |
| `POST approve`, `POST return` | `payroll:approve` | Finance manager                                         |

Pay terms and the calculation:

| Route                                | Permission        |
| ------------------------------------ | ----------------- |
| `GET pay-profiles`                   | `payroll:view`    |
| `PUT pay-profiles/{workerId}`        | `payroll:prepare` |
| `POST pay-runs/{month}/calculate`    | `payroll:prepare` |

A suspended company gets none of the three. A working day without a gate record blocks its line:
leave and confirmed absences arrive with later slices.

## Rules to keep

- Marking a run sent copies its sealed lines to `pay_line_sent` (a database trigger). A later
  calculation after a bank rejection replaces the lines; the copy is never changed.
- No amount is a column. Parts, totals, blockers and warnings are sealed under the person's data
  key, bound to their row.
- A company pays only workers it both holds and employs. The database refuses any other.
- One run for each company and month. Its lines are replaced while it is `draft` or `calculated`,
  and frozen after that, in the database as well. The database also holds the order of the states.
- Pay terms are only added, never edited. Whoever ever added terms of a person on the run does
  not approve it.
- Who worked out or submitted a run does not approve it. The service refuses it, and so does the
  database (`pay_run_second_person`).
- Erasing a person destroys their key: their line stays and its figures can no longer be read.

## When something fails

| Seen                                   | Look at                                            |
| -------------------------------------- | -------------------------------------------------- |
| `PAY_RULES_UNVERIFIED`                 | Production, and the labour pack is not checked yet |
| A line blocked `day_unaccounted`       | No gate record for a working day of that worker    |
| `PAY_RUN_TOO_MANY_RECORDS`             | `SWIPES_PER_PROJECT` in `pay-calculation.service`  |
| `PayRunError` with `reason`            | `pay-run.errors.ts`; `workerIds` names the workers |
| Constraint `pay_run_closed`, `_frozen` | The run moved on; lines are no longer written      |
| `PAY_RUN_*` problem code               | `pay-run.steps.ts`: the state or the person        |
| `CryptoError` on reading               | The key service; the log names table, row and key  |
