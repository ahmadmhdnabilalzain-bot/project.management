import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DOCUMENT_CONTROL_RECORD_TYPES, seriesOf } from '../src/modules/document-control/index.js';
import type { Database } from '../src/platform/database/database.js';
import { NumberingService } from '../src/platform/numbering/index.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// Design 02 §8 DC-0: document control's registered series against the platform NumberingService
// (§2.2). The service has its own tests; these cover this module's use of it (AC-44). AC-45 (a
// frozen pattern) needs pattern registration, which the service does not have yet.

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT_TYPES = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const PROJECT_LOAD = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
const ISSUES = 50;
const FIRST = 1;
const SECOND = 2;

let postgres: MigratedPostgres;
let database: Database;
const service = new NumberingService({ debug: () => undefined });

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'Tenant A')`, [
    TENANT,
  ]);
  await postgres.adminPool.query(
    `insert into projects (id, tenant_id, name, code) values
       ($1, $3, 'Tower 1', 'DCT1'), ($2, $3, 'Tower 2', 'DCT2')`,
    [PROJECT_TYPES, PROJECT_LOAD, TENANT],
  );
  database = postgres.createAppDatabase(ISSUES);
});

afterAll(async () => {
  await postgres.stop();
});

const issue = (projectId: string, recordType: string) =>
  database.withScope({ tenantId: TENANT, projectId }, (tx) =>
    service.allocateNumber(tx, { projectId, series: seriesOf(recordType) }),
  );

describe('document control numbering against NumberingService', () => {
  it('numbers_every_registered_type_from_its_own_counter', async () => {
    const numbered = await Promise.all(
      DOCUMENT_CONTROL_RECORD_TYPES.map(({ recordType }) => issue(PROJECT_TYPES, recordType)),
    );

    expect(numbered).toEqual(
      DOCUMENT_CONTROL_RECORD_TYPES.map(({ series }) => ({
        value: FIRST,
        formatted: `${series}-DCT1-0001`,
      })),
    );
  });

  it('gives_50_concurrent_issues_of_one_type_50_consecutive_numbers', async () => {
    const results = await Promise.all(
      Array.from({ length: ISSUES }, () => issue(PROJECT_LOAD, 'submittal')),
    );

    expect(results.map((result) => result.value).sort((a, b) => a - b)).toEqual(
      Array.from({ length: ISSUES }, (_unused, index) => index + FIRST),
    );
  });

  it('leaves_the_counter_unchanged_when_the_issue_rolls_back', async () => {
    await issue(PROJECT_LOAD, 'transmittal');

    await expect(
      database.withScope({ tenantId: TENANT, projectId: PROJECT_LOAD }, async (tx) => {
        await service.allocateNumber(tx, {
          projectId: PROJECT_LOAD,
          series: seriesOf('transmittal'),
        });
        throw new Error('the record insert failed');
      }),
    ).rejects.toThrow('the record insert failed');

    expect((await issue(PROJECT_LOAD, 'transmittal')).value).toBe(SECOND);
  });

  it('does_not_make_one_type_wait_for_an_open_issue_of_another', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held: () => void = () => undefined;
    const holding = new Promise<void>((resolve) => {
      held = resolve;
    });
    const open = database.withScope({ tenantId: TENANT, projectId: PROJECT_LOAD }, async (tx) => {
      await service.allocateNumber(tx, { projectId: PROJECT_LOAD, series: seriesOf('rfi') });
      held();
      await gate;
    });
    await holding;

    // Times the test out if the second type queued behind the open transaction.
    const other = await issue(PROJECT_LOAD, 'permit');
    release();
    await open;

    expect(other.value).toBe(FIRST);
  });
});
