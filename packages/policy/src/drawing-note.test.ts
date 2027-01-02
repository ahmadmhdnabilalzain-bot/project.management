import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { visibilityPermission } from './decision-rules.js';
import { assignment, principal, resource } from './fixtures.js';
import { ROLE_GRANTS } from './generated/role-grants.js';

const holds = (permission: string): string[] =>
  Object.values(ROLE_GRANTS)
    .filter((role) => (role.permissions as readonly string[]).includes(permission))
    .map((role) => role.id)
    .sort();

describe('drawing_note:create', () => {
  it('is held by every role that opens drawings, except the one that only reads', () => {
    expect(holds('drawing_note:create')).toEqual(
      holds('drawing:view').filter((id) => id !== 'read_only_auditor'),
    );
    expect(holds('drawing_note:create')).toEqual(
      expect.arrayContaining(['project_manager', 'site_engineer', 'planner', 'hse_officer']),
    );
  });

  it('is seen by whoever sees the drawing', () => {
    expect(visibilityPermission('drawing_note:create')).toBe('drawing:view');
  });

  // The register shows every drawing to everyone on the project, so a person limited to another
  // discipline sees the notes of this one, and is told that writing is not theirs.
  it('refuses a person limited to another discipline, who may still see the drawing', () => {
    const decision = decide({
      principal: principal(
        [assignment('site_engineer', { disciplines: ['STR'], locationPrefixes: 'all' })],
        'contractor',
      ),
      permission: 'drawing_note:create',
      resource: resource({ discipline: 'ARC' }),
    });

    expect(decision).toMatchObject({ effect: 'deny', visibility: 'visible' });
  });

  it.each([
    ['read_only_auditor', 'visible'],
    ['storekeeper', 'hidden'],
  ] as const)('refuses %s, and the drawing is %s to them', (role, visibility) => {
    const decision = decide({
      // As the host's own member: the built-in host roles are under no party ceiling.
      principal: principal([assignment(role)], 'consultant', { hostTenant: true }),
      permission: 'drawing_note:create',
      resource: resource(),
    });

    expect(decision).toMatchObject({ effect: 'deny', visibility });
  });
});
