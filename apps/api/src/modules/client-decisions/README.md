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
- An approval needs a signature (`decision.signing.ts`). Signing a decision is not built, so an
  installation refuses every approval with `SIGNATURE_REQUIRED`; a return for other options goes
  through. Nothing reaches `decided` until the general way of signing fills that port.
- Who reads a sent decision is `decision.readers.ts` (design §2.9). A company without a sign-in
  gets no grant. A company that becomes a reader later gets the sent decisions when it becomes
  active (`readers-on-activation.consumer.ts`, consumer
  `client-decisions.share-decisions-on-activation`).
- While a decision is returned, or withdrawn after a return, the other companies read the version
  last sent (`decision.sent-version.ts`, column `sent_content`), on the record, the register, the
  history and in notifications. Their right to read is decided on that version too, discipline and
  location included: ask `asSentTo` first, then `mayView`. A file that has gone out cannot be taken
  off.
- Withdrawing a replacement that was sent lifts the mark on the decision it replaced.
- The engine's own decision route cannot name an option, so an approval through it
  is refused with `DECISION_ANSWER_REQUIRED`.
- "Overdue" is not a state and not a stored mark: it is read from the due date.
- The company asked may ask one question each time a decision is sent (`decision-question.service.ts`);
  the company that asked replies. The decision stays open, its due date stands, and deciding,
  sending back or withdrawing closes the question. The words are in the history.
- A due date left out comes from the programme (`decision.due-date.ts`): the planned start of the
  activity in the newest locked baseline less the lead time in working days. A typed date is `manual`
  and needs a reason; `null` on an edit takes the programme's date again. A new baseline moves the
  derived dates (`due-on-baseline.consumer.ts`).
- Reminders (`decision.reminder.job.ts`, hourly): at each of the project's offsets in working days
  before the due date, once, to those of the company asked who may decide. None while a question is
  open. A person who derives a date must see the progress of every activity it rests on.
- Not built: the overdue blocker, and notices of a question or a reply.
- The `overdue` filter asks the same question as the flag on each row; `overdue_since` is for
  the job that will raise the blocker, and nothing writes it yet.

| Symptom                                     | Where to look                                                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `404` for a colleague of another company    | Expected: they hold no grant on it.                                                                                      |
| `422 SIGNATURE_REQUIRED` on an answer       | Expected until a decision can be signed.                                                                                 |
| `422 DECISION_NOT_OPEN`                     | The decision is not in a state that allows this step.                                                                    |
| `422 DECISION_NO_ANSWERER`                  | Nobody of the company asked signs in with a role that decides.                                                           |
| `409` on a step                             | The row version is old: read the decision again.                                                                         |
| `422 REFERENCE_INVALID` on a link           | The record is missing or not viewable by this person; minutes, variations and deviations cannot be linked yet.           |
| A company that joined sees no sent decision | Its participant must be `active` with a login. Then the failed jobs of `client-decisions.share-decisions-on-activation`. |
| Others do not see a change to a decision    | Expected while it is returned: send it again.                                                                            |

## Figures and reads for other screens

`ClientDecisions` (`decision.reads.ts`, exported by the module) answers `summary`, `waiting` and
`forRecord`, each under the viewer's own company and role. `GET /client-decisions/summary` is the
same `summary`. A record link is only ever added to a draft, so `forRecord` also finds the record a
decision was raised from.

Search (`decision.search.ts`) finds a decision by its reference and titles. It reads the version
the company reads, so a title changed on a returned decision is found by nobody else until it is
sent again.

Not built: metrics.

## The dashboard card (W48)

`decision.widget.ts` answers the card from `ClientDecisions.board`, so it counts and lists only
what the caller's company holds and may read. It is wired in `modules/widget-sources.ts`, which
builds the reads itself: importing this Nest module there would bring its routes back on an
installation that has switched it off. Checked by `decision-widget.session.integration.test.ts`.
