import { DEFAULT_FORM_LIMITS } from '@pm/forms';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';

/**
 * What may be stored as a draft. A draft may be unfinished, so it is not linted, but it must be
 * safe to store, hash and parse: bounded in size and depth, valid for `jsonb`, and free of keys
 * that reach a prototype. Publish runs the full checks of `@pm/forms`.
 */
export type DraftDocument = Readonly<Record<string, unknown>> & {
  readonly key: string;
  readonly kind: string;
};

/** The DSL nests six levels (sections, fields, options, label); the rest is headroom. */
export const MAX_DOCUMENT_DEPTH = 16;
const PROTOTYPE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const KEY_PATTERN = /^[a-z][a-z0-9_.]{0,63}$/;
const KIND_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

const refuse = (path: string, message: string): RequestValidationError =>
  new RequestValidationError([{ path, message }]);

/** `jsonb` stores neither NUL nor half a surrogate pair; refuse them here, not as a 500. */
const storable = (text: string): boolean => !text.includes('\u0000') && text.isWellFormed();

/** Iterative, so a hostile nesting cannot overflow the stack. */
function assertSafeTree(root: unknown): void {
  const pending: { readonly value: unknown; readonly depth: number }[] = [
    { value: root, depth: 1 },
  ];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { value, depth } = next;
    if (typeof value === 'string' && !storable(value)) {
      throw refuse('document', 'Text must not hold NUL or unpaired surrogate characters.');
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw refuse('document', 'Numbers must be finite.');
    }
    if (typeof value !== 'object' || value === null) continue;
    if (depth > MAX_DOCUMENT_DEPTH) {
      throw refuse('document', `Nest at most ${String(MAX_DOCUMENT_DEPTH)} levels.`);
    }
    for (const [name, child] of Object.entries(value)) {
      if (PROTOTYPE_KEYS.has(name) || !storable(name)) {
        throw refuse('document', 'A property name is not allowed.');
      }
      pending.push({ value: child, depth: depth + 1 });
    }
  }
}

export function parseDraftDocument(document: Readonly<Record<string, unknown>>): DraftDocument {
  assertSafeTree(document);
  const bytes = Buffer.byteLength(JSON.stringify(document), 'utf8');
  if (bytes > DEFAULT_FORM_LIMITS.maxDocumentBytes) {
    throw refuse(
      'document',
      `A definition holds at most ${String(DEFAULT_FORM_LIMITS.maxDocumentBytes)} bytes.`,
    );
  }
  const { key, kind } = document;
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) {
    throw refuse('document.key', 'A definition key looks like "quality.wir.rebar".');
  }
  if (typeof kind !== 'string' || !KIND_PATTERN.test(kind)) {
    throw refuse('document.kind', 'A kind looks like "checklist".');
  }
  return { ...document, key, kind };
}
