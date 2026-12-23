/**
 * Where the drafts of signed decisions are kept, and how they all leave. Apart from the drafts
 * themselves because sign-out needs this on the first page load, which must not carry their schema.
 */
export const DRAFT_PREFIX = 'pm.signing.';

export function removeAllDrafts(storage: Storage): void {
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
  for (const key of keys) {
    if (key?.startsWith(DRAFT_PREFIX)) storage.removeItem(key);
  }
}
