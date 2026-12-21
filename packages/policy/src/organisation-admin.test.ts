import { describe, expect, it } from 'vitest';
import type { Permission } from './generated/catalogue.js';
import { assignment, ORG, principal, resource } from './fixtures.js';
import { decide } from './decide.js';
import { type PartyType, ReasonCode } from './model.js';

/**
 * The Organisation admin (spec 01 3.4.3) is scoped to its own organisation by A2. It is held by the
 * first user of every onboarded organisation, whatever its party class, so the scope must hold for
 * a contractor, a subcontractor and a developer alike.
 */
const OTHER_ORG = 'org-other';
const PARTIES: readonly PartyType[] = ['contractor', 'subcontractor', 'developer'];
const PERMISSIONS_UNDER_TEST: readonly Permission[] = [
  'role:assign',
  'stamp:manage',
  'user:invite_batch',
  'participant:accept',
  'organisation:export',
];

const admin = (party: PartyType) =>
  principal([assignment('organisation_admin', { scope: { level: 'tenant' } })], party);

describe.each(PARTIES)('organisation_admin as a %s principal (A2)', (party) => {
  it.each(PERMISSIONS_UNDER_TEST)('%s: own organisation is allowed', (permission) => {
    const d = decide({
      principal: admin(party),
      permission,
      resource: resource({ ownerOrgId: ORG }),
    });
    expect(d.effect, `${party} ${permission}`).toBe('allow');
  });

  it.each(PERMISSIONS_UNDER_TEST)(
    '%s: another organisation is denied with ORG_MISMATCH',
    (permission) => {
      const d = decide({
        principal: admin(party),
        permission,
        resource: resource({ ownerOrgId: OTHER_ORG }),
      });
      expect(d.effect, `${party} ${permission}`).toBe('deny');
      expect(d).toMatchObject({ reason: ReasonCode.OrgMismatch });
    },
  );
});
