import { randomUUID } from 'node:crypto';
import type { Principal, RoleAssignment } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { mayRecord } from './external-record.access.js';

const PROJECT = randomUUID();

/** A transaction in which the caller's company does hold a recorder's seat. */
const seated = {
  select: () => ({
    from: () => ({ where: () => ({ limit: () => Promise.resolve([{ id: randomUUID() }]) }) }),
  }),
} as unknown as TenantTransaction;

const engineer = (roleId: RoleAssignment['roleId']): Principal => ({
  userId: randomUUID(),
  tenantId: randomUUID(),
  orgId: randomUUID(),
  partyType: 'contractor',
  partyTypeId: 'main_contractor',
  assignments: [
    {
      roleId,
      scope: { level: 'project', projectId: PROJECT },
      disciplines: 'all',
      locationPrefixes: 'all',
    },
  ],
});

describe('who records what an outside body issued', () => {
  it('needs a right to raise or to inspect, whatever seat the company holds', async () => {
    const manager = engineer('project_manager');
    const storekeeper = engineer('storekeeper');
    expect(await mayRecord(seated, manager, PROJECT, 'lab_report')).toBe(true);
    expect(await mayRecord(seated, storekeeper, PROJECT, 'lab_report')).toBe(false);
  });
});
