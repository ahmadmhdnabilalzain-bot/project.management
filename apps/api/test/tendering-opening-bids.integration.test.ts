/**
 * The opening of the bids themselves (design tender.md 4.6 step 4), with two companies that
 * submitted through their own sessions and two people who open through theirs.
 */
import { randomUUID } from 'node:crypto';
import type { ComparisonResponse } from '../src/modules/tendering/comparison/comparison.contract.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeAuthApps } from './support/auth-session-harness.js';
import { type Bidders, bidders, type Competitor } from './support/tender-bidders.js';
import { stepUp } from './support/tender-step-up.js';
import { type CastKey, PROJECT, TENANT, tendersUrl, writeHeaders } from './support/tender-world.js';

const OPENED = [
  'bid_technical_answers',
  'bid_boq_lines',
  'bid_qualifications',
  'tender_opening_entries',
  'tender_opening_entries_commercial',
] as const;

let world: Bidders;
let openingId: string;

const url = (rest = '') => `${tendersUrl()}/${world.tenderId}/openings${rest}`;
const post = (who: CastKey, to: string, body?: object) =>
  world.members[who].browser.request(
    'POST',
    to,
    writeHeaders({ 'idempotency-key': `"${randomUUID()}"` }),
    undefined,
    body,
  );
const confirm = (who: CastKey) => post(who, url(`/${openingId}/confirmations`));

const count = async (table: string) => {
  const [row] = await world.run<{ n: number }>(`select count(*)::int as n from ${table}`);
  return row?.n;
};

const submit = async (company: Competitor, rate: string) => {
  await company.acknowledge(world.tenderId);
  await company.save(world.tenderId, 0, {
    rate,
    method: `Method at ${rate}`,
    qualification: `Excluding hoarding ${rate}`,
  });
  const done = await company.submit(world.tenderId, 1);
  expect(done.statusCode, done.body).toBe(200);
};

beforeAll(async () => {
  world = await bidders();
  await submit(world.gulf, '100');
  await submit(world.desert, '250');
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
  openingId = started.json<{ id: string }>().id;
  await stepUp(world, 'developer');
  await stepUp(world, 'consultant');
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

describe('before the quorum', () => {
  it('writes nothing of any bid', async () => {
    const first = await confirm('developer');

    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toMatchObject({ status: 'awaiting' });
    for (const table of OPENED) expect(await count(table), table).toBe(0);
    expect(await count('audit_release')).toBe(0);
  });
});

describe('the confirmation that completes the quorum', () => {
  it('opens the version that counts of each bid, in the order of receipt', async () => {
    const second = await confirm('consultant');

    expect(second.statusCode, second.body).toBe(200);
    expect(second.json()).toMatchObject({ status: 'opened' });
    const record = await world.run(
      `select e.serial_no as serial, c.total_minor::text as total, e.unpriced_item_count as unpriced,
              e.reservation_count as reservations, l.unit_rate_minor::text as rate,
              t.method_statement as method, q.body as qualification
         from tender_opening_entries e
         join tender_opening_entries_commercial c using (bid_id)
         join bid_boq_lines l using (bid_id)
         join bid_technical_answers t using (bid_id)
         join bid_qualifications q using (bid_id)
        order by e.serial_no`,
    );
    expect(record).toMatchObject([
      { serial: 1, rate: '100', method: 'Method at 100', qualification: 'Excluding hoarding 100' },
      { serial: 2, rate: '250', method: 'Method at 250', qualification: 'Excluding hoarding 250' },
    ]);
    expect(record.map((row) => [row['unpriced'], row['reservations']])).toEqual([
      [0, 1],
      [0, 1],
    ]);
    const [tender] = await world.run(`select status from tenders where id = $1`, [world.tenderId]);
    expect(tender).toEqual({ status: 'opened' });
    expect(await count(`bid_envelopes where state = 'opened'`)).toBe(4);
    // The drafts, the later one included, stay sealed and unopened.
    expect(await count(`bid_envelopes where state = 'draft'`)).toBe(6);
  });

  it('records each envelope it opened, and releases the bidders’ own audit rows', async () => {
    expect(await count(`audit_event where action = 'tender.envelope_opened'`)).toBe(4);
    expect(await count(`audit_event where action = 'tender.opened'`)).toBe(1);
    expect(await count('audit_release')).toBe(1);
  });

  it('is done once', async () => {
    const again = await confirm('developer');
    const restarted = await post('developer', url(), { envelopeKind: 'single' });

    expect([again.statusCode, restarted.statusCode]).toEqual([422, 422]);
    expect(again.json()).toMatchObject({ code: 'OPENING_ALREADY_DONE' });
    expect(restarted.json()).toMatchObject({ code: 'OPENING_ALREADY_DONE' });
  });

  it('leaves each company its tender and its own bid, and still refuses a late one', async () => {
    const own = await world.gulf.read(world.tenderId);
    const late = await world.gulf.submit(world.tenderId, 3);
    const withdrawn = await world.desert.withdraw(world.tenderId);

    expect(own.statusCode, own.body).toBe(200);
    // The company's newest version is the draft it saved after submitting.
    expect(own.body).toContain('999');
    expect(own.body).not.toContain('Method at 250');
    expect(late.json()).toMatchObject({ code: 'BID_DEADLINE_PASSED' });
    expect(withdrawn.json()).toMatchObject({ code: 'BID_DEADLINE_PASSED' });
  });

  it('shows the money to the price side of the tender only', async () => {
    const seen = (participantId: string) =>
      world.database.withScope(
        { tenantId: TENANT, projectId: PROJECT, participantId },
        async (tx) => {
          const { rows } = await tx.execute<{ money: number; technical: number }>(
            `select (select count(*) from bid_boq_lines)::int as money,
                    (select count(*) from bid_technical_answers)::int as technical`,
          );
          return rows[0];
        },
      );
    const { developer, consultant, otherContractor } = world.members;
    const asRole = (role: string) =>
      world.alter(
        `update tender_party set role = '${role}'
          where tender_id = $1 and participant_id = '${consultant.participantId}'`,
      );

    expect(await seen(developer.participantId)).toEqual({ money: 2, technical: 2 });
    expect(await seen(consultant.participantId)).toEqual({ money: 2, technical: 2 });
    expect(await seen(otherContractor.participantId)).toEqual({ money: 0, technical: 0 });
    await asRole('evaluator');
    expect(await seen(consultant.participantId)).toEqual({ money: 0, technical: 0 });
    await asRole('runner');
  });
});

describe('the price comparison', () => {
  const compare = (who: CastKey) =>
    world.members[who].browser.request('GET', `${tendersUrl()}/${world.tenderId}/comparison`);

  it('puts the opened bids side by side, lowest first in rank', async () => {
    const answer = await compare('developer');

    expect(answer.statusCode, answer.body).toBe(200);
    const body = answer.json<ComparisonResponse>();
    expect(body.bids.map((bid) => [bid.serialNo, bid.rank, bid.bidder.nameEn])).toEqual([
      [1, 1, 'Gulf Builders'],
      [2, 2, 'Desert Contracting'],
    ]);
    expect(body.bids.map((bid) => bid.qualifications)).toEqual([
      ['Excluding hoarding 100'],
      ['Excluding hoarding 250'],
    ]);
    expect(body.lines[0]?.offers.map((offer) => offer.unitRateMinor)).toEqual(['100', '250']);
    expect(body.lines[0]).toMatchObject({ lowestRateMinor: '100' });
  });

  it('answers the consultant who runs the tender', async () => {
    expect((await compare('consultant')).statusCode).toBe(200);
  });

  it('tells a company that is not on the tender nothing', async () => {
    const answer = await compare('otherContractor');

    expect(answer.statusCode, answer.body).toBe(404);
    expect(answer.body).not.toContain('Gulf');
  });

  it('refuses a company that is on the tender as an evaluator only', async () => {
    const asRole = (role: string) =>
      world.alter(
        `update tender_party set role = '${role}'
          where tender_id = $1 and participant_id = '${world.members.consultant.participantId}'`,
      );
    await asRole('evaluator');

    const answer = await compare('consultant');
    await asRole('runner');

    expect(answer.statusCode, answer.body).toBe(403);
    expect(answer.body).not.toContain('Gulf');
  });

  it('refuses a person whose role reads no prices', async () => {
    const projectRole = (role: string) =>
      world.run(
        `update project_member_roles r set role_key = $2
           from project_members m
          where m.id = r.project_member_id and m.participant_id = $1`,
        [world.members.consultant.participantId, role],
      );
    await projectRole('tender_evaluator');

    const answer = await compare('consultant');
    await projectRole('tender_runner');

    expect(answer.statusCode, answer.body).toBe(403);
    expect(answer.body).not.toContain('Gulf');
  });

  it('stays sealed while the tender is not opened', async () => {
    const status = (value: string) =>
      world.alter(`update tenders set status = '${value}' where id = $1`);
    await status('technical_opened');

    const answer = await compare('developer');
    await status('opened');

    expect(answer.json(), answer.body).toMatchObject({ code: 'BID_SEALED' });
    expect(answer.statusCode).toBe(422);
  });
});
