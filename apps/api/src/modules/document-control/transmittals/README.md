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

## Sending by hand

`POST /transmittals` and `/transmittals/from-list` (`transmittal.sender.ts`), with
`Idempotency-Key` and `transmittal:send`. The transmittal is born issued; there are no drafts. It
releases nothing: every company addressed must already hold each document listed, else
`TRANSMITTAL_RECIPIENT_NOT_ENTITLED`. The files that can be named are those of a submittal revision
and the sheet of a drawing revision (`transmittal-items.ts`); a CAD file cannot. The sender needs
to see each file within their own discipline and location limits.

## Issue for construction

A drawing revision published with the status code `IFC` (`construction-issue.ts`) goes, one
transmittal for each company, to the members of the publisher's live distribution lists that cover
its discipline and drawings; with none, to the main contractor. Publishing has already shared the
drawing with every company that signs in. The design takes the code from a project's suitability
list, which does not exist yet; freezing a baseline set, its other trigger, is not built.

## The register as a file

Export dataset `transmittals` (`transmittal.export.ts`): the screen's right, filters and reading
(`transmittal.list.ts`).

## What the send form offers

`GET /transmittal-choices` (`transmittal.choices.ts`) answers whom the company may address and the
newest 50 files that have left preparation, within the person's send limits; `q` searches numbers and
titles. The send checks every choice again, so a file offered may still be refused for a company
that does not hold it.

## The sheet

Each transmittal a person issues asks, in its own transaction, for a PDF of itself
(`transmittal-sheet.ts`, template `transmittal` v2); the worker makes it and files it on the
transmittal (`transmittal.attachments.ts` says who reads it). A transmittal the system issues alone
has no sheet. A job that failed says why in `grt_document_render_jobs.failure_code`.

A hand-over on paper has a second file, the print pack: a render job `send-pack` of the same
transmittal (`platform/documents/jobs/send-pack.ts`). It joins the sheet and the documents handed
over, after checking each against the hash on record. `SHEET_NOT_READY` means it waits for the sheet.

## When a hand-off fails

A `500` on a submit or a decision with `WORKFLOW_HOOK_FAILED` and `hook` `onStepOpened`,
`onReturned` or `onClosed` in the log: read the cause there. An automatic transmittal is never
repaired by hand; the person repeats the action.
