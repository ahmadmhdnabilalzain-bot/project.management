import type { MarkupDocument, ReviewDrafts, WorkflowDecisionOutcome } from '@pm/contracts';
import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  markupAnnotations,
  markupDrafts,
  markupLayers,
  reviewCommentDrafts,
  reviewComments,
  submittalReviewSteps,
  submittalRevisions,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  type DeviationRegister,
  noDeviationRegister,
} from '../submittals/deviation-register.port.js';
import { sealVerdicts, verdictDraftVersions } from '../closeout/closeout.sealing.js';
import { canonicalCopyReadiness } from '../../../platform/documents/jobs/canonical-copy-readiness.js';
import { colourOf } from './domain/colour.js';
import { layerToSeal } from './domain/sealing-rules.js';
import { actionRequiredByDefault, commentRefusal } from './domain/stamp-rules.js';
import { summariseDrafts } from './draft-summary.js';
import { actionWithApproval, draftsChanged } from './markup.errors.js';

type FlaggableComment = Pick<
  typeof reviewCommentDrafts.$inferSelect,
  'submittalRevisionId' | 'deviationSeverity' | 'specSectionRef'
>;

/**
 * Seals the drafts of a decided step, in the decision's transaction and the decider's scope, so row
 * security reaches the drafts of the deciding company alone. Every reviewer's draft is sealed, not
 * only the decider's: no mark is left behind unseen. A draft of a step that was cancelled (recall,
 * withdrawal, hand-over) is not touched; it stays with its company and is never sealed.
 */
export class MarkupSealing {
  constructor(private readonly deviations: DeviationRegister = noDeviationRegister) {}

  /**
   * Refuses a decision whose maker did not see exactly the drafts it would seal. Holds the step
   * first: a draft being saved at this moment commits before the count, or waits and is refused.
   */
  async assertSeen(
    tx: TenantTransaction,
    stepId: string,
    seen: ReviewDrafts | undefined,
  ): Promise<void> {
    const [step] = await tx
      .select({ sealedAt: submittalReviewSteps.sealedAt })
      .from(submittalReviewSteps)
      .where(eq(submittalReviewSteps.workflowStepId, stepId))
      .for('update');
    // Decided already, or not a step of a submittal: the engine answers.
    if (step?.sealedAt !== null) return;
    const now = await summariseDrafts(tx, stepId);
    const unchanged =
      seen === undefined
        ? now.marks + now.comments + (await verdictDraftVersions(tx, stepId)).length === 0
        : seen.digest === now.digest && seen.marks === now.marks && seen.comments === now.comments;
    if (!unchanged) throw draftsChanged();
  }

  async seal(
    tx: TenantTransaction,
    stepId: string,
    outcome: WorkflowDecisionOutcome,
  ): Promise<void> {
    await this.sealComments(tx, stepId, outcome);
    await this.sealLayers(tx, stepId);
    await sealVerdicts(tx, stepId, outcome);
  }

  private async sealComments(
    tx: TenantTransaction,
    stepId: string,
    outcome: WorkflowDecisionOutcome,
  ): Promise<void> {
    const drafts = await tx
      .select()
      .from(reviewCommentDrafts)
      .where(eq(reviewCommentDrafts.workflowStepId, stepId))
      .orderBy(asc(reviewCommentDrafts.createdAt), asc(reviewCommentDrafts.id))
      .for('update');
    if (drafts.length === 0) return;
    const comments = drafts.map(({ ownerOrgId, rowVersion: _version, ...draft }) => ({
      ...draft,
      authorOrgId: ownerOrgId,
      requiresAction: draft.requiresAction ?? actionRequiredByDefault(outcome),
    }));
    // Only what an approval cannot carry is refused here; the engine asks for the decision's words.
    if (commentRefusal(outcome, comments) === 'action_comment_with_approval') {
      throw actionWithApproval();
    }
    await tx.insert(reviewComments).values(await this.raiseDeviations(tx, comments));
    await tx.delete(reviewCommentDrafts).where(
      inArray(
        reviewCommentDrafts.id,
        drafts.map((draft) => draft.id),
      ),
    );
  }

  /** Before the comments are written: a sealed comment never changes. One at a time, in order. */
  private async raiseDeviations<T extends FlaggableComment>(
    tx: TenantTransaction,
    comments: readonly T[],
  ): Promise<(T & { deviationRef: string | null })[]> {
    const sealed: (T & { deviationRef: string | null })[] = [];
    for (const comment of comments) {
      const { deviationSeverity: severity, specSectionRef } = comment;
      let deviationRef: string | null = null;
      if (severity !== null) {
        const source = await this.sourceOf(tx, comment.submittalRevisionId);
        const answer = await this.deviations.raise(tx, {
          sourceKind: 'submittal_review',
          ...source,
          ...(specSectionRef === null ? {} : { specSectionRef }),
          severity,
        });
        deviationRef = answer?.deviationId ?? null;
      }
      sealed.push({ ...comment, deviationRef });
    }
    return sealed;
  }

  private async sourceOf(tx: TenantTransaction, revisionId: string) {
    const [source] = await tx
      .select({
        sourceRecordId: submittalRevisions.submittalId,
        sourceRevisionNo: submittalRevisions.revisionNo,
      })
      .from(submittalRevisions)
      .where(eq(submittalRevisions.id, revisionId));
    // The step that is being decided belongs to this revision.
    if (source === undefined) throw new Error(`The revision of a sealed comment: ${revisionId}.`);
    return source;
  }

  private async sealLayers(tx: TenantTransaction, stepId: string): Promise<void> {
    const drafts = await tx
      .select()
      .from(markupDrafts)
      .where(eq(markupDrafts.workflowStepId, stepId))
      .orderBy(asc(markupDrafts.updatedAt), asc(markupDrafts.id))
      .for('update');
    if (drafts.length === 0) return;
    const drawn = drafts.flatMap((draft) => {
      const document = layerToSeal(draft.document as MarkupDocument);
      return document === null ? [] : [{ draft, document }];
    });
    const copies = await this.copiesOf(tx, [...new Set(drawn.map((d) => d.draft.attachmentId))]);
    for (const { draft, document } of drawn) {
      const canonicalSha256 = copies.get(draft.attachmentId);
      // A layer is only saved on a made copy, and a copy is never unmade: a defect, so fail.
      if (canonicalSha256 === undefined) {
        throw new Error(`The copy a markup layer was drawn on is gone: ${draft.attachmentId}.`);
      }
      const owner = {
        tenantId: draft.tenantId,
        projectId: draft.projectId,
        submittalRevisionId: draft.submittalRevisionId,
        workflowStepId: draft.workflowStepId,
        authorOrgId: draft.ownerOrgId,
      };
      await tx.insert(markupLayers).values({
        ...owner,
        id: draft.id,
        authorUserId: draft.authorUserId,
        attachmentId: draft.attachmentId,
        canonicalSha256,
        colourToken: colourOf(draft.authorUserId),
      });
      await tx.insert(markupAnnotations).values(
        document.annotations.map((annotation, sortOrder) => ({
          ...owner,
          layerId: draft.id,
          sortOrder,
          pageNo: annotation.page,
          kind: annotation.kind,
          geometry: annotation.geometry,
          text: 'text' in annotation ? annotation.text : null,
        })),
      );
    }
    await tx.delete(markupDrafts).where(
      and(
        eq(markupDrafts.workflowStepId, stepId),
        inArray(
          markupDrafts.id,
          drafts.map((draft) => draft.id),
        ),
      ),
    );
  }

  private async copiesOf(tx: TenantTransaction, attachmentIds: readonly string[]) {
    const readiness = await canonicalCopyReadiness(tx, attachmentIds);
    return new Map(
      readiness.answer === 'made'
        ? readiness.copies.map((copy) => [copy.attachmentId, copy.sha256])
        : [],
    );
  }
}
