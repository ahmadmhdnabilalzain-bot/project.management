import type { Principal } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { alertVisibility } from './alert-visibility.js';

const principal = (partyTypeId: string, disciplines: readonly string[] | 'all') =>
  ({ partyTypeId, assignments: [{ disciplines }] }) as unknown as Principal;

const MILESTONE = { subjectType: 'milestone', subjectId: 'm1' } as const;
const PROJECT = { subjectType: 'project', subjectId: 'p1' } as const;
const OWN = { subjectType: 'leaf', subjectId: 'civil' } as const;
const OTHERS = { subjectType: 'leaf', subjectId: 'electrical' } as const;

const seenBy = (viewer: Principal) => {
  const maySee = alertVisibility(viewer, (id) => id === 'civil', ['civil', 'electrical']);
  return [MILESTONE, PROJECT, OWN, OTHERS].map(maySee);
};

describe('who may read an alert', () => {
  it.each(['lead_consultant', 'mep_consultant', 'supervision_consultant', 'design_subconsultant'])(
    'gives a %s limited to disciplines the milestones and their activities',
    (partyType) => {
      expect(seenBy(principal(partyType, ['civil']))).toEqual([true, false, true, false]);
    },
  );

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

  it('gives whoever sees every activity all of it', () => {
    const maySee = alertVisibility(principal('developer', 'all'), () => true, ['civil']);

    expect([MILESTONE, PROJECT, OWN].map(maySee)).toEqual([true, true, true]);
  });
});
