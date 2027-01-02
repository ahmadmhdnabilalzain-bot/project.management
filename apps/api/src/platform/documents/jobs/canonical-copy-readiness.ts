import type { CanonicalCopyFailureCode } from '@pm/contracts';
import { eq, inArray } from 'drizzle-orm';
import { grtAttachments } from '../../database/schema/attachments.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import { grtConversionJobs } from './conversion-job.schema.js';
import { publicCopyFailure } from './copy-failure.js';
import { grtDocumentJobs } from './document-job.schema.js';

export interface MadeCopy {
  /** The upload. */
  readonly attachmentId: string;
  /** What is reviewed, stamped and signed. */
  readonly copyAttachmentId: string;
  /** Of the copy. */
  readonly sha256: string;
  readonly hiddenLayers: number;
  readonly omittedMarks: number;
  /** Null when the copy was made before pages were counted. */
  readonly pageCount: number | null;
}

export interface RefusedCopy {
  readonly attachmentId: string;
  readonly failureCode: CanonicalCopyFailureCode;
}

export type CanonicalCopyReadiness =
  | { readonly answer: 'made'; readonly copies: readonly MadeCopy[] }
  | {
      readonly answer: 'working';
      readonly attachmentIds: readonly string[];
      /** Why the last attempt did not make a copy, for those that had one; a retry may. */
      readonly lastFailures?: readonly RefusedCopy[];
    }
  | { readonly answer: 'refused'; readonly refused: readonly RefusedCopy[] };

type FileAndJob = Awaited<ReturnType<typeof readFiles>>[number];

type Outcome =
  | { readonly kind: 'none' }
  | { readonly kind: 'made'; readonly copy: MadeCopy }
  | {
      readonly kind: 'working';
      readonly attachmentId: string;
      readonly lastFailure?: CanonicalCopyFailureCode;
    }
  | { readonly kind: 'refused'; readonly refusal: RefusedCopy };

/** Upload states that end a file's chance of a copy. */
export const REFUSED_BY_UPLOAD: Partial<Record<string, CanonicalCopyFailureCode>> = {
  infected: 'SOURCE_INFECTED',
  rejected: 'SOURCE_REJECTED',
};

const readFiles = (tx: TenantTransaction, attachmentIds: readonly string[]) =>
  tx
    .select({
      attachmentId: grtAttachments.id,
      origin: grtAttachments.origin,
      contentType: grtAttachments.declaredContentType,
      status: grtAttachments.status,
      job: grtDocumentJobs,
      conversion: grtConversionJobs,
    })
    .from(grtAttachments)
    .leftJoin(grtDocumentJobs, eq(grtDocumentJobs.attachmentId, grtAttachments.id))
    .leftJoin(grtConversionJobs, eq(grtConversionJobs.attachmentId, grtAttachments.id))
    .where(inArray(grtAttachments.id, [...attachmentIds]));

/**
 * The PDF the converter made of a drawing file stands where the copy of an uploaded PDF stands: the
 * server drew it itself. A drawing file nobody asked a PDF of has none.
 */
function drawingOutcome(
  attachmentId: string,
  status: string,
  conversion: NonNullable<FileAndJob['conversion']>,
): Outcome {
  const refusedUpload = REFUSED_BY_UPLOAD[status];
  const failed =
    conversion.status === 'failed'
      ? (DRAWING_REFUSALS[conversion.failureCode ?? ''] ?? 'FAILED')
      : undefined;
  const failureCode = refusedUpload ?? failed;
  if (failureCode !== undefined) {
    return { kind: 'refused', refusal: { attachmentId, failureCode } };
  }
  const { resultAttachmentId, resultSha256, report } = conversion;
  if (status !== 'clean' || resultAttachmentId === null || resultSha256 === null) {
    return { kind: 'working', attachmentId };
  }
  return {
    kind: 'made',
    copy: {
      attachmentId,
      copyAttachmentId: resultAttachmentId,
      sha256: resultSha256,
      hiddenLayers: 0,
      omittedMarks: 0,
      pageCount: report?.pages.length ?? null,
    },
  };
}

/** The converter's reasons in the words a submit answers with. */
const DRAWING_REFUSALS: Partial<Record<string, CanonicalCopyFailureCode>> = {
  SOURCE_UNREADABLE: 'SOURCE_UNREADABLE',
  NOTHING_TO_DRAW: 'SOURCE_UNSUPPORTED_PAGE',
  TOO_LARGE: 'SOURCE_TOO_LARGE',
  TIME_LIMIT: 'TIME_LIMIT',
  SOURCE_GONE: 'SOURCE_GONE',
  SOURCE_TOO_LARGE: 'SOURCE_TOO_LARGE',
  SOURCE_CHANGED: 'SOURCE_CHANGED',
};

function outcomeOf(file: FileAndJob): Outcome {
  const { attachmentId, origin, contentType, status, job, conversion } = file;
  if (origin === 'uploaded' && status !== 'deleted' && conversion !== null) {
    return drawingOutcome(attachmentId, status, conversion);
  }
  if (origin !== 'uploaded' || contentType !== 'application/pdf' || status === 'deleted') {
    return { kind: 'none' };
  }
  const refusedUpload = REFUSED_BY_UPLOAD[status];
  const failed =
    job?.status === 'failed' ? publicCopyFailure(job.failureCode ?? 'FAILED', true) : undefined;
  const failureCode = refusedUpload ?? failed;
  if (failureCode !== undefined) {
    return { kind: 'refused', refusal: { attachmentId, failureCode } };
  }
  if (
    status !== 'clean' ||
    job?.status !== 'succeeded' ||
    job.resultAttachmentId === null ||
    job.resultSha256 === null
  ) {
    const code = job?.failureCode ?? undefined;
    const lastFailure = code === undefined ? undefined : publicCopyFailure(code, false);
    return { kind: 'working', attachmentId, ...(lastFailure !== undefined && { lastFailure }) };
  }
  return {
    kind: 'made',
    copy: {
      attachmentId,
      copyAttachmentId: job.resultAttachmentId,
      sha256: job.resultSha256,
      hiddenLayers: job.hiddenLayers ?? 0,
      omittedMarks: job.omittedMarks ?? 0,
      pageCount: job.pageCount,
    },
  };
}

/** How far the copy of one upload is, from the upload's row and its job. */
export function copyStateOf(file: FileAndJob): {
  readonly state: 'not_needed' | 'pending' | 'ready' | 'refused';
  readonly failureCode: CanonicalCopyFailureCode | null;
} {
  const outcome = outcomeOf(file);
  if (outcome.kind === 'refused') {
    return { state: 'refused', failureCode: outcome.refusal.failureCode };
  }
  const state = ({ none: 'not_needed', working: 'pending', made: 'ready' } as const)[outcome.kind];
  return { state, failureCode: null };
}

/**
 * Whether the canonical copies of some uploads are there, asked in the caller's transaction, which
 * is scoped to the company that owns the files. Ids that are not uploaded PDFs need no copy. An id
 * the company cannot see throws: a submit must never pass over a file it was told about.
 */
export async function canonicalCopyReadiness(
  tx: TenantTransaction,
  attachmentIds: readonly string[],
): Promise<CanonicalCopyReadiness> {
  if (attachmentIds.length === 0) {
    return { answer: 'made', copies: [] };
  }
  const rows = new Map(
    (await readFiles(tx, attachmentIds)).map((row) => [row.attachmentId, row] as const),
  );
  const outcomes = attachmentIds.map((id) => {
    const row = rows.get(id);
    if (row === undefined) {
      throw new Error(`Attachment ${id} is not visible to the company asking for its copy.`);
    }
    return outcomeOf(row);
  });

  const refused = outcomes.flatMap((o) => (o.kind === 'refused' ? [o.refusal] : []));
  if (refused.length > 0) {
    return { answer: 'refused', refused };
  }
  const working = outcomes.flatMap((o) => (o.kind === 'working' ? [o] : []));
  if (working.length > 0) {
    const lastFailures = working.flatMap(({ attachmentId, lastFailure }) =>
      lastFailure === undefined ? [] : [{ attachmentId, failureCode: lastFailure }],
    );
    return {
      answer: 'working',
      attachmentIds: working.map((o) => o.attachmentId),
      ...(lastFailures.length > 0 && { lastFailures }),
    };
  }
  return { answer: 'made', copies: outcomes.flatMap((o) => (o.kind === 'made' ? [o.copy] : [])) };
}
