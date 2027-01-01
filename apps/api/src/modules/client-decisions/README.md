# Client decisions

`client-decisions` holds the log of what the client has to decide, with a date (design
`docs/design/client-decisions-and-owner-brief.md`, slices M17-1a and M17-2a): drafts with
their options, links and files, and their way to an answer through the approval engine.

- A decision is a GRT record: the company that asks holds it, and nobody else
  sees a draft. Row security decides that; `decision.access.ts` adds the role.
- No field takes an amount. `hasCostIfLate` is the whole cost fact, and a file
  with prices gets no role.
- A record is linked, or named as the source, only by a person who may view it,
  by the rule of the module that owns it (`decision.references.ts`).
- The due date is typed with a reason. It is not yet derived from the programme.

## From a draft to an answer

| Step                                       | Who                   | File                            |
| ------------------------------------------ | --------------------- | ------------------------------- |
| Send, send again, withdraw, replace        | The company that asks | `decision-lifecycle.service.ts` |
| Answer, ask for other options              | The company asked     | `decision-answering.service.ts` |
| Who may answer, and what the answer writes | The engine            | `decision.workflow.ts`          |

- The approval chain is `02.client_decision`, one step (`decision-chain.ts`).
- The engine's own decision route cannot name an option, so an approval through it
  is refused with `DECISION_ANSWER_REQUIRED`.
- "Overdue" is not a state and not a stored mark: it is read from the due date.
- Not built: the overdue blocker, reminders, and the pause for a question back.
- The `overdue` filter asks the same question as the flag on each row; `overdue_since` is for
  the job that will raise the blocker, and nothing writes it yet.

| Symptom                                  | Where to look                                                                                                  |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `404` for a colleague of another company | Expected: they hold no grant on it.                                                                            |
| `422 DECISION_NOT_OPEN`                  | The decision is not in a state that allows this step.                                                          |
| `422 DECISION_NO_ANSWERER`               | Nobody of the company asked signs in with a role that decides.                                                 |
| `409` on a step                          | The row version is old: read the decision again.                                                               |
| `422 REFERENCE_INVALID` on a link        | The record is missing or not viewable by this person; minutes, variations and deviations cannot be linked yet. |

## Figures and reads for other screens

`ClientDecisions` (`decision.reads.ts`, exported by the module) answers `summary`, `waiting` and
`forRecord`, each under the viewer's own company and role. `GET /client-decisions/summary` is the
same `summary`. A record link is only ever added to a draft, so `forRecord` also finds the record a
decision was raised from.

Not built: the dashboard widget (waits for M09-3a), search (waits for P-SEARCH) and metrics.
