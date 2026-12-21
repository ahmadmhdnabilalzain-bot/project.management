/**
 * The telemetry attribute allow-list (ADR-0018 O6, "The span attribute allow-list").
 *
 * Deny by default: a key that is not listed here never leaves the process. Every
 * entry is class S0 (spec 01 section 3.5), and the type only accepts `S0`, so
 * adding a more sensitive class needs a type change a reviewer will see.
 *
 * This module is plain data and pure functions with no OpenTelemetry dependency.
 * `docs/decisions/0018-observability.md` holds the same table, and a unit test
 * compares the two so they cannot drift. To add a key, add it to the ADR table
 * and to `DECLARED_ATTRIBUTES` in the same change (see docs/development.md).
 */

import { REDACTED, isSensitiveKey, scrubString } from './sensitive-data.js';
import { isBlockedValue } from './value-blocklist.js';

/** Only S0 attributes may be declared. */
export type AttributeDataClass = 'S0';

export interface DeclaredAttribute {
  readonly key: string;
  readonly dataClass: AttributeDataClass;
}

const s0 = (...keys: readonly string[]): readonly DeclaredAttribute[] =>
  keys.map((key) => ({ key, dataClass: 'S0' }));

/** Same order as the ADR table. */
export const DECLARED_ATTRIBUTES: readonly DeclaredAttribute[] = [
  ...s0(
    'http.request.method',
    'http.route',
    'http.response.status_code',
    'url.scheme',
    'server.address',
    'network.protocol.version',
    'error.type',
    'exception.type',
    'db.system.name',
    'db.operation.name',
    'db.collection.name',
    'messaging.system',
    'messaging.operation.type',
    'messaging.message.id',
    'pm.route.class',
    'pm.tenant.bucket',
    'pm.telemetry.signal',
    'pm.attempt',
    'pm.consumer',
    'pm.event.type',
    'pm.error.code',
    'pm.email.outcome',
    'pm.db.error.class',
    'pm.ai.feature',
    'pm.ai.model.id',
    'pm.ai.outcome',
    'pm.ai.input.tokens',
    'pm.ai.output.tokens',
    'pm.ai.check.class',
  ),
];

const ALLOWED_KEYS: ReadonlySet<string> = new Set(DECLARED_ATTRIBUTES.map((a) => a.key));

/** String values are cut at this length (ADR-0018 O6, layer 2). */
export const MAX_ATTRIBUTE_VALUE_LENGTH = 256;

export type AttributePrimitive = string | number | boolean;
export type AttributeValue = AttributePrimitive | readonly AttributePrimitive[];

export function isAllowedAttribute(key: string): boolean {
  return ALLOWED_KEYS.has(key);
}

/** Marks a value that must not be exported; the attribute is dropped and counted. */
const DROP = Symbol('drop');

function scrubPrimitive(value: unknown, key: string): AttributePrimitive | typeof DROP {
  if (typeof value === 'string') {
    return isBlockedValue(value, key)
      ? DROP
      : scrubString(value).slice(0, MAX_ATTRIBUTE_VALUE_LENGTH);
  }
  // Numbers and booleans skip the value blocklist by design: the blocklist looks for text shapes
  // (tokens, emails, phone numbers, ids), and declared numeric attributes are S0 counts or codes
  // (status code, attempt, token counts). A numeric attribute must never carry an identifier.
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  return DROP;
}

function scrubAttributeValue(value: unknown, key: string): AttributeValue | typeof DROP {
  if (!Array.isArray(value)) {
    return scrubPrimitive(value, key);
  }
  const items = (value as readonly unknown[]).map((item) => scrubPrimitive(item, key));
  // One bad item drops the whole attribute: a partly blocked list is not worth the risk.
  return items.some((item) => item === DROP) ? DROP : (items as AttributePrimitive[]);
}

export interface FilteredAttributes {
  readonly attributes: Record<string, AttributeValue>;
  /** Keys removed: undeclared keys, blocked values and values of a type that cannot be exported. */
  readonly dropped: number;
}

/**
 * Keeps only declared keys, and only values that pass the value blocklist.
 *
 * - An undeclared key is dropped, whatever its value.
 * - A declared key that the shared classifier also calls sensitive is blanked
 *   (defence in depth: it cannot happen while the list is S0 only).
 * - A string that matches the value blocklist (bearer token, JWT, email, UAE phone, IBAN,
 *   presigned signature) drops its attribute, in an array too.
 * - Other strings are scrubbed of presigned-URL parameters and cut to 256 characters.
 *   Numbers and booleans pass through. Any other value (objects, functions, symbols,
 *   null) is dropped.
 *
 * Never throws, whatever the input. `dropped` feeds `pm.telemetry.attributes_dropped`.
 */
export function filterAttributes(
  attributes: Readonly<Record<string, unknown>>,
): FilteredAttributes {
  const result: Record<string, AttributeValue> = {};
  let dropped = 0;
  for (const key of Object.keys(attributes)) {
    if (!isAllowedAttribute(key)) {
      dropped += 1;
    } else if (isSensitiveKey(key)) {
      result[key] = REDACTED;
    } else {
      const value = scrubAttributeValue(attributes[key], key);
      if (value === DROP) {
        dropped += 1;
      } else {
        result[key] = value;
      }
    }
  }
  return { attributes: result, dropped };
}

/** The attributes of {@link filterAttributes}, without the count. */
export function scrubAttributes(
  attributes: Readonly<Record<string, unknown>>,
): Record<string, AttributeValue> {
  return filterAttributes(attributes).attributes;
}
