# progress

Live progress: claims and their verification, and the live reads (overview, node list and S-curve).
Design: `docs/design/live-progress-report.md`.

| File                                                                    | Holds                                  |
| ----------------------------------------------------------------------- | -------------------------------------- |
| `progress.controller.ts`, `progress.service.ts`, `progress.commands.ts` | The claim and verification writes      |
| `progress-read.controller.ts`, `progress-read.service.ts`               | The overview and the node list         |
| `progress.resource.ts`, `progress.scope-loader.ts`                      | What the policy decides on, per leaf   |
| `series/`                                                               | The S-curve: read model, job and read  |
| `plan-values.ts`                                                        | Weekly curves and the locked calendar  |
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

## S-curve

`GET .../progress/s-curve` reads `progress_series_leaf`: one row per leaf with the weeks (ending
Friday) in which its claimed or certified figure changed. The roll-up to a package or the project
happens at read, so a change of weights or baseline needs no rebuild.

The planned values of all leaves on all weeks come from one pass (`plannedSeriesByNode`): never
plan a series with one `plannedPpmByNode` call per week. A past date counts a decision only when it
was taken by the end of that day in Dubai, in the curve and in the overview alike.

- The consumer `progress.series-builder` rebuilds a leaf from its whole ledger after each claim and
  certification, so a repeated or late event changes nothing.
- The job `progress.series-reconcile` rebuilds every leaf each day. It builds missing rows (there is
  no backfill in the migration).
- `PROGRESS_READMODEL_DRIFT` in the log: a row was wrong and the change behind it was over an hour
  old, or there was none. It is repaired. It is a hint, not a proof of a fault: look at the
  consumer's backlog and dead letters first, then at how the row was written.
- `PROGRESS_RECONCILE_FAILED`: one leaf could not be rebuilt. The next run tries again.
- A curve that lags a claim by more than a few seconds: look at the outbox and the dead letters of
  the consumer.

## Milestones and the countdown

`milestones/`: dated points of the project, kept by the main contractor, certified by the
consultant, read by both and the client. No amount of money exists here. The kind `handover` is the
one the countdown runs to; the count stops when it is certified (L-042). The forecast is the latest
carry-forward finish of the linked activities, else the date typed in. A certified milestone does
not change.

## Delay alerts

`alerts/`: the rules are pure functions in `@pm/progress` (`alerts.ts`); `evaluate-project.ts`
applies them to one project and holds the project's advisory lock, so two evaluators queue.

- **When:** on a claim, a certification, new weights or a locked baseline
  (`progress.alert-evaluator` consumer), on a milestone change (same transaction), and every hour
  from 06:00 to midnight in Dubai (`progress.alert-evaluation` job).
- **Life:** one open row per rule and subject. It is raised or escalated with
  `progress_alert.raised.v1`, and closes after two separate days without its condition with
  `progress_alert.cleared.v1`.
- **Who reads:** `alert-visibility.ts`, used by the list and the notifications alike. An activity's
  alert follows the activity; a milestone's or the project's is for those who see every activity.
- **Who is told:** `alert-audience.ts` (L-039), then filtered by the rule above.
- **Dates of an activity:** the programme's start and finish; where the baseline holds only a curve,
  the last day at nothing and the first day at the whole.
- **Not built:** the two rules about logged delays (there is no delay record yet), per-project rule
  settings, and the look-ahead list.

Troubleshooting:

- `PROGRESS_ALERTS_FAILED` in the log names the project; the next run tries again.
- An alert that does not close: its condition still holds, or it has had one clean day only
  (`clear_streak`, `last_clean_on`).
- A person who is not told: check their seat can read the alert, then their role in
  `alert-audience.ts`.

## Frozen reports

`reports/`: `POST .../progress-reports` seals one snapshot and one report per profile (design §5,
slice M04-7a). `gather` reads one repeatable-read state of the database, `freeze` writes it in the
idempotent transaction. The snapshot tables refuse every later change, for any role, and take no
row after the freeze has committed.

- The cut-off is taken after the first read: claims dated up to the data date and decisions up to
  today. A record committed later is a late entry.
- Tree and curve follow one rule: work claimed up to the data date, as certified when sealed. So
  the sealed curve dates a certified value by the work, not by the decision as the live curve does,
  and `certifiedAfterDataDate` names the activities certified later. Both are read from the ledger,
  never from the stored series.
- The hash is SHA-256 of the canonical JSON of the snapshot, in the order of `snapshot.ts`. The
  stored rows give the same hash again; that is the check for a report that looks wrong.
- Sealed sections: milestones and `certifiedAfterDataDate`. Daily-report, delay, look-ahead and open-item sections are
  **absent**, and absent never means "none".
- Review, certification, revisions and documents are not built (states: `Frozen` only).

## Demo seed

`seedDemoProgress` writes the configuration, the weight set and the locked baseline, which the
runtime role `pm_app` may not write: run it inside `withScope` on a provisioning connection.

**It must never run on a live installation.** Nothing in this module stops that: the guard belongs
to the demo loader (M01-2a), which has to refuse an installation that is not a demo before it
calls this function.
