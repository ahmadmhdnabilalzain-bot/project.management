import { UploadPipeline } from '../../src/modules/attachments/upload-pipeline.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttachableRecordRegistry } from '../../src/modules/attachments/attachable-record-registry.js';
import { AttachmentScanService } from '../../src/modules/attachments/attachment-scan.service.js';
import { AttachmentTransitions } from '../../src/modules/attachments/attachment-transitions.js';
import { CanonicalCopyOnClean } from '../../src/modules/attachments/attachment.canonical-copy.js';
import type { AttachmentCaller } from '../../src/modules/attachments/attachment.model.js';
import { DrizzleAttachmentRepository } from '../../src/modules/attachments/attachment.repository.js';
import {
  ScannerDownError,
  ScannerSignaturesOldError,
} from '../../src/modules/attachments/attachment.rescan.js';
import { rescanRun } from '../../src/modules/attachments/attachment.rescan.job.js';
import { AttachmentService } from '../../src/modules/attachments/attachment.service.js';
import { ParentRecordAccessPolicy } from '../../src/modules/attachments/parent-record-access.policy.js';
import { ScanFailedError } from '../../src/modules/attachments/scan/virus-scanner.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import type { JobContext } from '../../src/platform/jobs/define-job.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { SAMPLE_RECORD_TYPE } from '../grants/sample-grt-table.js';
import {
  ALL_MODULES_ON,
  callerFor,
  FixedRuntime,
  principalFor,
  ScriptedScanner,
  testConfig,
  zeroesSha256,
} from '../support/attachments-fixtures.js';

// The rescan job against the real database, with the application's own login: what it can find,
// what it can write, and what it leaves alone.

// The sample records stand in for a type whose PDFs get a canonical copy (submittal revisions).
vi.mock('../../src/modules/attachments/canonical-copy-record-types.js', async () => {
  const { SAMPLE_RECORD_TYPE: type } = await import('../grants/sample-grt-table.js');
  return { CANONICAL_COPY_RECORD_TYPES: [type], DRAWING_CONVERSION_RECORD_TYPES: [] };
});

const SIZE = 2048;
let fixture: GrantsFixture;
let service: AttachmentService;
const storage = new InMemoryObjectStorage();
const scanner = new ScriptedScanner();
/** What the job's scanner says about itself. */
let health = (): Promise<{ signaturesAt: Date | null }> => Promise.resolve({ signaturesAt: null });
scanner.health = () => health();
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
let cursor: string | undefined;

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 4 });
  const admin = await fixture.postgres.adminPool.connect();
  try {
    // An installation has one tenant (L-059); the fixture's second one goes.
    await admin.query('set session_replication_role = replica');
    await admin.query('delete from tenants where id = $1', [IDS.tenantB]);
    await admin.query('set session_replication_role = origin');
  } finally {
    admin.release();
  }
  await fixture.postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Uploader')`,
    [IDS.user, IDS.tenantA],
  );
  const registry = new AttachableRecordRegistry();
  registry.register({
    recordType: SAMPLE_RECORD_TYPE,
    recordClass: 'GRT',
    parentViewPermission: 'rfi:view',
    parentWritePermission: 'rfi:edit',
    admitFile: (_tx, { partyOrgId }) => Promise.resolve({ ownerOrgId: partyOrgId, open: true }),
    resolve: (scope, id) => ({
      tenantId: scope.tenantId,
      projectId: scope.projectId,
      id,
      ownerOrgId: scope.partyOrgId ?? '',
      discipline: 'GEN',
      locationPath: '/site/b1',
    }),
  });
  const repository = new DrizzleAttachmentRepository(fixture.database);
  const runtime = new FixedRuntime();
  const config = testConfig();
  const quiet = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
  service = new AttachmentService(
    repository,
    storage,
    new ParentRecordAccessPolicy(registry),
    runtime,
    config,
    new UploadPipeline(
      repository,
      storage,
      runtime,
      new AttachmentScanService(
        storage,
        scanner,
        new AttachmentTransitions(repository, runtime),
        runtime,
        config,
        repository,
        new CanonicalCopyOnClean(registry, new Outbox()),
        quiet,
      ),
      quiet,
      config,
    ),
    quiet,
    ALL_MODULES_ON,
  );
});

afterAll(async () => {
  await fixture.stop();
});

beforeEach(async () => {
  health = () => Promise.resolve({ signaturesAt: null });
  scanner.next = 'clean';
  cursor = undefined;
  logger.warn.mockClear();
  await fixture.postgres.adminPool.query('delete from grt_document_jobs');
  await fixture.postgres.adminPool.query('delete from grt_attachments');
  await fixture.postgres.adminPool.query('delete from attachments');
});

const contractor = (projectId: string): AttachmentCaller =>
  callerFor(
    principalFor('site_engineer', {
      tenantId: IDS.tenantA,
      projectId,
      userId: IDS.user,
      orgId: IDS.contractor,
    }),
    projectId,
  );

/** A confirmed upload on a grant-protected record that found the scanner down, ten minutes ago. */
async function waitingProtected(projectId: string = IDS.projectA1): Promise<string> {
  const recordId = newId();
  await fixture.createNote(IDS.contractor, recordId, { projectId });
  scanner.next = 'outage';
  const caller = contractor(projectId);
  const slot = await service.requestUpload(caller, {
    recordType: SAMPLE_RECORD_TYPE,
    recordId,
    filename: 'plan.pdf',
    contentType: 'application/pdf',
    sizeBytes: SIZE,
  });
  storage.simulateUpload(slot.attachment.storageKey, SIZE, 'application/pdf');
  const file = await service.completeUpload(caller, slot.attachment.id, zeroesSha256(SIZE));
  expect(file.status).toBe('quarantined');
  scanner.next = 'clean';
  await age('grt_attachments', file.id);
  return file.id;
}

/** A waiting file of a record every party sees. */
async function waitingShared(projectId: string = IDS.projectA1): Promise<string> {
  const id = newId();
  const key = `t/${IDS.tenantA}/p/${projectId}/stored/${id}`;
  storage.simulateUpload(key, SIZE, 'application/pdf');
  await fixture.postgres.adminPool.query(
    `insert into attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       original_filename, declared_content_type, size_bytes, status, storage_key)
     values ($1, $2, $3, 'rfi', $4, $5, 'a.pdf', 'application/pdf', $6, 'quarantined', $7)`,
    [id, IDS.tenantA, projectId, newId(), IDS.user, SIZE, key],
  );
  await age('attachments', id);
  return id;
}

async function age(table: 'attachments' | 'grt_attachments', id: string): Promise<void> {
  await fixture.postgres.adminPool.query(
    `update ${table} set updated_at = now() - interval '15 minutes' where id = $1`,
    [id],
  );
}

async function rowOf(table: 'attachments' | 'grt_attachments', id: string) {
  const { rows } = await fixture.postgres.adminPool.query<{
    status: string;
    scan_attempts: number;
    refusal_reason: string | null;
    storage_key: string;
  }>(`select status, scan_attempts, refusal_reason, storage_key from ${table} where id = $1`, [id]);
  const [row] = rows;
  if (row === undefined) throw new Error(`No ${table} row ${id}.`);
  return row;
}

function run() {
  const context: JobContext = {
    signal: new AbortController().signal,
    state: {
      read: () => Promise.resolve(cursor),
      write: (value) => {
        cursor = value;
        return Promise.resolve();
      },
    },
  };
  return rescanRun(
    fixture.database,
    { scanner, storage, maxAttempts: 3, drawingConversion: false },
    logger,
  )(context);
}

describe('the rescan of waiting files', () => {
  it('scans what waits on every project, shared and grant-protected', async () => {
    const ids = [await waitingProtected(), await waitingProtected(IDS.projectA2)];
    const shared = [await waitingShared(), await waitingShared(IDS.projectA2)];

    await expect(run()).resolves.toMatchObject({ waiting: 4, clean: 4 });

    for (const id of ids) expect((await rowOf('grt_attachments', id)).status).toBe('clean');
    for (const id of shared) expect((await rowOf('attachments', id)).status).toBe('clean');
  });

  it('asks for the canonical copy a PDF would have got, had it been scanned at once', async () => {
    const id = await waitingProtected();

    await run();

    const { rows } = await fixture.postgres.adminPool.query(
      `select status, requested_org_id from grt_document_jobs where attachment_id = $1`,
      [id],
    );
    expect(rows).toEqual([{ status: 'queued', requested_org_id: IDS.contractor }]);
    const events = await fixture.postgres.adminPool.query(
      `select 1 from outbox_event where payload->>'attachment_id' = $1`,
      [id],
    );
    expect(events.rowCount).toBe(1);
  });

  it('removes a detection and refuses a password-protected file with its reason', async () => {
    const infected = await waitingShared();
    scanner.next = 'infected';
    await expect(run()).resolves.toMatchObject({ infected: 1 });
    const gone = await rowOf('attachments', infected);
    expect(gone.status).toBe('infected');
    expect(storage.read(gone.storage_key)).toBeUndefined();

    const locked = await waitingProtected();
    scanner.next = 'encrypted';
    await expect(run()).resolves.toMatchObject({ refused: 1 });
    const refused = await rowOf('grt_attachments', locked);
    expect(refused).toMatchObject({ status: 'scan_failed', refusal_reason: 'encrypted' });
    expect(storage.read(refused.storage_key)).toBeUndefined();

    scanner.next = 'clean';
    await expect(run()).resolves.toMatchObject({ waiting: 0 });
    await expect(
      service.completeUpload(contractor(IDS.projectA1), locked, zeroesSha256(SIZE)),
    ).rejects.toMatchObject({ code: 'ATTACHMENT_ENCRYPTED' });
  });

  it('tries again a file whose scan was cut off, and leaves it after its attempts', async () => {
    const once = await waitingShared();
    const poison = await waitingProtected();
    const died = new Set<string>();
    const original = scanner.scan.bind(scanner);
    const keyOfPoison = (await rowOf('grt_attachments', poison)).storage_key;
    const spy = vi.spyOn(scanner, 'scan').mockImplementation((input) => {
      if (input.key !== keyOfPoison && died.has(input.key)) return original(input);
      died.add(input.key);
      return Promise.reject(new ScanFailedError('scanner_dropped'));
    });
    const due = async () => {
      await age('attachments', once);
      await age('grt_attachments', poison);
    };
    try {
      await expect(run()).resolves.toMatchObject({ failed: 2 });
      // Not at once: a scanner that is restarting would spend every attempt.
      await expect(run()).resolves.toMatchObject({ waiting: 0 });

      await due();
      await expect(run()).resolves.toMatchObject({ clean: 1, failed: 1 });
      expect((await rowOf('attachments', once)).status).toBe('clean');

      await due();
      await expect(run()).resolves.toMatchObject({ failed: 1 });
      await due();
      await expect(run()).resolves.toMatchObject({ waiting: 0 });
      expect(await rowOf('grt_attachments', poison)).toMatchObject({
        status: 'scan_failed',
        scan_attempts: 3,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('removes again the object of a refused file when the removal failed', async () => {
    const id = await waitingShared();
    scanner.next = 'infected';
    const broken = vi.spyOn(storage, 'delete').mockRejectedValue(new Error('store down'));
    await expect(run()).resolves.toMatchObject({ infected: 1, removed: 0 });
    broken.mockRestore();
    const row = await rowOf('attachments', id);
    expect(storage.read(row.storage_key)).toBeDefined();

    await age('attachments', id);
    // The scanner being down does not stop a removal.
    health = () => Promise.reject(new ScanFailedError('scanner_unreachable'));
    await expect(run()).rejects.toBeInstanceOf(ScannerDownError);
    expect(storage.read(row.storage_key)).toBeUndefined();

    health = () => Promise.resolve({ signaturesAt: null });
    await age('attachments', id);
    await expect(run()).resolves.toMatchObject({ removed: 0, errors: 0 });
  });

  it('leaves a file alone that changed a moment ago: its confirmation is scanning it', async () => {
    const id = await waitingShared();
    await fixture.postgres.adminPool.query(
      'update attachments set updated_at = now() where id = $1',
      [id],
    );

    await expect(run()).resolves.toMatchObject({ waiting: 0 });
    expect((await rowOf('attachments', id)).status).toBe('quarantined');
  });

  it('judges each file once when two runs overlap', async () => {
    const ids = [await waitingShared(), await waitingShared(), await waitingProtected()];
    scanner.calls.length = 0;

    const [first, second] = await Promise.all([run(), run()]);

    // A run may report a verdict the other one reached, so the scanner is what is counted.
    expect(scanner.calls).toHaveLength(ids.length);
    expect((first['errors'] ?? 0) + (second['errors'] ?? 0)).toBe(0);
    for (const id of ids.slice(0, 2)) expect((await rowOf('attachments', id)).status).toBe('clean');
    expect((await rowOf('grt_attachments', ids[2] ?? '')).status).toBe('clean');
  });

  it('spends no attempt on an outage, and stops after three in a row', async () => {
    const ids = [];
    for (let i = 0; i < 5; i += 1) ids.push(await waitingShared());
    scanner.next = 'outage';
    scanner.calls.length = 0;

    await expect(run()).resolves.toMatchObject({ deferred: 3, waiting: 5 });

    expect(scanner.calls).toHaveLength(3);
    for (const id of ids) {
      expect(await rowOf('attachments', id)).toMatchObject({
        status: 'quarantined',
        scan_attempts: 0,
      });
    }
  });

  it('takes a batch a run and goes on behind it in the next', async () => {
    for (let i = 0; i < 23; i += 1) await waitingShared();

    await expect(run()).resolves.toMatchObject({ waiting: 23, clean: 20 });
    await expect(run()).resolves.toMatchObject({ waiting: 3, clean: 3 });
  });

  it('counts a file it may not write and goes on with the rest', async () => {
    const held = await waitingProtected();
    const other = await waitingShared();
    await fixture.postgres.adminPool.query(
      `update participants set status = 'suspended'
        where organisation_id = $1 and project_id = $2`,
      [IDS.contractor, IDS.projectA1],
    );
    try {
      const summary = await run();
      await run();
      await run();

      expect(summary).toMatchObject({ errors: 1 });
      // Counted on every run, warned about once a day.
      const warnings = logger.warn.mock.calls.filter(([, message]) =>
        String(message).includes('cannot be written'),
      );
      expect(warnings).toEqual([[{ files: 1, attachmentIds: [held] }, expect.any(String)]]);
      expect((await rowOf('grt_attachments', held)).status).toBe('quarantined');
      expect((await rowOf('attachments', other)).status).toBe('clean');
    } finally {
      await fixture.postgres.adminPool.query(
        `update participants set status = 'active'
          where organisation_id = $1 and project_id = $2`,
        [IDS.contractor, IDS.projectA1],
      );
    }
  });

  it('fails its run, and says how much waits, while the scanner does not answer', async () => {
    await waitingShared();
    health = () => Promise.reject(new ScanFailedError('scanner_unreachable'));
    scanner.calls.length = 0;

    await expect(run()).rejects.toBeInstanceOf(ScannerDownError);

    expect(scanner.calls).toHaveLength(0);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ waiting: 1, reason: 'scanner_unreachable' }) as unknown,
      expect.stringContaining('does not answer') as unknown,
    );
  });

  it('scans and then fails its run when the signatures are old', async () => {
    const id = await waitingShared();
    health = () => Promise.resolve({ signaturesAt: new Date(Date.now() - 4 * 24 * 3_600_000) });

    await expect(run()).rejects.toBeInstanceOf(ScannerSignaturesOldError);

    expect((await rowOf('attachments', id)).status).toBe('clean');
  });
});
