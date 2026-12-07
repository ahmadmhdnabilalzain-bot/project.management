import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  NUMBERING_ERROR_REASONS,
  NumberingError,
  NumberingService,
} from '../src/platform/numbering/index.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROJECT_A1 = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const PROJECT_A2 = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
/** Tenant A, no code yet (a legacy project). */
const PROJECT_A3 = 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3';
const PROJECT_B1 = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
const UNKNOWN_PROJECT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const CONCURRENT_ALLOCATORS = 20;

let postgres: MigratedPostgres;
let database: Database;
const service = new NumberingService({ debug: () => undefined });

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  const { adminPool } = postgres;
  await adminPool.query(
    `insert into tenants (id, name) values ($1, 'Tenant A'), ($2, 'Tenant B')`,
    [TENANT_A, TENANT_B],
  );
  await adminPool.query(
    `insert into projects (id, tenant_id, name, code) values
       ($1, $5, 'A / Tower 1', 'AAA1'), ($2, $5, 'A / Tower 2', 'AAA2'),
       ($3, $5, 'A / Legacy', null),    ($4, $6, 'B / Villa', 'BBB1')`,
    [PROJECT_A1, PROJECT_A2, PROJECT_A3, PROJECT_B1, TENANT_A, TENANT_B],
  );
  database = postgres.createAppDatabase(CONCURRENT_ALLOCATORS);
});

afterAll(async () => {
  await postgres.stop();
});

const allocate = (tenantId: string, projectId: string, series: string) =>
  database.withScope({ tenantId, projectId }, (tx) =>
    service.allocateNumber(tx, { projectId, series }),
  );

const counterRow = async (projectId: string, series: string) => {
  const { rows } = await postgres.adminPool.query<{ next_value: string; row_version: string }>(
    `select next_value, row_version from record_number_counter where project_id = $1 and series = $2`,
    [projectId, series],
  );
  return rows[0];
};

describe('allocateNumber: gap-free and serialised', () => {
  it('hands out consecutive values and the documented format', async () => {
    const first = await allocate(TENANT_A, PROJECT_A1, 'RFI');
    const second = await allocate(TENANT_A, PROJECT_A1, 'RFI');

    expect(first).toEqual({ value: 1, formatted: 'RFI-AAA1-0001' });
    expect(second).toEqual({ value: 2, formatted: 'RFI-AAA1-0002' });
  });

  it('issues exactly 1..20 with no duplicate and no gap to 20 concurrent transactions', async () => {
    const results = await Promise.all(
      Array.from({ length: CONCURRENT_ALLOCATORS }, () => allocate(TENANT_A, PROJECT_A1, 'WIR')),
    );

    const values = results.map((result) => result.value).sort((a, b) => a - b);
    expect(values).toEqual(Array.from({ length: CONCURRENT_ALLOCATORS }, (_unused, i) => i + 1));
    expect(new Set(results.map((result) => result.formatted)).size).toBe(CONCURRENT_ALLOCATORS);
    expect(await counterRow(PROJECT_A1, 'WIR')).toEqual({
      next_value: String(CONCURRENT_ALLOCATORS + 1),
      row_version: String(CONCURRENT_ALLOCATORS),
    });
  });

  it('leaves no gap when the caller rolls back', async () => {
    await allocate(TENANT_A, PROJECT_A1, 'NCR');
    await expect(
      database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1 }, async (tx) => {
        await service.allocateNumber(tx, { projectId: PROJECT_A1, series: 'NCR' });
        await service.allocateNumber(tx, { projectId: PROJECT_A1, series: 'NCR' });
        throw new Error('the record insert failed');
      }),
    ).rejects.toThrow('the record insert failed');

    const next = await allocate(TENANT_A, PROJECT_A1, 'NCR');

    expect(next.value).toBe(2);
  });

  it('gives the first number again when the very first allocation rolls back', async () => {
    await expect(
      database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A2 }, async (tx) => {
        await service.allocateNumber(tx, { projectId: PROJECT_A2, series: 'SNAG' });
        throw new Error('rolled back');
      }),
    ).rejects.toThrow('rolled back');
    expect(await counterRow(PROJECT_A2, 'SNAG')).toBeUndefined();

    expect((await allocate(TENANT_A, PROJECT_A2, 'SNAG')).value).toBe(1);
  });

  it('hands a rolled-back first number to the transaction that was waiting on it', async () => {
    let releaseFirst: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstHasNumber: () => void = () => undefined;
    const firstAllocated = new Promise<void>((resolve) => {
      firstHasNumber = resolve;
    });
    const first = database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A2 }, async (tx) => {
      await service.allocateNumber(tx, { projectId: PROJECT_A2, series: 'MIR' });
      firstHasNumber();
      await gate;
      throw new Error('first rolls back');
    });
    await firstAllocated;
    // Queues on the first transaction's uncommitted counter row.
    const second = allocate(TENANT_A, PROJECT_A2, 'MIR');
    releaseFirst();

    await expect(first).rejects.toThrow('first rolls back');
    expect((await second).value).toBe(1);
  });

  it('does not make other series or projects wait for an open transaction', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held: () => void = () => undefined;
    const holding = new Promise<void>((resolve) => {
      held = resolve;
    });
    const open = database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1 }, async (tx) => {
      await service.allocateNumber(tx, { projectId: PROJECT_A1, series: 'DSR' });
      held();
      await gate;
    });
    await holding;

    // Would deadlock the test (the open transaction is waiting for us) if these queued behind it.
    const otherSeries = await allocate(TENANT_A, PROJECT_A1, 'DSRX');
    const otherProject = await allocate(TENANT_A, PROJECT_A2, 'DSR');
    release();
    await open;

    expect(otherSeries.value).toBe(1);
    expect(otherProject.value).toBe(1);
  });
});

describe('allocateNumber: independence and isolation', () => {
  it('keeps two projects and two series independent', async () => {
    const a1Meeting = await allocate(TENANT_A, PROJECT_A1, 'MOM');
    const a1MeetingNext = await allocate(TENANT_A, PROJECT_A1, 'MOM');
    const a1Action = await allocate(TENANT_A, PROJECT_A1, 'ACT');
    const a2Meeting = await allocate(TENANT_A, PROJECT_A2, 'MOM');

    expect([a1Meeting.formatted, a1MeetingNext.formatted]).toEqual([
      'MOM-AAA1-0001',
      'MOM-AAA1-0002',
    ]);
    expect(a1Action.formatted).toBe('ACT-AAA1-0001');
    expect(a2Meeting.formatted).toBe('MOM-AAA2-0001');
  });

  it('gives two tenants separate counters that never see each other', async () => {
    const a = await allocate(TENANT_A, PROJECT_A1, 'ISO');
    const b = await allocate(TENANT_B, PROJECT_B1, 'ISO');
    const aAgain = await allocate(TENANT_A, PROJECT_A1, 'ISO');

    expect(a.formatted).toBe('ISO-AAA1-0001');
    expect(b.formatted).toBe('ISO-BBB1-0001');
    expect(aAgain.formatted).toBe('ISO-AAA1-0002');
    const visibleToB = await database.withScope(
      { tenantId: TENANT_B, projectId: PROJECT_B1 },
      async (tx) => {
        const { rows } = await tx.execute<{ tenant_id: string }>(
          sql`select tenant_id from record_number_counter where series = 'ISO'`,
        );
        return rows.map((row) => row.tenant_id);
      },
    );
    expect(visibleToB).toEqual([TENANT_B]);
  });

  it("refuses another tenant's project as not found and leaves its counter alone", async () => {
    await allocate(TENANT_B, PROJECT_B1, 'XTN');

    await expect(allocate(TENANT_A, PROJECT_B1, 'XTN')).rejects.toMatchObject({
      reason: NUMBERING_ERROR_REASONS.projectNotFound,
      status: 404,
    });

    expect(await counterRow(PROJECT_B1, 'XTN')).toMatchObject({ next_value: '2' });
  });
});

describe('allocateNumber: documented errors', () => {
  it('refuses a plain withTenant transaction (no project bound) and consumes nothing', async () => {
    const attempt = database.withTenant(TENANT_A, (tx) =>
      service.allocateNumber(tx, { projectId: PROJECT_A1, series: 'SCP' }),
    );

    await expect(attempt).rejects.toMatchObject({ reason: 'SCOPE_MISMATCH', status: 500 });
    expect(await counterRow(PROJECT_A1, 'SCP')).toBeUndefined();
  });

  it('refuses a transaction scoped to another project of the same tenant and consumes nothing', async () => {
    const attempt = database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A2 }, (tx) =>
      service.allocateNumber(tx, { projectId: PROJECT_A1, series: 'SCP' }),
    );

    await expect(attempt).rejects.toMatchObject({ reason: 'SCOPE_MISMATCH' });
    expect(await counterRow(PROJECT_A1, 'SCP')).toBeUndefined();
    expect(await counterRow(PROJECT_A2, 'SCP')).toBeUndefined();
  });

  it('reports an unknown project as PROJECT_NOT_FOUND (404 NOT_FOUND)', async () => {
    const error = await allocate(TENANT_A, UNKNOWN_PROJECT, 'WIR').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NumberingError);
    expect(error).toMatchObject({
      reason: NUMBERING_ERROR_REASONS.projectNotFound,
      code: 'NOT_FOUND',
      status: 404,
    });
  });

  it('reports a project without a code, creates no counter, and numbers it once the code exists', async () => {
    await expect(allocate(TENANT_A, PROJECT_A3, 'WIR')).rejects.toMatchObject({
      reason: NUMBERING_ERROR_REASONS.projectCodeMissing,
      code: 'PROJECT_CODE_MISSING',
      status: 422,
    });
    expect(await counterRow(PROJECT_A3, 'WIR')).toBeUndefined();

    await postgres.adminPool.query(`update projects set code = 'AAA3' where id = $1`, [PROJECT_A3]);

    expect((await allocate(TENANT_A, PROJECT_A3, 'WIR')).formatted).toBe('WIR-AAA3-0001');
  });

  it('rejects an invalid series before any statement runs', async () => {
    await expect(allocate(TENANT_A, PROJECT_A1, 'bad')).rejects.toMatchObject({
      reason: NUMBERING_ERROR_REASONS.invalidInput,
    });
  });
});
