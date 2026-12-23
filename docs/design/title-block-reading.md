# Reading the title block of a drawing (G6, first part of U-31)

What the sheet itself says is offered to the person who adds it. They decide: nothing is taken
over by itself, and nothing typed is replaced.

## Where it is read

In the browser, from the files the person has just chosen, before anything is uploaded. A drawing
file is untrusted; read there it can harm only the tab of the person who chose it, no server
parses it, and it works where DXF conversion is switched off. A later server-side reader (for a
phone or a bulk import) would be a confined process, as the converter is.

- **DXF:** the attributes of an inserted title block, else the texts of the paper layout.
- **PDF:** the text of the first page, with its place. A scan has no text: nothing is offered.

## What is read, and what it is for

| Value | Where it goes |
| --- | --- |
| Title | Offered beside the title field |
| Drawing number | Shown. The register gives its own number; if a drawing already has this one, the person is sent to add a revision there instead of a second drawing |
| Revision, scale, sheet size | Shown, to compare. The register has no field for them |

A check against the project's numbering pattern is left out: a number that is read is not stored.

## Rules of the reader

- A value is taken only from beside or below its label (English or Arabic).
- Where two places give different values for one field, none is offered.
- A value that does not look like its field (a number without a digit, a scale that is not a
  ratio) is not offered.

Accuracy is measured on the example sheets of `apps/api/demo-files/drawings`, whose values are
known from `manifest.json`.
