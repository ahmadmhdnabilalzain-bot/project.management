import { randomUUID } from 'node:crypto';
import { documentRenderRequestedV1 } from '@pm/contracts';
import type { DocumentLocale, DocumentTemplate, DocumentTheme } from '@pm/doc-templates';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { currentTenantId } from '../../database/schema/current-tenant.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { Outbox } from '../../events/outbox.js';
import { grtDocumentRenderJobs, grtDocumentRenderSnapshots } from './document-render.schema.js';

/** A document that follows from something that happened to a grant-protected record. */
export interface DocumentRenderRequest {
  readonly projectId: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly template: DocumentTemplate;
  /** What it follows from. Asking twice for one cause gives one job. */
  readonly causeId: string;
  readonly causeStepId: string;
  /** The file of the record the document is drawn on; one job for each. */
  readonly sourceAttachmentId?: string;
  /** The company that acts, which the transaction is scoped to. */
  readonly orgId: string;
  readonly userId: string;
  readonly locale: DocumentLocale;
  /**
   * The snapshot. The worker gives it to the template: data the template refuses fails the
   * document, never the act it follows from.
   */
  readonly theme: DocumentTheme;
  readonly data: unknown;
  /**
   * Pictures the data holds, by their field: `seal`, or `stamp.image` for one inside a field.
   * Kept in the snapshot as base64.
   */
  readonly images?: Readonly<Record<string, Uint8Array>>;
}

/** The object with the value under the dotted path, without changing the one given. */
function withField(data: unknown, path: string, value: unknown): Record<string, unknown> {
  const [field = '', ...inner] = path.split('.');
  const record = data as Record<string, unknown>;
  return {
    ...record,
    [field]: inner.length === 0 ? value : withField(record[field], inner.join('.'), value),
  };
}

/** The data with its pictures back in place, as the template takes them. */
export function withImages(data: unknown, images: Readonly<Record<string, string>>): unknown {
  return Object.entries(images).reduce(
    (held, [path, text]) => withField(held, path, new Uint8Array(Buffer.from(text, 'base64'))),
    data,
  );
}

/**
 * Asks for a document in the caller's transaction: the job, its snapshot and its event exist if
 * and only if that transaction commits (docs/design/document-jobs.md §2.2).
 */
export async function requestDocumentRender(
  tx: TenantTransaction,
  outbox: Outbox,
  request: DocumentRenderRequest,
): Promise<{ readonly jobId: string; readonly created: boolean }> {
  const { projectId, recordType, recordId, template, causeId, orgId, locale, theme, data } =
    request;
  const images = Object.fromEntries(
    Object.entries(request.images ?? {}).map(([name, bytes]) => [
      name,
      Buffer.from(bytes).toString('base64'),
    ]),
  );
  const jobId = randomUUID();
  const inserted = await tx
    .insert(grtDocumentRenderJobs)
    .values({
      id: jobId,
      tenantId: sql`${currentTenantId}`,
      projectId,
      recordType,
      recordId,
      template: template.manifest.id,
      templateVersion: template.manifest.version,
      causeId,
      causeStepId: request.causeStepId,
      sourceAttachmentId: request.sourceAttachmentId ?? null,
      requestedOrgId: orgId,
      requestedBy: request.userId,
      locale,
    })
    .onConflictDoNothing({
      target: [
        grtDocumentRenderJobs.tenantId,
        grtDocumentRenderJobs.template,
        grtDocumentRenderJobs.recordId,
        grtDocumentRenderJobs.causeId,
        grtDocumentRenderJobs.sourceAttachmentId,
      ],
    })
    .returning({ id: grtDocumentRenderJobs.id });
  if (inserted.length === 0) {
    const [existing] = await tx
      .select({ id: grtDocumentRenderJobs.id })
      .from(grtDocumentRenderJobs)
      .where(
        and(
          eq(grtDocumentRenderJobs.template, template.manifest.id),
          eq(grtDocumentRenderJobs.recordId, recordId),
          eq(grtDocumentRenderJobs.causeId, causeId),
          request.sourceAttachmentId === undefined
            ? isNull(grtDocumentRenderJobs.sourceAttachmentId)
            : eq(grtDocumentRenderJobs.sourceAttachmentId, request.sourceAttachmentId),
        ),
      );
    if (existing === undefined) {
      throw new Error(`The render job of cause ${causeId} is not visible.`);
    }
    return { jobId: existing.id, created: false };
  }
  await tx.insert(grtDocumentRenderSnapshots).values({
    jobId,
    tenantId: sql`${currentTenantId}`,
    projectId,
    recordType,
    recordId,
    content: { theme, data, images },
  });
  await outbox.emit(tx, documentRenderRequestedV1, {
    aggregateId: jobId,
    aggregateVersion: 1,
    projectId,
    actor: { type: 'organisation', id: orgId },
    payload: { job_id: jobId, org_id: orgId },
  });
  return { jobId, created: true };
}
