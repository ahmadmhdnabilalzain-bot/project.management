import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { describeBlockers } from '../src/modules/blockers/blocker.describe.js';
import { blockingPeople } from '../src/modules/blockers/blocker.recipients.js';
import { recordingLogger } from './events/support.js';
import {
  type BlockerFixture,
  type Company,
  provisionBlockerFixture,
} from './support/blocker-fixture.js';
import { seatPerson, type SeatRole } from './support/blocker-people.js';
import { createNode, ctxA, PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';

/** Every guard on who hears of a blocker and who is shown one, each on its own. */
let f: BlockerFixture;
let main: Company;

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
});

afterAll(async () => {
  await f.db.postgres.stop();
});

async function raise(blocking: Company, overrides: Record<string, unknown> = {}, by = main) {
  const input = f.raiseInput(main, blocking, overrides);
  const { blockerId } = await f.as(by, (tx, viewer) => f.service.raise(tx, viewer, input));
  return blockerId;
}

/** The resolver as the delivery runs it: bound to the event's tenant and project. */
async function recipients(
  blockerId: string,
  blocking: Company,
  proxy: Company | null = null,
  resolve = blockingPeople(recordingLogger()),
) {
  const event = {
    envelope: { tenantId: TENANT_A, projectId: PROJECT_A1 },
    payload: {
      blocker_id: blockerId,
      blocking_org_id: blocking.orgId,
      blocked_org_id: main.orgId,
      proxy_org_id: proxy?.orgId ?? null,
    },
  };
  const rows = await f.db.postgres.adminPool.query<{ payload: object }>(
    `select payload from outbox_event
     where aggregate_id = $1 and event_type = 'blocker.raised.v1'`,
    [blockerId],
  );
  const payload = rows.rows[0]?.payload ?? event.payload;
  const told = await f.db.database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1 }, (tx) =>
    resolve({
      tx,
      event: { envelope: event.envelope, payload } as never,
    }),
  );
  return told.map((recipient) => recipient.userId).sort();
}

/** May read every blocker, and may act only within `conditions`. */
const actsWithin = (conditions: object): readonly SeatRole[] => [
  { roleKey: 'quantity_surveyor' },
  { roleKey: 'project_manager', conditions },
];

describe('who hears, guard by guard', () => {
  it('leaves out a role limited to another discipline or another place', async () => {
    const blocking = await f.company('enabling_contractor');
    const here = await seatPerson(f, blocking, actsWithin({ disciplines: ['MEP'] }));
    await seatPerson(f, blocking, actsWithin({ disciplines: ['CIVIL'] }));
    const atTower = await seatPerson(f, blocking, actsWithin({ locations: [f.towerA] }));
    await seatPerson(f, blocking, actsWithin({ locations: [f.towerB] }));

    const blockerId = await raise(blocking, { discipline: 'MEP' });

    expect(await recipients(blockerId, blocking)).toEqual([here, atTower].sort());
  });

  it('tells a holder whose role may take it on without editing it', async () => {
    const blocking = await f.company('developer');
    const representative = await seatPerson(f, blocking, [{ roleKey: 'developer_representative' }]);

    const blockerId = await raise(blocking);

    expect(await recipients(blockerId, blocking)).toEqual([representative]);
  });

  it('tells a discipline-limited holder about a blocker that names no discipline', async () => {
    const blocking = await f.company('lead_consultant');
    const manager = await seatPerson(f, blocking, [
      { roleKey: 'lead_consultant_design_manager', conditions: { disciplines: ['ARCH'] } },
    ]);

    const blockerId = await raise(blocking);

    expect(await recipients(blockerId, blocking)).toEqual([manager]);
  });

  it('still tells a place-limited role about a blocker on a removed location', async () => {
    const blocking = await f.company('enabling_contractor');
    const atTower = await seatPerson(f, blocking, actsWithin({ locations: [f.towerA] }));
    const building = await createNode(f.db.locations, ctxA, PROJECT_A1, f.towerA, 'building', 'B8');
    const blockerId = await raise(blocking, { locationId: building.id });

    await f.db.adminExec(`update location_nodes set deleted_at = now() where id = $1`, [
      building.id,
    ]);

    expect(await recipients(blockerId, blocking)).toEqual([atTower]);
  });

  it('reports a role it cannot apply for every person and on every read', async () => {
    const blocking = await f.company('enabling_contractor');
    const unusable = actsWithin({ somethingUnknown: true });
    const people = [
      await seatPerson(f, blocking, unusable),
      await seatPerson(f, blocking, unusable),
    ];
    const blockerId = await raise(blocking);
    const warn = vi.fn();
    const resolve = blockingPeople({ warn });
    const read = () => recipients(blockerId, blocking, null, resolve);

    await read();
    await read();

    const reported = warn.mock.calls.map(([fields]) => (fields as { userId: string }).userId);
    expect(reported.sort()).toEqual([...people, ...people].sort());
  });

  it('leaves out the seats of a suspended company', async () => {
    const blocking = await f.company('enabling_contractor');
    const lead = await seatPerson(f, blocking, [{ roleKey: 'project_manager' }]);
    const blockerId = await raise(blocking);
    expect(await recipients(blockerId, blocking)).toEqual([lead]);

    await f.db.adminExec(
      `update participants set status = 'suspended' where organisation_id = $1`,
      [blocking.orgId],
    );

    expect(await recipients(blockerId, blocking)).toEqual([]);
  });

  it.each(['resolved', 'closed', 'cancelled'])('tells nobody once it is %s', async (status) => {
    const blocking = await f.company('enabling_contractor');
    await seatPerson(f, blocking, [{ roleKey: 'project_manager' }]);
    const blockerId = await raise(blocking);

    await f.db.adminExec(`update blockers set status = $2 where id = $1`, [blockerId, status]);

    expect(await recipients(blockerId, blocking)).toEqual([]);
  });

  it('does not tell the person who raised it, also when they act as the proxy', async () => {
    const supplier = await f.company('supplier');
    const raiser = await seatPerson(f, main, [{ roleKey: 'project_manager' }], {
      userId: main.userId,
    });
    const colleague = await seatPerson(f, main, [{ roleKey: 'project_manager' }]);

    const blockerId = await raise(supplier);
    const told = await recipients(blockerId, supplier, main);

    expect(told).toContain(colleague);
    expect(told).not.toContain(raiser);
  });
});

describe('what a reader is shown, guard by guard', () => {
  const describeFor = (userId: string, company: Company, ids: readonly string[]) =>
    describeBlockers(f.db.database, recordingLogger())(
      { tenantId: TENANT_A, userId, organisationId: company.orgId, locale: 'en' },
      ids.map((id) => ({ type: 'blocker', id, projectId: PROJECT_A1 })),
    );

  it('keeps to the seat of the company the notification was for', async () => {
    const blocking = await f.company('enabling_contractor');
    const bystander = await f.company('commissioning_agent');
    const lead = await seatPerson(f, blocking, [{ roleKey: 'project_manager' }]);
    const blockerId = await raise(blocking);

    expect((await describeFor(lead, blocking, [blockerId])).size).toBe(1);
    expect((await describeFor(lead, bystander, [blockerId])).size).toBe(0);
  });

  it('runs no more queries for a reader with many projects', async () => {
    const blocking = await f.company('enabling_contractor');
    const lead = await seatPerson(f, blocking, [{ roleKey: 'project_manager' }]);
    const blockerId = await raise(blocking);
    const queries = async () => {
      const spy = vi.spyOn(pg.Client.prototype, 'query');
      expect((await describeFor(lead, blocking, [blockerId])).size).toBe(1);
      const count = spy.mock.calls.length;
      spy.mockRestore();
      return count;
    };
    const withOneProject = await queries();

    for (let n = 0; n < 5; n += 1) {
      const projectId = randomUUID();
      await f.db.adminExec(
        `insert into projects
         select (jsonb_populate_record(null::projects,
           to_jsonb(p) || jsonb_build_object(
             'id', $1::uuid, 'code', $2::text, 'stage', 'appointment'))).*
         from projects p where p.id = $3`,
        [projectId, `QQ${String(n)}`, PROJECT_A1],
      );
      await f.db.adminExec(
        `insert into participants (tenant_id, project_id, organisation_id, party_type, status, access_mode)
         values ($1, $2, $3, 'enabling_contractor', 'active', 'user')`,
        [TENANT_A, projectId, blocking.orgId],
      );
      await seatPerson(f, blocking, [{ roleKey: 'project_manager' }], { userId: lead, projectId });
    }

    expect(withOneProject).toBeGreaterThan(0);
    expect(await queries()).toBe(withOneProject);
  });
});
