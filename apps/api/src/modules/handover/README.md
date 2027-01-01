# Handover

The handover package of a project. Design: `docs/design/handover-and-taking-over.md`.
The product ends at handover (L-042, L-049): there is no defects period, final account or retention.

## Where to look

| To understand | Read |
| --- | --- |
| What may be done to an item, and by whom | `domain/item-rules.ts` |
| The standard list | `domain/checklist.ts` |
| The percentage and what blocks | `domain/meter.ts`, `handover-meter.service.ts` |
| Adding, changing, setting aside | `closeout-item.service.ts` |
| A submission and its evidence | `closeout-submission.service.ts` |
| The employer's attestations and the settings | `handover-attestation.service.ts`, `handover-settings.service.ts` |
| Tables, checks and row security | `persistence/schema.ts` |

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

## When something is refused

Every refusal carries a code (`HANDOVER_PROBLEM_CODES` in `@pm/contracts`). Every change has an
audit entry with the action `closeout_item.*`, `handover_attestation.*` or
`handover_settings.changed`. Each authorisation decision is logged as `Authorization decision`,
with the permission and the effect.
