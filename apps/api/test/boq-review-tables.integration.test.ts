/**
 * The tables of a bill's review, as the application's own database role uses them (P-BOQ2): who
 * reads a frozen price, who may write one, what stays as it was sent, and whose turn a comment is.
 */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import { seatsOn, type Person } from './support/seats.js';
import { startWorkflowPostgres } from './support/workflow-postgres.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const CONTRACT = randomUUID();
const BILL = randomUUID();
const REVISION = randomUUID();
const ITEM = randomUUID();
const COMMENT = randomUUID();

let fixture: Awaited<ReturnType<typeof startWorkflowPostgres>>;
let database: Database;
/** `owner` is the contractor whose bill it is; all but `outsider` are on the contract or granted. */
let who: Record<'owner' | 'employer' | 'consultant' | 'outsider', Person>;

const admin = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

const as = (person: Person, statement: SQL) =>
  database.withScope(
    {
      tenantId: TENANT,
      projectId: PROJECT,
      participantId: person.participantId,
      partyOrgId: person.organisationId,
    },
    async (tx) => (await tx.execute(statement)).rows,
  );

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
  database.withScope(
    {
      tenantId: TENANT,
      projectId: PROJECT,
      participantId: person.participantId,
      partyOrgId: person.organisationId,
    },
    async (tx) => {
      await tx.execute(price);
      await tx.execute(moveTo('submitted'));
    },
  );

beforeAll(async () => {
  fixture = await startWorkflowPostgres();
  database = fixture.createAppDatabase(2);
  await admin(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await admin(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  const people = seatsOn(admin, TENANT);
  who = {
    owner: await people.seat(PROJECT),
    employer: await people.seat(PROJECT),
    consultant: await people.seat(PROJECT),
    outsider: await people.seat(PROJECT),
  };
  // Only a developer opens a contract with no parent.
  await admin(`update organisations set party_types = array['developer'] where id = $1`, [
    who.employer.organisationId,
  ]);
  await admin(`update participants set party_type = 'developer' where id = $1`, [
    who.employer.participantId,
  ]);
  await seedContract();
  await seedBill();
  await admin(
    `insert into boq_revision (id, tenant_id, project_id, bill_id, revision_no)
     values ($1, $2, $3, $4, 1)`,
    [REVISION, TENANT, PROJECT, BILL],
  );
  await admin(
    `insert into boq_item (id, tenant_id, project_id, bill_id, revision_id, sort_no, item_no,
                           description_en, unit, quantity, kind, lineage_id)
     values ($1, $2, $3, $4, $5, 1, 'A.1', 'Blinding', 'm3', 10, 'measured', $1)`,
    [ITEM, TENANT, PROJECT, BILL, REVISION],
  );
  await admin(
    `insert into boq_item_price (item_id, tenant_id, project_id, bill_id, owner_org_id, currency,
                                 rate_minor, updated_by)
     values ($1, $2, $3, $4, $5, 'AED', 38500, $6)`,
    [ITEM, TENANT, PROJECT, BILL, who.owner.organisationId, who.owner.userId],
  );
}, 180_000);

afterAll(async () => {
  await fixture.stop();
});

async function seedContract(): Promise<void> {
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
              set_config('app.participant_id', $3, true)`,
      [TENANT, PROJECT, who.employer.participantId],
    );
    await client.query(
      `insert into contract (id, tenant_id, project_id, kind, reference) values ($1, $2, $3, 'main', 'C-1')`,
      [CONTRACT, TENANT, PROJECT],
    );
    for (const [person, role] of [
      [who.employer, 'employer'],
      [who.owner, 'contractor'],
      [who.consultant, 'engineer'],
    ] as const) {
      await client.query(
        `insert into contract_party (tenant_id, project_id, contract_id, participant_id, role)
         values ($1, $2, $3, $4, $5)`,
        [TENANT, PROJECT, CONTRACT, person.participantId, role],
      );
    }
    await client.query('commit');
  } finally {
    client.release();
  }
}

/** One transaction: a bill without its originator grant is refused at commit. */
async function seedBill(): Promise<void> {
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into boq_bill (id, tenant_id, project_id, owner_org_id, contract_id, title, created_by)
       values ($1, $2, $3, $4, $5, 'Bill', $6)`,
      [BILL, TENANT, PROJECT, who.owner.organisationId, CONTRACT, who.owner.userId],
    );
    for (const person of [who.owner, who.employer, who.consultant]) {
      await client.query(
        `insert into record_party_grant
           (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
         values ($1, $2, 'boq_bill', $3, $4, $5, $6)`,
        [
          TENANT,
          PROJECT,
          BILL,
          person.organisationId,
          person === who.owner ? 'originator' : 'copy',
          who.owner.organisationId,
        ],
      );
    }
    await client.query('commit');
  } finally {
    client.release();
  }
}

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
    // The employer cannot read the working price it would have to repeat.
    expect(await refusal(as(who.employer, agreedPrice()))).toContain('the working price');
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
});
