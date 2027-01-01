import type { DocumentCheck, ScanResponse } from '@pm/contracts';
import { desc, eq } from 'drizzle-orm';
import {
  documentCheckNotes,
  prvDocumentCheckJobs,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/** What the newest check of a paper says, beside the files it was made of. */
export async function checkOf(
  tx: TenantTransaction,
  recordId: string,
  files: readonly Pick<ScanResponse, 'status'>[],
): Promise<DocumentCheck | null> {
  if (!files.some((file) => file.status === 'clean')) return null;
  const [job] = await tx
    .select({ id: prvDocumentCheckJobs.id, status: prvDocumentCheckJobs.status })
    .from(prvDocumentCheckJobs)
    .where(eq(prvDocumentCheckJobs.recordId, recordId))
    .orderBy(desc(prvDocumentCheckJobs.checkNo))
    .limit(1);
  // A file from before this check existed has no job: it was not run, which is not a pass.
  if (job === undefined || job.status === 'failed') return { state: 'not_run', differs: [] };
  if (job.status !== 'succeeded') return { state: 'pending', differs: [] };
  const notes = await tx
    .select({ field: documentCheckNotes.field })
    .from(documentCheckNotes)
    .where(eq(documentCheckNotes.jobId, job.id))
    .orderBy(documentCheckNotes.field);
  // A note with no field says that the check could not run.
  const differs = notes.flatMap((note) => (note.field === null ? [] : [note.field]));
  return { state: differs.length < notes.length ? 'not_run' : 'done', differs };
}
