# AI hints

Design: `docs/design/ai-review-hints.md`, ADR-0008 and RULINGS §8. This is slice M20-1a: the
switches, the check catalogue and the clause port. No run is made yet; that is M20-2a.

The switches, the budget and the statement are the assistant's own code
(`modules/assistant/settings`), set up with `hints.feature.ts`. The module needs `assistant`.

## What differs from the assistant

| Rule                                                             | Where                                              |
| ---------------------------------------------------------------- | -------------------------------------------------- |
| Off until switched on, for the installation and for each project | `hints.feature.ts`                                 |
| Budget 0 until set, and nothing can be switched on without one   | the same, and a check in the database              |
| A project is on only with its guest terms confirmed              | the settings service, and a check in the database  |
| A hint is shown only with its source clause                      | every catalogue entry names clauses (`catalogue/`) |

## The corpus

`corpus/code-corpus.port.ts` is where the words of a cited clause come from. Only an invented
corpus exists, for tests and the fake model. A real text loads only with a recorded written
permission (ADR-0008 H1). A check whose clause the corpus does not hold does not run.

## When something is wrong

| Symptom                           | Where to look                                                        |
| --------------------------------- | -------------------------------------------------------------------- |
| `AI_BUDGET_REQUIRED`              | `PUT /v1/ai-settings/hints` needs `monthlyBudgetMicroUsd` above zero |
| `AI_GOVERNMENT_APPROVAL_REQUIRED` | `AI_CLIENT_SECTOR`, which is `government` when unset                 |
| `AI_GUEST_TERMS_MISSING`          | the project needs `guestTermsConfirmed: true` once                   |
| Who changed a switch              | `audit_event` with action `ai.setting.changed`                       |
