# Transmittals

The record that a document passed from one company to another (design 02 §2.8, U-43). Class GRT:
the sender holds it and the company addressed reads it.

## Where an automatic one comes from

`submittals/submittal-transmittals.ts`, called by the submittal's workflow hooks in the
transaction of the hand-off. If the transmittal cannot be written, the hand-off does not happen.

| Moment                                        | Trigger               |
| --------------------------------------------- | --------------------- |
| A step opens for another company              | `submit` or `forward` |
| A step opens for the submitting company again | `return`              |
| A decision ends the round                     | `return`              |

Nothing is written inside one company, for a reassignment, or for a withdrawal.

Its items are the files of the revision **as uploaded**. The stamped copies are made after the
hand-off and are not listed yet.

## Reading and receipts

`GET /transmittals`, `GET /transmittals/{id}`, `POST /transmittals/{id}/acknowledge`
(`transmittal.service.ts`). Row security shows a company what it sent and what is addressed to it;
anything else is a `404`. A person's discipline and location limits apply to the submittal revision
passed on (`transmittal.access.ts`). Whether a role reads the register at all is the permission
matrix: a site engineer reads it, and neither sends nor acknowledges. The database refuses an
acknowledgement in any name but that of the person the request acts for
(`transmittal_acknowledged_by_another`).

The first `GET` of the detail by the company addressed writes `first_viewed_at`; a suspended
company only reads. An acknowledgement is written once, and audited once.

## Distribution lists

`/distribution-lists` (`distribution-list.service.ts`): a company's own list of whom it sends what,
class PRV, so no other company sees it. Reading and changing need `transmittal:create`. A member is
another company of the project that is active and signs in (`addressees.ts`). A list is retired,
never deleted; its members are replaced with each change.

## When a hand-off fails

A `500` on a submit or a decision with `WORKFLOW_HOOK_FAILED` and `hook` `onStepOpened`,
`onReturned` or `onClosed` in the log: read the cause there. An automatic transmittal is never
repaired by hand; the person repeats the action.
