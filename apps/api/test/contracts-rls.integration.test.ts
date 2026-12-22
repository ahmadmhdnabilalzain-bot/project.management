/**
 * P-CON-1: who sees a contract's money and who may write its parties (ADR-0005 Amendment 4,
 * docs/design/contracts-minimal.md, RULINGS §6 and §14). Runs on a real PostgreSQL as `pm_app`.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  contractsForParticipant,
  employersOf,
  getContract,
  getContractValue,
  listContracts,
  primaryMainContract,
  roleHolders,
  setContractValue,
} from '../src/modules/contracts/index.js';
import type { Database } from '../src/platform/database/database.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import {
  addParty,
  insertHeader,
  OTHER_PROJECT,
  PARTY,
  PARTY_KEYS,
  type PartyKey,
  PROJECT,
  removeParty,
  scopeOf,
  seedContract,
  seedParties,
  TENANT,
} from './support/contract-fixtures.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

/** An amount nobody could produce by accident: it must never appear outside the two parties. */
const SENTINEL = 765432109n;

const CONTRACTS = [
  'main',
  'mep',
  'lead',
  'design',
  'appointment',
  'nominated',
  'domestic',
  'mepSubcontract',
  'supply',
] as const;
type ContractKey = (typeof CONTRACTS)[number];

/** The two contracting parties of each contract: the only readers of its value. */
const PARTIES_OF: Record<ContractKey, readonly [PartyKey, PartyKey]> = {
  main: ['developer', 'mainContractor'],
  mep: ['developer', 'mepContractor'],
  lead: ['developer', 'leadConsultant'],
  design: ['leadConsultant', 'subConsultant'],
  appointment: ['developer', 'pmc'],
  nominated: ['mainContractor', 'nominated'],
  domestic: ['mainContractor', 'domestic'],
  mepSubcontract: ['mepContractor', 'otherDomestic'],
  supply: ['mainContractor', 'supplier'],
};

const RECORD_ONLY: ReadonlySet<PartyKey> = new Set([
  'nominated',
  'domestic',
  'otherDomestic',
  'supplier',
]);
/** Everyone who can log in; a record-only organisation is never a request's participant. */
const VIEWERS = PARTY_KEYS.filter((key) => !RECORD_ONLY.has(key));

const ids = Object.fromEntries(CONTRACTS.map((key) => [key, randomUUID()])) as Record<
  ContractKey,
  string
>;

let postgres: MigratedPostgres;
let database: Database;

const as = <T>(who: PartyKey, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> =>
  database.withScope(scopeOf(PARTY[who]), fn);

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  database = postgres.createAppDatabase(4);
  await seedParties(postgres.adminPool);

  const contract = (
    key: ContractKey,
    spec: Omit<Parameters<typeof seedContract>[1], 'id' | 'employer' | 'contractor'>,
  ) =>
    seedContract(database, {
      ...spec,
      id: ids[key],
      employer: PARTY[PARTIES_OF[key][0]],
      contractor: PARTY[PARTIES_OF[key][1]],
      sum: SENTINEL,
    });

  await contract('main', {
    kind: 'main',
    roles: [
      [PARTY.pmc, 'pmc'],
      [PARTY.costConsultant, 'pqs'],
      [PARTY.supervision, 'engineer'],
    ],
  });
  await contract('mep', { kind: 'main' });
  await contract('lead', { kind: 'consultancy', roles: [[PARTY.pmc, 'pmc']] });
  await contract('design', { kind: 'consultancy', parent: ids.lead });
  await contract('appointment', { kind: 'other' });
  await contract('nominated', { kind: 'subcontract', parent: ids.main });
  await contract('domestic', { kind: 'subcontract', parent: ids.main });
  await contract('mepSubcontract', { kind: 'subcontract', parent: ids.mep });
  await contract('supply', { kind: 'supply', parent: ids.main });
});

afterAll(async () => {
  await postgres.stop();
});

/** The SQLSTATE and hint behind a refused statement. */
async function refusal(attempt: Promise<unknown>): Promise<{ code?: string; hint?: string }> {
  try {
    await attempt;
  } catch (error) {
    const cause = (error instanceof Error && error.cause !== undefined ? error.cause : error) as {
      code?: string;
      hint?: string;
    };
    return {
      ...(cause.code === undefined ? {} : { code: cause.code }),
      ...(cause.hint === undefined ? {} : { hint: cause.hint }),
    };
  }
  throw new Error('expected the statement to be refused');
}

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

describe('parties and headers: what the database refuses', () => {
  const create = (
    creator: PartyKey,
    spec: Parameters<typeof insertHeader>[2],
    parties: readonly (readonly [PartyKey, string])[],
  ): Promise<unknown> =>
    as(creator, async (tx) => {
      const id = randomUUID();
      await insertHeader(tx, id, spec);
      for (const [party, role] of parties) {
        await addParty(tx, id, PARTY[party], role);
      }
    });

  const pair = (employer: PartyKey, contractor: PartyKey) =>
    [
      [employer, 'employer'],
      [contractor, 'contractor'],
    ] as const;

  const cases: readonly [string, () => Promise<unknown>, string][] = [
    [
      'a contract with no parties',
      () => create('developer', { kind: 'main' }, []),
      'CONTRACT_PARTIES_REQUIRED',
    ],
    [
      'a contract with only an employer',
      () => create('developer', { kind: 'main' }, [['developer', 'employer']]),
      'CONTRACT_PARTIES_REQUIRED',
    ],
    [
      'a subcontractor creating a main contract',
      () => create('leadConsultant', { kind: 'main' }, []),
      'FORBIDDEN',
    ],
    [
      'a consultant creating a subcontract under its own consultancy',
      () => create('leadConsultant', { kind: 'subcontract', parent: ids.lead }, []),
      'CONTRACT_PARENT_INVALID',
    ],
    [
      'a consultant creating a subcontract of the main contract',
      () => create('leadConsultant', { kind: 'subcontract', parent: ids.main }, []),
      'FORBIDDEN',
    ],
    [
      'a contract under a subcontract',
      () => create('mainContractor', { kind: 'subcontract', parent: ids.domestic }, []),
      'CONTRACT_SUB_SUBCONTRACT_UNSUPPORTED',
    ],
    [
      'a subcontract with no parent',
      () => create('developer', { kind: 'subcontract' }, []),
      'CONTRACT_PARENT_REQUIRED',
    ],
    [
      'a subcontractor as the contractor of a main contract',
      () => create('developer', { kind: 'main' }, pair('developer', 'nominated')),
      'CONTRACT_PARTY_CLASS_MISMATCH',
    ],
    [
      'a record-only organisation in a named role',
      () => as('developer', (tx) => addParty(tx, ids.main, PARTY.supplier, 'administrator')),
      'CONTRACT_PARTY_RECORD_ONLY',
    ],
    [
      'a consultant as the contractor of a main contract',
      () => create('developer', { kind: 'main' }, pair('developer', 'leadConsultant')),
      'CONTRACT_PARTY_CLASS_MISMATCH',
    ],
    [
      'a record-only organisation as an employer',
      () =>
        create('mainContractor', { kind: 'subcontract', parent: ids.main }, [
          ['domestic', 'employer'],
        ]),
      'CONTRACT_PARTY_RECORD_ONLY',
    ],
    [
      'the client on a subcontract',
      () =>
        create('mainContractor', { kind: 'subcontract', parent: ids.main }, [['developer', 'pmc']]),
      'CONTRACT_PARTY_CLASS_BARRED',
    ],
    [
      'a consultant on a supply contract',
      () =>
        create('mainContractor', { kind: 'supply', parent: ids.main }, [
          ['supervision', 'engineer'],
        ]),
      'CONTRACT_PARTY_CLASS_BARRED',
    ],
    [
      'an employer who is neither the creator nor the parent contractor',
      () =>
        create('mainContractor', { kind: 'subcontract', parent: ids.main }, [
          ['mepContractor', 'employer'],
        ]),
      'CONTRACT_EMPLOYER_INVALID',
    ],
    [
      'one party in both contracting roles',
      () => create('developer', { kind: 'other' }, pair('developer', 'developer')),
      'CONTRACT_ROLE_CONFLICT',
    ],
    [
      'a role outside the set',
      () => create('developer', { kind: 'main' }, [['developer', 'owner']]),
      'CONTRACT_ROLE_INVALID',
    ],
    [
      'an employer adding a contracting party later',
      () => as('developer', (tx) => addParty(tx, ids.main, PARTY.mepContractor, 'contractor')),
      'CONTRACT_ROLE_FIXED',
    ],
    [
      'an employer removing the contractor',
      () => as('developer', (tx) => removeParty(tx, ids.main, PARTY.mainContractor, 'contractor')),
      'CONTRACT_ROLE_FIXED',
    ],
    [
      'a contractor adding a quantity surveyor to the main contract',
      () => as('mainContractor', (tx) => addParty(tx, ids.main, PARTY.domestic, 'pqs')),
      'FORBIDDEN',
    ],
    [
      'a contractor removing the engineer',
      () => as('mainContractor', (tx) => removeParty(tx, ids.main, PARTY.supervision, 'engineer')),
      'FORBIDDEN',
    ],
    [
      'an employer of one contract adding itself to another',
      () => as('leadConsultant', (tx) => addParty(tx, ids.main, PARTY.leadConsultant, 'engineer')),
      'FORBIDDEN',
    ],
    [
      'adding a party to a contract that does not exist',
      () => as('developer', (tx) => addParty(tx, randomUUID(), PARTY.pmc, 'pmc')),
      'REFERENCE_INVALID',
    ],
    [
      'a party function with no participant',
      () =>
        database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
          addParty(tx, ids.main, PARTY.pmc, 'pmc'),
        ),
      'CONTEXT_REQUIRED',
    ],
  ];

  it.each(cases)('refuses %s', async (_name, attempt, hint) => {
    await expect(refusal(attempt())).resolves.toMatchObject({ hint });
  });

  it.each([
    `insert into contract_party (tenant_id, project_id, contract_id, participant_id, role)
     select tenant_id, project_id, contract_id, participant_id, 'administrator' from contract_party`,
    `update contract_party set role = 'employer'`,
    `delete from contract_party`,
    `delete from contract`,
    `delete from contract_commercial`,
    `insert into contract_party_authority (tenant_id, project_id, contract_id, participant_id, role)
     select tenant_id, project_id, contract_id, participant_id, 'pqs' from contract_party`,
    `update contract set kind = 'other'`,
    `update contract set is_primary = true`,
    `update contract_commercial set contract_id = contract_id`,
  ])('gives the runtime role no privilege for: %s', async (statement) => {
    await expect(
      refusal(as('developer', (tx) => tx.execute(sql.raw(statement)))),
    ).resolves.toMatchObject({ code: '42501' });
  });

  it('keeps a delegation from everyone but the money side', async () => {
    await as('developer', (tx) =>
      tx.execute(
        sql`select set_contract_party_authority(${ids.main}, ${PARTY.costConsultant}, 'pqs', null, ${SENTINEL}::bigint)`,
      ),
    );
    const read = (who: PartyKey) =>
      as(who, async (tx) => {
        const rows = await tx.execute(sql`select 1 from contract_party_authority`);
        return rows.rows.length;
      });
    await expect(read('developer')).resolves.toBe(1);
    await expect(read('costConsultant')).resolves.toBe(0);
    await expect(read('supervision')).resolves.toBe(0);
    await expect(
      refusal(
        as('mainContractor', (tx) =>
          tx.execute(
            sql`select set_contract_party_authority(${ids.main}, ${PARTY.costConsultant}, 'pqs', null, 1::bigint)`,
          ),
        ),
      ),
    ).resolves.toMatchObject({ hint: 'FORBIDDEN' });
  });
});

describe('primary main contract', () => {
  it('is the first parentless main contract, not the second', async () => {
    const primary = await as('supervision', primaryMainContract);
    expect(primary?.id).toBe(ids.main);
    await expect(as('developer', (tx) => getContract(tx, ids.mep))).resolves.toMatchObject({
      isPrimary: false,
    });
  });

  it('is exactly one when two first contracts are created at once', async () => {
    for (const key of ['developer', 'mainContractor'] as const) {
      await postgres.adminPool.query(
        `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
         select tenant_id, $1, organisation_id, party_type, status from participants where id = $2`,
        [OTHER_PROJECT, PARTY[key]],
      );
    }
    const inOther = await postgres.adminPool.query<{ id: string; party_type: string }>(
      `select id, party_type from participants where project_id = $1`,
      [OTHER_PROJECT],
    );
    const idOf = (partyType: string): string =>
      inOther.rows.find((row) => row.party_type === partyType)?.id ?? '';
    const developer = idOf('developer');
    const createOne = (): Promise<unknown> =>
      database.withScope(scopeOf(developer, OTHER_PROJECT), async (tx) => {
        const id = randomUUID();
        await insertHeader(tx, id, { kind: 'main' });
        await addParty(tx, id, developer, 'employer');
        await addParty(tx, id, idOf('main_contractor'), 'contractor');
      });
    await Promise.all([createOne(), createOne()]);
    const primaries = await postgres.adminPool.query(
      `select 1 from contract where project_id = $1 and is_primary`,
      [OTHER_PROJECT],
    );
    expect(primaries.rowCount).toBe(1);
  });
});

describe('contract reads', () => {
  it('lists the contracts a participant performs and who oversees a subcontractor', async () => {
    await as('supervision', async (tx) => {
      await expect(
        contractsForParticipant(tx, { participantId: PARTY.domestic, role: 'contractor' }),
      ).resolves.toEqual({ status: 'one', contractId: ids.domestic });
      await expect(
        contractsForParticipant(tx, { participantId: PARTY.mainContractor, role: 'employer' }),
      ).resolves.toMatchObject({ status: 'many' });
      await expect(
        contractsForParticipant(tx, { participantId: PARTY.supervision, role: 'pmc' }),
      ).resolves.toEqual({ status: 'none' });
      await expect(employersOf(tx, PARTY.domestic)).resolves.toEqual([PARTY.mainContractor]);
      await expect(employersOf(tx, PARTY.mainContractor)).resolves.toEqual([]);
      await expect(roleHolders(tx, ids.main)).resolves.toMatchObject({
        employer: [PARTY.developer],
        engineer: [PARTY.supervision],
        administrator: [],
      });
    });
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

  it('lets the contractor change the value without con_employer_update', async () => {
    const update = `update contract_commercial set row_version = row_version where contract_id = '${ids.main}'`;
    await expect(mutated('select 1', 'mainContractor', update)).resolves.toBe(0);
    await expect(
      mutated('drop policy con_employer_update on contract_commercial', 'mainContractor', update),
    ).resolves.toBe(1);
  });
});
