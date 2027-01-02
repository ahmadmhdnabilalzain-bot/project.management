/** Starting and confirming an opening, through real sessions (design tender.md 4.6, AC-11). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import { type Bidders, bidders } from './support/tender-bidders.js';
import {
  type CastKey,
  draft,
  type Member,
  subcontract,
  tendersUrl,
  writeHeaders,
} from './support/tender-world.js';

let world: Bidders;

beforeAll(async () => {
  world = await bidders();
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const url = (rest = '') => `${tendersUrl()}/${world.tenderId}/openings${rest}`;
const post = (who: Member, to: string, body?: object) =>
  who.browser.request(
    'POST',
    to,
    writeHeaders({ 'idempotency-key': `"${randomUUID()}"` }),
    undefined,
    body,
  );
const start = (who: CastKey, envelopeKind = 'single') =>
  post(world.members[who], url(), { envelopeKind });
const confirm = (who: CastKey, openingId: string) =>
  post(world.members[who], url(`/${openingId}/confirmations`));

/** Follows the step-up redirect through the fake provider, as the browser would. */
async function stepUp(who: CastKey): Promise<void> {
  const { browser, subject } = world.members[who];
  const begun = await browser.request('GET', '/api/auth/step-up?acr=pm-mfa&return_to=/');
  expect(begun.statusCode, begun.body).toBe(302);
  const target = new URL(String(begun.headers.location));
  const code = world.app.idp.issueCode({
    sub: subject,
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
    acr: 'pm-mfa',
  });
  const back = await browser.request(
    'GET',
    `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
  );
  expect(back.statusCode, back.body).toBe(302);
}

const closeTender = async () => {
  const client = await world.fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(`update tenders set status = 'closed' where id = $1`, [world.tenderId]);
    await client.query('commit');
  } finally {
    client.release();
  }
};

describe('starting an opening', () => {
  it('is refused before the tender has closed', async () => {
    const early = await start('developer');

    expect(early.statusCode, early.body).toBe(422);
    expect(early.json()).toMatchObject({ code: 'OPENING_TOO_EARLY' });
  });

  it('refuses a kind of envelope the tender does not have', async () => {
    await closeTender();

    expect((await start('developer', 'commercial')).statusCode).toBe(400);
  });

  it('is done by the tender team, once, and hidden from every other company', async () => {
    const first = await start('developer');
    const again = await start('consultant');

    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toMatchObject({
      envelopeKind: 'single',
      status: 'awaiting',
      quorumRequired: 2,
      confirmations: [],
    });
    expect(again.json<{ id: string }>().id).toBe(first.json<{ id: string }>().id);
    expect((await start('runner')).statusCode).toBe(404);
    expect((await start('otherContractor')).statusCode).toBe(404);
  });
});

describe('confirming an opening', () => {
  const openingId = async () => (await start('developer')).json<{ id: string }>().id;
  const confirmations = async (id: string) =>
    (await world.members.developer.browser.request('GET', url(`/${id}`))).json<{
      confirmations: unknown[];
    }>().confirmations.length;

  it('asks for a fresh second factor, and records nothing without it', async () => {
    const id = await openingId();

    const refused = await confirm('developer', id);

    expect(refused.statusCode, refused.body).toBe(401);
    expect(refused.json()).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    expect(await confirmations(id)).toBe(0);
  });

  it('counts each person once, and opens nothing', async () => {
    const id = await openingId();
    await stepUp('developer');
    await stepUp('consultant');

    expect((await confirm('developer', id)).statusCode).toBe(200);
    expect((await confirm('developer', id)).statusCode).toBe(200);
    const both = await confirm('consultant', id);

    expect(both.statusCode, both.body).toBe(200);
    expect(both.json()).toMatchObject({
      status: 'awaiting',
      confirmations: [{ role: 'employer' }, { role: 'runner' }],
    });
    const audits = await world.run(
      `select 1 from audit_event where action = 'tender.opening_confirmed' and record_id = $1`,
      [id],
    );
    expect(audits).toHaveLength(2);
  });

  // The one role that reads a tender and may not open it: nobody enters subcontract bids yet.
  it('refuses a member of the tender whose role may not open bids', async () => {
    const own = await draft(world.members.runner, subcontract(world.members.runner));
    expect(own.statusCode, own.body).toBe(201);
    const openings = `${tendersUrl()}/${own.json<{ id: string }>().id}/openings`;

    const begun = await post(world.members.runner, openings, { envelopeKind: 'single' });
    const confirmed = await post(world.members.runner, `${openings}/${randomUUID()}/confirmations`);
    const read = await world.members.runner.browser.request('GET', `${openings}/${randomUUID()}`);

    expect([begun.statusCode, confirmed.statusCode, read.statusCode]).toEqual([403, 403, 403]);
  });

  it('answers a company that is not on the tender as if there were no opening', async () => {
    const id = await openingId();

    expect((await confirm('runner', id)).statusCode).toBe(404);
  });
});
