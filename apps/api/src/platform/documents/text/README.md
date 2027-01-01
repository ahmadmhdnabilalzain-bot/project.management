# Text of uploaded PDFs

`createTextReader().read(bytes)` answers the text layer of a PDF page by page. An uploaded file is
untrusted, so each file is read in a process of its own with no environment, no network and no file
beside its own code (`platform/process/confine` and Node's permissions), under the limits of
`DEFAULT_TEXT_LIMITS` (pages, text of a page and of the whole file, size, time, memory). One reader
reads one file at a time.

A scan without a text layer gives no pages: reading scans is a later slice.

| Code               | Meaning                                        |
| ------------------ | ---------------------------------------------- |
| `SOURCE_TOO_LARGE` | Over the size limit, refused before it is read |
| `UNREADABLE`       | Not a PDF the library can open                 |
| `ENCRYPTED`        | A password is needed                           |
| `TIME_LIMIT`       | The deadline passed                            |
| `MEMORY_LIMIT`     | The process took more memory than allowed      |
| `INTERRUPTED`      | Stopped from outside: worth another try        |
| `FAILED`           | Anything else                                  |

Nothing calls it yet: the job, the stored pages and their place in search come next.
