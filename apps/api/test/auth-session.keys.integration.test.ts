import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalKeyProvider } from '../src/modules/auth-session/adapters/local-key-provider.js';
import { SessionKeyRepository } from '../src/modules/auth-session/repositories/session-key.repository.js';
import { DataKeyService } from '../src/modules/auth-session/services/data-key.service.js';
import type { Database } from '../src/platform/database/database.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

let fixture: MigratedPostgres;
let database: Database;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(6);
});

afterAll(async () => {
  await fixture.stop();
});

const activeRows = () =>
  fixture.adminPool.query('select kid from session_key where retired_at is null');

describe('session_key table (ADR-0011 D2)', () => {
  it('lets pm_app INSERT and SELECT, and UPDATE only retired_at', async () => {
    const table = await fixture.adminPool.query<{ privilege_type: string }>(
      `select privilege_type from information_schema.role_table_grants
        where grantee = 'pm_app' and table_name = 'session_key' order by privilege_type`,
    );
    expect(table.rows.map((r) => r.privilege_type)).toEqual(['INSERT', 'SELECT']);
    const columns = await fixture.adminPool.query<{ column_name: string }>(
      `select column_name from information_schema.column_privileges
        where grantee = 'pm_app' and table_name = 'session_key' and privilege_type = 'UPDATE'`,
    );
    expect(columns.rows.map((r) => r.column_name)).toEqual(['retired_at']);
  });

  it('refuses DELETE and an UPDATE of the wrapped key, even to pm_app', async () => {
    await expect(database.client.execute(sql`delete from session_key`)).rejects.toThrow();
    await expect(
      database.client.execute(sql`update session_key set wrapped_dek = '\\x00'`),
    ).rejects.toThrow();
  });

  it('allows exactly one active row when replicas race to create the first key', async () => {
    const repository = new SessionKeyRepository(database.client);
    const attempts = await Promise.all(
      Array.from({ length: 8 }, () =>
        repository.insertActive(randomUUID(), randomBytes(60), 'local'),
      ),
    );

    expect(attempts.filter((row) => row !== undefined)).toHaveLength(1);
    expect((await activeRows()).rowCount).toBe(1);
  });

  it('accepts a new active key once the previous one is retired', async () => {
    const repository = new SessionKeyRepository(database.client);
    const current = await repository.findActive();
    expect(await repository.insertActive(randomUUID(), randomBytes(60), 'local')).toBeUndefined();

    await database.client.execute(
      sql`update session_key set retired_at = now() where kid = ${current?.kid ?? ''}::uuid`,
    );
    const next = await repository.insertActive(randomUUID(), randomBytes(60), 'local');

    expect(next).toBeDefined();
    expect((await activeRows()).rowCount).toBe(1);
    expect(await repository.findByKid(current?.kid ?? '')).toBeDefined();
  });

  it('rejects an empty wrapped key and an empty provider name', async () => {
    const repository = new SessionKeyRepository(database.client);
    await expect(
      repository.insertActive(randomUUID(), Buffer.alloc(0), 'local'),
    ).rejects.toMatchObject({ cause: { constraint: 'session_key_wrapped_not_empty' } });
    await expect(repository.insertActive(randomUUID(), randomBytes(60), '')).rejects.toMatchObject({
      cause: { constraint: 'session_key_provider_not_blank' },
    });
  });
});

describe('DataKeyService against the real table', () => {
  it('creates one wrapped key shared by every replica that starts together, and never stores it in the clear', async () => {
    await fixture.adminPool.query('delete from session_key');
    const provider = new LocalKeyProvider(randomBytes(32));
    const replicas = Array.from(
      { length: 5 },
      () => new DataKeyService(new SessionKeyRepository(database.client), provider),
    );

    const keys = await Promise.all(replicas.map((replica) => replica.activeKey()));

    expect(new Set(keys.map((k) => k.kid)).size).toBe(1);
    expect(new Set(keys.map((k) => k.key.toString('hex'))).size).toBe(1);
    expect((await activeRows()).rowCount).toBe(1);
    const stored = await fixture.adminPool.query<{ wrapped_dek: Buffer }>(
      'select wrapped_dek from session_key',
    );
    expect(stored.rows[0]?.wrapped_dek.includes(keys[0]?.key ?? Buffer.alloc(0))).toBe(false);
  });
});
