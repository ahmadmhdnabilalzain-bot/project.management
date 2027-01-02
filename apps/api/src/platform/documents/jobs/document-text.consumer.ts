import { documentTextRequestedV1 } from '@pm/contracts';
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
import type { Outbox } from '../../events/outbox.js';
import type { ObjectStorage } from '../../storage/index.js';
import {
  DEFAULT_TEXT_LIMITS,
  type DocumentText,
  piecesOf,
  TextReadError,
  type TextReader,
  type TextReadErrorCode,
  textSourceTypeOf,
} from '../text/index.js';
import { readSource, sourceFailure } from './job-source.js';
import { requestDocumentOcr } from './request-document-ocr.js';
import { scannedPages } from './scanned-pages.js';
import { grtDocumentPages, grtTextJobs } from './text-job.schema.js';

export const DOCUMENT_TEXT_CONSUMER = 'documents.text';

/** One read is bounded at 60 s; the rest is reading the file and writing the pages. */
const TIMEOUT_MS = 150_000;
const LEASE_MS = 180_000;
/** Refusals that another try may not meet: the file is not the reason. */
const RETRYABLE: ReadonlySet<TextReadErrorCode> = new Set(['INTERRUPTED', 'FAILED']);
/** Rows of one insert: a statement takes 65,535 parameters. */
const ROWS_PER_INSERT = 500;

export interface DocumentTextDependencies {
  readonly reader: TextReader;
  readonly storage: Pick<ObjectStorage, 'readBytes'>;
  /** The largest upload that is read into memory. */
  readonly maxSourceBytes: number;
  /** Whether pages that are pictures are sent to be read (`DOCUMENT_OCR_ENABLED`). */
  readonly recogniseScans: boolean;
  readonly outbox: Outbox;
}

interface Source {
  readonly storageKey: string;
  readonly sha256: string;
  readonly contentType: string;
}

/** The job and its file, as long as the file is still a scanned one. */
async function readJob(tx: TenantTransaction, jobId: string, { holdFile = false } = {}) {
  const query = tx
    .select({ job: grtTextJobs, file: grtAttachments })
    .from(grtTextJobs)
    .innerJoin(grtAttachments, eq(grtAttachments.id, grtTextJobs.attachmentId))
    .where(and(eq(grtTextJobs.id, jobId), eq(grtAttachments.status, 'clean')));
  const [found] = await (holdFile ? query.for('share', { of: grtAttachments }) : query);
  if (found === undefined) throw sourceFailure('SOURCE_GONE');
  return found;
}

async function read(
  deps: DocumentTextDependencies,
  source: Source,
  signal: AbortSignal,
): Promise<DocumentText> {
  const type = textSourceTypeOf(source.contentType);
  if (type === undefined) throw new Error(`No text is read from ${source.contentType}.`);
  const bytes = await readSource(deps, source, signal);
  return deps.reader.read(bytes, { type, signal }).catch((error: unknown) => {
    if (error instanceof TextReadError) {
      throw new EffectFailure(error.code, { retryable: RETRYABLE.has(error.code), cause: error });
    }
    throw error;
  });
}

/** Asks for the pages that are pictures; `true` when some are past the limit of a file. */
async function askForScans(
  deps: DocumentTextDependencies,
  tx: TenantTransaction,
  { job, file }: Awaited<ReturnType<typeof readJob>>,
  text: DocumentText,
): Promise<boolean> {
  if (!deps.recogniseScans || textSourceTypeOf(file.declaredContentType) !== 'pdf') return false;
  const { batches, truncated } = scannedPages(text, DEFAULT_TEXT_LIMITS.maxPages);
  const request = { ...job, orgId: job.requestedOrgId };
  for (const batch of batches) await requestDocumentOcr(tx, deps.outbox, request, batch);
  return truncated;
}

async function filePages(
  deps: DocumentTextDependencies,
  tx: TenantTransaction,
  jobId: string,
  text: DocumentText,
): Promise<void> {
  // Held until commit, so a removal of the file comes either before the pages or after them.
  const found = await readJob(tx, jobId, { holdFile: true });
  const { job } = found;
  const { tenantId, projectId, recordType, recordId, attachmentId, requestedOrgId } = job;
  const parent = { tenantId, projectId, recordType, recordId, attachmentId, requestedOrgId };
  const rows = text.pages.flatMap(({ pageNo, text: page }) =>
    piecesOf(page).map((body, index) => ({ ...parent, pageNo, partNo: index + 1, body })),
  );
  for (let from = 0; from < rows.length; from += ROWS_PER_INSERT) {
    await tx.insert(grtDocumentPages).values(rows.slice(from, from + ROWS_PER_INSERT));
  }
  await tx
    .update(grtTextJobs)
    .set({
      pageCount: text.pageCount,
      truncated: (await askForScans(deps, tx, found, text)) || text.truncated,
    })
    .where(eq(grtTextJobs.id, jobId));
}

const payloadOf = (event: ConsumedEvent) => documentTextRequestedV1.payload.parse(event.payload);

/** Reads the text of a clean file for search, acting as the company whose file it is. */
export function documentTextConsumer(
  deps: DocumentTextDependencies,
): OutsideEffectConsumerDefinition {
  return defineOutsideEffectConsumer<Source, DocumentText>({
    name: DOCUMENT_TEXT_CONSUMER,
    module: 'document-control',
    subscribes: [documentTextRequestedV1.type],
    projectBound: [documentTextRequestedV1.type],
    ordering: 'none',
    runAs: { systemCapability: 'documents.text' },
    concurrency: 1,
    actingAs: (event) => ({ partyOrgId: payloadOf(event).org_id }),
    jobs: createTableJobStore(grtTextJobs),
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    jobId: (event) => payloadOf(event).job_id,
    prepare: async ({ tx, jobId }) => {
      const { job, file } = await readJob(tx, jobId);
      return {
        storageKey: file.storageKey,
        sha256: job.sourceSha256,
        contentType: file.declaredContentType,
      };
    },
    effect: ({ input, signal }) => read(deps, input, signal),
    record: ({ tx, jobId, result }) => filePages(deps, tx, jobId, result),
  });
}
