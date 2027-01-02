# The project assistant

Design: `docs/design/project-assistant.md` and ADR-0008. Slices M19-1a and M19-2a: the switches,
the budget, the model port with a fake, the tool executor, the answer, and each person's
conversations. No real model is wired in; without one the assistant says it cannot be asked.

## How one turn runs

`chat/ask.service.ts` opens and closes the turn; `turn/turn-runner.ts` runs it: gate → budget reservation → model and tools in turns → composed answer →
the reservation is settled or released.

| Step   | File                     | What it guarantees                                                  |
| ------ | ------------------------ | ------------------------------------------------------------------- |
| Gate   | `gate.ts`                | Off for government clients, unless enabled, and until accepted      |
| Budget | `budget/`                | No overshoot under concurrency; an unanswered model call is charged |
| Tools  | `tools/tool-executor.ts` | Only what the asker may read, capped in calls, rows, size and class |
| Answer | `answer/compose.ts`      | No word of the model is shown; what cannot be shown is "not known"  |

## When something is wrong

| Symptom                                   | Where to look                                                                                       |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `ASSISTANT_NOT_ENABLED`                   | `GET /v1/ai-settings/assistant` and the project's switch; the accepted statement version            |
| `AI_GOVERNMENT_APPROVAL_REQUIRED`         | `AI_CLIENT_SECTOR`, which is `government` when unset                                                |
| `ASSISTANT_BUDGET_EXHAUSTED`              | `ai_budget_periods` for the month: `reserved`, `spent` and `overshoot` against `limit`              |
| Reservations that stay                    | The job `assistant.budget-sweep` and `ai_budget_reservations` in state `reserved` past `expires_at` |
| Who changed a switch, or what was charged | `audit_event` with an action starting `ai.`                                                         |

## Adding a tool

Implement `AssistantTool` (`platform/assistant-tools/tool.ts`) over the owning module's own read port. List in
`requires` every permission the screen's route needs, take tenant, project and company from the
context only, give each record its data class, and open a short read-only transaction of your own.

A tool is registered at start-up by the module that owns the records, on `AssistantTools`
(`platform/assistant-tools/`), which is how this module reads without importing them.

## Conversations and who reads them

Rows are narrowed by tenant, project, company, seat and person (`owner_user_id`): colleagues
share a seat, so the seat alone would not keep them apart. `chat/conversation.service.ts` relies
on that and adds no filter of its own.

The job `assistant.retention-purge` calls `assistant_purge_expired`, a definer function owned by
`pm_assistant_purge`, which removes conversations older than the tenant's retention. With a
retention of 0 the rows exist only while the turn runs. The
platform's idempotency store then keeps the key and a digest of the request, never a word of it, so
a retry is told `ASSISTANT_ANSWER_NOT_KEPT` and is not asked or charged again.

A retry with the key of a turn that a crash left `running` closes it as `unavailable` once it is
older than the reservation, and answers with that.
