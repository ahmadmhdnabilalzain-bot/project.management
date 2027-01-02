# Reading scanned pages

`createPageRecognizer({ tesseractPath })` answers the words of one page of a PDF that is a picture,
in English and Arabic. Everything happens on this server.

1. `render-child.ts` draws the page with the PDF library (`pdfjs-dist`, Apache-2.0) on
   `@napi-rs/canvas` (MIT): 200 dots to the inch, at most 12 million pixels.
2. Tesseract (Apache-2.0, with its `ara` and `eng` data; Leptonica, BSD-2-Clause) reads the picture,
   Arabic first. Resolution and order were measured on synthetic printed pages, not on real scans.

## Arabic on Tesseract 5.5

The image installs Tesseract 5.3 (Debian bookworm), and CI tests with that release line. Version 5.5
(Debian trixie, Ubuntu 26.04) leaves whole Arabic lines out, without an error, with the same language
data. Measured on 2 January 2027 with synthetic printed pages:

| Version | As it comes | With `textord_noise_rejrows=0` |
| ------- | ----------- | ------------------------------ |
| 5.3.0   | reads       | reads                          |
| 5.5.0   | loses lines | reads                          |
| 5.5.4   | loses lines | reads                          |

The reader passes that setting (`tesseract.ts`): Tesseract otherwise takes such a line for noise.
5.3 does the same, far more rarely. On 60 synthetic pages of three Arabic lines:

| Version | Lines read as it comes | With the setting |
| ------- | ---------------------- | ---------------- |
| 5.3.0   | 179 of 180             | 180 of 180       |
| 5.5.0   | 149 of 180             | 180 of 180       |

`recognizer.test.ts` keeps the page that 5.3 lost a line of. Resolution (150, 300), the other
engine and threshold settings tried did not help. Other language data sets were not tried.

- **At every start** the worker reads `apps/api/ocr-check/arabic.png`. Where the words do not come
  out, it logs `SCANS_NOT_READ`, sends no scan to be read and leaves waiting scan jobs in the queue.
  A file that arrives meanwhile is not asked for again later.
- **In CI** the `images` job reads the Arabic test scan inside the built API image
  (`scripts/ci/smoke_arabic_scan.mjs`), so an upgrade of the base image cannot break it unseen.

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
