import type { CompiledForm } from '../compile/compile.js';
import { normaliseDefinition } from './normalise.js';

/**
 * What this package cannot own (design §3.3): the API passes the platform's one RFC 8785
 * canonicaliser (`canonicalizeJson` of `@pm/contracts`, ADR-0013 D3) and its SHA-256.
 */
export interface HashPorts {
  readonly canonicalise: (value: unknown) => string;
  /** SHA-256 of the bytes as 64 lower-case hex digits. */
  readonly sha256Hex: (bytes: Uint8Array) => string;
}

/** Raise it when `normaliseDefinition` changes: a stored hash then names the rules it used. */
export const DEFINITION_HASH_FORMAT = 1;

/** `sha256:<hex>` over the UTF-8 bytes of the canonical JSON of `value`. */
export function hashDocument(value: unknown, ports: HashPorts): string {
  return `sha256:${ports.sha256Hex(new TextEncoder().encode(ports.canonicalise(value)))}`;
}

/** The same hash for two definitions that mean the same form. */
export function contentHash(compiled: CompiledForm, ports: HashPorts): string {
  const document = { format: DEFINITION_HASH_FORMAT, definition: normaliseDefinition(compiled) };
  return hashDocument(document, ports);
}
