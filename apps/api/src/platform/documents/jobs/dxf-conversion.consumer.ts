import { randomUUID } from 'node:crypto';
import { documentDrawingConversionRequestedV1 } from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import { storedKeyFor } from '../../../modules/attachments/attachment.storage.js';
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
import { CadError, type CadReport, type ConvertedDrawing } from '../cad/dxf-converter.js';
import { grtConversionJobs } from './conversion-job.schema.js';
import { readSource, sha256Of, sourceFailure } from './job-source.js';

export const DXF_CONVERSION_CONSUMER = 'documents.dxf-conversion';

/** The converter stops itself at two minutes; the rest is reading and writing the files. */
const TIMEOUT_MS = 150_000;
const LEASE_MS = 180_000;
const PDF = 'application/pdf';

export interface DxfConversionDependencies {
  readonly convert: (bytes: Uint8Array, signal?: AbortSignal) => Promise<ConvertedDrawing>;
  readonly storage: Pick<ObjectStorage, 'readBytes' | 'put'>;
  /** The largest upload that is read into memory. */
  readonly maxSourceBytes: number;
}

interface Source {
  readonly tenantId: string;
  readonly projectId: string;
  readonly recordType: string;
  readonly storageKey: string;
  readonly sha256: string;
}

interface Made {
  readonly storageKey: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly report: CadReport;
}

/** The job and the upload it names, as long as the upload is still a scanned file. */
async function readJob(tx: TenantTransaction, jobId: string, { holdSource = false } = {}) {
  const query = tx
    .select({ job: grtConversionJobs, file: grtAttachments })
    .from(grtConversionJobs)
    .innerJoin(grtAttachments, eq(grtAttachments.id, grtConversionJobs.attachmentId))
    .where(and(eq(grtConversionJobs.id, jobId), eq(grtAttachments.status, 'clean')));
  const [found] = await (holdSource ? query.for('share', { of: grtAttachments }) : query);
  if (found === undefined) {
    throw sourceFailure('SOURCE_GONE');
  }
  return found;
}

async function makePdf(
  deps: DxfConversionDependencies,
  source: Source,
  signal: AbortSignal,
): Promise<Made> {
  const bytes = await readSource(deps, source, signal);
  const made = await deps.convert(bytes, signal).catch((error: unknown) => {
    if (error instanceof CadError) {
      // Only these may end differently another time: the file is not the reason.
      const retryable = error.code === 'INTERRUPTED' || error.code === 'FAILED';
      throw new EffectFailure(error.code, { retryable, cause: error });
    }
    throw error;
  });
  // Each attempt writes an object of its own, as in the canonical copy.
  const storageKey = storedKeyFor({ ...source, protectedFor: source.recordType }, randomUUID());
  await deps.storage.put({ key: storageKey, contentType: PDF, body: made.pdf, signal });
  return {
    storageKey,
    sizeBytes: made.pdf.length,
    sha256: sha256Of(made.pdf),
    report: { pages: made.pages, problems: made.problems },
  };
}

const pdfName = (name: string): string => `${name.replace(/\.dxf$/i, '').slice(0, 251)}.pdf`;

/** Files the PDF beside its drawing and notes it on the job, in the job's last transaction. */
async function filePdf(tx: TenantTransaction, jobId: string, made: Made): Promise<void> {
  // Held until commit, so a removal of the source comes either before the PDF or after it.
  const { job, file } = await readJob(tx, jobId, { holdSource: true });
  await markSystemWriter(tx, 'file_generator');
  await tx.insert(grtAttachments).values({
    id: jobId,
    tenantId: job.tenantId,
    projectId: job.projectId,
    recordType: job.recordType,
    recordId: job.recordId,
    uploadedBy: file.uploadedBy,
    uploadedOrgId: job.requestedOrgId,
    origin: 'generated',
    status: 'clean',
    originalFilename: pdfName(file.originalFilename),
    declaredContentType: PDF,
    sizeBytes: made.sizeBytes,
    sha256: made.sha256,
    storageKey: made.storageKey,
  });
  await tx
    .update(grtConversionJobs)
    .set({ resultAttachmentId: jobId, resultSha256: made.sha256, report: made.report })
    .where(eq(grtConversionJobs.id, jobId));
}

const payloadOf = (event: ConsumedEvent) =>
  documentDrawingConversionRequestedV1.payload.parse(event.payload);

/** Makes the PDF of a scanned DXF, acting as the company that added it. */
export function dxfConversionConsumer(
  deps: DxfConversionDependencies,
): OutsideEffectConsumerDefinition {
  return defineOutsideEffectConsumer<Source, Made>({
    name: DXF_CONVERSION_CONSUMER,
    module: 'document-control',
    subscribes: [documentDrawingConversionRequestedV1.type],
    projectBound: [documentDrawingConversionRequestedV1.type],
    ordering: 'none',
    runAs: { systemCapability: 'documents.dxf-conversion' },
    // One at a time: the converter may take most of a gigabyte.
    concurrency: 1,
    actingAs: (event) => ({ partyOrgId: payloadOf(event).org_id }),
    jobs: createTableJobStore(grtConversionJobs),
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    jobId: (event) => payloadOf(event).job_id,
    prepare: async ({ tx, jobId }) => {
      const { job, file } = await readJob(tx, jobId);
      return {
        tenantId: job.tenantId,
        projectId: job.projectId,
        recordType: job.recordType,
        storageKey: file.storageKey,
        sha256: job.sourceSha256,
      };
    },
    effect: ({ input, signal }) => makePdf(deps, input, signal),
    record: ({ tx, jobId, result }) => filePdf(tx, jobId, result),
  });
}
