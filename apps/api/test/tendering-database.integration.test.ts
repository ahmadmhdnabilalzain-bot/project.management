import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { closeAuthApps } from './support/auth-session-harness.js';
import {
  draft,
  type Member,
  PROJECT,
  provisionTenderWorld,
  subcontract,
  TENANT,
  type TenderWorld,
} from './support/tender-world.js';

/** The rules of a subcontract tender that hold with no service in the way (RULINGS §18). */
let world: TenderWorld;
let runner: Member;
let tenderId: string;

beforeAll(async () => {
  world = await provisionTenderWorld();
  runner = world.members.runner;
  const response = await draft(runner, subcontract(runner));
  expect(response.statusCode, response.body).toBe(201);
  tenderId = response.json<{ id: string }>().id;
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const as = <T>(
  participantId: string,
  work: (tx: TenantTransaction) => Promise<T>,
  projectId: string = PROJECT,
): Promise<T> => world.database.withScope({ tenantId: TENANT, projectId, participantId }, work);

const insert = (contractId: string) => (tx: TenantTransaction) =>
  tx.execute(sql`
    insert into tenders (tenant_id, project_id, kind, parent_contract_id, title_en)
    values (${TENANT}, ${PROJECT}, 'subcontract', ${contractId}, 'Direct')`);

/** The driver error inside the query builder's wrapper. */
const refusal = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
  } catch (error) {
    const { cause } = error as { cause?: { message?: string } };
    return cause?.message ?? (error as Error).message;
  }
  throw new Error('the database accepted the write');
};

const visible = async (participantId: string, projectId: string = PROJECT) =>
  as(
    participantId,
    async (tx) => {
      const headers = await tx.execute(sql`select id from tenders`);
      const parties = await tx.execute(sql`select tender_id from tender_party`);
      return [headers.rows.length, parties.rows.length];
    },
    projectId,
  );

describe('who the database lets create a tender', () => {
  it.each(['developer', 'pmc', 'consultant'] as const)('refuses the %s', async (key) => {
    const work = as(world.members[key].participantId, insert(runner.contractId));

    expect(await refusal(work)).toMatch(/only an active main contractor/);
  });

  it('refuses a main contractor under a contract that is not its own', async () => {
    const work = as(runner.participantId, insert(world.members.otherContractor.contractId));

    expect(await refusal(work)).toMatch(/main contract on which the caller is the contractor/);
  });

  it.each([
    ['suspended', `status = 'suspended'`],
    ['an enabling contractor', `party_type = 'enabling_contractor'`],
  ])('refuses a contractor that is %s', async (_label, change) => {
    const { participantId, contractId } = world.members.otherContractor;
    const set = (assignment: string) =>
      world.run(`update participants set ${assignment} where id = $1`, [participantId]);
    await set(change);
    try {
      expect(await refusal(as(participantId, insert(contractId)))).toMatch(
        /only an active main contractor/,
      );
    } finally {
      await set(`status = 'active', party_type = 'main_contractor'`);
    }
  });

  it('refuses a transaction without a participant', async () => {
    const work = world.database.withScope(
      { tenantId: TENANT, projectId: PROJECT },
      insert(runner.contractId),
    );

    expect(await refusal(work)).toMatch(/context is required/);
  });
});

describe('who the database shows a tender to', () => {
  it('shows it to the participant on it', async () => {
    expect(await visible(runner.participantId)).toEqual([1, 2]);
  });

  it.each(['developer', 'pmc', 'consultant', 'otherContractor'] as const)(
    'shows the %s no header and no party row',
    async (key) => {
      expect(await visible(world.members[key].participantId)).toEqual([0, 0]);
    },
  );

  it('shows nothing under another project, another tenant or no participant', async () => {
    expect(await visible(runner.participantId, randomUUID())).toEqual([0, 0]);
    const ask = sql`select public.is_tender_member(${tenderId}) as member`;
    const member = async (scope: { tenantId: string; participantId?: string }) =>
      world.database.withScope(
        { projectId: PROJECT, ...scope },
        async (tx) => (await tx.execute(ask)).rows[0]?.['member'],
      );

    expect(await member({ tenantId: TENANT, participantId: runner.participantId })).toBe(true);
    expect(await member({ tenantId: randomUUID(), participantId: runner.participantId })).toBe(
      false,
    );
    expect(await member({ tenantId: TENANT })).toBe(false);
  });

  it('hides it by the membership policy and by nothing weaker', async () => {
    const outsider = world.members.developer.participantId;
    const [policy] = await world.run<{ qual: string }>(
      `select qual from pg_policies where tablename = 'tenders' and policyname = 'tender_membership'`,
    );
    await world.run(`alter policy tender_membership on tenders using (true)`);
    try {
      expect((await visible(outsider))[0]).toBe(1);
    } finally {
      await world.run(
        `alter policy tender_membership on tenders using (${policy?.qual ?? 'false'})`,
      );
    }
    expect((await visible(outsider))[0]).toBe(0);
  });
});

describe('what the application may not write', () => {
  it.each([
    [
      'a membership',
      sql`insert into tender_party (tenant_id, project_id, tender_id, participant_id, role)
          values (${TENANT}, ${PROJECT}, gen_random_uuid(), gen_random_uuid(), 'evaluator')`,
    ],
    ['the removal of a membership', sql`delete from tender_party`],
    ['the deletion of a tender', sql`delete from tenders`],
    ['the kind of a tender', sql`update tenders set kind = 'subcontract'`],
    ['the parent of a tender', sql`update tenders set parent_contract_id = gen_random_uuid()`],
  ])('refuses %s', async (_label, statement) => {
    const work = as(runner.participantId, (tx) => tx.execute(statement));

    expect(await refusal(work)).toMatch(/permission denied/);
  });

  it('refuses a change by a participant that is not on the tender', async () => {
    const result = await as(world.members.developer.participantId, (tx) =>
      tx.execute(sql`update tenders set title_en = 'Seen' where id = ${tenderId}`),
    );

    expect(result.rowCount).toBe(0);
  });
});
