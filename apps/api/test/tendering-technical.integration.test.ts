/**
 * The technical side of an opened tender (design tender.md 4.5): the price side checks each bid's
 * answers for a price, and the evaluators read only what it released.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TechnicalResponse } from '../src/modules/tendering/evaluation/technical.contract.js';
import { closeAuthApps } from './support/auth-session-harness.js';
import { tenderReadyToOpen } from './support/opened-tender.js';
import { type CastKey, PROJECT, TENANT, tendersUrl } from './support/tender-world.js';

type Ready = Awaited<ReturnType<typeof tenderReadyToOpen>>;
let world: Ready['world'];
let post: Ready['post'];

const asRole = (role: string) =>
  world.alter(
    `update tender_party set role = '${role}'
      where tender_id = $1 and participant_id = '${world.members.consultant.participantId}'`,
  );
const projectRole = (role: string) =>
  world.run(
    `update project_member_roles r set role_key = $2
       from project_members m
      where m.id = r.project_member_id and m.participant_id = $1`,
    [world.members.consultant.participantId, role],
  );

beforeAll(async () => {
  let confirm: Ready['confirm'];
  ({ world, post, confirm } = await tenderReadyToOpen());
  for (const who of ['developer', 'consultant'] as const) {
    const answer = await confirm(who);
    expect(answer.statusCode, answer.body).toBe(200);
  }
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

describe('the technical side', () => {
  const evaluatorRole = async () => {
    await asRole('evaluator');
    await projectRole('tender_evaluator');
  };
  const runnerRole = async () => {
    await asRole('runner');
    await projectRole('tender_runner');
  };
  const technical = async (who: CastKey = 'consultant') => {
    const answer = await world.members[who].browser.request(
      'GET',
      `${tendersUrl()}/${world.tenderId}/technical`,
    );
    return { status: answer.statusCode, body: answer.json<TechnicalResponse>() };
  };
  const release = async (bidId: string, priceFound: boolean, who: CastKey = 'consultant') =>
    post(who, `${tendersUrl()}/${world.tenderId}/bids/${bidId}/technical-release`, { priceFound });
  const bidIds = async () => (await technical()).body.bids.map((bid) => bid.bidId);

  it('shows the price side the content it has to check, in the order of receipt', async () => {
    await runnerRole();

    const { status, body } = await technical();

    expect(status).toBe(200);
    expect(body.bids.map((bid) => bid.serialNo)).toEqual([1, 2]);
    expect(body.bids.map((bid) => [bid.release, bid.answers === null])).toEqual([
      [null, false],
      [null, false],
    ]);
  });

  it('shows an evaluator no content before its release', async () => {
    await evaluatorRole();

    const { status, body } = await technical();

    expect(status).toBe(200);
    expect(body.bids.map((bid) => bid.answers)).toEqual([null, null]);
    expect(body.bids[0]?.bidder.nameEn).toBeTruthy();
  });

  it('refuses the release to an evaluator, and to a company not on the tender', async () => {
    await runnerRole();
    const [first = ''] = await bidIds();
    await evaluatorRole();

    expect((await release(first, false)).statusCode).toBe(403);
    expect((await release(first, false, 'otherContractor')).statusCode).toBe(404);
    expect((await technical('otherContractor')).status).toBe(404);
  });

  it('asks each person for the permission, whatever side the company is on', async () => {
    await runnerRole();
    const [first = ''] = await bidIds();

    // On the price side, but this person only scores.
    await projectRole('tender_evaluator');
    const released = await release(first, false);
    await projectRole('consultant_document_controller');
    const read = await technical();

    expect(released.statusCode, released.body).toBe(403);
    expect(read.status).toBe(403);
  });

  it('refuses a company that is an evaluator only, whatever its users may do', async () => {
    await runnerRole();
    const [first = ''] = await bidIds();
    await asRole('evaluator');

    const answer = await release(first, false);

    expect(answer.statusCode, answer.body).toBe(403);
  });

  it('releases a clean bid to the evaluators, and keeps back one that carries a price', async () => {
    await runnerRole();
    const [first = '', second = ''] = await bidIds();

    const clean = await release(first, false);
    const priced = await release(second, true);
    await evaluatorRole();
    const { body } = await technical();

    expect(clean.statusCode, clean.body).toBe(201);
    expect(priced.statusCode, priced.body).toBe(201);
    expect(body.bids.map((bid) => [bid.release?.priceFound, bid.answers === null])).toEqual([
      [false, false],
      [true, true],
    ]);
    const audits = await world.run(
      `select 1 from audit_event where action = 'tender.bid_technical_released'`,
    );
    expect(audits).toHaveLength(2);
  });

  it('takes one decision on a bid, and no more', async () => {
    await runnerRole();
    const [, second = ''] = await bidIds();

    const again = await release(second, false);

    expect(again.statusCode, again.body).toBe(409);
    expect(again.json()).toMatchObject({ code: 'TECHNICAL_RELEASE_DECIDED' });
  });

  it('knows no bid that was not opened', async () => {
    await runnerRole();

    expect((await release(randomUUID(), false)).statusCode).toBe(404);
  });

  it('shows nothing and releases nothing before the opening', async () => {
    await runnerRole();
    const [first = ''] = await bidIds();
    const status = (value: string) =>
      world.alter(`update tenders set status = '${value}' where id = $1`);
    await status('closed');

    const read = await technical();
    const written = await release(first, false);
    await status('opened');

    expect([read.status, written.statusCode]).toEqual([422, 422]);
    expect(written.json()).toMatchObject({ code: 'BID_SEALED' });
  });

  it('holds in the database: own name, price side, opened envelope, and no change', async () => {
    const as = (participantId: string, statement: string) =>
      world.database.withScope(
        { tenantId: TENANT, projectId: PROJECT, participantId },
        async (tx) => (await tx.execute(statement)).rows,
      );
    const { consultant, developer, otherContractor } = world.members;
    const answers = 'select count(*)::int as n from bid_technical_answers';
    const copies =
      'select count(*)::int as n from bid_technical_releases where method_statement is not null';
    const refused = (message: string) => ({
      cause: { message: expect.stringContaining(message) as string },
    });
    const copy = (participantId: string) => `insert into bid_technical_releases
      select (jsonb_populate_record(r, jsonb_build_object(
                'released_by_participant_id', '${participantId}'))).*
        from bid_technical_releases r where not r.price_found`;

    await asRole('evaluator');
    // The answers stay with the price side; an evaluator reads the one clean copy.
    await expect(as(consultant.participantId, answers)).resolves.toEqual([{ n: 0 }]);
    await expect(as(consultant.participantId, copies)).resolves.toEqual([{ n: 1 }]);
    await expect(as(developer.participantId, answers)).resolves.toEqual([{ n: 2 }]);
    await expect(as(otherContractor.participantId, answers)).resolves.toEqual([{ n: 0 }]);
    await expect(
      as(consultant.participantId, copy(consultant.participantId)),
    ).rejects.toMatchObject(refused('row-level security'));
    await asRole('runner');
    await expect(as(consultant.participantId, copy(developer.participantId))).rejects.toMatchObject(
      refused('row-level security'),
    );
    // What an insert says of the content does not count: a priced bid gets no copy.
    const [priced] = await world.run<{ row: string }>(
      `select to_jsonb(r)::text as row from bid_technical_releases r where r.price_found`,
    );
    await world.run(`delete from bid_technical_releases where price_found`);
    await as(
      consultant.participantId,
      `insert into bid_technical_releases
       select (jsonb_populate_record(null::bid_technical_releases,
                 '${priced?.row ?? ''}'::jsonb
                   || '{"method_statement": "Our price is 5"}'::jsonb)).*`,
    );
    await expect(as(consultant.participantId, copies)).resolves.toEqual([{ n: 1 }]);
    for (const statement of [
      'update bid_technical_releases set price_found = false',
      'delete from bid_technical_releases',
    ]) {
      await expect(as(consultant.participantId, statement)).rejects.toMatchObject(
        refused('permission denied'),
      );
    }
    await world.alter(
      `update tender_openings set status = 'awaiting', opened_at = null where tender_id = $1`,
    );
    await expect(
      as(consultant.participantId, copy(consultant.participantId)),
    ).rejects.toMatchObject(refused('this envelope is not open'));
    await world.alter(
      `update tender_openings set status = 'opened', opened_at = now() where tender_id = $1`,
    );
  });
});
