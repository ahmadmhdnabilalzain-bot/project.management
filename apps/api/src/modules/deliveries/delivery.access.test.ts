import { randomUUID } from 'node:crypto';
import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import { deliveryScope, mayChange } from './delivery.access.js';

// Every party that reads the whole project holds no write today, so no session reaches the owner
// rule. It is the design's own and must hold for any role that gains the string.
vi.mock('@pm/policy', async (original) => ({
  ...(await original<object>()),
  decide: () => ({ effect: 'allow' }),
}));

const ORG = randomUUID();
const principal = (partyTypeId: string | undefined) =>
  ({ tenantId: randomUUID(), orgId: ORG, partyTypeId, assignments: [] }) as unknown as Principal;

describe('what a party reads of the delivery log', () => {
  it.each(['developer', 'pmc', 'lead_consultant', 'supervision_consultant'])(
    'is the whole project for the %s',
    (partyType) => {
      expect(deliveryScope(principal(partyType))).toBeNull();
    },
  );

  it.each([
    'main_contractor',
    'mep_consultant',
    'design_subconsultant',
    'cost_consultant',
    undefined,
  ])('is its own for the %s', (partyType) => {
    expect(deliveryScope(principal(partyType))).toEqual({ organisationId: ORG });
  });
});

describe('who may change a delivery', () => {
  const caller = { principal: principal('main_contractor'), projectId: randomUUID() };

  it('is the company that recorded it, and no other', () => {
    expect(mayChange(caller, ORG)).toBe(true);
    expect(mayChange(caller, randomUUID())).toBe(false);
  });
});
