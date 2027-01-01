import type {
  PointsResponse,
  PutPointAnswerRequest,
  PutPointAnswersRequest,
  PutPointVerdictRequest,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import {
  PreconditionRequiredError,
  StaleVersionError,
} from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { summariseDrafts } from '../markup/draft-summary.js';
import { writableStep } from '../markup/domain/writable-step.js';
import type { MarkedRevision, MarkupRepository } from '../markup/markup.repository.js';
import type { MarkupRequest } from '../markup/markup.service.js';
import { INTERNAL_STEP_KEYS } from '../submittals/domain/review-chain.js';
import type { SubmittalReviewRepository } from '../submittals/submittal-review.repository.js';
import { notFound } from '../submittals/submittal.errors.js';
import { SUBMITTAL_REVISION_RECORD_TYPE } from '../submittals/submittal.schema.js';
import {
  answersClosed,
  noSuchPoint,
  notAFileOfTheRevision,
  notTheJudge,
  nothingToJudge,
  pointClosed,
} from './closeout.errors.js';
import { type LoadedPoint, loadPoints, toPoint, unansweredOf } from './closeout.points.js';
import { type CloseoutRepository, pointColumns } from './closeout.repository.js';
import { pointState } from './domain/point-state.js';

export interface CloseoutDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: CloseoutRepository;
  readonly revisions: Pick<MarkupRepository, 'revision' | 'holdRecord' | 'holdStep'>;
  readonly reviews: Pick<SubmittalReviewRepository, 'roundsOf'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
}

/** Answers to the points of a review, and what the next reviewer says of them (U-46). */
export class CloseoutService {
  constructor(private readonly dependencies: CloseoutDependencies) {}

  list(request: MarkupRequest): Promise<PointsResponse> {
    return this.inScope(request, async (tx) =>
      this.read(tx, request, await this.visible(tx, request)),
    );
  }

  putAnswer(
    request: MarkupRequest,
    pointId: string,
    expectedRowVersion: number | undefined,
    input: PutPointAnswerRequest,
  ): Promise<PointsResponse> {
    return this.inScope(request, async (tx) => {
      const { revision, points } = await this.answering(tx, request, input);
      const point = this.answerable(points, pointId, request.revisionNo);
      const current = point.answers.find((answer) => answer.revisionNo === request.revisionNo);
      const fields = fieldsOf(input);
      if (current === undefined) {
        // The caller read an answer that has been removed since.
        if (expectedRowVersion !== undefined) throw new StaleVersionError(expectedRowVersion, 0);
        if (!(await this.insertAnswer(tx, request, revision, point, fields))) {
          throw new PreconditionRequiredError();
        }
      } else {
        const version = stated(expectedRowVersion, current.rowVersion);
        const at = { id: current.id, rowVersion: version };
        const author = { authorUserId: request.caller.userId };
        if (!(await this.dependencies.repository.updateAnswer(tx, at, { ...fields, ...author }))) {
          throw new StaleVersionError(version, version + 1);
        }
      }
      await this.record(tx, request, revision, 'submittal_point.answer', {
        pointId,
        response: input.response,
      });
      return this.read(tx, request, revision);
    });
  }

  /** One answer for every named point that has none here; a marked drawing has many marks. */
  putAnswers(request: MarkupRequest, input: PutPointAnswersRequest): Promise<PointsResponse> {
    return this.inScope(request, async (tx) => {
      const { revision, points } = await this.answering(tx, request, input);
      const fields = fieldsOf(input);
      const answered: string[] = [];
      for (const pointId of new Set(input.pointIds)) {
        const point = this.answerable(points, pointId, request.revisionNo);
        if (point.answers.some((answer) => answer.revisionNo === request.revisionNo)) continue;
        if (await this.insertAnswer(tx, request, revision, point, fields)) answered.push(pointId);
      }
      await this.record(tx, request, revision, 'submittal_point.answer_many', {
        pointIds: answered,
        response: input.response,
      });
      return this.read(tx, request, revision);
    });
  }

  deleteAnswer(
    request: MarkupRequest,
    pointId: string,
    expectedRowVersion: number,
  ): Promise<PointsResponse> {
    return this.inScope(request, async (tx) => {
      const { revision, points } = await this.answering(tx, request, {});
      const current = points
        .find((point) => point.source.pointId === pointId)
        ?.answers.find((answer) => answer.revisionNo === request.revisionNo);
      if (current === undefined) throw noSuchPoint();
      const at = { id: current.id, rowVersion: stated(expectedRowVersion, current.rowVersion) };
      if (!(await this.dependencies.repository.deleteAnswer(tx, at))) {
        throw new StaleVersionError(expectedRowVersion, expectedRowVersion + 1);
      }
      await this.record(tx, request, revision, 'submittal_point.answer_delete', { pointId });
      return this.read(tx, request, revision);
    });
  }

  putVerdict(
    request: MarkupRequest,
    pointId: string,
    expectedRowVersion: number | undefined,
    input: PutPointVerdictRequest,
  ): Promise<PointsResponse> {
    return this.inScope(request, async (tx) => {
      const { revision, step, points } = await this.judging(tx, request);
      const point = points.find((candidate) => candidate.source.pointId === pointId);
      if (point === undefined) throw noSuchPoint();
      const isEarlier = point.source.revisionNo < request.revisionNo;
      if (!isEarlier || pointState(point.history, request.revisionNo) !== 'answered') {
        throw nothingToJudge();
      }
      const note = input.note ?? null;
      this.dependencies.moneyGuard.checkAll({ note: note ?? undefined });
      const draft = (await this.dependencies.repository.verdictDrafts(tx, step.stepId)).find(
        (row) => row.pointId === pointId,
      );
      const changes = { verdict: input.verdict, note, authorUserId: request.caller.userId };
      if (draft === undefined) {
        if (expectedRowVersion !== undefined) throw new StaleVersionError(expectedRowVersion, 0);
        const inserted = await this.dependencies.repository.insertVerdictDraft(tx, {
          ...changes,
          ...pointColumns(point.source.kind, pointId),
          id: randomUUID(),
          tenantId: request.caller.tenantId,
          projectId: request.projectId,
          submittalRevisionId: revision.id,
          workflowStepId: step.stepId,
          ownerOrgId: request.caller.orgId,
        });
        if (!inserted) throw new PreconditionRequiredError();
      } else {
        const version = stated(expectedRowVersion, draft.rowVersion);
        const at = { id: draft.id, rowVersion: version };
        if (!(await this.dependencies.repository.updateVerdictDraft(tx, at, changes))) {
          throw new StaleVersionError(version, version + 1);
        }
      }
      await this.record(tx, request, revision, 'submittal_point.verdict', {
        pointId,
        verdict: input.verdict,
      });
      return this.read(tx, request, revision);
    });
  }

  deleteVerdict(
    request: MarkupRequest,
    pointId: string,
    expectedRowVersion: number,
  ): Promise<PointsResponse> {
    return this.inScope(request, async (tx) => {
      const { revision, step } = await this.judging(tx, request);
      const draft = (await this.dependencies.repository.verdictDrafts(tx, step.stepId)).find(
        (row) => row.pointId === pointId,
      );
      if (draft === undefined) throw noSuchPoint();
      const at = { id: draft.id, rowVersion: stated(expectedRowVersion, draft.rowVersion) };
      if (!(await this.dependencies.repository.deleteVerdictDraft(tx, at))) {
        throw new StaleVersionError(expectedRowVersion, expectedRowVersion + 1);
      }
      await this.record(tx, request, revision, 'submittal_point.verdict_delete', { pointId });
      return this.read(tx, request, revision);
    });
  }

  private async read(
    tx: TenantTransaction,
    request: MarkupRequest,
    revision: MarkedRevision,
  ): Promise<PointsResponse> {
    const { revisionNo, submittalId } = request;
    const step = await this.judgeStep(tx, request, revision);
    const drafts =
      step === undefined ? [] : await this.dependencies.repository.verdictDrafts(tx, step.stepId);
    const points = await loadPoints(tx, this.dependencies.repository, submittalId, revisionNo);
    const isDraft = revision.state === 'draft';
    return {
      canAnswer: this.mayAnswer(request, revision),
      canJudge: step !== undefined,
      unanswered: isDraft ? unansweredOf(points, revisionNo) : 0,
      stepDrafts: step === undefined ? null : await summariseDrafts(tx, step.stepId),
      data: points.map((point) => {
        const draft = drafts.find((row) => row.pointId === point.source.pointId);
        return toPoint(point, {
          revisionNo,
          isDraft,
          orgId: request.caller.orgId,
          draftVerdict:
            draft === undefined
              ? null
              : {
                  verdict: draft.verdict as PutPointVerdictRequest['verdict'],
                  note: draft.note,
                  rowVersion: draft.rowVersion,
                },
        });
      }),
    };
  }

  private mayAnswer({ access, submittalId }: MarkupRequest, revision: MarkedRevision): boolean {
    return revision.state === 'draft' && access.mayEdit({ ...revision, id: submittalId });
  }

  /** The draft, held so that it cannot be sent while it is being answered. */
  private async answering(
    tx: TenantTransaction,
    request: MarkupRequest,
    { body, fileId, page }: Partial<PutPointAnswerRequest>,
  ) {
    await this.dependencies.revisions.holdRecord(tx, request.submittalId);
    const revision = await this.visible(tx, request);
    if (!this.mayAnswer(request, revision)) throw answersClosed();
    this.dependencies.moneyGuard.checkAll({ body });
    if (page != null && !fileId) throw notAFileOfTheRevision();
    if (fileId && !(await this.dependencies.repository.isFile(tx, revision.id, fileId))) {
      throw notAFileOfTheRevision();
    }
    const points = await loadPoints(
      tx,
      this.dependencies.repository,
      request.submittalId,
      request.revisionNo,
    );
    return { revision, points };
  }

  private answerable(points: readonly LoadedPoint[], pointId: string, revisionNo: number) {
    const point = points.find((candidate) => candidate.source.pointId === pointId);
    if (point === undefined || point.source.revisionNo >= revisionNo) throw noSuchPoint();
    if (pointState(point.history, revisionNo - 1) === 'closed') throw pointClosed();
    return point;
  }

  private insertAnswer(
    tx: TenantTransaction,
    { caller, projectId }: MarkupRequest,
    revision: MarkedRevision,
    point: LoadedPoint,
    fields: ReturnType<typeof fieldsOf>,
  ): Promise<boolean> {
    return this.dependencies.repository.insertAnswer(tx, {
      ...fields,
      ...pointColumns(point.source.kind, point.source.pointId),
      id: randomUUID(),
      tenantId: caller.tenantId,
      projectId,
      submittalRevisionId: revision.id,
      authorOrgId: caller.orgId,
      authorUserId: caller.userId,
    });
  }

  /** The open reviewing step this person holds; the contractor's own check judges nothing. */
  private async judgeStep(
    tx: TenantTransaction,
    { caller, access }: MarkupRequest,
    revision: MarkedRevision,
  ) {
    const rounds = await this.dependencies.reviews.roundsOf(tx, [revision.id]);
    const step = writableStep(rounds.get(revision.id) ?? [], revision.contributorIds, {
      userId: caller.userId,
      orgId: caller.orgId,
      may: (permission) => access.mayDecide({ ...revision, id: revision.submittalId }, permission),
    });
    return step === undefined || INTERNAL_STEP_KEYS.has(step.stepKey) ? undefined : step;
  }

  private async judging(tx: TenantTransaction, request: MarkupRequest) {
    await this.dependencies.revisions.holdRecord(tx, request.submittalId);
    const revision = await this.visible(tx, request);
    const step = await this.judgeStep(tx, request, revision);
    if (step === undefined || !(await this.dependencies.revisions.holdStep(tx, step.stepId))) {
      throw notTheJudge();
    }
    const points = await loadPoints(
      tx,
      this.dependencies.repository,
      request.submittalId,
      request.revisionNo,
    );
    return { revision, step, points };
  }

  /** 404 for a revision the company holds no grant on, or outside the person's own reach. */
  private async visible(
    tx: TenantTransaction,
    { access, projectId, submittalId, revisionNo }: MarkupRequest,
  ): Promise<MarkedRevision> {
    const revision = await this.dependencies.revisions.revision(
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

  /** Ids and choices only: the words stay with the record. */
  private async record(
    tx: TenantTransaction,
    { caller }: MarkupRequest,
    revision: MarkedRevision,
    action: string,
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

const fieldsOf = ({ response, body, fileId, page }: PutPointAnswerRequest) => ({
  response,
  body,
  attachmentId: fileId ?? null,
  pageNo: page ?? null,
});

/** A change names the version it read; it is refused when that is not the one there is. */
function stated(expected: number | undefined, current: number): number {
  if (expected === undefined) throw new PreconditionRequiredError();
  if (expected !== current) throw new StaleVersionError(expected, current);
  return expected;
}
