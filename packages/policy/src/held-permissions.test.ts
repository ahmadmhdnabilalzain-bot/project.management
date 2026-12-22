import { describe, expect, it } from 'vitest';
import { PARTY_CLASS_IDS, PERMISSIONS } from './generated/catalogue.js';
import { ROLE_IDS } from './generated/role-grants.js';
import { heldPermissions } from './held-permissions.js';
import { assignment, principal, PROJECT, resource, run } from './fixtures.js';
import type { PartyType } from './model.js';

/** A record that meets every attribute condition, so only grants, party and scope can refuse. */
const favourable = resource({
  createdBy: 'user-1',
  presenterId: 'user-1',
  makerUserIds: ['someone-else'],
});

const parties = [...PARTY_CLASS_IDS, 'other'] as PartyType[];

describe('heldPermissions', () => {
  it('lists everything decide can allow, for every role and party class, suspended or not', () => {
    const missing: string[] = [];
    for (const roleId of ROLE_IDS) {
      for (const party of parties) {
        for (const suspended of [false, true]) {
          const who = principal([assignment(roleId)], party, {
            suspended,
            hostTenant: true,
          });
          const held = new Set(heldPermissions(who, PROJECT));
          for (const permission of PERMISSIONS) {
            if (!held.has(permission) && run(who, permission, favourable).effect === 'allow') {
              missing.push(`${roleId} ${party} ${String(suspended)} ${permission}`);
            }
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('lists nothing decide refuses for the role, party or scope', () => {
    const excess: string[] = [];
    for (const roleId of ROLE_IDS) {
      for (const party of parties) {
        const who = principal([assignment(roleId)], party);
        for (const permission of heldPermissions(who, PROJECT)) {
          const { reason } = run(who, permission, favourable);
          if (
            ['NO_GRANT', 'PARTY_CEILING', 'PARTY_ROLE_MISMATCH', 'OUT_OF_SCOPE'].includes(reason)
          ) {
            excess.push(`${roleId} ${party} ${permission} ${reason}`);
          }
        }
      }
    }
    expect(excess).toEqual([]);
  });

  it('gives a project manager of a contractor something, and less when suspended', () => {
    const active = heldPermissions(principal([assignment('project_manager')]), PROJECT);
    const suspended = heldPermissions(
      principal([assignment('project_manager')], 'contractor', { suspended: true }),
      PROJECT,
    );

    expect(active).toContain('rfi:view');
    expect(active).toContain('rfi:create');
    expect(suspended).toContain('rfi:view');
    expect(suspended).not.toContain('rfi:create');
  });

  it('gives nothing on another project and drops an explicit deny', () => {
    const manager = principal([assignment('project_manager')]);
    expect(heldPermissions(manager, 'project-2')).toEqual([]);

    const denied = principal([assignment('project_manager', { deny: ['rfi:view'] })]);
    expect(heldPermissions(denied, PROJECT)).not.toContain('rfi:view');
  });
});
