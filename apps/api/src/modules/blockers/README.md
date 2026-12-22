# Blockers

The cross-party blocker register. Design: `docs/design/blocker-register.md`.

## Where to look

| Question                             | File                                                               |
| ------------------------------------ | ------------------------------------------------------------------ |
| Who sees which blocker               | `blocker.visibility.ts`, `blocker.queries.ts`                      |
| Who may take a life cycle step       | `blocker.lifecycle.rules.ts`, `blocker.lifecycle.service.ts`       |
| Who is told, and what they are shown | `blocker.recipients.ts`, `blocker.describe.ts`, `blocker.seats.ts` |
| Every read and write of the tables   | `blocker.repository.ts`                                            |

## Next commit

Raise and the life cycle steps take `Idempotency-Key` through the shared idempotency service, with
its `scope`, once that parameter is on `main` (P-ENG2 2a). Until then a repeated step is refused
as `STALE_VERSION`.
