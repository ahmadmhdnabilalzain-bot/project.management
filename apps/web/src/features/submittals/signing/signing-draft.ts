import { SUBMITTAL_OUTCOMES } from '@pm/contracts';
import { z } from 'zod';
import { DRAFT_PREFIX } from './draft-storage';

/**
 * What a person has entered for a signed decision, kept for this tab only, so that it survives the
 * trip to the sign-in page. It belongs to one person in one company.
 */
const entered = {
  identityId: z.string(),
  organisationId: z.string().nullable(),
  comment: z.string(),
  mark: z.object({
    kind: z.enum(['typed', 'drawn']),
    name: z.string(),
    drawing: z.string().nullable(),
  }),
};
const draftSchema = z.object({
  ...entered,
  outcome: z.enum(SUBMITTAL_OUTCOMES),
  resubmissionDueOn: z.string().optional(),
});
export type SigningDraft = z.infer<typeof draftSchema>;

/** The outcomes a person signs on a variation or a deviation. */
export const RECORD_OUTCOMES = ['approved', 'revise_and_resubmit', 'rejected'] as const;
const recordDraftSchema = z.object({ ...entered, outcome: z.enum(RECORD_OUTCOMES) });
export type RecordSigningDraft = z.infer<typeof recordDraftSchema>;

export interface DraftOwner {
  readonly identityId: string;
  readonly organisationId: string | null;
}

/** Somebody else's draft, or one that cannot be read, is removed and not shown. */
function read<Draft extends DraftOwner>(
  schema: z.ZodType<Draft>,
  storage: Storage,
  owner: DraftOwner,
  stepId: string,
): Draft | null {
  const stored = storage.getItem(`${DRAFT_PREFIX}${stepId}`);
  if (stored === null) return null;
  const parsed = schema.safeParse(parseJson(stored));
  const draft = parsed.success ? parsed.data : null;
  if (draft?.identityId === owner.identityId && draft.organisationId === owner.organisationId)
    return draft;
  removeDraft(storage, stepId);
  return null;
}

export const readDraft = (storage: Storage, owner: DraftOwner, stepId: string) =>
  read(draftSchema, storage, owner, stepId);

export const readRecordDraft = (storage: Storage, owner: DraftOwner, stepId: string) =>
  read(recordDraftSchema, storage, owner, stepId);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null; // Not ours: the caller removes it.
  }
}

export function writeDraft(
  storage: Storage,
  stepId: string,
  draft: SigningDraft | RecordSigningDraft,
): void {
  try {
    storage.setItem(`${DRAFT_PREFIX}${stepId}`, JSON.stringify(draft));
  } catch {
    // Full or blocked storage only means that a sign-in on the way starts the decision afresh.
  }
}

export function removeDraft(storage: Storage, stepId: string): void {
  storage.removeItem(`${DRAFT_PREFIX}${stepId}`);
}
