import { privateDocumentCheckRequestedV1 } from '@pm/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import {
  documentCheckNotes,
  prvAttachments,
  prvDocumentCheckJobs,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ConsumedEvent } from '../../../platform/events/consumers/handler.js';
import { createTableJobStore } from '../../../platform/events/consumers/leased-job-store.js';
import {
  defineOutsideEffectConsumer,
  type OutsideEffectConsumerDefinition,
} from '../../../platform/events/consumers/outside-effect.js';
import { companyDocuments } from '../company-document.schema.js';
import { personDocuments } from '../person.schema.js';
import { compareDocument, type EnteredFields } from './compare.js';
import {
  type CheckedFile,
  type FileReaderDependencies,
  type FileTexts,
  readFiles,
} from './read-files.js';

export const DOCUMENT_CHECK_CONSUMER = 'staff-documents.check';

/** Five files of three scanned pages, each bounded at 90 s, and the turns they wait for. */
const TIMEOUT_MS = 900_000;
const LEASE_MS = 960_000;

export type DocumentCheckDependencies = FileReaderDependencies & { readonly audit: AuditWriter };

type Job = typeof prvDocumentCheckJobs.$inferSelect;

async function readJob(tx: TenantTransaction, jobId: string): Promise<Job> {
  const [job] = await tx
    .select()
    .from(prvDocumentCheckJobs)
    .where(eq(prvDocumentCheckJobs.id, jobId));
  if (job === undefined) throw new Error(`No document check ${jobId}.`);
  return job;
}

/** The clean files of the paper, oldest first. */
function filesOf(tx: TenantTransaction, job: Job): Promise<CheckedFile[]> {
  return tx
    .select({
      storageKey: prvAttachments.storageKey,
      sha256: prvAttachments.sha256,
      contentType: prvAttachments.declaredContentType,
    })
    .from(prvAttachments)
    .where(
      and(
        eq(prvAttachments.recordType, job.recordType),
        eq(prvAttachments.recordId, job.recordId),
        eq(prvAttachments.status, 'clean'),
      ),
    )
    .orderBy(asc(prvAttachments.createdAt), asc(prvAttachments.id))
    .then((rows) => rows.map((row) => ({ ...row, sha256: row.sha256 ?? '' })));
}

/** What was entered, as it stands now; `undefined` for a paper that was removed. */
async function enteredFields(tx: TenantTransaction, job: Job): Promise<EnteredFields | undefined> {
  if (job.recordType === 'company_document') {
    const [row] = await tx
      .select({
        number: companyDocuments.referenceNo,
        issueDate: companyDocuments.issueDate,
        expiryDate: companyDocuments.expiryDate,
      })
      .from(companyDocuments)
      .where(and(eq(companyDocuments.id, job.recordId), isNull(companyDocuments.deletedAt)));
    return row;
  }
  const [row] = await tx
    .select({
      // The sealed number is not opened here: the mask keeps its last characters.
      mask: personDocuments.numberMask,
      issueDate: personDocuments.issueDate,
      expiryDate: personDocuments.expiryDate,
    })
    .from(personDocuments)
    .where(and(eq(personDocuments.id, job.recordId), isNull(personDocuments.deletedAt)));
  if (row === undefined) return undefined;
  const { mask, ...dates } = row;
  return { ...dates, numberEnding: mask?.replace(/^\u2022+/, '') };
}

async function writeNotes(
  deps: DocumentCheckDependencies,
  tx: TenantTransaction,
  jobId: string,
  { files, text, partial }: FileTexts,
): Promise<void> {
  if (files === 0) return;
  const job = await readJob(tx, jobId);
  const entered = await enteredFields(tx, job);
  if (entered === undefined) return;
  const found = compareDocument(entered, text);
  const { tenantId, ownerOrgId, recordType, recordId } = job;
  const paper = { tenantId, ownerOrgId, recordType, recordId, jobId };
  // A field not found in what could be read may stand in what could not: that is not a mismatch.
  const notes =
    !found.read || (partial && found.differs.length > 0)
      ? [{ ...paper, kind: 'not_run' as const, field: null }]
      : found.differs.map((field) => ({ ...paper, kind: 'mismatch' as const, field }));
  if (notes.length === 0) return;
  await tx.insert(documentCheckNotes).values(notes);
  await deps.audit.record(tx, {
    actorType: 'system',
    action: `${recordType}.check_noted`,
    recordType,
    recordId,
    after: { jobId },
  });
}

const payloadOf = (event: ConsumedEvent) =>
  privateDocumentCheckRequestedV1.payload.parse(event.payload);

/**
 * Compares a paper with its files, acting as the company that holds it (L-057, RULINGS section
 * 10). It writes notes and nothing else: no document changes and no write is ever refused.
 */
export function documentCheckConsumer(
  deps: DocumentCheckDependencies,
): OutsideEffectConsumerDefinition {
  return defineOutsideEffectConsumer<CheckedFile[], FileTexts>({
    name: DOCUMENT_CHECK_CONSUMER,
    module: 'staff-documents',
    subscribes: [privateDocumentCheckRequestedV1.type],
    companyOnly: [privateDocumentCheckRequestedV1.type],
    ordering: 'none',
    runAs: { systemCapability: 'documents.check' },
    concurrency: 1,
    actingAs: (event) => ({ partyOrgId: payloadOf(event).org_id }),
    jobs: createTableJobStore(prvDocumentCheckJobs),
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    jobId: (event) => payloadOf(event).job_id,
    prepare: async ({ tx, jobId }) => filesOf(tx, await readJob(tx, jobId)),
    effect: ({ input, signal }) => readFiles(deps, input, signal),
    record: ({ tx, jobId, result }) => writeNotes(deps, tx, jobId, result),
  });
}
