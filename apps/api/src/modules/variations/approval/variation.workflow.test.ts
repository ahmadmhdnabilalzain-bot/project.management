/** The refusals of the engine hooks that no request can reach: timers, the system and a stranger. */
import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ClosedEvent, StepHookContext } from '../../platform/workflow/ports.js';
import type { VariationRecords } from '../variation.records.js';
import type { VariationReviewers } from './variation.reviewers.js';
import { VariationWorkflow } from './variation.workflow.js';

vi.mock('../variation.repository.js', () => ({
  findVariation: () => Promise.resolve({ raisedByOrgId: 'raiser', contractId: 'main' }),
  updateVariation: () => Promise.reject(new Error('A refused hook writes nothing.')),
}));
vi.mock('../../contracts/index.js', () => ({
  contractParties: () => Promise.resolve([{ participantId: 'engineer', role: 'engineer' }]),
}));

const tx = {} as unknown as TenantTransaction;
const record = { type: 'variation', id: 'one' };
const workflow = new VariationWorkflow(
  {} as unknown as VariationReviewers,
  {} as unknown as VariationRecords,
  {
    now: () => new Date(0),
  },
);

const actor = (organisationId: string, participantId: string) =>
  ({ userId: 'u', organisationId, participantId }) as Parameters<typeof workflow.assertCanRead>[2];

describe('the variation hooks', () => {
  it('open no step for a timer or the system', async () => {
    const context = { record, step: { key: 'ownerApproval' }, cause: { kind: 'system' } };
    await expect(
      workflow.onStepOpened(tx, context as unknown as StepHookContext),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('approve only on a person’s approval', async () => {
    for (const event of [
      { record, outcome: 'approved', closedBy: 'system' },
      { record, outcome: 'rejected', closedBy: 'user' },
    ]) {
      await expect(workflow.onClosed(tx, event as unknown as ClosedEvent)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    }
  });

  it('refuse a submission or a decision that would leave a step nobody can take', async () => {
    await expect(workflow.onUnassignable()).rejects.toMatchObject({
      code: 'VARIATION_REVIEWER_MISSING',
    });
  });

  it('show the review to the raising company and the companies on the contract alone', async () => {
    await expect(workflow.assertCanRead(tx, record, actor('raiser', 'x'))).resolves.toBeUndefined();
    await expect(
      workflow.assertCanRead(tx, record, actor('other', 'engineer')),
    ).resolves.toBeUndefined();
    await expect(
      workflow.assertCanRead(tx, record, actor('other', 'stranger')),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
