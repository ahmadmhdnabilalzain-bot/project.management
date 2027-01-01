# @pm/schedule-files

Readers of programme files (design `docs/design/programme.md`, §7). Pure: bytes in, a
`FileProgramme` or a `ScheduleFileError` out.

| File                     | Holds                                                      |
| ------------------------ | ---------------------------------------------------------- |
| `model.ts`               | What a file says, whatever its format, and the warnings    |
| `xer/tables.ts`          | The line layout of Primavera XER                           |
| `xer/calendar.ts`        | The nested `clndr_data` of a calendar                      |
| `xer/constraints.ts`     | The constraint types and what each limits                  |
| `xer/read.ts`            | Projects, WBS, activities, constraints and links of an XER |
| `msp/tree.ts`            | Project XML as a small tree; no document type is accepted  |
| `msp/calendar.ts`        | Week days, exceptions and base calendars                   |
| `msp/read.ts`            | Tasks, summary tasks as WBS, constraints and links         |
| `limits.ts`, `faults.ts` | The size limits, and the collection of faulty rows         |

An error names tables, ids and field names, never a value read from the file.

The layouts are written from the formats' published structure. No file from a real Primavera or
Project installation has been tried.
