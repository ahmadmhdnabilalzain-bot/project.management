/** Which plans each side reads, by how far the plan has come (design 04-itp §3). */
import type { Principal } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { type ItpAttributes, seesItp } from './itp.access.js';

const PROJECT = 'project';

/** A person whose role may view plans of every trade and place. */
const viewer = (partyType: Principal['partyType'], partyTypeId: string): Principal => ({
  userId: 'reader',
  tenantId: 'host',
  orgId: 'reading-company',
  partyType,
  partyTypeId,
  // A developer that hosts the installation: the one client-side seat that holds `itp:view`.
  hostTenant: true,
  assignments: [
    {
      roleId: 'read_only_auditor',
      scope: { level: 'project', projectId: PROJECT },
      disciplines: 'all',
      locationPrefixes: 'all',
    },
  ],
});

const plan = (status: string, sent: boolean): ItpAttributes => ({
  status,
  submittedAt: sent ? new Date('2027-01-02T00:00:00Z') : null,
  ownerOrgId: 'writing-company',
  disciplineCode: 'CIVIL',
  createdBy: 'writer',
});

const STAGES = [
  plan('draft', false),
  plan('submitted', true),
  plan('draft', true),
  plan('approved', true),
  plan('active', true),
  plan('closed', true),
];

const seenBy = (principal: Principal) => STAGES.map((one) => seesItp(principal, PROJECT, one));

describe('who reads a plan', () => {
  it('shows the client side a plan from its approval', () => {
    expect(seenBy(viewer('developer', 'developer'))).toEqual([
      false,
      false,
      false,
      true,
      true,
      true,
    ]);
  });

  it('shows a main consultant a plan from the first time it was sent', () => {
    expect(seenBy(viewer('consultant', 'lead_consultant'))).toEqual([
      false,
      true,
      true,
      true,
      true,
      true,
    ]);
  });

  it('shows another contractor none', () => {
    expect(seenBy(viewer('contractor', 'main_contractor'))).toEqual(STAGES.map(() => false));
  });
});
