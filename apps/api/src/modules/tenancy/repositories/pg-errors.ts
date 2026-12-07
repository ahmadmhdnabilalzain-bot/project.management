const UNIQUE_VIOLATION = '23505';

/**
 * True when `error` is (or wraps, as Drizzle does) a Postgres unique violation.
 * Pass `constraint` to match one constraint only; anything else is not ours to
 * translate and must keep propagating.
 */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
  if (typeof cause !== 'object' || cause === null) {
    return false;
  }
  const { code, constraint: violated } = cause as { code?: unknown; constraint?: unknown };
  return code === UNIQUE_VIOLATION && (constraint === undefined || violated === constraint);
}
