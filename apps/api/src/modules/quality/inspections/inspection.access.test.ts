import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { principalFor } from '../../auth-session/domain/participation.js';
import { disciplinesAt, raisableDisciplines } from './inspection.access.js';

const projectId = randomUUID();
const [north, south] = [randomUUID(), randomUUID()];

/** An engineer who may raise any trade at one place and one named trade at another. */
const seat = principalFor({
  tenantId: randomUUID(),
  userId: randomUUID(),
  projectId,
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
const { principal } = seat;

describe('the disciplines a caller of several limits is offered', () => {
  it('names the trade of one limit beside a limit that takes any', () => {
    // The project's appointments need not name it.
    const offered = raisableDisciplines(principal, projectId, ['MEP']);

    expect(offered).toEqual({ disciplines: ['FACADE', 'MEP'], anyDiscipline: true });
    expect(disciplinesAt(principal, projectId, '/P/SOUTH', offered.disciplines)).toEqual([
      'FACADE',
    ]);
  });
});
