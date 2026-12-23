import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';
import {
  findNamedPersonViolations,
  NAMED_PERSON_TABLES,
  RUNNING_ROLES,
  runningLogins,
} from './support/isolation/named-person-rules.js';

/** Named workers never reach a client or a consultant (L-061), whatever permission they hold. */

let postgres: PostgresFixture;

beforeAll(async () => {
  postgres = await startPostgres();
});

afterAll(async () => {
  await postgres.stop();
});

/** Runs `work` on one client inside a transaction that is always rolled back. */
async function rolledBack<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await postgres.adminPool.connect();
  try {
    await client.query('begin');
    return await work(client);
  } finally {
    await client.query('rollback');
    client.release();
  }
}

const violationsAfter = (
  statements: string[],
  registry = NAMED_PERSON_TABLES,
): ReturnType<typeof findNamedPersonViolations> =>
  rolledBack(async (client) => {
    await client.query(['select 1', ...statements].join(';\n'));
    return findNamedPersonViolations(client, registry);
  });

describe('a named worker', () => {
  // The refusal is a column privilege, so no request setting can change it.
  it.each([
    ['with a party in scope', ['app.tenant_id', 'app.project_id', 'app.party_org_id']],
    ['with no party in scope', ['app.tenant_id', 'app.project_id']],
  ])('cannot be read by the application %s', async (_name, settings) => {
    await rolledBack(async (client) => {
      await client.query('select set_config(name, $2, true) from unnest($1::text[]) name', [
        settings,
        randomUUID(),
      ]);
      await client.query('set local role pm_app');

      await expect(client.query('select worker_ref from attendance_ingest')).rejects.toMatchObject({
        code: '42501',
        message: expect.stringContaining('permission denied') as unknown,
      });
    });
  });
});

describe('the named-person fitness rule', () => {
  it('passes on the migrated schema', async () => {
    expect(await findNamedPersonViolations(postgres.adminPool)).toEqual([]);
  });

  it('knows every login of the database', async () => {
    expect(await runningLogins(postgres.adminPool)).toEqual([...RUNNING_ROLES].sort());
  });

  it('checks a login nobody has listed', async () => {
    const found = await violationsAfter([
      'create role pm_newcomer login',
      'grant select (worker_ref) on attendance_ingest to pm_newcomer',
    ]);

    expect(found).toEqual([expect.objectContaining({ rule: 'readable' })]);
  });

  it.each(RUNNING_ROLES)('reports a mistaken read grant to %s', async (role) => {
    const found = await violationsAfter([
      `grant select (worker_ref) on attendance_ingest to ${role}`,
    ]);

    expect(found).toEqual([expect.objectContaining({ rule: 'readable' })]);
  });

  it.each([
    'create table roster (worker_id uuid)',
    'create table hr (emirates_id_number text)',
    'create view gate as select worker_ref from attendance_ingest',
    'create table hr (employee_id uuid)',
    'create table hr (labourer_id uuid)',
    'create table hr (worker_name text)',
    'create table hr (full_name_ar text)',
    'create table hr (mobile text)',
    'create table hr (contact_phone_number text)',
    'create table hr (date_of_birth date)',
  ])('reports an unregistered person column: %s', async (statement) => {
    expect(await violationsAfter([statement])).toEqual([
      expect.objectContaining({ rule: 'unregistered' }),
    ]);
  });

  const OWNER_ONLY = { ...NAMED_PERSON_TABLES, 'public.roster': 'owner-only' } as const;
  const ROSTER = [
    'create table roster (worker_id uuid, owner_org_id uuid)',
    'alter table roster enable row level security',
    'grant select on roster to pm_app',
  ];
  const HOLDER = "owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid";

  it.each([
    ['no policy', []],
    ['a permissive policy', [`create policy prv_owner_org on roster using (${HOLDER})`]],
    ['a trivial policy', ['create policy prv_owner_org on roster as restrictive using (true)']],
    [
      'a policy for inserts only',
      [`create policy prv_owner_org on roster as restrictive for insert with check (${HOLDER})`],
    ],
    [
      'the holder policy widened',
      [`create policy prv_owner_org on roster as restrictive using (${HOLDER} or true)`],
    ],
    [
      'writes left open by its WITH CHECK',
      [`create policy prv_owner_org on roster as restrictive using (${HOLDER}) with check (true)`],
    ],
    [
      'a holder policy that does not bind the reader',
      [`create policy prv_owner_org on roster as restrictive to pm_relay using (${HOLDER})`],
    ],
  ])('reports an owner-only table with %s', async (_name, policy) => {
    expect(await violationsAfter([...ROSTER, ...policy], OWNER_ONLY)).toEqual([
      expect.objectContaining({ table: 'public.roster', rule: 'no-owner-policy' }),
    ]);
  });

  it('accepts an owner-only table with the restrictive holder policy', async () => {
    const policy = `create policy prv_owner_org on roster as restrictive using (${HOLDER})`;

    expect(await violationsAfter([...ROSTER, policy], OWNER_ONLY)).toEqual([]);
  });

  it('reports an exemption whose column is gone', async () => {
    const found = await violationsAfter(['alter table users drop column mobile']);

    expect(found).toEqual([
      expect.objectContaining({ table: 'public.users.mobile', rule: 'stale-registration' }),
    ]);
  });

  it('reports a registration whose table has no person column', async () => {
    expect(await violationsAfter([], OWNER_ONLY)).toEqual([
      expect.objectContaining({ table: 'public.roster', rule: 'stale-registration' }),
    ]);
  });
});
