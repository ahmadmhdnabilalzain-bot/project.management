/**
 * The directory of the responsibility matrix (M05-4b) through real sessions: what each company is
 * told, which is never more than the rows it may read and, for an editor, what it may choose.
 */
import { randomUUID } from 'node:crypto';
import { type ResponsibilityDirectory, responsibilityDirectorySchema } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CastKey,
  NODES,
  OTHER_PROJECT,
  type PlanWorld,
  PROJECT,
  startPlanWorld,
  TENANT,
} from './support/plan-world.js';
import { Browser } from './support/auth-session-harness.js';
import { seatsOn } from './support/seats.js';

const TRADE = { used: randomUUID(), second: randomUUID(), unused: randomUUID() };
const ZONE = { tower: randomUUID(), level: randomUUID(), other: randomUUID() };

let world: PlanWorld;

beforeAll(async () => {
  world = await startPlanWorld();
  const author = world.members.planner.userId;
  for (const [id, code] of [
    [TRADE.used, 'concrete'],
    [TRADE.second, 'paint'],
    [TRADE.unused, 'stone'],
  ]) {
    await world.run(
      `insert into trade (id, tenant_id, code, name_en, name_ar, status)
       values ($1, $2, $3, $3, $3, 'active')`,
      [id, TENANT, code],
    );
  }
  for (const [id, parentId, code, path, depth] of [
    [ZONE.tower, null, 'T', '/T', 0],
    [ZONE.level, ZONE.tower, 'L3', '/T/L3', 1],
    [ZONE.other, null, 'P', '/P', 0],
  ] as const) {
    await world.run(
      `insert into location_nodes
         (id, tenant_id, project_id, parent_id, node_type, code, name_en, path, depth,
          created_by, updated_by)
       values ($1, $2, $3, $4, 'zone', $5, $5, $6, $7, $8, $8)`,
      [id, TENANT, PROJECT, parentId, code, path, depth, author],
    );
  }
  // The other contractor answers for concrete on level 3, the main contractor for paint.
  for (const body of [
    {
      kind: 'blocker_holder',
      tradeId: TRADE.used,
      lbsNodeId: ZONE.level,
      responsibleParticipantId: world.members.otherPlanner.participantId,
    },
    {
      kind: 'blocker_holder',
      tradeId: TRADE.second,
      responsibleParticipantId: world.members.planner.participantId,
    },
  ]) {
    const created = await world.call('planner', 'POST', 'responsibility-rows', { body });
    expect(created.statusCode, created.body).toBe(201);
  }
}, 120_000);

afterAll(async () => {
  await world.stop();
});

async function directory(who: CastKey): Promise<ResponsibilityDirectory> {
  const response = await world.call(who, 'GET', 'responsibility-rows/directory');
  expect(response.statusCode, response.body).toBe(200);
  return responsibilityDirectorySchema.strict().parse(response.json());
}

const ids = (list: readonly { readonly id: string }[]) => list.map((one) => one.id).sort();
const named = (found: ResponsibilityDirectory) =>
  found.companies.map((one) => one.participantId).sort();

describe('GET responsibility-rows/directory', () => {
  it.each(['planner', 'consultantLead'] as const)(
    'gives %s, who keeps the matrix, everything that can be chosen',
    async (who) => {
      const found = await directory(who);

      expect(found.me).toMatchObject({ oversees: true, mayEdit: true });
      expect(found.companies.every((one) => one.canBeNamed)).toBe(true);
      expect(named(found)).toEqual(
        Object.values(world.members)
          .map((one) => one.participantId)
          .sort(),
      );
      expect(ids(found.trades)).toEqual(Object.values(TRADE).sort());
      expect(ids(found.packages)).toEqual([NODES.a, NODES.b].sort());
      expect(ids(found.locations)).toEqual(Object.values(ZONE).sort());
    },
  );

  it.each(['developer', 'resident'] as const)(
    'gives %s, who reads every row, only the names on the rows',
    async (who) => {
      const found = await directory(who);

      expect(found.me).toMatchObject({ oversees: true, mayEdit: false });
      const { planner, otherPlanner } = world.members;
      expect(named(found)).toEqual([planner.participantId, otherPlanner.participantId].sort());
      expect(found.companies.map((one) => one.canBeNamed)).toEqual([false, false]);
      expect(ids(found.trades)).toEqual([TRADE.used, TRADE.second].sort());
      expect(found.packages).toEqual([]);
      // The place of the row and what it stands in, so that its name can be written out.
      expect(ids(found.locations)).toEqual([ZONE.tower, ZONE.level].sort());
    },
  );

  it('gives the named company its own rows and nothing of the rest of the project', async () => {
    const found = await directory('otherPlanner');

    expect(found.me).toMatchObject({ oversees: false, mayEdit: false });
    expect(named(found)).toEqual([world.members.otherPlanner.participantId]);
    expect(ids(found.trades)).toEqual([TRADE.used]);
    expect(found.packages).toEqual([]);
    expect(ids(found.locations)).toEqual([ZONE.tower, ZONE.level].sort());
  });

  it('gives nothing to somebody who is not signed in', async () => {
    const response = await world.app.app.inject({
      method: 'GET',
      url: `/api/v1/projects/${PROJECT}/responsibility-rows/directory`,
    });

    expect(response.statusCode).toBe(401);
  });
});

describe('what does not belong to this project, or no longer acts on it', () => {
  let outsider: Browser;
  let outsiderParticipant: string;
  let gone: string;

  beforeAll(async () => {
    const people = seatsOn((text, values) => world.run(text, values), TENANT);
    const elsewhere = await people.seat(OTHER_PROJECT);
    outsiderParticipant = elsewhere.participantId;
    outsider = new Browser(world.app);
    await outsider.signIn(elsewhere.subject);
    gone = (await people.seat(PROJECT)).participantId;
    await world.run(`update participants set status = 'suspended' where id = $1`, [gone]);
  });

  it('answers a member of another project as if the project did not exist', async () => {
    const response = await outsider.request(
      'GET',
      `/api/v1/projects/${PROJECT}/responsibility-rows/directory`,
    );

    expect(response.statusCode, response.body).toBe(404);
  });

  it('offers an editor no company of another project and none that is not active', async () => {
    const offered = named(await directory('planner'));

    expect(offered).toContain(world.members.planner.participantId);
    expect(offered).not.toContain(outsiderParticipant);
    expect(offered).not.toContain(gone);
  });

  it('still names an inactive company that is on a row, and lets nobody choose it', async () => {
    const { participantId } = world.members.otherPlanner;
    const setStatus = (status: string) =>
      world.run(`update participants set status = $2 where id = $1`, [participantId, status]);
    await setStatus('suspended');
    try {
      const found = await directory('planner');

      expect(found.companies.find((one) => one.participantId === participantId)).toMatchObject({
        canBeNamed: false,
      });
    } finally {
      await setStatus('active');
    }
  });
});
