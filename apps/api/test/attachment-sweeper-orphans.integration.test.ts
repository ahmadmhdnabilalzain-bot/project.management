/**
 * The attachment sweeper's own process: which database login it takes, and the objects of shared
 * records that no row names. Real PostgreSQL under `pm_attachment_sweeper`.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sweepProtectedOrphans } from '../src/modules/attachments/attachment.orphan-sweep.js';
import { SystemAttachmentRuntime } from '../src/modules/attachments/attachment.runtime.js';
import { SweeperOrphanLookup } from '../src/modules/attachments/sweeper/orphan-lookup.store.js';
import { InMemoryObjectStorage } from '../src/platform/storage/index.js';
import { type AttachmentsDb, startAttachmentsDb } from './support/attachments-db.js';
import { PROJECT_1, TENANT_A, USER_1 } from './support/attachments-fixtures.js';
import { TEST_INSTALLATION } from './support/installation-identity.js';

const DAY_MS = 86_400_000;
const SIZE = 4;
const ENTRYPOINT = fileURLToPath(
  new URL('../src/modules/attachments/cli/sweep-attachments.ts', import.meta.url),
);

let db: AttachmentsDb;

beforeAll(async () => {
  db = await startAttachmentsDb();
});

afterAll(async () => {
  await db.stop();
});

const storedKey = (tenantId = TENANT_A, mark = 'protected-') =>
  `t/${tenantId}/${PROJECT_1}/stored/${mark}${randomUUID()}`;

/** A row of a shared record whose file is at `key`, taken to `status` as the database allows. */
async function sharedFile(key: string, status: 'clean' | 'infected' | 'deleted'): Promise<void> {
  const id = randomUUID();
  const admin = db.postgres.adminPool;
  await admin.query(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
       uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
       storage_key)
     values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'a.pdf', 'application/pdf', $7, $8)`,
    [id, TENANT_A, PROJECT_1, randomUUID(), randomUUID(), USER_1, SIZE, key],
  );
  await admin.query(
    `update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`,
    [id, 'a'.repeat(64)],
  );
  await admin.query(`update grt_attachments set status = $2 where id = $1`, [id, status]);
}

async function store(...keys: string[]): Promise<InMemoryObjectStorage> {
  const storage = new InMemoryObjectStorage();
  for (const key of keys) {
    await storage.put({ key, contentType: 'application/pdf', body: Buffer.from('data') });
  }
  return storage;
}

/** The clock, some days on: nothing in a test can be made old. */
class LaterRuntime extends SystemAttachmentRuntime {
  constructor(private readonly days: number) {
    super();
  }

  override now(): Date {
    return new Date(Date.now() + this.days * DAY_MS);
  }
}

const sweep = (storage: InMemoryObjectStorage, dryRun: boolean, ageDays = 2) => {
  const lookup = new SweeperOrphanLookup(db.sweeper);
  return sweepProtectedOrphans(
    {
      tenants: lookup,
      protectedFiles: lookup,
      storage,
      runtime: new LaterRuntime(ageDays),
      logger: { info: () => undefined, warn: () => undefined },
    },
    { dryRun },
  );
};

describe('objects of shared records that no row names', () => {
  it('go when they are old, and everything a row or another sweep answers for stays', async () => {
    const [orphan, infected, clean, removed] = [storedKey(), storedKey(), storedKey(), storedKey()];
    await sharedFile(infected, 'infected');
    await sharedFile(clean, 'clean');
    await sharedFile(removed, 'deleted');
    const ofAnotherDatabase = storedKey(randomUUID());
    const ofASharedTable = storedKey(TENANT_A, '');
    const all = [orphan, infected, clean, removed, ofAnotherDatabase, ofASharedTable];
    const storage = await store(...all);

    await expect(sweep(storage, true)).resolves.toMatchObject({ wouldDelete: 2, deleted: 0 });
    expect(storage.keys().sort()).toEqual([...all].sort());

    await expect(sweep(storage, false, 0)).resolves.toMatchObject({ deleted: 0 });
    await expect(sweep(storage, false)).resolves.toMatchObject({
      deleted: 2,
      failed: 0,
      unknownTenant: 1,
    });
    expect(storage.keys().sort()).toEqual(
      [clean, removed, ofAnotherDatabase, ofASharedTable].sort(),
    );
  });
});

const run = promisify(execFile);

/** The process as the CronJob starts it, with the given database login. */
async function startSweeper(url: string): Promise<{ code: number; log: string }> {
  const env = {
    PATH: process.env['PATH'] ?? '',
    NODE_ENV: 'test',
    DEPLOYMENT_PROFILE: 'local',
    ...TEST_INSTALLATION,
    ATTACHMENT_ORPHAN_SWEEP: 'off',
    ATTACHMENT_SWEEPER_DATABASE_URL: url,
  };
  try {
    const { stdout } = await run(process.execPath, ['--import', 'tsx', ENTRYPOINT], {
      env,
      timeout: 60_000,
    });
    return { code: 0, log: stdout };
  } catch (error) {
    const failed = error as { code: number; stdout: string };
    return { code: failed.code, log: failed.stdout };
  }
}

describe('the database login of the sweeper', () => {
  it('runs as its own role', async () => {
    const result = await startSweeper(db.postgres.urlFor('pm_attachment_sweeper'));

    expect(result.log).toContain('Abandoned upload sweep finished');
    expect(result.code).toBe(0);
  });

  it.each([
    ['the API', () => db.postgres.urlFor('pm_app')],
    ['the migrator', () => db.postgres.urlFor('pm_migrator')],
    ['a superuser', () => String(db.postgres.adminPool.options.connectionString)],
  ])('refuses the login of %s and exits 1', async (_who, url) => {
    const result = await startSweeper(url());

    expect(result.log).toContain('PRIVILEGED_RUNTIME_ROLE');
    expect(result.log).not.toContain('Abandoned upload sweep finished');
    expect(result.code).toBe(1);
  });
});
