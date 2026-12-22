import type pg from 'pg';
import { randomUUID } from 'node:crypto';

export type StoredAs = 'pending_upload' | 'quarantined' | 'clean' | 'infected' | 'deleted';

export interface StoredFile {
  readonly tenantId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly orgId: string;
  readonly revisionId: string;
}

export const sha256Of = (id: string): string => id.replaceAll('-', '').padEnd(64, '0');

/** A file on a drawing revision, moved through the statuses the upload flow and the scan take. */
export async function storeDrawingFile(
  admin: pg.Pool,
  file: StoredFile,
  status: StoredAs = 'clean',
): Promise<string> {
  const id = randomUUID();
  await admin.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Uploader')
     on conflict do nothing`,
    [file.userId, file.tenantId],
  );
  await admin.query(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key)
     values ($1, $2, $3, 'drawing_revision', $4, $5, $6, 'sheet.pdf', 'application/pdf', 2048, $7)`,
    [
      id,
      file.tenantId,
      file.projectId,
      file.revisionId,
      file.userId,
      file.orgId,
      `up/protected-${id}`,
    ],
  );
  if (status === 'pending_upload') return id;
  await admin.query(
    `update grt_attachments set status = 'quarantined', sha256 = $2, storage_key = $3 where id = $1`,
    [id, sha256Of(id), `kept/protected-${id}`],
  );
  if (status !== 'quarantined') await setFileStatus(admin, id, status);
  return id;
}

export async function setFileStatus(admin: pg.Pool, id: string, status: StoredAs): Promise<void> {
  await admin.query(`update grt_attachments set status = $2 where id = $1`, [id, status]);
}
