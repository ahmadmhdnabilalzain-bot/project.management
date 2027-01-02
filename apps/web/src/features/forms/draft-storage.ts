/**
 * Answers typed and not yet saved, kept in the tab so that a reload or "back" does not lose them.
 * Apart from the screens because sign-out needs it on the first page load.
 */
export const FORM_DRAFT_PREFIX = 'pm.form-draft.';

export const formDraftKey = (identityId: string, submissionId: string): string =>
  `${FORM_DRAFT_PREFIX}${identityId}:${submissionId}`;

/** All of them at sign-out; at sign-in, every one that is not this person's. */
export function removeFormDrafts(storage: Storage, keepIdentityId?: string): void {
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? '');
  const own = keepIdentityId === undefined ? undefined : formDraftKey(keepIdentityId, '');
  for (const key of keys) {
    const isKept = own !== undefined && key.startsWith(own);
    if (key.startsWith(FORM_DRAFT_PREFIX) && !isKept) storage.removeItem(key);
  }
}

export const hasFormDrafts = (storage: Storage): boolean =>
  Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? '').some((key) =>
    key.startsWith(FORM_DRAFT_PREFIX),
  );
