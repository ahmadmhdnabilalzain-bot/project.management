import type { CommentAnchor, PointKind, PointResponse, PointVerdict } from '@pm/contracts';
import { and, asc, eq, inArray, lte, ne, notInArray, type SQL, sql } from 'drizzle-orm';
import {
  markupAnnotations,
  markupLayers,
  organisations,
  reviewComments,
  submittalFiles,
  submittalPointAnswers,
  submittalPointVerdictDrafts,
  submittalPointVerdicts,
  submittalReviewSteps,
  submittalRevisions,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { anchorOf } from '../markup/markup.repository.js';
import { INTERNAL_STEP_KEYS } from '../submittals/domain/review-chain.js';

export interface RevisionMark {
  readonly id: string;
  readonly revisionNo: number;
  readonly state: string;
}

export interface PointSource {
  readonly pointId: string;
  readonly kind: PointKind;
  readonly revisionNo: number;
  readonly organisationName: string;
  readonly text: string | null;
  readonly markKind: string | null;
  readonly anchor: CommentAnchor | null;
}

export interface StoredAnswer {
  readonly id: string;
  readonly pointId: string;
  readonly revisionNo: number;
  readonly response: PointResponse;
  readonly body: string;
  readonly fileId: string | null;
  readonly page: number | null;
  readonly authorName: string;
  readonly authorOrgId: string;
  readonly organisationName: string;
  readonly rowVersion: number;
}

export interface StoredVerdict {
  readonly pointId: string;
  readonly revisionNo: number;
  readonly stageIndex: number;
  readonly verdict: PointVerdict;
  readonly note: string | null;
  readonly organisationName: string;
}

export type VerdictDraftRow = typeof submittalPointVerdictDrafts.$inferSelect;

/** The letters of a step that sent the submittal back. */
const SENT_BACK = ['C', 'D'];

interface PointColumns {
  readonly commentId: string | null;
  readonly annotationId: string | null;
}
/** The database holds exactly one of the two. */
const pointIdOf = ({ commentId, annotationId }: PointColumns): string =>
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- a CHECK constraint.
  (commentId ?? annotationId)!;

export const pointColumns = (kind: PointKind, pointId: string): PointColumns =>
  kind === 'comment'
    ? { commentId: pointId, annotationId: null }
    : { commentId: null, annotationId: pointId };

const firstPlace = (geometry: unknown): readonly [number, number] => {
  const shape = geometry as {
    rect?: [number, number, number, number];
    points?: [number, number][];
    from?: [number, number];
  };
  return shape.rect ? [shape.rect[0], shape.rect[1]] : (shape.points?.[0] ?? shape.from ?? [0, 0]);
};

const reviewStep = (): SQL => notInArray(submittalReviewSteps.stepKey, [...INTERNAL_STEP_KEYS]);

/** Reads and writes of the close-out. Every call runs inside `withScope`. */
export class CloseoutRepository {
  /** The revisions of a submittal up to one of them that the caller's company may see. */
  revisions(tx: TenantTransaction, submittalId: string, upTo: number): Promise<RevisionMark[]> {
    return tx
      .select({
        id: submittalRevisions.id,
        revisionNo: submittalRevisions.revisionNo,
        state: submittalRevisions.state,
      })
      .from(submittalRevisions)
      .where(
        and(
          eq(submittalRevisions.submittalId, submittalId),
          lte(submittalRevisions.revisionNo, upTo),
          ne(submittalRevisions.state, 'discarded'),
        ),
      )
      .orderBy(asc(submittalRevisions.revisionNo));
  }

  /** Which of these revisions a reviewing step received: the steps of a check of one's own are not. */
  async received(
    tx: TenantTransaction,
    revisions: readonly RevisionMark[],
  ): Promise<ReadonlySet<string>> {
    if (revisions.length === 0) return new Set();
    const rows = await tx
      .selectDistinct({ id: submittalReviewSteps.submittalRevisionId })
      .from(submittalReviewSteps)
      .where(
        and(
          inArray(
            submittalReviewSteps.submittalRevisionId,
            revisions.map((revision) => revision.id),
          ),
          reviewStep(),
        ),
      );
    return new Set(rows.map((row) => row.id));
  }

  /** The sealed comments that ask for action and the sealed marks of rounds that sent it back. */
  async sources(tx: TenantTransaction, revisions: readonly RevisionMark[]): Promise<PointSource[]> {
    const numbers = new Map(revisions.map((revision) => [revision.id, revision.revisionNo]));
    if (numbers.size === 0) return [];
    const back = await tx
      .selectDistinct({ id: submittalReviewSteps.submittalRevisionId })
      .from(submittalReviewSteps)
      .where(
        and(
          inArray(submittalReviewSteps.submittalRevisionId, [...numbers.keys()]),
          inArray(submittalReviewSteps.codeLetter, SENT_BACK),
          // A round withdrawn while a review beside it had not answered returned nothing.
          sql`not exists (
            select 1 from ${submittalRevisions}
              join ${submittalReviewSteps} "beside"
                on "beside"."tenant_id" = ${submittalRevisions.tenantId}
               and "beside"."submittal_revision_id" = ${submittalRevisions.id}
            where ${submittalRevisions.id} = ${submittalReviewSteps.submittalRevisionId}
              and ${submittalRevisions.state} = 'withdrawn'
              and "beside"."stage_index" = ${submittalReviewSteps.stageIndex}
              and "beside"."code_letter" is null
          )`,
        ),
      );
    const returned = back.map((row) => row.id);
    if (returned.length === 0) return [];
    const comments = await tx
      .select({ row: reviewComments, organisationName: organisations.legalNameEn })
      .from(reviewComments)
      .innerJoin(
        submittalReviewSteps,
        eq(submittalReviewSteps.workflowStepId, reviewComments.workflowStepId),
      )
      .innerJoin(organisations, eq(organisations.id, reviewComments.authorOrgId))
      .where(
        and(
          inArray(reviewComments.submittalRevisionId, returned),
          eq(reviewComments.requiresAction, true),
          reviewStep(),
        ),
      )
      .orderBy(asc(reviewComments.createdAt), asc(reviewComments.id));
    const marks = await tx
      .select({
        row: markupAnnotations,
        fileId: markupLayers.attachmentId,
        organisationName: organisations.legalNameEn,
      })
      .from(markupAnnotations)
      .innerJoin(markupLayers, eq(markupLayers.id, markupAnnotations.layerId))
      .innerJoin(
        submittalReviewSteps,
        eq(submittalReviewSteps.workflowStepId, markupAnnotations.workflowStepId),
      )
      .innerJoin(organisations, eq(organisations.id, markupAnnotations.authorOrgId))
      .where(and(inArray(markupAnnotations.submittalRevisionId, returned), reviewStep()))
      .orderBy(
        asc(markupLayers.sealedAt),
        asc(markupAnnotations.layerId),
        asc(markupAnnotations.sortOrder),
      );
    const numberOf = (revisionId: string) => numbers.get(revisionId) ?? 0;
    return [
      ...comments.map(({ row, organisationName }) => ({
        pointId: row.id,
        kind: 'comment' as const,
        revisionNo: numberOf(row.submittalRevisionId),
        organisationName,
        text: row.body,
        markKind: null,
        anchor: anchorOf(row),
      })),
      ...marks.map(({ row, fileId, organisationName }) => {
        const [x, y] = firstPlace(row.geometry);
        return {
          pointId: row.id,
          kind: 'mark' as const,
          revisionNo: numberOf(row.submittalRevisionId),
          organisationName,
          text: row.text,
          markKind: row.kind,
          anchor: { fileId, page: row.pageNo, x, y },
        };
      }),
    ].toSorted((a, b) => a.revisionNo - b.revisionNo);
  }

  async answers(
    tx: TenantTransaction,
    revisions: readonly RevisionMark[],
  ): Promise<StoredAnswer[]> {
    if (revisions.length === 0) return [];
    const rows = await tx
      .select({
        row: submittalPointAnswers,
        authorName: users.displayName,
        organisationName: organisations.legalNameEn,
      })
      .from(submittalPointAnswers)
      .innerJoin(users, eq(users.id, submittalPointAnswers.authorUserId))
      .innerJoin(organisations, eq(organisations.id, submittalPointAnswers.authorOrgId))
      .where(
        inArray(
          submittalPointAnswers.submittalRevisionId,
          revisions.map((revision) => revision.id),
        ),
      );
    const numbers = new Map(revisions.map((revision) => [revision.id, revision.revisionNo]));
    return rows
      .map(({ row, authorName, organisationName }) => ({
        id: row.id,
        pointId: pointIdOf(row),
        revisionNo: numbers.get(row.submittalRevisionId) ?? 0,
        response: row.response as PointResponse,
        body: row.body,
        fileId: row.attachmentId,
        page: row.pageNo,
        authorName,
        authorOrgId: row.authorOrgId,
        organisationName,
        rowVersion: row.rowVersion,
      }))
      .toSorted((a, b) => a.revisionNo - b.revisionNo);
  }

  async verdicts(
    tx: TenantTransaction,
    revisions: readonly RevisionMark[],
  ): Promise<StoredVerdict[]> {
    if (revisions.length === 0) return [];
    const rows = await tx
      .select({
        row: submittalPointVerdicts,
        stageIndex: submittalReviewSteps.stageIndex,
        organisationName: organisations.legalNameEn,
      })
      .from(submittalPointVerdicts)
      .innerJoin(
        submittalReviewSteps,
        eq(submittalReviewSteps.workflowStepId, submittalPointVerdicts.workflowStepId),
      )
      .innerJoin(organisations, eq(organisations.id, submittalPointVerdicts.authorOrgId))
      .where(
        inArray(
          submittalPointVerdicts.submittalRevisionId,
          revisions.map((revision) => revision.id),
        ),
      );
    const numbers = new Map(revisions.map((revision) => [revision.id, revision.revisionNo]));
    return rows
      .map(({ row, stageIndex, organisationName }) => ({
        pointId: pointIdOf(row),
        revisionNo: numbers.get(row.submittalRevisionId) ?? 0,
        stageIndex,
        verdict: row.verdict as PointVerdict,
        note: row.note,
        organisationName,
      }))
      .toSorted((a, b) => a.revisionNo - b.revisionNo || a.stageIndex - b.stageIndex);
  }

  /** The unsealed verdicts of the acting company on a step: row security gives no other. */
  async verdictDrafts(
    tx: TenantTransaction,
    stepId: string,
  ): Promise<(VerdictDraftRow & { readonly pointId: string })[]> {
    const rows = await tx
      .select()
      .from(submittalPointVerdictDrafts)
      .where(eq(submittalPointVerdictDrafts.workflowStepId, stepId));
    return rows.map((row) => ({ ...row, pointId: pointIdOf(row) }));
  }

  async isFile(tx: TenantTransaction, revisionId: string, attachmentId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: submittalFiles.id })
      .from(submittalFiles)
      .where(
        and(
          eq(submittalFiles.submittalRevisionId, revisionId),
          eq(submittalFiles.attachmentId, attachmentId),
        ),
      );
    return rows.length > 0;
  }

  /** False when somebody else gave the first answer at the same moment. */
  async insertAnswer(
    tx: TenantTransaction,
    row: typeof submittalPointAnswers.$inferInsert,
  ): Promise<boolean> {
    const rows = await tx
      .insert(submittalPointAnswers)
      .values(row)
      .onConflictDoNothing()
      .returning({ id: submittalPointAnswers.id });
    return rows.length > 0;
  }

  /** False when the version is no longer the one given. */
  async updateAnswer(
    tx: TenantTransaction,
    at: { readonly id: string; readonly rowVersion: number },
    changes: Partial<typeof submittalPointAnswers.$inferInsert>,
  ): Promise<boolean> {
    const rows = await tx
      .update(submittalPointAnswers)
      .set({ ...changes, updatedAt: sql`now()` })
      .where(
        and(
          eq(submittalPointAnswers.id, at.id),
          eq(submittalPointAnswers.rowVersion, at.rowVersion),
        ),
      )
      .returning({ id: submittalPointAnswers.id });
    return rows.length > 0;
  }

  async deleteAnswer(
    tx: TenantTransaction,
    at: { readonly id: string; readonly rowVersion: number },
  ): Promise<boolean> {
    const rows = await tx
      .delete(submittalPointAnswers)
      .where(
        and(
          eq(submittalPointAnswers.id, at.id),
          eq(submittalPointAnswers.rowVersion, at.rowVersion),
        ),
      )
      .returning({ id: submittalPointAnswers.id });
    return rows.length > 0;
  }

  async insertVerdictDraft(
    tx: TenantTransaction,
    row: typeof submittalPointVerdictDrafts.$inferInsert,
  ): Promise<boolean> {
    const rows = await tx
      .insert(submittalPointVerdictDrafts)
      .values(row)
      .onConflictDoNothing()
      .returning({ id: submittalPointVerdictDrafts.id });
    return rows.length > 0;
  }

  async updateVerdictDraft(
    tx: TenantTransaction,
    at: { readonly id: string; readonly rowVersion: number },
    changes: { verdict: PointVerdict; note: string | null; authorUserId: string },
  ): Promise<boolean> {
    const rows = await tx
      .update(submittalPointVerdictDrafts)
      .set(changes)
      .where(
        and(
          eq(submittalPointVerdictDrafts.id, at.id),
          eq(submittalPointVerdictDrafts.rowVersion, at.rowVersion),
        ),
      )
      .returning({ id: submittalPointVerdictDrafts.id });
    return rows.length > 0;
  }

  async deleteVerdictDraft(
    tx: TenantTransaction,
    at: { readonly id: string; readonly rowVersion: number },
  ): Promise<boolean> {
    const rows = await tx
      .delete(submittalPointVerdictDrafts)
      .where(
        and(
          eq(submittalPointVerdictDrafts.id, at.id),
          eq(submittalPointVerdictDrafts.rowVersion, at.rowVersion),
        ),
      )
      .returning({ id: submittalPointVerdictDrafts.id });
    return rows.length > 0;
  }
}
