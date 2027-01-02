# programme

The programme written in the app: activities, links, calendars, and the calculated dates, float
and critical path. Design: `docs/design/programme.md`.

| File                      | Holds                                                      |
| ------------------------- | ---------------------------------------------------------- |
| `programme.controller.ts` | The three routes: read, start, change                      |
| `programme.service.ts`    | Version check, references, write and audit                 |
| `programme.state.ts`      | A change applied to a programme, and its calculation. Pure |
| `programme.repository.ts` | All SQL                                                    |
| `programme-owner.*.ts`    | Naming another owner once the owner is no main contractor  |
| `programme.access.ts`     | Which company reads a programme and which writes it        |
| `version.*.ts`            | Saved versions and what has moved since one                |
| `look-ahead.*.ts`         | The coming weeks, and what holds each activity             |
| `weekly-plan.*.ts`        | Commitments per week and percent plan complete             |
| `held.queries.ts`         | What an own-company view is told of the work before it     |
| `programme.errors.ts`     | The refusals, and those of the calculation mapped to them  |
| `programme.writer.ts`     | Calendars and the rows that differ                         |
| `import.*.ts`             | Import of a programme file and writing it back             |
| `programme.file.ts`       | The programme as a file built from modelled values         |
| `baseline.file.ts`        | The programme rolled up to the M04 baseline file. Pure     |

The calculation itself is `@pm/schedule`. The module requires `progress`: it reuses its plan
resource, so the programme is read and written by the same companies as the baseline.

A change is all or nothing: the programme row is locked, the next state is calculated in memory,
and only rows that differ are written.

## Files

- Only the company that owns the programme imports, and it alone writes a file back: the stored
  file may hold costs. The import record is private to the uploading company (PRV), and the file is
  reached only through it.
- A file is taken whole or not at all; the report names places and codes, never text of the file.
- Project XML holds one constraint, so the primary one is written and the response header
  `x-pm-constraints-not-kept` names the activities that had a second.
