/**
 * The provider asks for a new due date and the item's reviewer answers: who may ask, who may
 * decide, what the item becomes, and what overtakes a request that still waits.
 */
import type { CloseoutItemDetail } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  BASE,
  call,
  cleanFile,
  ITEMS,
  ok,
  PROJECT,
  read,
  run,
  TENANT,
  useHandoverProject,
  who,
} from './support/handover-session.js';
import { type Person, seatsOn } from './support/seats.js';

useHandoverProject();

const day = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

async function add(): Promise<string> {
  const created = await ok<CloseoutItemDetail>(201, who.contractor, 'POST', ITEMS, {
    body: { category: 'other', titleEn: 'Keys handed over' },
  });
  return created.id;
}

const ask = (id: string, options: { person?: Person; dueOn?: string; reason?: string } = {}) => {
  const { person = who.contractor, dueOn = day(30), reason = 'The maker is late.' } = options;
  return call(person, 'POST', `${ITEMS}/${id}/due-date-requests`, { body: { dueOn, reason } });
};

const code = (response: Awaited<ReturnType<typeof ask>>) => response.json<{ code: string }>().code;

async function decide(id: string, outcome: string, person = who.lead, comment?: string) {
  const { dueDateDecision } = await read(who.lead, id);
  if (dueDateDecision === null) throw new Error('No open due date step for the consultant.');
  return call(person, 'POST', `${BASE}/workflow/steps/${dueDateDecision.stepId}/decisions`, {
    version: dueDateDecision.rowVersion,
    body: { outcome, ...(comment === undefined ? {} : { comment }) },
  });
}

const outcomes = async (id: string) =>
  (await read(who.contractor, id)).dueRequests.map((request) => request.outcome);

describe('a request for a new due date', () => {
  let id = '';

  it('is made by the provider alone', async () => {
    id = await add();
    expect((await read(who.contractor, id)).actions).toContain('request_due_date');
    for (const person of [who.lead, who.director, who.rival, who.representative]) {
      expect((await ask(id, { person })).statusCode).toBe(403);
      expect((await read(person, id)).actions).not.toContain('request_due_date');
    }
    expect((await ask(id, { person: who.stranger })).statusCode).toBe(404);
  });

  it('names a date from today on, and no money', async () => {
    expect(code(await ask(id, { dueOn: day(-1) }))).toBe('CLOSEOUT_DUE_DATE_INVALID');
    expect(code(await ask(id, { reason: 'Costs AED 5,000 to hurry.' }))).toBe('MONEY_IN_TEXT');
    expect(await outcomes(id)).toEqual([]);
  });

  it('waits for the reviewer, and only one at a time', async () => {
    const asked = await ask(id);
    expect(asked.statusCode, asked.body).toBe(201);
    expect(code(await ask(id))).toBe('CLOSEOUT_DUE_REQUEST_PENDING');
    const seen = await read(who.contractor, id);
    expect(seen).toMatchObject({ dueOn: null, dueDateDecision: null });
    for (const person of [who.director, who.rival, who.representative]) {
      expect((await read(person, id)).dueDateDecision).toBeNull();
    }
    expect((await decide(id, 'approved', who.contractor)).statusCode).toBe(403);
    for (const person of [who.director, who.rival, who.stranger]) {
      expect((await decide(id, 'approved', person)).statusCode).toBe(404);
    }
  });

  it('leaves the date when refused, and moves it with its history when approved', async () => {
    const refusal = await decide(id, 'rejected', who.lead, 'The keys are on site.');
    expect(refusal.statusCode, refusal.body).toBe(200);
    expect(await read(who.contractor, id)).toMatchObject({
      dueOn: null,
      dueChanges: [],
      dueRequests: [{ outcome: 'rejected', comment: 'The keys are on site.' }],
    });
    expect((await ask(id)).statusCode).toBe(201);
    const approval = await decide(id, 'approved');
    expect(approval.statusCode, approval.body).toBe(200);
    expect(await read(who.director, id)).toMatchObject({
      dueOn: day(30),
      dueChanges: [
        { from: null, to: day(30), changedBy: { organisationId: who.lead.organisationId } },
      ],
    });
    expect(code(await ask(id, { dueOn: day(30) }))).toBe('CLOSEOUT_DUE_DATE_INVALID');
    await expect(
      run(`update closeout_due_request set outcome = 'pending' where item_id = $1`, [id]),
    ).rejects.toThrow('a decided close-out record is not changed');
    const toRival = (await read(who.rival, id)).dueRequests.map((request) => request.comment);
    expect(toRival).toEqual([null, null]);
  });
});

describe('a request the item has overtaken', () => {
  it('is withdrawn when the item is submitted, and no date is asked for in review', async () => {
    const id = await add();
    expect((await ask(id)).statusCode).toBe(201);
    const attachmentIds = [await cleanFile(id, who.contractor)];
    await ok(201, who.contractor, 'POST', `${ITEMS}/${id}/rounds`, {
      body: { attachmentIds, drawingRevisionIds: [], priceFreeDeclared: true },
    });
    expect(await outcomes(id)).toEqual(['withdrawn']);
    expect((await read(who.lead, id)).dueDateDecision).toBeNull();
    expect(code(await ask(id))).toBe('CLOSEOUT_ITEM_NOT_EDITABLE');
  });

  it('is withdrawn when the date is moved or the item no longer applies', async () => {
    const id = await add();
    const patch = async (dueOn: string) =>
      ok(200, who.lead, 'PATCH', `${ITEMS}/${id}`, {
        body: { dueOn },
        version: (await read(who.lead, id)).rowVersion,
      });
    expect((await ask(id)).statusCode).toBe(201);
    await patch(day(10));
    expect((await ask(id)).statusCode).toBe(201);
    await ok(200, who.director, 'PUT', `${ITEMS}/${id}/applicability`, {
      body: { applies: false, reason: 'No keys in this works.' },
      version: (await read(who.director, id)).rowVersion,
    });
    expect(await outcomes(id)).toEqual(['withdrawn', 'withdrawn']);
  });

  it('is withdrawn when the item is given to another provider', async () => {
    const id = await add();
    expect((await ask(id)).statusCode).toBe(201);
    await ok(200, who.lead, 'PATCH', `${ITEMS}/${id}`, {
      body: { providerOrgId: who.rival.organisationId },
      version: (await read(who.lead, id)).rowVersion,
    });
    expect((await read(who.rival, id)).dueRequests).toMatchObject([{ outcome: 'withdrawn' }]);
  });

  it('is withdrawn when a waiver is asked for, and not made while one waits', async () => {
    const id = await add();
    expect((await ask(id)).statusCode).toBe(201);
    await ok(201, who.contractor, 'POST', `${ITEMS}/${id}/waiver-requests`, {
      body: { reason: 'Not supplied by the maker.' },
    });
    expect(await outcomes(id)).toEqual(['withdrawn']);
    expect(code(await ask(id))).toBe('CLOSEOUT_WAIVER_PENDING');
  });
});

describe('a request whose item has another reviewer since', () => {
  it('is not decided by the consultant who reviewed the item before', async () => {
    const id = await add();
    expect((await ask(id)).statusCode).toBe(201);
    const { dueDateDecision } = await read(who.lead, id);
    const other = await seatsOn(run, TENANT).seat(PROJECT, { partyType: 'supervision_consultant' });
    await run(`update closeout_item set reviewer_org_id = $2 where id = $1`, [
      id,
      other.organisationId,
    ]);

    const decided = await call(
      who.lead,
      'POST',
      `${BASE}/workflow/steps/${dueDateDecision?.stepId ?? ''}/decisions`,
      { version: dueDateDecision?.rowVersion ?? 0, body: { outcome: 'approved' } },
    );

    expect([403, 404]).toContain(decided.statusCode);
    expect((await read(who.director, id)).dueOn).toBeNull();
  });
});
