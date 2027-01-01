/**
 * Accepting and returning a close-out item on the approval engine, as signed-in people: who may
 * decide, what the item becomes, and what the database keeps as it is (design 4.1 to 4.3).
 */
import { randomUUID } from 'node:crypto';
import type { CloseoutItemDetail } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  BASE,
  call,
  cleanFile,
  ITEMS,
  ok,
  read,
  run,
  useHandoverProject,
  who,
} from './support/handover-session.js';

useHandoverProject();

const SUBMIT = { priceFreeDeclared: true, drawingRevisionIds: [] };

async function submit(id: string): Promise<CloseoutItemDetail> {
  const attachmentIds = [await cleanFile(id, who.contractor)];
  return ok(201, who.contractor, 'POST', `${ITEMS}/${id}/rounds`, {
    body: { ...SUBMIT, attachmentIds },
  });
}

async function decide(itemId: string, outcome: string, comment?: string, person = who.lead) {
  const { review } = await read(who.lead, itemId);
  if (review === null) throw new Error('No open review step for the consultant.');
  return call(person, 'POST', `${BASE}/workflow/steps/${review.stepId}/decisions`, {
    version: review.rowVersion,
    body: { outcome, ...(comment === undefined ? {} : { comment }) },
  });
}

let item: string;

describe('review of a close-out item', () => {
  it('opens a step for the consultant only', async () => {
    const created = await ok<CloseoutItemDetail>(201, who.contractor, 'POST', ITEMS, {
      body: {
        category: 'om_manual',
        titleEn: 'Pump manual',
        titleAr: null,
        systemLabel: null,
        disciplineCode: null,
        providerOrgId: who.contractor.organisationId,
        namedOrgId: null,
        reviewerOrgId: null,
        dueOn: null,
      },
    });
    item = created.id;
    const submitted = await submit(item);
    expect(submitted.status).toBe('in_review');
    expect(submitted.review).toBeNull();
    expect((await read(who.lead, item)).review).not.toBeNull();
    for (const person of [who.director, who.rival, who.representative]) {
      expect((await read(person, item)).review).toBeNull();
    }
  });

  it('refuses the provider, the employer side and a rival who try the consultant’s step', async () => {
    for (const person of [who.contractor, who.rival, who.director, who.stranger]) {
      const response = await decide(item, 'approved', undefined, person);
      expect([403, 404], response.body).toContain(response.statusCode);
    }
    expect((await read(who.lead, item)).status).toBe('in_review');
  });

  it('returns it with a comment, which every reader sees, and only with one', async () => {
    const bare = await decide(item, 'revise_and_resubmit');
    expect(bare.statusCode, bare.body).toBe(422);
    const returned = await decide(item, 'revise_and_resubmit', 'Pages 4 to 9 are missing.');
    expect(returned.statusCode, returned.body).toBe(200);
    const seen = await read(who.contractor, item);
    expect(seen.status).toBe('returned');
    expect(seen.actions).toContain('submit');
    expect(seen.rounds).toMatchObject([
      { roundNo: 1, outcome: 'returned', comment: 'Pages 4 to 9 are missing.' },
    ]);
  });

  it('accepts the next round, on the next cycle of the same instance', async () => {
    await submit(item);
    const accepted = await decide(item, 'approved');
    expect(accepted.statusCode, accepted.body).toBe(200);
    const seen = await read(who.director, item);
    expect(seen.status).toBe('accepted');
    expect(seen.actions).toEqual([]);
    expect(seen.rounds.map((round) => round.outcome)).toEqual(['returned', 'accepted']);
    const { rows } = await run<{ review_instance_id: string; review_cycle: number }>(
      `select review_instance_id, review_cycle from closeout_item_round
        where item_id = $1 order by round_no`,
      [item],
    );
    expect(new Set(rows.map((row) => row.review_instance_id)).size).toBe(1);
    expect(rows.map((row) => row.review_cycle)).toEqual([1, 2]);
  });

  it('keeps an accepted item and its decided rounds as they are, in the database', async () => {
    await expect(
      run(`update closeout_item set status = 'draft' where id = $1`, [item]),
    ).rejects.toThrow('an accepted close-out item is only reopened');
    await expect(
      run(`update closeout_item set title_en = 'Other' where id = $1`, [item]),
    ).rejects.toThrow('an accepted close-out item is only reopened');
    await expect(
      run(`update closeout_item_round set outcome = 'pending' where item_id = $1`, [item]),
    ).rejects.toThrow('a decided close-out record is not changed');
    const patched = await call(who.director, 'PATCH', `${ITEMS}/${item}`, {
      version: (await read(who.director, item)).rowVersion,
      body: { titleEn: `Changed ${randomUUID()}` },
    });
    expect(patched.statusCode, patched.body).not.toBe(200);
  });
});

const add = async (category: string): Promise<string> => {
  const created = await ok<CloseoutItemDetail>(201, who.contractor, 'POST', ITEMS, {
    body: {
      category,
      titleEn: 'Spare keys',
      titleAr: null,
      systemLabel: null,
      disciplineCode: null,
      providerOrgId: who.contractor.organisationId,
      namedOrgId: null,
      reviewerOrgId: null,
      dueOn: null,
    },
  });
  return created.id;
};

const askWaiver = (id: string, person = who.contractor, reason = 'Not supplied by the maker.') =>
  call(person, 'POST', `${ITEMS}/${id}/waiver-requests`, { body: { reason } });

const reopen = (id: string, person = who.lead, reason = 'The wrong model is described.') =>
  call(person, 'POST', `${ITEMS}/${id}/reopenings`, { body: { reason } });

async function decideWaiver(itemId: string, outcome: string, person = who.director) {
  const { waiverDecision } = await read(who.director, itemId);
  if (waiverDecision === null) throw new Error('No open waiver step for the director.');
  return call(person, 'POST', `${BASE}/workflow/steps/${waiverDecision.stepId}/decisions`, {
    version: waiverDecision.rowVersion,
    body: { outcome, ...(outcome === 'rejected' ? { comment: 'Ask the maker again.' } : {}) },
  });
}

const code = (response: Awaited<ReturnType<typeof call>>) => response.json<{ code: string }>().code;

describe('a waiver of an item', () => {
  let waived: string;

  it('is asked for with a reason, once at a time, and decided by the employer alone', async () => {
    waived = await add('warranty_guarantee');
    const asked = await askWaiver(waived);
    expect(asked.statusCode, asked.body).toBe(201);
    expect(code(await askWaiver(waived))).toBe('CLOSEOUT_WAIVER_PENDING');
    for (const person of [who.contractor, who.lead, who.rival]) {
      expect((await read(person, waived)).waiverDecision).toBeNull();
      const response = await decideWaiver(waived, 'approved', person);
      expect([403, 404], response.body).toContain(response.statusCode);
    }
  });

  it('leaves the item as it was when rejected, with the comment', async () => {
    const response = await decideWaiver(waived, 'rejected');
    expect(response.statusCode, response.body).toBe(200);
    const seen = await read(who.contractor, waived);
    expect(seen.status).toBe('draft');
    expect(seen.waivers).toMatchObject([
      {
        outcome: 'rejected',
        comment: 'Ask the maker again.',
        reason: 'Not supplied by the maker.',
      },
    ]);
  });

  it('waives the item for good when approved', async () => {
    expect((await askWaiver(waived)).statusCode).toBe(201);
    const response = await decideWaiver(waived, 'approved');
    expect(response.statusCode, response.body).toBe(200);
    const seen = await read(who.contractor, waived);
    expect(seen.status).toBe('waived');
    expect(seen.actions).toEqual([]);
    await expect(
      run(`update closeout_item set status = 'reopened' where id = $1`, [waived]),
    ).rejects.toThrow('a waived close-out item is not changed');
    await expect(
      run(`update closeout_waiver set outcome = 'pending' where item_id = $1`, [waived]),
    ).rejects.toThrow('a decided close-out record is not changed');
  });

  it('is withdrawn when the files arrive first', async () => {
    const id = await add('spare_parts');
    expect((await askWaiver(id)).statusCode).toBe(201);
    const submitted = await submit(id);
    expect(submitted.waivers).toMatchObject([{ outcome: 'withdrawn' }]);
    expect((await read(who.director, id)).waiverDecision).toBeNull();
    expect(code(await askWaiver(id))).toBe('CLOSEOUT_ITEM_NOT_WAIVABLE');
  });

  it('is refused to a company that does not provide the item', async () => {
    const id = await add('training_record');
    for (const person of [who.rival, who.surveyor, who.stranger]) {
      const response = await askWaiver(id, person);
      expect([403, 404], response.body).toContain(response.statusCode);
    }
  });
});

describe('reopening an accepted item', () => {
  let accepted: string;

  it('is the consultant’s, with a reason, and only for an accepted item', async () => {
    accepted = await add('training_record');
    expect(code(await reopen(accepted))).toBe('CLOSEOUT_ITEM_NOT_REOPENABLE');
    await submit(accepted);
    expect((await decide(accepted, 'approved')).statusCode).toBe(200);
    for (const person of [who.contractor, who.director, who.rival, who.representative]) {
      const response = await reopen(accepted, person);
      expect(response.statusCode, response.body).toBe(403);
    }
    expect((await reopen(accepted, who.lead, ' ')).statusCode).toBe(400);
    const response = await reopen(accepted);
    expect(response.statusCode, response.body).toBe(201);
    const seen = await read(who.contractor, accepted);
    expect(seen.status).toBe('reopened');
    expect(seen.reopenings).toMatchObject([
      { roundNo: 1, reason: 'The wrong model is described.', reopenedBy: { name: 'Keystone' } },
    ]);
    expect(seen.rounds).toMatchObject([{ outcome: 'accepted' }]);
  });

  it('is reviewed again on a new instance that follows the closed one', async () => {
    await submit(accepted);
    expect((await decide(accepted, 'approved')).statusCode).toBe(200);
    const { rows } = await run<{ review_instance_id: string }>(
      `select review_instance_id from closeout_item_round where item_id = $1 order by round_no`,
      [accepted],
    );
    expect(new Set(rows.map((row) => row.review_instance_id)).size).toBe(2);
    expect((await read(who.contractor, accepted)).status).toBe('accepted');
  });

  it('leaves an audit entry for every decision and exception', async () => {
    const { rows } = await run<{ action: string }>(
      `select distinct action from audit_event where action like 'closeout_item.%'`,
    );
    expect(rows.map((row) => row.action)).toEqual(
      expect.arrayContaining([
        'closeout_item.accepted',
        'closeout_item.returned',
        'closeout_item.reopened',
        'closeout_item.waived',
        'closeout_item.waiver_requested',
        'closeout_item.waiver_rejected',
      ]),
    );
  });
});
