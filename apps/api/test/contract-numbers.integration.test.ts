/**
 * The number series of one contract: gap-free and never doubled, and nothing at all to a company
 * that is not a contracting party. Each allocation runs as the application role, in one scope.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { NumberingService } from '../src/platform/numbering/index.js';
import { PARTY, type PartyKey, PROJECT, scopeOf } from './support/contract-fixtures.js';
import { type ContractWorld, ids, startContractWorld } from './support/contract-world.js';

/** Everyone on the project who is no contracting party of the domestic subcontract. */
const OUTSIDERS = [
  'developer',
  'pmc',
  'costConsultant',
  'leadConsultant',
  'supervision',
  'mepContractor',
] as const;
const SERIES = 'SVAR';

const numbering = new NumberingService({ debug: () => undefined });
let world: ContractWorld;

beforeAll(async () => {
  world = await startContractWorld();
  await world.postgres.adminPool.query(`update projects set code = 'PRJ' where id = $1`, [PROJECT]);
}, 240_000);

afterAll(async () => {
  await world.postgres.stop();
});

/** The organisation of a seeded participant carries the same id. */
const as = <T>(who: PartyKey, work: (tx: TenantTransaction) => Promise<T>) =>
  world.database.withScope({ ...scopeOf(PARTY[who]), partyOrgId: PARTY[who] }, work);

const allocate = (who: PartyKey, contractId: string, series = SERIES) =>
  as(who, (tx) => numbering.allocateContractNumber(tx, { projectId: PROJECT, contractId, series }));

const refusal = (who: PartyKey, contractId: string, series = SERIES) =>
  allocate(who, contractId, series).then(
    () => 'allocated',
    (error: unknown) => {
      const { reason, message } = error as { reason?: string; message: string };
      return `${String(reason)}: ${message}`;
    },
  );

describe('the numbers of one contract', () => {
  it('counts from one, apart from every other contract', async () => {
    const first = await allocate('mainContractor', ids.domestic);
    const second = await allocate('mainContractor', ids.domestic);
    const other = await allocate('mainContractor', ids.nominated);

    expect(first).toEqual({ value: 1, formatted: 'SVAR-PRJ-0001' });
    expect(second).toEqual({ value: 2, formatted: 'SVAR-PRJ-0002' });
    expect(other.value).toBe(1);
  });

  it('gives two submissions at once two numbers, and no gap', async () => {
    const taken = await Promise.all(
      Array.from({ length: 5 }, () => allocate('mainContractor', ids.domestic, 'TWO')),
    );

    expect(taken.map((number) => number.value).sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it('hands a number out again when the submission rolls back', async () => {
    const aborted = as('mainContractor', async (tx) => {
      await numbering.allocateContractNumber(tx, {
        projectId: PROJECT,
        contractId: ids.domestic,
        series: 'BACK',
      });
      throw new Error('the submission failed');
    });
    await expect(aborted).rejects.toThrow('the submission failed');

    expect((await allocate('mainContractor', ids.domestic, 'BACK')).value).toBe(1);
  });

  it('leaves the project register and the project counter alone', async () => {
    await allocate('mainContractor', ids.domestic, 'QUIET');

    for (const table of ['record_number_issue', 'record_number_counter']) {
      const { rows } = await world.postgres.adminPool.query(
        `select 1 from ${table} where series = 'QUIET'`,
      );
      expect(rows, table).toEqual([]);
    }
  });
});

describe('who a contract’s numbers exist for', () => {
  it('shows no row to anyone who is not a contracting party', async () => {
    await allocate('mainContractor', ids.domestic);
    const count = sql`select 1 from contract_number_counter where contract_id = ${ids.domestic}`;
    const seenBy = (who: PartyKey) => as(who, async (tx) => (await tx.execute(count)).rows.length);

    expect(await seenBy('mainContractor')).toBeGreaterThan(0);
    for (const who of OUTSIDERS) expect(await seenBy(who), who).toBe(0);
  });

  it('refuses an outsider the same way whether or not a number was taken', async () => {
    await allocate('mainContractor', ids.domestic);
    for (const who of OUTSIDERS) {
      const taken = await refusal(who, ids.domestic);
      expect(taken, who).toBe('CONTRACT_NOT_FOUND: There is no such contract.');
      expect(await refusal(who, ids.domestic, 'NEVER'), who).toBe(taken);
    }
    const { rows } = await world.postgres.adminPool.query(
      `select 1 from contract_number_counter where series = 'NEVER'`,
    );
    expect(rows).toEqual([]);
  });

  it('says nothing to a consultant who is a party of the contract and not of its money', async () => {
    await allocate('developer', ids.main);

    expect(await refusal('supervision', ids.main)).toMatch(/^CONTRACT_NOT_FOUND/);
    const count = sql`select 1 from contract_number_counter where contract_id = ${ids.main}`;
    expect(await as('supervision', async (tx) => (await tx.execute(count)).rows)).toEqual([]);
    expect((await allocate('mainContractor', ids.main)).value).toBe(2);
  });

  it.each(['VAR', 'EOT', 'DEV'])('counts %s for every party of the contract', async (series) => {
    const byContractor = await allocate('mainContractor', ids.main, series);
    const byConsultant = await allocate('supervision', ids.main, series);

    expect([byContractor.value, byConsultant.value]).toEqual([1, 2]);
    // Apart from every other contract, and closed to whoever is no party of this one.
    expect((await allocate('mainContractor', ids.nominated, series)).value).toBe(1);
    expect(await refusal('mepContractor', ids.main, series)).toMatch(/^CONTRACT_NOT_FOUND/);
    const count = sql`select 1 from contract_number_counter
                       where contract_id = ${ids.main} and series = ${series}`;
    const seenBy = (who: PartyKey) => as(who, async (tx) => (await tx.execute(count)).rows.length);
    expect([await seenBy('supervision'), await seenBy('mepContractor')]).toEqual([1, 0]);
  });

  it('refuses a contract id that is not one before it asks the database', async () => {
    expect(await refusal('mainContractor', 'ORD-1')).toMatch(/^INVALID_INPUT: /);
  });

  it('lets the database refuse an outsider who writes the counter directly', async () => {
    await allocate('mainContractor', ids.domestic);
    const bump = sql`update contract_number_counter set next_value = next_value + 1
                     where contract_id = ${ids.domestic}`;

    for (const who of OUTSIDERS) {
      expect(await as(who, async (tx) => (await tx.execute(bump)).rowCount), who).toBe(0);
    }
  });
});
