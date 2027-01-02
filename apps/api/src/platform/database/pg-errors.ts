const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';
const CHECK_VIOLATION = '23514';

/** Postgres error fields behind a driver error; Drizzle wraps the driver error as `cause`. */
function pgFields(error: unknown): { code?: unknown; constraint?: unknown } | undefined {
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
  return typeof cause === 'object' && cause !== null ? cause : undefined;
}

/**
 * True when `error` is (or wraps, as Drizzle does) a Postgres unique violation.
 * Pass `constraint` to match one constraint only; anything else is not ours to
 * translate and must keep propagating.
 */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const fields = pgFields(error);
  return (
    fields?.code === UNIQUE_VIOLATION &&
    (constraint === undefined || fields.constraint === constraint)
  );
}

/**
 * True when `error` is (or wraps) a Postgres foreign-key violation raised by
 * one of the named constraints. The constraints are required: a blanket match
 * would hide unrelated integrity failures.
 */
export function isForeignKeyViolation(error: unknown, constraints: readonly string[]): boolean {
  const fields = pgFields(error);
  return (
    fields?.code === FOREIGN_KEY_VIOLATION &&
    typeof fields.constraint === 'string' &&
    constraints.includes(fields.constraint)
  );
}

/** True when `error` is (or wraps) a Postgres check violation raised under `constraint`. */
export function isCheckViolation(error: unknown, constraint: string): boolean {
  const fields = pgFields(error);
  return fields?.code === CHECK_VIOLATION && fields.constraint === constraint;
}

/** The constraint a refusal names, our own `RAISE ... USING CONSTRAINT` included. */
export function constraintOf(error: unknown): string | undefined {
  const constraint = pgFields(error)?.constraint;
  return typeof constraint === 'string' ? constraint : undefined;
}

/** True when `error` is (or wraps) a refusal under this SQLSTATE, for the codes our own SQL raises. */
export function hasSqlState(error: unknown, state: string): boolean {
  return pgFields(error)?.code === state;
}

/** The SQLSTATE behind `error`, for a message that may not repeat the driver's own. */
export function sqlStateOf(error: unknown): string | undefined {
  const code = pgFields(error)?.code;
  return typeof code === 'string' ? code : undefined;
}
