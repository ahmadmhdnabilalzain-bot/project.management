# The project assistant

Design: `docs/design/project-assistant.md` and ADR-0008. This is slice M19-1a: the switches, the
budget, the model port with a fake, the tool executor and the answer. There is no route that asks a
question yet; conversations and the tools that read records come with M19-2a.

## How one turn runs

`turn/turn-runner.ts`: gate → budget reservation → model and tools in turns → composed answer →
the reservation is settled or released.

| Step    | File                     | What it guarantees                                                  |
| ------- | ------------------------ | ------------------------------------------------------------------- |
| Gate    | `gate.ts`                | Off for government clients, unless enabled, and until accepted      |
| Budget  | `budget/`                | No overshoot under concurrency; an unanswered model call is charged |
| Tools   | `tools/tool-executor.ts` | Only what the asker may read, capped in calls, rows, size and class |
| Answer  | `answer/compose.ts`      | No word of the model is shown; what cannot be shown is "not known"  |

## When something is wrong

| Symptom                                   | Where to look                                                                                                                             |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `ASSISTANT_NOT_ENABLED`                   | `GET /v1/ai-settings/assistant` and the project's switch; the accepted statement version                                                  |
| `AI_GOVERNMENT_APPROVAL_REQUIRED`         | `AI_CLIENT_SECTOR`, which is `government` when unset                                                                                      |
| `ASSISTANT_BUDGET_EXHAUSTED`              | `ai_budget_periods` for the month: `reserved`, `spent` and `overshoot` against `limit`                                                    |
| Reservations that stay                    | The job `assistant.budget-sweep` and `ai_budget_reservations` in state `reserved` past `expires_at`                                       |
| Who changed a switch, or what was charged | `audit_event` with an action starting `ai.`                                                                                               |

## Adding a tool

Implement `AssistantTool` (`tools/tool.ts`) over the owning module's own read port. List in
`requires` every permission the screen's route needs, take tenant, project and company from the
context only, give each record its data class, and open a short read-only transaction of your own.
