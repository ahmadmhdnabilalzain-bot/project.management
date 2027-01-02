/** The closing of a tender at its deadline (design tender.md 4.6 step 1, 5.1, AC-22). */
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closingRun,
  type ListDueTenders,
  listDueTendersAs,
} from '../src/modules/tendering/closing/closing.job.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { closeAuthApps } from './support/auth-session-harness.js';
import { recordingLogger } from './events/support.js';
import { waitForLockWait } from './support/lock-wait.js';
import { type Bidders, bidders } from './support/tender-bidders.js';
import { issuedTender } from './support/tender-package.js';
import { PROJECT, TENANT, tendersUrl } from './support/tender-world.js';

let world: Bidders;
let timer: pg.Pool;

beforeAll(async () => {
  world = await bidders();
  const url = new URL(world.fixture.adminPool.options.connectionString ?? '');
  timer = new pg.Pool({
    host: url.hostname,
    port: Number(url.port),
    database: url.pathname.slice(1),
    user: 'pm_timer',
    password: 'pm_timer_dev',
    max: 2,
  });
});

afterAll(async () => {
  await timer.end();
  await closeAuthApps();
  await world.stop();
});

const tick = (listDue: ListDueTenders = listDueTendersAs(timer)) =>
  closingRun({
    database: world.database,
    listDue,
    audit: new AuditWriter(),
    logger: recordingLogger(),
  })({ signal: new AbortController().signal, state: {} as never });

const closeAsApplication = async (tenderId: string) =>
  world.database.withScope({ tenantId: TENANT, projectId: PROJECT }, async (tx) => {
    const { rows } = await tx.execute<{ lapsed: number | null }>(
      sql`select close_due_tender(${tenderId}::uuid) as lapsed`,
    );
    return rows[0]?.lapsed ?? null;
  });

const due =
  (tenderId: string): ListDueTenders =>
  () =>
    Promise.resolve([{ id: tenderId, tenant_id: TENANT, project_id: PROJECT }]);

/** Changes a tender behind the back of its immutability triggers. */
const alter = async (tenderId: string, set: string) => {
  const client = await world.fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(`update tenders set ${set} where id = $1`, [tenderId]);
    await client.query('commit');
  } finally {
    client.release();
  }
};

const PAST = `clarification_deadline = null, bid_deadline = now() - interval '1 minute'`;

const audits = async (tenderId: string) => {
  const rows = await world.run(
    `select 1 from audit_event where action = 'tender.closed' and record_id = $1`,
    [tenderId],
  );
  return rows.length;
};

/** Another issued tender, its one company unanswered. */
const anotherTender = () => issuedTender(world).issued([world.gulf.orgId]);

const status = async () => {
  const [row] = await world.run<{ status: string }>(`select status from tenders where id = $1`, [
    world.tenderId,
  ]);
  return row?.status;
};

const invitationStatuses = async () => {
  const rows = await world.run<{ bidder_org_id: string; status: string }>(
    `select bidder_org_id, status from tender_invitations where tender_id = $1`,
    [world.tenderId],
  );
  return Object.fromEntries(rows.map((row) => [row.bidder_org_id, row.status]));
};

describe('a tender before its deadline', () => {
  it('stays issued', async () => {
    await world.gulf.acknowledge(world.tenderId);

    const summary = await tick();

    expect(summary).toMatchObject({ closed: 0, failed: 0 });
    expect(await status()).toBe('issued');
  });

  it('cannot be closed by the application, whatever it asks', async () => {
    expect(await closeAsApplication(world.tenderId)).toBeNull();
    expect(await status()).toBe('issued');
  });

  it('is refused by the trigger too, were the closing function to ask early', async () => {
    const client = await world.fixture.adminPool.connect();
    try {
      await client.query('begin');
      await client.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.tender_id', $2, true)`,
        [TENANT, world.tenderId],
      );
      await client.query('set local role pm_seal');
      await expect(
        client.query(`update tenders set status = 'closed' where id = $1`, [world.tenderId]),
      ).rejects.toMatchObject({ code: '23514' });
    } finally {
      await client.query('rollback');
      client.release();
    }
  });
});

describe('what the closing does not do', () => {
  it('closes no draft, however late', async () => {
    const id = await issuedTender(world).drafted([world.gulf.orgId]);
    await alter(id, PAST);

    expect(await closeAsApplication(id)).toBeNull();
    expect(await tick(due(id))).toMatchObject({ examined: 1, closed: 0, failed: 0 });
    expect(await audits(id)).toBe(0);
  });

  it('waits for whoever holds the tender, then decides by what they left', async () => {
    const id = await anotherTender();
    await alter(id, PAST);
    const holder = await world.fixture.adminPool.connect();
    try {
      await holder.query('begin');
      await holder.query('set local session_replication_role = replica');
      await holder.query(
        `update tenders set bid_deadline = now() + interval '1 day' where id = $1`,
        [id],
      );
      const run = tick(due(id));
      await waitForLockWait(world.fixture.adminPool, run);
      await holder.query('commit');

      expect(await run).toMatchObject({ closed: 0, failed: 0 });
    } finally {
      holder.release();
    }
    expect(await audits(id)).toBe(0);
  });

  it('closes once when two runs meet, with one audit row', async () => {
    const id = await anotherTender();
    await alter(id, PAST);

    const runs = await Promise.all([tick(due(id)), tick(due(id))]);

    expect(runs.map((run) => run['closed']).sort()).toEqual([0, 1]);
    expect(await closeAsApplication(id)).toBeNull();
    expect(await audits(id)).toBe(1);
  });

  it('leaves the invitations of a subcontract, whose bid may be entered later', async () => {
    const id = await anotherTender();
    await alter(
      id,
      `${PAST}, kind = 'subcontract', employer_participant_id = null, ref = null,
       parent_contract_id = gen_random_uuid()`,
    );

    await tick(due(id));

    const rows = await world.run(`select status from tender_invitations where tender_id = $1`, [
      id,
    ]);
    expect(rows).toEqual([{ status: 'invited' }]);
    expect(await audits(id)).toBe(1);
  });

  it('goes on to the next tender when one cannot be closed', async () => {
    const id = await anotherTender();
    await alter(id, PAST);

    const summary = await tick(() =>
      Promise.resolve([
        { id: 'not-an-id', tenant_id: TENANT, project_id: PROJECT },
        { id, tenant_id: TENANT, project_id: PROJECT },
      ]),
    );

    expect(summary).toMatchObject({ examined: 2, closed: 1, failed: 1 });
  });
});

describe('a tender whose deadline has passed', () => {
  beforeAll(async () => {
    await world.alter(
      `update tenders set clarification_deadline = null, bid_deadline = now() - interval '1 minute'
        where id = $1`,
    );
  });

  it('is closed once, its unanswered invitations lapsed, and audited', async () => {
    expect(await tick()).toMatchObject({ closed: 1, failed: 0 });
    expect(await tick()).toMatchObject({ examined: 0, closed: 0 });

    expect(await status()).toBe('closed');
    expect(await invitationStatuses()).toEqual({
      [world.gulf.orgId]: 'acknowledged',
      [world.desert.orgId]: 'lapsed',
    });
    const audited = await world.run(
      `select actor_type from audit_event where action = 'tender.closed' and record_id = $1`,
      [world.tenderId],
    );
    expect(audited).toEqual([{ actor_type: 'system' }]);
  });

  it('still shows the tender to a company that had acknowledged it', async () => {
    const response = await world.gulf.browser.request(
      'GET',
      `${tendersUrl()}/${world.tenderId}/bidding`,
    );

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ invitation: { status: 'acknowledged' } });
  });

  it('tells a company that bids late that the deadline has passed', async () => {
    const response = await world.gulf.save(world.tenderId, 0, { rate: '100' });

    expect(response.json()).toMatchObject({ code: 'BID_DEADLINE_PASSED' });
  });

  it('shows a company whose invitation lapsed nothing of the tender', async () => {
    const response = await world.desert.read(world.tenderId);

    expect(response.statusCode, response.body).toBe(404);
  });

  it.each([
    ['saving', () => world.desert.save(world.tenderId, 0, { rate: '100' })],
    ['submitting', () => world.desert.submit(world.tenderId, 1)],
    ['withdrawing', () => world.desert.withdraw(world.tenderId)],
    [
      'acknowledging',
      () =>
        world.desert.browser.csrf(
          'POST',
          `${tendersUrl()}/${world.tenderId}/invitation/acknowledge`,
        ),
    ],
  ])('tells a company that never answered, on %s, that the deadline has passed', async (_, ask) => {
    const response = await ask();

    expect(response.json()).toMatchObject({ code: 'BID_DEADLINE_PASSED' });
  });

  it('tells a company that is not invited nothing', async () => {
    const response = await world.uninvited.save(world.tenderId, 0, { rate: '100' });

    expect(response.statusCode, response.body).toBe(404);
  });

  it('takes no bid even when the clock is put right and the deadline lies ahead again', async () => {
    await world.alter(`update tenders set bid_deadline = now() + interval '1 day' where id = $1`);

    const saving = await world.gulf.save(world.tenderId, 0, { rate: '100' });
    const withdrawing = await world.gulf.withdraw(world.tenderId);

    expect(saving.json()).toMatchObject({ code: 'BID_DEADLINE_PASSED' });
    expect(withdrawing.json()).toMatchObject({ code: 'BID_DEADLINE_PASSED' });
    expect(await status()).toBe('closed');
  });
});
