import { UploadPipeline } from '../../src/modules/attachments/upload-pipeline.js';
import type { FastifyReply } from 'fastify';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { storedKeyFor } from '../../src/modules/attachments/attachment.storage.js';
import { markSystemWriter } from '../../src/platform/grants/system-writer.js';
import { findRecordFiles } from '../../src/modules/attachments/record-files.js';
import { AttachableRecordRegistry } from '../../src/modules/attachments/attachable-record-registry.js';
import { AttachmentScanService } from '../../src/modules/attachments/attachment-scan.service.js';
import { AttachmentTransitions } from '../../src/modules/attachments/attachment-transitions.js';
import { CanonicalCopyOnClean } from '../../src/modules/attachments/attachment.canonical-copy.js';
import type { AttachmentCaller } from '../../src/modules/attachments/attachment.model.js';
import { DrizzleAttachmentRepository } from '../../src/modules/attachments/attachment.repository.js';
import { AttachmentService } from '../../src/modules/attachments/attachment.service.js';
import { AttachmentController } from '../../src/modules/attachments/attachment.controller.js';
import type { PrincipalRequest } from '../../src/platform/authz/request-principal.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { CursorSigner } from '../../src/platform/http/cursor/signed-cursor.js';
import { IdempotencyService } from '../../src/platform/idempotency/index.js';
import { ParentRecordAccessPolicy } from '../../src/modules/attachments/parent-record-access.policy.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { SAMPLE_RECORD_TYPE, SAMPLE_TABLE } from '../grants/sample-grt-table.js';
import {
  ALL_MODULES_ON,
  callerFor,
  FixedRuntime,
  principalFor,
  ScriptedScanner,
  testConfig,
  zeroesSha256,
} from '../support/attachments-fixtures.js';

// The attachment use cases on a grant-protected parent, against the real database.

const SIZE = 2048;
const CONSULTANT_USER = newId();
/** The parent module's own state: who owns a record, whether it still takes files. */
const PARENTS = 'test_sample_parent';
/** Runs while the parent row is locked by an admission, so a test can hold the lock there. */
let whileLocked: () => Promise<void> = () => Promise.resolve();
let fixture: GrantsFixture;
let service: AttachmentService;
let storage: InMemoryObjectStorage;
/** Whether the parent type asks for canonical copies; off unless a test turns it on. */
let wantsCopy = false;
/** Set to make the parent type serve its own files, as a drawing does. */
let servesItsOwnFiles = false;
const outbox = new Outbox();

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 2 });
  await fixture.postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Uploader'), ($3, $2, 'Reviewer')`,
    [IDS.user, IDS.tenantA, CONSULTANT_USER],
  );
  await fixture.postgres.adminPool.query(
    `create table ${PARENTS} (id uuid primary key, owner_org_id uuid not null,
       submitted boolean not null default false, guest_org_id uuid);
     grant select, update on ${PARENTS} to pm_app`,
  );
  const registry = new AttachableRecordRegistry();
  registry.register({
    recordType: SAMPLE_RECORD_TYPE,
    recordClass: 'GRT',
    get generalDownload() {
      // The property is optional and read each time, so absent is `undefined` here.
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- absent is `undefined`
      return (servesItsOwnFiles ? ('refused' as const) : undefined)!;
    },
    get canonicalCopy() {
      return wantsCopy;
    },
    parentViewPermission: 'rfi:view',
    parentWritePermission: 'rfi:edit',
    admitFile: async (tx, { recordId, partyOrgId }) => {
      const { rows } = await tx.execute<{
        owner_org_id: string;
        submitted: boolean;
        guest_org_id: string | null;
      }>(
        sql`select owner_org_id, submitted, guest_org_id from ${sql.identifier(PARENTS)}
            where id = ${recordId} for update`,
      );
      await whileLocked();
      const [row] = rows;
      return row === undefined
        ? undefined
        : {
            ownerOrgId: row.owner_org_id,
            open: !row.submitted,
            guestMayAdd: row.guest_org_id === partyOrgId,
          };
    },
    // Reads the parent as the caller's company, so row security decides whether it exists.
    resolve: async (scope, id) => {
      const { rows } = await fixture.database.withScope(scope, (tx) =>
        tx.execute(sql`select 1 from ${sql.identifier(SAMPLE_TABLE)} where id = ${id}`),
      );
      return rows.length === 0
        ? undefined
        : {
            tenantId: scope.tenantId,
            projectId: scope.projectId,
            id,
            ownerOrgId: scope.partyOrgId ?? '',
            discipline: 'GEN',
            locationPath: '/site/b1',
          };
    },
  });
  const repository = new DrizzleAttachmentRepository(fixture.database);
  const runtime = new FixedRuntime();
  const config = testConfig();
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
  storage = new InMemoryObjectStorage();
  const scans = new AttachmentScanService(
    storage,
    new ScriptedScanner(),
    new AttachmentTransitions(repository, runtime),
    runtime,
    config,
    repository,
    new CanonicalCopyOnClean(registry, outbox),
    logger,
  );
  service = new AttachmentService(
    repository,
    storage,
    new ParentRecordAccessPolicy(registry),
    runtime,
    config,
    new UploadPipeline(repository, storage, runtime, scans, logger, config),
    logger,
    ALL_MODULES_ON,
  );
});

afterAll(async () => {
  await fixture.stop();
});

const callerOf = (orgId: string, userId: string): AttachmentCaller =>
  callerFor(
    principalFor('site_engineer', {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      userId,
      orgId,
    }),
    IDS.projectA1,
  );
const contractor = () => callerOf(IDS.contractor, IDS.user);
const consultant = () => callerOf(IDS.consultant, CONSULTANT_USER);

async function note(): Promise<string> {
  const id = newId();
  await fixture.createNote(IDS.contractor, id);
  await fixture.postgres.adminPool.query(
    `insert into ${PARENTS} (id, owner_org_id) values ($1, $2)`,
    [id, IDS.contractor],
  );
  return id;
}

const recordOf = (recordId: string) => ({ recordType: SAMPLE_RECORD_TYPE, recordId });

const request = (recordId: string) => ({
  ...recordOf(recordId),
  filename: 'plan.pdf',
  contentType: 'application/pdf',
  sizeBytes: SIZE,
});

async function upload(recordId: string) {
  const slot = await service.requestUpload(contractor(), request(recordId));
  storage.simulateUpload(slot.attachment.storageKey, SIZE, 'application/pdf');
  return service.completeUpload(contractor(), slot.attachment.id, zeroesSha256(SIZE));
}

const notFound = { code: 'NOT_FOUND' };
const closed = { code: 'ATTACHMENT_RECORD_CLOSED' };
const forbidden = { code: 'FORBIDDEN' };

const share = (recordId: string) =>
  fixture.asParty(IDS.contractor, (tx) =>
    tx.execute(
      sql`select pm_grants.grant_record_access(${SAMPLE_RECORD_TYPE}::text, ${recordId}::uuid, ${IDS.consultant}::uuid, 'reviewer'::text)`,
    ),
  );

/** What a parent module's submit does: lock the record, then freeze it and see what is in it. */
function submit(recordId: string) {
  return fixture.asParty(IDS.contractor, async (tx) => {
    await tx.execute(
      sql`select id from ${sql.identifier(PARENTS)} where id = ${recordId} for update`,
    );
    const { rows } = await tx.execute<{ status: string }>(
      sql`select status from grt_attachments where record_id = ${recordId}`,
    );
    await tx.execute(
      sql`update ${sql.identifier(PARENTS)} set submitted = true where id = ${recordId}`,
    );
    return rows.map((row) => row.status);
  });
}

async function pendingSlot(recordId: string) {
  const slot = await service.requestUpload(contractor(), request(recordId));
  storage.simulateUpload(slot.attachment.storageKey, SIZE, 'application/pdf');
  return slot.attachment;
}

const statusOf = async (id: string) => {
  const { rows } = await fixture.postgres.adminPool.query<{ status: string }>(
    'select status from grt_attachments where id = $1',
    [id],
  );
  return rows[0]?.status;
};

/** A point a test can stop at and later open. */
function gate() {
  let open = (): void => undefined;
  const passed = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { passed, open };
}

/** Whether the promise is still unsettled after long enough for an unblocked query to finish. */
const isWaiting = async (work: Promise<unknown>): Promise<boolean> => {
  const settled = work.then(
    () => false,
    () => false,
  );
  return Promise.race([
    settled,
    new Promise<boolean>((resolve) => {
      setTimeout(() => {
        resolve(true);
      }, 500);
    }),
  ]);
};

describe('a file on a grant-protected record', () => {
  it('is uploaded, hashed, scanned and downloaded by a company that holds the record', async () => {
    const recordId = await note();

    const file = await upload(recordId);

    expect(file.status).toBe('clean');
    expect((await service.requestDownload(contractor(), file.id)).filename).toBe('plan.pdf');
    const { rows } = await fixture.postgres.adminPool.query(
      `select status, sha256, uploaded_org_id, (select count(*)::int from attachments) as in_shared
         from grt_attachments where id = $1`,
      [file.id],
    );
    expect(rows).toEqual([
      {
        status: 'clean',
        sha256: zeroesSha256(SIZE),
        uploaded_org_id: IDS.contractor,
        in_shared: 0,
      },
    ]);
  });

  it('does not exist for a company without a grant on the record', async () => {
    const file = await upload(await note());

    await expect(service.getAttachment(consultant(), file.id)).rejects.toMatchObject(notFound);
    await expect(service.requestDownload(consultant(), file.id)).rejects.toMatchObject(notFound);
  });

  it('cannot be added by a company without a grant on the record', async () => {
    const recordId = await note();

    await expect(service.requestUpload(consultant(), request(recordId))).rejects.toMatchObject({
      code: 'REFERENCE_INVALID',
    });
  });

  it('is readable once the record is shared, but only its uploader confirms it', async () => {
    const recordId = await note();
    const slot = await service.requestUpload(contractor(), request(recordId));
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(
        sql`select pm_grants.grant_record_access(${SAMPLE_RECORD_TYPE}::text, ${recordId}::uuid, ${IDS.consultant}::uuid, 'reviewer'::text)`,
      ),
    );

    expect((await service.getAttachment(consultant(), slot.attachment.id)).status).toBe(
      'pending_upload',
    );
    await expect(
      service.completeUpload(consultant(), slot.attachment.id, zeroesSha256(SIZE)),
    ).rejects.toMatchObject(notFound);
  });
});

describe('a record that takes no more files', () => {
  it('gets no new upload', async () => {
    const recordId = await note();
    await submit(recordId);

    await expect(service.requestUpload(contractor(), request(recordId))).rejects.toMatchObject(
      closed,
    );
  });

  it('gets no upload that was still pending when it was submitted', async () => {
    const recordId = await note();
    const file = await pendingSlot(recordId);
    await submit(recordId);

    await expect(
      service.completeUpload(contractor(), file.id, zeroesSha256(SIZE)),
    ).rejects.toMatchObject(closed);
    expect(await statusOf(file.id)).toBe('pending_upload');
    expect(
      storage.keys().filter((key) => key.includes('/stored/') && key.includes(file.id)),
    ).toEqual([]);
  });

  it('refuses a confirmation that arrives while the submit holds the record', async () => {
    const recordId = await note();
    const file = await pendingSlot(recordId);
    const held = gate();
    const locked = gate();
    const submitting = fixture.asParty(IDS.contractor, async (tx) => {
      await tx.execute(
        sql`update ${sql.identifier(PARENTS)} set submitted = true where id = ${recordId}`,
      );
      locked.open();
      await held.passed;
    });
    await locked.passed;

    const confirming = service.completeUpload(contractor(), file.id, zeroesSha256(SIZE));
    expect(await isWaiting(confirming)).toBe(true);
    held.open();

    await submitting;
    await expect(confirming).rejects.toMatchObject(closed);
    expect(await statusOf(file.id)).toBe('pending_upload');
  });

  it('makes the submit wait for a confirmation in progress, which it then sees', async () => {
    const recordId = await note();
    const file = await pendingSlot(recordId);
    const held = gate();
    const locked = gate();
    whileLocked = () => {
      locked.open();
      return held.passed;
    };

    const confirming = service.completeUpload(contractor(), file.id, zeroesSha256(SIZE));
    await locked.passed;
    whileLocked = () => Promise.resolve();
    const submitting = submit(recordId);
    expect(await isWaiting(submitting)).toBe(true);
    held.open();

    const seen = await submitting;
    expect(seen).not.toContain('pending_upload');
    expect((await confirming).status).toBe('clean');
  });
});

describe('a company that does not own the record', () => {
  it('cannot add a file even with a grant on it', async () => {
    const recordId = await note();
    await share(recordId);

    await expect(service.requestUpload(consultant(), request(recordId))).rejects.toMatchObject(
      forbidden,
    );
  });

  it('can when the parent record says so', async () => {
    const recordId = await note();
    await share(recordId);
    await fixture.postgres.adminPool.query(
      `update ${PARENTS} set guest_org_id = $2 where id = $1`,
      [recordId, IDS.consultant],
    );

    const slot = await service.requestUpload(consultant(), request(recordId));

    expect(slot.attachment.status).toBe('pending_upload');
  });
});

describe('the files of one record', () => {
  it('are listed newest first, a page at a time', async () => {
    const recordId = await note();
    const first = await upload(recordId);
    const second = await upload(recordId);
    const third = await upload(recordId);
    await upload(await note());

    const page = await service.listForRecord(contractor(), recordOf(recordId), { limit: 2 });
    const rest = await service.listForRecord(contractor(), recordOf(recordId), {
      limit: 2,
      after: page.next ?? undefined,
    });

    const newestFirst = [first, second, third].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id),
    );
    expect([...page.items, ...rest.items].map((file) => file.id)).toEqual(
      newestFirst.map((file) => file.id),
    );
    expect(page.items).toHaveLength(2);
    expect(rest.next).toBeNull();
  });

  it('leave out what was rejected or deleted', async () => {
    const recordId = await note();
    const kept = await upload(recordId);
    const gone = await pendingSlot(recordId);
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`update grt_attachments set status = 'deleted' where id = ${gone.id}`),
    );

    const page = await service.listForRecord(contractor(), recordOf(recordId), { limit: 50 });

    expect(page.items.map((file) => file.id)).toEqual([kept.id]);
  });

  it('do not exist for a company without a grant on the record', async () => {
    const recordId = await note();
    await upload(recordId);

    await expect(
      service.listForRecord(consultant(), recordOf(recordId), { limit: 50 }),
    ).rejects.toMatchObject(notFound);
  });
});

describe('a record whose files are served by its own module', () => {
  afterEach(() => {
    servesItsOwnFiles = false;
  });

  it('shows a company that did not upload no file of it', async () => {
    const recordId = await note();
    const first = await upload(recordId);
    const second = await upload(recordId);
    await share(recordId);
    servesItsOwnFiles = true;

    const page = await service.listForRecord(consultant(), recordOf(recordId), { limit: 50 });

    expect(page).toEqual({ items: [], next: null });
    for (const file of [first, second]) {
      await expect(service.getAttachment(consultant(), file.id)).rejects.toMatchObject(notFound);
      await expect(service.requestDownload(consultant(), file.id)).rejects.toMatchObject(notFound);
    }
  });

  it('shows a removed file of a shared record to the uploading company alone', async () => {
    const recordId = await note();
    const file = await upload(recordId);
    await share(recordId);
    await fixture.postgres.adminPool.query(
      `update grt_attachments set status = 'deleted' where id = $1`,
      [file.id],
    );

    await expect(service.getAttachment(consultant(), file.id)).rejects.toMatchObject(notFound);
    await expect(service.getAttachment(contractor(), file.id)).resolves.toMatchObject({
      status: 'deleted',
    });
  });

  it('still shows the uploading company its own files', async () => {
    const recordId = await note();
    const file = await upload(recordId);
    servesItsOwnFiles = true;

    const page = await service.listForRecord(contractor(), recordOf(recordId), { limit: 50 });

    expect(page.items.map(({ id }) => id)).toEqual([file.id]);
    await expect(service.getAttachment(contractor(), file.id)).resolves.toMatchObject({
      id: file.id,
    });
    await expect(service.requestDownload(contractor(), file.id)).rejects.toMatchObject(forbidden);
  });
});

describe('keyed upload requests', () => {
  it('both succeed with no more connections than requests', async () => {
    const recordId = await note();
    const controller = new AttachmentController(
      service,
      new IdempotencyService(fixture.database, { info: vi.fn(), warn: vi.fn() }),
      new CursorSigner(Buffer.alloc(32, 7), systemClock),
    );
    const request = { principal: contractor().principal } as unknown as PrincipalRequest;
    const reply = { header: vi.fn() } as unknown as FastifyReply;
    const create = () =>
      controller.create(request, reply, IDS.projectA1, `"${newId()}"`, {
        ...recordOf(recordId),
        filename: 'plan.pdf',
        contentType: 'application/pdf',
        sizeBytes: SIZE,
      });

    // The pool of this fixture holds 2 connections.
    const outcomes = await Promise.allSettled([create(), create()]);

    expect(outcomes.map((outcome) => outcome.status)).toEqual(['fulfilled', 'fulfilled']);
  });
});

describe('a copy the platform made of a file', () => {
  /** As the job files it: a generated row beside the upload it was made from. */
  async function fileCopyOf(sourceId: string): Promise<string> {
    const id = newId();
    const key = storedKeyFor(
      { tenantId: IDS.tenantA, projectId: IDS.projectA1, protectedFor: SAMPLE_RECORD_TYPE },
      id,
    );
    await fixture.asParty(IDS.contractor, async (tx) => {
      await markSystemWriter(tx, 'file_generator');
      await tx.execute(sql`
        insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
          uploaded_by, uploaded_org_id, origin, status, original_filename, declared_content_type,
          size_bytes, sha256, storage_key)
        select ${id}::uuid, tenant_id, project_id, record_type, record_id, uploaded_by,
          uploaded_org_id, 'generated', status, original_filename, declared_content_type,
          size_bytes, sha256, ${key}
        from grt_attachments where id = ${sourceId}`);
    });
    return id;
  }

  it('is no second file in the lists of the record, and is still fetched by its id', async () => {
    const recordId = await note();
    const file = await upload(recordId);
    const copy = await fileCopyOf(file.id);

    const { items } = await service.listForRecord(contractor(), recordOf(recordId), { limit: 10 });
    const seen = await fixture.asParty(IDS.contractor, (tx) =>
      findRecordFiles(tx, SAMPLE_RECORD_TYPE, recordId),
    );

    expect(items.map(({ id }) => id)).toEqual([file.id]);
    expect(seen.map(({ id }) => id)).toEqual([file.id]);
    expect((await service.getAttachment(contractor(), copy)).id).toBe(copy);
  });
});

describe('a user who acts for another company than the file’s uploader', () => {
  /** The contractor's uploader, in a session for the consultant, which also holds the record. */
  const sameUserElsewhere = () => callerOf(IDS.consultant, IDS.user);

  it('cannot confirm the upload, and is told there is no such file', async () => {
    const record = await note();
    const file = await pendingSlot(record);
    await share(record);

    await expect(
      service.completeUpload(sameUserElsewhere(), file.id, zeroesSha256(SIZE)),
    ).rejects.toMatchObject(notFound);
    expect(await statusOf(file.id)).toBe('pending_upload');
  });

  it('cannot have a quarantined file scanned again', async () => {
    const record = await note();
    const file = await pendingSlot(record);
    await share(record);
    await fixture.postgres.adminPool.query(
      `update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`,
      [file.id, zeroesSha256(SIZE)],
    );

    await expect(
      service.completeUpload(sameUserElsewhere(), file.id, zeroesSha256(SIZE)),
    ).rejects.toMatchObject(notFound);
    expect(await statusOf(file.id)).toBe('quarantined');
  });
});

describe('a record type that asks for canonical copies', () => {
  const jobsOf = async (attachmentId: string) =>
    (
      await fixture.postgres.adminPool.query<Record<string, string>>(
        `select status, requested_org_id, source_sha256, record_id from grt_document_jobs
         where attachment_id = $1`,
        [attachmentId],
      )
    ).rows;

  async function uploadAs(recordId: string, contentType: string) {
    const slot = await service.requestUpload(contractor(), { ...request(recordId), contentType });
    storage.simulateUpload(slot.attachment.storageKey, SIZE, contentType);
    return service.completeUpload(contractor(), slot.attachment.id, zeroesSha256(SIZE));
  }

  afterEach(() => {
    wantsCopy = false;
    vi.restoreAllMocks();
  });

  it('gets one asked for when a PDF turns clean, for the company that added it', async () => {
    wantsCopy = true;
    const recordId = await note();

    const file = await upload(recordId);

    expect(file.status).toBe('clean');
    expect(await jobsOf(file.id)).toEqual([
      {
        status: 'queued',
        requested_org_id: IDS.contractor,
        source_sha256: zeroesSha256(SIZE),
        record_id: recordId,
      },
    ]);
  });

  it('gets none for a file that is not a PDF', async () => {
    wantsCopy = true;

    const file = await uploadAs(await note(), 'image/png');

    expect(file.status).toBe('clean');
    expect(await jobsOf(file.id)).toEqual([]);
  });

  it('is the only one that does', async () => {
    const file = await upload(await note());

    expect(await jobsOf(file.id)).toEqual([]);
  });

  it('leaves the file unscanned when the request cannot be written', async () => {
    wantsCopy = true;
    vi.spyOn(outbox, 'emit').mockRejectedValueOnce(new Error('the outbox is away'));
    const slot = await pendingSlot(await note());

    await expect(service.completeUpload(contractor(), slot.id, zeroesSha256(SIZE))).rejects.toThrow(
      'the outbox is away',
    );

    expect(await statusOf(slot.id)).toBe('quarantined');
    expect(await jobsOf(slot.id)).toEqual([]);
  });
});
