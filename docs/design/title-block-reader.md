# Reading the title block of an uploaded drawing

**Status:** being built, 23 December 2026. **Basis:** U-31, gap G6 in
[`competitor-gaps.md`](../product/competitor-gaps.md). **Release:** R1, first group after the showing.

## 1. What it is for

Somebody uploads forty sheets and does not type forty numbers. For each page of a PDF the reader
proposes the **number, title, revision, scale and date** it finds in the text of the file, and where
on the page each was found. The person confirms or corrects. **Nothing is saved without that.**

No AI model and no outside service. The reader is a package (`@pm/title-block`) with no I/O: it takes
the text of a page with its places, as pdf.js gives it, and answers proposals.

## 2. What it answers

For each page, either a reason why nothing was read, or for each field one of:

| Answer | Meaning | What the screen does later |
| --- | --- | --- |
| `certain` | One label of the field in the title block, one value that fits it, nothing against it | Fills the field and marks where it was read |
| `doubtful` | A value with something against it: no label, two different values, a revision table that says otherwise, a date that can be read two ways | Fills the field, says why it is doubtful and asks to look |
| absent | Nothing that fits | Leaves the field empty |

A page without text (a scan) answers `no_text`. A doubtful value is never shown as certain.

## 3. Rules

- **Lines.** Pieces of text on one baseline that touch are joined, so that a label or a number that
  the drawing program wrote letter by letter reads as one.
- **Labels**, English and Arabic, also both in one label (`DRAWING No. / رقم المخطط`), and a label
  with its value behind a colon.
- **Where a value stands:** beside its label, or under it. For a right-to-left label, also to its
  left.
- **Where title blocks stand:** the strip at the right and the strip at the bottom. A label there
  wins over the same word elsewhere (a `SCALE 1:20` under a view is not the sheet's scale).
- **Tables are not labels.** `REV` and `DATE` in the header of a revision table name columns. The
  table is read only to check the revision of the block against its latest row.
- **Values** have a shape: a number has letters or digits and no sentence, a revision is a few
  characters, a scale is `1:n`, `NTS` or "as shown", a date is a real date. Arabic digits are read.
- **Numbers without a label** are proposed from the largest number-like text of the title block, as
  doubtful.

## 4. A file is hostile

| Limit | Value | Beyond it |
| --- | --- | --- |
| Pages read of one file | 200 | The rest is reported as not read |
| Pieces of text on a page | 20,000 | `too_much_text` |
| Characters on a page | 200,000 | `too_much_text` |
| Length of one value | 200 characters | Not proposed |
| Time for one file | 20 s by default | `out_of_time` for the pages left |

The text is read as a stream and given up at the limit. No script of the file runs: only its text is
asked for. The caller opens the file with its own size limits and runs pdf.js in a worker. A value is
text to show and to store after confirmation; it is never read as markup, a path or a query.

## 5. Where it joins

The upload screens of the drawing register (#473), in the browser, before anything is stored: the
file does not have to reach the server to be read. That step is its own change, after #473. The
pre-submission checks (spec 02, `title_block_present`, `revision_scheme`) can use the same package
on the server later.

## 6. Left out

Scanned sheets (no OCR), the region set per project (spec 02 `precheck_settings`), the register's own
numbering pattern as a further check, and drawing type or discipline.

## 7. Measuring

The package is measured on the example sheets of the repository: hit rate per field, certain and
doubtful apart. **Those sheets share one title block**, so the rate says little about other offices.
Other layouts are tested with made-up pages, and the owner's real drawings are the next measure.
