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

/** `sha256:<hex>` over the canonical JSON of the pack without its own `content_hash`. */
export function computeContentHash(pack: PackDraft | PackManifest): string {
  const { content_hash: _declared, ...content } = pack as PackManifest;
  return `sha256:${createHash('sha256').update(canonicalJson(content)).digest('hex')}`;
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
  return packManifestSchema.parse({
    ...parsed.data,
    content_hash: computeContentHash(parsed.data),
  });
}
