/**
 * A bill is sent, reviewed by the consultant, approved or returned by the employer, and revised
 * (slice BOQ-2), through real sessions: one person of each party, the refused ones too.
 */
import type { BoqBillDetail, BoqPriceList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BILLS, type BoqApp, errorsOf, ITEM_INPUT, startBoqApp } from './support/boq-app.js';
import type { Person } from './support/seats.js';

const RATE = 987_654_321;
let boq: BoqApp;
let contractId: string;

beforeAll(async () => {
  boq = await startBoqApp();
  contractId = await boq.mainContract();
}, 240_000);

afterAll(() => boq.stop());

async function draftBill() {
  const { id } = (
    await boq.ok(boq.who.commercial, 'POST', BILLS, {
      body: { title: 'Substructure', contractId },
    })
  ).json<BoqBillDetail>();
  const bill = `${BILLS}/${id}`;
  const item = await boq.addItem(boq.who.commercial, id);
  await boq.ok(boq.who.commercial, 'PUT', `${bill}/items/${item.id}/price`, {
    body: { currency: 'AED', rateMinor: RATE },
  });
  return { id, bill, item };
}

const detail = async (person: Person, bill: string) =>
  (await boq.ok(person, 'GET', bill)).json<BoqBillDetail>();

/** The open step of the bill's approval, as the database holds it. */
async function openStep(billId: string) {
  const { rows } = await boq.run(
    `select s.id, s.step_key as key, s.row_version as version
       from grt_workflow_step s
       join grt_workflow_instance i on i.id = s.instance_id
      where i.record_id = $1 and s.status = 'open'`,
    [billId],
  );
  return rows[0] as { id: string; key: string; version: number } | undefined;
}

async function decide(person: Person, billId: string, outcome: string) {
  const step = await openStep(billId);
  if (step === undefined) throw new Error('No open step.');
  return boq.call(person, 'POST', boq.decisionsUrl(step.id), {
    version: step.version,
    body: { outcome, ...(outcome === 'approved' ? {} : { comment: 'Check the quantities.' }) },
  });
}

describe('who sends a draft', () => {
  it('is the company that owns it, by a role that submits', async () => {
    const { bill } = await draftBill();
    const url = `${bill}/submissions`;
    const { who } = boq;

    const refused = [];
    for (const person of [who.manager, who.foreman, who.finance, who.consultant, who.rival]) {
      refused.push((await boq.call(person, 'POST', url)).statusCode);
    }

    // The manager's role does not submit; the others cannot see the draft at all.
    expect(refused).toEqual([403, 403, 404, 404, 404]);
    expect((await detail(who.commercial, bill)).status).toBe('draft');
  });

  it('is not possible for an empty bill or one without a main contract', async () => {
    const empty = await boq.newBill(boq.who.commercial, 'Empty');
    const none = await boq.call(boq.who.commercial, 'POST', `${BILLS}/${empty.id}/submissions`);
    expect(errorsOf(none).code).toBe('BOQ_EMPTY');

    await boq.addItem(boq.who.commercial, empty.id, ITEM_INPUT);
    const loose = await boq.call(boq.who.commercial, 'POST', `${BILLS}/${empty.id}/submissions`);
    expect(errorsOf(loose).code).toBe('BOQ_NO_REVIEW');
  });
});

describe('a bill that is sent', () => {
  it('is frozen, priced for the employer and never for the consultant', async () => {
    const { id, bill, item } = await draftBill();
    const { who } = boq;

    const sent = (
      await boq.ok(who.commercial, 'POST', `${bill}/submissions`)
    ).json<BoqBillDetail>();

    expect(sent.status).toBe('submitted');
    expect(sent.actions).not.toContain('edit');
    const edit = await boq.call(who.commercial, 'POST', `${bill}/items`, { body: ITEM_INPUT });
    expect(errorsOf(edit).code).toBe('BOQ_REVISION_NOT_DRAFT');
    const again = await boq.call(who.commercial, 'POST', `${bill}/submissions`);
    expect(errorsOf(again).code).toBe('BOQ_REVISION_NOT_DRAFT');

    const employer = (await boq.ok(who.finance, 'GET', `${bill}/prices`)).json<BoqPriceList>();
    expect(employer.prices).toMatchObject([{ itemId: item.id, rateMinor: RATE }]);
    expect((await detail(who.consultant, bill)).actions).toEqual([]);
    const consultant = await boq.call(who.consultant, 'GET', `${bill}/prices`);
    expect(consultant.statusCode).toBe(403);
    expect((await boq.call(who.rival, 'GET', bill)).statusCode).toBe(404);
    expect(await openStep(id)).toMatchObject({ key: 'consultantReview' });
    expect(boq.logLines.join('')).not.toContain(String(RATE));
  });

  it('is approved by the employer after the consultant, and by nobody else', async () => {
    const { id, bill } = await draftBill();
    const { who } = boq;
    await boq.ok(who.commercial, 'POST', `${bill}/submissions`);

    expect((await decide(who.commercial, id, 'approved')).statusCode).toBeGreaterThanOrEqual(403);
    expect((await decide(who.finance, id, 'approved')).statusCode).toBeGreaterThanOrEqual(403);
    const reviewed = await decide(who.consultant, id, 'approved');
    expect(reviewed.statusCode, reviewed.body).toBe(200);
    expect((await detail(who.commercial, bill)).status).toBe('submitted');

    expect((await decide(who.consultant, id, 'approved')).statusCode).toBeGreaterThanOrEqual(403);
    const approved = await decide(who.finance, id, 'approved');
    expect(approved.statusCode, approved.body).toBe(200);
    expect((await detail(who.commercial, bill)).status).toBe('approved');
  });

  it('that is returned is revised as a copy with its prices, and sent again', async () => {
    const { id, bill } = await draftBill();
    const { who } = boq;
    await boq.ok(who.commercial, 'POST', `${bill}/submissions`);
    const early = await boq.call(who.commercial, 'POST', `${bill}/revisions`);
    expect(errorsOf(early).code).toBe('BOQ_REVISION_NOT_RETURNED');

    const returned = await decide(who.consultant, id, 'revise_and_resubmit');
    expect(returned.statusCode, returned.body).toBe(200);
    expect(await detail(who.commercial, bill)).toMatchObject({ status: 'returned' });
    expect((await boq.call(who.consultant, 'POST', `${bill}/revisions`)).statusCode).toBe(403);

    const next = (await boq.ok(who.commercial, 'POST', `${bill}/revisions`)).json<BoqBillDetail>();

    expect(next).toMatchObject({ revisionNo: 2, status: 'draft', itemCount: 1 });
    expect((await boq.pricesOf(who.commercial, id)).prices).toMatchObject([{ rateMinor: RATE }]);
    // The new draft is the owner's alone: the consultant still reads the revision that was sent.
    expect(await detail(who.consultant, bill)).toMatchObject({ revisionNo: 1 });

    await boq.ok(who.commercial, 'POST', `${bill}/submissions`);
    expect(await openStep(id)).toMatchObject({ key: 'consultantReview' });
    expect((await decide(who.consultant, id, 'approved')).statusCode).toBe(200);
    expect((await decide(who.finance, id, 'approved')).statusCode).toBe(200);
    expect(await detail(who.commercial, bill)).toMatchObject({ revisionNo: 2, status: 'approved' });
  });
});
