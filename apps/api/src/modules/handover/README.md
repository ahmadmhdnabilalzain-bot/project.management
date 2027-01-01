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
| Review: template, reviewers, decision        | `review/`                                                         |
| Tables, checks and row security              | `persistence/schema.ts`                                           |

## Rules that hold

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
- An accepted item only becomes `reopened`, and a decided round never changes: database triggers.
- A contractor does not choose who reviews its evidence, nor move its own due date. Every move of a
  due date is kept on the item (`closeout_item_due_change`), because the audit log keeps digests.
- The as-built drawings that count are the provider's own, which the reviewer holds a grant on.
- A company that has left (no appointment stands; a suspended one has not left) has its item handed
  to another by the host, with `closeout:admin` and nothing else changed.
- When the reviewer of an item is suspended or gone, a submission goes to the one other consultant.
  With none or several, it is refused until the consultant or the host chooses one.
- Only the host changes the settings, whoever else holds `closeout:admin`. A consultant that hosts
  does the host's tasks without the employer role.

## When something is refused

Every refusal carries a code (`HANDOVER_PROBLEM_CODES` in `@pm/contracts`). Every change has an
audit entry with the action `closeout_item.*`, `handover_attestation.*` or
`handover_settings.changed`. Each authorisation decision is logged as `Authorization decision`,
with the permission and the effect.
