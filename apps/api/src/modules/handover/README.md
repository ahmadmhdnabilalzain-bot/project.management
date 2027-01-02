# Handover

The handover package of a project. Design: `docs/design/handover-and-taking-over.md`.
The product ends at handover (L-042, L-049): there is no defects period, final account or retention.

## Where to look

| To understand                                | Read                                                              |
| -------------------------------------------- | ----------------------------------------------------------------- |
| What may be done to an item, and by whom     | `domain/item-rules.ts`                                            |
| The standard list                            | `domain/checklist.ts`                                             |
| The percentage and what blocks               | `domain/meter.ts`, `handover-meter.service.ts`                    |
| Adding, changing, setting aside              | `closeout-item.service.ts`                                        |
| A submission and its evidence                | `closeout-submission.service.ts`                                  |
| The employer's attestations and the settings | `handover-attestation.service.ts`, `handover-settings.service.ts` |
| Waiving and reopening                        | `closeout-exception.service.ts`                                   |
| Review and waiver: templates, deciders       | `review/`                                                         |
| Tables, checks and row security              | `persistence/schema.ts`                                           |
| Issuing the package by transmittal           | `handover-package-issue.service.ts`                               |

## Rules that hold

- A provider does not move its own due date: it asks (`due-date-requests`), and the item's
  reviewer decides on the approval engine (`04.closeout_due_date`). A submission, a moved date, a
  changed provider, an item set aside or a waiver request withdraws a request that waits.
- Subcontractors and suppliers have no login (L-061). The main contractor provides their items and
  names them on the record.
- A submission is history. The application login can write only its outcome, and cannot delete a
  round, a file of a round or an item.
- Files of an item are added by its provider alone, and only while it takes files.
- As-built drawings are linked from the drawing register, through
  `platform/as-built/as-built-drawings.ts`, never copied. While the register is switched off, none
  can be linked.
- No table holds an amount, and every typed text passes the money guard.
- Every party reads the whole package: a discipline or place limit does not narrow
  `closeout:view` or `toc:view`. It narrows every write, by the item's discipline.
- Nobody of the contractor's side reviews, also when the company holds a consultant appointment.
- A review is a step of the approval engine (`04.closeout_review`), decided on
  `recordWorkflowDecision` with the step the item's detail names for the caller. A returned item
  goes round again on the same instance, and each round keeps its cycle.
- An accepted item only becomes `reopened`, a waived item never changes, and a decided round or
  waiver is history: database triggers.
- A waiver is asked for on a required item that is still to be provided, and the employer approves
  it (`04.closeout_waiver`), never the person who asked. It is a record of its own
  (`closeout_waiver`), because the engine keeps one chain of one template per record. A submission
  or setting the item aside withdraws a waiver that still waits.
- Reopening is for an accepted item, by a consultant, with a reason. The next review starts with
  the next submission, on an instance that follows the accepted one.
- A contractor does not choose who reviews its evidence, nor move its own due date. Every move of a
  due date is kept on the item (`closeout_item_due_change`), because the audit log keeps digests.
- The as-built drawings that count are the provider's own, which the reviewer holds a grant on.
- A company that has left (no appointment stands; a suspended one has not left) has its item handed
  to another by the host, with `closeout:admin` and nothing else changed.
- When the reviewer of an item is suspended or gone, a submission goes to the one other consultant.
  With none or several, it is refused until the consultant or the host chooses one.
- Only the host changes the settings, whoever else holds `closeout:admin`. A consultant that hosts
  does the host's tasks without the employer role.
- What a decider writes (on a return, a waiver or a due date) is told to the provider, the client
  side and the consultants only. Another contractor sees the outcome and no comment.
- A reviewer that left the project is shown as not appointed.

- Nobody chosen means the lead consultant, else the supervision consultant, by an appointment
  that stands. A stand-in is one of those two, or the MEP consultant for a services item.
- A route on one item reads it before the idempotency key, so a person limited to a discipline
  is judged on that item's discipline, also at a replay.
- The contractor's side does not change an item's reviewer, due date or discipline once set.
- The package list is read by keyset on the reference (`limit`, `cursor`).

## Issuing the package

- A main contractor issues **its own package**: the items its company provides, once the required
  ones are accepted or waived and at least one is accepted, by a person who may submit close-out and
  create and send a transmittal. With two main contractors, each issues its own. The caller names no
  item. Items that a company which is not a main contractor provides are in no package yet: that is the
  next slice (design 4.5).
- It goes to the employer, and optionally its project manager, who sign in. Nobody else is
  addressed: a company without a login has no way to receive it, and external links are not built.
- The files are those of each accepted item's accepted round, sent `for_record` by one transmittal
  through `platform/record-issue`, in the same transaction. Document control decides who may
  receive each file: a close-out file is read by the whole project, an as-built drawing only by a
  company that was given it (`TRANSMITTAL_RECIPIENT_NOT_ENTITLED` refuses the whole issue).
  A close-out file is listed and printed with its item's reference, title and round; a drawing
  with the register's own number, title and revision.
- A person limited to some disciplines does not issue: the package is the company's whole one.
- An issue is never changed (database trigger); the same company's next one supersedes it, and a
  foreign key refuses any other. The list names the company of each. It keeps each file's
  round, version and SHA-256, and the SHA-256 over the sorted lines `item ref:round:file hash`.
- A file confirmed before hashes were kept for shared files cannot be sent (`REFERENCE_INVALID`):
  reopen its item and submit it again.
- One issue carries at most 500 files, what a transmittal sheet lists (`PACKAGE_TOO_LARGE`).

## When something is refused

Every refusal carries a code (`HANDOVER_PROBLEM_CODES` in `@pm/contracts`). Every change has an
audit entry with the action `closeout_item.*`, `handover_attestation.*`,
`handover_settings.changed` or `handover.package_issued`. Each authorisation decision is logged as
`Authorization decision`, with the permission and the effect.
