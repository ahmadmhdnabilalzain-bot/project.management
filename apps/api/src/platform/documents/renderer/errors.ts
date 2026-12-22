import { DOCUMENT_GENERATION_ERROR_CODES, type DocumentGenerationErrorCode } from '@pm/contracts';

export interface DocumentRenderErrorOptions extends ErrorOptions {
  /** True only for transient failures a job may retry (ADR-0017 D6). */
  readonly retryable?: boolean;
  /** What the renderer answered. It can quote the page, so it is kept out of the message. */
  readonly detail?: string;
}

export class DocumentRenderError extends Error {
  readonly retryable: boolean;
  // Private, so that a log serializer copying an error's own properties leaves it out.
  readonly #detail: string | undefined;

  constructor(
    readonly code: DocumentGenerationErrorCode,
    message: string,
    options: DocumentRenderErrorOptions = {},
  ) {
    super(message, options);
    this.name = 'DocumentRenderError';
    this.retryable = options.retryable ?? false;
    this.#detail = options.detail;
  }

  /** For an engineer at a debugger, never for a log. */
  get detail(): string | undefined {
    return this.#detail;
  }
}

/** One thing wrong with a document's content. It never carries a person's text. */
export interface ContentDefect {
  readonly kind: 'glyph_missing' | 'text_lost' | 'font_replaced';
  /** Path of the input field, when the character comes from one. */
  readonly field?: string;
  /** As `U+20C3`. */
  readonly codePoint?: string;
  readonly font?: string;
}

const MAX_DEFECTS = 20;

/** Characters people will type that no bundled font has, and what to write instead. */
const REPLACEMENTS: Readonly<Record<string, string>> = {
  'U+20C3': 'no bundled font has the dirham sign: write AED in English and درهم in Arabic',
};

// Messages reach logs. Beside a field, the code point of lost text would tell a letter of it,
// so it is named only for a character no font has.
const describe = ({ kind, field, codePoint, font }: ContentDefect): string =>
  [kind, field, kind === 'glyph_missing' ? codePoint : undefined, font].filter(Boolean).join(' ');

export class DocumentContentError extends DocumentRenderError {
  // Private, so that a log serializer copying an error's own properties leaves it out.
  readonly #defects: readonly ContentDefect[];

  constructor(code: DocumentGenerationErrorCode, defects: readonly ContentDefect[]) {
    const kept = defects.slice(0, MAX_DEFECTS);
    const named = [...new Set(kept.map(describe))].join('; ');
    const hints = kept.flatMap((defect) => REPLACEMENTS[defect.codePoint ?? ''] ?? []);
    super(code, [`Document content is incomplete: ${named}`, ...new Set(hints)].join('. '));
    this.name = 'DocumentContentError';
    this.#defects = kept;
  }

  /** What is wrong, field by field: for the requester, not for a log. */
  get defects(): readonly ContentDefect[] {
    return this.#defects;
  }

  /**
   * What a log may hold. A field path beside a code point would tell letters of a person's
   * text, so code points are logged only for characters no font has, apart from the fields.
   */
  logSummary(): { kinds: string[]; fields: string[]; fonts: string[]; missing: string[] } {
    const unique = (values: readonly (string | undefined)[]): string[] =>
      [...new Set(values.filter((value) => value !== undefined))].sort();
    return {
      kinds: unique(this.defects.map((defect) => defect.kind)),
      fields: unique(this.defects.map((defect) => defect.field)),
      fonts: unique(this.defects.map((defect) => defect.font)),
      missing: unique(
        this.defects
          .filter((defect) => defect.kind === 'glyph_missing')
          .map((defect) => defect.codePoint),
      ),
    };
  }
}

export const rendererUnavailable = (
  message: string,
  options?: DocumentRenderErrorOptions,
): DocumentRenderError =>
  new DocumentRenderError(
    DOCUMENT_GENERATION_ERROR_CODES.docgenRendererUnavailable,
    message,
    options,
  );

export const tooLarge = (message: string): DocumentRenderError =>
  new DocumentRenderError(DOCUMENT_GENERATION_ERROR_CODES.docgenExportTooLarge, message);
