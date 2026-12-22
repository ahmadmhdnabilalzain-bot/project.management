# @pm/doc-templates

The platform's document templates (ADR-0017): typed input in, a self-contained HTML bundle
with its fonts out. Pure functions, no network, no database.

## Rules

- Every input passes a strict schema. Unknown keys, control characters, bidirectional
  overrides and over-long text are refused. Errors name the field, never the value.
- Text reaches the page only as React text, which escapes it. No `dangerouslySetInnerHTML`,
  no user value in a `style`, `href` or `src` attribute. Images are PNG or JPEG bytes that are
  checked and attached as files, never URLs. `test/lint.ts` checks every rendered page.
- English and Arabic come from the same component: `dir` follows the locale and CSS uses
  logical properties. Identifiers are isolated so that they read left to right.
- The footer is CSS page margin boxes (`pageFurnitureCss`), so it uses the bundled fonts. Text
  in it goes through `cssString`.
- One table per sheet. The renderer asks for that table's header on every page that shows one
  of its `tableRowKeys`, so a second table would need the content check extended first.

## Templates

| Id             | What it prints                                                         |
| -------------- | ---------------------------------------------------------------------- |
| `transmittal`  | A document transmittal with its list of documents                      |
| `review-sheet` | The result of one review of a submittal revision, with its comments    |

On the review sheet the sentence under the code comes from the code's fixed meaning, never
from the project's label, so a label cannot claim more than the code does. The box marked
`data-slot="electronic-signature"` is where the signature record of `@pm/signature-core` goes
(signatures design §5.4). The template signs nothing and takes no signature input yet.

## Add a template

1. `src/templates/<id>/v1/`: `schema.ts`, `messages.ts` (en and ar), `styles.ts`,
   `template.tsx` using `defineTemplate`.
2. Fixtures with fictional names in `src/fixtures/`.
3. Tests: hostile input, HTML goldens per locale, then the render, text and visual tests in
   `apps/api/test/document-*.integration.test.ts`.

A change that alters how an issued document looks is a new version (`v2`), not an edit.

## Fonts

IBM Plex Sans and Alexandria, with Noto as the fallback, all SIL OFL 1.1: see `fonts/README.md`.
