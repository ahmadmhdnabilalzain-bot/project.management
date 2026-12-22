# Document renderer

Turns a template bundle from `@pm/doc-templates` into a PDF (ADR-0017). Modules depend on the
`DocumentRenderer` port; `GotenbergRenderer` is the adapter and `InMemoryDocumentRenderer` the
fake for module tests. Nothing is wired into NestJS yet: the job pipeline (slice S4) does that
together with access checks, storage and the download route.

```ts
const bundle = transmittalV1.compose({ data, theme, locale: 'ar' });
const { pdf, sha256, pageCount } = await renderer.render({ bundle, createdAt, correlationId });
```

The caller decides what data the bundle holds. Load it under the requester's own access
(ADR-0017 D7); the renderer checks no permission.

## One render

1. Refuse an oversized bundle, a sheet estimated at more than 50 pages, a correlation id that
   is not a plain token, or a character no bundled font has.
2. Wait for one of 3 slots (20 may wait).
3. One request: wait for the network to be idle (fonts load late, and text printed before its
   font arrives is silently missing), print, set the metadata, remediate to PDF/A-2u.
4. Refuse unless remediation left nothing behind and a validation request calls it compliant.
5. Read the file back: every character of the page is in its text; every page has its running
   footer; every page showing a table row has the table header; it is drawn with the bundled
   fonts the page needs; and no page draws a missing-glyph box.
6. Count pages, hash the bytes, log identifiers and sizes (never content).

## Failures

`DocumentRenderError.code`, and `retryable` for the job's retry policy.

| Code                          | Meaning                                                                                    | Look at                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `DOCGEN_INPUT_INVALID`        | The renderer refused the page (for example a missing asset)                                | The message carries its reason                        |
| `DOCGEN_RENDERER_UNAVAILABLE` | Down, busy, wrong credentials, an unreadable answer, or the bundled fonts cannot be loaded | `cause`, its `/health`, then its log for the trace id |
| `DOCGEN_RENDER_TIMEOUT`       | Over 60 seconds, waiting included                                                          | Queue depth and document size                         |
| `DOCGEN_PDFA_NONCOMPLIANT`    | The output is not PDF/A-2u                                                                 | A template change or a renderer upgrade               |
| `DOCGEN_GLYPH_MISSING`        | No bundled font has a character of the input                                               | The defect's field and code point                     |
| `DOCGEN_CONTENT_LOST`         | The file does not hold the page as written                                                 | The defects, then the fonts and the template          |
| `DOCGEN_EXPORT_TOO_LARGE`     | Over the input, output or page limit                                                       | `DEFAULT_RENDER_LIMITS`                               |
| `DOCGEN_CANCELLED`            | The caller aborted                                                                         | Nothing                                               |

`DOCGEN_GLYPH_MISSING` and `DOCGEN_CONTENT_LOST` are thrown as `DocumentContentError`. Its
`defects` name the kind (`glyph_missing`, `text_lost`, `font_replaced`), the input field, the
code point or the font, and never a person's text. No file is returned, so none can be stored.

The message and the log are narrower: a field sits beside code points only for characters no
font has, at most five of them, sorted and counted, so that they do not spell the value. Read `defects` to show the requester the rest; do not log it.

- For lost text the fields listed are all those holding the character: the PDF cannot say
  which occurrence is gone.
- The image's own fonts are hidden but one symbols-only face (`infra/renderer/compose.yaml`), so
  nothing outside the request can draw a letter.
- The comparison counts characters. The footer (everything in the bottom margin) is checked
  page by page and then left out, and only one copy of each table header counts. A footer or
  header that is not there is reported as lost text of the field `footer` or `tableHeader`.
- It checks what the file holds, not what a reader can see: white or covered text passes.
- A page shows a row when it holds the row's identifier (`tableRowKeys`). An identifier that
  the sheet also quotes outside its table is not used, so that page is not asked for a header.
- `ǧ`, `ǵ` and `ḡ` are refused as unsupported: the fonts draw them in parts that PDF/A cannot
  hold.
- A bundled fallback standing in for a face that did not load is a replaced font.
- No bundled font has the dirham sign (U+20C3). The refusal says to write `AED` in English and
  `درهم` in Arabic.

Every failure is logged once as `document render failed` with the code and identifiers, never
the message. The in-memory fake refuses the same inadmissible requests as the adapter. A refusal before the render starts is logged too; an invalid correlation id is left out.
What the renderer answered to a rejected request is on `detail`, never in the message or log.

## Limits to know

- The same input does not give the same bytes. Store the hash of the file that was issued.
- Arabic is stored in the PDF as contextual glyph forms. NFKC normalisation gives back the
  letters; a search index must apply it.
