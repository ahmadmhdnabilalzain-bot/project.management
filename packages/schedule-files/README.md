# @pm/schedule-files

Readers and writers of programme files (design `docs/design/programme.md`, §7). Pure: bytes in
and a `FileProgramme` out, or the reverse; a `ScheduleFileError` otherwise.

| File                     | Holds                                                         |
| ------------------------ | ------------------------------------------------------------- |
| `model.ts`               | What a file says, whatever its format, and the warnings       |
| `xer/tables.ts`          | The line layout of Primavera XER                              |
| `xer/calendar.ts`        | The nested `clndr_data` of a calendar                         |
| `xer/constraints.ts`     | The constraint types and what each limits                     |
| `xer/read.ts`            | Projects, WBS, activities, constraints and links of an XER    |
| `xer/document.ts`        | An XER as its own lines, so unchanged text stays              |
| `xer/write.ts`           | `writeXer`: the imported file with the edits, or a new one    |
| `xer/write-rows.ts`      | What differs, row by row; links in `write-links.ts`           |
| `xer/write-format.ts`    | How XER writes dates, hours, constraints and calendars        |
| `xer/write-empty.ts`     | The tables of a file that had no import                       |
| `msp/tree.ts`            | Project XML as a small tree; no document type is accepted     |
| `msp/calendar.ts`        | Week days, exceptions and base calendars                      |
| `msp/read.ts`            | Tasks, summary tasks as WBS, constraints and links            |
| `msp/write.ts`           | `writeMspXml`: the imported file with the edits, or a new one |
| `msp/write-tasks.ts`     | Tasks and links that differ; `outline.ts` keeps their order   |
| `msp/xml.ts`             | Where each element stands, and replacing one value            |
| `decode.ts`              | Bytes to text, by the code page of the file                   |
| `limits.ts`, `faults.ts` | The size limits, and the collection of faulty rows            |

An error names tables, ids and field names, never a value read from the file. A row whose id is
not a number is named by its place.

## What is refused rather than guessed

- A code page that cannot be told. XML says its own; an XER does not, so western text
  (windows-1252) and Arabic (windows-1256) are told apart by their bytes, and the caller can name
  one of `CODE_PAGES`. New text is written in the page of the file.
- An id or a link that appears twice.
- A duration or a lag beyond 20 000 days, a lag in percent or elapsed time, and a recurring
  calendar exception other than every n days or one day a year.
- An edit that the imported XER has no column for. Calculated dates and float are the exception:
  Primavera calculates them again.

## Memory

Largest peaks measured for one 20 MiB file on Node 22, the process itself included (about
90 MiB): 178 MiB for an XER, 300 MiB for a Project XML of tasks, 510 MiB for an XML of nothing
but empty elements, which is then refused.

An export of an imported file holds everything that file held, money included. A route may give
it only to the contractor that owns the programme.

The layouts are written from the formats' published structure. No file from a real Primavera or
Project installation has been tried.
