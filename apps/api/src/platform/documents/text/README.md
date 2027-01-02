# Text of uploaded files

`createTextReader().read(bytes, { type })` answers the text of a PDF page by page, or of a Word or
Excel file (`docx`, `xlsx`) in pieces of a page's size. An uploaded file is
untrusted, so each file is read in a process of its own with no environment, no network and no file
beside its own code (`platform/process/confine` and Node's permissions), under the limits of
`DEFAULT_TEXT_LIMITS` (pages, text of a page and of the whole file, size, time, memory). One reader
reads one file at a time.

A scan without a text layer gives no pages here; its pictures are read afterwards
(`../ocr/README.md`). The older binary Office formats (`.doc`, `.xls`) are not read.

| Code               | Meaning                                        |
| ------------------ | ---------------------------------------------- |
| `SOURCE_TOO_LARGE` | Over the size limit, refused before it is read |
| `UNREADABLE`       | Not a file of its type that can be opened      |
| `ENCRYPTED`        | A password is needed                           |
| `TIME_LIMIT`       | The deadline passed                            |
| `MEMORY_LIMIT`     | The process took more memory than allowed      |
| `INTERRUPTED`      | Stopped from outside: worth another try        |
| `FAILED`           | Anything else                                  |

## From a file to search

1. A PDF turns clean, its canonical copy is made, and the copy's text is asked for in the same
   transaction. A Word or Excel file is asked for as it turns clean (`request-document-text.ts`).
2. `documents.text` (`jobs/document-text.consumer.ts`) reads it as the company of the file and keeps
   `grt_document_pages`. It shares its turn with the compositor, so only one of them runs.
3. The drawing and submittal search sources read the pages (`jobs/file-text.ts`).

Row security gives a page to whoever holds the parent record, and only while the file is `clean`.

A file whose words are not found: look at its row in `grt_text_jobs`. `failure_code` is one of the
codes above or `SOURCE_GONE`, `SOURCE_CHANGED`; no row means nothing asked (a record type without
canonical copies, or a file uploaded before this job existed).
