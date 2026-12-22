/**
 * P-CON-1: who reads and writes a contract's money and who edits its header (ADR-0005
 * Amendment 4, RULINGS §6 and §14). Runs on a real PostgreSQL as `pm_app`.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  getContractValue,
  listContracts,
  setContractValue,
} from '../src/modules/contracts/index.js';
import { PARTY, PROJECT, TENANT, type PartyKey } from './support/contract-fixtures.js';
import {
  CONTRACTS,
  ids,
  PARTIES_OF,
  refusal,
  SENTINEL,
  startContractWorld,
  VIEWERS,
  type ContractWorld,
} from './support/contract-world.js';

let postgres: ContractWorld['postgres'];
let database: ContractWorld['database'];
let as: ContractWorld['as'];

beforeAll(async () => {
  ({ postgres, database, as } = await startContractWorld());
});

afterAll(async () => {
  await postgres.stop();
});

describe('contract value: only the two contracting parties read it', () => {
  it.each(VIEWERS)('%s sees exactly the values of the contracts it is a party to', async (who) => {
    const seen = await as(who, async (tx) => {
      const rows = await tx.execute<{ contract_id: string }>(
        sql`select contract_id from contract_commercial`,
      );
      return rows.rows.map((row) => row.contract_id).sort();
    });
    const expected = CONTRACTS.filter((key) => PARTIES_OF[key].includes(who))
      .map((key) => ids[key])
      .sort();
    expect(seen).toEqual(expected);
  });

  it('answers a hidden value and a missing contract the same way', async () => {
    await expect(as('pmc', (tx) => getContractValue(tx, ids.main))).resolves.toBeNull();
    await expect(as('pmc', (tx) => getContractValue(tx, randomUUID()))).resolves.toBeNull();
  });

  it('shows every header to a participant of the project, with no amount in it', async () => {
    const headers = await as('supervision', (tx) => listContracts(tx));
    expect(headers).toHaveLength(CONTRACTS.length);
    expect(JSON.stringify(headers)).not.toContain(SENTINEL.toString());
    expect(Object.keys(headers[0] ?? {}).join()).not.toMatch(/sum|minor|amount|currency/i);
  });

  it('matches no row without a participant', async () => {
    const rows = await database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
      tx.execute(sql`select 1 from contract_commercial`),
    );
    expect(rows.rows).toEqual([]);
  });
});

describe('contract value: only the employer writes it, while active', () => {
  const value = { currency: 'AED', contractSumMinor: 5n, contractSumAedMinor: 5n };

  it('refuses the contractor with 403 and everyone off the money side with 404', async () => {
    await expect(
      as('mainContractor', (tx) => setContractValue(tx, ids.main, value, 1)),
    ).rejects.toMatchObject({ status: 403 });
    for (const who of ['pmc', 'costConsultant', 'supervision', 'mepContractor'] as const) {
      await expect(as(who, (tx) => setContractValue(tx, ids.main, value, 1))).rejects.toMatchObject(
        { status: 404 },
      );
    }
  });

  it('refuses the contractor in the database too, without the port', async () => {
    const updated = await as('mainContractor', (tx) =>
      tx.execute(sql`update contract_commercial set contract_sum_minor = 1, contract_sum_aed_minor = 1
                     where contract_id = ${ids.main} returning 1`),
    );
    expect(updated.rows).toEqual([]);
  });

  it('refuses a stale version and accepts the current one', async () => {
    await expect(
      as('developer', (tx) => setContractValue(tx, ids.mep, value, 7)),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      as('developer', (tx) => setContractValue(tx, ids.mep, value, 1)),
    ).resolves.toMatchObject({ rowVersion: 2 });
    await expect(
      as('developer', (tx) => setContractValue(tx, ids.mep, value)),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('refuses a suspended employer', async () => {
    const suspend = (status: string): Promise<unknown> =>
      postgres.adminPool.query(`update participants set status = $1 where id = $2`, [
        status,
        PARTY.mainContractor,
      ]);
    await suspend('suspended');
    try {
      const updated = await as('mainContractor', (tx) =>
        tx.execute(sql`update contract_commercial set row_version = row_version
                       where contract_id = ${ids.domestic} returning 1`),
      );
      expect(updated.rows).toEqual([]);
    } finally {
      await suspend('active');
    }
  });

  it('lets a suspended employer neither record a value nor edit the header', async () => {
    const suspend = (status: string): Promise<unknown> =>
      postgres.adminPool.query(`update participants set status = $1 where id = $2`, [
        status,
        PARTY.mainContractor,
      ]);
    // Row security is checked before the primary key, so a refused writer never learns of the row.
    const record = () =>
      refusal(
        as('mainContractor', (tx) =>
          tx.execute(sql`
            insert into contract_commercial (tenant_id, project_id, contract_id, currency, contract_sum_minor, contract_sum_aed_minor, set_by_participant_id)
            values (${TENANT}, ${PROJECT}, ${ids.domestic}, 'AED', 1, 1, ${PARTY.mainContractor})`),
        ),
      );
    const editHeader = () =>
      as('mainContractor', async (tx) => {
        const updated = await tx.execute(
          sql`update contract set title = title where id = ${ids.domestic} returning 1`,
        );
        return updated.rows.length;
      });
    await expect(record()).resolves.toMatchObject({ code: '23505' });
    await expect(editHeader()).resolves.toBe(1);
    await suspend('suspended');
    try {
      await expect(record()).resolves.toMatchObject({ code: '42501' });
      await expect(editHeader()).resolves.toBe(0);
    } finally {
      await suspend('active');
    }
  });

  it.each([
    ['a negative amount', 'AED', -SENTINEL],
    ['a lowercase currency', 'aed', SENTINEL],
    ['an amount past bigint', 'AED', SENTINEL * 10n ** 12n],
  ])('refuses %s with 422 and repeats no amount', async (_case, currency, amount) => {
    const bad = { currency, contractSumMinor: amount, contractSumAedMinor: amount };
    const error = (await as('developer', (tx) => setContractValue(tx, ids.mep, bad, 2)).catch(
      (caught: unknown) => caught,
    )) as Error;
    expect(error).toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    expect(`${error.message} ${String(error.stack)}`).not.toContain(SENTINEL.toString());
  });

  it('keeps no amount of a database failure it does not know', async () => {
    await postgres.adminPool.query(`
      create function public.boom() returns trigger language plpgsql as
        $$ begin raise exception 'boom %', new.contract_sum_minor; end $$;
      create trigger boom before update on contract_commercial
        for each row execute function public.boom()`);
    try {
      const value = { currency: 'AED', contractSumMinor: SENTINEL, contractSumAedMinor: SENTINEL };
      const error = (await as('developer', (tx) => setContractValue(tx, ids.mep, value, 2)).catch(
        (caught: unknown) => caught,
      )) as Error;
      expect(error.message).toBe('sqlstate P0001 constraint undefined');
      expect(error.cause).toBeUndefined();
      expect(String(error.stack)).not.toContain(SENTINEL.toString());
    } finally {
      await postgres.adminPool.query(`drop function public.boom() cascade`);
    }
  });

  it('lets nobody record a value in the name of another participant', async () => {
    await expect(
      refusal(
        as('developer', (tx) =>
          tx.execute(sql`update contract_commercial
                         set set_by_participant_id = ${PARTY.mainContractor}
                         where contract_id = ${ids.main}`),
        ),
      ),
    ).resolves.toMatchObject({ code: '42501' });
  });

  it('names an AED mismatch without repeating an amount', async () => {
    const error: unknown = await as('developer', (tx) =>
      setContractValue(
        tx,
        ids.mep,
        { currency: 'AED', contractSumMinor: SENTINEL, contractSumAedMinor: 1n },
        2,
      ),
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ status: 422, code: 'CONTRACT_AED_AMOUNT_MISMATCH' });
    const { message, cause } = error as Error & { cause: Error };
    expect(`${message} ${cause.message} ${String(cause.stack)}`).not.toContain(SENTINEL.toString());
  });
});

describe('a participant who no longer takes part', () => {
  const setContractor = (change: string): Promise<unknown> =>
    postgres.adminPool.query(`update participants set ${change} where id = $1`, [
      PARTY.mainContractor,
    ]);
  const valuesSeen = (): Promise<number> =>
    as('mainContractor', async (tx) => {
      const rows = await tx.execute(sql`select 1 from contract_commercial`);
      return rows.rows.length;
    });

  it.each([
    ["status = 'removed'", "status = 'active'"],
    ["status = 'invited'", "status = 'active'"],
    ['deleted_at = now()', 'deleted_at = null'],
  ])('reads no value once %s', async (change, restore) => {
    await expect(valuesSeen()).resolves.toBeGreaterThan(0);
    await setContractor(change);
    try {
      await expect(valuesSeen()).resolves.toBe(0);
    } finally {
      await setContractor(restore);
    }
  });

  // Removal is final (PARTICIPANT_TRANSITIONS), so a party added again is a new appointment.
  it('gives a party that is added again no contract and no value', async () => {
    const added = randomUUID();
    await setContractor("status = 'removed'");
    try {
      const { rows } = await postgres.adminPool.query<{ organisation_id: string }>(
        `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
         select $1, tenant_id, project_id, organisation_id, party_type, 'active' from participants where id = $2
         returning organisation_id`,
        [added, PARTY.mainContractor],
      );
      const scope = {
        tenantId: TENANT,
        projectId: PROJECT,
        participantId: added,
        partyOrgId: rows[0]?.organisation_id ?? '',
      };
      const seen = await database.withScope(scope, async (tx) => ({
        values: (await tx.execute(sql`select 1 from contract_commercial`)).rows.length,
        delegations: (await tx.execute(sql`select 1 from contract_party_authority`)).rows.length,
      }));
      expect(seen).toEqual({ values: 0, delegations: 0 });
    } finally {
      await postgres.adminPool.query(`delete from participants where id = $1`, [added]);
      await setContractor("status = 'active'");
    }
  });

  it('still reads while suspended', async () => {
    await setContractor("status = 'suspended'");
    try {
      await expect(valuesSeen()).resolves.toBeGreaterThan(0);
    } finally {
      await setContractor("status = 'active'");
    }
  });
});

describe('contract header: only the employer edits it', () => {
  const retitle = (who: PartyKey, contractId: string): Promise<number> =>
    as(who, async (tx) => {
      const rows = await tx.execute(
        sql`update contract set title = 'Renamed' where id = ${contractId} returning 1`,
      );
      return rows.rows.length;
    });

  it.each(['mainContractor', 'pmc', 'supervision', 'mepContractor'] as const)(
    'gives %s no row of the main contract to change',
    async (who) => {
      await expect(retitle(who, ids.main)).resolves.toBe(0);
    },
  );

  it('lets the employer change it', async () => {
    await expect(retitle('developer', ids.main)).resolves.toBe(1);
  });
});

/**
 * Each policy is load-bearing: with it dropped or widened, inside a transaction that is rolled
 * back, the refused party gets through.
 */
describe('mutants', () => {
  async function mutated(mutation: string, who: PartyKey, probe: string): Promise<number> {
    const client = await postgres.adminPool.connect();
    try {
      await client.query('begin');
      await client.query(mutation);
      await client.query('set local role pm_app');
      await client.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
                set_config('app.participant_id', $3, true)`,
        [TENANT, PROJECT, PARTY[who]],
      );
      const result = await client.query(probe);
      return result.rowCount ?? 0;
    } finally {
      await client.query('rollback');
      client.release();
    }
  }

  const read = 'select 1 from contract_commercial';

  it('shows the PMC, the PQS and the engineer the value without con_money_side', async () => {
    for (const who of ['pmc', 'costConsultant', 'supervision'] as const) {
      const honest = await mutated('select 1', who, read);
      const open = await mutated('drop policy con_money_side on contract_commercial', who, read);
      expect(open, who).toBeGreaterThan(honest);
    }
  });

  it('shows everyone every value without both membership policies', async () => {
    const open = await mutated(
      'drop policy con_money_side on contract_commercial; drop policy con_contract_party on contract_commercial',
      'supervision',
      read,
    );
    expect(open).toBe(CONTRACTS.length);
  });

  it('lets the contractor retitle the contract without the header policy', async () => {
    const update = `update contract set title = 'x' where id = '${ids.main}'`;
    await expect(mutated('select 1', 'mainContractor', update)).resolves.toBe(0);
    await expect(
      mutated('drop policy con_employer_update on contract', 'mainContractor', update),
    ).resolves.toBe(1);
  });

  it('lets the contractor record a first value without con_employer_insert', async () => {
    const unset = `delete from contract_commercial where contract_id = '${ids.main}'`;
    const insert = (setBy: PartyKey) =>
      `insert into contract_commercial (tenant_id, project_id, contract_id, currency,
         contract_sum_minor, contract_sum_aed_minor, set_by_participant_id)
       values ('${TENANT}', '${PROJECT}', '${ids.main}', 'AED', 1, 1, '${PARTY[setBy]}')`;
    const refused = { code: '42501' };
    await expect(mutated(unset, 'developer', insert('developer'))).resolves.toBe(1);
    await expect(mutated(unset, 'developer', insert('mainContractor'))).rejects.toMatchObject(
      refused,
    );
    await expect(mutated(unset, 'mainContractor', insert('mainContractor'))).rejects.toMatchObject(
      refused,
    );
    const open = `${unset}; drop policy con_employer_insert on contract_commercial`;
    await expect(mutated(open, 'mainContractor', insert('mainContractor'))).resolves.toBe(1);
  });

  it('lets the contractor change the value without con_employer_update', async () => {
    const update = `update contract_commercial set row_version = row_version where contract_id = '${ids.main}'`;
    await expect(mutated('select 1', 'mainContractor', update)).resolves.toBe(0);
    await expect(
      mutated('drop policy con_employer_update on contract_commercial', 'mainContractor', update),
    ).resolves.toBe(1);
  });
});
