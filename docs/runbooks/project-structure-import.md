# The work packages and locations of a project

A contractor sends a shop drawing and records progress against a **work package**, and both can name
a **location**. An operator adds the two trees of a project from one CSV file.

The host's administrator can do the same on screen (Set-up, the project, "Import work packages and
places"): CSV or Excel, up to 700 KB, with a preview before anything is written. The command below
is for an operator, and for larger files.

An Excel file is read from its first sheet, as stored values: a formula gives its last result, and a
cell with a formula error or with more than 1,000 characters refuses the file.

**Codes must be text.** A spreadsheet keeps `001` as 1, `1.10` as 1.1 and a date as a day number, so
a number or a date in `code` or `parent_code` is refused by row. Use the screen's Excel template,
whose two code columns are formatted as text. A CSV saved from a spreadsheet that has already
converted a code cannot be told from one that was typed so: read the codes in the preview.

The screen also reads a CSV separated by semicolons, which Excel writes where the decimal mark is a
comma. A row whose English name starts with `(example)` is not imported. The preview lists every
node that would change, with its codes as stored. When an import gets no answer, the screen looks up
whether it was done.

## Before

- The project exists, and every company the file names is appointed to it
  ([first administrator](first-administrator.md)).
- The host's administrator has signed in: the new rows are written in that person's name.
- Run it where the API runs, with the API's own environment.

## The file

UTF-8 CSV (in Excel: "CSV UTF-8"), at most 5,000 rows and 5 MB. A header row, then one row for each
node. [An example](examples/structure-example.csv).

| Column | Required | Meaning |
| --- | --- | --- |
| `code` | yes | 1 to 32 letters, digits, `.` or `-`. Unique under its parent. |
| `parent_code` | yes, empty at the top | The codes from the top of the tree to the parent, joined by `/`: `P1/B1`. |
| `name_en` | yes | At most 200 characters. |
| `name_ar` | no | |
| `node_type` | yes | Work: `package`, `activity`. Places: `plot`, `zone`, `building`, `floor`, `unit`. |
| `responsible_org` | no | The contractor's legal name in English, as on record. Work only. |

The project is the top of the work tree; do not list it. A package's company covers everything under
it that names none. Progress can be recorded only on the lowest rows of the work tree that have a
company. Weights are not imported.

## Run

First see what it would change, then change it:

```sh
node dist/installation-setup/cli/import-structure.js --project <project code> --file <path>
node dist/installation-setup/cli/import-structure.js --project <project code> --file <path> --execute
```

In a checkout: `pnpm --filter @pm/api import:structure -- --project <code> --file <path>`.

The log gives the number of nodes added, renamed and given a company, and two numbers to look at:

- `leavesWithoutCompany`: work with no company, on which nobody can record progress.
- `notInFile`: nodes of the project that this file does not name. They are left as they are.

## Running it again

Keep the file and run it again after changing it.

- An unchanged file changes nothing.
- A new row is added. A changed name is renamed. An empty `name_ar` leaves the Arabic name.
- **Nothing is removed.** Records point at nodes. A changed code or parent makes a new node, and the
  old one stays.
- A node does not change its type.
- Where progress is already recorded, the company is not changed and nothing is added underneath.

## Faults

The whole file is checked before anything is written. Every fault is logged with its `line`; correct
the file and run again.

| Exit code | Meaning |
| --- | --- |
| 0 | done, or the dry run is reported |
| 1 | refused, nothing changed: `FILE_FAULTS`, `UNKNOWN_PROJECT`, `NO_ADMINISTRATOR`, `NO_INSTALLATION`, `NO_HOST_COMPANY` or `MANY_TENANTS` |
| 2 | bad arguments, bad configuration, or a failure: fix what the log names, and run again |

Every change is in the audit chain, and `project.structure_imported` names the file's SHA-256.
