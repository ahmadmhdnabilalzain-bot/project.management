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

function scrubPrimitive(value: unknown): AttributePrimitive | undefined {
  if (typeof value === 'string') {
    return scrubString(value).slice(0, MAX_ATTRIBUTE_VALUE_LENGTH);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  return undefined;
}

function scrubAttributeValue(value: unknown): AttributeValue | undefined {
  if (Array.isArray(value)) {
    const items = (value as readonly unknown[]).flatMap((item) => {
      const scrubbed = scrubPrimitive(item);
      return scrubbed === undefined ? [] : [scrubbed];
    });
    return items;
  }
  return scrubPrimitive(value);
}

/**
 * Returns a copy of `attributes` holding only declared keys.
 *
 * - An undeclared key is dropped, whatever its value.
 * - A declared key that the shared classifier also calls sensitive is blanked
 *   (defence in depth: it cannot happen while the list is S0 only).
 * - Strings are scrubbed of presigned-URL parameters and cut to 256 characters.
 *   Numbers and booleans pass through. Arrays keep their primitive items.
 *   Any other value (objects, functions, symbols, null) is dropped.
 *
 * Never throws, whatever the input.
 */
export function scrubAttributes(
  attributes: Readonly<Record<string, unknown>>,
): Record<string, AttributeValue> {
  const result: Record<string, AttributeValue> = {};
  for (const key of Object.keys(attributes)) {
    if (!isAllowedAttribute(key)) {
      continue;
    }
    if (isSensitiveKey(key)) {
      result[key] = REDACTED;
      continue;
    }
    const value = scrubAttributeValue(attributes[key]);
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}
