# Reading scanned pages

`createPageRecognizer({ tesseractPath })` answers the words of one page of a PDF that is a picture,
in English and Arabic. Everything happens on this server.

1. `render-child.ts` draws the page with the PDF library (`pdfjs-dist`, Apache-2.0) on
   `@napi-rs/canvas` (MIT): 200 dots to the inch, at most 12 million pixels.
2. Tesseract (Apache-2.0, with its `ara` and `eng` data; Leptonica, BSD-2-Clause) reads the picture,
   Arabic first. Resolution and order were measured on synthetic printed pages, not on real scans.

The image installs Tesseract 5.3 (Debian bookworm), and CI tests with that release line. Version 5.5
(Debian trixie, Ubuntu 26.04) finds an Arabic line but leaves its words out, without an error. Keep to
5.3 until `recognizer.test.ts` passes on a newer one.

Both run confined (`platform/process/confine`): no network, no file beside their own code and the
temporary folder of the page, a deadline and a memory limit. The drawing process alone may load a
native library.

## From a scan to search

1. `documents.text` reads the file's own text. Where `DOCUMENT_OCR_ENABLED=true`, it asks for the
   pages with almost none of their own, in batches (`jobs/scanned-pages.ts`).
2. `documents.ocr` (`jobs/document-ocr.consumer.ts`) reads a batch as the company of the file and
   adds `grt_document_pages` rows, numbered from part 101. Their readers are those of the file.

## A scan is not found

| Look at                   | It says                                            |
| ------------------------- | -------------------------------------------------- |
| no row in `grt_ocr_jobs`  | reading was off when the file came, or it has text |
| `status`, `failure_code`  | the batch failed: `UNREADABLE`, `ENCRYPTED`, …     |
| `unread_pages`            | pages that passed the time or memory limit         |
| `grt_text_jobs.truncated` | more than 200 scanned pages: the rest are not read |

Handwriting, drawings' small lettering and poor scans are read badly or not at all; search is an
aid to finding a file, not a copy of it.
