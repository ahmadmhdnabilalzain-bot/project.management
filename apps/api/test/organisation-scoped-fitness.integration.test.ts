import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';
import { findTableClassViolations } from './support/table-class-fitness.js';

/** The class rule for a PRV table that belongs to an organisation and has no project line. */

const TABLE = 'class_probe.people';
const TENANT = `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid`;
const HOLDER = `owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid`;

const scopePolicy = (predicate: string) =>
  `create policy tenant_isolation on ${TABLE} to pm_app using (${predicate}) with check (${predicate})`;
const holderPolicy = (predicate: string, clauses = 'as restrictive for all to pm_app') =>
  `create policy prv_owner_org on ${TABLE} ${clauses} using (${predicate}) with check (${predicate})`;

const GOOD = {
  columns: 'tenant_id uuid, owner_org_id uuid',
  policies: [scopePolicy(TENANT), holderPolicy(HOLDER)],
};

let postgres: PostgresFixture;

beforeAll(async () => {
  postgres = await startPostgres();
});

afterAll(async () => {
  await postgres.stop();
});

async function probe(table: typeof GOOD, tableClass: 'PRV' | 'TEN' = 'PRV') {
  await postgres.adminPool.query(
    [
      'create schema class_probe',
      `create table ${TABLE} (${table.columns})`,
      `alter table ${TABLE} enable row level security`,
      ...table.policies,
    ].join(';\n'),
  );
  try {
    const found = await findTableClassViolations(postgres.adminPool, {
      tableClasses: { [TABLE]: tableClass },
      organisationScoped: { [TABLE]: 'probe' },
      schemas: ['class_probe'],
      checkUnclassified: false,
    });
    return found.map((violation) => violation.rule);
  } finally {
    await postgres.adminPool.query('drop schema class_probe cascade');
  }
}

describe('organisation-scoped PRV tables', () => {
  it('accepts the tenant policy with the exact holder policy', async () => {
    expect(await probe(GOOD)).toEqual([]);
  });

  it.each([
    ['a project line', { ...GOOD, columns: `${GOOD.columns}, project_id uuid` }],
    ['no holder policy', { ...GOOD, policies: [scopePolicy(TENANT)] }],
    [
      'a widened holder policy',
      { ...GOOD, policies: [scopePolicy(TENANT), holderPolicy(`${HOLDER} or true`)] },
    ],
    [
      'a holder policy for reads only',
      {
        ...GOOD,
        policies: [
          scopePolicy(TENANT),
          `create policy prv_owner_org on ${TABLE} as restrictive for select to pm_app using (${HOLDER})`,
        ],
      },
    ],
  ])('refuses %s', async (_name, table) => {
    expect(await probe(table)).toContain('organisation-scoped-invalid');
  });

  it('refuses a widened tenant policy', async () => {
    const table = { ...GOOD, policies: [scopePolicy('true'), holderPolicy(HOLDER)] };

    expect(await probe(table)).toContain('class-scope-policy-invalid');
  });

  it('refuses a listed table of another class', async () => {
    expect(await probe(GOOD, 'TEN')).toContain('organisation-scoped-invalid');
  });
});
