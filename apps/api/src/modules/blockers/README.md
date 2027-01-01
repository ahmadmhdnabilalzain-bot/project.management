# Blockers

The cross-party blocker register. Design: `docs/design/blocker-register.md`.

## Where to look

| Question                             | File                                                         |
| ------------------------------------ | ------------------------------------------------------------ |
| Who sees which blocker               | `blocker.visibility.ts`, `blocker.queries.ts`                |
| Who may take a life cycle step       | `blocker.lifecycle.rules.ts`, `blocker.lifecycle.service.ts` |
| Changing what a blocker says         | `blocker.editing.ts`                                         |
| Handing a blocker to another company | `blocker.reassignment.ts`                                    |
| One blocker, its history, the names  | `blocker.reading.ts`                                         |
| Files (photos) of a blocker          | `blocker.attachments.ts`                                     |
| Counts, and the list for an activity | `blocker.overview.ts`, `blocker.overview.repository.ts`      |
| Reporting a blocker past its date    | `blocker.late.job.ts`, `blocker.late.repository.ts`          |
| Calls into the approval engine       | `blocker.flow.ts`                                            |
| What a decision writes, who may      | `blocker.workflow.ts`, `blocker.reviewers.ts`                |
| The engine template                  | `blocker.chain.ts`, `blocker.registration.ts`                |
| What a step writes                   | `blocker.transitions.ts`                                     |
| Who is told, and what they are shown | `blocker.recipients.ts`, `blocker.describe.ts`               |
| Every read and write of the tables   | `blocker.repository.ts`                                      |

## Replay safety

Every step needs `Idempotency-Key`; the raise takes it optionally, because a blocker raised offline
is already safe to repeat by its `clientId`. Both run in the party scope, so a key used by one
company is refused to another (`blocker.commands.ts`).

## Lateness

The hourly job `blockers.late` lists open blockers past `needed_by` with the timer login (ids only),
then reports each inside its own project. `blocker_late_notices` holds one row per blocker, so it is
reported once; the row and the `blocker.late.v1` event are written together. A failure is logged as
"A late blocker could not be reported" with the blocker id, and the next run tries again.
