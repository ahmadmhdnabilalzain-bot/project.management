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
    // The provider sees the step is not theirs; to everyone else there is no such review.
    expect((await decide(item, 'approved', undefined, who.contractor)).statusCode).toBe(403);
    for (const person of [who.rival, who.director, who.stranger]) {
      const response = await decide(item, 'approved', undefined, person);
      expect(response.statusCode, response.body).toBe(404);
    }
    expect((await read(who.lead, item)).status).toBe('in_review');
  });

  it('returns it with a comment, and only with one', async () => {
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

  it('shows the comment to the chain only, and to no other contractor', async () => {
    for (const person of [who.contractor, who.lead, who.director, who.representative]) {
      expect((await read(person, item)).rounds[0]?.comment).toBe('Pages 4 to 9 are missing.');
    }
    expect((await read(who.rival, item)).rounds).toMatchObject([
      { outcome: 'returned', comment: null },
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
    expect((await read(who.rival, waived)).waivers).toMatchObject([{ comment: null }]);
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

/** Gives the company of a person a second appointment on the contractor's side, and takes it back. */
async function alsoContractor<T>(person: typeof who.lead, work: () => Promise<T>): Promise<T> {
  const id = randomUUID();
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     select $1, tenant_id, project_id, organisation_id, 'enabling_contractor', 'active',
       'user' from participants where id = $2`,
    [id, person.participantId],
  );
  try {
    return await work();
  } finally {
    await run(`delete from participants where id = $1`, [id]);
  }
}

describe('guards that hold when things changed since the step opened', () => {
  it('keeps asking and reopening to the roles that hold them', async () => {
    const open = await add('keys');
    expect((await askWaiver(open, who.director)).statusCode).toBe(403);

    const accepted = await add('spare_parts');
    await submit(accepted);
    await decide(accepted, 'approved');
    expect((await reopen(accepted, who.director)).statusCode).toBe(403);
    expect((await read(who.lead, accepted)).status).toBe('accepted');
  });

  it('lets a company that became the contractor’s side neither decide nor reopen', async () => {
    const id = await add('asset_register');
    await submit(id);
    await alsoContractor(who.lead, async () => {
      expect((await decide(id, 'approved')).statusCode).toBe(403);
    });
    // Nor is an item decided that is no longer in review.
    await run(`update closeout_item set status = 'draft' where id = $1`, [id]);
    expect((await decide(id, 'approved')).statusCode).toBe(403);
    await run(`update closeout_item set status = 'in_review' where id = $1`, [id]);
    expect((await read(who.lead, id)).status).toBe('in_review');
    expect((await decide(id, 'approved')).statusCode).toBe(200);
    await alsoContractor(who.lead, async () => {
      expect((await reopen(id)).statusCode).toBe(403);
    });
    expect(code(await reopen(id, who.lead, 'Costs AED 900 to redo'))).toBe('MONEY_IN_TEXT');
    expect((await read(who.lead, id)).status).toBe('accepted');
  });

  it('refuses the approval once the employer’s company joined the contractor’s side', async () => {
    const id = await add('test_commissioning_certificate');
    expect(code(await askWaiver(id, who.contractor, 'Costs AED 900'))).toBe('MONEY_IN_TEXT');
    expect((await askWaiver(id)).statusCode).toBe(201);
    await alsoContractor(who.director, async () => {
      // It no longer even sees the step.
      expect((await decideWaiver(id, 'approved')).statusCode).toBe(404);
    });
    // Nor when it had asked itself and so still reads the request.
    const asker = `update closeout_waiver set requested_org_id = $2 where item_id = $1`;
    await run(asker, [id, who.director.organisationId]);
    await alsoContractor(who.director, async () => {
      expect((await decideWaiver(id, 'approved')).statusCode).toBe(403);
    });
    // Nor does it waive an item that went into review in the meantime.
    await run(`update closeout_item set status = 'in_review' where id = $1`, [id]);
    expect((await decideWaiver(id, 'approved')).statusCode).toBe(403);
    await run(`update closeout_item set status = 'draft' where id = $1`, [id]);
    expect((await read(who.contractor, id)).status).toBe('draft');
  });

  it('withdraws a waiver when the item is set aside, and refuses one on an optional item', async () => {
    const id = await add('other');
    expect((await askWaiver(id)).statusCode).toBe(201);
    const { rowVersion } = await read(who.director, id);
    const aside = await ok<CloseoutItemDetail>(
      200,
      who.director,
      'PUT',
      `${ITEMS}/${id}/applicability`,
      { body: { applies: false, reason: 'Not part of the works.' }, version: rowVersion },
    );
    expect(aside.waivers).toMatchObject([{ outcome: 'withdrawn' }]);
    await run(
      `update closeout_item set status = 'draft', not_applicable_reason = null, required = false
        where id = $1`,
      [id],
    );
    expect(code(await askWaiver(id))).toBe('CLOSEOUT_ITEM_NOT_WAIVABLE');
  });
});
