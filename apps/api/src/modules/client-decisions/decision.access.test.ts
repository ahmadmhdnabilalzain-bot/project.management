import type { Principal, RoleAssignment } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { decisionAccess } from './decision.access.js';
import { assertReadable } from './decision.references.js';

const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const OWN = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const holding = (roleId: RoleAssignment['roleId']): Principal => ({
  userId: '33333333-3333-4333-8333-333333333333',
  tenantId: '44444444-4444-4444-8444-444444444444',
  orgId: OWN,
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

const decisionOf = (ownerOrgId: string) => ({
  id: '55555555-5555-4555-8555-555555555555',
  ownerOrgId,
  disciplineCode: null,
  locationPath: null,
});

describe('who writes a decision', () => {
  const access = decisionAccess(holding('project_manager'), PROJECT);

  it('is the company that asks, and no company that merely reads it', () => {
    expect(access.mayEdit(decisionOf(OWN))).toBe(true);
    expect(access.mayEdit(decisionOf(OTHER))).toBe(false);
    expect(access.mayCreate(decisionOf(OTHER))).toBe(false);
    expect(access.mayView(decisionOf(OTHER))).toBe(true);
  });
});

describe('a linked drawing', () => {
  /** A register that holds the drawing, whoever asks: only the right decides. */
  const register = {
    select: () => ({ from: () => ({ where: () => Promise.resolve([{ id: 'revision' }]) }) }),
  } as unknown as TenantTransaction;
  const link = (principal: Principal) =>
    assertReadable(register, principal, PROJECT, 'drawing_revision', 'revision');

  it('is linked by a person who may view drawings', async () => {
    await expect(link(holding('project_manager'))).resolves.toBeUndefined();
  });

  it('is a missing record to a person who may not', async () => {
    await expect(link({ ...holding('project_manager'), assignments: [] })).rejects.toThrow(
      'The record does not exist',
    );
  });
});
