# Company stamps placed by hand (M02-12b)

A person puts one of their own company's stamps on the current published revision of a drawing.

## Flow

1. `findPlace` checks the person, the stamp and the revision, then asks the renderer process
   whether anything is drawn where the box would stand. This runs outside the writing transaction
   and waits in the same line as print copies.
2. `place` holds the stamp, the drawing and the revision, checks everything again, and writes one
   row and one audit entry (`drawing_revision.stamped`).
3. The controlled print copy draws the rows whose `source_sha256` is the file being printed.

## Refusals and where they come from

| Answer | Cause |
| --- | --- |
| 401 `STEP_UP_REQUIRED` | The sign-in is older than five minutes. |
| 403 `FORBIDDEN` | The role lacks `stamp:apply` for this revision. |
| 422 `STAMP_STATE_INVALID` | Not the company's, not active, revocation asked, no current version, or the person is not a signatory. |
| 422 `REVISION_STATE_INVALID` | Not published, the drawing is void, or the file changed since the check. |
| 422 `STAMP_PLACE_TAKEN` | Something is drawn there, off the sheet, on another stamp, or the company's limit is reached. |
| 409 `STAMP_ALREADY_PLACED` | This stamp already stands on this page. |
| 503 `DRAWING_PRINT_BUSY` | Too many files are being drawn. |

## Limits

- Not a sealed signature event: the evidence is the row and the hash-chained audit entry.
- A revocation made after a stamp was placed does not take it off the drawing or its copies.
- No added strip: a sheet with no empty place cannot be stamped by hand.
