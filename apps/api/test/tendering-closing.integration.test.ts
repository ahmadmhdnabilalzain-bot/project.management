/** The closing of a tender at its deadline (design tender.md 4.6 step 1, 5.1, AC-22). */
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closingRun, listDueTendersAs } from '../src/modules/tendering/closing/closing.job.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { closeAuthApps } from './support/auth-session-harness.js';
import { recordingLogger } from './events/support.js';
import { type Bidders, bidders } from './support/tender-bidders.js';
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

const tick = () =>
  closingRun({
    database: world.database,
    listDue: listDueTendersAs(timer),
    audit: new AuditWriter(),
    logger: recordingLogger(),
  })({ signal: new AbortController().signal, state: {} as never });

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
    const closed = await world.database.withScope(
      { tenantId: TENANT, projectId: PROJECT },
      async (tx) => tx.execute(sql`select close_due_tender(${world.tenderId}::uuid) as lapsed`),
    );

    expect(closed.rows).toEqual([{ lapsed: null }]);
    expect(await status()).toBe('issued');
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

  it('answers a company whose invitation lapsed as one that is not invited', async () => {
    const response = await world.desert.read(world.tenderId);

    expect(response.statusCode, response.body).toBe(404);
  });
});
