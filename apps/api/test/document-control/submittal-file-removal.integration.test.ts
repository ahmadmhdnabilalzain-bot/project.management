import { UploadPipeline } from '../../src/modules/attachments/upload-pipeline.js';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AttachableRecordRegistry } from '../../src/modules/attachments/attachable-record-registry.js';
import { AttachmentScanService } from '../../src/modules/attachments/attachment-scan.service.js';
import { AttachmentTransitions } from '../../src/modules/attachments/attachment-transitions.js';
import { CanonicalCopyOnClean } from '../../src/modules/attachments/attachment.canonical-copy.js';
import type { AttachmentCaller } from '../../src/modules/attachments/attachment.model.js';
import { DrizzleAttachmentRepository } from '../../src/modules/attachments/attachment.repository.js';
import { AttachmentService } from '../../src/modules/attachments/attachment.service.js';
import { ParentRecordAccessPolicy } from '../../src/modules/attachments/parent-record-access.policy.js';
import {
  type ScanVerdict,
  VirusScanner,
} from '../../src/modules/attachments/scan/virus-scanner.js';
import { submittalRevisionFiles } from '../../src/modules/document-control/submittals/submittal-attachments.js';
import { RetiredObjects } from '../../src/modules/attachments/retired-objects.js';
import { SubmittalDraftService } from '../../src/modules/document-control/submittals/submittal-draft.service.js';
import { SubmittalFileRepository } from '../../src/modules/document-control/submittals/submittal-file.repository.js';
import { SubmittalFileService } from '../../src/modules/document-control/submittals/submittal-file.service.js';
import { SubmittalRepository } from '../../src/modules/document-control/submittals/submittal.repository.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  ALL_MODULES_ON,
  callerFor,
  FixedRuntime,
  principalFor,
  testConfig,
  zeroesSha256,
} from '../support/attachments-fixtures.js';
import {
  actors,
  draft,
  engine,
  everything,
  type FileStatus,
  fixture,
  type Person,
  send,
  silent,
  startSubmitFixture,
} from './submittal-submit.fixture.js';

// A file taken off a draft is gone: it holds up no submit and nobody else ever sees it.

const SIZE = 2048;
const RECORD_TYPE = 'submittal_revision';
/** Runs while the scanner is at work, before it answers. */
let whileScanning: () => Promise<unknown> = () => Promise.resolve();

class HookedScanner extends VirusScanner {
  readonly engine = 'hooked';
  async scan(): Promise<ScanVerdict> {
    await whileScanning();
    return { outcome: 'clean' };
  }
}

let attachments: AttachmentService;
let files: SubmittalFileService;
let storage: InMemoryObjectStorage;

beforeAll(async () => {
  await startSubmitFixture();
  const registry = new AttachableRecordRegistry();
  registry.register(submittalRevisionFiles(fixture.database));
  const repository = new DrizzleAttachmentRepository(fixture.database);
  const runtime = new FixedRuntime();
  const config = testConfig();
  storage = new InMemoryObjectStorage();
  const scans = new AttachmentScanService(
    storage,
    new HookedScanner(),
    new AttachmentTransitions(repository, runtime),
    runtime,
    config,
    repository,
    new CanonicalCopyOnClean(registry, new Outbox()),
    silent,
  );
  attachments = new AttachmentService(
    repository,
    storage,
    new ParentRecordAccessPolicy(registry),
    runtime,
    config,
    new UploadPipeline(repository, storage, runtime, scans, silent, config),
    silent,
    ALL_MODULES_ON,
  );
  files = new SubmittalFileService(
    new SubmittalDraftService(
      fixture.database,
      new SubmittalRepository(),
      fixture.grants,
      new AuditWriter(),
      { now: () => new Date() },
      silent,
      engine,
    ),
    new SubmittalFileRepository(),
    new RetiredObjects(storage, silent),
    new AuditWriter(),
  );
});

afterAll(async () => {
  await fixture.stop();
});

function attachmentCaller(
  who: Person,
  role: 'contractor_document_controller' | 'consultant_document_controller',
) {
  const actor = actors[who];
  const principal = principalFor(role, {
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    userId: actor.userId,
    orgId: actor.organisationId,
  });
  return callerFor(
    {
      ...principal,
      ...(role === 'consultant_document_controller'
        ? { partyType: 'consultant' as const, partyTypeId: 'lead_consultant' as const }
        : {}),
      // The story names no location and another discipline than the fixture's seat.
      assignments: principal.assignments.map(({ roleId, scope }) => ({
        roleId,
        scope,
        disciplines: ['ARC'],
      })),
    },
    IDS.projectA1,
  );
}
const contractor = (): AttachmentCaller =>
  attachmentCaller('engineer', 'contractor_document_controller');
const consultant = (): AttachmentCaller =>
  attachmentCaller('resident', 'consultant_document_controller');

function removeFile(
  who: Person,
  submittalId: string,
  attachmentId: string,
  version: number,
): ReturnType<SubmittalFileService['removeFile']> {
  const actor = actors[who];
  return files.removeFile(
    { tenantId: IDS.tenantA, userId: actor.userId, orgId: actor.organisationId },
    IDS.projectA1,
    everything,
    { id: submittalId, attachmentId, version },
  );
}

const statusOf = async (id: string) => {
  const { rows } = await fixture.postgres.adminPool.query<{ status: string }>(
    'select status from grt_attachments where id = $1',
    [id],
  );
  return rows[0]?.status;
};

const shareWithConsultant = (submittalId: string, revisionId: string) =>
  fixture.asParty(IDS.contractor, async (tx) => {
    for (const [type, id] of [
      ['submittal', submittalId],
      [RECORD_TYPE, revisionId],
    ]) {
      await tx.execute(
        sql`select pm_grants.grant_record_access(${type}::text, ${id}::uuid, ${IDS.consultant}::uuid, 'reviewer'::text)`,
      );
    }
  });

const notFound = { code: 'NOT_FOUND' };

describe('a file removed from a draft', () => {
  it.each<[string, string | null, FileStatus]>([
    ['never got a role', null, 'clean'],
    ['is infected', 'supporting', 'infected'],
    ['failed its scan', 'supporting', 'scan_failed'],
    ['was never confirmed', null, 'pending_upload'],
    ['is waiting for its scan', null, 'quarantined'],
    ['is clean and has a role', 'supporting', 'clean'],
  ])('that %s is retired, and the draft can be sent', async (_what, role, status) => {
    const { submittalId, revisionId, file } = await draft();
    const id = await file(role, status);

    const after = await removeFile('engineer', submittalId, id, 1);

    expect(await statusOf(id)).toBe('deleted');
    expect(after.files.map((named) => named.attachmentId)).not.toContain(id);
    await expect(send(submittalId, 'engineer', after.rowVersion)).resolves.toMatchObject({
      state: 'in_review',
    });

    await shareWithConsultant(submittalId, revisionId);
    const { items } = await attachments.listForRecord(
      consultant(),
      { recordType: RECORD_TYPE, recordId: revisionId },
      { limit: 50 },
    );
    expect(items.map((item) => item.id)).not.toContain(id);
    await expect(attachments.getAttachment(consultant(), id)).rejects.toMatchObject(notFound);
    await expect(attachments.requestDownload(consultant(), id)).rejects.toMatchObject(notFound);
  });

  it('cannot be removed twice', async () => {
    const { submittalId, file } = await draft();
    const id = await file(null);
    const after = await removeFile('engineer', submittalId, id, 1);

    await expect(removeFile('engineer', submittalId, id, after.rowVersion)).rejects.toMatchObject({
      reason: 'SUBMITTAL_NOT_FOUND',
    });
  });

  it('cannot be removed by another company', async () => {
    const { submittalId, revisionId, file } = await draft();
    const id = await file(null);
    await shareWithConsultant(submittalId, revisionId);

    await expect(removeFile('resident', submittalId, id, 1)).rejects.toThrow();
    expect(await statusOf(id)).toBe('clean');
  });

  it('cannot be removed once the revision is sent', async () => {
    const { submittalId, file } = await draft();
    const id = await file('supporting');
    const sent = await send(submittalId);

    await expect(removeFile('engineer', submittalId, id, sent.rowVersion)).rejects.toMatchObject({
      reason: 'SUBMITTAL_STATE_INVALID',
    });
    expect(await statusOf(id)).toBe('clean');
  });

  it.each<[FileStatus, boolean]>([
    ['quarantined', false],
    ['infected', false],
    ['scan_failed', false],
    ['clean', true],
  ])('that is %s keeps its stored object: %s', async (status, kept) => {
    const { submittalId, file } = await draft();
    const id = await file(null, status);
    const key = `test/protected-${id}`;
    await storage.put({ key, contentType: 'application/pdf', body: new Uint8Array(SIZE) });

    await removeFile('engineer', submittalId, id, 1);

    expect(storage.keys().includes(key)).toBe(kept);
  });

  async function slot(revisionId: string) {
    const issued = await attachments.requestUpload(contractor(), {
      recordType: RECORD_TYPE,
      recordId: revisionId,
      filename: `${randomUUID()}.pdf`,
      contentType: 'application/pdf',
      sizeBytes: SIZE,
    });
    storage.simulateUpload(issued.attachment.storageKey, SIZE, 'application/pdf');
    return issued.attachment.id;
  }

  it('does not come back when its upload is confirmed afterwards', async () => {
    const { submittalId, revisionId } = await draft();
    const id = await slot(revisionId);
    await removeFile('engineer', submittalId, id, 1);

    await attachments.completeUpload(contractor(), id, zeroesSha256(SIZE));

    expect(await statusOf(id)).toBe('deleted');
  });

  it('does not come back when its scan ends afterwards', async () => {
    const { submittalId, revisionId } = await draft();
    const id = await slot(revisionId);
    const removed = vi.fn(async () => {
      await removeFile('engineer', submittalId, id, 1);
    });
    whileScanning = removed;
    try {
      await expect(
        attachments.completeUpload(contractor(), id, zeroesSha256(SIZE)),
      ).rejects.toMatchObject({ code: 'ATTACHMENT_STATE_CHANGED' });
    } finally {
      whileScanning = () => Promise.resolve();
    }

    expect(removed).toHaveBeenCalledOnce();
    expect(await statusOf(id)).toBe('deleted');
  });
});
