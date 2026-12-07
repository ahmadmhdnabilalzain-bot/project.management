import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { PERMISSIONS, type Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS } from './generated/role-grants.js';
import { type Principal, type ResourceContext, type RoleAssignment } from './model.js';

const TENANT = 't1';
const MAX_ITEMS = 3;
const roleId = fc.constantFrom(...ROLE_IDS);
const permission = fc.constantFrom(...PERMISSIONS);
const scope = fc.oneof(
  fc.constant({ level: 'tenant' } as const),
  fc.constantFrom('p1', 'p2').map((projectId) => ({ level: 'project', projectId }) as const),
);

const assignmentArb: fc.Arbitrary<RoleAssignment> = fc.record(
  {
    roleId,
    scope,
    disciplines: fc.array(fc.constantFrom('MEP', 'ARCH'), { maxLength: MAX_ITEMS }),
    locationPrefixes: fc.array(fc.constantFrom('/a', '/a/b'), { maxLength: MAX_ITEMS }),
    ownRecordsOnly: fc.boolean(),
    deny: fc.array(permission, { maxLength: MAX_ITEMS }),
  },
  { requiredKeys: ['roleId', 'scope'] },
);

const principalArb: fc.Arbitrary<Principal> = fc.record(
  {
    userId: fc.constantFrom('u1', 'u2'),
    tenantId: fc.constant(TENANT),
    orgId: fc.constantFrom('o1', 'o2'),
    partyType: fc.constantFrom('developer', 'consultant', 'contractor', 'subcontractor', 'other'),
    assignments: fc.array(assignmentArb, { maxLength: MAX_ITEMS }),
    clearances: fc.constantFrom([], ['S2']),
  },
  { requiredKeys: ['userId', 'tenantId', 'orgId', 'partyType', 'assignments'] },
);

const resourceArb: fc.Arbitrary<ResourceContext> = fc.record(
  {
    tenantId: fc.constant(TENANT),
    projectId: fc.constantFrom('p1', 'p2'),
    ownerOrgId: fc.constantFrom('o1', 'o2'),
    assignedOrgId: fc.constantFrom('o1', 'o2'),
    sharedWithOrgIds: fc.array(fc.constantFrom('o1', 'o2')),
    discipline: fc.constantFrom('MEP', 'ARCH'),
    locationPath: fc.constantFrom('/a', '/a/b/c', '/z'),
    createdBy: fc.constantFrom('u1', 'u2'),
    confidential: fc.boolean(),
    accessList: fc.array(fc.constantFrom('u1', 'u2')),
    workflow: fc.record(
      {
        lockedForEdit: fc.boolean(),
        openStep: fc.record({
          assigneeUserIds: fc.array(fc.constantFrom('u1', 'u2')),
          assigneeRoleIds: fc.array(roleId, { maxLength: MAX_ITEMS }),
        }),
      },
      { requiredKeys: [] },
    ),
    fields: fc.constant({ a: 'S0', b: 'S1', c: 'S2', d: 'S3', e: 'S4' } as const),
  },
  { requiredKeys: ['tenantId', 'fields'] },
);

const provisional = fc.boolean();
const holds = (a: RoleAssignment, p: Permission): boolean =>
  (ROLE_GRANTS[a.roleId].permissions as readonly string[]).includes(p);

describe('decide properties', () => {
  it('denies by default when no assigned role grants the permission', () => {
    fc.assert(
      fc.property(principalArb, permission, resourceArb, provisional, (p, perm, r, flag) => {
        fc.pre(!p.assignments.some((a) => holds(a, perm)));
        const d = decide({
          principal: p,
          permission: perm,
          resource: r,
          options: { provisionalPartyScope: flag },
        });
        expect(d.effect).toBe('deny');
      }),
    );
  });

  it('an explicit deny always wins over any grants', () => {
    fc.assert(
      fc.property(principalArb, permission, resourceArb, provisional, (p, perm, r, flag) => {
        const denying: RoleAssignment = {
          roleId: 'project_manager',
          scope: { level: 'tenant' },
          deny: [perm],
        };
        const withDeny = { ...p, assignments: [...p.assignments, denying] };
        const d = decide({
          principal: withDeny,
          permission: perm,
          resource: r,
          options: { provisionalPartyScope: flag },
        });
        expect(d.effect).toBe('deny');
      }),
    );
  });

  it('hidden implies deny, and a view denial is always hidden', () => {
    fc.assert(
      fc.property(principalArb, permission, resourceArb, provisional, (p, perm, r, flag) => {
        const d = decide({
          principal: p,
          permission: perm,
          resource: r,
          options: { provisionalPartyScope: flag },
        });
        if (d.visibility === 'hidden') expect(d.effect).toBe('deny');
        if (d.effect === 'allow') expect(d.visibility).toBe('visible');
        if (d.effect === 'deny' && perm.endsWith(':view')) expect(d.visibility).toBe('hidden');
      }),
    );
  });

  it('never allows across tenants', () => {
    fc.assert(
      fc.property(principalArb, permission, resourceArb, (p, perm, r) => {
        const d = decide({ principal: p, permission: perm, resource: { ...r, tenantId: 'other' } });
        expect(d).toMatchObject({ effect: 'deny', visibility: 'hidden' });
      }),
    );
  });

  it('masks S4 fields for principals without worker:view_wage, allowed or not', () => {
    fc.assert(
      fc.property(principalArb, permission, resourceArb, provisional, (p, perm, r, flag) => {
        fc.pre(!p.assignments.some((a) => holds(a, 'worker:view_wage')));
        const d = decide({
          principal: p,
          permission: perm,
          resource: r,
          options: { provisionalPartyScope: flag },
        });
        expect(d.maskedFields).toContain('e');
      }),
    );
  });

  it('is deterministic and does not mutate its input', () => {
    fc.assert(
      fc.property(principalArb, permission, resourceArb, provisional, (p, perm, r, flag) => {
        const input = {
          principal: p,
          permission: perm,
          resource: r,
          options: { provisionalPartyScope: flag },
        };
        const snapshot = structuredClone(input);
        const first = decide(input);
        expect(decide(input)).toEqual(first);
        expect(decide(structuredClone(input))).toEqual(first);
        expect(input).toEqual(snapshot);
      }),
    );
  });
});
