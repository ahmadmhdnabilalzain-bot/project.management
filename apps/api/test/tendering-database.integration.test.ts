import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { TenderRepository } from '../src/modules/tendering/tendering.repository.js';
import { closeAuthApps } from './support/auth-session-harness.js';
import { addParty, insertHeader } from './support/contract-fixtures.js';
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

/** A change that reads no column, so that the read policy takes no part: the write policy alone. */
const writeBlind = async (participantId: string) =>
  (await as(participantId, (tx) => tx.execute(sql`update tenders set scope_label = 'Direct'`)))
    .rowCount;

/**
 * Puts a participant into a standing no route produces, to show what the database does with it.
 * Replica mode sets aside the triggers and keys that would refuse the change, for this one update.
 */
async function withStanding(participantId: string, change: string, work: () => Promise<void>) {
  const admin = await world.fixture.adminPool.connect();
  const [before] = await world.run<{ party_type: string }>(
    `select party_type from participants where id = $1`,
    [participantId],
  );
  try {
    await admin.query(`set session_replication_role = replica`);
    await admin.query(`update participants set ${change} where id = $1`, [participantId]);
    await work();
  } finally {
    await admin.query(
      `update participants
          set status = 'active', access_mode = 'user', deleted_at = null, party_type = $2
        where id = $1`,
      [participantId, before?.party_type],
    );
    await admin.query(`reset session_replication_role`);
    admin.release();
  }
}

// `supplier` is a type that may hold no login, which the type rule of `participants` asks for.
const RECORD_ONLY = `access_mode = 'record_only', party_type = 'supplier'`;

describe('a participant on a tender who may no longer act', () => {
  it('writes while active, so the refusals below have a cause', async () => {
    expect(await writeBlind(runner.participantId)).toBe(1);
  });

  it('reads but does not write while suspended', async () => {
    await withStanding(runner.participantId, `status = 'suspended'`, async () => {
      expect(await visible(runner.participantId)).toEqual([1, 2]);
      expect(await writeBlind(runner.participantId)).toBe(0);
    });
  });

  it.each([
    ['without a login', RECORD_ONLY],
    ['deleted', `deleted_at = now()`],
  ])('neither reads nor writes once %s', async (_label, change) => {
    await withStanding(runner.participantId, change, async () => {
      expect(await visible(runner.participantId)).toEqual([0, 0]);
      expect(await writeBlind(runner.participantId)).toBe(0);
    });
  });
});

describe('a main contractor who may no longer draft', () => {
  it.each([
    // The type rule would refuse a main contractor without a login, so it is set aside here.
    ['without a login', `access_mode = 'record_only'`],
    ['deleted', `deleted_at = now()`],
  ])('is refused by the database once %s', async (label, change) => {
    const { participantId, contractId } = world.members.otherContractor;
    const rule = 'participants_access_mode_by_type';
    const [{ definition } = { definition: '' }] = await world.run<{ definition: string }>(
      `select pg_get_constraintdef(oid) as definition from pg_constraint where conname = $1`,
      [rule],
    );
    if (label === 'without a login') {
      await world.run(`alter table participants drop constraint ${rule}`);
    }
    try {
      await withStanding(participantId, change, async () => {
        expect(await refusal(as(participantId, insert(contractId)))).toMatch(
          /only an active main contractor/,
        );
      });
    } finally {
      if (label === 'without a login') {
        await world.run(`alter table participants add constraint ${rule} ${definition}`);
      }
    }
  });
});

describe('the parent of a subcontract tender', () => {
  it('is a main contract, not another one the caller is the contractor of', async () => {
    const other = randomUUID();
    const employer = world.members.developer.participantId;
    await as(employer, async (tx) => {
      await insertHeader(tx, other, { kind: 'other' });
      await addParty(tx, other, employer, 'employer');
      await addParty(tx, other, runner.participantId, 'contractor');
    });

    expect(await refusal(as(runner.participantId, insert(other)))).toMatch(
      /main contract on which the caller is the contractor/,
    );
    const answers = await as(runner.participantId, async (tx) => {
      const repository = new TenderRepository();
      const ask = (id: string) =>
        repository.isOwnMainContract(tx, PROJECT, id, runner.participantId);
      return [await ask(other), await ask(runner.contractId)];
    });
    expect(answers).toEqual([false, true]);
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
