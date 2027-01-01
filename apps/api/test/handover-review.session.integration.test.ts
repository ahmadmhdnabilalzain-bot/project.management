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
    ).rejects.toThrow('a decided close-out round is not changed');
    const patched = await call(who.director, 'PATCH', `${ITEMS}/${item}`, {
      version: (await read(who.director, item)).rowVersion,
      body: { titleEn: `Changed ${randomUUID()}` },
    });
    expect(patched.statusCode, patched.body).not.toBe(200);
  });
});
