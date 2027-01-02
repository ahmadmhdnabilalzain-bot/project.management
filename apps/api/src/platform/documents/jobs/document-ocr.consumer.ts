import { documentOcrRequestedV1 } from '@pm/contracts';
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
import type { Turns } from '../../process/turns.js';
import type { ObjectStorage } from '../../storage/index.js';
import { type PageRecognizer, RecogniseError, type RecogniseErrorCode } from '../ocr/index.js';
import { piecesOf } from '../text/index.js';
import { readSource, sourceFailure } from './job-source.js';
import { grtOcrJobs } from './ocr-job.schema.js';
import { grtDocumentPages } from './text-job.schema.js';

export const DOCUMENT_OCR_CONSUMER = 'documents.ocr';

/** A batch of five pages, each bounded at 90 s, and the turns it waits for. */
const TIMEOUT_MS = 600_000;
const LEASE_MS = 660_000;
/**
 * Parts of a page that were read from its picture are numbered from here, after the parts of the
 * text the file itself holds (a stamp or a page number), which has at most this many.
 */
export const RECOGNISED_FIRST_PART = 101;
/** A page that passes a limit is left out; the rest of the batch is still read. */
const PAGE_ONLY: ReadonlySet<RecogniseErrorCode> = new Set(['TIME_LIMIT', 'MEMORY_LIMIT']);
const RETRYABLE: ReadonlySet<RecogniseErrorCode> = new Set(['INTERRUPTED', 'FAILED']);

export interface DocumentOcrDependencies {
  readonly recognise: PageRecognizer;
  /** Shared with everything else that reads uploads: one page takes one turn. */
  readonly turns: Turns;
  readonly storage: Pick<ObjectStorage, 'readBytes'>;
  readonly maxSourceBytes: number;
}

interface Source {
  readonly storageKey: string;
  readonly sha256: string;
  readonly pages: readonly number[];
}

interface Recognised {
  readonly pages: readonly { readonly pageNo: number; readonly text: string }[];
  readonly unread: number[];
}

/** The job and its file, as long as the file is still a scanned one. */
async function readJob(tx: TenantTransaction, jobId: string, { holdFile = false } = {}) {
  const query = tx
    .select({ job: grtOcrJobs, file: grtAttachments })
    .from(grtOcrJobs)
    .innerJoin(grtAttachments, eq(grtAttachments.id, grtOcrJobs.attachmentId))
    .where(and(eq(grtOcrJobs.id, jobId), eq(grtAttachments.status, 'clean')));
  const [found] = await (holdFile ? query.for('share', { of: grtAttachments }) : query);
  if (found === undefined) throw sourceFailure('SOURCE_GONE');
  return found;
}

async function read(
  deps: DocumentOcrDependencies,
  source: Source,
  signal: AbortSignal,
): Promise<Recognised> {
  const bytes = await readSource(deps, source, signal);
  const pages: { pageNo: number; text: string }[] = [];
  const unread: number[] = [];
  for (const pageNo of source.pages) {
    try {
      const text = await deps.turns(() => deps.recognise(bytes, pageNo, signal));
      if (text !== '') pages.push({ pageNo, text });
    } catch (error) {
      if (!(error instanceof RecogniseError)) throw error;
      if (!PAGE_ONLY.has(error.code)) {
        throw new EffectFailure(error.code, {
          retryable: RETRYABLE.has(error.code),
          cause: error,
        });
      }
      unread.push(pageNo);
    }
  }
  return { pages, unread };
}

async function filePages(tx: TenantTransaction, jobId: string, result: Recognised): Promise<void> {
  // Held until commit, so a removal of the file comes either before the pages or after them.
  const { job } = await readJob(tx, jobId, { holdFile: true });
  const { tenantId, projectId, recordType, recordId, attachmentId, requestedOrgId } = job;
  const parent = { tenantId, projectId, recordType, recordId, attachmentId, requestedOrgId };
  const rows = result.pages.flatMap(({ pageNo, text }) =>
    piecesOf(text).map((body, index) => ({
      ...parent,
      pageNo,
      partNo: RECOGNISED_FIRST_PART + index,
      body,
    })),
  );
  if (rows.length > 0) await tx.insert(grtDocumentPages).values(rows);
  await tx.update(grtOcrJobs).set({ unreadPages: result.unread }).where(eq(grtOcrJobs.id, jobId));
}

const payloadOf = (event: ConsumedEvent) => documentOcrRequestedV1.payload.parse(event.payload);

/** Reads scanned pages of a clean file for search, acting as the company whose file it is. */
export function documentOcrConsumer(
  deps: DocumentOcrDependencies,
): OutsideEffectConsumerDefinition {
  return defineOutsideEffectConsumer<Source, Recognised>({
    name: DOCUMENT_OCR_CONSUMER,
    module: 'document-control',
    subscribes: [documentOcrRequestedV1.type],
    projectBound: [documentOcrRequestedV1.type],
    ordering: 'none',
    runAs: { systemCapability: 'documents.ocr' },
    concurrency: 1,
    actingAs: (event) => ({ partyOrgId: payloadOf(event).org_id }),
    jobs: createTableJobStore(grtOcrJobs),
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    jobId: (event) => payloadOf(event).job_id,
    prepare: async ({ tx, jobId }) => {
      const { job, file } = await readJob(tx, jobId);
      return { storageKey: file.storageKey, sha256: job.sourceSha256, pages: job.pages };
    },
    effect: ({ input, signal }) => read(deps, input, signal),
    record: ({ tx, jobId, result }) => filePages(tx, jobId, result),
  });
}
