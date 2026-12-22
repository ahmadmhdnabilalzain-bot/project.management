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
const MAX_CODE_POINTS = 5;

/** Characters people will type that no bundled font has, and what to write instead. */
const REPLACEMENTS: Readonly<Record<string, string>> = {
  'U+20C3': 'no bundled font has the dirham sign: write AED in English and درهم in Arabic',
  'U+01E7': 'a g with this mark cannot be archived: write g',
  'U+01F5': 'a g with this mark cannot be archived: write g',
  'U+1E21': 'a g with this mark cannot be archived: write g',
};

const unique = (values: readonly (string | undefined)[]): string[] =>
  [...new Set(values.filter((value) => value !== undefined))].sort();

const missingCodePoints = (defects: readonly ContentDefect[]): string[] =>
  unique(
    defects.filter((defect) => defect.kind === 'glyph_missing').map((defect) => defect.codePoint),
  );

/**
 * Messages reach logs. A field's code points in the order typed would spell its value, so they
 * are sorted, counted and cut short. Lost text names no code point at all: beside a field it
 * would tell a letter of it.
 */
function describe(defects: readonly ContentDefect[]): string {
  const groups = new Map<string, ContentDefect[]>();
  for (const defect of defects) {
    const name = [defect.kind, defect.field, defect.font].filter(Boolean).join(' ');
    groups.set(name, [...(groups.get(name) ?? []), defect]);
  }
  const described = [...groups].map(([name, group]) => {
    const codes = missingCodePoints(group);
    if (codes.length === 0) return name;
    const noun = codes.length === 1 ? 'character' : 'characters';
    return `${name} (${codes.length} ${noun}: ${codes.slice(0, MAX_CODE_POINTS).join(', ')})`;
  });
  return described.slice(0, MAX_DEFECTS).join('; ');
}

export class DocumentContentError extends DocumentRenderError {
  // Private, so that a log serializer copying an error's own properties leaves it out.
  readonly #defects: readonly ContentDefect[];

  constructor(code: DocumentGenerationErrorCode, defects: readonly ContentDefect[]) {
    const kept = defects.slice(0, MAX_DEFECTS);
    const named = describe(defects);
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
    return {
      kinds: unique(this.defects.map((defect) => defect.kind)),
      fields: unique(this.defects.map((defect) => defect.field)),
      fonts: unique(this.defects.map((defect) => defect.font)),
      missing: missingCodePoints(this.defects).slice(0, MAX_CODE_POINTS),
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
