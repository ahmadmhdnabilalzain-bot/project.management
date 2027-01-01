import { randomUUID } from 'node:crypto';
import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { standingOf } from './emergency.access.js';
import type { EmergencyCompany, EmergencyRepository } from './emergency.repository.js';

// Every role that holds `emergency_plan:edit` today is a contractor's, so no session reaches the
// party rule. It is the design's own (section 4) and must hold for any role that gains the string.
vi.mock('@pm/policy', async (original) => ({
  ...(await original<object>()),
  decide: () => ({ effect: 'allow' }),
}));

const ORG = randomUUID();
const viewer = {
  principal: { tenantId: randomUUID(), orgId: ORG } as Principal,
  projectId: randomUUID(),
};

const standing = (partyType: string, status = 'active') => {
  const company = { organisationId: ORG, partyType, status, accessMode: 'user' };
  const repository = {
    companies: () => Promise.resolve([company as EmergencyCompany]),
  } as unknown as EmergencyRepository;
  return standingOf(repository, null as unknown as TenantTransaction, viewer);
};

describe('who may keep the tree', () => {
  it.each(['main_contractor', 'enabling_contractor'])('lets the %s', async (partyType) => {
    expect((await standing(partyType)).mayEdit).toBe(true);
  });

  it.each(['developer', 'supervision_consultant', 'lead_consultant', 'domestic_subcontractor'])(
    'refuses the %s, whatever its roles say',
    async (partyType) => {
      expect((await standing(partyType)).mayEdit).toBe(false);
    },
  );

  // A session of another project is stopped before the module; this is the module's own wall.
  it('says nothing to a company that is not on the project', async () => {
    const empty = { companies: () => Promise.resolve([]) } as unknown as EmergencyRepository;
    await expect(
      standingOf(empty, null as unknown as TenantTransaction, viewer),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('refuses a suspended contractor', async () => {
    expect((await standing('main_contractor', 'suspended')).mayEdit).toBe(false);
  });
});
