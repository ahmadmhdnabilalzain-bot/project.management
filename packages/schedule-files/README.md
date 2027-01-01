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
| `limits.ts`, `faults.ts` | The size limits, and the collection of faulty rows            |

An error names tables, ids and field names, never a value read from the file.

The layouts are written from the formats' published structure. No file from a real Primavera or
Project installation has been tried.
