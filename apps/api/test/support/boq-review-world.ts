/**
 * A bill under a contract in a real database, and who is who around it: for the tests of the
 * tables of a bill's review, which act as the application's own database role.
 */
import { randomUUID } from 'node:crypto';
import type { SQL } from 'drizzle-orm';
import { expect } from 'vitest';
import type { Database } from '../../src/platform/database/database.js';
import { seatsOn, type Person } from './seats.js';
import { startWorkflowPostgres } from './workflow-postgres.js';

export const TENANT = randomUUID();
export const PROJECT = randomUUID();
export const CONTRACT = randomUUID();
export const BILL = randomUUID();
export const REVISION = randomUUID();
export const ITEM = randomUUID();
export const COMMENT = randomUUID();

/** `owner` is the contractor whose bill it is; all but `outsider` are on the contract or granted. */
export type ReviewSeat = 'owner' | 'employer' | 'consultant' | 'outsider';

let fixture: Awaited<ReturnType<typeof startWorkflowPostgres>>;
let database: Database;
let who: Record<ReviewSeat, Person>;

const admin = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

const scopeOf = (person: Person) => ({
  tenantId: TENANT,
  projectId: PROJECT,
  participantId: person.participantId,
  partyOrgId: person.organisationId,
});

export async function startBoqReviewWorld() {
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
  return {
    who,
    as,
    admin,
    inScope: <T>(person: Person, work: Parameters<typeof database.withScope<T>>[1]) =>
      database.withScope(scopeOf(person), work),
    blockedStatements,
    stop: () => fixture.stop(),
  };
}

const as = (person: Person, statement: SQL) =>
  database.withScope(scopeOf(person), async (tx) => (await tx.execute(statement)).rows);

/** Waits until the database shows `count` statements blocked on a lock. */
async function blockedStatements(count: number): Promise<void> {
  await expect
    .poll(
      async () => {
        const { rows } = await admin(
          `select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock'`,
        );
        return (rows as { n: number }[])[0]?.n;
      },
      { timeout: 10_000 },
    )
    .toBe(count);
}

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
