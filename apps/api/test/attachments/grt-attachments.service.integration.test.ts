import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AttachableRecordRegistry } from '../../src/modules/attachments/attachable-record-registry.js';
import { AttachmentScanService } from '../../src/modules/attachments/attachment-scan.service.js';
import { AttachmentTransitions } from '../../src/modules/attachments/attachment-transitions.js';
import type { AttachmentCaller } from '../../src/modules/attachments/attachment.model.js';
import { DrizzleAttachmentRepository } from '../../src/modules/attachments/attachment.repository.js';
import { AttachmentService } from '../../src/modules/attachments/attachment.service.js';
import { ParentRecordAccessPolicy } from '../../src/modules/attachments/parent-record-access.policy.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { SAMPLE_RECORD_TYPE, SAMPLE_TABLE } from '../grants/sample-grt-table.js';
import {
  callerFor,
  FixedRuntime,
  principalFor,
  ScriptedScanner,
  testConfig,
  zeroesSha256,
} from '../support/attachments-fixtures.js';

// The attachment use cases on a grant-protected parent, against the real database.

const SIZE = 2048;
let fixture: GrantsFixture;
let service: AttachmentService;
let storage: InMemoryObjectStorage;

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 2 });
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
  const logger = { info: vi.fn(), warn: vi.fn() };
  storage = new InMemoryObjectStorage();
  const scans = new AttachmentScanService(
    storage,
    new ScriptedScanner(),
    new AttachmentTransitions(repository, runtime),
    runtime,
    config,
    repository,
    logger,
  );
  service = new AttachmentService(
    repository,
    storage,
    new ParentRecordAccessPolicy(registry),
    runtime,
    config,
    scans,
    logger,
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
const consultant = () => callerOf(IDS.consultant, newId());

async function note(): Promise<string> {
  const id = newId();
  await fixture.createNote(IDS.contractor, id);
  return id;
}

const request = (recordId: string) => ({
  recordType: SAMPLE_RECORD_TYPE,
  recordId,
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
