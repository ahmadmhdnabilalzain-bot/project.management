/**
 * What the screens of a hold point are told (ITP-2): the plan points a new request may name, and
 * that the open step of a hold point takes a signature.
 */
import type { InspectionChoices } from '@pm/contracts';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  activity,
  closeStage,
  contractorQa,
  get,
  ok,
  openStageWith,
  resident,
  rival,
  run,
} from './support/ncr-stage.js';
import { activePlan, read, readyToDecide, under } from './support/hold-points.js';
import type { Person } from './support/seats.js';

beforeAll(() =>
  openStageWith({
    CRYPTO_KEY_PROVIDER: 'development',
    CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
  }),
);
afterAll(closeStage);

const choicesOf = async (person: Person) =>
  (await ok(get(person, '/inspection-choices'))).json() as InspectionChoices;

describe('the plan points offered to a new request', () => {
  it('are those of the own plans in use, with the work packages each speaks for', async () => {
    const below = await under(activity, 'SCREEN-CHILD');
    const plan = await activePlan();

    const offered = (await choicesOf(contractorQa)).planPoints.filter(
      (point) => point.pointId === plan.first,
    );

    expect(offered).toMatchObject([
      { stepNo: 1, pointType: 'hold', disciplineCode: 'CIVIL', noticeHours: 24 },
    ]);
    // The plan of the stage stands on the root, which is not itself a work package.
    expect(offered[0]?.workPackageIds).toContain(below);
    expect(offered[0]?.workPackageIds).not.toContain(activity);
  });

  it('are limited to the work package of the plan and what lies under it', async () => {
    const own = await under(activity, 'SCREEN-OWN');
    const child = await under(own, 'SCREEN-OWN-CHILD');
    const beside = await under(activity, 'SCREEN-BESIDE');
    const plan = await activePlan({ pointType: 'hold' }, own);

    const offered = (await choicesOf(contractorQa)).planPoints.find(
      (point) => point.pointId === plan.first,
    );

    expect(offered?.workPackageIds).toEqual([own, child]);
    expect(offered?.workPackageIds).not.toContain(beside);
  });

  it('are only of the trades a limited person works in', async () => {
    const plan = await activePlan();
    const limitTo = (disciplines: unknown) =>
      run(
        `update project_member_roles set abac_conditions = $2
          where project_member_id in (select id from project_members where user_id = $1)`,
        [contractorQa.userId, JSON.stringify({ disciplines, locations: 'all' })],
      );
    const pointsNow = async () =>
      (await choicesOf(contractorQa)).planPoints.map((point) => point.pointId);

    try {
      await limitTo(['MECH']);
      expect(await pointsNow()).not.toContain(plan.first);
      await limitTo(['CIVIL']);
      expect(await pointsNow()).toContain(plan.first);
    } finally {
      await limitTo('all');
    }
  });

  it('are none of another contractor’s, and none for a consultant', async () => {
    await activePlan();
    expect((await choicesOf(rival)).planPoints).toEqual([]);
    expect((await choicesOf(resident)).planPoints).toEqual([]);
  });
});

describe('the open step', () => {
  it('takes a signature on a hold point and none on a witness point', async () => {
    const held = await readyToDecide((await activePlan()).first);
    const witnessed = await readyToDecide((await activePlan({ pointType: 'witness' })).first);

    expect((await read(resident, held)).openStep?.signatureRequired).toBe(true);
    expect((await read(resident, witnessed)).openStep?.signatureRequired).toBe(false);
    expect((await read(contractorQa, held)).openStep).toBeNull();
  });
});
