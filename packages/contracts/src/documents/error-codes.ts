/**
 * Stable codes of document generation (ADR-0017 D8). They describe why a document job failed,
 * so they carry no HTTP status of their own: the job routes (slice S4) map them.
 */
export const DOCUMENT_GENERATION_ERROR_CODES = {
  docgenInputInvalid: 'DOCGEN_INPUT_INVALID',
  docgenRendererUnavailable: 'DOCGEN_RENDERER_UNAVAILABLE',
  docgenRenderTimeout: 'DOCGEN_RENDER_TIMEOUT',
  docgenPdfaNoncompliant: 'DOCGEN_PDFA_NONCOMPLIANT',
  docgenExportTooLarge: 'DOCGEN_EXPORT_TOO_LARGE',
  docgenCancelled: 'DOCGEN_CANCELLED',
  /** The job was never finished and will not be tried again (ADR-0017 D6). */
  docgenStalled: 'DOCGEN_STALLED',
  /** A character has no glyph in the bundled fonts: nothing is rendered. */
  docgenGlyphMissing: 'DOCGEN_GLYPH_MISSING',
  /** The PDF does not hold all of the page's text, or draws it with another font. */
  docgenContentLost: 'DOCGEN_CONTENT_LOST',
} as const;

export type DocumentGenerationErrorCode =
  (typeof DOCUMENT_GENERATION_ERROR_CODES)[keyof typeof DOCUMENT_GENERATION_ERROR_CODES];
