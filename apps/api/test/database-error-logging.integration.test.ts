import { Writable } from 'node:stream';
import { sql } from 'drizzle-orm';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/index.js';
import type { Database } from '../src/platform/database/database.js';
import { projects } from '../src/platform/database/schema/index.js';
import { createLoggerOptions } from '../src/platform/logging/logger-options.js';
import {
  startTenantIsolationHarness,
  TENANT_A,
  type TenantIsolationHarness,
} from './support/tenant-isolation-harness.js';

let database: Database;
let harness: TenantIsolationHarness;

beforeAll(async () => {
  harness = await startTenantIsolationHarness();
  ({ database } = harness);
});

afterAll(async () => {
  await harness.stop();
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
    const config = loadConfig({
      DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
      DEPLOYMENT_PROFILE: 'local', // not production: no object storage needed here
    });
    pino(createLoggerOptions(config), sink).error({ err: error }, 'insert failed');

    const logged = lines.join('');
    expect(logged).toContain('23505');
    expect(logged).not.toContain('BOUND-NAME-VALUE');
    expect(logged).not.toContain(existing?.id ?? 'unreachable');
    expect(logged).not.toContain('already exists');
  });

  it.each([
    ['an invalid uuid', 'uuid', 'IBAN-AE070331234567890123456', '22P02'],
    ['an out-of-range date', 'date', '2026-13-45', '22008'],
  ])(
    'never writes the value of %s (SQLSTATE class 22) to the log',
    async (_case, type, value, code) => {
      // The value is a bound parameter, as in every application query.
      const attempt = database.client.execute(sql`select ${value}::${sql.raw(type)}`);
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
      const config = loadConfig({
        DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
        DEPLOYMENT_PROFILE: 'local', // not production: no object storage needed here
      });
      pino(createLoggerOptions(config), sink).error({ err: error }, 'query failed');

      const logged = lines.join('');
      expect(logged).toContain(code);
      expect(logged).not.toContain(value);
    },
  );
});
