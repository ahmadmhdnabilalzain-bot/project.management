/**
 * The counts for dashboards and the list for an activity (design `blocker-register.md` sections 5
 * and 6). Both take the same visibility as the register: a count never includes what a list hides.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RaiseBlocker } from '../src/modules/blockers/blocker.model.js';
import {
  type BlockerFixture,
  type Company,
  provisionBlockerFixture,
  role,
} from './support/blocker-fixture.js';

let f: BlockerFixture;
let main: Company;
let glazier: Company;
let joiner: Company;
let stranger: Company;
/** Raised by the main contractor against the glazier, and against the joiner. */
let lateOne: string;
let glazierOne: string;
let joinerOne: string;

const raise = (input: RaiseBlocker) =>
  f.as(main, async (tx, viewer) => (await f.service.raise(tx, viewer, input)).blockerId);

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
  glazier = await f.company('enabling_contractor');
  joiner = await f.company('enabling_contractor');
  stranger = await f.company('enabling_contractor', { status: 'removed' });

  lateOne = await raise(f.raiseInput(main, glazier, { neededBy: '2026-12-23' }));
  glazierOne = await raise(
    f.raiseInput(main, glazier, { locationId: f.towerB, neededBy: '2027-02-01' }),
  );
  joinerOne = await raise(f.raiseInput(main, joiner, { neededBy: '2027-01-05' }));
  const closed = await raise(f.raiseInput(main, joiner, {}));
  await f.db.adminExec(`update blockers set status = 'cancelled' where id = $1`, [closed]);
  await f.db.adminExec(`update blockers set created_at = '2026-12-19T10:00:00Z' where id = $1`, [
    lateOne,
  ]);
});

afterAll(async () => {
  await f.db.postgres.stop();
});

const summary = (who: Company, asOf: string, filter = {}) =>
  f.as(who, (tx, viewer) => f.service.summary(tx, viewer, { asOf, ...filter }));

describe('the summary', () => {
  it('counts the open blockers, and those past the date they were needed by', async () => {
    const counts = await summary(main, '2026-12-24');

    expect(counts).toMatchObject({
      asOf: '2026-12-24',
      open: 3,
      lateAgainstNeededBy: 1,
      oldestAgeDays: 5,
    });
    expect(counts.byBlockingOrg).toEqual(
      expect.arrayContaining([
        { organisationId: glazier.orgId, open: 2, late: 1 },
        { organisationId: joiner.orgId, open: 1, late: 0 },
      ]),
    );
    expect(counts.byLocation).toEqual(
      expect.arrayContaining([
        { locationId: f.towerA, open: 2, late: 1 },
        { locationId: f.towerB, open: 1, late: 0 },
      ]),
    );
    expect(counts.byCauseClass).toEqual([{ causeClass: 'main_contractor', open: 3, late: 1 }]);
  });

  it('is not late on the day it is needed', async () => {
    expect((await summary(main, '2026-12-23')).lateAgainstNeededBy).toBe(0);
  });

  it('counts for a company only what it is a party to', async () => {
    const counts = await summary(glazier, '2026-12-24');

    expect(counts).toMatchObject({ open: 2, lateAgainstNeededBy: 1 });
    expect(counts.byBlockingOrg).toEqual([{ organisationId: glazier.orgId, open: 2, late: 1 }]);
  });

  it('narrows by the filters of the register', async () => {
    expect(await summary(main, '2026-12-24', { locationId: f.towerB })).toMatchObject({ open: 1 });
    expect(await summary(main, '2026-12-24', { blockingOrgId: joiner.orgId })).toMatchObject({
      open: 1,
    });
    expect(await summary(glazier, '2026-12-24', { role: 'blocked' })).toMatchObject({ open: 0 });
  });

  it('answers nothing, not zero of something, when there is nothing', async () => {
    expect(await summary(joiner, '2026-12-24', { locationId: f.towerB })).toEqual({
      asOf: '2026-12-24',
      open: 0,
      lateAgainstNeededBy: 0,
      byBlockingOrg: [],
      byLocation: [],
      byCauseClass: [],
      oldestAgeDays: null,
    });
  });

  it('is not there for a company that has left the project', async () => {
    await expect(summary(stranger, '2026-12-24')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

const forActivity = (who: Company, query: object, roles?: ReturnType<typeof role>[]) =>
  f.as(
    who,
    (tx, viewer) => f.service.listForActivity(tx, viewer, { limit: 100, ...query }),
    roles ? { roles } : {},
  );

describe('the blockers that touch a place or an activity', () => {
  it('gives the open ones, the most urgent first, without their words', async () => {
    const rows = await forActivity(main, { locationId: f.towerA });

    expect(rows.map((row) => row.id)).toEqual([lateOne, joinerOne]);
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(
      ['blockedOrgId', 'blockingOrgId', 'id', 'impactLevel', 'neededBy', 'ref', 'status'].sort(),
    );
  });

  it('gives a company only its own', async () => {
    expect((await forActivity(glazier, { locationId: f.towerA })).map((row) => row.id)).toEqual([
      lateOne,
    ]);
    expect((await forActivity(glazier, { locationId: f.towerB })).map((row) => row.id)).toEqual([
      glazierOne,
    ]);
  });

  it('takes a state, and stops at the limit', async () => {
    const cancelled = await forActivity(main, {
      locationId: f.towerA,
      statuses: ['cancelled'],
    });
    expect(cancelled).toHaveLength(1);
    expect(await forActivity(main, { locationId: f.towerA, limit: 1 })).toHaveLength(1);
  });

  it('gives nothing to a caller who may not view blockers, or has no part', async () => {
    const foreman = [role('foreman', { locationPrefixes: [f.towerAPath] })];

    expect(await forActivity(main, { locationId: f.towerA }, foreman)).toEqual([]);
    expect(await forActivity(stranger, { locationId: f.towerA })).toEqual([]);
  });

  it('refuses a question that names neither a place nor an activity', async () => {
    await expect(forActivity(main, {})).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
