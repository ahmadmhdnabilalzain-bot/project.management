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
  // One test per role: the full cross product in one test outran the time limit under coverage.
  it.each(ROLE_IDS)('lists everything decide can allow for %s, suspended or not', (roleId) => {
    const missing: string[] = [];
    for (const party of parties) {
      for (const suspended of [false, true]) {
        const who = principal([assignment(roleId)], party, { suspended, hostTenant: true });
        const held = new Set(heldPermissions(who, PROJECT));
        for (const permission of PERMISSIONS) {
          if (!held.has(permission) && run(who, permission, favourable).effect === 'allow') {
            missing.push(`${party} ${String(suspended)} ${permission}`);
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it.each(ROLE_IDS)('lists nothing decide refuses %s for role, party or scope', (roleId) => {
    const excess: string[] = [];
    for (const party of parties) {
      const who = principal([assignment(roleId)], party);
      for (const permission of heldPermissions(who, PROJECT)) {
        const { reason } = run(who, permission, favourable);
        if (['NO_GRANT', 'PARTY_CEILING', 'PARTY_ROLE_MISMATCH', 'OUT_OF_SCOPE'].includes(reason)) {
          excess.push(`${party} ${permission} ${reason}`);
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
