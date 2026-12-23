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
| Revision | Shown; kept with the number on the revision where the person takes it |
| Scale, sheet size | Shown, to compare. The register has no field for them |

A check against the project's numbering pattern is left out: a number that is read is not stored.

## Number and revision on the sheet

People on site ask for a drawing by what is printed on it. A revision therefore has two optional
fields, **number on the sheet** and **revision on the sheet**, filled only where the person takes
what was read or types it. They are shown beside our number and found by the search of the
register, to the companies that were given the revision and no others. They are information:
never a key, never unique, and no part of numbering or publishing. There is no route to correct
them later yet: a wrong one stays on that revision.

## Rules of the reader

- A value is taken only from beside or below its label (English or Arabic).
- Where two places give different values for one field, none is offered.
- A value that does not look like its field (a number without a digit, a scale that is not a
  ratio) is not offered.

## Limits

The files are untrusted. They are read two at a time, away from the page, each reading given up
after its time; a DXF over 30 MB and a PDF over 50 MB are not read; a field with more than twenty
places on a sheet is left empty. A value the file names itself (an attribute) is checked as any
other. AutoCAD's text codes (`%%u`, `%%c`, `%%d`, `%%p`, `\U+XXXX`) are turned into their signs.

## Accuracy

On the 45 example sheets of `apps/api/demo-files/drawings`, title, number, revision and scale are
read right from every DXF and every PDF (`title-block/accuracy.test.ts`; the true values are the
sheet generator's). **All 45 share one title block**, so this shows that the reader reads that
layout, not how it does on another office's. Not tried: drawings from other offices, Arabic text
in a PDF, and turned text in a real file. Each value is shown for the person to check.
