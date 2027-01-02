/**
 * The tables of a bill's review, as the application's own database role uses them (P-BOQ2): who
 * reads a frozen price, who may write one, what stays as it was sent, and whose turn a comment is.
 */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BILL,
  COMMENT,
  CONTRACT,
  ITEM,
  PROJECT,
  REVISION,
  startBoqReviewWorld,
  TENANT,
} from './support/boq-review-world.js';
import type { Person } from './support/seats.js';

let world: Awaited<ReturnType<typeof startBoqReviewWorld>>;
let who: typeof world.who;
const as = (person: Person, statement: SQL) => world.as(person, statement);

const refusal = async (attempt: Promise<unknown>): Promise<string> => {
  const error = await attempt.then(
    () => null,
    (caught: unknown) => caught as Error,
  );
  expect(error, 'the statement was accepted').not.toBeNull();
  return `${error?.message ?? ''} ${(error?.cause as Error | undefined)?.message ?? ''}`;
};

const agreedPrice = (rateMinor = 38500, revisionId = REVISION) => sql`insert into boq_agreed_price
  (item_id, tenant_id, project_id, contract_id, bill_id, revision_id, currency, rate_minor)
  values (${ITEM}, ${TENANT}, ${PROJECT}, ${CONTRACT}, ${BILL}, ${revisionId}, 'AED', ${rateMinor})`;

const moveTo = (status: string) =>
  sql`update boq_revision set status = ${status} where id = ${REVISION} returning id`;

/** The submit of a revision: its prices are frozen and it leaves draft, in one transaction. */
const submit = (person: Person, price: SQL = agreedPrice()) =>
  world.inScope(person, async (tx) => {
    await tx.execute(price);
    await tx.execute(moveTo('submitted'));
  });

beforeAll(async () => {
  world = await startBoqReviewWorld();
  who = world.who;
}, 180_000);

afterAll(async () => {
  await world.stop();
});

describe('a frozen price', () => {
  it('is written only as part of sending the revision', async () => {
    expect(await refusal(as(who.owner, agreedPrice()))).toContain(
      'with the revision it belongs to',
    );
  });

  it('is the working price, of the revision the item is in', async () => {
    expect(await refusal(submit(who.owner, agreedPrice(1)))).toContain('the working price');
    expect(await refusal(submit(who.owner, agreedPrice(38500, randomUUID())))).toContain(
      'only a draft',
    );
  });

  it('is not written by the employer, who may only read it', async () => {
    // A draft is not the employer's to read, and so not to freeze from.
    expect(await refusal(as(who.employer, agreedPrice()))).toContain('only a draft');
  });

  it('is written by the company that owns the bill when it sends the revision', async () => {
    await submit(who.owner);
  });

  it('is read by the two contracting parties and nobody else', async () => {
    const read = sql`select rate_minor from boq_agreed_price`;
    expect(await as(who.owner, read)).toHaveLength(1);
    expect(await as(who.employer, read)).toHaveLength(1);
    expect(await as(who.consultant, read)).toHaveLength(0);
    expect(await as(who.outsider, read)).toHaveLength(0);
  });

  it('is never changed or removed', async () => {
    for (const statement of [
      sql`update boq_agreed_price set rate_minor = 1`,
      sql`delete from boq_agreed_price`,
    ]) {
      expect(await refusal(as(who.owner, statement))).toContain('permission denied');
    }
  });
});

describe('a comment of the review', () => {
  const raise = (person: Person, by: Person) =>
    as(
      person,
      sql`insert into boq_review_comment
            (id, tenant_id, project_id, bill_id, revision_id, body, raised_by_org_id, raised_by)
          values (${COMMENT}, ${TENANT}, ${PROJECT}, ${BILL}, ${REVISION}, 'Check the level',
                  ${by.organisationId}, ${by.userId})`,
    );
  const answer = (person: Person) =>
    as(
      person,
      sql`update boq_review_comment set status = 'answered', answer = 'Corrected',
            answered_by = ${person.userId}, answered_at = now() returning id`,
    );
  const turn = (person: Person, status: 'closed' | 'open') =>
    as(person, sql`update boq_review_comment set status = ${status} returning id`);

  it("is not raised in another company's name", async () => {
    expect(await refusal(raise(who.owner, who.consultant))).toContain('raised open, by the caller');
    await raise(who.consultant, who.consultant);
  });

  it('is answered only by the company that owns the bill', async () => {
    expect(await refusal(answer(who.consultant))).toContain('does not take that change');
    expect(await refusal(turn(who.consultant, 'closed'))).toContain('does not take that change');
    expect(await answer(who.owner)).toHaveLength(1);
  });

  it('is sent back or closed only by the company that raised it, and stays closed', async () => {
    expect(await refusal(turn(who.owner, 'closed'))).toContain('does not take that change');
    expect(await turn(who.consultant, 'open')).toHaveLength(1);
    await answer(who.owner);
    expect(await turn(who.consultant, 'closed')).toHaveLength(1);
    expect(await refusal(turn(who.consultant, 'open'))).toContain('does not take that change');
  });

  it('on a price is hidden from a consultant', async () => {
    await as(
      who.employer,
      sql`insert into boq_review_price_comment
            (id, tenant_id, project_id, bill_id, revision_id, contract_id, body,
             raised_by_org_id, raised_by)
          values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${BILL}, ${REVISION}, ${CONTRACT},
                  'High', ${who.employer.organisationId}, ${who.employer.userId})`,
    );
    const read = sql`select id from boq_review_price_comment`;
    expect(await as(who.owner, read)).toHaveLength(1);
    expect(await as(who.consultant, read)).toHaveLength(0);
  });
});

describe('a revision that was sent', () => {
  it('takes no new item, change or removal', async () => {
    for (const statement of [
      sql`update boq_item set quantity = 11 where id = ${ITEM}`,
      sql`delete from boq_item where id = ${ITEM}`,
      sql`insert into boq_item (id, tenant_id, project_id, bill_id, revision_id, sort_no, item_no,
             description_en, unit, quantity, kind, lineage_id)
          values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${BILL}, ${REVISION}, 2, 'A.2', 'x',
                  'm3', 1, 'measured', ${randomUUID()})`,
    ]) {
      expect(await refusal(as(who.owner, statement))).toContain('only a draft revision');
    }
  });

  it('never goes back to draft, whoever asks', async () => {
    for (const person of [who.owner, who.employer, who.consultant]) {
      expect(await refusal(as(person, moveTo('draft')))).toContain('does not move');
    }
  });

  it('is not approved by its own company or by the consultant', async () => {
    for (const person of [who.owner, who.consultant]) {
      expect(await refusal(as(person, moveTo('approved')))).toContain('does not move');
    }
  });

  it('keeps the contract it was sent under, also for the company that owns the bill', async () => {
    for (const person of [who.owner, who.consultant]) {
      const detach = sql`update boq_bill set contract_id = null where id = ${BILL}`;
      expect(await refusal(as(person, detach))).toContain('the contract of a bill stands');
    }
  });

  it('is approved by the employer of the contract', async () => {
    expect(await as(who.employer, moveTo('approved'))).toHaveLength(1);
  });

  it('is opened only by the company that owns the bill, and as a draft', async () => {
    const open = (status: string) =>
      sql`insert into boq_revision (id, tenant_id, project_id, bill_id, revision_no, status)
          values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${BILL}, 2, ${status})`;
    expect(await refusal(as(who.consultant, open('draft')))).toContain('opened as a draft');
    expect(await refusal(as(who.owner, open('approved')))).toContain('opened as a draft');
    await as(who.owner, open('draft'));
  });

  it('shows the consultant what was sent and never the draft being worked on', async () => {
    const numbers = sql`select revision_no from boq_revision order by revision_no`;
    expect(await as(who.consultant, numbers)).toEqual([{ revision_no: 1 }]);
    expect(await as(who.owner, numbers)).toEqual([{ revision_no: 1 }, { revision_no: 2 }]);
    const [draft] = await as(who.owner, sql`select id from boq_revision where revision_no = 2`);
    await as(
      who.owner,
      sql`insert into boq_item (id, tenant_id, project_id, bill_id, revision_id, sort_no, item_no,
             description_en, unit, quantity, kind, lineage_id)
          values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${BILL}, ${draft?.['id']}, 1, 'B.1',
                  'Not yet sent', 'm3', 1, 'measured', ${randomUUID()})`,
    );
    await as(
      who.owner,
      sql`insert into boq_section
             (id, tenant_id, project_id, bill_id, revision_id, sort_no, code, title)
          values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${BILL}, ${draft?.['id']}, 9, 'Z',
                  'Not yet sent')`,
    );
    const sections = sql`select code from boq_section where code = 'Z'`;
    expect(await as(who.consultant, sections)).toEqual([]);
    expect(await as(who.owner, sections)).toHaveLength(1);
    const items = sql`select item_no from boq_item order by item_no`;
    expect(await as(who.consultant, items)).toEqual([{ item_no: 'A.1' }]);
    expect(await as(who.owner, items)).toHaveLength(2);
  });

  it('is waited for: a change made while it is being sent is refused', async () => {
    const [draft] = await as(who.owner, sql`select id from boq_revision where revision_no = 2`);
    const revisionId = String(draft?.['id']);
    const moved = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const sending = world.inScope(who.owner, async (tx) => {
      await tx.execute(sql`update boq_revision set status = 'submitted' where id = ${revisionId}`);
      moved.resolve(undefined);
      await release.promise;
    });
    await moved.promise;
    const change = refusal(
      as(who.owner, sql`update boq_item set quantity = 2 where revision_id = ${revisionId}`),
    );
    await world.blockedStatements(1);
    release.resolve(undefined);
    await sending;
    expect(await change).toContain('only a draft revision');
  });
});
