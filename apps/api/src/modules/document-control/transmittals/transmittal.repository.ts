import { transmittalV2 } from '@pm/doc-templates';
import { packFailureOf, SEND_PACK } from '../../../platform/documents/jobs/send-pack.js';
import { TRANSMITTAL_RECORD_TYPE } from './transmittal.schema.js';
/** Reads of transmittals and the two receipts a recipient writes. Row security decides the rows. */
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import {
  drawingRevisions,
  drawings,
  grtAttachments,
  grtDocumentRenderJobs,
  locationNodes,
  organisations,
  submittalRevisions,
  submittals,
  transmittalItems,
  transmittalRecipients,
  transmittals,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';

export interface TransmittalCriteria {
  readonly id?: string | undefined;
  readonly origin?: string | undefined;
  readonly trigger?: string | undefined;
  readonly submittalId?: string | undefined;
  readonly after?: InstantPosition | undefined;
  readonly limit: number;
}

const selection = {
  id: transmittals.id,
  ref: transmittals.ref,
  purpose: transmittals.purpose,
  state: transmittals.state,
  origin: transmittals.origin,
  trigger: transmittals.trigger,
  issuedAt: transmittals.issuedAt,
  fromOrgId: transmittals.ownerOrgId,
  fromName: organisations.legalNameEn,
  fromNameAr: organisations.legalNameAr,
  submittalId: submittalRevisions.submittalId,
  submittalRef: submittals.ref,
  titleEn: submittalRevisions.titleEn,
  titleAr: submittalRevisions.titleAr,
  revisionNo: submittalRevisions.revisionNo,
  responseRequiredBy: transmittals.responseRequiredBy,
  correctsTransmittalId: transmittals.correctsTransmittalId,
  cursorAt: exactInstant(transmittals.createdAt),
};

export class TransmittalRepository {
  /** Newest first. */
  page(tx: TenantTransaction, projectId: string, criteria: TransmittalCriteria) {
    const { id, origin, trigger, submittalId, after, limit } = criteria;
    return tx
      .select(selection)
      .from(transmittals)
      .innerJoin(organisations, eq(organisations.id, transmittals.ownerOrgId))
      .leftJoin(submittalRevisions, eq(submittalRevisions.id, transmittals.submittalRevisionId))
      .leftJoin(submittals, eq(submittals.id, submittalRevisions.submittalId))
      .where(
        and(
          eq(transmittals.projectId, projectId),
          id === undefined ? undefined : eq(transmittals.id, id),
          origin === undefined ? undefined : eq(transmittals.origin, origin),
          trigger === undefined ? undefined : eq(transmittals.trigger, trigger),
          submittalId === undefined ? undefined : eq(submittalRevisions.submittalId, submittalId),
          after === undefined
            ? undefined
            : or(
                sql`${transmittals.createdAt} < ${after.at}::timestamptz`,
                and(
                  sql`${transmittals.createdAt} = ${after.at}::timestamptz`,
                  lt(transmittals.id, after.id),
                ),
              ),
        ),
      )
      .orderBy(desc(transmittals.createdAt), desc(transmittals.id))
      .limit(limit);
  }

  recipients(tx: TenantTransaction, ids: readonly string[]) {
    return tx
      .select({
        transmittalId: transmittalRecipients.transmittalId,
        organisationId: transmittalRecipients.orgId,
        name: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
        kind: transmittalRecipients.kind,
        deliveredAt: transmittalRecipients.deliveredAt,
        firstViewedAt: transmittalRecipients.firstViewedAt,
        acknowledgedAt: transmittalRecipients.acknowledgedAt,
      })
      .from(transmittalRecipients)
      .innerJoin(organisations, eq(organisations.id, transmittalRecipients.orgId))
      .where(inArray(transmittalRecipients.transmittalId, [...ids]))
      .orderBy(asc(organisations.legalNameEn), asc(transmittalRecipients.id));
  }

  /** Where each listed record belongs, for a reader's discipline and location limits. */
  itemScopes(tx: TenantTransaction, ids: readonly string[]) {
    const discipline = sql<
      string | null
    >`coalesce(${submittalRevisions.disciplineCode}, ${drawings.disciplineCode})`;
    return tx
      .selectDistinct({
        transmittalId: transmittalItems.transmittalId,
        disciplineCode: discipline,
        locationPath: locationNodes.path,
      })
      .from(transmittalItems)
      .leftJoin(submittalRevisions, eq(submittalRevisions.id, transmittalItems.recordId))
      .leftJoin(drawingRevisions, eq(drawingRevisions.id, transmittalItems.recordId))
      .leftJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
      .leftJoin(
        locationNodes,
        sql`${locationNodes.id} =
          coalesce(${submittalRevisions.locationNodeId}, ${drawings.locationNodeId})`,
      )
      .where(inArray(transmittalItems.transmittalId, [...ids]));
  }

  /** The files the worker makes for a transmittal, each null until it is made. */
  async madeFilesOf(tx: TenantTransaction, id: string) {
    const jobs = await tx
      .select({
        template: grtDocumentRenderJobs.template,
        fileId: grtDocumentRenderJobs.resultAttachmentId,
        status: grtDocumentRenderJobs.status,
        failureCode: grtDocumentRenderJobs.failureCode,
      })
      .from(grtDocumentRenderJobs)
      .where(
        and(
          eq(grtDocumentRenderJobs.recordType, TRANSMITTAL_RECORD_TYPE),
          eq(grtDocumentRenderJobs.recordId, id),
        ),
      );
    const jobOf = (template: string) => jobs.find((job) => job.template === template);
    const pack = jobOf(SEND_PACK.manifest.id);
    return {
      sheetAttachmentId: jobOf(transmittalV2.manifest.id)?.fileId ?? null,
      packAttachmentId: pack?.fileId ?? null,
      packFailure: pack?.status === 'failed' ? packFailureOf(pack.failureCode) : null,
    };
  }

  items(tx: TenantTransaction, id: string) {
    return tx
      .select({
        attachmentId: transmittalItems.documentVersionId,
        fileName: grtAttachments.originalFilename,
        revisionRef: transmittalItems.revisionRef,
        fileSha256: transmittalItems.fileSha256,
      })
      .from(transmittalItems)
      .leftJoin(grtAttachments, eq(grtAttachments.id, transmittalItems.documentVersionId))
      .where(eq(transmittalItems.transmittalId, id))
      .orderBy(asc(grtAttachments.originalFilename), asc(transmittalItems.id));
  }

  /** Written once: a second look changes nothing. */
  async markViewed(tx: TenantTransaction, id: string, orgId: string, at: Date): Promise<void> {
    await tx
      .update(transmittalRecipients)
      .set({ firstViewedAt: at })
      .where(and(this.of(id, orgId), isNull(transmittalRecipients.firstViewedAt)));
  }

  /** True when this call wrote it; false when the company had already acknowledged. */
  async acknowledge(
    tx: TenantTransaction,
    id: string,
    orgId: string,
    { userId, at }: { readonly userId: string; readonly at: Date },
  ): Promise<boolean> {
    const { rowCount } = await tx
      .update(transmittalRecipients)
      .set({ acknowledgedAt: at, acknowledgedBy: userId })
      .where(and(this.of(id, orgId), isNull(transmittalRecipients.acknowledgedAt)));
    return (rowCount ?? 0) > 0;
  }

  private of(id: string, orgId: string) {
    return and(eq(transmittalRecipients.transmittalId, id), eq(transmittalRecipients.orgId, orgId));
  }
}

export type TransmittalRow = Awaited<ReturnType<TransmittalRepository['page']>>[number];
export type RecipientRow = Awaited<ReturnType<TransmittalRepository['recipients']>>[number];
export type ItemRow = Awaited<ReturnType<TransmittalRepository['items']>>[number];
