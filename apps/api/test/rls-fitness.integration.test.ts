import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type DatabaseFixture, startDatabaseFixture } from './support/database-fixture.js';
import { findRlsViolations } from './support/rls-fitness.js';

let container: DatabaseFixture['container'];
let adminPool: DatabaseFixture['adminPool'];
let fixture: DatabaseFixture;

beforeAll(async () => {
  fixture = await startDatabaseFixture();
  ({ container, adminPool } = fixture);
});

afterAll(async () => {
  await fixture.stop();
});

/**
 * Tables that are deliberately exempt from tenant RLS: "schema.table" -> why a
 * reviewer accepted it. Empty today. Adding an entry is a security decision.
 */
const RLS_ALLOWLIST: Readonly<Record<string, string>> = {};

/** Tables whose owning-tenant column is not `tenant_id`. The tenants table is keyed by its own id. */
const RLS_TENANT_COLUMNS: Readonly<Record<string, string>> = { 'public.tenants': 'id' };

describe('row-level security fitness function', () => {
  // Future modules cannot forget RLS: the live catalogue is checked on every run.
  it('every application table enables and forces RLS, and every policy is tenant-scoped', async () => {
    const violations = await findRlsViolations(adminPool, {
      allowlist: RLS_ALLOWLIST,
      tenantColumns: RLS_TENANT_COLUMNS,
    });

    expect(violations).toEqual([]);
  });

  it('actually inspects the application tables (guards against a vacuous pass)', async () => {
    const { rows } = await adminPool.query<{ count: string }>(
      `select count(*) from pg_policies where schemaname = 'public'`,
    );

    expect(Number(rows[0]?.count)).toBeGreaterThan(0);
  });
});

describe('row-level security fitness function: the checker itself', () => {
  it('refuses to pass when an unrestricted scan finds no application tables', async () => {
    // A catalogue query that matches nothing must be an error, not a clean bill of health.
    await adminPool.query('drop database if exists fitness_empty');
    await adminPool.query('create database fitness_empty');
    const emptyUrl = new URL(container.getConnectionUri());
    emptyUrl.pathname = '/fitness_empty';
    const emptyPool = new pg.Pool({ connectionString: emptyUrl.toString(), max: 1 });
    try {
      await expect(findRlsViolations(emptyPool)).rejects.toThrow(/found no application tables/);
    } finally {
      await emptyPool.end();
      await adminPool.query('drop database fitness_empty');
    }
  });

  // Each case builds a deliberately bad table in a scratch schema and expects the rule to fire.
  const SCRATCH = 'fitness_probe';
  const probe = async (
    setup: string,
    allowlist: Readonly<Record<string, string>> = {},
    tenantColumns: Readonly<Record<string, string>> = {},
  ) => {
    await adminPool.query(`drop schema if exists ${SCRATCH} cascade; create schema ${SCRATCH};`);
    try {
      await adminPool.query(setup);
      return await findRlsViolations(adminPool, { schemas: [SCRATCH], allowlist, tenantColumns });
    } finally {
      await adminPool.query(`drop schema ${SCRATCH} cascade`);
    }
  };

  it('flags a table with RLS disabled even though it has no tenant_id column', async () => {
    const violations = await probe(`create table ${SCRATCH}.notes (id int)`);

    expect(violations).toEqual([
      expect.objectContaining({ table: `${SCRATCH}.notes`, rule: 'rls-not-enabled' }),
    ]);
  });

  it('flags a table with forced RLS and no policy at all (deny-all by mistake)', async () => {
    const violations = await probe(
      `create table ${SCRATCH}.notes (tenant_id uuid);
       alter table ${SCRATCH}.notes enable row level security;
       alter table ${SCRATCH}.notes force row level security;`,
    );

    expect(violations).toEqual([
      expect.objectContaining({ table: `${SCRATCH}.notes`, rule: 'rls-no-policy' }),
    ]);
  });

  it('exempts a policy-less table only through an allowlist entry with a reason', async () => {
    const setup = `create table ${SCRATCH}.sealed (id int);
       alter table ${SCRATCH}.sealed enable row level security;
       alter table ${SCRATCH}.sealed force row level security;`;

    await expect(
      probe(setup, {
        [`${SCRATCH}.sealed`]: 'Deliberately deny-all: only the owner role reads it.',
      }),
    ).resolves.toEqual([]);
    await expect(probe(setup, { [`${SCRATCH}.sealed`]: '' })).rejects.toThrow(/needs a reason/);
  });

  it('flags a table that enables RLS but does not force it', async () => {
    const violations = await probe(
      `create table ${SCRATCH}.notes (id int); alter table ${SCRATCH}.notes enable row level security;`,
    );

    expect(violations).toEqual([
      expect.objectContaining({ table: `${SCRATCH}.notes`, rule: 'rls-not-forced' }),
    ]);
  });

  it('flags a policy whose USING expression does not reference app.tenant_id', async () => {
    const violations = await probe(
      `create table ${SCRATCH}.notes (id int);
       alter table ${SCRATCH}.notes enable row level security;
       alter table ${SCRATCH}.notes force row level security;
       create policy open_door on ${SCRATCH}.notes using (true);`,
    );

    expect(violations).toEqual([
      expect.objectContaining({
        rule: 'policy-not-tenant-scoped',
        detail: expect.stringContaining('USING') as unknown,
      }),
    ]);
  });

  it('flags a policy whose WITH CHECK expression does not reference app.tenant_id', async () => {
    const violations = await probe(
      `create table ${SCRATCH}.notes (tenant_id uuid);
       alter table ${SCRATCH}.notes enable row level security;
       alter table ${SCRATCH}.notes force row level security;
       create policy half_open on ${SCRATCH}.notes
         using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
         with check (true);`,
    );

    expect(violations).toEqual([
      expect.objectContaining({
        rule: 'policy-not-tenant-scoped',
        detail: expect.stringContaining('WITH CHECK') as unknown,
      }),
    ]);
  });

  it.each([
    ['an OR that makes it always true', `true or current_setting('app.tenant_id', true) is null`],
    [
      'an OR with a true branch after the tenant check',
      `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid or true`,
    ],
    [
      'a negated tenant check',
      `not (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`,
    ],
    [
      'the setting compared against something other than the tenant column',
      `current_setting('app.tenant_id', true) = 'x'`,
    ],
    [
      'an extra predicate that is not reviewed',
      `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and tenant_id is not null`,
    ],
    ['a cast without the nullif guard', `tenant_id = current_setting('app.tenant_id', true)::uuid`],
    ['a different column', `id = nullif(current_setting('app.tenant_id', true), '')::uuid`],
  ])('flags a leaky policy: %s', async (_reason, using) => {
    const violations = await probe(
      `create table ${SCRATCH}.notes (tenant_id uuid, id uuid);
       alter table ${SCRATCH}.notes enable row level security;
       alter table ${SCRATCH}.notes force row level security;
       create policy leaky on ${SCRATCH}.notes using (${using});`,
    );

    expect(violations).toEqual([expect.objectContaining({ rule: 'policy-not-tenant-scoped' })]);
  });

  it('accepts a table keyed by a different column only when that column is declared', async () => {
    const setup = `create table ${SCRATCH}.tenants (id uuid);
       alter table ${SCRATCH}.tenants enable row level security;
       alter table ${SCRATCH}.tenants force row level security;
       create policy own_row on ${SCRATCH}.tenants
         using (id = nullif(current_setting('app.tenant_id', true), '')::uuid);`;

    await expect(probe(setup)).resolves.toHaveLength(1);
    await expect(probe(setup, {}, { [`${SCRATCH}.tenants`]: 'id' })).resolves.toEqual([]);
  });

  it('accepts a forced table whose policy is scoped by app.tenant_id', async () => {
    const violations = await probe(
      `create table ${SCRATCH}.notes (tenant_id uuid);
       alter table ${SCRATCH}.notes enable row level security;
       alter table ${SCRATCH}.notes force row level security;
       create policy scoped on ${SCRATCH}.notes
         using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);`,
    );

    expect(violations).toEqual([]);
  });

  it('exempts only allowlisted tables, and an allowlist entry needs a reason', async () => {
    const setup = `create table ${SCRATCH}.reference_data (code text)`;

    await expect(
      probe(setup, { [`${SCRATCH}.reference_data`]: 'Global lookup table, no tenant data.' }),
    ).resolves.toEqual([]);
    await expect(probe(setup, { [`${SCRATCH}.reference_data`]: ' ' })).rejects.toThrow(
      /needs a reason/,
    );
  });
});
