import { createHash, randomUUID } from 'node:crypto';
import { documentGeneratedV1, documentRenderRequestedV1 } from '@pm/contracts';
import {
  type DocumentLocale,
  type DocumentTemplate,
  type DocumentTheme,
  type RenderBundle,
  reviewSheetV1,
  reviewStampV1,
  transmittalV2,
  TemplateInputError,
} from '@pm/doc-templates';
import { and, eq } from 'drizzle-orm';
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
import { OverlayError, type OverlayErrorCode } from '../overlay/errors.js';
import type { OverlayCompositor } from '../overlay/sandbox.js';
import { DocumentContentError, type DocumentRenderer } from '../renderer/index.js';
import { grtDocumentRenderJobs, grtDocumentRenderSnapshots } from './document-render.schema.js';
import { withImages } from './request-document-render.js';

export const DOCUMENT_RENDER_CONSUMER = 'documents.render';

/**
 * A render is at most 60 s. A document drawn on a file also reads it and runs the compositor
 * twice, after any copy that is being made: it shares the worker's one compositor.
 */
const TIMEOUT_MS = 150_000;
const LEASE_MS = 180_000;
const PDF = 'application/pdf';
/** Refusals of the compositor that another try may not meet: the file is not the reason. */
const RETRYABLE: ReadonlySet<OverlayErrorCode> = new Set(['INTERRUPTED', 'FAILED']);
const MAX_FILENAME = 255;

/** The published template versions a job may name. A published version never changes. */
const TEMPLATES: readonly DocumentTemplate[] = [reviewSheetV1, reviewStampV1, transmittalV2];

export interface DocumentRenderDependencies {
  readonly renderer: Pick<DocumentRenderer, 'render'>;
  readonly storage: Pick<ObjectStorage, 'put' | 'readBytes'>;
  /** Draws an overlay on a file of the record. */
  readonly compositor: Pick<OverlayCompositor, 'pageFrames' | 'compose'>;
  /** The largest file a document is drawn on: what the compositor may return. */
  readonly maxSourceBytes: number;
  readonly audit: Pick<AuditWriter, 'record'>;
}

/** The file a document is drawn on: a clean file of the same record. */
interface Source {
  readonly storageKey: string;
  readonly sha256: string;
  readonly filename: string;
}

interface Input {
  readonly jobId: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly recordType: string;
  readonly requestedOrgId: string;
  readonly createdAt: Date;
  readonly template: DocumentTemplate;
  readonly data: unknown;
  readonly theme: DocumentTheme;
  readonly locale: DocumentLocale;
  readonly source: Source | null;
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

async function readSource(tx: TenantTransaction, attachmentId: string | null) {
  if (attachmentId === null) return null;
  const [file] = await tx
    .select({
      storageKey: grtAttachments.storageKey,
      sha256: grtAttachments.sha256,
      filename: grtAttachments.originalFilename,
    })
    .from(grtAttachments)
    .where(and(eq(grtAttachments.id, attachmentId), eq(grtAttachments.status, 'clean')));
  if (file?.sha256 === undefined || file.sha256 === null) {
    throw new EffectFailure('SOURCE_GONE', { retryable: false });
  }
  return { ...file, sha256: file.sha256 };
}

async function prepare(tx: TenantTransaction, jobId: string): Promise<Input> {
  const { job, content } = await readJob(tx, jobId);
  const template = TEMPLATES.find(
    ({ manifest }) => manifest.id === job.template && manifest.version === job.templateVersion,
  );
  // A worker older than the producer may not have the version yet: keep the job.
  if (template === undefined) {
    throw new EffectFailure('TEMPLATE_UNKNOWN', { retryable: true });
  }
  return {
    jobId,
    tenantId: job.tenantId,
    projectId: job.projectId,
    recordType: job.recordType,
    requestedOrgId: job.requestedOrgId,
    createdAt: job.createdAt,
    template,
    data: withImages(content.data, content.images ?? {}),
    theme: content.theme as DocumentTheme,
    locale: job.locale === 'ar' ? 'ar' : 'en',
    source: await readSource(tx, job.sourceAttachmentId),
  };
}

function compose(input: Input, data: unknown): RenderBundle {
  const { template, theme, locale } = input;
  try {
    return template.compose({ data, theme, locale });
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
  bundle: RenderBundle,
  signal: AbortSignal,
) {
  return deps.renderer
    .render({ bundle, createdAt: input.createdAt, correlationId: input.jobId, signal })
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
}

const refused = (error: unknown): never => {
  if (error instanceof OverlayError) {
    throw new EffectFailure(error.code, { retryable: RETRYABLE.has(error.code), cause: error });
  }
  throw error;
};

/** The template's page laid over the first sheet of the source, which is left as it was. */
async function drawOn(
  deps: DocumentRenderDependencies,
  input: Input,
  source: Source,
  signal: AbortSignal,
): Promise<{ readonly pdf: Uint8Array; readonly pageCount: number }> {
  const bytes = await deps.storage.readBytes(source.storageKey, deps.maxSourceBytes, signal);
  if (sha256Of(bytes) !== source.sha256) {
    throw new EffectFailure('SOURCE_CHANGED', { retryable: false });
  }
  const frames = await deps.compositor.pageFrames(bytes, signal).catch(refused);
  const [sheet] = frames;
  if (sheet === undefined) {
    throw new EffectFailure('SOURCE_UNSUPPORTED_PAGE', { retryable: false });
  }
  const page = { widthPt: sheet.width, heightPt: sheet.height };
  const data = { ...(input.data as Record<string, unknown>), page };
  const bundle = compose(input, data);
  const overlay = await render(deps, input, bundle, signal);
  const { stripHeightPt } = bundle;
  const pdf = await deps.compositor
    .compose(
      {
        canonical: bytes,
        overlay: overlay.pdf,
        pageNumbers: [1],
        ...(stripHeightPt === undefined ? {} : { stripHeight: stripHeightPt }),
      },
      signal,
    )
    .catch(refused);
  return { pdf, pageCount: frames.length };
}

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** `plan.pdf` becomes `plan (reviewed).pdf`. */
function reviewedName(filename: string): string {
  const stem = filename.replace(/\.pdf$/i, '');
  const suffix = ' (reviewed).pdf';
  return `${stem.slice(0, MAX_FILENAME - suffix.length)}${suffix}`;
}

async function make(
  deps: DocumentRenderDependencies,
  input: Input,
  signal: AbortSignal,
): Promise<Made> {
  const { source } = input;
  let document: { pdf: Uint8Array; pageCount: number };
  let filename: string;
  if (source === null) {
    const bundle = compose(input, input.data);
    document = await render(deps, input, bundle, signal);
    filename = `${bundle.title}.pdf`;
  } else {
    document = await drawOn(deps, input, source, signal);
    filename = reviewedName(source.filename);
  }
  // Each attempt writes an object of its own: a late run never overwrites a filed document
  // (RULINGS §31).
  const storageKey = storedKeyFor({ ...input, protectedFor: input.requestedOrgId }, randomUUID());
  await deps.storage.put({ key: storageKey, contentType: PDF, body: document.pdf, signal });
  return {
    storageKey,
    sizeBytes: document.pdf.length,
    sha256: sha256Of(document.pdf),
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
