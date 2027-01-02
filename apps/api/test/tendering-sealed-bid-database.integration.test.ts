import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import { bidders, type Bidders } from './support/tender-bidders.js';
import { PROJECT, TENANT } from './support/tender-world.js';

/**
 * The walls of a sealed bid in the database itself (design `tender.md` 4.5, 10.1): what the
 * application role and another bidder get when they ask PostgreSQL directly.
 */
let world: Bidders;

beforeAll(async () => {
  world = await bidders();
  await world.gulf.acknowledge(world.tenderId);
  await world.gulf.save(world.tenderId, 0, { rate: '100' });
  const submitted = await world.gulf.submit(world.tenderId, 1);
  expect(submitted.statusCode, submitted.body).toBe(200);
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

/** One transaction as a runtime role, with the settings a request of that company carries. */
async function as(role: 'pm_app' | 'pm_bidder', partyOrgId: string, statement: string) {
  const client = await world.fixture.adminPool.connect();
  try {
    await client.query('begin');
    const settings = {
      'app.tenant_id': TENANT,
      'app.project_id': PROJECT,
      'app.tender_id': world.tenderId,
      'app.party_org_id': partyOrgId,
    };
    for (const [name, value] of Object.entries(settings)) {
      await client.query('select set_config($1, $2, true)', [name, value]);
    }
    await client.query(`set local role ${role}`);
    return (await client.query(statement)).rows as Record<string, unknown>[];
  } finally {
    await client.query('rollback');
    client.release();
  }
}

const SEAL_CALL = `select * from seal_bid('submit', '${randomUUID()}', 1, 0, ''::bytea, ''::bytea,
  ''::bytea, ''::bytea, 'k')`;

describe('the application role', () => {
  it.each([
    'select id from bids',
    'select count(*) from bids',
    'select id from bid_envelopes',
    'select count(*) from bid_envelopes',
    `update bids set status = 'withdrawn'`,
    `update bid_envelopes set state = 'withdrawn'`,
    'delete from bid_envelopes',
    SEAL_CALL,
    'select * from withdraw_bid()',
  ])('is refused: %s', async (statement) => {
    await expect(as('pm_app', world.gulf.orgId, statement)).rejects.toThrow(/permission denied/);
  });
});

describe('a bidder', () => {
  it('reads its own bid and both envelopes', async () => {
    const { orgId } = world.gulf;

    expect(await as('pm_bidder', orgId, 'select status from bids')).toEqual([
      { status: 'submitted' },
    ]);
    expect(await as('pm_bidder', orgId, 'select id from bid_envelopes')).toHaveLength(4);
  });

  it.each(['select serial_no from bids', 'select * from bids'])(
    'never reads the order its bid came in: %s',
    async (statement) => {
      await expect(as('pm_bidder', world.gulf.orgId, statement)).rejects.toThrow(
        /permission denied/,
      );
    },
  );

  it('reads nothing of another company’s', async () => {
    const { orgId } = world.desert;

    expect(await as('pm_bidder', orgId, 'select id, status from bids')).toEqual([]);
    expect(await as('pm_bidder', orgId, 'select * from bid_envelopes')).toEqual([]);
  });

  it.each([
    `update bids set status = 'draft'`,
    `update bid_envelopes set state = 'draft'`,
    'delete from bids',
    'delete from bid_envelopes',
  ])('writes nothing itself: %s', async (statement) => {
    await expect(as('pm_bidder', world.gulf.orgId, statement)).rejects.toThrow(/permission denied/);
  });
});
