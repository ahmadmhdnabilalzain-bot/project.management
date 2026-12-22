# PDF overlay compositor

Lays overlay pages (the markup and stamps of M02-3a, printed by the renderer of ADR-0017) over
pages of an uploaded PDF. Nothing calls it yet; the flattening job of M02-3a will.

| File               | What it holds                                                                                            |
| ------------------ | -------------------------------------------------------------------------------------------------------- |
| `placement.ts`     | Where the overlay goes, for every rotation and crop box. Arithmetic only.                                |
| `compose.ts`       | Reading and rewriting the PDF, with [`@cantoo/pdf-lib`](https://github.com/cantoo-scribe/pdf-lib) (MIT). |
| `annotations.ts`   | What the source's annotations look like, as drawings for under the overlay.                              |
| `page-tree.ts`     | Accepts a page tree only when every reader sees the same pages.                                          |
| `watchdog.ts`      | The memory limit of the child.                                                                           |
| `permissions.ts`   | What the child process may reach.                                                                        |
| `sanitize.ts`      | Removes everything that does not draw a page.                                                            |
| `sandbox.ts`       | The only entry for callers: one process per file, with limits.                                           |
| `compose-child.ts` | That process.                                                                                            |
| `errors.ts`        | The refusals. A message never quotes the file.                                                           |

## Using it

1. `pageFrames(source)` gives the size of each page as the reader sees it.
2. Print one overlay page of that size for each page to be marked.
3. `compose({ source, overlay, pageNumbers })` returns a new file. The source is not changed.

## Guarantees

- The overlay is drawn on the displayed page: after rotation, inside the crop box.
- Nothing of the source can be drawn above the overlay. Printable annotations and filled form
  fields become part of the page drawing; hidden, no-view and non-printing ones are dropped, as
  are links and pop-ups.
- No annotation, form, action, script, attachment or bookmark is left, their bytes included.
  Layers are kept, so a hidden layer stays hidden.
- A file whose look cannot be kept is refused: a printable annotation or filled field without an
  appearance, a form that asks the viewer to draw it, or an XFA form.
- The page's own drawing is placed in a form of its own, so its graphics state cannot move the
  overlay.
- An uploaded file is read only in a child process with no environment variables, a deadline
  (30 s) and a resident-memory limit (768 MiB). Node's permission model leaves it nothing but
  its own code to read: no write, network or program, and no further thread.
- A page tree that a viewer could read differently (an untyped or repeated page, wrong counts or
  parents) is refused.
- An unreadable or password-protected file is refused. It is never repaired silently.

## Not covered

- Bookmarks, links and attachments of the source are not carried over.
- A digital signature in the source becomes a picture: it does not stay valid on the new file.
- The result is not certified PDF/A: the source usually is not.
- The permission model is Node's, not the operating system's, and does not stop the process
  from signalling others run by the same user.
- Nothing limits how many files run at once. The calling job must.

## Measured (4 vCPU)

| Input                                              | Time through the process |
| -------------------------------------------------- | ------------------------ |
| One A1 sheet with 300 000 vector strokes (2.7 MiB) | 1.2 s                    |
| 40 A1 sheets of scanned images (40 MiB)            | 0.8 s                    |
| 500 A4 sheets, all marked                          | 1.0 s                    |

Peak resident memory of the measuring run, which also composed each file in process, stayed
under 360 MiB.

## Errors

| Code                                    | Meaning                                                                |
| --------------------------------------- | ---------------------------------------------------------------------- |
| `SOURCE_UNREADABLE`, `SOURCE_ENCRYPTED` | The file is refused; the person uploads another.                       |
| `SOURCE_UNFLATTENABLE`                  | The file is refused; the person saves a flattened copy and uploads it. |
| `PAGE_MISMATCH`                         | The caller named a page wrongly: a defect.                             |
| `TIME_LIMIT`, `MEMORY_LIMIT`            | The file is too heavy or hostile.                                      |
| `FAILED`                                | The process died for another reason.                                   |
