/**
 * The one file of a hand-over on paper (docs/design/send-to-subcontractor.md §10): the sheet of its
 * transmittal, then the documents handed over, joined in that order. It is a render job with no
 * template: the job waits for the sheet, reads every file again and checks it against its hash.
 */
import { createHash } from 'node:crypto';
import { SEND_FILES_MAX, type PackFailure } from '@pm/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { grtAttachments } from '../../database/schema/attachments.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import { EffectFailure } from '../../events/consumers/effect-failure.js';
import type { ObjectStorage } from '../../storage/index.js';
import { OverlayError } from '../overlay/errors.js';
import { JoinRefusal, PASSING_CODES, joinPdfs, type PdfPart } from '../overlay/join.js';
import { DEFAULT_OVERLAY_LIMITS } from '../overlay/sandbox.js';
import { grtDocumentRenderJobs } from './document-render.schema.js';

export const SEND_PACK = { manifest: { id: 'send-pack', version: 1 } } as const;

/** The template of the sheet a pack starts with. */
const SHEET_TEMPLATE = 'transmittal';

const LIMITS = {
  ...DEFAULT_OVERLAY_LIMITS,
  maxPages: 500,
  /** The parts are held in memory together. */
  maxTotalBytes: 100 * 1024 * 1024,
  /** The sheet and the most files one hand-over takes. */
  maxParts: SEND_FILES_MAX + 1,
  /** Inside the time a render job has, which also covers reading and storing. */
  totalTimeoutMs: 90_000,
};

export const sendPackSchema = z.strictObject({
  /** The transmittal's number, by which the file is named. */
  transmittalRef: z.string().min(1).max(100),
  /** The documents handed over, in the order they are printed. */
  files: z
    .array(z.strictObject({ attachmentId: z.uuid(), sha256: z.string().regex(/^[0-9a-f]{64}$/) }))
    .min(1)
    .max(SEND_FILES_MAX),
});

export type SendPackData = z.infer<typeof sendPackSchema>;

interface PackFile {
  readonly storageKey: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly filename: string;
}

export interface PackSource {
  readonly filename: string;
  /** The sheet first. */
  readonly files: readonly PackFile[];
}

/** What a reader is told of a pack the worker gave up; the job keeps the exact code. */
export const packFailureOf = (failureCode: string | null): PackFailure =>
  ['TOO_MANY_PAGES', 'TOO_LARGE', 'TOO_MANY_FILES'].includes(failureCode ?? '')
    ? 'too_large'
    : 'not_made';

const refuse = (code: string, retryable = false, cause?: unknown): EffectFailure =>
  new EffectFailure(code, { retryable, cause });

/** The made sheet of the transmittal; the job is tried again until the worker has made it. */
async function sheetId(tx: TenantTransaction, recordType: string, recordId: string) {
  const [sheet] = await tx
    .select({ fileId: grtDocumentRenderJobs.resultAttachmentId })
    .from(grtDocumentRenderJobs)
    .where(
      and(
        eq(grtDocumentRenderJobs.recordType, recordType),
        eq(grtDocumentRenderJobs.recordId, recordId),
        eq(grtDocumentRenderJobs.template, SHEET_TEMPLATE),
      ),
    );
  if (!sheet?.fileId) throw refuse('SHEET_NOT_READY', true);
  return sheet.fileId;
}

/** Looks every file of the pack up, as the company that asked. */
export async function preparePack(
  tx: TenantTransaction,
  job: { readonly recordType: string; readonly recordId: string },
  data: unknown,
): Promise<PackSource> {
  const parsed = sendPackSchema.safeParse(data);
  if (!parsed.success) throw refuse('DOCGEN_INPUT_INVALID', false, parsed.error);
  const sheet = await sheetId(tx, job.recordType, job.recordId);
  const wanted = [sheet, ...parsed.data.files.map((file) => file.attachmentId)];
  const rows = await tx
    .select({
      id: grtAttachments.id,
      storageKey: grtAttachments.storageKey,
      sha256: grtAttachments.sha256,
      sizeBytes: grtAttachments.sizeBytes,
      filename: grtAttachments.originalFilename,
    })
    .from(grtAttachments)
    .where(and(inArray(grtAttachments.id, wanted), eq(grtAttachments.status, 'clean')));
  const found = new Map(rows.map((row) => [row.id, row]));
  const handed = new Map(parsed.data.files.map((file) => [file.attachmentId, file.sha256]));
  const files = wanted.map((id): PackFile => {
    const row = found.get(id);
    if (row?.sha256 === undefined || row.sha256 === null) {
      throw refuse('SOURCE_GONE');
    }
    // What the transmittal says was handed over, not what the file has become since.
    if ((handed.get(id) ?? row.sha256) !== row.sha256) throw refuse('SOURCE_CHANGED');
    return { ...row, sha256: row.sha256 };
  });
  if (files.reduce((total, file) => total + file.sizeBytes, 0) > LIMITS.maxTotalBytes) {
    throw refuse('TOO_LARGE');
  }
  return { filename: `${parsed.data.transmittalRef} (pack).pdf`, files };
}

/** Reads the files, checks their bytes and joins them. */
export async function joinPack(
  storage: Pick<ObjectStorage, 'readBytes'>,
  source: PackSource,
  signal: AbortSignal,
): Promise<{ readonly pdf: Uint8Array; readonly pageCount: number }> {
  const parts: PdfPart[] = [];
  for (const file of source.files) {
    const content = await storage.readBytes(file.storageKey, file.sizeBytes, signal);
    if (createHash('sha256').update(content).digest('hex') !== file.sha256) {
      throw refuse('SOURCE_CHANGED');
    }
    parts.push({ name: file.filename, content });
  }
  try {
    return await joinPdfs(parts, { ...LIMITS, signal });
  } catch (error) {
    // A run that was cut off or ran out of time may pass another time; a refused file will not.
    if (error instanceof JoinRefusal) {
      throw refuse(error.code, PASSING_CODES.has(error.code), error);
    }
    if (error instanceof OverlayError) throw refuse(error.code, true, error);
    throw error;
  }
}
