/**
 * Log scrubbing for the sensitive data classes in spec 01 §3.5 and threat model
 * T-29. Logs are retained, copied and searched widely, so nothing in S2 (commercial),
 * S3 (personal data) or S4 (wages and bank details) may reach them, whoever calls the logger.
 */

import { EventEmitter } from 'node:events';
import { stdSerializers } from 'pino';
import { removeRegisteredValues } from './registered-values.js';

export const REDACTED = '[redacted]';

/** Field names per data class. Matching ignores case and separators (`emirates_id` = `emiratesId`). */
export const SENSITIVE_FIELDS = {
  /**
   * S2 commercial data (spec 01 section 3.5, spec 05 section 3.3): rates, prices, contract and
   * variation values, certified and payment amounts, back-charges, supplier quotes, bond and
   * escrow account numbers. The same keys are in the ADR-0018 "Amendment 1" table, and a unit
   * test fails if the two differ.
   */
  S2: [
    'amount',
    'amounts',
    'rate',
    'rates',
    'unitRate',
    'unitPrice',
    'price',
    'boqPrice',
    'lineAmount',
    'contractRate',
    'contractValue',
    'contractSum',
    'contractAmount',
    'subcontractRate',
    'subcontractValue',
    'subcontractSum',
    'ipcAmount',
    'certifiedAmount',
    'paymentAmount',
    'variationValue',
    'voValue',
    'backchargeAmount',
    'supplierQuote',
    'quoteAmount',
    'bondNumber',
    'escrowAccount',
    'escrowAccountNumber',
  ],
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
  /** What people write to each other (ADR-0020 D7): logs carry ids, lengths and reasons. */
  CONTENT: ['body', 'text'],
  /**
   * Key material and decrypted values (P-KEY, threat model T-35). A key id is loggable and is
   * not listed; the key itself, the wrapped key, the root key and a plaintext never are.
   */
  KEY: [
    'dataKey',
    'wrappedKey',
    'wrappedDataKey',
    'rootKey',
    'devRootKey',
    'privateKey',
    'secretKey',
    'signingSeed',
    'keyMaterial',
    // The configuration names of the development roots, as the config object and as the environment.
    'developmentRootKey',
    'developmentRetiredRootKeys',
    'cryptoDevRootKey',
    'cryptoDevRetiredRootKeys',
    'plaintext',
    'decrypted',
    // Credentials of a caller or of this process. `LOG_REDACTED_PATHS` reaches one level only.
    'password',
    'token',
    'accessToken',
    'refreshToken',
    'sessionToken',
    'authorization',
    'cookie',
    'set-cookie',
    'idToken',
    'apiKey',
    'x-vault-token',
    'clientSecret',
    'secretAccessKey',
  ],
} as const;

const ALL_SENSITIVE_FIELDS = [
  ...SENSITIVE_FIELDS.S2,
  ...SENSITIVE_FIELDS.S3,
  ...SENSITIVE_FIELDS.S4,
  ...SENSITIVE_FIELDS.KEY,
  ...SENSITIVE_FIELDS.CONTENT,
] as const;

const normalise = (key: string): string => key.toLowerCase().replaceAll(/[^a-z0-9]/g, '');

const SENSITIVE_KEYS: ReadonlySet<string> = new Set(ALL_SENSITIVE_FIELDS.map(normalise));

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
    ALL_SENSITIVE_FIELDS.flatMap((field) => {
      const snake = field.replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
      return [field, snake, field.toLowerCase()].map((spelling) => [spelling, () => REDACTED]);
    }),
  );

/** Application-level encrypted columns (`passport_enc`, `wageEnc`, `ibanEncrypted`). */
const ENCRYPTED_FIELD = /(?:_enc|[a-z]Enc|Encrypted)$/;

/** Percent-decodes up to twice (a key can be double-encoded); a malformed sequence leaves the text as is. */
function decodeKey(key: string): string {
  let decoded = key;
  for (let round = 0; round < 2; round += 1) {
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      return decoded;
    }
  }
  return decoded;
}

/**
 * An AWS request-signing field used as a key, for example a parsed query
 * (`{ 'X-Amz-Signature': '...' }`) or a header map. Matches any case, with dashes,
 * underscores, camelCase or percent-encoded dashes.
 */
function isAmzSigningKey(key: string): boolean {
  return normalise(decodeKey(key)).startsWith('xamz');
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(normalise(key)) || ENCRYPTED_FIELD.test(key) || isAmzSigningKey(key);
}

/**
 * A presigned URL is a bearer credential: blank the value of every `X-Amz-*`
 * parameter, in URLs, bare query strings, header form (`X-Amz-Signature: v`) and JSON
 * (`"X-Amz-Signature":"v"`, also with escaped quotes inside another JSON string).
 * A parameter is recognised after the start of a string or line, a URL separator
 * (`? & ;`), whitespace, a comma, a quote, `/`, `#` or `:`, and in the percent-encoded
 * forms a URL takes when nested inside another URL or logged after encoding
 * (`X%2DAmz%2DSignature%3D...`, lowercase `%2d`, double-encoded `%252D`, encoded
 * dashes inside the name such as `X-Amz-Security%2DToken`, `%2526` as an encoded `&`).
 * Deeper (triple) encoding is not decoded; a presigned URL should never be logged at all.
 *
 * Group 1 keeps the separator and name; the value runs to the next `&` / `%26`,
 * fragment (`#` / `%23`), whitespace or quote.
 *
 * No nested quantifiers and no overlapping alternatives (dash forms start with `-`
 * or `%`, name characters are alphanumeric), so matching stays linear: see the
 * 200 KB timing guard in the tests.
 */
const DASH = '(?:-|%2D|%252D)';
const ASSIGN = '(?:=|%3D|%253D|\\\\?["\']?[ \\t]*:[ \\t]*(?:\\\\?["\'])?)';
const PRESIGNED_PARAMETER = new RegExp(
  `((?:^|[?&;,\\s'"/#:]|%3F|%26|%3B|%253F|%2526|%253B)X${DASH}Amz(?:${DASH}|[A-Za-z0-9])+${ASSIGN})(?:(?!%26|%2526|%23)[^&#\\s"'<>])*`,
  'gim',
);

/**
 * The user and password of `scheme://user:password@host`: connection URLs (PostgreSQL, Valkey,
 * AMQP, S3, HTTP) reach logs through client libraries' error messages. Two forms: one without
 * white space (quotes, `<`, backslashes and the like are accepted inside a password by URL
 * parsers), and `user:password` with raw spaces, which they accept too. Neither is taken where a
 * host and port close like a JSON or list value (`"redis://valkey:6379",`), and the spaced form is
 * not taken after a port (`valkey:6379 refused ... a@b`), so the text that follows a URL
 * without credentials survives. A password of digits followed by a space is the price.
 * The lookbehind starts a match only after `://` and no part can pass a `/`, so it stays
 * linear on long input. A password holding a raw `/`, `?` or `#` makes the URL invalid and is
 * not recognised.
 */
const HOST_PORT = String.raw`(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9._-]+)(?::\d{1,5})?`;
/** The quote may itself be escaped, inside a JSON string. */
const QUOTE = String.raw`\\*["'\x60]`;
const AFTER_VALUE = String.raw`\s*(?:,\s*(?:\\*["'\x60]|[{\[])|[}\]](?:[\s,}\]"'\x60]|$))`;
const CLOSED_VALUE = `(?!${HOST_PORT}${QUOTE}${AFTER_VALUE})`;
const PACKED_USERINFO = String.raw`[^\s/?#]*@`;
const PORT_THEN_TEXT = String.raw`\d{1,5}(?:[\s"',)\]}]|$)`;
const SPACED_USERINFO = String.raw`[^\s/?#:@"']*:(?!${PORT_THEN_TEXT})[^/?#\r\n]*@`;
const URL_USERINFO = new RegExp(
  `(?<=://)${CLOSED_VALUE}(?:${PACKED_USERINFO}|${SPACED_USERINFO})`,
  'g',
);

export function scrubString(value: string): string {
  return removeRegisteredValues(value, REDACTED)
    .replaceAll(PRESIGNED_PARAMETER, `$1${REDACTED}`)
    .replaceAll(URL_USERINFO, `${REDACTED}@`);
}

const MAX_DEPTH = 8;

/**
 * Values that JSON would not write the way they read: a URL (its credentials), binary data (its
 * bytes, one number each) and event emitters such as clients and sockets, which hold connection
 * settings. Returns undefined for everything else.
 */
function opaqueForm(value: object): string | undefined {
  if (value instanceof URL) {
    return scrubString(value.href);
  }
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return `[binary ${String(value.byteLength)} bytes]`;
  }
  return value instanceof EventEmitter ? `[${value.constructor.name}]` : undefined;
}

function scrub(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') {
    return scrubString(value);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const opaque = opaqueForm(value);
  if (opaque !== undefined) {
    return opaque;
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
    return scrubContents(value, depth, seen);
  } finally {
    // Only an ancestor counts as a cycle; the same object twice in siblings is fine.
    seen.delete(value);
  }
}

/** Walks what JSON would write: `toJSON` when there is one, else the own enumerable properties. */
function scrubContents(value: object, depth: number, seen: WeakSet<object>): unknown {
  if (value instanceof Error) {
    // An Error under any key (not only `err`) would otherwise be JSON-stringified with its
    // own enumerable properties, including bound query parameters.
    return sanitizeSerializedError(stdSerializers.errWithCause(value), depth + 1, seen);
  }
  if ('toJSON' in value && typeof value.toJSON === 'function') {
    return scrub((value as { toJSON(): unknown }).toJSON(), depth + 1, seen);
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => scrub(item, depth + 1, seen));
  }
  return scrubRecord(value as Record<string, unknown>, depth, seen);
}

/**
 * The last pass, over the finished line: child bindings and anything else that reached it around
 * the hooks above. For pino's `streamWrite` hook.
 */
export function scrubLogLine(line: string): string {
  return removeRegisteredValues(line, REDACTED);
}

/**
 * The request and response of a log line. A live one (an event emitter) is left for its pino
 * serializer, which picks fields from it and scrubs them; anything else is scrubbed like any field.
 */
const SERIALIZED_KEYS: ReadonlySet<string> = new Set(['req', 'res']);

function scrubRecord(
  record: Record<string, unknown>,
  depth: number,
  seen: WeakSet<object>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(record)) {
    // The key text can carry a presigned parameter itself (a URL used as a key).
    if (depth === 0 && SERIALIZED_KEYS.has(key) && item instanceof EventEmitter) {
      result[key] = item;
      continue;
    }
    result[scrubString(key)] = isSensitiveKey(key) ? REDACTED : scrub(item, depth + 1, seen);
  }
  return result;
}

/** Scrubs one logged argument of any type (used for interpolation arguments such as `%j`). */
export function scrubValue(value: unknown): unknown {
  return scrub(value, 0, new WeakSet<object>());
}

/** Deep-copies a log object with S3/S4 fields blanked and presigned-URL parameters stripped. */
export function scrubLogObject(object: Record<string, unknown>): Record<string, unknown> {
  return scrubRecord(object, 0, new WeakSet<object>([object]));
}

/**
 * The error pino would copy the message from, by pino's own rule: no message argument, no
 * `message` field, and an error either as the first argument or under its `err` key.
 */
function errorPinoWouldQuote(args: readonly unknown[]): object | undefined {
  const [first, message] = args;
  if (message !== undefined || typeof first !== 'object' || first === null) {
    return undefined;
  }
  if (first instanceof Error) {
    return first;
  }
  const fields = first as { readonly err?: unknown; readonly message?: unknown };
  return fields.message === undefined && typeof fields.err === 'object' && fields.err !== null
    ? fields.err
    : undefined;
}

/**
 * The arguments of one log call, scrubbed. For pino's `logMethod` hook: message and
 * interpolation strings, objects after the first (the first goes through `formatters.log`), and
 * the message pino would otherwise copy raw from an error.
 */
export function scrubLogArguments(args: readonly unknown[]): unknown[] {
  const scrubbed = args.map((arg, index) => {
    if (typeof arg === 'string') {
      return scrubString(arg);
    }
    return index > 0 && typeof arg === 'object' && arg !== null ? scrubValue(arg) : arg;
  });
  const error = errorPinoWouldQuote(args);
  if (error !== undefined) {
    // An error-like object passes through `errWithCause` unchanged.
    const serialized = sanitizeSerializedError(stdSerializers.errWithCause(error as Error));
    scrubbed[1] = (serialized as { readonly message?: string }).message ?? '';
  }
  return scrubbed;
}

/**
 * Properties of a logged error that are kept. Everything else is dropped, because a
 * deny-list always misses a spelling (`DETAIL`, `values`, `row`, `data.detail`, ...). A new
 * field that is safe and useful for debugging is added here on purpose.
 *
 * `query` is the SQL text with placeholders (never values): parameter text is still cut.
 */
const ERROR_FIELD_ALLOWLIST: ReadonlySet<string> = new Set([
  'type',
  'name',
  'message',
  'stack',
  'cause',
  'aggregateErrors',
  'code',
  'status',
  'statusCode',
  'errno',
  'syscall',
  'severity',
  'constraint',
  'table',
  'column',
  'schema',
  'routine',
  'dataType',
  'query',
]);

/**
 * SQLSTATE classes 22 (data exception) and 23 (integrity constraint violation):
 * PostgreSQL puts the offending value into `message` itself, for example
 * `invalid input syntax for type uuid: "<value>"` or
 * `date/time field value out of range: "<value>"`.
 */
const VALUE_BEARING_SQLSTATE = /^2[23][0-9A-Z]{3}$/;

/** `Database error 22P02 (table "workers", column "passport")`: the code plus identifiers, never a value. */
function valueFreeMessage(fields: Record<string, unknown>, code: string): string {
  const identifiers = (['constraint', 'table', 'column'] as const).flatMap((key) => {
    const value = fields[key];
    return typeof value === 'string' ? [`${key} "${value}"`] : [];
  });
  return `Database error ${code}${identifiers.length > 0 ? ` (${identifiers.join(', ')})` : ''}`;
}

/**
 * Drizzle appends `params: <values>` to its message. A value can look like anything, also like a
 * stack frame, so everything after the marker is cut.
 */
function withoutParameterValues(text: string): string {
  const start = text.indexOf('\nparams:');
  return start === -1 ? text : `${text.slice(0, start)}\nparams: ${REDACTED}`;
}

/**
 * A stack repeats its message ahead of the frames. The frames are what follows the message, known
 * from the message itself and never from the look of a line. `header` replaces the message of a
 * value-bearing database error. A stack without its message loses everything from the values on.
 */
function cleanStack(stack: string, message: string, header: string | undefined): string {
  const at = message === '' ? -1 : stack.indexOf(message);
  if (at === -1) {
    return header ?? withoutParameterValues(stack);
  }
  // Behind the frames a joined stack can carry the message of an inner failed query.
  const frames = withoutParameterValues(stack.slice(at + message.length));
  return header === undefined
    ? `${stack.slice(0, at)}${withoutParameterValues(message)}${frames}`
    : `${header}${frames}`;
}

/**
 * Cleans a serialized error (and its `cause` chain and `aggregateErrors`): keeps only
 * allow-listed properties, removes bound parameter values from the message, stack and
 * query, replaces the message of value-bearing database errors (SQLSTATE 22 and 23) with a
 * value-free form, and strips presigned-URL parameters. Safe on any error shape.
 */
export function sanitizeSerializedError(
  serialized: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet<object>(),
): unknown {
  // A `cause` can be a plain string, and it quotes whatever the failing library held.
  if (typeof serialized === 'string') {
    return scrubString(withoutParameterValues(serialized));
  }
  if (typeof serialized !== 'object' || serialized === null) {
    return serialized;
  }
  if (depth >= MAX_DEPTH) {
    return '[truncated]';
  }
  const fields: Record<string, unknown> = Object.fromEntries(Object.entries(serialized));
  const code = typeof fields['code'] === 'string' ? fields['code'] : undefined;
  const valueBearing = code !== undefined && VALUE_BEARING_SQLSTATE.test(code);
  const safeMessage = valueBearing ? valueFreeMessage(fields, code) : undefined;
  const type = typeof fields['type'] === 'string' ? fields['type'] : 'Error';

  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!ERROR_FIELD_ALLOWLIST.has(key)) {
      continue;
    }
    if (key === 'cause') {
      result[key] = sanitizeSerializedError(value, depth + 1, seen);
    } else if (key === 'aggregateErrors' && Array.isArray(value)) {
      // Each item is itself a serialized error (with pino's own prototype, so the generic
      // walk would skip it): sanitise it as an error, not as a plain object.
      result[key] = value.map((item: unknown) => sanitizeSerializedError(item, depth + 1, seen));
    } else if (typeof value === 'string') {
      const message = typeof fields['message'] === 'string' ? fields['message'] : '';
      result[key] = scrubString(sanitizeErrorText(key, value, { safeMessage, type, message }));
    } else {
      result[key] = scrub(value, depth + 1, seen);
    }
  }
  return result;
}

function sanitizeErrorText(
  key: string,
  value: string,
  error: {
    readonly safeMessage: string | undefined;
    readonly type: string;
    readonly message: string;
  },
): string {
  const { safeMessage, type, message } = error;
  if (key === 'message') {
    return safeMessage ?? withoutParameterValues(value);
  }
  if (key === 'stack') {
    const header = safeMessage === undefined ? undefined : `${type}: ${safeMessage}`;
    return cleanStack(value, message, header);
  }
  return key === 'query' ? withoutParameterValues(value) : value;
}
