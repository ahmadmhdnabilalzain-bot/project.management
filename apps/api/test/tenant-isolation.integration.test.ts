import { Writable } from 'node:stream';
import { eq } from 'drizzle-orm';
import type pg from 'pg';
import { pino } from 'pino';
import { loadConfig } from '../src/config/index.js';
import { createLoggerOptions } from '../src/platform/logging/logger-options.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  startTenantIsolationHarness,
  type TenantIsolationHarness,
  TENANT_A,
  TENANT_B,
  failureMessage,
} from './support/tenant-isolation-harness.js';
import type { Database } from '../src/platform/database/database.js';
import { projects, tenants } from '../src/platform/database/schema/index.js';

let harness: TenantIsolationHarness;
let adminPool: pg.Pool;
let database: Database;

beforeAll(async () => {
  harness = await startTenantIsolationHarness();
  ({ adminPool, database } = harness);
});

afterAll(async () => {
  await harness.stop();
});

const projectNames = (rows: { name: string }[]): string[] => rows.map((row) => row.name).sort();

describe('tenant isolation (row-level security)', () => {
  it('tenant A reads only tenant A projects', async () => {
    const rows = await database.withTenant(TENANT_A, (tx) => tx.select().from(projects));

    expect(projectNames(rows)).toEqual(['A / Tower 1', 'A / Tower 2']);
  });

  it('tenant B cannot see tenant A projects, even when asking for them by id', async () => {
    const [aProject] = await database.withTenant(TENANT_A, (tx) =>
      tx.select().from(projects).limit(1),
    );
    expect(aProject).toBeDefined();

    const rows = await database.withTenant(TENANT_B, (tx) =>
      tx
        .select()
        .from(projects)
        .where(eq(projects.id, aProject?.id ?? '')),
    );

    expect(rows).toEqual([]);
  });

  it('a query without tenant context returns no rows', async () => {
    const rows = await database.client.select().from(projects);

    expect(rows).toEqual([]);
  });

  it('a connection reused after withTenant does not keep the previous tenant', async () => {
    await database.withTenant(TENANT_A, (tx) => tx.select().from(projects));

    const rows = await database.client.select().from(projects);

    expect(rows).toEqual([]);
  });

  it('refuses to insert a project into another tenant', async () => {
    const attempt = database.withTenant(TENANT_A, (tx) =>
      tx.insert(projects).values({ tenantId: TENANT_B, name: 'Smuggled' }),
    );

    expect(await failureMessage(attempt)).toMatch(/row-level security/i);
  });

  it('refuses to move a project to another tenant by updating tenant_id', async () => {
    const attempt = database.withTenant(TENANT_A, (tx) =>
      tx.update(projects).set({ tenantId: TENANT_B }).where(eq(projects.name, 'A / Tower 1')),
    );

    expect(await failureMessage(attempt)).toMatch(/row-level security/i);
    const stillA = await database.withTenant(TENANT_A, (tx) => tx.select().from(projects));
    expect(projectNames(stillA)).toEqual(['A / Tower 1', 'A / Tower 2']);
  });

  it('updates and deletes cannot touch another tenant rows', async () => {
    const updated = await database.withTenant(TENANT_A, (tx) =>
      tx
        .update(projects)
        .set({ name: 'Hijacked' })
        .where(eq(projects.name, 'B / Villa'))
        .returning(),
    );
    const deleted = await database.withTenant(TENANT_A, (tx) =>
      tx.delete(projects).where(eq(projects.name, 'B / Villa')).returning(),
    );

    expect(updated).toEqual([]);
    expect(deleted).toEqual([]);
    const survivors = await database.withTenant(TENANT_B, (tx) => tx.select().from(projects));
    expect(projectNames(survivors)).toEqual(['B / Villa']);
  });

  it('a tenant sees only its own tenant row', async () => {
    const rows = await database.withTenant(TENANT_A, (tx) => tx.select().from(tenants));

    expect(rows.map((row) => row.name)).toEqual(['Tenant A']);
  });
});

describe('database role model', () => {
  it('the runtime role can neither bypass row-level security nor own the tables', async () => {
    const roles = await adminPool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `select rolsuper, rolbypassrls from pg_roles where rolname = 'pm_app'`,
    );
    const owners = await adminPool.query<{ tableowner: string }>(
      `select tableowner from pg_tables where schemaname = 'public' and tablename in ('projects', 'tenants')`,
    );

    expect(roles.rows).toEqual([{ rolsuper: false, rolbypassrls: false }]);
    expect(owners.rows.map((row) => row.tableowner)).toEqual(['pm_migrator', 'pm_migrator']);
  });

  it('the runtime role cannot run DDL', async () => {
    const attempt = database.client.execute('create table pm_escape (id int)');

    expect(await failureMessage(attempt)).toMatch(/permission denied/i);
  });

  it('enforces the project foreign key and NOT NULL tenant at the database level', async () => {
    const orphan = adminPool.query(
      `insert into projects (tenant_id, name) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Orphan')`,
    );
    const nameless = adminPool.query(`insert into projects (tenant_id, name) values ($1, null)`, [
      TENANT_A,
    ]);

    await expect(orphan).rejects.toThrow(/foreign key/i);
    await expect(nameless).rejects.toThrow(/not-null/i);
  });
});

describe('logging a real database error (threat model T-29)', () => {
  it('never writes the conflicting key, the bound values or the server detail to the log', async () => {
    const [existing] = await database.withTenant(TENANT_A, (tx) =>
      tx.select().from(projects).limit(1),
    );
    expect(existing).toBeDefined();
    const attempt = database.withTenant(TENANT_A, (tx) =>
      tx
        .insert(projects)
        .values({ id: existing?.id ?? '', tenantId: TENANT_A, name: 'BOUND-NAME-VALUE' }),
    );
    const error = await attempt.then(
      () => undefined,
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(Error);

    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        lines.push(chunk.toString());
        callback();
      },
    });
    const config = loadConfig({ DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm' });
    pino(createLoggerOptions(config), sink).error({ err: error }, 'insert failed');

    const logged = lines.join('');
    expect(logged).toContain('23505');
    expect(logged).not.toContain('BOUND-NAME-VALUE');
    expect(logged).not.toContain(existing?.id ?? 'unreachable');
    expect(logged).not.toContain('already exists');
  });
});
