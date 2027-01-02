/**
 * What the approval hook refuses by itself. The engine refuses most of these first; the hook does
 * not lean on it, because a permit is issued here.
 */
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { PermitWorkflow, type WorkflowDependencies } from './permit.workflow.js';

const NOW = new Date('2027-03-01T08:00:00Z');
const permit = {
  id: 'permit',
  status: 'pending_checks',
  validTo: new Date('2027-03-01T16:00:00Z'),
  ownerOrgId: 'holder-company',
  createdBy: 'asker',
  holderUserId: 'holder',
};

const workflow = (found: object | null = permit) =>
  new PermitWorkflow({
    repository: { find: () => Promise.resolve(found), lockPlaces: () => Promise.resolve() },
    clock: { now: () => NOW },
  } as unknown as WorkflowDependencies);

const tx = undefined as unknown as TenantTransaction;
const record = { type: 'ptw', id: 'permit' } as never;
const decided = (changes: object = {}) =>
  ({
    record,
    step: { key: 'issue', outcome: 'approved' },
    cause: { kind: 'person', userId: 'issuer' },
    decisions: [],
    ...changes,
  }) as never;

const codeOf = async (run: Promise<unknown>) =>
  run.then(
    () => 'accepted',
    (error: unknown) => (error as { code?: string }).code,
  );

describe('the approval hook of a permit', () => {
  it('finds no record where there is no permit', async () => {
    await expect(codeOf(workflow(null).lockRecord(tx, record))).resolves.toBe('NOT_FOUND');
    await expect(codeOf(workflow(null).onStepDecided(tx, decided()))).resolves.toBe('NOT_FOUND');
  });

  it('shows the record to the permit’s company only', async () => {
    const actor = (organisationId: string) => ({ organisationId }) as never;
    await expect(
      codeOf(workflow().assertCanRead(tx, record, actor('another-company'))),
    ).resolves.toBe('NOT_FOUND');
    await expect(
      codeOf(workflow().assertCanRead(tx, record, actor('holder-company'))),
    ).resolves.toBe('accepted');
  });

  it.each([
    ['a decision no person took', { cause: { kind: 'timer' } }],
    ['a step the permit does not have', { step: { key: 'other', outcome: 'approved' } }],
    ['whoever asked for it', { cause: { kind: 'person', userId: 'asker' } }],
    ['whoever holds it', { cause: { kind: 'person', userId: 'holder' } }],
    ['an answer but approval or return', { step: { key: 'issue', outcome: 'rejected' } }],
  ])('refuses %s', async (_name, changes) => {
    await expect(codeOf(workflow().onStepDecided(tx, decided(changes)))).resolves.toBe('FORBIDDEN');
  });
});
