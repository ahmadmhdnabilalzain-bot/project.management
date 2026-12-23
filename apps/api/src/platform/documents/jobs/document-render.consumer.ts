import { createHash, randomUUID } from 'node:crypto';
import { documentGeneratedV1, documentRenderRequestedV1 } from '@pm/contracts';
import { reviewSheetV1, TemplateInputError, type DocumentTemplate } from '@pm/doc-templates';
import type { DocumentTheme, RenderBundle } from '@pm/doc-templates';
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
import { DocumentContentError, type DocumentRenderer } from '../renderer/index.js';
import { grtDocumentRenderJobs, grtDocumentRenderSnapshots } from './document-render.schema.js';

export const DOCUMENT_RENDER_CONSUMER = 'documents.render';

/** The renderer's own limit is 60 s, waiting for a slot included; the rest is writing the file. */
const TIMEOUT_MS = 90_000;
const LEASE_MS = 120_000;
const PDF = 'application/pdf';

/** The published template versions a job may name. A published version never changes. */
const TEMPLATES: readonly DocumentTemplate[] = [reviewSheetV1];

export interface DocumentRenderDependencies {
  readonly renderer: Pick<DocumentRenderer, 'render'>;
  readonly storage: Pick<ObjectStorage, 'put'>;
  readonly audit: Pick<AuditWriter, 'record'>;
}

interface Input {
  readonly jobId: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly recordType: string;
  readonly requestedOrgId: string;
  readonly createdAt: Date;
  readonly bundle: RenderBundle;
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

function composeBundle({ job, content }: Awaited<ReturnType<typeof readJob>>): RenderBundle {
  const template = TEMPLATES.find(
    ({ manifest }) => manifest.id === job.template && manifest.version === job.templateVersion,
  );
  // A worker older than the producer may not have the version yet: keep the job.
  if (template === undefined) {
    throw new EffectFailure('TEMPLATE_UNKNOWN', { retryable: true });
  }
  try {
    return template.compose({
      data: content.data,
      theme: content.theme as DocumentTheme,
      locale: job.locale === 'ar' ? 'ar' : 'en',
    });
  } catch (error) {
    if (error instanceof TemplateInputError) {
      throw new EffectFailure('DOCGEN_INPUT_INVALID', { retryable: false, cause: error });
    }
    throw error;
  }
}

async function render(
  deps: DocumentRenderDependencies,
  input: Input,
  signal: AbortSignal,
): Promise<Made> {
  const { jobId, bundle } = input;
  const rendered = await deps.renderer
    .render({ bundle, createdAt: input.createdAt, correlationId: jobId, signal })
    .catch((error: unknown) => {
      // The job keeps where the content failed; the text is in no defect and in no log.
      if (error instanceof DocumentContentError) {
        throw new EffectFailure(error.code, {
          retryable: false,
          detail: error.defects,
          cause: error,
        });
      }
      throw error;
    });
  // Each attempt writes an object of its own: a late run never overwrites a filed document
  // (RULINGS §31).
  const storageKey = storedKeyFor({ ...input, protectedFor: input.requestedOrgId }, randomUUID());
  await deps.storage.put({ key: storageKey, contentType: PDF, body: rendered.pdf, signal });
  return {
    storageKey,
    sizeBytes: rendered.pdf.length,
    sha256: createHash('sha256').update(rendered.pdf).digest('hex'),
    pageCount: rendered.pageCount,
    filename: `${bundle.title}.pdf`,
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
    prepare: async ({ tx, jobId }) => {
      const found = await readJob(tx, jobId);
      const { job } = found;
      return {
        jobId,
        tenantId: job.tenantId,
        projectId: job.projectId,
        recordType: job.recordType,
        requestedOrgId: job.requestedOrgId,
        createdAt: job.createdAt,
        bundle: composeBundle(found),
      };
    },
    effect: ({ input, signal }) => render(deps, input, signal),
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
