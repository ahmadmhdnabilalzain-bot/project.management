import type { Principal, RoleAssignment } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { ORG, PEOPLE, PROJECT } from '../../../../test/support/progress-scenario.js';
import { alertVisibility, mayViewMilestones } from './alert-visibility.js';

const principal = (partyTypeId: string, disciplines: readonly string[] | 'all') =>
  ({ partyTypeId, assignments: [{ disciplines }] }) as unknown as Principal;

const MILESTONE = { subjectType: 'milestone', subjectId: 'm1' } as const;
const PROJECT_WIDE = { subjectType: 'project', subjectId: 'p1' } as const;
const OWN = { subjectType: 'leaf', subjectId: 'civil' } as const;
const OTHERS = { subjectType: 'leaf', subjectId: 'electrical' } as const;

const seenBy = (viewer: Principal, readsMilestones = true) => {
  const maySee = alertVisibility(
    { principal: viewer, mayViewLeaf: (id) => id === 'civil', mayViewMilestones: readsMilestones },
    ['civil', 'electrical'],
  );
  return [MILESTONE, PROJECT_WIDE, OWN, OTHERS].map(maySee);
};

describe('who may read an alert', () => {
  it.each(['lead_consultant', 'mep_consultant', 'supervision_consultant', 'design_subconsultant'])(
    'gives a %s limited to disciplines the milestones and their activities',
    (partyType) => {
      expect(seenBy(principal(partyType, ['civil']))).toEqual([true, false, true, false]);
    },
  );

  it('gives that consultant no milestone where their role may not read milestones', () => {
    const consultant = principal('lead_consultant', ['civil']);

    expect(seenBy(consultant, false)).toEqual([false, false, true, false]);
  });

  it('gives a contractor who sees part of the project nothing project-wide', () => {
    expect(seenBy(principal('enabling_contractor', ['civil']))).toEqual([
      false,
      false,
      true,
      false,
    ]);
  });

  it('gives a consultant without a discipline on their seat no milestone', () => {
    expect(seenBy(principal('supervision_consultant', []))).toEqual([false, false, true, false]);
  });

  it('gives whoever sees every activity and may read milestones all of it', () => {
    const viewer = principal('developer', 'all');
    const seen = (readsMilestones: boolean) =>
      [MILESTONE, PROJECT_WIDE, OWN].map(
        alertVisibility(
          { principal: viewer, mayViewLeaf: () => true, mayViewMilestones: readsMilestones },
          ['civil'],
        ),
      );

    expect(seen(true)).toEqual([true, true, true]);
    expect(seen(false)).toEqual([false, true, true]);
  });
});

describe('who may read milestones', () => {
  const as = (person: Principal, roleId: RoleAssignment['roleId']): Principal => ({
    ...person,
    assignments: person.assignments.map((assignment) => ({ ...assignment, roleId })),
  });

  it('asks the policy for the role, as the milestone list does', () => {
    const may = (person: Principal) => mayViewMilestones(person, PROJECT, [ORG.main]);

    expect(may(PEOPLE.resident)).toBe(true);
    expect(may(as(PEOPLE.resident, 'lead_consultant_design_manager'))).toBe(false);
    expect(may(PEOPLE.manager)).toBe(true);
    expect(may(PEOPLE.secondManager)).toBe(false);
  });

  it('is nobody where no main contractor keeps them', () => {
    expect(mayViewMilestones(PEOPLE.manager, PROJECT, [])).toBe(false);
  });
});
