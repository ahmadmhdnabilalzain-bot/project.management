/**
 * Who a review step may go to. Each case is a seat the session or the policy would refuse on the
 * request, so the step must not count on it (RULINGS §26).
 */
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import type { Permission } from '@pm/policy';
import { ParticipationRepository } from '../../src/modules/auth-session/index.js';
import { SubmittalReviewersRepository } from '../../src/modules/document-control/submittals/submittal-reviewers.repository.js';
import { IDS } from '../grants/grants-fixture.js';
import { fixture, startSubmitFixture, users } from './submittal-submit.fixture.js';

const reviewers = new SubmittalReviewersRepository(new ParticipationRepository());

beforeAll(startSubmitFixture);

afterAll(async () => {
  await fixture.stop();
});

const eligible = (...permissions: Permission[]) =>
  fixture.asParty(IDS.contractor, (tx) =>
    reviewers.eligible(tx, {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      organisationId: IDS.contractor,
      permissions: permissions.length === 0 ? ['submittal:check'] : permissions,
      record: {
        ownerOrgId: IDS.contractor,
        disciplineCode: 'ARC',
        locationPath: null,
      },
      takes: () => true,
    }),
  );

const admin = (text: string, values: unknown[]) => fixture.postgres.adminPool.query(text, values);

const roleOfChecker = (conditions: string) =>
  admin(
    `update project_member_roles set abac_conditions = $2
      where project_member_id in (select id from project_members where user_id = $1)`,
    [users.checker, conditions],
  );
const membership = (status: string) =>
  admin(`update memberships set status = $2 where user_id = $1`, [users.checker, status]);
const party = (set: string) =>
  admin(`update participants set ${set} where project_id = $1 and organisation_id = $2`, [
    IDS.projectA1,
    IDS.contractor,
  ]);

const EVERYWHERE = '{"disciplines": "all", "locations": "all"}';

describe('who a review step may go to', () => {
  it('counts the person the session would let decide', async () => {
    await expect(eligible()).resolves.toEqual([users.checker]);
  });

  it('counts somebody who holds one of the rights asked for, and nobody who holds none', async () => {
    await expect(eligible('submittal:approve', 'submittal:check')).resolves.toEqual([
      users.checker,
    ]);
    await expect(eligible('submittal:approve', 'submittal:reject')).resolves.toEqual([]);
  });

  it.each([
    ['membership is inactive', () => membership('inactive'), () => membership('active')],
    [
      'role does not reach the discipline',
      () => roleOfChecker('{"disciplines": ["STR"], "locations": "all"}'),
      () => roleOfChecker(EVERYWHERE),
    ],
    ['company is suspended', () => party(`status = 'suspended'`), () => party(`status = 'active'`)],
  ])('leaves out somebody whose %s', async (_, spoil, restore) => {
    await spoil();
    try {
      await expect(eligible()).resolves.toEqual([]);
    } finally {
      await restore();
    }
  });

  it('chooses no suspended company as the one to review', async () => {
    const consultant = () =>
      fixture.asParty(IDS.contractor, (tx) =>
        reviewers.party(tx, IDS.projectA1, 'lead_consultant'),
      );
    const set = (status: string) =>
      admin(`update participants set status = $3 where project_id = $1 and organisation_id = $2`, [
        IDS.projectA1,
        IDS.consultant,
        status,
      ]);

    await expect(consultant()).resolves.toMatchObject({ organisationId: IDS.consultant });
    await set('suspended');
    try {
      await expect(consultant()).resolves.toBeNull();
    } finally {
      await set('active');
    }
  });
});
