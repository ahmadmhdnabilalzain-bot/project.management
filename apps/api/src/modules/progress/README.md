# progress

Live progress: claims and their verification, and the live reads (overview and node list).
Design: `docs/design/live-progress-report.md`.

| File                                                                    | Holds                                  |
| ----------------------------------------------------------------------- | -------------------------------------- |
| `progress.controller.ts`, `progress.service.ts`, `progress.commands.ts` | The claim and verification writes      |
| `progress-read.controller.ts`, `progress-read.service.ts`               | The overview and the node list         |
| `progress.resource.ts`, `progress.scope-loader.ts`                      | What the policy decides on, per leaf   |
| `*.repository.ts`                                                       | All SQL                                |
| `weight-set.controller.ts`, `weight-set.service.ts`                     | Draft, edit and activate weight sets   |
| `plan.resource.ts`, `plan-tree.ts`, `plan.commands.ts`                  | Whose the plan is, its tree, its lock  |
| `baseline/`                                                             | CSV import: parsers, checks, writer    |
| `baseline/baseline.*.ts`                                                | Submit, no-objection, lock, receipt    |
| `baseline-lock.ts`                                                      | Locks a baseline with its calendar     |
| `demo-seed.ts`                                                          | The demo progress of the nine packages |

## Reads

Both reads probe the ledger and the planned curves node by node, so their cost follows the number
of nodes and not the length of the history. A statement that still runs out of time answers
`503 SERVICE_UNAVAILABLE` and is logged.

The working days of the linear plans are counted once per request, from the earliest start to the
latest finish, and each leaf looks its own up (`plannedPpmByNode`). The calendar is the one stored
with the locked baseline, never the tenant's calendar of today.

## Demo seed

`seedDemoProgress` writes the configuration, the weight set and the locked baseline, which the
runtime role `pm_app` may not write: run it inside `withScope` on a provisioning connection.

**It must never run on a live installation.** Nothing in this module stops that: the guard belongs
to the demo loader (M01-2a), which has to refuse an installation that is not a demo before it
calls this function.
