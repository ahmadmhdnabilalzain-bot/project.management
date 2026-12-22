import { describe, expect, it } from 'vitest';
import { decideOwnData, NAMED_ROW_PERMISSIONS, OWN_DATA_PERMISSIONS } from './decide-own-data.js';
import { BASELINE_PERMISSIONS } from './generated/catalogue.js';
import { type Principal, ReasonCode } from './model.js';

const principal = (assignments: Principal['assignments'] = []): Principal => ({
  userId: 'u1',
  tenantId: 't1',
  orgId: 'o1',
  partyType: 'consultant',
  assignments,
});

const onProject = (deny: readonly ['notification:view'] | readonly [] = []) =>
  ({
    roleId: 'read_only_auditor',
    scope: { level: 'project', projectId: 'p1' },
    deny,
  }) as const;

const decideFor = (subject: Principal, activeMember = true) =>
  decideOwnData({ principal: subject, permission: 'notification:view', activeMember });

describe('decideOwnData', () => {
  it('lists only baseline permissions, and the reviewed ones that serve rows naming the person', () => {
    const named = Object.keys(NAMED_ROW_PERMISSIONS);
    expect(
      OWN_DATA_PERMISSIONS.filter(
        (permission) => !(BASELINE_PERMISSIONS as readonly string[]).includes(permission),
      ),
    ).toEqual(named);
    expect(named).toEqual(['meeting:view']);
  });

  it.each([
    ['with no role yet', principal()],
    ['with only a project role', principal([onProject()])],
  ])('allows an active member %s', (_case, subject) => {
    expect(decideFor(subject)).toMatchObject({ effect: 'allow', reason: ReasonCode.Allowed });
  });

  it('refuses a person who is no longer an active member, whatever their roles', () => {
    expect(decideFor(principal([onProject()]), false)).toMatchObject({
      effect: 'deny',
      visibility: 'visible',
      reason: ReasonCode.NoGrant,
    });
  });

  it('lets an explicit deny on any assignment beat the membership', () => {
    expect(decideFor(principal([onProject(), onProject(['notification:view'])]))).toMatchObject({
      effect: 'deny',
      reason: ReasonCode.ExplicitDeny,
    });
  });

  it('refuses a permission outside the list, even a baseline one', () => {
    const decision = decideOwnData({
      principal: principal(),
      permission: 'attachment:view' as never,
      activeMember: true,
    });
    expect(decision).toMatchObject({ effect: 'deny', reason: ReasonCode.UnknownPermission });
  });
});
