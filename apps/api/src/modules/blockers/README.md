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
| Who is told, and what they are shown | `blocker.recipients.ts`, `blocker.describe.ts`               |
| Every read and write of the tables   | `blocker.repository.ts`                                      |

## Replay safety

Every step needs `Idempotency-Key`; the raise takes it optionally, because a blocker raised offline
is already safe to repeat by its `clientId`. Both run in the party scope, so a key used by one
company is refused to another (`blocker.commands.ts`).
