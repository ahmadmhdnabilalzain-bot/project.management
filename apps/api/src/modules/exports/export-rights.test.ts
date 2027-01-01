import type { Principal } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { rightsOf } from './export-rights.js';

const scope = { level: 'project' as const, projectId: 'p' };
const principal = (patch: Partial<Principal> = {}): Principal => ({
  userId: 'u',
  tenantId: 't',
  orgId: 'o',
  partyType: 'contractor',
  assignments: [
    { roleId: 'site_engineer', scope, disciplines: ['ARC', 'STR'] },
    { roleId: 'project_manager', scope },
  ],
  ...patch,
});

describe('rightsOf', () => {
  it('does not depend on the order of the roles or of their limits', () => {
    const [engineer, manager] = principal().assignments;
    if (engineer === undefined || manager === undefined) throw new Error('Two roles.');

    expect(
      rightsOf(
        principal({
          assignments: [manager, { ...engineer, disciplines: ['STR', 'ARC'] }],
        }),
        'seat',
      ),
    ).toBe(rightsOf(principal(), 'seat'));
  });

  it('differs for another appointment of the same company', () => {
    expect(rightsOf(principal(), 'another')).not.toBe(rightsOf(principal(), 'seat'));
  });

  it.each<[string, Partial<Principal>]>([
    ['a role is gone', { assignments: principal().assignments.slice(1) }],
    [
      'a limit is narrower',
      {
        assignments: [
          { roleId: 'site_engineer', scope, disciplines: ['ARC'] },
          { roleId: 'project_manager', scope },
        ],
      },
    ],
    ['the company has another place', { partyType: 'consultant' }],
  ])('differs when %s', (_, patch) => {
    expect(rightsOf(principal(patch), 'seat')).not.toBe(rightsOf(principal(), 'seat'));
  });
});
