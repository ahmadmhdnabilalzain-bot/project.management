/**
 * Stable, machine-readable error catalogue for the rules library
 * (docs/ENGINEERING_STANDARDS.md §4, §5). The same condition always yields the same code.
 */
export const RULE_ERROR_CODES = {
  /** No effective rule for (key, jurisdiction, date). There is never a default value. */
  notFound: 'RULE_NOT_FOUND',
  /** Two packs (or entries) define the same key for the same jurisdiction on the same day. */
  packsOverlap: 'RULE_PACKS_OVERLAP',
  /** A pack that is not fully verified was used in a production context. */
  packUnverified: 'RULE_PACK_UNVERIFIED',
  /** A pack's content does not match its declared (or pinned) content hash. */
  hashMismatch: 'RULE_PACK_HASH_MISMATCH',
  /** A pack does not match the manifest schema. */
  packInvalid: 'RULE_PACK_INVALID',
  /** The same pack id and version was loaded twice. */
  packDuplicate: 'RULE_PACK_DUPLICATE',
  /** A more specific jurisdiction defines a key that a less specific `binding` rule forbids it to. */
  precedenceConflict: 'RULE_PRECEDENCE_CONFLICT',
  /** A pinned pack (id + version) is not loaded. */
  pinnedPackNotFound: 'RULE_PINNED_PACK_NOT_FOUND',
  /** The resolved value is not of the type the caller asked for. */
  valueTypeMismatch: 'RULE_VALUE_TYPE_MISMATCH',
  /** The query (jurisdiction, date, pin) is malformed. */
  invalidQuery: 'RULE_INVALID_QUERY',
} as const;

export type RuleErrorCode = (typeof RULE_ERROR_CODES)[keyof typeof RULE_ERROR_CODES];

export interface RuleErrorOptions {
  readonly cause?: unknown;
  /** Identifiers and values needed to reproduce the failure in a test. No personal data. */
  readonly details?: Readonly<Record<string, unknown>>;
}

/** Base class: every failure from this package is a RuleError with a stable `code`. */
export class RuleError extends Error {
  readonly code: RuleErrorCode;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: RuleErrorCode, message: string, options: RuleErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.details = options.details ?? {};
  }
}

export class RuleNotFoundError extends RuleError {
  constructor(message: string, details: Readonly<Record<string, unknown>>) {
    super(RULE_ERROR_CODES.notFound, message, { details });
  }
}

export class OverlappingPacksError extends RuleError {
  constructor(message: string, details: Readonly<Record<string, unknown>>) {
    super(RULE_ERROR_CODES.packsOverlap, message, { details });
  }
}

export class UnverifiedPackError extends RuleError {
  constructor(message: string, details: Readonly<Record<string, unknown>>) {
    super(RULE_ERROR_CODES.packUnverified, message, { details });
  }
}

export class ContentHashMismatchError extends RuleError {
  constructor(message: string, details: Readonly<Record<string, unknown>>) {
    super(RULE_ERROR_CODES.hashMismatch, message, { details });
  }
}

export class PackValidationError extends RuleError {
  constructor(message: string, options: RuleErrorOptions) {
    super(RULE_ERROR_CODES.packInvalid, message, options);
  }
}

export class DuplicatePackError extends RuleError {
  constructor(message: string, details: Readonly<Record<string, unknown>>) {
    super(RULE_ERROR_CODES.packDuplicate, message, { details });
  }
}

export class PrecedenceConflictError extends RuleError {
  constructor(message: string, details: Readonly<Record<string, unknown>>) {
    super(RULE_ERROR_CODES.precedenceConflict, message, { details });
  }
}

export class PinnedPackNotFoundError extends RuleError {
  constructor(message: string, details: Readonly<Record<string, unknown>>) {
    super(RULE_ERROR_CODES.pinnedPackNotFound, message, { details });
  }
}

export class ValueTypeMismatchError extends RuleError {
  constructor(message: string, details: Readonly<Record<string, unknown>>) {
    super(RULE_ERROR_CODES.valueTypeMismatch, message, { details });
  }
}

export class InvalidQueryError extends RuleError {
  constructor(message: string, options: RuleErrorOptions) {
    super(RULE_ERROR_CODES.invalidQuery, message, options);
  }
}
