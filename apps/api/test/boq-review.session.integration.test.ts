/**
 * A bill is sent, reviewed by the consultant, approved or returned by the employer, and revised
 * (slice BOQ-2), through real sessions: one person of each party, the refused ones too.
 */
import type {
  BoqBillDetail,
  BoqComment,
  BoqCommentList,
  BoqComparison,
  BoqPriceList,
} from '@pm/contracts';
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
    expect((await detail(who.consultant, bill)).actions).toEqual(['comment']);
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
    const compare = async (person: Person) =>
      (await boq.ok(person, 'GET', `${bill}/comparison`)).json<BoqComparison>();
    const [copy] = await boq.itemsOf(who.commercial, id);
    await boq.ok(who.commercial, 'PUT', `${bill}/items/${copy?.id ?? ''}`, {
      version: copy?.rowVersion ?? 0,
      body: { ...ITEM_INPUT, quantity: '14' },
    });
    expect(await compare(who.commercial)).toMatchObject({
      fromRevisionNo: 1,
      toRevisionNo: 2,
      changes: [{ change: 'changed', after: { quantity: '14' } }],
    });
    expect(await compare(who.consultant)).toMatchObject({ fromRevisionNo: null, changes: [] });
    expect((await boq.call(who.rival, 'GET', `${bill}/comparison`)).statusCode).toBe(404);
    // The new draft is the owner's alone: the consultant still reads the revision that was sent.
    expect(await detail(who.consultant, bill)).toMatchObject({ revisionNo: 1 });

    await boq.ok(who.commercial, 'POST', `${bill}/submissions`);
    expect(await openStep(id)).toMatchObject({ key: 'consultantReview' });
    expect((await decide(who.consultant, id, 'approved')).statusCode).toBe(200);
    expect((await decide(who.finance, id, 'approved')).statusCode).toBe(200);
    expect(await detail(who.commercial, bill)).toMatchObject({ revisionNo: 2, status: 'approved' });
  });
});

describe('a rejected bill', () => {
  it('goes back to its company, which revises and sends it again', async () => {
    const { id, bill } = await draftBill();
    const { who } = boq;
    await boq.ok(who.commercial, 'POST', `${bill}/submissions`);
    const read = async (person: Person) =>
      (await boq.ok(person, 'GET', bill)).json<BoqBillDetail>();
    expect((await read(who.consultant)).openStep?.outcomes).toHaveLength(4);
    expect((await read(who.consultant)).actions).toEqual(['comment']);
    expect((await read(who.commercial)).openStep).toBeNull();
    expect((await read(who.finance)).openStep).toBeNull();

    await decide(who.consultant, id, 'rejected');
    expect(await read(who.commercial)).toMatchObject({ status: 'returned' });
    await boq.ok(who.commercial, 'POST', `${bill}/revisions`);
    await boq.ok(who.commercial, 'POST', `${bill}/submissions`);
    expect(await read(who.commercial)).toMatchObject({ revisionNo: 2, status: 'submitted' });
  });
});

describe('the comments of a review', () => {
  const raise = (person: Person, bill: string, body: object) =>
    boq.call(person, 'POST', `${bill}/comments`, { body });
  const commentsFor = async (person: Person, bill: string) =>
    (await boq.ok(person, 'GET', `${bill}/comments`)).json<BoqCommentList>().comments;
  const ON_QUANTITY = { onPrice: false, body: 'Check the quantity of blinding.' };
  const ON_PRICE = { onPrice: true, body: 'AED 450 is above the market.' };

  it('are raised by a reviewer, and one on a price never reaches the consultant', async () => {
    const { bill, item } = await draftBill();
    const { who } = boq;
    const early = await raise(who.consultant, bill, { ...ON_QUANTITY, itemId: item.id });
    expect(early.statusCode).toBe(404);
    await boq.ok(who.commercial, 'POST', `${bill}/submissions`);

    const about = { itemId: item.id };
    expect((await raise(who.commercial, bill, { ...ON_QUANTITY, ...about })).statusCode).toBe(403);
    expect((await raise(who.rival, bill, { ...ON_QUANTITY, ...about })).statusCode).toBe(404);
    expect((await raise(who.consultant, bill, { ...ON_PRICE, ...about })).statusCode).toBe(403);
    // A comment the consultant reads holds no amount.
    const priced = await raise(who.finance, bill, { ...ON_PRICE, ...about, onPrice: false });
    expect(priced.statusCode).toBe(422);
    expect((await raise(who.consultant, bill, { ...ON_QUANTITY, ...about })).statusCode).toBe(201);
    expect((await raise(who.finance, bill, { ...ON_PRICE, ...about })).statusCode).toBe(201);

    expect(await commentsFor(who.consultant, bill)).toMatchObject([
      { onPrice: false, itemNo: 'A1', status: 'open', actions: [] },
    ]);
    expect(await commentsFor(who.commercial, bill)).toMatchObject([
      { onPrice: false, actions: ['answer'] },
      { onPrice: true, actions: ['answer'] },
    ]);
    expect(await commentsFor(who.finance, bill)).toHaveLength(2);
    expect((await boq.call(who.rival, 'GET', `${bill}/comments`)).statusCode).toBe(404);
    expect(boq.logLines.join('')).not.toContain(ON_PRICE.body);
  });

  it('on a price are for a role that reads prices, in either company of the contract', async () => {
    const { id, bill } = await draftBill();
    const { who } = boq;
    await boq.ok(who.commercial, 'POST', `${bill}/submissions`);
    const raised = await raise(who.finance, bill, { ...ON_PRICE, itemId: null });
    const url = `${bill}/comments/${raised.json<BoqComment>().id}`;

    // The project manager answers for the bill and the representative reads it; neither sees money.
    for (const person of [who.manager, who.representative]) {
      expect(await commentsFor(person, bill)).toEqual([]);
    }
    const blind = await boq.call(who.manager, 'PUT', `${url}/answer`, {
      version: 1,
      body: { answer: 'No.' },
    });
    expect(blind.statusCode).toBe(404);
    expect(await commentsFor(who.surveyor, bill)).toHaveLength(1);
    // A company that holds a grant but owns no part of the bill answers nothing.
    await boq.run(
      `insert into record_party_grant
         (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
       select tenant_id, project_id, record_type, record_id, $2, 'reviewer', org_id
         from record_party_grant where record_id = $1 and grant_role = 'originator'`,
      [id, who.rival.organisationId],
    );
    await raise(who.consultant, bill, { ...ON_QUANTITY, itemId: null });
    const [, open] = await commentsFor(who.commercial, bill);
    const other = await boq.call(who.rival, 'PUT', `${bill}/comments/${open?.id ?? ''}/answer`, {
      version: 1,
      body: { answer: 'No.' },
    });
    expect(other.statusCode).toBe(403);

    await decide(who.consultant, id, 'revise_and_resubmit');
    const late = await raise(who.consultant, bill, { ...ON_QUANTITY, itemId: null });
    expect(errorsOf(late).code).toBe('BOQ_REVISION_NOT_SUBMITTED');
  });

  it('hold the next revision until each is answered, and the raiser decides', async () => {
    const { id, bill } = await draftBill();
    const { who } = boq;
    await boq.ok(who.commercial, 'POST', `${bill}/submissions`);
    await raise(who.consultant, bill, { ...ON_QUANTITY, itemId: null });
    await decide(who.consultant, id, 'revise_and_resubmit');
    await boq.ok(who.commercial, 'POST', `${bill}/revisions`);

    const held = await boq.call(who.commercial, 'POST', `${bill}/submissions`);
    expect(errorsOf(held).code).toBe('BOQ_COMMENTS_OPEN');

    const [comment] = await commentsFor(who.commercial, bill);
    const url = `${bill}/comments/${comment?.id ?? ''}`;
    const answer = (person: Person, text: string, version: number) =>
      boq.call(person, 'PUT', `${url}/answer`, { version, body: { answer: text } });
    const judge = (person: Person, accepted: boolean, version: number) =>
      boq.call(person, 'PUT', `${url}/decision`, { version, body: { accepted } });

    expect((await answer(who.consultant, 'No.', 1)).statusCode).toBe(403);
    expect((await judge(who.consultant, true, 1)).statusCode).toBe(422);
    const priced = await answer(who.commercial, 'It costs AED 450.', 1);
    expect(errorsOf(priced).code).toBe('BOQ_ANSWER_HAS_AMOUNT');
    expect((await answer(who.commercial, 'Measured again.', 1)).statusCode).toBe(200);
    expect((await answer(who.commercial, 'Twice.', 1)).statusCode).toBe(409);
    expect((await judge(who.commercial, true, 2)).statusCode).toBe(403);
    expect((await judge(who.finance, true, 2)).statusCode).toBe(403);
    expect((await judge(who.consultant, false, 2)).statusCode).toBe(200);
    expect((await answer(who.commercial, 'Measured a third time.', 3)).statusCode).toBe(200);

    await boq.ok(who.commercial, 'POST', `${bill}/submissions`);
    expect(await commentsFor(who.consultant, bill)).toMatchObject([
      { revisionNo: 1, status: 'answered', actions: ['decide'] },
    ]);
    expect((await judge(who.consultant, true, 4)).statusCode).toBe(200);
    expect(await commentsFor(who.commercial, bill)).toMatchObject([
      { status: 'closed', actions: [] },
    ]);
  });
});
