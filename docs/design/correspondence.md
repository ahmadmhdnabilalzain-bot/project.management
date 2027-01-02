# Design: instructions, letters and memos (M02-14)

- **Status:** design of slice M02-14, following spec 02 §5.5 and design 02 DC-7.
- **Owner instructions:** L-016 (attachments), L-040 and L-041 (the consultant instructs, the review
  chain), L-061 (a subcontractor has no login), L-062 (no amounts), L-083 (the client side and the
  main consultants read what one company sends to another).
- **Not in this slice:** transmittals (DC-7, their own slice), secure links for people without an
  account, automatic notice periods (they come with the contract module in R2), and the instruction
  log of contractor to subcontractor (U-50, R2).

## 1. One record

A table `correspondence`, class GRT, record type `correspondence`. Four kinds:

| Kind                    | Series | Who writes it                            | To whom                        | Who else reads it                                |
| ----------------------- | ------ | ---------------------------------------- | ------------------------------ | ------------------------------------------------ |
| `engineer_instruction`  | `EI`   | PMC, lead, supervision or MEP consultant | a main or enabling contractor  | the client side and the main consultants (L-083) |
| `architect_instruction` | `AI`   | the same                                 | the same                       | the same                                         |
| `letter`                | `LTR`  | any company with a login                 | any other company with a login | only the companies it is copied to               |
| `memo`                  | `MEMO` | any company with a login                 | any other company with a login | only the companies it is copied to               |

A letter and a memo are private between the two companies and the ones named in "copy to". An
instruction is a project record, so it is copied to the readers of `readerCompanies` when it is
sent, and to a reader that joins later.

The developer does not issue instructions: spec 02 allows it only "when the contract says so", and
the contract register holds no such setting.

## 2. Number and references

- The number is given in the transaction that sends the record: `<SERIES>-<PROJECT>-<seq>`.
  A draft has none. A withdrawn record keeps its number.
- `repliesToId` links a record to the one it answers. It is a record the writer can read and that
  was sent to the writer's company or by it.
- `yourReference` is free text for what the writer cites: a clause, a drawing, a number from outside
  the platform.
- A letter may be marked a contractual notice, with the clause it is given under.

## 3. Life of a record

| State          | Meaning                                                          |
| -------------- | ---------------------------------------------------------------- |
| `draft`        | Only the writer's company sees it. Text and files can change     |
| `sent`         | Numbered, dated and fixed. The recipient reads it                |
| `acknowledged` | The recipient confirmed receipt                                  |
| `replied`      | The recipient sent a reply, and one was asked for or not         |
| `closed`       | The writer has no more to wait for                               |
| `voided`       | The writer withdrew it before it was acknowledged, with a reason |

| Command                            | Who                                     | From                              |
| ---------------------------------- | --------------------------------------- | --------------------------------- |
| `send`                             | writer, `correspondence:send`           | `draft`                           |
| `acknowledge`                      | recipient, `correspondence:acknowledge` | `sent`                            |
| `stateEffect` (instructions, once) | recipient                               | `acknowledged`, `replied`         |
| `reply`                            | recipient, `correspondence:create`      | `sent`, `acknowledged`, `replied` |
| `close`                            | writer, `correspondence:send`           | `acknowledged`, `replied`         |
| `void`                             | writer, `correspondence:send`           | `sent`                            |

**A reply is a record of its own.** It has its own number, files and acknowledgement, exactly as a
letter answering a letter does on paper. Sending a record whose `repliesToId` was sent **to** the
writer's company moves that record to `replied`. If it was not yet acknowledged, the reply is also
its acknowledgement: nobody answers what they have not received. There is no second text box on the
original.

**An instruction's effect.** The recipient states whether it affects cost and whether it affects
time: two yes-or-no facts, never an amount. Both flags are read by
everyone who reads the record, as the cost and time effect of a request for information already
are (RULINGS §32): a flag says that money is involved, not how much.

An instruction cannot be closed before its effect is stated: closed is final, so the effect could
never be recorded after it. While no answer is asked for, or once one is given, stating the effect
waits in the recipient's My Work.

## 4. Dates and receipts

All are set by the server and never edited (AC-38):

- `sentAt`: when it was sent.
- `firstViewedAt`: the first time a person of the recipient company opens it.
- `acknowledgedAt`, with the person.
- `acknowledgeBy`: two working days after sending, by the project's calendar.
- `replyBy`: optional, chosen by the writer, not before the day of sending.

Late is derived, never stored. A late acknowledgement and a late reply show on the record, in the
log and in My Work of the recipient. A reminder and an escalation to the writer's manager need the
recurring job of the platform and are not built in this slice.

The acknowledgement records the person and the time. The drawn signature of U-14 is not built in this
slice.

## 5. Security

- GRT: the writer holds `originator`, the recipient `addressee` from the sending, everybody else a
  `copy`, which writes nothing.
- A trigger holds the course: who may move a record on, what each move records, and that what was
  sent never changes.
- Files hang on the record. The writer adds and removes them while it is a draft. A record is not
  sent while a file has not passed its check.
- Every free text passes the money guard. The audit log keeps states and dates, never words.
- Row security opens a record to a company; a person's trade and places narrow it further. That
  rule is applied to the log, to the record and to every linked record in a thread. Answering a
  record moves it, so the person needs the right to see it, to answer it and to confirm receipt.
- The log carries no text: a recipient reads the words by opening the record, which stamps the
  first view.
- Events carry ids only.

## 6. Screens

One area "Correspondence" under document control: the log with filters (kind, state,
waiting for us, late, cost or time effect), the record with its thread (what it answers and what
answers it), and the form of a draft. English and Arabic, 390 to 1440 px. The example page
"Letters and notices" goes.
