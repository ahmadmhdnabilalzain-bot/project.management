# @pm/title-block

Proposes the number, title, revision, scale and date of a drawing from the text of its title block,
with the place of each and whether it is certain. No I/O and no AI. Design:
[`docs/design/title-block-reader.md`](../../docs/design/title-block-reader.md).

`readDocument(pdf)` takes a document opened by pdf.js; `readPage(text)` takes the text of one page.
The caller opens the file, in a worker and with its own limit on size.

`src/demo-sheets.test.ts` measures the reader on the example sheets of the API.
`test-data/demo-sheets.json` holds what `scripts/demo_drawings` wrote on them; renew it when the
sheets change.
