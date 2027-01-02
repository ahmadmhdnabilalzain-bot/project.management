import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type BlockerForm, EMPTY_FORM, toRequest } from './blocker-form.js';

const context = { clientId: randomUUID(), blockedOrgId: randomUUID(), language: 'en' as const };
const full: BlockerForm = {
  title: ' Blocks not delivered ',
  details: '',
  locationId: randomUUID(),
  blockingOrgId: randomUUID(),
  reason: 'material',
  impact: 'high',
  neededBy: '2027-01-10',
};

describe('a blocker written on the phone', () => {
  it('is the request the server takes', () => {
    expect(toRequest(full, context)).toMatchObject({
      titleEn: 'Blocks not delivered',
      clientId: context.clientId,
      source: { kind: 'manual' },
    });
  });

  it('puts an Arabic title in the Arabic field', () => {
    expect(toRequest(full, { ...context, language: 'ar' })).toMatchObject({
      titleAr: expect.any(String) as string,
    });
    expect(toRequest(full, { ...context, language: 'ar' })).not.toHaveProperty('titleEn');
  });

  it.each(['title', 'locationId', 'blockingOrgId', 'reason', 'impact', 'neededBy'] as const)(
    'is not ready without %s',
    (field) => {
      expect(toRequest({ ...full, [field]: EMPTY_FORM[field] }, context)).toBeNull();
    },
  );

  it('is not ready when a company blocks itself', () => {
    expect(toRequest({ ...full, blockingOrgId: context.blockedOrgId }, context)).toBeNull();
  });
});
