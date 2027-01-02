import type { CommentAnchor, DeviationFlag, MarkupDocument, MarkupState } from '@pm/contracts';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  grtAttachments,
  locationNodes,
  markupAnnotations,
  markupDrafts,
  markupLayers,
  organisations,
  reviewCommentDrafts,
  reviewComments,
  submittalFiles,
  submittalReviewSteps,
  submittalRevisions,
  submittals,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SubmittalState } from '../submittals/domain/submittal-state.js';

export interface MarkedRevision {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly submittalId: string;
  readonly ownerOrgId: string;
  readonly state: SubmittalState;
  readonly disciplineCode: string | null;
  readonly locationPath: string | null;
  readonly contributorIds: readonly string[];
}

/** A layer as stored, sealed or still a draft. */
export interface StoredLayer {
  readonly layerId: string;
  readonly state: MarkupState;
  readonly stepId: string;
  readonly stepKey: string;
  readonly stageIndex: number;
  readonly authorUserId: string;
  readonly organisationId: string;
  readonly organisationName: string;
  readonly colourToken: string | null;
  readonly rowVersion: number | null;
  readonly savedAt: Date;
  readonly document: MarkupDocument;
}

export interface StoredComment {
  readonly commentId: string;
  readonly state: MarkupState;
  readonly stepId: string;
  readonly stepKey: string;
  readonly stageIndex: number;
  readonly authorUserId: string;
  readonly organisationId: string;
  readonly organisationName: string;
  readonly body: string;
  readonly lang: string;
  readonly anchor: CommentAnchor | null;
  readonly requiresAction: boolean | null;
  readonly deviation: DeviationFlag | null;
  readonly rowVersion: number | null;
  readonly createdAt: Date;
}

export type DraftLayerRow = typeof markupDrafts.$inferSelect;
export type DraftCommentRow = typeof reviewCommentDrafts.$inferSelect;

export const anchorOf = (row: {
  readonly anchorAttachmentId: string | null;
  readonly anchorPage: number | null;
  readonly anchorX: number | null;
  readonly anchorY: number | null;
}): CommentAnchor | null =>
  row.anchorAttachmentId === null ||
  row.anchorPage === null ||
  row.anchorX === null ||
  row.anchorY === null
    ? null
    : { fileId: row.anchorAttachmentId, page: row.anchorPage, x: row.anchorX, y: row.anchorY };

const deviationOf = ({
  deviationSeverity: severity,
  specSectionRef,
}: Pick<DraftCommentRow, 'deviationSeverity' | 'specSectionRef'>): DeviationFlag | null =>
  severity === null ? null : { severity, ...(specSectionRef === null ? {} : { specSectionRef }) };

export const deviationColumns = (deviation: DeviationFlag | null) => ({
  isDeviation: deviation !== null,
  deviationSeverity: deviation?.severity ?? null,
  specSectionRef: deviation?.specSectionRef ?? null,
});

export const anchorColumns = (anchor: CommentAnchor | null) => ({
  anchorAttachmentId: anchor?.fileId ?? null,
  anchorPage: anchor?.page ?? null,
  anchorX: anchor?.x ?? null,
  anchorY: anchor?.y ?? null,
});

const stepOfRow = (stepColumn: AnyPgColumn) => eq(submittalReviewSteps.workflowStepId, stepColumn);

/** Reads and writes of markup and comments. Every call runs inside `withScope`. */
export class MarkupRepository {
  /** The revision by its number; row security hides one the company holds no grant on. */
  async revision(
    tx: TenantTransaction,
    projectId: string,
    submittalId: string,
    revisionNo: number,
  ): Promise<MarkedRevision | undefined> {
    const [row] = await tx
      .select({
        id: submittalRevisions.id,
        tenantId: submittalRevisions.tenantId,
        projectId: submittalRevisions.projectId,
        submittalId: submittalRevisions.submittalId,
        ownerOrgId: submittalRevisions.ownerOrgId,
        state: submittalRevisions.state,
        disciplineCode: submittalRevisions.disciplineCode,
        locationPath: locationNodes.path,
        contributorIds: submittalRevisions.contributorIds,
      })
      .from(submittalRevisions)
      .innerJoin(submittals, eq(submittals.id, submittalRevisions.submittalId))
      .leftJoin(locationNodes, eq(locationNodes.id, submittalRevisions.locationNodeId))
      .where(
        and(
          eq(submittalRevisions.projectId, projectId),
          eq(submittalRevisions.submittalId, submittalId),
          eq(submittalRevisions.revisionNo, revisionNo),
          ne(submittalRevisions.state, 'discarded'),
          sql`${submittals.deletedAt} is null`,
        ),
      );
    return row === undefined ? undefined : { ...row, state: row.state as SubmittalState };
  }

  /** Whether this is a file of the revision that was not deleted. */
  async isFile(tx: TenantTransaction, revisionId: string, attachmentId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: submittalFiles.id })
      .from(submittalFiles)
      .innerJoin(grtAttachments, eq(grtAttachments.id, submittalFiles.attachmentId))
      .where(
        and(
          eq(submittalFiles.submittalRevisionId, revisionId),
          eq(submittalFiles.attachmentId, attachmentId),
          ne(grtAttachments.status, 'deleted'),
        ),
      );
    return rows.length > 0;
  }

  /**
   * Holds the submittal against a recall, a withdrawal or a decision until the caller commits.
   * Every write takes it first, the engine's order: the record, then anything of its own.
   */
  async holdRecord(tx: TenantTransaction, submittalId: string): Promise<void> {
    await tx
      .select({ id: submittals.id })
      .from(submittals)
      .where(eq(submittals.id, submittalId))
      .for('share');
  }

  /**
   * Holds the step against its decision until the caller commits. False when it has been decided:
   * the decision wrote this row, so the lock waited for it.
   */
  async holdStep(tx: TenantTransaction, stepId: string): Promise<boolean> {
    const [row] = await tx
      .select({ sealedAt: submittalReviewSteps.sealedAt })
      .from(submittalReviewSteps)
      .where(eq(submittalReviewSteps.workflowStepId, stepId))
      .for('share');
    return row?.sealedAt === null;
  }

  async draftLayer(
    tx: TenantTransaction,
    at: { readonly attachmentId: string; readonly userId: string; readonly stepId: string },
  ): Promise<DraftLayerRow | undefined> {
    const [row] = await tx
      .select()
      .from(markupDrafts)
      .where(
        and(
          eq(markupDrafts.attachmentId, at.attachmentId),
          eq(markupDrafts.authorUserId, at.userId),
          eq(markupDrafts.workflowStepId, at.stepId),
        ),
      )
      .for('update');
    return row;
  }

  /** False when the same person saved a first layer at the same moment. */
  async insertDraftLayer(
    tx: TenantTransaction,
    row: typeof markupDrafts.$inferInsert,
  ): Promise<boolean> {
    const rows = await tx
      .insert(markupDrafts)
      .values(row)
      .onConflictDoNothing()
      .returning({ id: markupDrafts.id });
    return rows.length > 0;
  }

  async updateDraftLayer(
    tx: TenantTransaction,
    id: string,
    changes: { document: MarkupDocument; updatedAt: Date },
  ): Promise<void> {
    await tx.update(markupDrafts).set(changes).where(eq(markupDrafts.id, id));
  }

  /** A draft layer of the file, anybody's of the company: row security gives no other. */
  async draftLayerById(
    tx: TenantTransaction,
    attachmentId: string,
    layerId: string,
  ): Promise<DraftLayerRow | undefined> {
    const [row] = await tx
      .select()
      .from(markupDrafts)
      .where(and(eq(markupDrafts.id, layerId), eq(markupDrafts.attachmentId, attachmentId)))
      .for('update');
    return row;
  }

  async deleteDraftLayer(tx: TenantTransaction, id: string): Promise<void> {
    await tx.delete(markupDrafts).where(eq(markupDrafts.id, id));
  }

  /** The sealed layers of a file the caller may see, then its own company's drafts. */
  async layers(tx: TenantTransaction, attachmentId: string): Promise<StoredLayer[]> {
    const drafts = await tx
      .select({
        layer: markupDrafts,
        stepKey: submittalReviewSteps.stepKey,
        stageIndex: submittalReviewSteps.stageIndex,
        organisationName: organisations.legalNameEn,
      })
      .from(markupDrafts)
      .innerJoin(submittalReviewSteps, stepOfRow(markupDrafts.workflowStepId))
      .innerJoin(organisations, eq(organisations.id, markupDrafts.ownerOrgId))
      .where(eq(markupDrafts.attachmentId, attachmentId))
      .orderBy(asc(markupDrafts.updatedAt), asc(markupDrafts.id));
    const sealed = await tx
      .select({
        layer: markupLayers,
        stepKey: submittalReviewSteps.stepKey,
        stageIndex: submittalReviewSteps.stageIndex,
        organisationName: organisations.legalNameEn,
      })
      .from(markupLayers)
      .innerJoin(submittalReviewSteps, stepOfRow(markupLayers.workflowStepId))
      .innerJoin(organisations, eq(organisations.id, markupLayers.authorOrgId))
      .where(eq(markupLayers.attachmentId, attachmentId))
      .orderBy(asc(markupLayers.sealedAt), asc(markupLayers.id));
    const annotations = await this.annotationsOf(
      tx,
      sealed.map(({ layer }) => layer.id),
    );
    return [
      ...sealed.map(({ layer, stepKey, stageIndex, organisationName }) => ({
        layerId: layer.id,
        state: 'sealed' as const,
        stepId: layer.workflowStepId,
        stepKey,
        stageIndex,
        authorUserId: layer.authorUserId,
        organisationId: layer.authorOrgId,
        organisationName,
        colourToken: layer.colourToken,
        rowVersion: null,
        savedAt: layer.sealedAt,
        document: { schema: 1 as const, annotations: annotations.get(layer.id) ?? [] },
      })),
      ...drafts.map(({ layer, stepKey, stageIndex, organisationName }) => ({
        layerId: layer.id,
        state: 'draft' as const,
        stepId: layer.workflowStepId,
        stepKey,
        stageIndex,
        authorUserId: layer.authorUserId,
        organisationId: layer.ownerOrgId,
        organisationName,
        colourToken: null,
        rowVersion: layer.rowVersion,
        savedAt: layer.updatedAt,
        document: layer.document as MarkupDocument,
      })),
    ];
  }

  private async annotationsOf(tx: TenantTransaction, layerIds: readonly string[]) {
    if (layerIds.length === 0) return new Map<string, MarkupDocument['annotations']>();
    const rows = await tx
      .select()
      .from(markupAnnotations)
      .where(inArray(markupAnnotations.layerId, [...layerIds]))
      .orderBy(asc(markupAnnotations.layerId), asc(markupAnnotations.sortOrder));
    return new Map(
      [...Map.groupBy(rows, (row) => row.layerId)].map(([layerId, own]) => [
        layerId,
        own.map(
          (row) =>
            ({
              page: row.pageNo,
              kind: row.kind,
              geometry: row.geometry,
              ...(row.text === null ? {} : { text: row.text }),
            }) as MarkupDocument['annotations'][number],
        ),
      ]),
    );
  }

  /** The comments of a revision the caller may see, or one draft of them; oldest first. */
  async comments(
    tx: TenantTransaction,
    revisionId: string,
    draftId?: string,
  ): Promise<StoredComment[]> {
    const drafts = await tx
      .select({
        comment: reviewCommentDrafts,
        stepKey: submittalReviewSteps.stepKey,
        stageIndex: submittalReviewSteps.stageIndex,
        organisationName: organisations.legalNameEn,
      })
      .from(reviewCommentDrafts)
      .innerJoin(submittalReviewSteps, stepOfRow(reviewCommentDrafts.workflowStepId))
      .innerJoin(organisations, eq(organisations.id, reviewCommentDrafts.ownerOrgId))
      .where(
        and(
          eq(reviewCommentDrafts.submittalRevisionId, revisionId),
          draftId === undefined ? undefined : eq(reviewCommentDrafts.id, draftId),
        ),
      );
    const sealed =
      draftId === undefined
        ? await tx
            .select({
              comment: reviewComments,
              stepKey: submittalReviewSteps.stepKey,
              stageIndex: submittalReviewSteps.stageIndex,
              organisationName: organisations.legalNameEn,
            })
            .from(reviewComments)
            .innerJoin(submittalReviewSteps, stepOfRow(reviewComments.workflowStepId))
            .innerJoin(organisations, eq(organisations.id, reviewComments.authorOrgId))
            .where(eq(reviewComments.submittalRevisionId, revisionId))
        : [];
    return [
      ...sealed.map(({ comment, stepKey, stageIndex, organisationName }) => ({
        ...commentFields(comment),
        state: 'sealed' as const,
        stepKey,
        stageIndex,
        organisationId: comment.authorOrgId,
        organisationName,
        rowVersion: null,
      })),
      ...drafts.map(({ comment, stepKey, stageIndex, organisationName }) => ({
        ...commentFields(comment),
        state: 'draft' as const,
        stepKey,
        stageIndex,
        organisationId: comment.ownerOrgId,
        organisationName,
        rowVersion: comment.rowVersion,
      })),
    ].sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() || a.commentId.localeCompare(b.commentId),
    );
  }

  async draftComment(
    tx: TenantTransaction,
    revisionId: string,
    commentId: string,
  ): Promise<DraftCommentRow | undefined> {
    const [row] = await tx
      .select()
      .from(reviewCommentDrafts)
      .where(
        and(
          eq(reviewCommentDrafts.submittalRevisionId, revisionId),
          eq(reviewCommentDrafts.id, commentId),
        ),
      )
      .for('update');
    return row;
  }

  /** Counts under a lock of the pair, so that two requests at once cannot both pass the cap. */
  async countDraftComments(tx: TenantTransaction, userId: string, stepId: string): Promise<number> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${stepId}:${userId}`}, 0))`,
    );
    const [row] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(reviewCommentDrafts)
      .where(
        and(
          eq(reviewCommentDrafts.authorUserId, userId),
          eq(reviewCommentDrafts.workflowStepId, stepId),
        ),
      );
    return row?.count ?? 0;
  }

  async insertDraftComment(
    tx: TenantTransaction,
    row: typeof reviewCommentDrafts.$inferInsert,
  ): Promise<void> {
    await tx.insert(reviewCommentDrafts).values(row);
  }

  async updateDraftComment(
    tx: TenantTransaction,
    id: string,
    changes: Partial<typeof reviewCommentDrafts.$inferInsert>,
  ): Promise<void> {
    await tx.update(reviewCommentDrafts).set(changes).where(eq(reviewCommentDrafts.id, id));
  }

  async deleteDraftComment(tx: TenantTransaction, id: string): Promise<void> {
    await tx.delete(reviewCommentDrafts).where(eq(reviewCommentDrafts.id, id));
  }
}

const commentFields = (row: DraftCommentRow | typeof reviewComments.$inferSelect) => ({
  commentId: row.id,
  stepId: row.workflowStepId,
  authorUserId: row.authorUserId,
  body: row.body,
  lang: row.lang,
  anchor: anchorOf(row),
  requiresAction: row.requiresAction,
  deviation: deviationOf(row),
  createdAt: row.createdAt,
});
