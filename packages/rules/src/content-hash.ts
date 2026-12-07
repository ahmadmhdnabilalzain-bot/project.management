import { createHash } from 'node:crypto';
import {
  packDraftSchema,
  packManifestSchema,
  type PackDraft,
  type PackManifest,
} from './manifest.js';
import { PackValidationError } from './errors.js';

/**
 * JSON with object keys sorted and no insignificant whitespace, so the same content
 * always serialises to the same bytes regardless of key order in the source file.
 * `undefined` members are dropped (as JSON.stringify does).
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const members = Object.entries(value as Record<string, unknown>)
      .filter(([, member]) => member !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, member]) => `${JSON.stringify(key)}:${canonicalJson(member)}`);
    return `{${members.join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * The hashing port: SHA-256 of bytes as 64 lower-case hex digits. This is the only place the
 * library touches a crypto implementation, so a WebCrypto or pure-JS one can replace
 * `node:crypto` (for example in the browser) without changing any pack hash.
 */
export type Sha256Hex = (bytes: Uint8Array) => string;

export const sha256: Sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * `sha256:<hex>` over the UTF-8 bytes of the canonical JSON of the pack without its own
 * `content_hash`.
 *
 * Text rule: strings are hashed exactly as given, so the loader requires every string in a
 * pack to be Unicode NFC and well-formed (see `findTextProblems`). Otherwise `é` and `e` plus a
 * combining accent would hash differently, and a pack re-saved by another tool would silently
 * break every pin that refers to it.
 */
export function computeContentHash(
  pack: PackDraft | PackManifest,
  hash: Sha256Hex = sha256,
): string {
  const { content_hash: _declared, ...content } = pack as PackManifest;
  return `sha256:${hash(new TextEncoder().encode(canonicalJson(content)))}`;
}

/** Authoring helper: validates a draft and returns it with its `content_hash` filled in. */
export function sealPack(draft: unknown): PackManifest {
  const parsed = packDraftSchema.safeParse(draft);
  if (!parsed.success) {
    throw new PackValidationError('Pack draft is invalid.', {
      cause: parsed.error,
      details: {
        issues: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
      },
    });
  }
  // The draft already passed every manifest invariant, and the hash is well-formed by construction.
  return { ...parsed.data, content_hash: computeContentHash(parsed.data) };
}
