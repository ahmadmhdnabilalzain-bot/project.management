import { randomUUID } from 'node:crypto';
import type { WeightNodePage, WeightSet, WeightSetDetail, WeightSetPage } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import { NODES, type PlanWorld, startPlanWorld } from './support/plan-world.js';

/** Drafting, editing and activating weight sets through the real routes and sessions (M04-3a). */
let world: PlanWorld;

beforeAll(async () => {
  world = await startPlanWorld();
}, 120_000);

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const SETS = 'progress/weight-sets';

async function createDraft(basis: 'equal' | 'manual' = 'equal'): Promise<WeightSet> {
  const response = await world.call('planner', 'POST', SETS, { body: { basis } });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<WeightSet>();
}

const weightsOf = (entries: Record<string, number>) => ({
  weights: Object.entries(entries).map(([key, weightBp]) => ({
    wbsNodeId: NODES[key as keyof typeof NODES],
    weightBp,
  })),
});

const replace = (set: WeightSet, entries: Record<string, number>) =>
  world.call('planner', 'PUT', `${SETS}/${set.id}/weights`, {
    ifMatch: set.rowVersion,
    body: weightsOf(entries),
  });

const command = (name: 'activate' | 'normalise', set: WeightSet, key?: string) =>
  world.call('planner', 'POST', `${SETS}/${set.id}/${name}`, {
    ifMatch: set.rowVersion,
    ...(key === undefined ? {} : { key }),
  });

describe('a weight set from draft to active', () => {
  it('starts equal, in tree order', async () => {
    const draft = await createDraft();
    expect(draft).toMatchObject({ status: 'draft', basis: 'equal', rowVersion: 1 });

    const first = await world.call('planner', 'GET', `${SETS}/${draft.id}/weights?limit=3`);
    expect(first.statusCode, first.body).toBe(200);
    const page = first.json<WeightNodePage>();
    expect(page.data.map((node) => [node.code, node.weightBp])).toEqual([
      ['A', 5000],
      ['A1', 5000],
      ['A2', 5000],
    ]);
    const rest = await world.call(
      'planner',
      'GET',
      `${SETS}/${draft.id}/weights?limit=3&cursor=${String(page.page.nextCursor)}`,
    );
    expect(rest.json<WeightNodePage>().data.map((node) => node.code)).toEqual(['B']);
    expect(rest.json<WeightNodePage>().page.nextCursor).toBeNull();
  });

  it('says what stands between a draft and activation, and refuses it', async () => {
    const draft = await createDraft();
    const edited = await replace(draft, { a: 6000, b: 3000, a1: 5000 });
    expect(edited.statusCode, edited.body).toBe(200);
    const set = edited.json<WeightSet>();
    expect(set.rowVersion).toBe(2);

    const detail = await world.call('planner', 'GET', `${SETS}/${draft.id}`);
    expect(detail.headers.etag).toBe('"2"');
    expect(detail.json<WeightSetDetail>().issues).toEqual([
      { code: 'PROGRESS_WEIGHT_SUM_INVALID', parentCode: 'ROOT', actualSum: 9000 },
      { code: 'PROGRESS_WEIGHT_INCOMPLETE', parentCode: 'A', actualSum: null },
    ]);
    const refused = await command('activate', set);
    expect(refused.json()).toMatchObject({ status: 422, code: 'PROGRESS_WEIGHT_SUM_INVALID' });
  });

  it('rescales each full group to 10,000', async () => {
    const draft = await createDraft();
    const edited = (await replace(draft, { a: 6000, b: 3000, a1: 100, a2: 300 })).json<WeightSet>();

    const normalised = await command('normalise', edited);

    expect(normalised.statusCode, normalised.body).toBe(200);
    const rows = await world.run<{ code: string; weight_bp: number }>(
      `select n.code, w.weight_bp from progress_weight w join wbs_nodes n on n.id = w.wbs_node_id
        where w.weight_set_id = $1 order by n.code`,
      [draft.id],
    );
    expect(rows.map((row) => [row.code, row.weight_bp])).toEqual([
      ['A', 6667],
      ['A1', 2500],
      ['A2', 7500],
      ['B', 3333],
    ]);
  });

  it('activates with exact effective weights, one set in force, an event and an audit', async () => {
    const first = await createDraft();
    expect((await command('activate', first)).statusCode).toBe(200);
    const second = await createDraft();
    const edited = (
      await replace(second, { a: 7000, b: 3000, a1: 5000, a2: 5000 })
    ).json<WeightSet>();
    const key = randomUUID();

    const activated = await command('activate', edited, key);

    expect(activated.statusCode, activated.body).toBe(200);
    const active = activated.json<WeightSet>();
    expect(active).toMatchObject({ status: 'active', rowVersion: 3 });
    const replay = await command('activate', edited, key);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(active);
    const sets = await world.run<{ id: string; status: string }>(
      `select id, status from progress_weight_set where id in ($1, $2)`,
      [first.id, second.id],
    );
    expect(new Map(sets.map((row) => [row.id, row.status]))).toEqual(
      new Map([
        [first.id, 'superseded'],
        [second.id, 'active'],
      ]),
    );
    const nanos = await world.run<{ code: string; nano: string }>(
      `select n.code, w.nano from progress_weight w join wbs_nodes n on n.id = w.wbs_node_id
        where w.weight_set_id = $1 and w.nano is not null order by n.code`,
      [second.id],
    );
    expect(nanos.map((row) => [row.code, row.nano])).toEqual([
      ['A1', '350000000'],
      ['A2', '350000000'],
      ['B', '300000000'],
    ]);
    const events = await world.run(
      `select aggregate_version from outbox_event
        where event_type = 'progress.weight_set_activated.v1' and aggregate_id = $1`,
      [second.id],
    );
    expect(events).toHaveLength(1);
    const audits = await world.run<{ action: string }>(
      `select action from audit_event where record_id = $1 order by seq`,
      [second.id],
    );
    expect(audits.map((row) => row.action)).toEqual([
      'progress.weight_set_create',
      'progress.weight_set_replace',
      'progress.weight_set_activate',
    ]);
  });

  it('keeps the weights in force as the start of a manual draft', async () => {
    const draft = await createDraft('manual');
    const rows = await world.run(
      `select weight_bp from progress_weight where weight_set_id = $1 and wbs_node_id = $2`,
      [draft.id, NODES.a],
    );
    expect(rows).toEqual([{ weight_bp: 7000 }]);
  });

  it('lists the sets newest first, page by page', async () => {
    const first = (await world.call('planner', 'GET', `${SETS}?limit=2`)).json<WeightSetPage>();
    const second = (
      await world.call('planner', 'GET', `${SETS}?limit=2&cursor=${String(first.page.nextCursor)}`)
    ).json<WeightSetPage>();
    const versions = [...first.data, ...second.data].map((set) => set.versionNo);
    expect(versions).toEqual([...versions].sort((a, b) => b - a));
    expect(new Set(versions).size).toBe(4);
  });
});

describe('what is refused', () => {
  it('an active set no longer changes', async () => {
    const draft = await createDraft();
    const active = (await command('activate', draft)).json<WeightSet>();

    const edit = await replace(active, { a: 5000, b: 5000 });
    expect(edit.json()).toMatchObject({ status: 422, code: 'PROGRESS_WEIGHT_SET_NOT_DRAFT' });
    const again = await command('normalise', active);
    expect(again.json()).toMatchObject({ status: 422, code: 'PROGRESS_WEIGHT_SET_NOT_DRAFT' });
  });

  it('a change needs the version it read', async () => {
    const draft = await createDraft();
    const stale = await replace({ ...draft, rowVersion: 7 }, { a: 5000, b: 5000 });
    expect(stale.json()).toMatchObject({ status: 409, code: 'STALE_VERSION' });
    const bare = await world.call('planner', 'POST', `${SETS}/${draft.id}/activate`);
    expect(bare.statusCode).toBe(428);
  });

  it('a node outside the tree, the root and a node listed twice', async () => {
    const draft = await createDraft();
    const send = (weights: object[]) =>
      world.call('planner', 'PUT', `${SETS}/${draft.id}/weights`, {
        ifMatch: 1,
        body: { weights },
      });
    for (const wbsNodeId of [randomUUID(), NODES.root]) {
      expect((await send([{ wbsNodeId, weightBp: 1 }])).json()).toMatchObject({
        status: 422,
        code: 'REFERENCE_INVALID',
      });
    }
    const twice = { wbsNodeId: NODES.a, weightBp: 1 };
    expect((await send([twice, twice])).statusCode).toBe(400);
  });

  const everyRoute = (id: string) =>
    [
      ['GET', SETS],
      ['GET', `${SETS}/${id}`],
      ['GET', `${SETS}/${id}/weights`],
      ['POST', SETS, { basis: 'equal' }],
      ['PUT', `${SETS}/${id}/weights`, { weights: [] }],
      ['POST', `${SETS}/${id}/normalise`],
      ['POST', `${SETS}/${id}/activate`],
    ] as const;

  it('refuses another contractor every route: the weights are the main contractor’s', async () => {
    const draft = await createDraft();
    for (const [method, path, body] of everyRoute(draft.id)) {
      const response = await world.call('otherPlanner', method, path, {
        ifMatch: 1,
        ...(body === undefined ? {} : { body }),
      });
      expect([403, 404], `${method} ${path}`).toContain(response.statusCode);
    }
  });

  it.each(['resident', 'developer'] as const)(
    'shows %s the sets in force, no draft, and lets them change nothing',
    async (who) => {
      const draft = await createDraft();
      const list = await world.call(who, 'GET', SETS);
      expect(list.statusCode, list.body).toBe(200);
      expect(list.json<WeightSetPage>().data.map((set) => set.status)).not.toContain('draft');
      expect((await world.call(who, 'GET', `${SETS}/${draft.id}`)).statusCode).toBe(404);
      expect((await world.call(who, 'GET', `${SETS}/${draft.id}/weights`)).statusCode).toBe(404);
      for (const [method, path, body] of everyRoute(draft.id)) {
        if (method === 'GET') continue;
        const response = await world.call(who, method, path, {
          ifMatch: 1,
          ...(body === undefined ? {} : { body }),
        });
        // 404, not 403: writing is judged by `wbs:view`, which these roles do not hold.
        expect(response.statusCode, `${method} ${path}`).toBe(404);
      }
      const rows = await world.run(`select 1 from progress_weight_set where created_by = $1`, [
        world.members[who].userId,
      ]);
      expect(rows).toEqual([]);
    },
  );

  it('answers 404 for a set the project does not have', async () => {
    for (const [method, path, body] of everyRoute(randomUUID())) {
      if (path === SETS) continue;
      const response = await world.call('planner', method, path, {
        ifMatch: 1,
        ...(body === undefined ? {} : { body }),
      });
      expect(response.statusCode, `${method} ${path}`).toBe(404);
    }
  });

  const mainContractor = (column: 'status' | 'party_type', value: string) =>
    world.run(`update participants set ${column} = $2 where id = $1`, [
      world.members.planner.participantId,
      value,
    ]);

  it('lets a suspended main contractor read and not write', async () => {
    await mainContractor('status', 'suspended');
    try {
      expect((await world.call('planner', 'GET', SETS)).statusCode).toBe(200);
      const write = await world.call('planner', 'POST', SETS, { body: { basis: 'equal' } });
      expect(write.statusCode, write.body).toBe(403);
    } finally {
      await mainContractor('status', 'active');
    }
  });

  it('says so when the project has no main contractor', async () => {
    await mainContractor('party_type', 'enabling_contractor');
    try {
      const response = await world.call('planner', 'GET', SETS);
      expect(response.json()).toMatchObject({ status: 422, code: 'PROGRESS_NO_MAIN_CONTRACTOR' });
    } finally {
      await mainContractor('party_type', 'main_contractor');
    }
  });
});
