/**
 * A release that is not signed yet, kept for this tab only, so that it survives the trip to the
 * sign-in page for the second factor. It belongs to one person in one company, and leaves with
 * the other signing drafts at sign-out.
 */
import { INSPECTION_RESULTS } from '@pm/contracts';
import { z } from 'zod';
import { DRAFT_PREFIX } from '../submittals/signing/draft-storage';

const draftSchema = z.object({
  identityId: z.string(),
  organisationId: z.string().nullable(),
  outcome: z.enum(INSPECTION_RESULTS),
  comment: z.string(),
  actions: z.array(z.object({ text: z.string(), dueOn: z.string() })),
});
export type ReleaseDraft = z.infer<typeof draftSchema>;

export interface ReleaseDraftOwner {
  readonly identityId: string;
  readonly organisationId: string | null;
}

const keyOf = (stepId: string) => `${DRAFT_PREFIX}release.${stepId}`;

function parsed(text: string | null): ReleaseDraft | null {
  if (text === null) return null;
  try {
    return draftSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null; // Not ours.
  }
}

/** Somebody else's draft, or one that cannot be read, is not shown. */
export function readReleaseDraft(
  storage: Storage,
  owner: ReleaseDraftOwner,
  stepId: string,
): ReleaseDraft | null {
  const draft = parsed(storage.getItem(keyOf(stepId)));
  const isOwn =
    draft?.identityId === owner.identityId && draft.organisationId === owner.organisationId;
  return isOwn ? draft : null;
}

export function writeReleaseDraft(storage: Storage, stepId: string, draft: ReleaseDraft): void {
  try {
    storage.setItem(keyOf(stepId), JSON.stringify(draft));
  } catch {
    // Full or blocked storage only means that a sign-in on the way starts the result afresh.
  }
}

export function removeReleaseDraft(storage: Storage, stepId: string): void {
  storage.removeItem(keyOf(stepId));
}
