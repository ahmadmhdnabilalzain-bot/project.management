import {
  createReviewCommentRoute,
  type CreateReviewCommentRequest,
  type MarkupDocument,
  type MarkupLayer,
  type MarkupLayersResponse,
  REVIEW_COMMENT_LIMITS,
  type ReviewComment,
  type ReviewCommentsResponse,
  type UpdateReviewCommentRequest,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import {
  formatRowVersionEtag,
  PreconditionRequiredError,
  StaleVersionError,
} from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { canonicalCopyReadiness } from '../../../platform/documents/jobs/canonical-copy-readiness.js';
import type { Clock } from '../../../platform/events/clock.js';
import {
  fingerprintRequest,
  type IdempotencyService,
} from '../../../platform/idempotency/index.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { SubmittalReviewRepository } from '../submittals/submittal-review.repository.js';
import { notFound } from '../submittals/submittal.errors.js';
import type { SubmittalAccess, SubmittalCaller } from '../submittals/submittal.model.js';
import { SUBMITTAL_REVISION_RECORD_TYPE } from '../submittals/submittal.schema.js';
import { hasEnded, mayReadResult } from '../submittals/domain/review-view.js';
import { colourOf } from './domain/colour.js';
import { summariseDrafts } from './draft-summary.js';
import { writableStep } from './domain/writable-step.js';
import {
  beyondLastPage,
  notMarkable,
  notTheReviewer,
  othersComment,
  tooManyComments,
} from './markup.errors.js';
import {
  anchorColumns,
  type DraftCommentRow,
  type MarkedRevision,
  type MarkupRepository,
  type StoredComment,
  type StoredLayer,
} from './markup.repository.js';

/** The revision a route names, and who asks. */
export interface MarkupRequest {
  readonly caller: SubmittalCaller;
  readonly access: SubmittalAccess;
  readonly scope: RequestScope;
  readonly projectId: string;
  readonly submittalId: string;
  readonly revisionNo: number;
}

export interface MarkupDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: MarkupRepository;
  readonly reviews: Pick<SubmittalReviewRepository, 'roundsOf'>;
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

/** A draft of a cancelled step stays where it is: it carries no version, as nothing can change it. */
const toLayer = (
  layer: StoredLayer,
  caller: SubmittalCaller,
  openStepIds?: ReadonlySet<string>,
): MarkupLayer => ({
  layerId: layer.layerId,
  stepId: layer.stepId,
  stepKey: layer.stepKey,
  state: layer.state,
  mine: layer.authorUserId === caller.userId,
  organisationId: layer.organisationId,
  organisationName: layer.organisationName,
  colour: (layer.colourToken as MarkupLayer['colour'] | null) ?? colourOf(layer.authorUserId),
  rowVersion: openStepIds?.has(layer.stepId) === false ? null : layer.rowVersion,
  savedAt: layer.savedAt.toISOString(),
  document: layer.document,
});

const toComment = (
  comment: StoredComment,
  caller: SubmittalCaller,
  openStepIds?: ReadonlySet<string>,
): ReviewComment => {
  const { authorUserId, createdAt, lang, stageIndex: _stage, ...shown } = comment;
  return {
    ...shown,
    rowVersion: openStepIds?.has(shown.stepId) === false ? null : shown.rowVersion,
    lang: lang as ReviewComment['lang'],
    // That a hint started the words is the adopting company's own affair (design ai-review-hints 4.3).
    aiAssisted: shown.aiAssisted && shown.organisationId === caller.orgId,
    mine: authorUserId === caller.userId,
    createdAt: createdAt.toISOString(),
  };
};

/** A draft of a step that was cancelled stays as it was; a stale version is read again. */
function assertCurrent(
  draft: { readonly workflowStepId: string; readonly rowVersion: number },
  stepId: string,
  expectedRowVersion: number,
): void {
  if (draft.workflowStepId !== stepId) throw notTheReviewer();
  if (draft.rowVersion !== expectedRowVersion) {
    throw new StaleVersionError(expectedRowVersion, draft.rowVersion);
  }
}

/** Markup layers and review comments of a revision (docs/design/markup-and-stamps.md §2). */
export class MarkupService {
  constructor(private readonly dependencies: MarkupDependencies) {}

  async layers(request: MarkupRequest, fileId: string): Promise<MarkupLayersResponse> {
    const { caller } = request;
    return this.inScope(request, async (tx) => {
      const revision = await this.visible(tx, request);
      const canvasFileId = (await this.canvasOf(tx, revision, fileId))?.id ?? null;
      const { step, released, openStepIds } = await this.roundFor(tx, request, revision);
      const layers = await this.dependencies.repository.layers(tx, fileId);
      const own = layers.find(
        (layer) =>
          layer.state === 'draft' &&
          layer.stepId === step?.stepId &&
          layer.authorUserId === caller.userId,
      );
      return {
        fileId,
        canvasFileId,
        editable: step !== undefined && canvasFileId !== null,
        myDraftLayerId: own?.layerId ?? null,
        stepDrafts: step === undefined ? null : await summariseDrafts(tx, step.stepId),
        data: layers.filter(released).map((layer) => toLayer(layer, caller, openStepIds)),
      };
    });
  }

  async saveLayer(
    request: MarkupRequest,
    fileId: string,
    expectedRowVersion: number | undefined,
    document: MarkupDocument,
  ): Promise<MarkupLayer> {
    const { caller, projectId } = request;
    const { repository, clock, moneyGuard } = this.dependencies;
    return this.inScope(request, async (tx) => {
      const revision = await this.heldRevision(tx, request);
      const step = await this.holdWritableStep(tx, request, revision);
      await this.assertPlaceable(
        tx,
        revision,
        fileId,
        document.annotations.map((annotation) => annotation.page),
      );
      moneyGuard.checkAll(
        Object.fromEntries(
          document.annotations.map((annotation, index) => [
            `annotations.${String(index)}.text`,
            'text' in annotation ? annotation.text : undefined,
          ]),
        ),
      );
      const at = { attachmentId: fileId, userId: caller.userId, stepId: step.stepId };
      const draft = await repository.draftLayer(tx, at);
      const now = clock.now();
      let id: string;
      if (draft === undefined) {
        // The caller read a draft that is gone: what it saw has been sealed or replaced.
        if (expectedRowVersion !== undefined) throw new StaleVersionError(expectedRowVersion, 0);
        id = randomUUID();
        const inserted = await repository.insertDraftLayer(tx, {
          id,
          tenantId: caller.tenantId,
          projectId,
          submittalRevisionId: revision.id,
          workflowStepId: step.stepId,
          ownerOrgId: caller.orgId,
          authorUserId: caller.userId,
          attachmentId: fileId,
          document,
          updatedAt: now,
        });
        if (!inserted) throw new PreconditionRequiredError();
      } else {
        if (expectedRowVersion === undefined) throw new PreconditionRequiredError();
        if (expectedRowVersion !== draft.rowVersion) {
          throw new StaleVersionError(expectedRowVersion, draft.rowVersion);
        }
        id = draft.id;
        await repository.updateDraftLayer(tx, id, {
          document,
          updatedAt: now,
        });
      }
      const saved = (await repository.layers(tx, fileId)).find((layer) => layer.layerId === id);
      if (saved === undefined) throw new Error('The layer just saved cannot be read back.');
      await this.record(tx, caller, 'markup_layer.save', revision, {
        layerId: id,
        annotations: document.annotations.length,
      });
      return toLayer(saved, caller);
    });
  }

  async comments(request: MarkupRequest): Promise<ReviewCommentsResponse> {
    return this.inScope(request, async (tx) => {
      const revision = await this.visible(tx, request);
      const { step, released, openStepIds } = await this.roundFor(tx, request, revision);
      const comments = await this.dependencies.repository.comments(tx, revision.id);
      return {
        editable: step !== undefined,
        stepDrafts: step === undefined ? null : await summariseDrafts(tx, step.stepId),
        data: comments
          .filter(released)
          .map((comment) => toComment(comment, request.caller, openStepIds)),
      };
    });
  }

  /** The comment and its idempotency key commit together. */
  async createComment(request: MarkupRequest, key: string, body: CreateReviewCommentRequest) {
    const { caller, scope, projectId, submittalId, revisionNo } = request;
    return this.dependencies.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        scope,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: createReviewCommentRoute.path,
          pathParams: { projectId, submittalId, revisionNo: String(revisionNo) },
          body,
        }),
      },
      async (tx) => {
        const created = await this.createIn(tx, request, body);
        return {
          status: 201,
          headers: {
            etag: formatRowVersionEtag(created.rowVersion ?? 1),
            'content-type': 'application/json',
          },
          body: created,
        };
      },
      // A key outlives no permission: a replay shows the comment only to who may still read it.
      async (tx) => {
        await this.visible(tx, request);
      },
    );
  }

  /**
   * A draft comment of the caller's own, begun from an AI hint, inside the hint's transaction.
   * Every rule of a typed comment holds: the open step, the money guard and the limit per step.
   */
  async createDraftFromHint(
    tx: TenantTransaction,
    request: MarkupRequest,
    input: Pick<CreateReviewCommentRequest, 'body' | 'lang'> & { readonly hintId: string },
  ): Promise<ReviewComment> {
    const { hintId, ...comment } = input;
    return this.createIn(tx, request, comment, hintId);
  }

  private async createIn(
    tx: TenantTransaction,
    request: MarkupRequest,
    input: CreateReviewCommentRequest,
    aiHintRef?: string,
  ): Promise<ReviewComment> {
    const { caller, projectId } = request;
    const { repository, clock, moneyGuard } = this.dependencies;
    const revision = await this.heldRevision(tx, request);
    const step = await this.holdWritableStep(tx, request, revision);
    moneyGuard.checkAll({ body: input.body });
    const anchor = input.anchor ?? null;
    if (anchor !== null) await this.assertPlaceable(tx, revision, anchor.fileId, [anchor.page]);
    const written = await repository.countDraftComments(tx, caller.userId, step.stepId);
    if (written >= REVIEW_COMMENT_LIMITS.perStepAndAuthor) throw tooManyComments();
    const id = randomUUID();
    await repository.insertDraftComment(tx, {
      id,
      tenantId: caller.tenantId,
      projectId,
      submittalRevisionId: revision.id,
      workflowStepId: step.stepId,
      ownerOrgId: caller.orgId,
      authorUserId: caller.userId,
      body: input.body,
      lang: input.lang,
      ...anchorColumns(anchor),
      requiresAction: input.requiresAction ?? null,
      ...(aiHintRef === undefined ? {} : { source: 'ai_hint_copied' as const, aiHintRef }),
      createdAt: clock.now(),
    });
    const created = await this.readDraft(tx, caller, revision, id);
    await this.record(tx, caller, 'review_comment.create', revision, {
      commentId: id,
      ...(aiHintRef === undefined ? {} : { aiAssisted: true, aiHintRef }),
    });
    return created;
  }

  async updateComment(
    request: MarkupRequest,
    commentId: string,
    expectedRowVersion: number,
    input: UpdateReviewCommentRequest,
  ): Promise<ReviewComment> {
    const { caller } = request;
    const { repository, moneyGuard } = this.dependencies;
    return this.inScope(request, async (tx) => {
      const { revision, draft } = await this.stepDraft(tx, request, commentId, expectedRowVersion);
      // The words stay with their author; a colleague may only remove the draft.
      if (draft.authorUserId !== caller.userId) throw othersComment();
      moneyGuard.checkAll({ body: input.body });
      const { anchor, body, lang, requiresAction } = input;
      if (anchor != null) {
        await this.assertPlaceable(tx, revision, anchor.fileId, [anchor.page]);
      }
      await repository.updateDraftComment(tx, draft.id, {
        ...(body === undefined ? {} : { body }),
        ...(lang === undefined ? {} : { lang }),
        ...(requiresAction === undefined ? {} : { requiresAction }),
        ...(anchor === undefined ? {} : anchorColumns(anchor)),
      });
      const updated = await this.readDraft(tx, caller, revision, draft.id);
      await this.record(tx, caller, 'review_comment.update', revision, { commentId });
      return updated;
    });
  }

  /** Anybody who can write on the step may remove a colleague's draft: nobody else may be able to. */
  async deleteComment(
    request: MarkupRequest,
    commentId: string,
    expectedRowVersion: number,
  ): Promise<{ commentId: string }> {
    return this.inScope(request, async (tx) => {
      const { revision, draft } = await this.stepDraft(tx, request, commentId, expectedRowVersion);
      await this.dependencies.repository.deleteDraftComment(tx, draft.id);
      await this.record(tx, request.caller, 'review_comment.delete', revision, {
        commentId,
        authorUserId: draft.authorUserId,
      });
      return { commentId };
    });
  }

  async deleteLayer(
    request: MarkupRequest,
    fileId: string,
    layerId: string,
    expectedRowVersion: number,
  ): Promise<{ layerId: string }> {
    const { repository } = this.dependencies;
    return this.inScope(request, async (tx) => {
      const revision = await this.heldRevision(tx, request);
      const step = await this.holdWritableStep(tx, request, revision);
      const draft = await repository.draftLayerById(tx, fileId, layerId);
      if (draft?.submittalRevisionId !== revision.id) throw notFound();
      assertCurrent(draft, step.stepId, expectedRowVersion);
      await repository.deleteDraftLayer(tx, layerId);
      await this.record(tx, request.caller, 'markup_layer.delete', revision, {
        layerId,
        authorUserId: draft.authorUserId,
      });
      return { layerId };
    });
  }

  /** A draft comment of the open step, held for the caller's change. */
  private async stepDraft(
    tx: TenantTransaction,
    request: MarkupRequest,
    commentId: string,
    expectedRowVersion: number,
  ): Promise<{ revision: MarkedRevision; draft: DraftCommentRow }> {
    const revision = await this.heldRevision(tx, request);
    const step = await this.holdWritableStep(tx, request, revision);
    const draft = await this.dependencies.repository.draftComment(tx, revision.id, commentId);
    if (draft === undefined) throw notFound();
    assertCurrent(draft, step.stepId, expectedRowVersion);
    return { revision, draft };
  }

  private async readDraft(
    tx: TenantTransaction,
    caller: SubmittalCaller,
    revision: MarkedRevision,
    id: string,
  ): Promise<ReviewComment> {
    const [comment] = await this.dependencies.repository.comments(tx, revision.id, id);
    if (comment === undefined) throw new Error('The comment just written cannot be read back.');
    return toComment(comment, caller);
  }

  /** 404 for a revision the company holds no grant on, or outside the person's own reach. */
  private async visible(
    tx: TenantTransaction,
    { access, projectId, submittalId, revisionNo }: MarkupRequest,
  ): Promise<MarkedRevision> {
    const revision = await this.dependencies.repository.revision(
      tx,
      projectId,
      submittalId,
      revisionNo,
    );
    if (revision === undefined || !access.mayView({ ...revision, id: submittalId })) {
      throw notFound();
    }
    return revision;
  }

  /** The revision a write is about, read once the submittal cannot move under it. */
  private async heldRevision(
    tx: TenantTransaction,
    request: MarkupRequest,
  ): Promise<MarkedRevision> {
    await this.dependencies.repository.holdRecord(tx, request.submittalId);
    return this.visible(tx, request);
  }

  /** The canonical copy of a file of the revision, or null when there is none to draw on. */
  private async canvasOf(
    tx: TenantTransaction,
    revision: MarkedRevision,
    fileId: string,
  ): Promise<{ readonly id: string; readonly pageCount: number | null } | null> {
    if (!(await this.dependencies.repository.isFile(tx, revision.id, fileId))) throw notFound();
    const readiness = await canonicalCopyReadiness(tx, [fileId]);
    const copy = readiness.answer === 'made' ? readiness.copies[0] : undefined;
    return copy === undefined ? null : { id: copy.copyAttachmentId, pageCount: copy.pageCount };
  }

  /** Refuses a mark that has no copy to lie on, or no page of it. */
  private async assertPlaceable(
    tx: TenantTransaction,
    revision: MarkedRevision,
    fileId: string,
    pages: readonly number[],
  ): Promise<void> {
    const canvas = await this.canvasOf(tx, revision, fileId);
    if (canvas === null) throw notMarkable();
    const { pageCount } = canvas;
    if (pageCount !== null && pages.some((page) => page > pageCount)) {
      throw beyondLastPage(pageCount);
    }
  }

  /** The step the caller may write on, and which sealed rows of the round it is told. */
  private async roundFor(
    tx: TenantTransaction,
    { caller, access }: MarkupRequest,
    revision: MarkedRevision,
  ) {
    const rounds = await this.dependencies.reviews.roundsOf(tx, [revision.id]);
    const round = rounds.get(revision.id) ?? [];
    const step = writableStep(round, revision.contributorIds, {
      userId: caller.userId,
      orgId: caller.orgId,
      may: (permission) => access.mayDecide({ ...revision, id: revision.submittalId }, permission),
    });
    const ended = hasEnded(revision.state, round);
    const released = (row: StoredLayer | StoredComment) =>
      mayReadResult(row, caller.orgId, ended, round);
    const openStepIds = new Set(
      round.filter(({ status }) => status === 'open').map(({ stepId }) => stepId),
    );
    return { step, released, openStepIds };
  }

  private async holdWritableStep(
    tx: TenantTransaction,
    request: MarkupRequest,
    revision: MarkedRevision,
  ) {
    const { step } = await this.roundFor(tx, request, revision);
    if (step === undefined || !(await this.dependencies.repository.holdStep(tx, step.stepId))) {
      throw notTheReviewer();
    }
    return step;
  }

  /** Ids and counts only: the words of a draft stay with its company. */
  private async record(
    tx: TenantTransaction,
    caller: SubmittalCaller,
    action: string,
    revision: MarkedRevision,
    after: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    await this.dependencies.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: SUBMITTAL_REVISION_RECORD_TYPE,
      recordId: revision.id,
      after,
    });
  }

  private inScope<T>(
    { scope }: MarkupRequest,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.dependencies.database.withScope(scope, work);
  }
}
