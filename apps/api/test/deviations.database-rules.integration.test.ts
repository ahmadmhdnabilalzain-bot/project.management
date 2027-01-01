/**
 * What PostgreSQL itself refuses on the deviation tables, whatever the service does (design
 * variations §4.2, §5.4). Each statement runs as the application role, in the scope of one party.
 */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
const rows = async (who: PartyKey, statement: SQL) =>
  (
    await world.database.withScope({ ...scopeOf(PARTY[who]), partyOrgId: PARTY[who] }, (tx) =>
      tx.execute(statement),
    )
  ).rows;

const refused = async (who: PartyKey, statement: SQL) => (await refusal(rows(who, statement))).code;

const insertDeviation = (id: string, author: PartyKey, status = 'raised') => sql`
  insert into deviations (id, tenant_id, project_id, contract_id, source_kind, title_en, lang,
                          category, severity, status, raised_by_org_id, raised_by_participant_id,
                          created_by)
  values (${id}, ${TENANT}, ${PROJECT}, ${ids.main}, 'substitution_request', 'Other tile', 'en',
          'material_substitution', 'minor', ${status}, ${PARTY[author]}, ${PARTY[author]},
          ${randomUUID()})`;

const insertCost = (id: string, author: PartyKey) => sql`
  insert into deviation_commercial (tenant_id, project_id, contract_id, deviation_id, currency,
                                    cost_impact_minor, updated_by_participant_id)
  values (${TENANT}, ${PROJECT}, ${ids.main}, ${id}, 'AED', -100, ${PARTY[author]})`;

const set = (id: string, assignment: SQL) =>
  sql`update deviations set ${assignment} where id = ${id} returning id`;

async function raised(author: PartyKey = 'mainContractor'): Promise<string> {
  const id = randomUUID();
  await rows(author, insertDeviation(id, author));
  return id;
}

const assess = (id: string) =>
  rows('mainContractor', set(id, sql`status = 'under_assessment', ref = ${`DEV-${id}`}`));

describe('the register row of a deviation', () => {
  it('is read by every party and starts as raised, under the name of its writer', async () => {
    const id = await raised();
    for (const who of ['developer', 'mepContractor', ...CONSULTANTS] as const) {
      expect(await rows(who, sql`select id from deviations where id = ${id}`), who).toHaveLength(1);
    }
    expect(
      await refused('mainContractor', insertDeviation(randomUUID(), 'mainContractor', 'closed')),
    ).toBe(CHECK);
    expect(await refused('developer', insertDeviation(randomUUID(), 'mainContractor'))).toBe(
      DENIED,
    );
  });

  it('keeps the finding to its raiser, and only before it is assessed', async () => {
    const id = await raised('leadConsultant');
    const reword = set(id, sql`title_en = 'Reworded'`);
    expect(await refused('mainContractor', reword)).toBe(CHECK);
    await rows('leadConsultant', reword);
    await rows('leadConsultant', set(id, sql`status = 'under_assessment'`));
    expect(await refused('leadConsultant', set(id, sql`title_en = 'Again'`))).toBe(CHECK);
  });

  it('goes only the ways of its lifecycle, and an ended one stays as it is', async () => {
    const id = await raised();
    for (const status of ['accepted', 'closed', 'awaiting_owner', 'ratified_as_variation']) {
      expect(await refused('mainContractor', set(id, sql`status = ${status}`)), status).toBe(CHECK);
    }
    await rows('mainContractor', set(id, sql`status = 'withdrawn'`));
    expect(await refused('mainContractor', set(id, sql`status = 'raised'`))).toBe(CHECK);
  });

  it('keeps its number and its source', async () => {
    const id = await raised();
    await assess(id);
    expect(await refused('mainContractor', set(id, sql`ref = 'DEV-OTHER'`))).toBe(CHECK);
    expect(await refused('mainContractor', set(id, sql`source_kind = 'value_engineering'`))).toBe(
      DENIED,
    );
  });

  it('says there is a cost only when there is one', async () => {
    const id = await raised();
    expect(await refused('mainContractor', set(id, sql`has_cost = true`))).toBe(CHECK);
    await rows('mainContractor', insertCost(id, 'mainContractor'));
    const flag = sql`select has_cost from deviations where id = ${id}`;
    expect(await rows('mainContractor', flag)).toEqual([{ has_cost: true }]);
    expect(await refused('mainContractor', set(id, sql`has_cost = false`))).toBe(CHECK);
  });

  it('flags a cost the contractor states on a finding of another company', async () => {
    const id = await raised('leadConsultant');
    await rows('mainContractor', insertCost(id, 'mainContractor'));
    expect(await rows('pmc', sql`select has_cost from deviations where id = ${id}`)).toEqual([
      { has_cost: true },
    ]);
  });
});

describe('the cost row of a deviation', () => {
  it('is written by the contractor alone, and read by no consultant', async () => {
    const id = await raised();
    for (const who of ['developer', 'mepContractor', ...CONSULTANTS] as const) {
      expect(await refused(who, insertCost(id, who)), who).toBe(DENIED);
    }
    await rows('mainContractor', insertCost(id, 'mainContractor'));
    const read = sql`select deviation_id from deviation_commercial where deviation_id = ${id}`;
    expect(await rows('developer', read)).toHaveLength(1);
    for (const who of ['mepContractor', ...CONSULTANTS] as const) {
      expect(await rows(who, read), who).toEqual([]);
    }
  });

  it('is no longer changed once the assessment has started', async () => {
    const id = await raised();
    await rows('mainContractor', insertCost(id, 'mainContractor'));
    await assess(id);
    const change = sql`update deviation_commercial set cost_impact_minor = 1
                       where deviation_id = ${id} returning deviation_id`;
    expect(await rows('mainContractor', change)).toEqual([]);
  });
});
