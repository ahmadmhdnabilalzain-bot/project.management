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

## When a hand-off fails

A `500` on a submit or a decision with `WORKFLOW_HOOK_FAILED` and `hook` `onStepOpened`,
`onReturned` or `onClosed` in the log: read the cause there. An automatic transmittal is never
repaired by hand; the person repeats the action.
