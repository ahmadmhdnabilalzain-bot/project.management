import type { Scalar, Value } from './ast.js';
import { EXPR_ERROR_CODES, ExprError } from './errors.js';

export function isScalar(value: unknown): value is Scalar {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

export function isValue(value: unknown): value is Value {
  return Array.isArray(value) ? value.every(isScalar) : isScalar(value);
}

/** The name used in error params and messages. */
export function typeName(value: Value): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'list';
  return typeof value;
}

/** `-0` would make two equal results hash differently, so every number is normalised. */
export function finite(value: number, operation: string): number {
  if (!Number.isFinite(value)) {
    throw new ExprError(EXPR_ERROR_CODES.range, `Result of ${operation} is not a finite number`, {
      params: { operation },
    });
  }
  return value === 0 ? 0 : value;
}

export function typeError(
  expected: string,
  actual: Value,
  context: string,
  position?: number,
): ExprError {
  return new ExprError(
    EXPR_ERROR_CODES.type,
    `${context} expects ${expected}, got ${typeName(actual)}`,
    {
      ...(position === undefined ? {} : { position }),
      params: { expected, actual: typeName(actual), context },
    },
  );
}

/** A scalar number, or null when unanswered. Anything else is a type error. */
export function asNumber(value: Value, context: string): number | null {
  if (value === null) return null;
  if (typeof value === 'number') return value;
  throw typeError('a number', value, context);
}

export function asText(value: Value, context: string): string | null {
  if (value === null) return null;
  if (typeof value === 'string') return value;
  throw typeError('text', value, context);
}

export function asList(value: Value, context: string): readonly Scalar[] | null {
  if (value === null) return null;
  if (Array.isArray(value)) return value as readonly Scalar[];
  throw typeError('a list', value, context);
}

/** Truthiness for conditions: null is false, any non-boolean is a type error. */
export function asCondition(value: Value, context: string): boolean {
  if (value === null) return false;
  if (typeof value === 'boolean') return value;
  throw typeError('a boolean', value, context);
}

/** True when a value counts as answered (design §2.5.3 `is_answered`). */
export function isAnswered(value: Value): boolean {
  if (value === null) return false;
  if (Array.isArray(value)) return value.some((item) => item !== null);
  return true;
}
