import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { exceedsPartyCeiling } from './decision-rules.js';
import { assignment, principal, resource } from './fixtures.js';
import { PERMISSIONS, type Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS, type RoleId } from './generated/role-grants.js';
import { type PartyType, ReasonCode } from './model.js';

const DESIGN = new URL('../../../docs/design/02-document-control.md', import.meta.url);

interface Step {
  /** Party class of the participant the step is addressed to. */
  readonly party: PartyType;
  /** Roles the step's assignee rule can resolve to. */
  readonly roles: readonly RoleId[];
  /** Whether the step stamps by default (design 2.4.4 and 2.4.4a). */
  readonly stamps: boolean;
}

/** The review steps of the seeded submittal templates (design 4.2), without the submitter's. */
const STEPS: Readonly<Record<string, Step>> = {
  contractor_review: {
    party: 'contractor',
    roles: ['contractor_document_controller', 'project_manager'],
    stamps: true,
  },
  consultant_review: {
    party: 'consultant',
    roles: ['resident_engineer', 'lead_consultant_design_manager'],
    stamps: true,
  },
  pmc_review: { party: 'developer', roles: ['developer_representative'], stamps: false },
  hse_review: { party: 'consultant', roles: ['consultant_hse_adviser'], stamps: false },
  client_approval: { party: 'developer', roles: ['developer_representative'], stamps: false },
};

/** Contractor-only roles the main contractor submits with; no subcontractor role counts. */
const CONTRACTOR_SUBMITTERS: readonly RoleId[] = [
  'project_manager',
  'contractor_document_controller',
];

/** `key -> permissions the design table names for the step`. */
function designSteps(): ReadonlyMap<string, readonly Permission[]> {
  const rows = new Map<string, readonly Permission[]>();
  for (const line of readFileSync(DESIGN, 'utf8').split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim());
    const key = /^`([a-z_]+)`$/.exec(cells[1] ?? '')?.[1];
    if (key === undefined || !(key.endsWith('_review') || key.endsWith('_approval'))) continue;
    const named = [...(cells[3] ?? '').matchAll(/`([a-z_]+:[a-z_]+)`/g)];
    rows.set(
      key,
      named.map((match) => match[1] as Permission),
    );
  }
  return rows;
}

const holds = (roleId: RoleId, permission: Permission, party: PartyType): boolean =>
  (ROLE_GRANTS[roleId].permissions as readonly string[]).includes(permission) &&
  !exceedsPartyCeiling(principal([assignment(roleId)], party), ROLE_GRANTS[roleId], permission);

describe('seeded review steps', () => {
  const steps = designSteps();

  it('has a role mapping for every step of the design table, and no other', () => {
    expect([...steps.keys()].sort()).toEqual(Object.keys(STEPS).sort());
  });

  it.each(Object.entries(STEPS))('%s can be carried out', (key, step) => {
    const permissions = steps.get(key) ?? [];
    expect(permissions.length).toBeGreaterThan(0);
    for (const permission of permissions) {
      expect(PERMISSIONS).toContain(permission);
      expect(
        step.roles.filter((role) => holds(role, permission, step.party)),
        `${key}: ${permission}`,
      ).not.toEqual([]);
    }
    for (const role of step.roles) {
      expect(ROLE_GRANTS[role].parties, role).toContain(step.party);
      expect(
        permissions.every((permission) => holds(role, permission, step.party)),
        `${role} decides every outcome of ${key}`,
      ).toBe(true);
      if (step.stamps) expect(holds(role, 'stamp:apply', step.party), role).toBe(true);
    }
  });

  // Subcontractors get no login: the main contractor enters and submits on their behalf.
  it.each([
    'submittal:create',
    'submittal:edit',
    'submittal:submit',
    'stamp:apply',
  ] as const)('lets a contractor role do the submitter step %s', (permission) => {
    const holders = CONTRACTOR_SUBMITTERS.filter((role) => holds(role, permission, 'contractor'));

    expect(holders).not.toEqual([]);
  });

  it('gives subcontractor roles no company stamp', () => {
    expect(ROLE_GRANTS.subcontractor_pm.permissions).not.toContain('stamp:apply');
  });

  it('gives submittal:check to contractor roles only', () => {
    const holders = ROLE_IDS.filter((id) =>
      (ROLE_GRANTS[id].permissions as readonly string[]).includes('submittal:check'),
    );

    expect(holders.sort()).toEqual(['contractor_document_controller', 'project_manager']);
  });

  it('decides submittal:check only for the step assignee', () => {
    const decision = decide({
      principal: principal([assignment('project_manager')]),
      permission: 'submittal:check',
      resource: resource({
        workflow: { openStep: { assigneeUserIds: ['someone-else'], assigneeRoleIds: [] } },
      }),
    });

    expect(decision.reason).toBe(ReasonCode.WorkflowNotAssigned);
  });
});
