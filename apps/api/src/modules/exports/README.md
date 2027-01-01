# Exports

A list as a file (P-DOC2, ADR-0017). Every export is a job of the person who asked for it.

## Flow

1. `POST /v1/projects/{projectId}/exports` checks the module switch, the list's right and its
   filters, writes the job, an audit line and `document.export_requested.v1`.
2. The consumer `documents.export` reads the person's seat again, as sign-in does, then reads the
   list with the screen's own code, writes the file and stores it.
3. `GET .../{exportId}/download` asks for the right again and gives a link that lasts 2 minutes.
   The file expires after 7 days.

A job is visible to its requester only. Anyone else gets `404`.

## Adding a list

1. Move the screen's reading into a function that the route and the export both call.
2. Implement `ExportDataset` next to it. Never repeat a right or a money rule there.
3. Add the id to `EXPORT_DATASETS` in `@pm/contracts` and wire it in `modules/export-datasets.ts`.
4. Test through real sessions: each party, the refused ones, and what the file must not hold.

## When an export fails

`document_export_jobs.failure_code` says why.

| Code | Meaning |
| --- | --- |
| `EXPORT_ACCESS_LOST` | The person lost the seat or the right before the worker came. |
| `DOCGEN_EXPORT_TOO_LARGE` | More rows than the format holds (XLSX 50,000, PDF 1,000). Filter the list. |
| `SOURCE_GONE` | The job row is gone. |

Other codes come from the renderer or storage; the job id is the correlation id.
