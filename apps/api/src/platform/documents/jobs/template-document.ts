/**
 * A document made from a template of `@pm/doc-templates`: by itself, or drawn on the first sheet of
 * a file of the record.
 */
import { createHash } from 'node:crypto';
import {
  type DocumentLocale,
  type DocumentTemplate,
  type DocumentTheme,
  type RenderBundle,
  reviewSheetV1,
  reviewStampV1,
  TemplateInputError,
  transmittalV2,
} from '@pm/doc-templates';
import { and, eq } from 'drizzle-orm';
import { grtAttachments } from '../../database/schema/attachments.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import { EffectFailure } from '../../events/consumers/effect-failure.js';
import type { ObjectStorage } from '../../storage/index.js';
import { OverlayError, type OverlayErrorCode } from '../overlay/errors.js';
import type { OverlayCompositor } from '../overlay/sandbox.js';
import { DocumentContentError, type DocumentRenderer } from '../renderer/index.js';
import { withImages } from './request-document-render.js';

/** Refusals of the compositor that another try may not meet: the file is not the reason. */
const RETRYABLE: ReadonlySet<OverlayErrorCode> = new Set(['INTERRUPTED', 'FAILED']);
const MAX_FILENAME = 255;

/** The published template versions a job may name. A published version never changes. */
const TEMPLATES: readonly DocumentTemplate[] = [reviewSheetV1, reviewStampV1, transmittalV2];

/** The file a document is drawn on: a clean file of the same record. */
interface Source {
  readonly storageKey: string;
  readonly sha256: string;
  readonly filename: string;
}

export interface TemplateWork {
  readonly template: DocumentTemplate;
  readonly data: unknown;
  readonly theme: DocumentTheme;
  readonly locale: DocumentLocale;
  readonly source: Source | null;
}

export interface TemplateDependencies {
  readonly renderer: Pick<DocumentRenderer, 'render'>;
  readonly storage: Pick<ObjectStorage, 'readBytes'>;
  /** Draws an overlay on a file of the record. */
  readonly compositor: Pick<OverlayCompositor, 'pageFrames' | 'compose'>;
  /** The largest file a document is drawn on: what the compositor may return. */
  readonly maxSourceBytes: number;
}

/** What a render is told apart by. */
interface RenderedFor {
  readonly jobId: string;
  readonly createdAt: Date;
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

export async function templateWork(
  tx: TenantTransaction,
  job: {
    readonly template: string;
    readonly templateVersion: number;
    readonly locale: string;
    readonly sourceAttachmentId: string | null;
  },
  content: {
    readonly data: unknown;
    readonly theme: unknown;
    readonly images?: Record<string, string>;
  },
): Promise<TemplateWork> {
  const template = TEMPLATES.find(
    ({ manifest }) => manifest.id === job.template && manifest.version === job.templateVersion,
  );
  // A worker older than the producer may not have the version yet: keep the job.
  if (template === undefined) {
    throw new EffectFailure('TEMPLATE_UNKNOWN', { retryable: true });
  }
  return {
    template,
    data: withImages(content.data, content.images ?? {}),
    theme: content.theme as DocumentTheme,
    locale: job.locale === 'ar' ? 'ar' : 'en',
    source: await readSource(tx, job.sourceAttachmentId),
  };
}

function compose({ template, theme, locale }: TemplateWork, data: unknown): RenderBundle {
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
  deps: TemplateDependencies,
  input: RenderedFor,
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
  deps: TemplateDependencies,
  input: RenderedFor,
  work: TemplateWork,
  source: Source,
  signal: AbortSignal,
): Promise<{ readonly pdf: Uint8Array; readonly pageCount: number }> {
  const bytes = await deps.storage.readBytes(source.storageKey, deps.maxSourceBytes, signal);
  if (hashOf(bytes) !== source.sha256) {
    throw new EffectFailure('SOURCE_CHANGED', { retryable: false });
  }
  const frames = await deps.compositor.pageFrames(bytes, signal).catch(refused);
  const [sheet] = frames;
  if (sheet === undefined) {
    throw new EffectFailure('SOURCE_UNSUPPORTED_PAGE', { retryable: false });
  }
  const page = { widthPt: sheet.width, heightPt: sheet.height };
  const data = { ...(work.data as Record<string, unknown>), page };
  const bundle = compose(work, data);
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

const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** `plan.pdf` becomes `plan (reviewed).pdf`. */
function reviewedName(filename: string): string {
  const stem = filename.replace(/\.pdf$/i, '');
  const suffix = ' (reviewed).pdf';
  return `${stem.slice(0, MAX_FILENAME - suffix.length)}${suffix}`;
}

export async function templateDocument(
  deps: TemplateDependencies,
  input: RenderedFor,
  work: TemplateWork,
  signal: AbortSignal,
): Promise<{ pdf: Uint8Array; pageCount: number; filename: string }> {
  if (work.source === null) {
    const bundle = compose(work, work.data);
    const made = await render(deps, input, bundle, signal);
    return { pdf: made.pdf, pageCount: made.pageCount, filename: `${bundle.title}.pdf` };
  }
  const drawn = await drawOn(deps, input, work, work.source, signal);
  return { ...drawn, filename: reviewedName(work.source.filename) };
}
