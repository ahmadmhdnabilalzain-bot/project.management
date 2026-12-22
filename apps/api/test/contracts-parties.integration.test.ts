/**
 * P-CON-1: what the database refuses on parties and headers, the primary main contract, and the
 * read ports (ADR-0005 Amendment 4, docs/design/contracts-minimal.md).
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  contractsForParticipant,
  employersOf,
  getContract,
  primaryMainContract,
  roleHolders,
} from '../src/modules/contracts/index.js';
import {
  addParty,
  insertHeader,
  OTHER_PROJECT,
  PARTY,
  PROJECT,
  removeParty,
  scopeOf,
  TENANT,
  type PartyKey,
} from './support/contract-fixtures.js';
import {
  ids,
  refusal,
  SENTINEL,
  startContractWorld,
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

  // The money rule also looks at the participation, so it is opened here to test the other rule alone.
  it('hides a delegation from a removed party by the contract-party rule alone', async () => {
    await as('developer', (tx) =>
      tx.execute(
        sql`select set_contract_party_authority(${ids.main}, ${PARTY.costConsultant}, 'pqs', null, 1::bigint)`,
      ),
    );
    const seenByContractor = async (status: string): Promise<number> => {
      const client = await postgres.adminPool.connect();
      try {
        await client.query('begin');
        await client.query('alter policy con_money_side on contract_party_authority using (true)');
        await client.query(`update participants set status = $1 where id = $2`, [
          status,
          PARTY.mainContractor,
        ]);
        await client.query('set local role pm_app');
        await client.query(
          `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true), set_config('app.participant_id', $3, true)`,
          [TENANT, PROJECT, PARTY.mainContractor],
        );
        return (await client.query('select 1 from contract_party_authority')).rows.length;
      } finally {
        await client.query('rollback');
        client.release();
      }
    };
    await expect(seenByContractor('active')).resolves.toBeGreaterThan(0);
    await expect(seenByContractor('removed')).resolves.toBe(0);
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
    const createOne = (hold?: () => Promise<void>): Promise<unknown> =>
      database.withScope(scopeOf(developer, OTHER_PROJECT), async (tx) => {
        const id = randomUUID();
        await insertHeader(tx, id, { kind: 'main' });
        await addParty(tx, id, developer, 'employer');
        await addParty(tx, id, idOf('main_contractor'), 'contractor');
        await hold?.();
      });
    // The first stays open until the second is waiting for it, so the two really overlap.
    let release = (): void => undefined;
    let written = (): void => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const inside = new Promise<void>((resolve) => (written = resolve));
    const first = createOne(() => {
      written();
      return gate;
    });
    await inside;
    const second = createOne();
    try {
      await vi.waitFor(async () => {
        const waiting = await postgres.adminPool.query(
          `select 1 from pg_stat_activity where usename = 'pm_app' and wait_event_type = 'Lock'`,
        );
        expect(waiting.rowCount).toBe(1);
      });
    } finally {
      release();
    }
    await Promise.all([first, second]);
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
