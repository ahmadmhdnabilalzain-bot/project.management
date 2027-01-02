# AI hints

Design: `docs/design/ai-review-hints.md`, ADR-0008 and RULINGS §8. Built so far: the switches, the
check catalogue and the clause port (M20-1a), the runs (M20-2a) and what a person does with a
hint (M20-3a).

The switches, the budget and the statement are the assistant's own code
(`modules/assistant/settings`), set up with `hints.feature.ts`. The module needs `assistant` and `document-control`.

## What differs from the assistant

| Rule                                                             | Where                                              |
| ---------------------------------------------------------------- | -------------------------------------------------- |
| Off until switched on, for the installation and for each project | `hints.feature.ts`                                 |
| Budget 0 until set, and nothing can be switched on without one   | the same, and a check in the database              |
| A project is on only with its guest terms confirmed              | the settings service, and a check in the database  |
| A hint is shown only with its source clause                      | every catalogue entry names clauses (`catalogue/`) |

## A run

1. `runs/hint-run.service.ts` checks the switches and the caller, takes the person's hourly
   allowance (`hint-rate.ts`), sets the money aside, and writes the run with its event.
2. `runs/hint-run.consumer.ts` reads the switches and the file again as the company that asked,
   renews the reservation, reads the file and calls the model with no transaction open.
3. `runs/hint-validator.ts` drops what does not cite a supplied clause or speaks of money.

Only the fake model exists (`review/fake-review.adapter.ts`), and the gates in `hint-gates.ts`
refuse any model outside the process and any corpus that is not invented. An uploader asks on a
draft of their company; a reviewer only while the company's review step is open, and reads those
hints only for that long. Every run and hint is seen by its owning company alone.

## What a person does with a hint

`actions/hint-action.service.ts`. Every action reads the hint through `runs/hint-reading.ts`, so it
is open only to who reads the hint now.

| Action   | Effect                                                                         |
| -------- | ------------------------------------------------------------------------------ |
| dismiss  | Set aside; only the company that holds it ever knows                           |
| address  | A sender marks a hint on its own files as dealt with                           |
| adopt    | A reviewer's own draft comment, through the comment write path and money guard |
| feedback | `useful` or `wrong`, with a reason from a closed list and no free text         |

A sender's hint never becomes a comment. An adopted comment carries `aiAssisted` and an opaque
reference to the hint, which no other company can open.

## The corpus

`corpus/code-corpus.port.ts` is where the words of a cited clause come from. Only an invented
corpus exists, for tests and the fake model. A real text loads only with a recorded written
permission (ADR-0008 H1). A check whose clause the corpus does not hold does not run.

## Switching checks off

- The administrator switches a check off or on in the settings (`ai_hint_check_states`).
- The installation's own verdicts switch one off: 20 in 30 days, 60% of them "wrong" or set aside
  (`monitoring/`). The count is `ai_hint_check_verdicts`, which holds no words and no company.
- `killed` is the kill switch of one check: it also hides what the check already said. The kill
  switch of all hints is the installation switch. Both are rows, read at every use, so neither
  needs a restart and nothing stored is deleted.
- When the verdicts switch a check off, the host administrators get a notice
  (`monitoring/check.notifications.ts`, event `ai_hint_check.suppressed.v1`).
- `evaluation/score.ts` scores labelled results against the accuracy gate.

## When something is wrong

| Symptom                           | Where to look                                                        |
| --------------------------------- | -------------------------------------------------------------------- |
| `AI_BUDGET_REQUIRED`              | `PUT /v1/ai-settings/hints` needs `monthlyBudgetMicroUsd` above zero |
| `AI_GOVERNMENT_APPROVAL_REQUIRED` | `AI_CLIENT_SECTOR`, which is `government` when unset                 |
| `AI_GUEST_TERMS_MISSING`          | the project needs `guestTermsConfirmed: true` once                   |
| Who changed a switch              | `audit_event` with action `ai.setting.changed`                       |
| A run stays `queued`              | the worker, its `AI_CLIENT_SECTOR`, and consumer `hints.run`         |
| A run ends `unavailable`          | its `unavailableReason`; audit `ai_review_hints.unavailable`         |
| A run ends `completed`, no hints  | `dropped_count` of the run: candidates without a supplied clause     |

A request over several files takes money one file at a time. When it runs out part way, the
answer is still 200 and lists every file: those queued, and those ended `unavailable` with
reason `budget`, which cost no place of the hourly allowance. When not one fits, the request is
refused with `AI_HINT_BUDGET_EXHAUSTED`. A model call that fails is logged by error class and
code with the run id, never its message.

The words of a hint name no code, clause or standard (`runs/code-mentions.ts`): the reference
shown beside it is filled from the corpus, so a hint that names one itself is dropped.
