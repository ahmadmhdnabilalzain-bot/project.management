/**
 * What a review leaves behind: the reason of a return and the prices as sent, each for those who
 * may read it, and the rule that one person does not take both steps.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type BoqApp, errorsOf, startBoqApp } from './support/boq-app.js';
import { reviewFlow } from './support/boq-review-flow.js';
import type { Person } from './support/seats.js';

const RATE = 987_654_321;
let boq: BoqApp;
let contractId: string;

beforeAll(async () => {
  boq = await startBoqApp();
  contractId = await boq.mainContract();
}, 240_000);

afterAll(() => boq.stop());

const { draftBill, detail, decide } = reviewFlow(() => ({ boq, contractId }), RATE);

describe('the reason of a return', () => {
  const back = async (returners: readonly ('consultant' | 'director')[]) => {
    const made = await draftBill();
    const { who } = boq;
    await boq.ok(who.commercial, 'POST', `${made.bill}/submissions`);
    for (const [at, person] of returners.entries()) {
      const outcome = at === returners.length - 1 ? 'revise_and_resubmit' : 'approved';
      expect((await decide(who[person], made.id, outcome)).statusCode).toBe(200);
    }
    return made;
  };
  const returnedFor = async (person: Person, bill: string) => (await detail(person, bill)).returned;

  it('of the employer is read by the bill’s company and never by the consultant', async () => {
    const { bill } = await back(['consultant', 'director']);
    const { who } = boq;
    const words = { outcome: 'revise_and_resubmit', by: 'employer' };

    const reason = 'Check the quantities.';
    expect(await returnedFor(who.commercial, bill)).toEqual({ ...words, reason });
    expect(await returnedFor(who.finance, bill)).toEqual({ ...words, reason });
    expect(await returnedFor(who.consultant, bill)).toEqual({ ...words, reason: null });
    expect((await boq.call(who.rival, 'GET', bill)).statusCode).toBe(404);
  });

  it('of the consultant stays on the next draft until the bill is sent again', async () => {
    const { bill } = await back(['consultant']);
    const { who } = boq;
    const said = {
      outcome: 'revise_and_resubmit',
      by: 'consultant',
      reason: 'Check the quantities.',
    };
    expect(await returnedFor(who.consultant, bill)).toEqual(said);

    await boq.ok(who.commercial, 'POST', `${bill}/revisions`);
    expect(await returnedFor(who.commercial, bill)).toEqual(said);
    await boq.ok(who.commercial, 'POST', `${bill}/submissions`);
    expect(await returnedFor(who.commercial, bill)).toBeNull();
  });
});

describe('the price as sent', () => {
  const WORKING = 1_000;
  const priceAt = (bill: string, itemId: string, version: number) =>
    boq.call(boq.who.commercial, 'PUT', `${bill}/items/${itemId}/price`, {
      version,
      body: { currency: 'AED', rateMinor: WORKING },
    });

  it('stands beside the working price that changed after it', async () => {
    const { id, bill, item } = await draftBill();
    const { who } = boq;
    await boq.ok(who.commercial, 'POST', `${bill}/submissions`);
    expect((await priceAt(bill, item.id, 1)).statusCode).toBe(200);

    const owner = await boq.pricesOf(who.commercial, id);
    expect(owner).toMatchObject({
      basis: 'working',
      prices: [{ rateMinor: WORKING, agreed: { rateMinor: RATE } }],
    });
    expect(owner.agreedTotalMinor).not.toBeNull();
    expect(owner.agreedTotalMinor).not.toBe(owner.totalMinor);
    const employer = await boq.pricesOf(who.finance, id);
    expect(employer).toMatchObject({
      basis: 'agreed',
      agreedTotalMinor: null,
      totalMinor: owner.agreedTotalMinor,
      prices: [{ rateMinor: RATE, agreed: null }],
    });
  });

  it('is the last word once approved: no working price changes', async () => {
    const { id, bill, item } = await draftBill();
    const { who } = boq;
    await boq.ok(who.commercial, 'POST', `${bill}/submissions`);
    await decide(who.consultant, id, 'approved');
    await decide(who.director, id, 'approved');

    expect((await detail(who.commercial, bill)).actions).not.toContain('edit_price');
    expect(errorsOf(await priceAt(bill, item.id, 1)).code).toBe('BOQ_REVISION_NOT_DRAFT');
  });
});

describe('the two steps of a review', () => {
  it('carry the rule that one person does not take both, whatever the chain says', async () => {
    const { id, bill } = await draftBill();
    await boq.ok(boq.who.commercial, 'POST', `${bill}/submissions`);

    const { rows } = await boq.run(
      `select extra_constraints from grt_workflow_instance where record_id = $1`,
      [id],
    );
    expect(JSON.stringify(rows)).toContain('step:consultantReview.actor');
  });
});
