/**
 * Log scrubbing for the sensitive data classes in spec 01 §3.5 and threat model
 * T-29. Logs are retained, copied and searched widely, so nothing in S3 (personal
 * data) or S4 (wages and bank details) may reach them, whoever calls the logger.
 */

import { stdSerializers } from 'pino';

export const REDACTED = '[redacted]';

/** Field names per data class. Matching ignores case and separators (`emirates_id` = `emiratesId`). */
export const SENSITIVE_FIELDS = {
  /** S3 personal data: identity documents, contact details, injury and face data. */
  S3: [
    'emiratesId',
    'emiratesIdNumber',
    'passport',
    'passportNumber',
    'visa',
    'visaNumber',
    'labourCard',
    'labourCardNumber',
    'laborCard',
    'dob',
    'dateOfBirth',
    'phone',
    'phoneNumber',
    'mobile',
    'injuryDetails',
    'facePhoto',
    'faceImage',
  ],
  /** S4 wage and financial personal data. */
  S4: [
    'wage',
    'wages',
    'salary',
    'basicSalary',
    'deductions',
    'iban',
    'bankAccount',
    'bankAccountNumber',
    'accountNumber',
    'bankDetails',
  ],
} as const;

const normalise = (key: string): string => key.toLowerCase().replaceAll(/[^a-z0-9]/g, '');

const SENSITIVE_KEYS: ReadonlySet<string> = new Set(
  [...SENSITIVE_FIELDS.S3, ...SENSITIVE_FIELDS.S4].map(normalise),
);

/**
 * Pino applies a serializer to a property of the same name in a log object AND in
 * `logger.child({...})` bindings, which `formatters.log` never sees. One entry per
 * canonical spelling (camelCase, snake_case, lowercase) blanks those child bindings.
 * Residual limit: a differently spelled key bound on a child logger is not caught
 * (`formatters.log` still catches every spelling in ordinary log objects), so do not
 * bind personal data to child loggers.
 */
export const SENSITIVE_FIELD_SERIALIZERS: Readonly<Record<string, () => string>> =
  Object.fromEntries(
    [...SENSITIVE_FIELDS.S3, ...SENSITIVE_FIELDS.S4].flatMap((field) => {
      const snake = field.replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
      return [field, snake, field.toLowerCase()].map((spelling) => [spelling, () => REDACTED]);
    }),
  );

/** Application-level encrypted columns (`passport_enc`, `wageEnc`, `ibanEncrypted`). */
const ENCRYPTED_FIELD = /(?:_enc|[a-z]Enc|Encrypted)$/;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(normalise(key)) || ENCRYPTED_FIELD.test(key);
}

/**
 * A presigned URL is a bearer credential: blank the value of every `X-Amz-*`
 * query parameter. Also matches the percent-encoded forms a URL takes when it is
 * nested inside another URL or logged after encoding (`X%2DAmz%2DSignature%3D...`,
 * lowercase `%2d`, double-encoded `%252D`, encoded dashes inside the name such as
 * `X-Amz-Security%2DToken`), and a parameter at the start of a string or of a line.
 * Deeper (triple) encoding is not decoded; a presigned URL should never be logged at all.
 *
 * Group 1 keeps the separator and name; the value runs to the next `&` / `%26`,
 * fragment, whitespace or quote.
 */
const DASH = '(?:-|%2D|%252D)';
const EQUALS = '(?:=|%3D|%253D)';
const PRESIGNED_PARAMETER = new RegExp(
  `((?:^|[?&;]|%3F|%26|%3B|%253F|%2526|%253B)X${DASH}Amz(?:${DASH}|[A-Za-z0-9])+${EQUALS})(?:(?!%26|%2526|%23)[^&#\\s"'<>])*`,
  'gim',
);

export function scrubString(value: string): string {
  return value.replaceAll(PRESIGNED_PARAMETER, `$1${REDACTED}`);
}

const MAX_DEPTH = 8;

function isPlainObject(value: object): value is Record<string, unknown> {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function scrub(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') {
    return scrubString(value);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const isError = value instanceof Error;
  // Other class instances (sockets, streams) are not walked.
  if (!isError && !Array.isArray(value) && !isPlainObject(value)) {
    return value;
  }
  // Depth and cycle guards come first so no branch below can recurse without bound.
  if (depth >= MAX_DEPTH) {
    return '[truncated]';
  }
  if (seen.has(value)) {
    return '[circular]';
  }
  seen.add(value);
  try {
    if (isError) {
      // An Error under any key (not only `err`) would otherwise be JSON-stringified with its
      // own enumerable properties, including bound query parameters.
      return sanitizeSerializedError(stdSerializers.errWithCause(value), depth + 1, seen);
    }
    if (Array.isArray(value)) {
      return value.map((item: unknown) => scrub(item, depth + 1, seen));
    }
    return isPlainObject(value) ? scrubRecord(value, depth, seen) : value;
  } finally {
    // Only an ancestor counts as a cycle; the same object twice in siblings is fine.
    seen.delete(value);
  }
}

function scrubRecord(
  record: Record<string, unknown>,
  depth: number,
  seen: WeakSet<object>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(record)) {
    result[key] = isSensitiveKey(key) ? REDACTED : scrub(item, depth + 1, seen);
  }
  return result;
}

/** Deep-copies a log object with S3/S4 fields blanked and presigned-URL parameters stripped. */
export function scrubLogObject(object: Record<string, unknown>): Record<string, unknown> {
  return scrubRecord(object, 0, new WeakSet<object>([object]));
}

/**
 * PostgreSQL error fields that echo data (`detail` carries the conflicting value
 * of a unique violation, `where` a PL/pgSQL line, `hint` and `internalQuery` more
 * of the same) and driver fields that carry bound parameter values.
 */
const DATABASE_ECHO_FIELDS = ['detail', 'where', 'hint', 'internalQuery', 'parameters', 'params'];

/** Drizzle appends `params: <values>` to its message, which the stack repeats. */
function withoutParameterValues(text: string): string {
  const start = text.indexOf('\nparams:');
  if (start === -1) {
    return text;
  }
  const nextFrame = text.indexOf('\n    at ', start);
  return `${text.slice(0, start)}\nparams: ${REDACTED}${nextFrame === -1 ? '' : text.slice(nextFrame)}`;
}

/**
 * Cleans a serialized error (and its `cause` chain): drops database echo fields,
 * removes bound parameter values from the message and stack, and strips
 * presigned-URL parameters. Safe on any error shape.
 */
export function sanitizeSerializedError(
  serialized: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet<object>(),
): unknown {
  if (typeof serialized !== 'object' || serialized === null) {
    return serialized;
  }
  if (depth >= MAX_DEPTH) {
    return '[truncated]';
  }
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(serialized)) {
    if (DATABASE_ECHO_FIELDS.includes(key)) {
      continue;
    }
    if (key === 'cause') {
      result[key] = sanitizeSerializedError(value, depth + 1, seen);
    } else if (key === 'aggregateErrors' && Array.isArray(value)) {
      // Each item is itself a serialized error (with pino's own prototype, so the generic
      // walk would skip it): sanitise it as an error, not as a plain object.
      result[key] = value.map((item: unknown) => sanitizeSerializedError(item, depth + 1, seen));
    } else if (isSensitiveKey(key)) {
      // Checked before the value's type: a sensitive field is blanked whether it holds a string or an object.
      result[key] = REDACTED;
    } else if (typeof value === 'string') {
      result[key] = scrubString(
        key === 'message' || key === 'stack' ? withoutParameterValues(value) : value,
      );
    } else {
      result[key] = scrub(value, depth + 1, seen);
    }
  }
  return result;
}
