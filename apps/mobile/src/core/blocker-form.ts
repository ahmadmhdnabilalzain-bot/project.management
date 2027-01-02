import { raiseBlockerRequestSchema, type RaiseBlockerRequest } from '@pm/contracts';

export interface BlockerForm {
  readonly title: string;
  readonly details: string;
  readonly locationId: string | null;
  readonly blockingOrgId: string | null;
  readonly reason: RaiseBlockerRequest['reasonCategory'] | null;
  readonly impact: RaiseBlockerRequest['impactLevel'] | null;
  readonly neededBy: string;
}

export const EMPTY_FORM: BlockerForm = {
  title: '',
  details: '',
  locationId: null,
  blockingOrgId: null,
  reason: null,
  impact: null,
  neededBy: '',
};

/** The request the server would get, checked with the server's own schema. `null`: not complete. */
export function toRequest(
  form: BlockerForm,
  context: { clientId: string; blockedOrgId: string; language: 'en' | 'ar' },
): RaiseBlockerRequest | null {
  const title = form.title.trim();
  const details = form.details.trim();
  const parsed = raiseBlockerRequestSchema.safeParse({
    clientId: context.clientId,
    blockedOrgId: context.blockedOrgId,
    blockingOrgId: form.blockingOrgId ?? undefined,
    reasonCategory: form.reason,
    ...(context.language === 'ar'
      ? { titleAr: title || undefined }
      : { titleEn: title || undefined }),
    ...(details === '' ? {} : { description: details }),
    lang: context.language,
    locationId: form.locationId ?? undefined,
    neededBy: form.neededBy.trim(),
    impactLevel: form.impact,
    source: { kind: 'manual' },
  });
  return parsed.success ? parsed.data : null;
}
