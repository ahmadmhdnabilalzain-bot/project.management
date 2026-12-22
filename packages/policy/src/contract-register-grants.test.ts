import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import type { RoleId } from './generated/role-grants.js';
import type { Principal } from './model.js';

const WRITES = ['contract:create', 'contract:edit', 'contract:view_value'] as const;
const resource = { tenantId: 't', projectId: 'p', ownerOrgId: 'o' };

const principal = (partyType: Principal['partyType'], partyTypeId: string, roleId: RoleId) => ({
  userId: 'u',
  tenantId: 't',
  orgId: 'o',
  partyType,
  partyTypeId,
  assignments: [{ roleId, scope: { level: 'project' as const, projectId: 'p' } }],
});

describe('who writes the contract register for the owner side (spec 01 3.4.3)', () => {
  it.each(WRITES)('developer finance holds %s', (permission) => {
    const who = principal('developer', 'developer', 'developer_finance');
    expect(decide({ principal: who, permission, resource }).effect).toBe('allow');
  });

  it.each(WRITES)('the representative does not hold %s', (permission) => {
    const who = principal('developer', 'developer', 'developer_representative');
    expect(decide({ principal: who, permission, resource }).effect).toBe('deny');
  });

  // A PMC is of the developer's class and may hold the role, but employs nobody: headers only.
  it.each(WRITES)('a PMC does not get %s through the role', (permission) => {
    const who = principal('developer', 'pmc', 'developer_finance');
    expect(decide({ principal: who, permission, resource }).effect).toBe('deny');
  });

  it('a PMC keeps the header', () => {
    const who = principal('developer', 'pmc', 'developer_finance');
    const decision = decide({ principal: who, permission: 'contract:view', resource });
    expect(decision.effect).toBe('allow');
  });

  // A consultant that hosts the project writes nobody else's contract.
  it.each(WRITES)('a consultant host does not get %s through the role', (permission) => {
    const who = principal('consultant', 'lead_consultant', 'developer_finance');
    expect(decide({ principal: who, permission, resource }).effect).toBe('deny');
  });
});
