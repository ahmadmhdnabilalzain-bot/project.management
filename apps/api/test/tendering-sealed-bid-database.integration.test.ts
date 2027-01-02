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
async function as(
  role: 'pm_app' | 'pm_bidder',
  partyOrgId: string,
  statement: string,
  /** What is changed first, in the same transaction, past the immutability triggers. */
  before?: string,
) {
  const client = await world.fixture.adminPool.connect();
  try {
    await client.query('begin');
    if (before !== undefined) {
      await client.query('set local session_replication_role = replica');
      await client.query(before.replaceAll(':tender', `'${world.tenderId}'`));
      await client.query('set local session_replication_role = origin');
    }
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

/** What each sealing function checks for itself, whatever the application checked before it. */
describe('the sealing functions', () => {
  /** A save that is right in everything but what the test changes. */
  async function save(given: { before?: string; issue?: number; bidId?: string } = {}) {
    const [bid] = await world.run<{ id: string; version: number; issue: number }>(
      `select b.id, max(e.version_no) as version,
              (select max(i.issue_no) from tender_issues i where i.tender_id = b.tender_id) as issue
         from bids b join bid_envelopes e on e.bid_id = b.id
        where b.bidder_org_id = $1 group by b.id`,
      [world.gulf.orgId],
    );
    const version = (bid?.version ?? 0) + 1;
    const issue = given.issue ?? bid?.issue ?? 0;
    const rows = await as(
      'pm_bidder',
      world.gulf.orgId,
      `select outcome from seal_bid('save_draft', '${given.bidId ?? bid?.id ?? ''}', ${String(version)},
         ${String(issue)}, 'a'::bytea, 'b'::bytea, 'c'::bytea, 'd'::bytea, 'k')`,
      given.before,
    );
    return rows.map((row) => row['outcome']);
  }

  const withdraw = async (before?: string) =>
    (await as('pm_bidder', world.gulf.orgId, 'select outcome from withdraw_bid()', before)).map(
      (row) => row['outcome'],
    );

  const CLOSED_TO_BIDS = {
    'a tender that is not issued': `update tenders set status = 'draft', issued_at = null where id = :tender`,
    'a subcontract': `update tenders set kind = 'subcontract', parent_contract_id = gen_random_uuid(),
      employer_participant_id = null where id = :tender`,
    'a declined invitation': `update tender_invitations set status = 'declined', responded_at = now()
      where tender_id = :tender`,
  };

  it('takes what is right, so the refusals below mean something', async () => {
    expect(await save()).toEqual(['sealed']);
    expect(await withdraw()).toEqual(['withdrawn']);
  });

  it.each(Object.entries(CLOSED_TO_BIDS))('save and withdraw nothing for %s', async (_n, state) => {
    expect(await save({ before: state })).toEqual([]);
    expect(await withdraw(state)).toEqual([]);
  });

  it('answer stale for an issue that is no longer the current one', async () => {
    // The tender has no seventh issue.
    expect(await save({ issue: 7 })).toEqual(['stale']);
  });

  it('answer stale for another bid id than the company’s own', async () => {
    expect(await save({ bidId: randomUUID() })).toEqual(['stale']);
  });
});
