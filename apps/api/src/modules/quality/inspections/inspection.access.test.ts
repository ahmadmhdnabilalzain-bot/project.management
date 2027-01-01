import { randomUUID } from 'node:crypto';
import type { Principal } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { type InspectionKind, may } from './inspection.access.js';

const PROJECT = randomUUID();
const principal: Principal = {
  userId: randomUUID(),
  tenantId: randomUUID(),
  orgId: randomUUID(),
  partyType: 'consultant',
  partyTypeId: 'lead_consultant',
  assignments: [
    {
      roleId: 'resident_engineer',
      scope: { level: 'project', projectId: PROJECT },
      disciplines: 'all',
      locationPrefixes: 'all',
    },
  ],
};
const record = (kind: InspectionKind, createdBy: string) => ({
  kind,
  createdBy,
  ownerOrgId: randomUUID(),
  counterpartOrgId: principal.orgId,
  disciplineCode: 'CIVIL',
  locationPath: '/B1',
});

describe('nobody inspects what they created (R-54)', () => {
  it.each(['work', 'material'] as const)('%s inspections', (kind) => {
    expect(may(principal, PROJECT, 'wir:inspect', record(kind, randomUUID()))).toBe(true);
    expect(may(principal, PROJECT, 'wir:inspect', record(kind, principal.userId))).toBe(false);
  });
});
