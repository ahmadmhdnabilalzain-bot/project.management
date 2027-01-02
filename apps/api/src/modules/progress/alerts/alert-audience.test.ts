import type { RoleId } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { type AlertedSubject, isTold, type PartyTypeKey, type Seat } from './alert-audience.js';

const seat = (partyType: PartyTypeKey, role: RoleId, organisationId = 'other'): Seat => ({
  organisationId,
  partyType,
  roles: [role],
});

const leaf = (bySubcontractor: boolean): AlertedSubject => ({
  subjectType: 'leaf',
  responsibleOrgId: 'carrier',
  bySubcontractor,
});

const SEATS = {
  carrierForeman: seat('enabling_contractor', 'foreman', 'carrier'),
  carrierSurveyor: seat('enabling_contractor', 'surveyor', 'carrier'),
  otherForeman: seat('enabling_contractor', 'foreman'),
  mainPlanner: seat('main_contractor', 'planner'),
  mainManager: seat('main_contractor', 'project_manager'),
  mainForeman: seat('main_contractor', 'foreman'),
  resident: seat('supervision_consultant', 'resident_engineer'),
  client: seat('developer', 'developer_representative'),
  pmc: seat('pmc', 'project_manager'),
} as const;

const told = (subject: AlertedSubject): string[] =>
  Object.entries(SEATS)
    .filter(([, one]) => isTold(one, subject))
    .map(([name]) => name);

describe('who is told of a delay alert', () => {
  it('tells the company that carries out the activity and the main contractor who plans it', () => {
    expect(told(leaf(false))).toEqual(['carrierForeman', 'mainPlanner', 'mainManager']);
  });

  it('tells the client and the consultant too when a subcontractor carries it out (L-039)', () => {
    expect(told(leaf(true))).toEqual([
      'carrierForeman',
      'mainPlanner',
      'mainManager',
      'resident',
      'client',
      'pmc',
    ]);
  });

  it.each(['milestone', 'project'] as const)('tells the managers of a %s alert', (subjectType) => {
    const subject = { subjectType, responsibleOrgId: null, bySubcontractor: false };

    expect(told(subject)).toEqual(['mainManager', 'resident', 'client', 'pmc']);
  });
});
