# PDF overlay compositor

Makes the canonical copy of an uploaded PDF, and lays overlay pages (the markup and stamps of
M02-3a, printed by the renderer of ADR-0017) over it. Nothing calls it yet; the jobs of M02-3a will
(`docs/design/markup-and-stamps.md` §3a).

![Rotated and cropped pages with the overlay where it was asked for](../../../../../../docs/design/pdf-overlay/rotated-and-cropped-pages.png)

| File               | What it holds                                                                            |
| ------------------ | ---------------------------------------------------------------------------------------- |
| `sandbox.ts`       | The only entry for callers: one set of processes per file, with limits.                  |
| `qpdf.ts`          | The first reading of an upload, by [qpdf](https://qpdf.sourceforge.io/) (Apache-2.0).    |
| `compose-child.ts` | The Node process that does everything else.                                              |
| `flatten.ts`       | qpdf's rewrite to the canonical copy.                                                    |
| `compose.ts`       | Overlay pages onto a canonical copy.                                                     |
| `load.ts`          | Reading a file with [`@cantoo/pdf-lib`](https://github.com/cantoo-scribe/pdf-lib) (MIT). |
| `redraw.ts`        | Writing a page anew: its drawing, its annotations, the overlay.                          |
| `content-check.ts` | What a content stream leaves open or restores without having saved it. Tokens only.      |
| `balance.ts`       | Runs that check on every page, form, pattern and glyph, and closes what is open.         |
| `annotations.ts`   | What the source's annotations look like, as drawings that become part of the page.       |
| `page-tree.ts`     | Accepts a page tree only when every reader sees the same pages.                          |
| `placement.ts`     | Where the overlay goes, for every rotation and crop box. Arithmetic only.                |
| `sanitize.ts`      | Removes everything that does not draw a page.                                            |
| `watchdog.ts`      | The deadline and memory limit of the Node process, on a thread of its own.               |
| `permissions.ts`   | What the Node process may reach.                                                         |
| `errors.ts`        | The refusals, each with what the person can do. A message never quotes the file.         |

## Using it

1. Once, after an upload: `canonicalize(source)` returns the canonical copy. It is stored, shown to
   the reviewer, marked and signed. The upload is kept as it was.
2. `pageFrames(canonical)` gives the size of each page as the reader sees it.
3. Print one overlay page of that size for each page to be marked.
4. `compose({ canonical, overlay, pageNumbers })` returns a new file.

## Guarantees

- One reading of the source. qpdf follows the cross-reference, as viewers do, and everything after
  works on its rewrite. What the reviewer sees is what gets stamped.
- qpdf does not repair: a file it could only read in part is refused. The one warning that loses
  nothing (a page listed twice) passes.
- The overlay is drawn on the displayed page: after rotation, inside the crop box.
- Nothing of the source can cover, move or hide the overlay. Printable annotations and filled form
  fields become part of the page drawing (hidden, no-view and non-printing ones are dropped, as are
  links and pop-ups); the drawing sits in a form of its own; open states are closed; a stream that
  restores what it never saved is refused.
- No annotation, form, action, script, attachment or bookmark is left, their bytes included.
  Layers are kept, so a hidden layer stays hidden.
- A file whose look cannot be kept is refused: a printable annotation or filled field without an
  appearance, a form that asks the viewer to draw it, or an XFA form.

## Processes

The API process starts both, one after the other, so neither needs the right to start the other.

| Process | Environment | Reach                                                        | Limits                                                              |
| ------- | ----------- | ------------------------------------------------------------ | ------------------------------------------------------------------- |
| qpdf    | empty       | What the API's user can reach: it is not sandboxed further.  | Deadline; address space, output of 256 MiB, CPU seconds (`prlimit`) |
| Node    | empty       | Node's permission model: its own code to read, nothing else. | Deadline (parent and own thread); resident memory                   |

Defaults: 30 s and 768 MiB for each. qpdf works in a new folder under the temporary directory,
removed afterwards; it needs that directory writable (the chart mounts `/tmp`).

## Not covered

- Bookmarks, links and attachments of the source are not carried over.
- A digital signature in the source becomes a picture: it does not stay valid on the new file.
- The result is not certified PDF/A: the source usually is not.
- qpdf has no sandbox of its own: a flaw in it would run with the API user's file and network
  access. Run the job in a worker without network access to close this.
- Node's permission model is not the operating system's, and does not stop the process from
  signalling others run by the same user.
- A killed API process leaves the qpdf folder behind; qpdf itself ends at its CPU limit.
- Nothing limits how many files run at once. The calling job must.

## Measured (4 vCPU)

| Input                                          | Canonical copy | Compose, all pages |
| ---------------------------------------------- | -------------- | ------------------ |
| One A1 sheet, 300 000 vector strokes (2.4 MiB) | 2.2 s          | 0.9 s              |
| One A1 sheet, 1.5 million strokes (12 MiB)     | 9.8 s          | 3.8 s              |
| One A1 sheet, 3 million strokes (24 MiB)       | 18 s           | 8.3 s              |
| 40 A1 sheets of scanned images (40 MiB)        | 1.7 s          | 0.6 s              |
| 500 A4 sheets                                  | 0.5 s          | 0.8 s              |

The time grows with the number of drawing instructions, not with the size of images.

## Errors

`errors.ts` holds each code with what the person is told to do.

| Code                                                 | Meaning                                                  |
| ---------------------------------------------------- | -------------------------------------------------------- |
| `SOURCE_UNREADABLE`, `SOURCE_ENCRYPTED`              | Not a readable PDF, or protected.                        |
| `SOURCE_DAMAGED`                                     | qpdf could not read all of it without repairing.         |
| `SOURCE_UNFLATTENABLE`                               | Annotations or fields that only their own program draws. |
| `SOURCE_UNSAFE_CONTENT`                              | Drawing instructions that could reach past the drawing.  |
| `TIME_LIMIT`, `MEMORY_LIMIT`                         | Too heavy or hostile.                                    |
| `NOT_CANONICAL`, `OVERLAY_UNUSABLE`, `PAGE_MISMATCH` | A defect of ours.                                        |
| `FAILED`                                             | A process died for another reason; the cause says how.   |
