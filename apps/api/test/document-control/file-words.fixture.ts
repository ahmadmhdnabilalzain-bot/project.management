/** The words of a file as the text job leaves them, for the sessions that read a book. */
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { type Person, run, userOf } from './submittal-story.fixture.js';

/** Files pages of words for a file, as the text job does. */
export async function words(attachmentId: string, pages: readonly string[]): Promise<void> {
  await run(
    `insert into grt_text_jobs (id, tenant_id, project_id, record_type, record_id, attachment_id,
       requested_org_id, source_sha256)
     select gen_random_uuid(), tenant_id, project_id, record_type, record_id, id,
       uploaded_org_id, sha256 from grt_attachments where id = $1`,
    [attachmentId],
  );
  for (const [index, body] of pages.entries()) {
    await run(
      `insert into grt_document_pages (tenant_id, project_id, record_type, record_id,
         attachment_id, requested_org_id, page_no, part_no, body)
       select tenant_id, project_id, record_type, record_id, attachment_id, requested_org_id,
         $2, 1, $3
       from grt_text_jobs where attachment_id = $1`,
      [attachmentId, index + 1, body],
    );
  }
}

/** A clean file with these words on the revision of a drawing, uploaded by its company. */
export async function drawingWords(who: Person, drawingId: string, pages: readonly string[]) {
  const org = who === 'checker' ? IDS.contractor : IDS.consultant;
  const id = randomUUID();
  const key = (area: string) => `t/${IDS.tenantA}/${IDS.projectA1}/${area}/protected-${id}`;
  await run(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key)
     select $1, r.tenant_id, r.project_id, 'drawing_revision', r.id, $3, $4, 'notes.pdf',
       'application/pdf', 10, $5
     from drawing_revisions r where r.drawing_id = $2`,
    [id, drawingId, userOf(who), org, key('pending')],
  );
  await run(
    `update grt_attachments set status = 'quarantined', sha256 = repeat('a', 64), storage_key = $2
     where id = $1`,
    [id, key('stored')],
  );
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  const { rowCount } = await run('select 1 from grt_attachments where id = $1', [id]);
  expect(rowCount).toBe(1);
  await words(id, pages);
}
