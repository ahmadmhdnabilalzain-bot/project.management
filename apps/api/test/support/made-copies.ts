/** What the worker leaves behind once it has made the canonical copy of an uploaded PDF. */
import { sql } from 'drizzle-orm';
import { requestCanonicalCopy } from '../../src/platform/documents/jobs/request-canonical-copy.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { type GrantsFixture, IDS } from '../grants/grants-fixture.js';

const COPY_SHA = 'cd'.repeat(32);

export interface CopiedUpload {
  readonly attachmentId: string;
  readonly revisionId: string;
  readonly userId: string;
  /** The company whose file it is; the first contractor of the fixtures when not said. */
  readonly orgId?: string;
  /** The hash of the copy's bytes, for a test that goes on to read them. */
  readonly copySha256?: string;
}

/** The request for the copy, as the scan's clean verdict writes it. Returns the job's id. */
export async function askForCopy(tx: TenantTransaction, upload: CopiedUpload): Promise<string> {
  const { rows } = await tx.execute<{ sha256: string }>(
    sql`select sha256 from grt_attachments where id = ${upload.attachmentId}`,
  );
  const asked = await requestCanonicalCopy(tx, new Outbox(), {
    projectId: IDS.projectA1,
    recordType: 'submittal_revision',
    recordId: upload.revisionId,
    attachmentId: upload.attachmentId,
    orgId: upload.orgId ?? IDS.contractor,
    sourceSha256: rows[0]?.sha256 ?? '',
  });
  return asked.jobId;
}

/** In a transaction of the company whose file it is. */
export async function makeCopyIn(tx: TenantTransaction, upload: CopiedUpload): Promise<void> {
  const jobId = await askForCopy(tx, upload);
  const sha256 = upload.copySha256 ?? COPY_SHA;
  await tx.execute(sql`select set_config('app.system_writer', 'file_generator', true)`);
  await tx.execute(sql`
    insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
      uploaded_org_id, origin, status, original_filename, declared_content_type, size_bytes,
      sha256, storage_key)
    values (${jobId}, ${IDS.tenantA}, ${IDS.projectA1}, 'submittal_revision',
      ${upload.revisionId}, ${upload.userId}, ${upload.orgId ?? IDS.contractor}, 'generated', 'clean',
      'copy.pdf', 'application/pdf', 10, ${sha256},
      ${`t/${IDS.tenantA}/${IDS.projectA1}/stored/protected-${jobId}`})`);
  await tx.execute(sql`update grt_document_jobs set status = 'succeeded',
    result_attachment_id = ${jobId}, result_sha256 = ${sha256}, hidden_layers = 0,
    omitted_marks = 0, page_count = 2 where id = ${jobId}`);
  await tx.execute(sql`select set_config('app.system_writer', '', true)`);
}

export const makeCopy = (fixture: GrantsFixture, upload: CopiedUpload): Promise<void> =>
  fixture.asParty(upload.orgId ?? IDS.contractor, (tx) => makeCopyIn(tx, upload));
