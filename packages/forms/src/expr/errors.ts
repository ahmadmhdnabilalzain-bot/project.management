/**
 * Stable error catalogue of the expression engine (design forms-builder.md §2.5.4, §2.5.6).
 * The same condition always yields the same code. Messages are English and for logs and
 * tests only: the builder shows the code plus `position` and `params` through its own
 * bilingual catalogue.
 */
export const EXPR_ERROR_CODES = {
  /** The text is not in the grammar (also: any character the grammar does not know). */
  syntax: 'EXPR_SYNTAX',
  /** Longer than `maxExpressionLength`. Checked before anything is tokenised. */
  tooLong: 'EXPR_TOO_LONG',
  /** More AST nodes than `maxNodes`. */
  tooComplex: 'EXPR_TOO_COMPLEX',
  /** Nested deeper than `maxDepth`. */
  tooDeep: 'EXPR_TOO_DEEP',
  /** A runtime budget was exceeded: steps, list length or produced string length. */
  budget: 'EXPR_BUDGET',
  /** A name is not a declared field (or projection). */
  unknownRef: 'EXPR_UNKNOWN_REF',
  /** A call names a function that is not in the whitelist. */
  unknownFn: 'EXPR_UNKNOWN_FN',
  /** Wrong number of arguments. */
  arity: 'EXPR_ARITY',
  /** An operand or argument has the wrong type. */
  type: 'EXPR_TYPE',
  /** A value is outside what an operation accepts (digits, date range, non-finite result). */
  range: 'EXPR_RANGE',
  /** A computed field depends on itself, directly or through others. */
  cycle: 'EXPR_CYCLE',
} as const;

export type ExprErrorCode = (typeof EXPR_ERROR_CODES)[keyof typeof EXPR_ERROR_CODES];

export interface ExprErrorOptions {
  /** Zero-based UTF-16 offset in the expression text, when the error has a location. */
  readonly position?: number;
  /** Values the bilingual message needs (a function name, a limit). No answer data. */
  readonly params?: Readonly<Record<string, string | number>>;
}

/** The only error type the engine throws for bad input. Anything else is a bug in the engine. */
export class ExprError extends Error {
  readonly code: ExprErrorCode;
  readonly position: number | undefined;
  readonly params: Readonly<Record<string, string | number>>;

  constructor(code: ExprErrorCode, message: string, options: ExprErrorOptions = {}) {
    super(message);
    this.name = 'ExprError';
    this.code = code;
    this.position = options.position;
    this.params = options.params ?? {};
  }
}
