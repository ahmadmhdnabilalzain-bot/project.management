/**
 * What PostgreSQL itself refuses on a subcontract's variations, whatever the service does (design
 * variations §3.4). Each statement runs as the application role, in the scope of one party.
 */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { PARTY, type PartyKey, PROJECT, scopeOf, TENANT } from './support/contract-fixtures.js';
import { type ContractWorld, ids, refusal, startContractWorld } from './support/contract-world.js';

const DENIED = '42501';
const FOREIGN_KEY = '23503';
const CHECK = '23514';
/** Everyone on the project who is not a party of the domestic subcontract. */
const OUTSIDERS = [
  'developer',
  'pmc',
  'costConsultant',
  'leadConsultant',
  'supervision',
  'mepContractor',
] as const;

/** The person every statement runs as. */
const USER = randomUUID();

let world: ContractWorld;

beforeAll(async () => {
  world = await startContractWorld();
}, 240_000);

afterAll(async () => {
  await world.postgres.stop();
});

/** The organisation of a seeded participant carries the same id. */
const as = <T>(
  who: PartyKey,
  work: (tx: TenantTransaction) => Promise<T>,
  partyOrgId: string = PARTY[who],
) => world.database.withScope({ ...scopeOf(PARTY[who]), partyOrgId, userId: USER }, work);

const rows = async (who: PartyKey, statement: SQL) =>
  (await as(who, (tx) => tx.execute(statement))).rows;

const refused = async (who: PartyKey, statement: SQL) => (await refusal(rows(who, statement))).code;

interface Author {
  readonly participant?: string;
  readonly user?: string;
}

const insert = (
  id: string,
  author: PartyKey,
  contract = ids.domestic,
  status = 'draft',
  { participant = PARTY[author], user = USER }: Author = {},
) => sql`
  insert into subcontract_variations (id, tenant_id, project_id, contract_id, title_en, lang,
                                      origin, cause, status, raised_by_org_id,
                                      raised_by_participant_id, created_by)
  values (${id}, ${TENANT}, ${PROJECT}, ${contract}, 'Blockwork', 'en', 'subcontractor_request',
          'scope_change', ${status}, ${PARTY[author]}, ${participant}, ${user})`;

const rename = (id: string) =>
  sql`update subcontract_variations set title_en = 'Other' where id = ${id} returning id`;
const count = sql`select id from subcontract_variations`;

async function draft(): Promise<string> {
  const id = randomUUID();
  await rows('mainContractor', insert(id, 'mainContractor'));
  return id;
}

describe('who a subcontract variation exists for', () => {
  it('shows_it_to_the_main_contractor_of_the_subcontract_alone', async () => {
    const id = await draft();

    expect(await rows('mainContractor', count)).toContainEqual({ id });
    for (const who of OUTSIDERS) expect(await rows(who, count), who).toEqual([]);
    // Subcontractors have no login (L-061): even the party to the contract reads nothing.
    expect(await rows('domestic', count)).toEqual([]);
  });

  it('lets_nobody_outside_the_subcontract_write_one', async () => {
    for (const who of OUTSIDERS) {
      expect(await refused(who, insert(randomUUID(), who)), who).toBe(DENIED);
    }
    const id = await draft();
    for (const who of OUTSIDERS) expect(await rows(who, rename(id)), who).toEqual([]);
    expect(await rows('mainContractor', rename(id))).toEqual([{ id }]);
  });
});

describe('what a row may say', () => {
  it('belongs_to_a_subcontract_only', async () => {
    const statement = insert(randomUUID(), 'mainContractor', ids.main);

    // The main contractor is no employer of its main contract, so row security answers first.
    expect([DENIED, FOREIGN_KEY]).toContain(await refused('mainContractor', statement));
  });

  it('starts_as_a_draft_and_stays_as_withdrawn', async () => {
    expect(
      await refused(
        'mainContractor',
        insert(randomUUID(), 'mainContractor', ids.domestic, 'withdrawn'),
      ),
    ).toBe(DENIED);

    const id = await draft();
    const withdraw = sql`update subcontract_variations set status = 'withdrawn' where id = ${id} returning id`;
    expect(await rows('mainContractor', withdraw)).toEqual([{ id }]);
    expect(await rows('mainContractor', rename(id))).toEqual([]);
  });

  it('is_never_deleted_or_moved_to_another_contract', async () => {
    const id = await draft();

    const remove = sql`delete from subcontract_variations where id = ${id}`;
    expect(await refused('mainContractor', remove)).toBe(DENIED);
    const move = sql`update subcontract_variations set contract_id = ${ids.nominated} where id = ${id}`;
    expect(await refused('mainContractor', move)).toBe(DENIED);
  });

  it('refuses_a_status_that_does_not_exist', async () => {
    const id = await draft();
    const submit = sql`update subcontract_variations set status = 'submitted' where id = ${id}`;

    expect(await refused('mainContractor', submit)).toBe(CHECK);
  });

  it('is_not_sent_without_its_number', async () => {
    const id = await draft();
    const send = sql`update subcontract_variations set status = 'under_assessment' where id = ${id}`;

    expect(await refused('mainContractor', send)).toBe(CHECK);
  });

  it('is_kept_as_it_was_once_approved', async () => {
    const id = await draft();
    const approve = sql`update subcontract_variations set status = 'approved', ref = ${`SVAR-${id}`}
                        where id = ${id} returning id`;

    expect(await rows('mainContractor', approve)).toEqual([{ id }]);
    expect(await rows('mainContractor', rename(id))).toEqual([]);
  });

  it('is_recorded_under_the_person_and_the_company_that_wrote_it', async () => {
    for (const claim of [{ user: randomUUID() }, { participant: PARTY.developer }]) {
      const statement = insert(randomUUID(), 'mainContractor', ids.domestic, 'draft', claim);
      expect(await refused('mainContractor', statement), Object.keys(claim)[0]).toBe(DENIED);
    }
  });

  it('is_recorded_by_the_employer_of_the_subcontract_alone', async () => {
    // Subcontractors have no login (L-061). Were one given one, its side would still not write.
    await world.postgres.adminPool.query(
      `update participants set party_type = 'main_contractor', access_mode = 'user' where id = $1`,
      [PARTY.otherDomestic],
    );

    const statement = insert(randomUUID(), 'otherDomestic', ids.mepSubcontract);

    expect(await refused('otherDomestic', statement)).toBe(DENIED);
  });

  it('is_changed_by_the_company_that_recorded_it_alone', async () => {
    const id = await draft();

    const other = await as(
      'mainContractor',
      async (tx) => (await tx.execute(rename(id))).rows,
      randomUUID(),
    );

    expect(other).toEqual([]);
  });
});
