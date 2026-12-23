import { createHash } from 'node:crypto';
import { drawingRevisionSharedV1 } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { OverlayError } from '../../../platform/documents/overlay/errors.js';
import type { OverlayCompositor } from '../../../platform/documents/overlay/sandbox.js';
import type { Size } from '../../../platform/documents/overlay/placement.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import { EffectFailure } from '../../../platform/events/consumers/effect-failure.js';
import { inboxJobStore, markHandled } from '../../../platform/events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../../platform/events/consumers/outside-effect.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { type ObjectStorage, ObjectTooLargeError } from '../../../platform/storage/index.js';
import { findStoredFile } from '../../attachments/record-files.js';
import * as drawings from '../register/drawing.repository.js';
import { DRAWING_REVISION_RECORD_TYPE } from '../register/drawings.schema.js';
import { settleCarried } from './carry.js';
import { recordedSheets, recordSheets } from './sheet-sizes.js';

export const MEASURE_SHEETS_CONSUMER = 'document-control.measure-sheets';

/** Two files, each read and measured in well under a minute. */
const TIMEOUT_MS = 150_000;
const LEASE_MS = 180_000;
/** Refusals that another try may not meet: the file is not the reason. */
const RETRYABLE: ReadonlySet<string> = new Set(['INTERRUPTED', 'FAILED']);
/** A side in points. The format's own page limit is 14,400; anything far beyond is not a sheet. */
const MAX_SIDE = 100_000;

/** Also false for a size that is no number. */
const isSheet = ({ width, height }: Size) =>
  [width, height].every((side) => side >= 1 && side <= MAX_SIDE);

export interface MeasureSheetsDependencies {
  readonly compositor: Pick<OverlayCompositor, 'pageFrames'>;
  readonly storage: Pick<ObjectStorage, 'readBytes'>;
  readonly maxSourceBytes: number;
  readonly logger: Pick<EventLogger, 'warn'>;
}

interface File {
  readonly revisionId: string;
  readonly storageKey: string;
  readonly sha256: string;
}

interface Measured extends File {
  readonly pages: readonly Size[];
}

/**
 * The files to measure: the shared revision, and the one in use now, whose pins the next publish
 * carries. A file that is no PDF, or already measured, is left out.
 */
async function unmeasured(
  tx: TenantTransaction,
  drawingId: string,
  revisionId: string,
): Promise<File[]> {
  const writer = await tx.execute(sql`select public.grt_caller_may_write() as may`);
  // A company that is no longer active writes nothing: there is nothing to try again.
  if (writer.rows[0]?.['may'] !== true) return [];
  const found = await drawings.findDrawing(tx, drawingId);
  const wanted = new Set([revisionId, found?.drawing.currentPublishedRevisionId]);
  const files: File[] = [];
  for (const revision of await drawings.listRevisions(tx, drawingId)) {
    const { id, attachmentId, fileSha256 } = revision;
    if (!wanted.has(id) || attachmentId === null || fileSha256 === null) continue;
    if ((await recordedSheets.of(tx, id)).size > 0) continue;
    const file = await findStoredFile(tx, DRAWING_REVISION_RECORD_TYPE, id, attachmentId);
    if (file?.status !== 'clean' || file.contentType !== 'application/pdf') continue;
    files.push({ revisionId: id, storageKey: file.storageKey, sha256: fileSha256 });
  }
  return files;
}

/** `undefined` for a file that can never be measured: its pins ask a person. */
async function measure(
  deps: MeasureSheetsDependencies,
  file: File,
  signal: AbortSignal,
): Promise<Measured | undefined> {
  try {
    const bytes = await deps.storage.readBytes(file.storageKey, deps.maxSourceBytes, signal);
    if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
      deps.logger.warn({ revisionId: file.revisionId }, 'Sheets not measured: the file changed');
      return undefined;
    }
    const pages = await deps.compositor.pageFrames(bytes, signal);
    if (!pages.every(isSheet)) {
      const reason = 'PAGE_SIZE_OUT_OF_BOUNDS';
      deps.logger.warn({ revisionId: file.revisionId, reason }, 'Sheets not measured');
      return undefined;
    }
    return { ...file, pages };
  } catch (error) {
    if (error instanceof OverlayError && RETRYABLE.has(error.code)) {
      throw new EffectFailure(error.code, { retryable: true, cause: error });
    }
    if (error instanceof OverlayError || error instanceof ObjectTooLargeError) {
      const reason = error instanceof OverlayError ? error.code : 'SOURCE_TOO_LARGE';
      deps.logger.warn({ revisionId: file.revisionId, reason }, 'Sheets not measured');
      return undefined;
    }
    throw error;
  }
}

/**
 * Measures the sheets of a shared revision, in the compositor's sandbox, and settles the pins that
 * waited for those sizes. It acts as the originating company, which holds every revision of its
 * drawing.
 */
export function measureSheetsConsumer(deps: MeasureSheetsDependencies): ConsumerDefinition {
  const payloadOf = (payload: unknown) => drawingRevisionSharedV1.payload.parse(payload);
  return defineOutsideEffectConsumer<readonly File[], readonly Measured[]>({
    name: MEASURE_SHEETS_CONSUMER,
    module: 'document-control',
    subscribes: [drawingRevisionSharedV1.type],
    projectBound: [drawingRevisionSharedV1.type],
    ordering: 'none',
    runAs: { systemCapability: MEASURE_SHEETS_CONSUMER },
    concurrency: 1,
    actingAs: (event) => ({ partyOrgId: payloadOf(event.payload).org_id }),
    jobs: inboxJobStore(MEASURE_SHEETS_CONSUMER),
    jobId: (event) => event.envelope.eventId,
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    prepare: ({ tx, event }) => {
      const { drawing_id: drawingId, revision_id: revisionId } = payloadOf(event.payload);
      return unmeasured(tx, drawingId, revisionId);
    },
    effect: async ({ input, signal }) => {
      const measured: Measured[] = [];
      for (const file of input) {
        const one = await measure(deps, file, signal);
        if (one !== undefined) measured.push(one);
      }
      return measured;
    },
    record: async ({ tx, event, result }) => {
      const { tenantId, projectId } = event.envelope;
      if (projectId === null) throw new Error('A project-bound event always names its project.');
      const { drawing_id: drawingId } = payloadOf(event.payload);
      if (result.length > 0) {
        // Shared with every publish (which locks the row): a carry and these sizes cannot miss
        // each other.
        await drawings.holdDrawing(tx, drawingId);
        await recordSheets(
          tx,
          result.flatMap(({ revisionId, sha256, pages }) =>
            pages.slice(0, 2000).map(({ width, height }, index) => ({
              tenantId,
              projectId,
              revisionId,
              fileSha256: sha256,
              pageNo: index + 1,
              width,
              height,
            })),
          ),
        );
        await settleCarried(tx, recordedSheets, drawingId);
      }
      await markHandled(tx, MEASURE_SHEETS_CONSUMER, event.envelope);
    },
  });
}
