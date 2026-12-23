# PDF overlay compositor

Makes the canonical copy of an uploaded PDF, and lays overlay pages (the markup and stamps of
M02-3a, printed by the renderer of ADR-0017) over it. The canonical copy job of the worker calls it for the
copy. Nothing lays an overlay on a copy yet
(`docs/design/markup-and-stamps.md` §3a).

![Rotated and cropped pages with the overlay where it was asked for](../../../../../../docs/design/pdf-overlay/rotated-and-cropped-pages.png)

| File                | What it holds                                                                            |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `sandbox.ts`        | The only entry for callers: one set of processes per file, with limits.                  |
| `qpdf.ts`           | The first reading of an upload, by [qpdf](https://qpdf.sourceforge.io/) (Apache-2.0).    |
| `upload-objects.ts` | The upload's objects, each read where qpdf's cross-reference says it is.                 |
| `absent-objects.ts` | Refuses an upload whose pages refer to an object the file does not hold.                 |
| `workspace.ts`      | The temporary folder of a rewrite, and the sweep of abandoned ones.                      |
| `compose-child.ts`  | The Node process that does everything else.                                              |
| `flatten.ts`        | qpdf's rewrite to the canonical copy.                                                    |
| `compose.ts`        | Overlay pages onto a canonical copy.                                                     |
| `load.ts`           | Reading a file with [`@cantoo/pdf-lib`](https://github.com/cantoo-scribe/pdf-lib) (MIT). |
| `redraw.ts`         | Writing a page anew: its drawing, its annotations, the overlay.                          |
| `annotations.ts`    | What the source's annotations look like, as drawings that become part of the page.       |
| `layers.ts`         | Fixes the layers as the file opens them.                                                 |
| `sanitize.ts`       | Removes everything that does not draw a page.                                            |
| `balance.ts`        | Finds every content stream by the key it is used under, and checks and closes it.        |
| `content-check.ts`  | What a content stream leaves open or restores without having saved it. Tokens only.      |
| `inline-image.ts`   | Where an image written into a content stream ends.                                       |
| `pdf-keys.ts`       | The names of the format that may appear in a log.                                        |
| `inline-entries.ts` | The entries such an image may have, and their forms.                                     |
| `syntax.ts`         | Characters, strings and values of a content stream.                                      |
| `page-tree.ts`      | Accepts a page tree only when every reader sees the same pages.                          |
| `placement.ts`      | Where the overlay goes, for every rotation and crop box. Arithmetic only.                |
| `watchdog.ts`       | The deadline and memory limit of the Node process, on a thread of its own.               |
| `permissions.ts`    | What the Node process may reach.                                                         |
| `errors.ts`         | The refusals, each with what the person can do.                                          |

## Using it

1. Once, after an upload: `canonicalize(source)` returns the canonical copy and the number of layers
   it keeps hidden, for the reviewer to be told. The copy is stored, shown, marked and signed. The
   upload is kept as it was.
2. `pageFrames(canonical)` gives the size of each page as the reader sees it.
3. Print one overlay page of that size for each page to be marked.
4. `compose({ canonical, overlay, pageNumbers })` returns a new file.

## Guarantees

- One reading of the source. qpdf follows the cross-reference, as viewers do, and everything after
  works on its rewrite. What the reviewer sees is what gets stamped.
- A file whose pages refer to an object it does not hold (a drawing, an image, a mark) is
  refused. qpdf drops such a reference in silence, so the upload itself is read for them, and an
  object that a later save deleted counts as absent. An
  annotation in a state its appearances do not have is refused too, except `Off`.
- qpdf does not repair: a file it could only read in part is refused. The one warning that loses
  nothing (a page listed twice) passes.
- The overlay is drawn on the displayed page: after rotation, inside the crop box.
- The overlay is drawn last, outside the source's drawing. The copy shows what a viewer shows on
  the screen: every annotation and filled field that is not hidden or barred from viewing becomes
  part of the page drawing, marked for printing or not; the drawing sits in a form of its own.
  `omittedMarks` counts what is left out: a mark only for printing, a mark not for printing with
  nothing to draw it, a link border without an appearance. Links that show nothing and pop-ups are
  dropped without a count.
- Every content stream that a page reaches is checked: what is data is told by the key it is used
  under, never by what the stream says of itself. Open states are closed; a stream that restores
  what it never saved, and a stream under a key that is not known, are refused. The crafted cases
  in `hostile-sources.test.ts` and `disguised-streams.test.ts` are what this has been shown
  against; it is not a proof about every viewer.
- An image written into a content stream is written again in hexadecimal. Viewers guess
  differently where such data ends; hexadecimal data ends at `>` for all of them.
- Layers are fixed as the file opens them by default: each is on or off and locked, with no rule
  for printing, and combined rules (`OCMD`) are worked out. Screen and paper show the same.
- No annotation, form, action, script, attachment or bookmark is left, their bytes included, and
  no alternate picture or link to another file (`Alternates`, `OPI`, `Ref`).
- A file whose look cannot be kept is refused: an annotation or filled field marked for printing without an
  appearance, a form that asks the viewer to draw it, or an XFA form.

## Processes

The process that runs the job (the worker) starts both, one after the other, so neither needs the
right to start the other.

| Process | Environment | Reach                                                          | Limits                                                              |
| ------- | ----------- | -------------------------------------------------------------- | ------------------------------------------------------------------- |
| qpdf    | empty       | Confined: the folder of its file, to read and write.           | Deadline; address space, output of 256 MiB, CPU seconds (`prlimit`) |
| Node    | empty       | Confined, and Node's permission model: its own code to read.   | Deadline (parent and own thread); resident memory                   |

Both, and the DXF converter, are started through `apps/api/confine/confine.pl`: the system's
libraries to read, only the files named above, no connection, no other program, and no look at
another process. The kernel keeps these rules; where it cannot, nothing is started
(`docs/runbooks/background-processes.md`, "Programs that read uploaded files").

Defaults: 30 s and 768 MiB for each. qpdf works in a new folder under the temporary directory,
removed afterwards; it needs that directory writable (the chart mounts `/tmp`). Folders that a killed
process left are removed, after an hour, before the next process handles its first file. A result
larger than 256 MiB is refused.

## Not covered

- Bookmarks, links and attachments of the source are not carried over.
- A digital signature in the source becomes a picture: it does not stay valid on the new file.
- The result is not certified PDF/A: the source usually is not.
- Node's permission model is not the operating system's, and does not stop the process from
  signalling others run by the same user.
- Layer buttons of a viewer do nothing on a canonical copy: a hidden layer cannot be shown there.
  The upload is kept for that.
- An image written into a content stream is refused when its entries can be read two ways: parameters
  that do not stand one for one beside their filters, or unpacked data whose length is not said and
  cannot be worked out. We have no evidence that drawing tools write either.
- Nothing limits how many files run at once. The calling job must.

## Measured (4 vCPU)

| Input                                       | Canonical copy | Compose, all pages |
| ------------------------------------------- | -------------- | ------------------ |
| One sheet, 300 000 vector strokes (3.8 MiB) | 1.9 s          | 1.3 s              |
| One sheet, 1.5 million strokes (19 MiB)     | 8 s            | 6.7 s              |
| One sheet, 3 million strokes (38 MiB)       | 16 s           | 12 s               |
| 40 A1 sheets of scanned images (40 MiB)     | 1.8 s          | 0.6 s              |
| 500 A4 sheets                               | 0.5 s          | 0.7 s              |

39 files from about ten producers (LibreOffice, Chromium, cairo, ImageMagick and others) were all
accepted, and their canonical copies paint the same pixels in pdf.js and Poppler. No CAD exports
were among them.

The time grows with the number of drawing instructions, not with the size of images.

## Errors

`errors.ts` holds each code with what the person is told to do.

| Code                                                 | Meaning                                                         |
| ---------------------------------------------------- | --------------------------------------------------------------- |
| `SOURCE_UNREADABLE`, `SOURCE_ENCRYPTED`              | Not a readable PDF, or protected.                               |
| `SOURCE_DAMAGED`                                     | qpdf could not read all of it without repairing.                |
| `SOURCE_UNFLATTENABLE`                               | Annotations or fields that only their own program draws.        |
| `SOURCE_UNSAFE_CONTENT`                              | Drawing instructions that could reach past the drawing.         |
| `SOURCE_UNKNOWN_CONTENT`                             | A kind of content we do not know; a key of the format is named. |
| `SOURCE_UNSUPPORTED_PAGE`                            | An odd page angle, or a crop box off the sheet.                 |
| `INTERRUPTED`                                        | Stopped from outside, as at a shutdown. Try again.              |
| `TIME_LIMIT`, `MEMORY_LIMIT`                         | Too heavy or hostile.                                           |
| `NOT_CANONICAL`, `OVERLAY_UNUSABLE`, `PAGE_MISMATCH` | A defect of ours.                                               |
| `FAILED`                                             | A process died for another reason; the cause says how.          |
