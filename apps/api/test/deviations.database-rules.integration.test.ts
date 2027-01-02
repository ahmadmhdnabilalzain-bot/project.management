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

const withdraw = (id: string) => rows('mainContractor', set(id, sql`status = 'withdrawn'`));

describe('the register row of a deviation', () => {
  it('is read by the parties, the client side and the consultants, and starts as raised', async () => {
    const id = await raised();
    const seen = (who: PartyKey) => rows(who, sql`select id from deviations where id = ${id}`);
    for (const who of ['mainContractor', 'developer', ...CONSULTANTS] as const) {
      expect(await seen(who), who).toHaveLength(1);
    }
    // Another contractor of the project reads nothing of it.
    expect(await seen('mepContractor')).toHaveLength(0);
    expect(
      await refused('mainContractor', insertDeviation(randomUUID(), 'mainContractor', 'closed')),
    ).toBe(CHECK);
    expect(await refused('developer', insertDeviation(randomUUID(), 'mainContractor'))).toBe(
      DENIED,
    );
  });

  it('is raised against a contract by its parties alone, a mismatch with a sample aside', async () => {
    const other = (kind: string) => sql`
      insert into deviations (id, tenant_id, project_id, contract_id, source_kind, title_en, lang,
                              category, severity, raised_by_org_id, raised_by_participant_id,
                              created_by, location_node_id)
      values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${ids.main}, ${kind}, 'Tile', 'en',
              'material_substitution', 'minor', ${PARTY.mepContractor}, ${PARTY.mepContractor},
              ${randomUUID()}, null)`;
    for (const kind of ['substitution_request', 'value_engineering', 'technical_query']) {
      expect(await refused('mepContractor', other(kind)), kind).toBe(DENIED);
    }
    // The policy lets a mismatch through: only the rule that it names a place stops this one.
    expect(await refused('mepContractor', other('sample_mismatch'))).toBe(CHECK);
  });

  it('is written in the name of its writer alone', async () => {
    const borrowed = sql`
      insert into deviations (id, tenant_id, project_id, contract_id, source_kind, title_en, lang,
                              category, severity, raised_by_org_id, raised_by_participant_id,
                              created_by)
      values (${randomUUID()}, ${TENANT}, ${PROJECT}, ${ids.main}, 'substitution_request', 'Tile',
              'en', 'material_substitution', 'minor', ${PARTY.mainContractor},
              ${PARTY.mainContractor}, ${randomUUID()})`;
    expect(await refused('developer', borrowed)).toBe(DENIED);
  });

  it('is frozen once ended, its words and its reason too', async () => {
    const id = await raised();
    await withdraw(id);
    for (const change of [sql`title_en = 'Later'`, sql`severity = 'critical'`]) {
      expect(await refused('mainContractor', set(id, change))).toBe(CHECK);
    }
  });

  it('starts without the words that only a later step may write', async () => {
    for (const column of ['conditions', 'no_adjustment_reason', 'end_reason']) {
      const id = randomUUID();
      const insert = sql`
        insert into deviations (id, tenant_id, project_id, contract_id, source_kind, title_en,
                                lang, category, severity, raised_by_org_id,
                                raised_by_participant_id, created_by, ${sql.raw(column)})
        values (${id}, ${TENANT}, ${PROJECT}, ${ids.main}, 'substitution_request', 'Tile', 'en',
                'material_substitution', 'minor', ${PARTY.mainContractor},
                ${PARTY.mainContractor}, ${randomUUID()}, 'AED 4,000')`;
      expect(await refused('mainContractor', insert), column).toBe(CHECK);
    }
  });

  it('keeps the finding and its gravity to its raiser', async () => {
    const id = await raised('supervision');
    for (const change of [sql`title_en = 'Reworded'`, sql`severity = 'critical'`]) {
      expect(await refused('mainContractor', set(id, change))).toBe(CHECK);
      await rows('supervision', set(id, change));
    }
  });

  it('is only withdrawn by its raiser, or marked a duplicate on the contract', async () => {
    const id = await raised('supervision');
    expect(await refused('mainContractor', set(id, sql`status = 'withdrawn'`))).toBe(CHECK);
    expect(await refused('mainContractor', set(id, sql`status = 'superseded'`))).toBe(CHECK);
    await rows('supervision', set(id, sql`status = 'superseded', end_reason = 'Twice'`));
    expect(await refused('supervision', set(id, sql`status = 'raised'`))).toBe(CHECK);
  });

  it('takes no kind, owner flag, number or decision from anyone on the side', async () => {
    const id = await raised();
    for (const change of [
      sql`source_kind = 'value_engineering'`,
      sql`owner_approval_required = false`,
    ]) {
      expect(await refused('mainContractor', set(id, change))).toBe(DENIED);
    }
    for (const change of [sql`ref = 'DEV-9'`, sql`decision = 'accepted', decided_at = now()`]) {
      expect(await refused('mainContractor', set(id, change))).toBe(CHECK);
    }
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
    const id = await raised('supervision');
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

  it('is no longer changed once the deviation has ended', async () => {
    const id = await raised();
    await rows('mainContractor', insertCost(id, 'mainContractor'));
    await withdraw(id);
    const change = sql`update deviation_commercial set cost_impact_minor = 1
                       where deviation_id = ${id} returning deviation_id`;
    expect(await rows('mainContractor', change)).toEqual([]);
  });
});

describe('a suspended party', () => {
  it('neither raises a finding nor changes one it raised before', async () => {
    const id = await raised('supervision');
    const status = (value: string) =>
      world.postgres.adminPool.query(`update participants set status = $2 where id = $1`, [
        PARTY.supervision,
        value,
      ]);
    await status('suspended');
    try {
      expect(await refused('supervision', insertDeviation(randomUUID(), 'supervision'))).toBe(
        DENIED,
      );
      expect(await rows('supervision', set(id, sql`title_en = 'Later'`))).toEqual([]);
    } finally {
      await status('active');
    }
  });
});

/** Starts the assessment as the engineer on the contract does. */
const start = (id: string, extra: SQL = sql``) =>
  set(
    id,
    sql`status = 'under_assessment', ref = ${`DEV-${id.slice(0, 8)}`}, spec_section_ref = '09 30 00'${extra}`,
  );
const accept = sql`status = 'accepted', decision = 'accepted', decided_at = now()`;
const reject = sql`status = 'rejected', decision = 'rejected_rework', decided_at = now()`;
const ownerFlag = async (id: string) =>
  (
    await rows(
      'supervision',
      sql`select owner_approval_required as owner from deviations where id = ${id}`,
    )
  )[0]?.['owner'];

describe('the chain of a deviation', () => {
  beforeAll(async () => {
    await rows(
      'developer',
      sql`insert into contract_approval_policies
            (tenant_id, project_id, contract_id, currency, owner_approval_always,
             owner_reserved_deviation_severities, set_by_participant_id)
          values (${TENANT}, ${PROJECT}, ${ids.main}, 'AED', false, '{major}', ${PARTY.developer})`,
    );
  });

  it('is started by a consultant of the contract, with a number and a clause', async () => {
    const id = await raised();
    for (const who of ['mainContractor', 'developer'] as const) {
      expect(await refused(who, start(id)), who).toBe(CHECK);
    }
    expect(await refused('supervision', set(id, sql`status = 'under_assessment'`))).toBe(CHECK);
    await rows('supervision', start(id));
    expect(await ownerFlag(id)).toBe(false);
  });

  it.each([
    ['a severity the contract reserves', sql`, severity = 'major'`],
    ['a critical one', sql`, severity = 'critical'`],
    ['one that touches an authority approval', sql`, affects_authority_approval = true`],
  ])('goes to the owner for %s', async (_, extra) => {
    const id = await raised();
    await rows('supervision', start(id, extra));
    expect(await ownerFlag(id)).toBe(true);
    expect(await refused('supervision', set(id, accept))).toBe(CHECK);
  });

  it.each([
    ['a critical severity', sql`severity = 'critical'`, sql`, severity = 'minor'`],
    ['a reserved severity', sql`severity = 'major'`, sql`, severity = 'minor'`],
    [
      'an authority approval',
      sql`affects_authority_approval = true`,
      sql`, affects_authority_approval = false`,
    ],
  ])('keeps the owner where the assessor lowers %s the raiser stated', async (_, said, lower) => {
    const id = await raised();
    await rows('mainContractor', set(id, said));
    await rows('supervision', start(id, lower));
    expect(await ownerFlag(id)).toBe(true);
  });

  it('goes to the owner when it has a cost, which is frozen once it waits there', async () => {
    const id = await raised();
    await rows('mainContractor', insertCost(id, 'mainContractor'));
    await rows('supervision', start(id));
    expect(await ownerFlag(id)).toBe(true);
    await rows('supervision', set(id, sql`status = 'awaiting_owner'`));
    const change = sql`update deviation_commercial set cost_impact_minor = -200
                        where deviation_id = ${id} returning deviation_id`;
    expect(await rows('mainContractor', change)).toEqual([]);
  });

  it('lets no contractor bind a chain to a finding without a cost', async () => {
    const id = await raised();
    await rows('supervision', start(id));
    const bind = set(id, sql`workflow_instance_id = ${randomUUID()}`);
    expect(await refused('mainContractor', bind)).toBe(CHECK);
  });

  it('takes no cost for a finding that waits for the owner, even past the row policy', async () => {
    const id = await raised();
    await rows('supervision', start(id, sql`, severity = 'major'`));
    await rows('supervision', set(id, sql`status = 'awaiting_owner'`));
    const late = world.postgres.adminPool.query(
      `insert into deviation_commercial (tenant_id, project_id, contract_id, deviation_id, currency,
                                         cost_impact_minor, updated_by_participant_id)
       values ($1, $2, $3, $4, 'AED', -100, $5)`,
      [TENANT, PROJECT, ids.main, id, PARTY.mainContractor],
    );
    await expect(late).rejects.toMatchObject({ code: CHECK });
  });

  it('is accepted by the consultant where the owner need not, and by nobody else', async () => {
    const id = await raised();
    await rows('supervision', start(id));
    for (const who of ['mainContractor', 'developer'] as const) {
      expect(await refused(who, set(id, accept)), who).toBe(CHECK);
    }
    expect(await refused('supervision', set(id, sql`status = 'awaiting_owner'`))).toBe(CHECK);
    expect(await refused('supervision', set(id, sql`status = 'accepted'`))).toBe(CHECK);
    await rows('supervision', set(id, accept));
    expect(await refused('supervision', set(id, reject))).toBe(CHECK);
  });

  it('waits for the owner, whom the consultant cannot stand in for', async () => {
    const id = await raised();
    await rows('supervision', start(id, sql`, severity = 'major'`));
    await rows('supervision', set(id, sql`status = 'awaiting_owner'`));
    for (const who of ['supervision', 'mainContractor'] as const) {
      expect(await refused(who, set(id, accept)), who).toBe(CHECK);
    }
    await rows('developer', set(id, accept));
  });

  it('keeps its words, gravity and number once started', async () => {
    const id = await raised('pmc');
    await rows('supervision', start(id));
    for (const change of [
      sql`title_en = 'Later'`,
      sql`severity = 'critical'`,
      sql`spec_section_ref = 'x'`,
      sql`ref = 'DEV-0'`,
    ]) {
      for (const who of ['pmc', 'supervision'] as const) {
        expect(await refused(who, set(id, change)), who).toBe(CHECK);
      }
    }
  });

  it('shows the mirror to the parties of the contract alone', async () => {
    const mirror = sql`select contract_id from deviation_owner_rules where contract_id = ${ids.main}`;
    for (const who of ['developer', 'mainContractor', 'supervision'] as const) {
      expect(await rows(who, mirror), who).toHaveLength(1);
    }
    for (const who of ['mepContractor', 'leadConsultant'] as const) {
      expect(await rows(who, mirror), who).toEqual([]);
    }
  });

  it('sends a finding to the owner when its first cost arrives during the assessment', async () => {
    const id = await raised();
    await rows('supervision', start(id));
    expect(await ownerFlag(id)).toBe(false);
    await rows('mainContractor', insertCost(id, 'mainContractor'));
    expect(await ownerFlag(id)).toBe(true);
    expect(await refused('supervision', set(id, accept))).toBe(CHECK);
  });

  it('takes no cost once the finding waits for the owner', async () => {
    const id = await raised();
    await rows('supervision', start(id, sql`, severity = 'major'`));
    await rows('supervision', set(id, sql`status = 'awaiting_owner'`));
    expect(await refused('mainContractor', insertCost(id, 'mainContractor'))).toBe(DENIED);
  });

  it('follows the policy through a mirror that only the employer writes', async () => {
    const mirror = sql`select owner_always from deviation_owner_rules where contract_id = ${ids.main}`;
    expect(await rows('supervision', mirror)).toEqual([{ owner_always: false }]);
    const loosen = sql`update deviation_owner_rules set reserved_severities = '{}'
                        where contract_id = ${ids.main} returning contract_id`;
    for (const who of ['mainContractor', 'supervision'] as const) {
      expect(await rows(who, loosen), who).toEqual([]);
    }
    await rows(
      'developer',
      sql`update contract_approval_policies set owner_approval_always = true
           where contract_id = ${ids.main}`,
    );
    expect(await rows('supervision', mirror)).toEqual([{ owner_always: true }]);
    const id = await raised();
    await rows('supervision', start(id));
    expect(await ownerFlag(id)).toBe(true);
  });
});
