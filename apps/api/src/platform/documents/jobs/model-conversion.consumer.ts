import { randomUUID } from 'node:crypto';
import { documentModelConversionRequestedV1, type ModelManifest } from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import { grtAttachments } from '../../database/schema/attachments.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import { EffectFailure } from '../../events/consumers/effect-failure.js';
import type { ConsumedEvent } from '../../events/consumers/handler.js';
import { createTableJobStore } from '../../events/consumers/leased-job-store.js';
import {
  defineOutsideEffectConsumer,
  type OutsideEffectConsumerDefinition,
} from '../../events/consumers/outside-effect.js';
import type { ObjectStorage } from '../../storage/index.js';
import { ModelError, type ConvertedModel } from '../model/ifc-converter.js';
import { readSource, sourceFailure } from './job-source.js';
import { grtModelJobs } from './model-job.schema.js';

export const MODEL_CONVERSION_CONSUMER = 'documents.model-conversion';

/** The converter stops itself at ten minutes; the rest is reading and writing the files. */
const TIMEOUT_MS = 12 * 60_000;
const LEASE_MS = 13 * 60_000;
export const GLB_CONTENT_TYPE = 'model/gltf-binary';

export interface ModelConversionDependencies {
  readonly convertModel: (bytes: Uint8Array, signal?: AbortSignal) => Promise<ConvertedModel>;
  readonly storage: Pick<ObjectStorage, 'readBytes' | 'put'>;
  /** The largest upload that is read into memory. */
  readonly maxSourceBytes: number;
}

interface Source {
  readonly tenantId: string;
  readonly projectId: string;
  readonly jobId: string;
  readonly storageKey: string;
  readonly sha256: string;
}

interface Made {
  readonly manifest: ModelManifest;
  readonly partKeys: readonly string[];
}

/**
 * A part's key. It lies with the project's stored files, and its shape is not that of an upload,
 * so neither orphan sweep judges it: only the job row names it.
 */
const partKey = ({ tenantId, projectId, jobId }: Source, attempt: string, part: number) =>
  `t/${tenantId}/${projectId}/stored/model-${jobId}-${attempt}-${String(part)}`;

/** The job and the upload it names, as long as the upload is still a scanned file. */
async function readJob(tx: TenantTransaction, jobId: string, { holdSource = false } = {}) {
  const query = tx
    .select({ job: grtModelJobs, file: grtAttachments })
    .from(grtModelJobs)
    .innerJoin(grtAttachments, eq(grtAttachments.id, grtModelJobs.attachmentId))
    .where(and(eq(grtModelJobs.id, jobId), eq(grtAttachments.status, 'clean')));
  const [found] = await (holdSource ? query.for('share', { of: grtAttachments }) : query);
  if (found === undefined) {
    throw sourceFailure('SOURCE_GONE');
  }
  return found;
}

async function makeParts(
  deps: ModelConversionDependencies,
  source: Source,
  signal: AbortSignal,
): Promise<Made> {
  const bytes = await readSource(deps, source, signal);
  const made = await deps.convertModel(bytes, signal).catch((error: unknown) => {
    if (error instanceof ModelError) {
      // Only these may end differently another time: the file is not the reason.
      const retryable = error.code === 'INTERRUPTED' || error.code === 'FAILED';
      throw new EffectFailure(error.code, { retryable, cause: error });
    }
    throw error;
  });
  // Each attempt writes objects of its own, so one cannot change what another recorded.
  const attempt = randomUUID();
  const partKeys: string[] = [];
  for (const [index, body] of made.parts.entries()) {
    const key = partKey(source, attempt, index);
    await deps.storage.put({ key, contentType: GLB_CONTENT_TYPE, body, signal });
    partKeys.push(key);
  }
  return { manifest: made.manifest, partKeys };
}

/** Notes the parts on the job, in the job's last transaction. */
async function recordParts(tx: TenantTransaction, jobId: string, made: Made): Promise<void> {
  // Held until commit, so a removal of the source comes either before this or after it.
  await readJob(tx, jobId, { holdSource: true });
  await tx
    .update(grtModelJobs)
    .set({ manifest: made.manifest, partKeys: made.partKeys })
    .where(eq(grtModelJobs.id, jobId));
}

const payloadOf = (event: ConsumedEvent) =>
  documentModelConversionRequestedV1.payload.parse(event.payload);

/** Makes the parts of a scanned IFC file, acting as the company that added it. */
export function modelConversionConsumer(
  deps: ModelConversionDependencies,
): OutsideEffectConsumerDefinition {
  return defineOutsideEffectConsumer<Source, Made>({
    name: MODEL_CONVERSION_CONSUMER,
    module: 'document-control',
    subscribes: [documentModelConversionRequestedV1.type],
    projectBound: [documentModelConversionRequestedV1.type],
    ordering: 'none',
    runAs: { systemCapability: 'documents.model-conversion' },
    // One at a time: the converter may take gigabytes.
    concurrency: 1,
    actingAs: (event) => ({ partyOrgId: payloadOf(event).org_id }),
    jobs: createTableJobStore(grtModelJobs),
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    jobId: (event) => payloadOf(event).job_id,
    prepare: async ({ tx, jobId }) => {
      const { job, file } = await readJob(tx, jobId);
      return {
        tenantId: job.tenantId,
        projectId: job.projectId,
        jobId,
        storageKey: file.storageKey,
        sha256: job.sourceSha256,
      };
    },
    effect: ({ input, signal }) => makeParts(deps, input, signal),
    record: ({ tx, jobId, result }) => recordParts(tx, jobId, result),
  });
}
