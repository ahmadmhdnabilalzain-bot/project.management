/** Starting and confirming an opening, through real sessions (design tender.md 4.6, AC-11). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import { type Bidders, bidders } from './support/tender-bidders.js';
import { stepUp } from './support/tender-step-up.js';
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

// As the closing job leaves it: closed, and past its deadline.
const closeTender = () =>
  world.alter(
    `update tenders set status = 'closed', bid_deadline = now() - interval '1 second',
            clarification_deadline = now() - interval '2 seconds'
      where id = $1`,
  );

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

  it('counts each person once', async () => {
    const id = await openingId();
    await stepUp(world, 'developer');

    const first = await confirm('developer', id);
    expect(first.statusCode, first.body).toBe(200);
    const again = await confirm('developer', id);

    expect(again.json()).toMatchObject({
      status: 'awaiting',
      confirmations: [{ role: 'employer' }],
    });
    const audits = await world.run(
      `select 1 from audit_event where action = 'tender.opening_confirmed' and record_id = $1`,
      [id],
    );
    expect(audits).toHaveLength(1);
  });

  it('answers a company that is not on the tender as if there were no opening', async () => {
    const id = await openingId();

    expect((await confirm('runner', id)).statusCode).toBe(404);
  });

  // No company submitted on this tender.
  it('asks for a reason before opening fewer bids than the tender wants', async () => {
    const id = await openingId();
    await stepUp(world, 'consultant');

    const refused = await confirm('consultant', id);

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'OPENING_QUORUM_NOT_MET' });
    expect(await confirmations(id)).toBe(1);

    const reasoned = await post(world.members.developer, url(), {
      envelopeKind: 'single',
      reason: 'No company submitted a bid.',
    });
    expect(reasoned.statusCode, reasoned.body).toBe(200);
    const recorded = await world.run(
      `select 1 from audit_event
        where action = 'tender.opening_reason_recorded' and record_id = $1`,
      [id],
    );
    expect(recorded).toHaveLength(1);
    const opened = await confirm('consultant', id);
    expect(opened.json(), opened.body).toMatchObject({
      status: 'opened',
      confirmations: [{ role: 'employer' }, { role: 'runner' }],
    });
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
});
