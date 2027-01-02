# Exports

A list as a file (P-DOC2, ADR-0017). Every export is a job of the person who asked for it.

## Flow

1. `POST /v1/projects/{projectId}/exports` checks the module switch, the list's right and its
   filters, writes the job, an audit line and `document.export_requested.v1`.
2. The consumer `documents.export` reads the person's seat again, as sign-in does, then reads the
   list with the screen's own code, writes the file and stores it.
3. `GET .../{exportId}` and `.../download` ask for the right again. The download gives a link that
   lasts 60 seconds. It is refused (`403`) to a suspended company, and once the person's roles or
   limits are no longer those the file was made with.
4. The file expires after 7 days. The job `exports.cleanup` (every 15 minutes) deletes it, and marks
   failed a job that was not finished within an hour.

A job is visible to its requester only. Anyone else gets `404`.

## Limits

| Limit                                     | Value            |
| ----------------------------------------- | ---------------- |
| Requests of one person in an hour (`429`) | 30               |
| Waiting jobs of one company (`429`)       | 50               |
| Rows, XLSX and PDF                        | 50,000 and 1,000 |
| File size                                 | 100 MB           |
| Exports a worker makes at once            | 1                |

Requests of one company in one project take turns, so two never both get the last place. The
company's other projects are counted just before: requests made in two projects at the same moment
may both pass. A job is left to the worker that holds its lease; the cleanup also removes the file a
dead worker stored and never recorded.

Measured on 4 cores: 50,000 rows of the request register took 20 s and about 450 MB of
memory above the worker's own, which is why a worker makes one export at a time (its limit is
1280 MiB).

## Adding a list

1. Move the screen's reading into a function that the route and the export both call.
2. Implement `ExportDataset` next to it. Never repeat a right or a money rule there.
3. Add the id to `EXPORT_DATASETS` in `@pm/contracts` and wire it in `modules/export-datasets.ts`.
4. Test through real sessions: each party, the refused ones, and what the file must not hold.

A list may add lines above its rows (`notes`) and further sheets (`more`). One that does must name
`formats: ['xlsx']`, because the PDF template prints neither.

## When an export fails

`document_export_jobs.failure_code` says why.

| Code                      | Meaning                                                       |
| ------------------------- | ------------------------------------------------------------- |
| `EXPORT_ACCESS_LOST`      | The person lost the seat or the right before the worker came. |
| `DOCGEN_STALLED`          | Not finished within an hour; every retry has run. Ask again.  |
| `DOCGEN_EXPORT_TOO_LARGE` | More rows or bytes than an export holds. Filter the list.     |
| `SOURCE_GONE`             | The job row is gone.                                          |

Other codes come from the renderer or storage; the job id is the correlation id.
