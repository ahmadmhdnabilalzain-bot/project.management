/**
 * A tender whose two bids are in and whose opening has one step left: Gulf (rate 100) and Desert
 * (rate 250) submitted through their own sessions, and both openers stepped up.
 */
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { type Bidders, bidders, type Competitor } from './tender-bidders.js';
import { stepUp } from './tender-step-up.js';
import { type CastKey, tendersUrl, writeHeaders } from './tender-world.js';

const submit = async (world: Bidders, company: Competitor, rate: string) => {
  await company.acknowledge(world.tenderId);
  await company.save(world.tenderId, 0, {
    rate,
    method: `Method at ${rate}`,
    qualification: `Excluding hoarding ${rate}`,
  });
  const done = await company.submit(world.tenderId, 1);
  expect(done.statusCode, done.body).toBe(200);
};

export async function tenderReadyToOpen() {
  const world = await bidders();
  const url = (rest = '') => `${tendersUrl()}/${world.tenderId}/openings${rest}`;
  const post = (who: CastKey, to: string, body?: object) =>
    world.members[who].browser.request(
      'POST',
      to,
      writeHeaders({ 'idempotency-key': `"${randomUUID()}"` }),
      undefined,
      body,
    );
  await submit(world, world.gulf, '100');
  await submit(world, world.desert, '250');
  // A later draft never counts.
  const draft = await world.gulf.save(world.tenderId, 2, { rate: '999' });
  expect(draft.statusCode, draft.body).toBe(200);
  await world.alter(
    `update tenders set status = 'closed', bid_deadline = now() - interval '1 second',
            clarification_deadline = now() - interval '2 seconds'
      where id = $1`,
  );
  const started = await post('developer', url(), { envelopeKind: 'single' });
  expect(started.statusCode, started.body).toBe(200);
  const openingId = started.json<{ id: string }>().id;
  await stepUp(world, 'developer');
  await stepUp(world, 'consultant');
  const confirm = (who: CastKey) => post(who, url(`/${openingId}/confirmations`));
  return { world, openingId, url, post, confirm };
}
