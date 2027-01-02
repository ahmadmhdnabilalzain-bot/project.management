import { randomUUID } from 'node:crypto';
import type { Principal } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { principalFor } from '../../auth-session/domain/participation.js';
import {
  disciplinesAt,
  type InspectionKind,
  may,
  raisableDisciplines,
} from './inspection.access.js';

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

const SEAT_PROJECT = randomUUID();
const [north, south] = [randomUUID(), randomUUID()];

/** An engineer who may raise any trade at one place and one named trade at another. */
const seat = principalFor({
  tenantId: randomUUID(),
  userId: randomUUID(),
  projectId: SEAT_PROJECT,
  participantId: randomUUID(),
  organisationId: randomUUID(),
  partyType: 'main_contractor',
  accessMode: 'user',
  participantStatus: 'active',
  membershipStatus: 'active',
  roles: [
    { roleKey: 'site_engineer', abacConditions: { disciplines: 'all', locations: [north] } },
    { roleKey: 'qa_qc_engineer', abacConditions: { disciplines: ['FACADE'], locations: [south] } },
  ],
  locationPaths: new Map([
    [north, '/P/NORTH'],
    [south, '/P/SOUTH'],
  ]),
});
if (!seat) throw new Error('The seat gives no principal.');
const { principal: limited } = seat;

describe('the disciplines a caller of several limits is offered', () => {
  it('names the trade of one limit beside a limit that takes any', () => {
    // The project's appointments need not name it.
    const offered = raisableDisciplines(limited, SEAT_PROJECT, ['MEP']);

    expect(offered).toEqual({ disciplines: ['FACADE', 'MEP'], anyDiscipline: true });
    expect(disciplinesAt(limited, SEAT_PROJECT, '/P/SOUTH', offered.disciplines)).toEqual([
      'FACADE',
    ]);
  });
});
