import { createHash, randomUUID } from 'node:crypto';
import { documentGeneratedV1, documentRenderRequestedV1 } from '@pm/contracts';
import { eq } from 'drizzle-orm';
import { storedKeyFor } from '../../../modules/attachments/attachment.storage.js';
import type { AuditWriter } from '../../audit/audit-writer.js';
import { grtAttachments } from '../../database/schema/attachments.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import { EffectFailure } from '../../events/consumers/effect-failure.js';
import type { ConsumedEvent } from '../../events/consumers/handler.js';
import { createTableJobStore } from '../../events/consumers/leased-job-store.js';
import {
  defineOutsideEffectConsumer,
  type OutsideEffectConsumerDefinition,
} from '../../events/consumers/outside-effect.js';
import { markSystemWriter } from '../../grants/system-writer.js';
import type { ObjectStorage } from '../../storage/index.js';
import type { OverlayCompositor } from '../overlay/sandbox.js';
import type { DocumentRenderer } from '../renderer/index.js';
import { grtDocumentRenderJobs, grtDocumentRenderSnapshots } from './document-render.schema.js';
import { joinPack, type PackSource, preparePack, SEND_PACK } from './send-pack.js';
import { type TemplateWork, templateDocument, templateWork } from './template-document.js';

export const DOCUMENT_RENDER_CONSUMER = 'documents.render';

/**
 * A render is at most 60 s. A document drawn on a file also reads it and runs the compositor
 * twice, after any copy that is being made: it shares the worker's one compositor.
 */
const TIMEOUT_MS = 150_000;
const LEASE_MS = 180_000;
const PDF = 'application/pdf';

export interface DocumentRenderDependencies {
  readonly renderer: Pick<DocumentRenderer, 'render'>;
  readonly storage: Pick<ObjectStorage, 'put' | 'readBytes'>;
  /** Draws an overlay on a file of the record. */
  readonly compositor: Pick<OverlayCompositor, 'pageFrames' | 'compose'>;
  /** The largest file a document is drawn on: what the compositor may return. */
  readonly maxSourceBytes: number;
  readonly audit: Pick<AuditWriter, 'record'>;
}

interface Input {
  readonly jobId: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly recordType: string;
  readonly requestedOrgId: string;
  readonly createdAt: Date;
  /** What makes the file: a template, on a sheet of another file or alone, or a pack. */
  readonly work: TemplateWork | { readonly pack: PackSource };
}

interface Made {
  readonly storageKey: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly pageCount: number;
  readonly filename: string;
}

async function readJob(tx: TenantTransaction, jobId: string) {
  const [found] = await tx
    .select({ job: grtDocumentRenderJobs, content: grtDocumentRenderSnapshots.content })
    .from(grtDocumentRenderJobs)
    .innerJoin(
      grtDocumentRenderSnapshots,
      eq(grtDocumentRenderSnapshots.jobId, grtDocumentRenderJobs.id),
    )
    .where(eq(grtDocumentRenderJobs.id, jobId));
  if (found === undefined) {
    throw new EffectFailure('SOURCE_GONE', { retryable: false });
  }
  return found;
}

async function prepare(tx: TenantTransaction, jobId: string): Promise<Input> {
  const { job, content } = await readJob(tx, jobId);
  return {
    jobId,
    tenantId: job.tenantId,
    projectId: job.projectId,
    recordType: job.recordType,
    requestedOrgId: job.requestedOrgId,
    createdAt: job.createdAt,
    work:
      job.template === SEND_PACK.manifest.id
        ? { pack: await preparePack(tx, job, content.data) }
        : await templateWork(tx, job, content),
  };
}

async function documentOf(
  deps: DocumentRenderDependencies,
  input: Input,
  signal: AbortSignal,
): Promise<{ pdf: Uint8Array; pageCount: number; filename: string }> {
  const { work } = input;
  if (!('pack' in work)) return templateDocument(deps, input, work, signal);
  const joined = await joinPack(deps.storage, work.pack, signal);
  return { ...joined, filename: work.pack.filename };
}

async function make(
  deps: DocumentRenderDependencies,
  input: Input,
  signal: AbortSignal,
): Promise<Made> {
  const { filename, ...document } = await documentOf(deps, input, signal);
  // Each attempt writes an object of its own: a late run never overwrites a filed document
  // (RULINGS §31).
  const storageKey = storedKeyFor({ ...input, protectedFor: input.requestedOrgId }, randomUUID());
  await deps.storage.put({ key: storageKey, contentType: PDF, body: document.pdf, signal });
  return {
    storageKey,
    sizeBytes: document.pdf.length,
    sha256: createHash('sha256').update(document.pdf).digest('hex'),
    pageCount: document.pageCount,
    filename,
  };
}

/** Files the document with its record, in the job's last transaction. */
async function file(
  tx: TenantTransaction,
  deps: DocumentRenderDependencies,
  jobId: string,
  made: Made,
): Promise<{ readonly recordType: string; readonly recordId: string; readonly projectId: string }> {
  const { job } = await readJob(tx, jobId);
  await markSystemWriter(tx, 'file_generator');
  await tx.insert(grtAttachments).values({
    id: jobId,
    tenantId: job.tenantId,
    projectId: job.projectId,
    recordType: job.recordType,
    recordId: job.recordId,
    uploadedBy: job.requestedBy,
    uploadedOrgId: job.requestedOrgId,
    origin: 'generated',
    status: 'clean',
    originalFilename: made.filename,
    declaredContentType: PDF,
    sizeBytes: made.sizeBytes,
    sha256: made.sha256,
    storageKey: made.storageKey,
  });
  await tx
    .update(grtDocumentRenderJobs)
    .set({ resultAttachmentId: jobId, resultSha256: made.sha256, pageCount: made.pageCount })
    .where(eq(grtDocumentRenderJobs.id, jobId));
  await deps.audit.record(tx, {
    actorType: 'system',
    actorId: null,
    action: 'document.generated',
    recordType: job.recordType,
    recordId: job.recordId,
    after: {
      jobId,
      template: job.template,
      templateVersion: job.templateVersion,
      causeId: job.causeId,
      sha256: made.sha256,
    },
  });
  return job;
}

const payloadOf = (event: ConsumedEvent) => documentRenderRequestedV1.payload.parse(event.payload);

/** Makes the documents that were asked for, acting as the company that asked. */
export function documentRenderConsumer(
  deps: DocumentRenderDependencies,
): OutsideEffectConsumerDefinition {
  return defineOutsideEffectConsumer<Input, Made>({
    name: DOCUMENT_RENDER_CONSUMER,
    module: 'document-control',
    subscribes: [documentRenderRequestedV1.type],
    projectBound: [documentRenderRequestedV1.type],
    ordering: 'none',
    runAs: { systemCapability: 'documents.render' },
    // Below the renderer's three slots, which other callers share.
    concurrency: 2,
    actingAs: (event) => ({ partyOrgId: payloadOf(event).org_id }),
    jobs: createTableJobStore(grtDocumentRenderJobs),
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    jobId: (event) => payloadOf(event).job_id,
    prepare: ({ tx, jobId }) => prepare(tx, jobId),
    effect: ({ input, signal }) => make(deps, input, signal),
    record: async ({ tx, jobId, result, emit }) => {
      const job = await file(tx, deps, jobId, result);
      await emit(documentGeneratedV1, {
        aggregateId: jobId,
        aggregateVersion: 2,
        projectId: job.projectId,
        actor: { type: 'system', id: null },
        payload: {
          job_id: jobId,
          attachment_id: jobId,
          record_type: job.recordType,
          record_id: job.recordId,
        },
      });
    },
  });
}
