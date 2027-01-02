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
| `programme.errors.ts`     | The refusals, and those of the calculation mapped to them  |

The calculation itself is `@pm/schedule`. The module requires `progress`: it reuses its plan
resource, so the programme is read and written by the same companies as the baseline.

A change is all or nothing: the programme row is locked, the next state is calculated in memory,
and only rows that differ are written.
