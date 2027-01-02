/**
 * The manual look-ahead list (M04-5b) behind real sessions: the principal of every request is
 * built by `SessionPrincipalSource`, once for every company around a project.
 */
import { randomUUID } from 'node:crypto';
import { lookAheadItemSchema, lookAheadListSchema, type LookAheadItem } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import { Browser } from './support/auth-session-harness.js';
import {
  type CastKey,
  NODES,
  OTHER_PROJECT,
  type PlanWorld,
  PROJECT,
  startPlanWorld,
  TENANT,
} from './support/plan-world.js';
import { seatsOn } from './support/seats.js';

let world: PlanWorld;
let outsider: Browser;
const today = dubaiDateOf(new Date());

beforeAll(async () => {
  world = await startPlanWorld();
  const person = await seatsOn((text, values) => world.run(text, values), TENANT).seat(
    OTHER_PROJECT,
  );
  outsider = new Browser(world.app);
  await outsider.signIn(person.subject);
}, 180_000);

afterAll(async () => {
  await world.stop();
});

const body = (extra: object = {}) => ({
  activityId: NODES.a1,
  plannedStart: addDays(today, 3),
  plannedFinish: addDays(today, 9),
  ...extra,
});

const create = (who: CastKey, item: object, key = randomUUID()) =>
  world.call(who, 'POST', 'look-ahead', { body: item, key });

async function created(extra: object = {}): Promise<LookAheadItem> {
  const response = await create('planner', body(extra));
  expect(response.statusCode, response.body).toBe(201);
  return lookAheadItemSchema.parse(response.json());
}

const list = async (who: CastKey, query = '') => {
  const response = await world.call(who, 'GET', `look-ahead${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return lookAheadListSchema.parse(response.json()).data;
};

const change = (item: LookAheadItem, patch: object, ifMatch?: number) =>
  world.call('planner', 'PATCH', `look-ahead/${item.id}`, {
    body: patch,
    ...(ifMatch === undefined ? {} : { ifMatch }),
  });

describe('the look-ahead list', () => {
  let first: LookAheadItem;

  it('takes an activity with what stands in its way, and shows the worst of it', async () => {
    first = await created({
      constraints: [
        { category: 'drawing', state: 'clear', note: null },
        { category: 'permit', state: 'blocked', note: 'Road permit not issued' },
        { category: 'material', state: 'at_risk', note: null },
      ],
    });

    expect(first).toMatchObject({ status: 'planned', readiness: 'blocked', rowVersion: 1 });
    expect(first.activityCode).not.toBe('');
    const audited = await world.run(
      `select 1 from audit_event where action = 'progress.look_ahead_create' and record_id = $1`,
      [first.id],
    );
    expect(audited).toHaveLength(1);
  });

  it('is read by the consultants and the client side', async () => {
    for (const who of ['planner', 'resident', 'developer'] as const) {
      expect((await list(who)).map((item) => item.id)).toContain(first.id);
    }
  });

  it('is written by the main contractor alone', async () => {
    expect((await create('resident', body())).statusCode).toBe(403);
    expect((await create('developer', body())).statusCode).toBe(403);
    // Another contractor: the list is the main contractor's, so there is nothing to find.
    expect((await create('otherPlanner', body())).statusCode).toBe(404);
    expect((await world.call('otherPlanner', 'GET', 'look-ahead')).statusCode).toBe(404);
  });

  it('is not there for a person of another project', async () => {
    const path = `/api/v1/projects/${PROJECT}/look-ahead`;

    expect((await outsider.request('GET', path)).statusCode).toBe(404);
  });

  it('takes only an activity at the bottom of the tree, with its dates in order', async () => {
    const parent = await create('planner', body({ activityId: NODES.a }));
    const backwards = await create('planner', body({ plannedFinish: addDays(today, 2) }));
    const twice = await create(
      'planner',
      body({
        constraints: [
          { category: 'rfi', state: 'clear', note: null },
          { category: 'rfi', state: 'blocked', note: null },
        ],
      }),
    );

    expect(parent.statusCode, parent.body).toBe(422);
    expect(backwards.statusCode, backwards.body).toBe(400);
    expect(twice.statusCode, twice.body).toBe(400);
  });

  it('refuses an amount in a note', async () => {
    const response = await create(
      'planner',
      body({ constraints: [{ category: 'other', state: 'blocked', note: 'Owes AED 5,000' }] }),
    );

    expect(response.statusCode, response.body).toBe(422);
  });

  it('shows of a window the planned items that touch it', async () => {
    const inThree = await created({
      activityId: NODES.a2,
      plannedStart: addDays(today, 14),
      plannedFinish: addDays(today, 20),
    });
    const over = await created({
      activityId: NODES.b,
      plannedStart: addDays(today, -9),
      plannedFinish: addDays(today, -1),
    });

    const ids = async (query: string) => (await list('planner', query)).map((item) => item.id);

    expect(await ids('?weeks=2')).toEqual([first.id]);
    expect(await ids('?weeks=4')).toEqual([first.id, inThree.id]);
    expect(await ids('')).toEqual([over.id, first.id, inThree.id]);
  });

  it('changes against the version read, and a finished item leaves the window', async () => {
    const stale = await change(first, { status: 'done' }, 9);
    const unversioned = await change(first, { status: 'done' });
    const early = await change(first, { plannedFinish: today }, 1);
    const done = await change(first, { status: 'done' }, 1);

    expect(stale.statusCode, stale.body).toBe(409);
    expect(unversioned.statusCode, unversioned.body).toBe(428);
    expect(early.statusCode, early.body).toBe(400);
    expect(done.statusCode, done.body).toBe(200);
    expect(done.headers.etag).toBe('"2"');
    expect((await list('planner', '?weeks=2')).map((item) => item.id)).not.toContain(first.id);
  });
});
