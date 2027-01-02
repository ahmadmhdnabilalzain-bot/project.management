# The project assistant

Design: `docs/design/project-assistant.md` and ADR-0008. Slices M19-1a and M19-2a: the switches,
the budget, the model port with a fake, the tool executor, the answer, and each person's
conversations. Without a model the assistant says it cannot be asked.

## The outside model

Set `AI_MODEL_ID`, `AI_MODEL_API_KEY`, `AI_MODEL_INPUT_PRICE` and `AI_MODEL_OUTPUT_PRICE`
(micro-US-dollars per million tokens), all four or none, and `AI_PROCESSING_PROFILE=consented_global`.
Unset, the profile is `uae_only` and nothing leaves. The sector and the switches apply as before.

Contact details, identity numbers, amounts of money and people's names are replaced before a request
leaves and put back in the reply (`model/without-personal-data.ts`): shapes in
`model/text-shapes.ts`, names in `model/name-index.ts`, put together by
`model/find-personal-data.ts`. The names are those of every account, and of
attendees and assignees without one in the minutes the asker may read. **Not found: any other
person without an account, and an amount written only in words.** A failed call is logged as status,
error type and request id (`Assistant model unavailable`), never with what was sent. A call the
library sends a second time is booked twice.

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
retention of 0 the rows exist only while the turn runs.
