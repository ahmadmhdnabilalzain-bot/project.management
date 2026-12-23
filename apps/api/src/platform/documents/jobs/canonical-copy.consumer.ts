import { createHash, randomUUID } from 'node:crypto';
import { documentCanonicalCopyRequestedV1, type CanonicalCopyFailureCode } from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import { storedKeyFor } from '../../../modules/attachments/attachment.storage.js';
import { grtAttachments } from '../../database/schema/attachments.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import { EffectFailure } from '../../events/consumers/effect-failure.js';
import { createTableJobStore } from '../../events/consumers/leased-job-store.js';
import {
  defineOutsideEffectConsumer,
  type OutsideEffectConsumerDefinition,
} from '../../events/consumers/outside-effect.js';
import type { ConsumedEvent } from '../../events/consumers/handler.js';
import { markSystemWriter } from '../../grants/system-writer.js';
import { type ObjectStorage, ObjectTooLargeError } from '../../storage/index.js';
import { OverlayError, type OverlayErrorCode } from '../overlay/errors.js';
import type { OverlayCompositor } from '../overlay/sandbox.js';
import { grtDocumentJobs } from './document-job.schema.js';

export const CANONICAL_COPY_CONSUMER = 'documents.canonical-copy';

/** One compose run is bounded at 30 s twice over; the rest is reading and writing the file. */
const TIMEOUT_MS = 150_000;
const LEASE_MS = 180_000;
/** Refusals that another try may not meet: the file is not the reason. */
const RETRYABLE: ReadonlySet<OverlayErrorCode> = new Set(['INTERRUPTED', 'FAILED']);
const PDF = 'application/pdf';

/** What the job itself ends a file with, beside the compositor's refusals. */
export const SOURCE_FAILURES = [
  'SOURCE_GONE',
  'SOURCE_TOO_LARGE',
  'SOURCE_CHANGED',
] as const satisfies readonly CanonicalCopyFailureCode[];

const sourceFailure = (code: (typeof SOURCE_FAILURES)[number], cause?: unknown): EffectFailure =>
  new EffectFailure(code, { retryable: false, cause });

export interface CanonicalCopyDependencies {
  readonly compositor: Pick<OverlayCompositor, 'canonicalize'>;
  readonly storage: Pick<ObjectStorage, 'readBytes' | 'put'>;
  /** The largest upload that is read into memory. */
  readonly maxSourceBytes: number;
}

interface Source {
  readonly jobId: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly recordType: string;
  readonly storageKey: string;
  readonly sha256: string;
}

interface Copy {
  readonly storageKey: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly hiddenLayers: number;
  readonly omittedMarks: number;
  readonly pageCount: number;
}

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** The job and the upload it names, as long as the upload is still a scanned file. */
async function readJob(tx: TenantTransaction, jobId: string, { holdSource = false } = {}) {
  const query = tx
    .select({ job: grtDocumentJobs, file: grtAttachments })
    .from(grtDocumentJobs)
    .innerJoin(grtAttachments, eq(grtAttachments.id, grtDocumentJobs.attachmentId))
    .where(and(eq(grtDocumentJobs.id, jobId), eq(grtAttachments.status, 'clean')));
  const [found] = await (holdSource ? query.for('share', { of: grtAttachments }) : query);
  if (found === undefined) {
    throw sourceFailure('SOURCE_GONE');
  }
  return found;
}

async function readSource(
  deps: CanonicalCopyDependencies,
  source: Source,
  signal: AbortSignal,
): Promise<Uint8Array> {
  let bytes: Uint8Array;
  try {
    bytes = await deps.storage.readBytes(source.storageKey, deps.maxSourceBytes, signal);
  } catch (error) {
    if (error instanceof ObjectTooLargeError) {
      throw sourceFailure('SOURCE_TOO_LARGE', error);
    }
    throw error;
  }
  if (sha256Of(bytes) !== source.sha256) {
    throw sourceFailure('SOURCE_CHANGED');
  }
  return bytes;
}

async function makeCopy(
  deps: CanonicalCopyDependencies,
  source: Source,
  signal: AbortSignal,
): Promise<Copy> {
  const bytes = await readSource(deps, source, signal);
  const made = await deps.compositor.canonicalize(bytes, signal).catch((error: unknown) => {
    if (error instanceof OverlayError) {
      throw new EffectFailure(error.code, { retryable: RETRYABLE.has(error.code), cause: error });
    }
    throw error;
  });
  // Each attempt writes an object of its own. A sweep may already have judged the object of a
  // failed attempt an orphan, and must not be able to delete the one a later attempt records.
  const storageKey = storedKeyFor({ ...source, protectedFor: source.recordType }, randomUUID());
  await deps.storage.put({ key: storageKey, contentType: PDF, body: made.canonical, signal });
  return {
    storageKey,
    sizeBytes: made.canonical.length,
    sha256: sha256Of(made.canonical),
    hiddenLayers: made.hiddenLayers,
    omittedMarks: made.omittedMarks,
    pageCount: made.pageCount,
  };
}

/** Files the copy beside its source and notes it on the job, in the job's last transaction. */
async function fileCopy(tx: TenantTransaction, jobId: string, copy: Copy): Promise<void> {
  // Held until commit, so a removal of the source comes either before the copy or after it.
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
    originalFilename: file.originalFilename,
    declaredContentType: PDF,
    sizeBytes: copy.sizeBytes,
    sha256: copy.sha256,
    storageKey: copy.storageKey,
  });
  await tx
    .update(grtDocumentJobs)
    .set({
      resultAttachmentId: jobId,
      resultSha256: copy.sha256,
      hiddenLayers: copy.hiddenLayers,
      omittedMarks: copy.omittedMarks,
      pageCount: copy.pageCount,
    })
    .where(eq(grtDocumentJobs.id, jobId));
}

const payloadOf = (event: ConsumedEvent) =>
  documentCanonicalCopyRequestedV1.payload.parse(event.payload);

/** Makes the canonical copy of a scanned upload, acting as the company that added it. */
export function canonicalCopyConsumer(
  deps: CanonicalCopyDependencies,
): OutsideEffectConsumerDefinition {
  return defineOutsideEffectConsumer<Source, Copy>({
    name: CANONICAL_COPY_CONSUMER,
    module: 'document-control',
    subscribes: [documentCanonicalCopyRequestedV1.type],
    projectBound: [documentCanonicalCopyRequestedV1.type],
    ordering: 'none',
    runAs: { systemCapability: 'documents.canonical-copy' },
    // One at a time: a run may take 768 MiB twice in turn.
    concurrency: 1,
    actingAs: (event) => ({ partyOrgId: payloadOf(event).org_id }),
    jobs: createTableJobStore(grtDocumentJobs),
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    jobId: (event) => payloadOf(event).job_id,
    prepare: async ({ tx, jobId }) => {
      const { job, file } = await readJob(tx, jobId);
      return {
        jobId,
        tenantId: job.tenantId,
        projectId: job.projectId,
        recordType: job.recordType,
        storageKey: file.storageKey,
        sha256: job.sourceSha256,
      };
    },
    effect: ({ input, signal }) => makeCopy(deps, input, signal),
    record: ({ tx, jobId, result }) => fileCopy(tx, jobId, result),
  });
}
