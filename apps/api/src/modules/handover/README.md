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

## The taking-over certificate (`toc/`)

- The main contractor creates and requests it (the one the primary main contract names, when it
  names one); the inspecting consultant inspects, records the date
  of completion and recommends under a signature; the issuer the contract form names certifies
  under a signature (`toc/domain/issuer.ts`). The chain is `toc/toc-chain.ts`.
- The gate (`toc/domain/gate.ts`) reads what the meter reads. It runs at the request and again at
  certification, under the project's gate lock (`platform/database/project-gate-lock.ts`). A new
  writer that can leave a taking over less ready takes that lock shared (`handover.gate-lock.ts`),
  before any row lock.
- `toc` is read by the whole project. A signature can hang only on a granted record, so
  `toc_signing_record` (same id) is held by the requester, the consultant, the issuer and the
  developer.
- Who recommends does not also certify, so the consultant needs two people where it is the Engineer.
- A certified or withdrawn certificate is refused any change by the database.
- The resident engineer inspects and recommends; the lead design manager only where no supervision
  consultant is appointed. A recommendation is offered only where somebody else can still certify.
- A certificate is withdrawn up to the recommendation. A recommended one also when its consultant
  or issuer can no longer act.
- A signature binds the list of outstanding items as certified: a change under way is waited for.
- Once the works are taken over, no attestation is taken back. A later error is an outstanding item.

## When something is refused

Every refusal carries a code (`HANDOVER_PROBLEM_CODES` in `@pm/contracts`). Every change has an
audit entry with the action `closeout_item.*`, `handover_attestation.*`,
`handover_settings.changed` or `toc.*`. Each authorisation decision is logged as `Authorization decision`,
with the permission and the effect.
