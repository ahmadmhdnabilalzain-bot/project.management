import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Database } from '../../platform/database/database.js';
import { deliveryAttachments } from './delivery.attachments.js';
import type { DeliveryRepository, DeliveryRow } from './delivery.repository.js';

const OWNER = randomUUID();
const database = {
  withScope: (_scope: unknown, work: (tx: never) => unknown) =>
    Promise.resolve(work(null as never)),
} as unknown as Database;

const takes = (row: Partial<DeliveryRow> | null, partyOrgId: string) => {
  const repository = { find: () => Promise.resolve(row) } as unknown as DeliveryRepository;
  const scope = { tenantId: randomUUID(), projectId: randomUUID(), partyOrgId };
  return deliveryAttachments(database, repository).takesFiles?.(scope, randomUUID());
};

describe('the files of a delivery', () => {
  it('are added by the company that recorded it', async () => {
    expect(await takes({ ownerOrgId: OWNER, status: 'expected' }, OWNER)).toBe(true);
    expect(await takes({ ownerOrgId: OWNER, status: 'received' }, OWNER)).toBe(true);
  });

  it.each([
    ['by another company', { ownerOrgId: OWNER, status: 'expected' as const }, randomUUID()],
    ['once it is cancelled', { ownerOrgId: OWNER, status: 'cancelled' as const }, OWNER],
    ['when there is no such delivery', null, OWNER],
  ])('are not added %s', async (_when, row, company) => {
    expect(await takes(row, company)).toBe(false);
  });
});
