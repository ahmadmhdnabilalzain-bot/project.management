import { SUBMITTAL_OUTCOMES } from '@pm/contracts';
import { z } from 'zod';
import { DRAFT_PREFIX } from './draft-storage';

/**
 * What a person has entered for a signed decision, kept for this tab only, so that it survives the
 * trip to the sign-in page. It belongs to one person in one company.
 */
const draftSchema = z.object({
  identityId: z.string(),
  organisationId: z.string().nullable(),
  outcome: z.enum(SUBMITTAL_OUTCOMES),
  comment: z.string(),
  resubmissionDueOn: z.string().optional(),
  mark: z.object({
    kind: z.enum(['typed', 'drawn']),
    name: z.string(),
    drawing: z.string().nullable(),
  }),
});
export type SigningDraft = z.infer<typeof draftSchema>;

export interface DraftOwner {
  readonly identityId: string;
  readonly organisationId: string | null;
}

/** Somebody else's draft, or one that cannot be read, is removed and not shown. */
export function readDraft(
  storage: Storage,
  owner: DraftOwner,
  stepId: string,
): SigningDraft | null {
  const stored = storage.getItem(`${DRAFT_PREFIX}${stepId}`);
  if (stored === null) return null;
  const parsed = draftSchema.safeParse(parseJson(stored));
  const draft = parsed.success ? parsed.data : null;
  if (draft?.identityId === owner.identityId && draft.organisationId === owner.organisationId)
    return draft;
  removeDraft(storage, stepId);
  return null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null; // Not ours: the caller removes it.
  }
}

export function writeDraft(storage: Storage, stepId: string, draft: SigningDraft): void {
  try {
    storage.setItem(`${DRAFT_PREFIX}${stepId}`, JSON.stringify(draft));
  } catch {
    // Full or blocked storage only means that a sign-in on the way starts the decision afresh.
  }
}

export function removeDraft(storage: Storage, stepId: string): void {
  storage.removeItem(`${DRAFT_PREFIX}${stepId}`);
}
