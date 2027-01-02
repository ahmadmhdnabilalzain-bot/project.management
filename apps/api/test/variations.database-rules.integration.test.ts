/**
 * What PostgreSQL itself refuses on the variation tables, whatever the service does (design
 * variations §3.2). Each statement runs as the application role, in the scope of one party.
 */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { PARTY, type PartyKey, PROJECT, scopeOf, TENANT } from './support/contract-fixtures.js';
import { type ContractWorld, ids, refusal, startContractWorld } from './support/contract-world.js';

const DENIED = '42501';
const CHECK = '23514';
/** Parties of the project that stand outside the money of the main contract. */
const CONSULTANTS = ['supervision', 'costConsultant', 'pmc', 'leadConsultant'] as const;

let world: ContractWorld;

beforeAll(async () => {
  world = await startContractWorld();
}, 240_000);

afterAll(async () => {
  await world.postgres.stop();
});

/** The organisation of a seeded participant carries the same id. */
const as = <T>(who: PartyKey, work: (tx: TenantTransaction) => Promise<T>) =>
  world.database.withScope({ ...scopeOf(PARTY[who]), partyOrgId: PARTY[who] }, work);

const rows = async (who: PartyKey, statement: SQL) =>
  (await as(who, (tx) => tx.execute(statement))).rows;

const refused = async (who: PartyKey, statement: SQL) => (await refusal(rows(who, statement))).code;

const insertVariation = (id: string, author: PartyKey) => sql`
  insert into variations (id, tenant_id, project_id, contract_id, title_en, lang, origin, cause,
                          raised_by_org_id, raised_by_participant_id, created_by)
  values (${id}, ${TENANT}, ${PROJECT}, ${ids.main}, 'Wall', 'en', 'contractor_request',
          'scope_change', ${PARTY[author]}, ${PARTY[author]}, ${randomUUID()})`;

const insertPrice = (id: string, author: PartyKey) => sql`
  insert into variation_commercial (tenant_id, project_id, contract_id, variation_id, currency,
                                    quoted_minor, updated_by_participant_id)
  values (${TENANT}, ${PROJECT}, ${ids.main}, ${id}, 'AED', 100, ${PARTY[author]})`;

const insertEntry = (id: string, author: PartyKey, kind = 'quotation') => sql`
  insert into variation_cost_entries (tenant_id, project_id, contract_id, variation_id, cycle_no,
                                      kind, amount_minor, currency, entered_by_participant_id)
  values (${TENANT}, ${PROJECT}, ${ids.main}, ${id}, 1, ${kind}, 100, 'AED', ${PARTY[author]})`;

const insertPolicy = (author: PartyKey) => sql`
  insert into contract_approval_policies (tenant_id, project_id, contract_id, currency,
                                          set_by_participant_id)
  values (${TENANT}, ${PROJECT}, ${ids.main}, 'AED', ${PARTY[author]})`;

const set = (id: string, assignment: SQL) =>
  sql`update variations set ${assignment} where id = ${id} returning id`;

async function draft(): Promise<string> {
  const id = randomUUID();
  await rows('mainContractor', insertVariation(id, 'mainContractor'));
  return id;
}

async function submitted(): Promise<string> {
  const id = await draft();
  await rows('mainContractor', insertPrice(id, 'mainContractor'));
  await rows(
    'mainContractor',
    set(
      id,
      sql`status = 'proposal_submitted', ref = ${`VAR-${id}`}, shared_at = now(), submitted_at = now()`,
    ),
  );
  return id;
}

describe('the register row', () => {
  it('is written by the contractor of the main contract alone', async () => {
    for (const who of ['developer', 'mepContractor', ...CONSULTANTS] as const) {
      expect(await refused(who, insertVariation(randomUUID(), who)), who).toBe(DENIED);
    }
    const id = await draft();
    await rows('mainContractor', set(id, sql`shared_at = now()`));
    for (const who of ['developer', 'mepContractor', ...CONSULTANTS] as const) {
      expect(await rows(who, set(id, sql`description = 'Changed'`)), who).toEqual([]);
    }
  });

  it('is hidden from every other company while it is a draft', async () => {
    const id = await draft();
    const find = sql`select id from variations where id = ${id}`;
    for (const who of ['developer', ...CONSULTANTS] as const) {
      expect(await rows(who, find), who).toEqual([]);
    }
    await rows('mainContractor', set(id, sql`shared_at = now()`));
    for (const who of ['developer', ...CONSULTANTS] as const) {
      expect(await rows(who, find), who).toHaveLength(1);
    }
  });

  it('keeps its placement and its author', async () => {
    const id = await draft();
    for (const change of [
      sql`contract_id = ${ids.mep}`,
      sql`origin = 'owner_request'`,
      sql`raised_by_org_id = ${PARTY.developer}`,
    ]) {
      expect(await refused('mainContractor', set(id, change))).toBe(DENIED);
    }
  });

  it('keeps its history once sent or withdrawn', async () => {
    const id = await submitted();
    for (const change of [
      sql`shared_at = null`,
      sql`ref = 'VAR-OTHER'`,
      sql`title_en = 'Another'`,
      sql`time_effect_days_claimed = 9`,
      sql`has_cost = false`,
    ]) {
      expect(await refused('mainContractor', set(id, change))).toBe(CHECK);
    }
    await rows('mainContractor', set(id, sql`status = 'withdrawn'`));
    expect(await refused('mainContractor', set(id, sql`status = 'draft'`))).toBe(CHECK);
  });

  it('stays shown from the first moment, whatever its status', async () => {
    const id = await draft();
    await rows('mainContractor', set(id, sql`shared_at = now()`));
    // A shared draft: no other rule asks for the date, so only this one keeps it.
    for (const change of [sql`shared_at = null`, sql`shared_at = now() + interval '1 day'`]) {
      expect(await refused('mainContractor', set(id, change))).toBe(CHECK);
    }
  });

  it('stays private when it was withdrawn as a draft', async () => {
    const id = await draft();
    await rows('mainContractor', set(id, sql`status = 'withdrawn'`));
    expect(await refused('mainContractor', set(id, sql`shared_at = now()`))).toBe(CHECK);
  });

  it('says there is a price only when there is one', async () => {
    const id = await draft();
    expect(await refused('mainContractor', set(id, sql`has_cost = true`))).toBe(CHECK);
    await rows('mainContractor', insertPrice(id, 'mainContractor'));
    expect(
      await rows('mainContractor', sql`select has_cost from variations where id = ${id}`),
    ).toEqual([{ has_cost: true }]);
  });
});

describe('the price rows', () => {
  it('are written by the contractor alone, and read by no consultant', async () => {
    const id = await draft();
    await rows('mainContractor', set(id, sql`shared_at = now()`));
    for (const who of ['developer', ...CONSULTANTS] as const) {
      expect(await refused(who, insertPrice(id, who)), who).toBe(DENIED);
      expect(await refused(who, insertEntry(id, who)), who).toBe(DENIED);
    }
    await rows('mainContractor', insertPrice(id, 'mainContractor'));
    await rows('mainContractor', insertEntry(id, 'mainContractor'));
    await rows('mainContractor', set(id, sql`status = 'proposal_submitted', submitted_at = now()`));
    for (const table of ['variation_commercial', 'variation_cost_entries']) {
      const find = sql.raw(`select 1 from ${table} where variation_id = '${id}'`);
      expect(await rows('developer', find), table).toHaveLength(1);
      for (const who of [...CONSULTANTS, 'mepContractor'] as const) {
        expect(await rows(who, find), `${who} ${table}`).toEqual([]);
      }
    }
  });

  it('are hidden from the employer while the variation is a draft', async () => {
    const id = await draft();
    await rows('mainContractor', insertPrice(id, 'mainContractor'));
    const find = sql`select 1 from variation_commercial where variation_id = ${id}`;
    expect(await rows('developer', find)).toEqual([]);
  });

  it('show no ledger line of a private draft, not even the estimate', async () => {
    const id = await draft();
    await rows('mainContractor', insertPrice(id, 'mainContractor'));
    await rows('mainContractor', insertEntry(id, 'mainContractor', 'estimate'));
    const find = sql`select 1 from variation_cost_entries where variation_id = ${id}`;
    expect(await rows('mainContractor', find)).toHaveLength(1);
    expect(await rows('developer', find)).toEqual([]);
  });

  it('are closed once submitted, and a ledger line is never rewritten', async () => {
    const id = await submitted();
    const raise = sql`update variation_commercial set quoted_minor = 200
                       where variation_id = ${id} returning 1`;
    expect(await rows('mainContractor', raise)).toEqual([]);
    expect(await refused('mainContractor', insertEntry(id, 'mainContractor'))).toBe(DENIED);
    for (const statement of [
      sql`update variation_cost_entries set amount_minor = 1`,
      sql`delete from variation_cost_entries`,
      sql`delete from variation_commercial`,
      sql`delete from variations`,
    ]) {
      expect(await refused('mainContractor', statement)).toBe(DENIED);
    }
  });
});

describe('the approval policy', () => {
  it('is written by the employer alone and read by the two parties', async () => {
    for (const who of ['mainContractor', ...CONSULTANTS] as const) {
      expect(await refused(who, insertPolicy(who)), who).toBe(DENIED);
    }
    await rows('developer', insertPolicy('developer'));
    const find = sql`select 1 from contract_approval_policies where contract_id = ${ids.main}`;
    expect(await rows('mainContractor', find)).toHaveLength(1);
    for (const who of CONSULTANTS) expect(await rows(who, find), who).toEqual([]);
    const raise = sql`update contract_approval_policies set engineer_authority_minor = 5 returning 1`;
    expect(await rows('mainContractor', raise)).toEqual([]);
  });
});

describe('a variation in review', () => {
  const approve = sql`status = 'approved', decided_at = now()`;

  async function inReview(): Promise<string> {
    const id = await submitted();
    await rows('mainContractor', set(id, sql`status = 'under_assessment'`));
    return id;
  }

  it('is never answered by the company that raised it', async () => {
    const id = await inReview();
    for (const change of [approve, sql`status = 'rejected'`, sql`status = 'returned'`]) {
      expect(await refused('mainContractor', set(id, change))).toBe(CHECK);
    }
  });

  it('is changed by a reviewer in its status alone', async () => {
    const id = await inReview();
    for (const change of [
      sql`status = 'awaiting_owner', description = 'Theirs'`,
      sql`time_effect_days_claimed = 1`,
      sql`owner_approval_required = false`,
    ]) {
      expect(await refused('supervision', set(id, change))).toBe(CHECK);
    }
    // Nor out of review by a side door.
    for (const change of [sql`status = 'draft'`, sql`status = 'withdrawn'`]) {
      expect(await refused('supervision', set(id, change))).toBe(CHECK);
    }
    expect(await rows('supervision', set(id, sql`status = 'awaiting_owner'`))).toHaveLength(1);
  });

  it('is refused by the reviewer guard itself when a reviewer touches more', async () => {
    // Other rules keep these columns too; the guard of the reviewer answers first, by name.
    const id = await inReview();
    const change = set(id, sql`title_en = 'Theirs'`);
    await expect(
      rows('supervision', change).catch((error: unknown) => {
        throw (error as Error).cause;
      }),
    ).rejects.toThrow('a reviewer changes the status and nothing else');
  });

  it('shows the client no working price once it is sent back or recalled', async () => {
    const price = (id: string) =>
      sql`select 1 from variation_commercial where variation_id = ${id}`;
    for (const [who, status] of [
      ['supervision', 'returned'],
      ['developer', 'rejected'],
    ] as const) {
      const id = await inReview();
      expect(await rows('developer', price(id)), status).toHaveLength(1);
      await rows(who, set(id, sql`status = ${status}`));
      expect(await rows('developer', price(id)), status).toEqual([]);
      expect(await rows('mainContractor', price(id)), status).toHaveLength(1);
    }
    const recalled = await submitted();
    await rows('mainContractor', set(recalled, sql`status = 'draft'`));
    expect(await rows('developer', price(recalled))).toEqual([]);
  });

  it('is rejected by the employer alone once it carries a price', async () => {
    const id = await inReview();
    expect(await refused('supervision', set(id, sql`status = 'rejected'`))).toBe(CHECK);
    expect(await rows('developer', set(id, sql`status = 'rejected'`))).toHaveLength(1);
  });

  it('keeps saying it carries a price after it is sent back', async () => {
    const id = await inReview();
    await rows('developer', set(id, sql`status = 'returned'`));

    expect(await refused('mainContractor', set(id, sql`has_cost = false`))).toBe(CHECK);
  });

  it('is approved by the employer alone, and always with its date', async () => {
    const id = await inReview();
    expect(await refused('supervision', set(id, approve))).toBe(CHECK);
    expect(await refused('developer', set(id, sql`status = 'approved'`))).toBe(CHECK);
    expect(await rows('developer', set(id, approve))).toHaveLength(1);
    expect(await refused('mainContractor', set(id, sql`description = 'After'`))).toBe(CHECK);
  });

  it('is out of reach of a company that is not on the contract, and of a reviewer before it', async () => {
    const id = await inReview();
    const move = sql`status = 'awaiting_owner'`;
    for (const who of ['mepContractor', 'costConsultant'] as const) {
      expect(await rows(who, set(id, move)), who).toEqual([]);
    }
    const early = await submitted();
    expect(await rows('supervision', set(early, move))).toEqual([]);
  });
});

describe('a suspended employer', () => {
  const setStatus = (status: string) =>
    world.postgres.adminPool.query(`update participants set status = $1 where id = $2`, [
      status,
      PARTY.developer,
    ]);

  it('reads the approval policy and writes it no more', async () => {
    await setStatus('suspended');
    try {
      const find = sql`select 1 from contract_approval_policies where contract_id = ${ids.main}`;
      expect(await rows('developer', find)).toHaveLength(1);
      const raise = sql`update contract_approval_policies set engineer_authority_minor = 7
                         where contract_id = ${ids.main} returning 1`;
      expect(await rows('developer', raise)).toEqual([]);
      const again = sql`insert into contract_approval_policies
          (tenant_id, project_id, contract_id, currency, set_by_participant_id)
        values (${TENANT}, ${PROJECT}, ${ids.mep}, 'AED', ${PARTY.developer})`;
      expect(await refused('developer', again)).toBe(DENIED);
    } finally {
      await setStatus('active');
    }
  });
});

describe('the course of a variation', () => {
  const to = (id: string, status: string) => set(id, sql`status = ${status}`);

  async function notified(): Promise<string> {
    const id = await draft();
    await rows('mainContractor', set(id, sql`status = 'notified', shared_at = now()`));
    return id;
  }

  it('goes back only by a recall, and never to a warning', async () => {
    const warned = await notified();
    expect(await refused('mainContractor', to(warned, 'draft'))).toBe(CHECK);
    const sent = await submitted();
    expect(await refused('mainContractor', to(sent, 'notified'))).toBe(CHECK);
    expect(await refused('mainContractor', to(sent, 'returned'))).toBe(CHECK);
    expect(await rows('mainContractor', to(sent, 'draft'))).toHaveLength(1);
    // Recalled: a draft again, and what was sent is still a fact.
    for (const change of [
      sql`awareness_date = '2026-01-01'`,
      sql`owner_approval_required = false`,
      sql`submitted_at = null`,
    ]) {
      expect(await refused('mainContractor', set(sent, change))).toBe(CHECK);
    }
    expect(await rows('mainContractor', to(sent, 'withdrawn'))).toHaveLength(1);
  });

  it('takes a submission date from a submission alone', async () => {
    // A date without a submission would open the working quotation to the employer.
    const id = await notified();
    expect(await refused('mainContractor', set(id, sql`submitted_at = now()`))).toBe(CHECK);
    expect(
      await refused('mainContractor', set(id, sql`status = 'withdrawn', submitted_at = now()`)),
    ).toBe(CHECK);
  });

  it('keeps the working price from the other side once it is open again', async () => {
    const id = await draft();
    await rows('mainContractor', insertPrice(id, 'mainContractor'));
    await rows(
      'mainContractor',
      set(id, sql`status = 'proposal_submitted', shared_at = now(), submitted_at = now()`),
    );
    const price = sql`select 1 from variation_commercial where variation_id = ${id}`;
    expect(await rows('developer', price)).toHaveLength(1);
    await rows('mainContractor', set(id, sql`status = 'draft'`));
    expect(await rows('developer', price)).toEqual([]);
    expect(await rows('mainContractor', price)).toHaveLength(1);
  });

  it('keeps, once submitted, what the submission fixed', async () => {
    const id = await submitted();
    for (const change of [
      sql`owner_approval_required = false`,
      sql`submitted_at = now() + interval '1 day'`,
      sql`awareness_date = '2026-01-01'`,
      sql`early_warning_served_on = '2026-01-01'`,
      sql`early_warning_served_to = 'both'`,
      sql`title_en = 'Other'`,
    ]) {
      expect(await refused('mainContractor', set(id, change))).toBe(CHECK);
    }
  });

  it('starts as a draft without a price', async () => {
    for (const [column, value] of [
      ['has_cost', sql`true`],
      ['status', sql`'notified'`],
      ['submitted_at', sql`now()`],
    ] as const) {
      const insert = sql`
        insert into variations (id, tenant_id, project_id, contract_id, title_en, lang, origin,
                                cause, raised_by_org_id, raised_by_participant_id, created_by,
                                ${sql.raw(column)})
        values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${ids.main}, 'Wall', 'en',
                'contractor_request', 'scope_change', ${PARTY.mainContractor},
                ${PARTY.mainContractor}, ${randomUUID()}, ${value})`;
      expect(await refused('mainContractor', insert), column).toBe(CHECK);
    }
  });
});

describe('the cost ledger', () => {
  it('is not changed or removed even by the owner of the table', async () => {
    const id = await draft();
    await rows('mainContractor', insertPrice(id, 'mainContractor'));
    await rows('mainContractor', insertEntry(id, 'mainContractor'));
    for (const statement of [
      'update variation_cost_entries set amount_minor = 1',
      'delete from variation_cost_entries',
    ]) {
      await expect(world.postgres.adminPool.query(statement)).rejects.toMatchObject({
        code: CHECK,
      });
    }
  });

  it('is written in the writer’s own name', async () => {
    const id = await draft();
    const forged = sql`
      insert into variation_cost_entries (tenant_id, project_id, contract_id, variation_id,
        cycle_no, kind, amount_minor, currency, entered_by_participant_id)
      values (${TENANT}, ${PROJECT}, ${ids.main}, ${id}, 1, 'quotation', 100, 'AED',
              ${PARTY.developer})`;
    expect(await refused('mainContractor', forged)).toBe(DENIED);
  });

  it('shows the other side only the estimate until the submission', async () => {
    const id = await draft();
    await rows('mainContractor', insertPrice(id, 'mainContractor'));
    await rows('mainContractor', insertEntry(id, 'mainContractor'));
    await rows('mainContractor', set(id, sql`status = 'notified', shared_at = now()`));
    const price = sql`select 1 from variation_commercial where variation_id = ${id}`;
    const entries = sql`select kind from variation_cost_entries where variation_id = ${id}`;
    expect(await rows('developer', price)).toEqual([]);
    expect(await rows('developer', entries)).toEqual([]);
    await rows('mainContractor', set(id, sql`status = 'proposal_submitted', submitted_at = now()`));
    expect(await rows('developer', price)).toHaveLength(1);
    expect(await rows('developer', entries)).toHaveLength(1);
  });
});
