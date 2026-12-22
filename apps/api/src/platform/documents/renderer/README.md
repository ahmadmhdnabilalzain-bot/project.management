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

1. Refuse an oversized bundle or a correlation id that is not a plain token.
2. Wait for one of 3 slots (20 may wait).
3. One request: wait for the network to be idle (fonts load late, and text printed before its
   font arrives is silently missing), print, set the metadata, remediate to PDF/A-2u.
4. Refuse unless remediation left nothing behind and a validation request calls it compliant.
5. Count pages, hash the bytes, log identifiers and sizes (never content).

## Failures

`DocumentRenderError.code`, and `retryable` for the job's retry policy.

| Code                          | Meaning                                                                                    | Look at                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `DOCGEN_INPUT_INVALID`        | The renderer refused the page (for example a missing asset)                                | The message carries its reason                        |
| `DOCGEN_RENDERER_UNAVAILABLE` | Down, busy, wrong credentials, an unreadable answer, or the bundled fonts cannot be loaded | `cause`, its `/health`, then its log for the trace id |
| `DOCGEN_RENDER_TIMEOUT`       | Over 60 seconds, waiting included                                                          | Queue depth and document size                         |
| `DOCGEN_PDFA_NONCOMPLIANT`    | The output is not PDF/A-2u                                                                 | A template change or a renderer upgrade               |
| `DOCGEN_EXPORT_TOO_LARGE`     | Over the input, output or page limit                                                       | `DEFAULT_RENDER_LIMITS`                               |
| `DOCGEN_CANCELLED`            | The caller aborted                                                                         | Nothing                                               |

A `DOCGEN_GLYPH_MISSING` warning on a successful render names the fields holding a character
the bundled fonts cannot draw.

Every failure is logged once as `document render failed` with the code and identifiers, never
the message. The in-memory fake refuses the same inadmissible requests as the adapter.

## Limits to know

- The same input does not give the same bytes. Store the hash of the file that was issued.
- Arabic is stored in the PDF as contextual glyph forms. NFKC normalisation gives back the
  letters; a search index must apply it.
