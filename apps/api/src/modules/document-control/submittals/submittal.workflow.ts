import { DEFAULT_SUBMITTAL_OUTCOME_CODES } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  locationNodes,
  submittalRevisions,
  submittals,
} from '../../../platform/database/schema/index.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type {
  ActorContext,
  AssigneeResolver,
  ClosedEvent,
  DecisionTerms,
  DraftsSeenContext,
  RecordPolicyAttributes,
  RecordRef,
  ReturnedEvent,
  StepHookContext,
  WorkflowModulePort,
} from '../../platform/workflow/ports.js';
import {
  stepOutcomePermissions,
  type AssigneeContext,
  type Candidate,
  type StepDefinition,
} from '../../platform/workflow/index.js';
import { sendsBack } from './domain/resubmission-due.js';
import { keepTerms, proposedTerms } from './resubmission-terms.js';
import { MarkupSealing } from '../markup/markup.sealing.js';
import { isSharedKind, reachesReaders } from './domain/reader-rule.js';
import {
  isConsultantStep,
  isReviewStepKey,
  REVIEW_STEPS,
  takesStep,
} from './domain/review-chain.js';
import type { ReviewStepKey } from './domain/review-chain.js';
import type { SubmittalKind } from './domain/submittal-requirements.js';
import type { SubmittalState } from './domain/submittal-state.js';
import { stateAfterEngine, workMayProceed } from './domain/submittal-state.js';
import { type MaterialSamples, noMaterialSamples } from './material-samples.port.js';
import { isSubmittalOutcome } from './domain/review-view.js';
import { actsAsOriginator, readerCompanies, shareWithReaders } from './submittal-readers.js';
import type { SubmittalReviewRepository } from './submittal-review.repository.js';
import type { ReviewSheetRequests } from './submittal-review-sheet.js';
import { noReviewer, notFound, noLongerTheReviewer, ownWork } from './submittal.errors.js';
import { type SubmittalDays, submittalDays } from './submittal-days.js';
import type { SubmittalReviewersRepository } from './submittal-reviewers.repository.js';
import type { SubmittalTransmittals } from './submittal-transmittals.js';
import { SUBMITTAL_RECORD_TYPE, SUBMITTAL_REVISION_RECORD_TYPE } from './submittal.schema.js';

const SAMPLE: SubmittalKind = 'material_sample';

/**
 * What a submittal gives the approval engine (ADR-0014): its row lock, its attributes, who may take
 * a step, and what each transition does to it. The record of an instance is the submittal; the
 * revision it runs on carries the instance and cycle.
 */
export class SubmittalWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly grants: Pick<RecordGrantService, 'grantToOpenStep' | 'grant'>,
    private readonly reviewers: Pick<SubmittalReviewersRepository, 'eligible' | 'mayStillTake'>,
    private readonly reviews: Pick<
      SubmittalReviewRepository,
      'stepOpened' | 'stepDecided' | 'companyOfStep'
    >,
    private readonly sheets: ReviewSheetRequests,
    private readonly transmittals: Pick<SubmittalTransmittals, 'stepOpened' | 'roundEnded'>,
    private readonly markup: Pick<MarkupSealing, 'seal' | 'assertSeen'> = new MarkupSealing(),
    private readonly days: SubmittalDays = submittalDays(),
    private readonly samples: MaterialSamples = noMaterialSamples,
  ) {}

  /** The first lock of every path: the submittal row. A company that cannot read it gets 404. */
  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    const rows = await tx
      .select({ id: submittals.id })
      .from(submittals)
      .where(and(eq(submittals.id, record.id), isNull(submittals.deletedAt)))
      .for('update');
    if (rows.length === 0) throw notFound();
  }

  classify(): Promise<{ readonly recordClass: 'grt'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'grt', contractId: null });
  }

  /** Row security already hides what the company holds no grant on. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    _actor: ActorContext,
  ): Promise<void> {
    await this.current(tx, record.id);
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const current = await this.current(tx, record.id);
    return {
      confidential: false,
      ownerOrgId: current.ownerOrgId,
      ...(current.disciplineCode === null ? {} : { discipline: current.disciplineCode }),
      ...(current.locationPath === null ? {} : { locationPath: current.locationPath }),
    };
  }

  /**
   * The people of the company the submit chose for this step who can record one of its outcomes.
   * Whoever prepared, edited, uploaded or sent the revision is not offered it.
   */
  async resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    if (!isReviewStepKey(step.key)) return [];
    const { fact } = REVIEW_STEPS[step.key];
    const organisationId = context.factsPublic[fact];
    const submittalId = context.factsPublic['submittalId'];
    if (typeof organisationId !== 'string' || typeof submittalId !== 'string') return [];
    const current = await this.current(tx, submittalId);
    const users = await this.reviewers.eligible(tx, {
      tenantId: current.tenantId,
      projectId: context.projectId,
      organisationId,
      permissions: [...new Set(stepOutcomePermissions(step).values())] as Permission[],
      record: current,
      takes: (roles) => takesStep(current.kind as SubmittalKind, step.key as ReviewStepKey, roles),
    });
    return users
      .filter((userId) => !current.contributorIds.includes(userId))
      .map((userId) => ({ userId, organisationId }));
  }

  /**
   * The company of an open step is shown the submittal and the revision under review. From the
   * first step outside the contractor, so are the developer's side and every consultant office
   * (ledger L-083), in the same transaction: the contractor acts at that moment and passes it on.
   * A later opening by another company (a reassignment) has nothing to pass on.
   */
  async onStepOpened(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    const current = await this.current(tx, context.record.id);
    const actor =
      context.cause.kind === 'person'
        ? { userId: context.cause.userId }
        : ('workflow_timer' as const);
    for (const [recordType, recordId] of [
      [SUBMITTAL_RECORD_TYPE, context.record.id],
      [SUBMITTAL_REVISION_RECORD_TYPE, current.revisionId],
    ] as const) {
      await this.grants.grantToOpenStep(tx, actor, {
        stepId: context.step.id,
        recordType,
        recordId,
      });
    }
    if (
      reachesReaders(context.step.key) &&
      isSharedKind(current.kind) &&
      (await actsAsOriginator(tx, context.record.id))
    ) {
      await shareWithReaders(
        tx,
        this.grants,
        context.cause.kind === 'person' ? { userId: context.cause.userId } : 'system',
        { submittalId: context.record.id, revisionId: current.revisionId },
        await readerCompanies(tx, current.projectId, current.disciplineCode),
      );
    }
    // Every candidate of a step belongs to the one company the step is for.
    const [candidate] = context.step.candidates;
    if (candidate === undefined) throw new Error(`Step ${context.step.id} opened for nobody.`);
    await this.keepReviewDue(tx, current.revisionId, context.step);
    const opened = await this.reviews.stepOpened(tx, {
      tenantId: current.tenantId,
      projectId: current.projectId,
      revisionId: current.revisionId,
      stepId: context.step.id,
      stepKey: context.step.key,
      stageIndex: context.step.stageIndex,
      organisationId: candidate.organisationId,
    });
    // A reassignment opens the same step again and hands nothing over.
    if (!opened) return;
    await this.transmittals.stepOpened(tx, {
      revision: current,
      cycle: context.cycle,
      cause: context.cause,
      stepId: context.step.id,
      stageIndex: context.step.stageIndex,
      toOrgId: candidate.organisationId,
    });
  }

  /**
   * The date the review is due, copied from the consultant's step as it opens: the one date the
   * reminders run to. A reassignment opens the step again and leaves it as it is.
   */
  private async keepReviewDue(
    tx: TenantTransaction,
    revisionId: string,
    step: StepHookContext['step'],
  ): Promise<void> {
    if (step.key !== 'consultantReview' || step.dueAt === null) return;
    await tx
      .update(submittalRevisions)
      .set({ reviewDueOn: dubaiDateOf(step.dueAt) })
      .where(
        and(
          eq(submittalRevisions.id, revisionId),
          isNull(submittalRevisions.reviewDueOn),
          // A step that opens in the submit itself: the submit writes the date with its own change.
          ne(submittalRevisions.state, 'draft'),
        ),
      );
  }

  /**
   * The next step would have nobody to take it, and a step that did not open never opens later.
   * So what led here is refused and rolled back: the step before stays open, and its decision can
   * be recorded once the company has a reviewer again.
   */
  async onUnassignable(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    const { key } = context.step;
    if (!isReviewStepKey(key)) throw new Error(`Step ${key} is not one of a submittal.`);
    const { fact, decidedWith } = REVIEW_STEPS[key];
    const company = await this.reviews.companyOfStep(tx, context.instanceId, fact);
    throw noReviewer(company ?? 'The company of the next step', decidedWith);
  }

  assertDraftsSeen(tx: TenantTransaction, { stepId, seen }: DraftsSeenContext): Promise<void> {
    return this.markup.assertSeen(tx, stepId, seen);
  }

  /**
   * The engine bars the preparer and the sender. Somebody else who edited the draft is barred here:
   * the decision and this check share a transaction, so the refusal undoes it.
   */
  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    const { outcome } = context.step;
    if (isSubmittalOutcome(outcome)) {
      await this.reviews.stepDecided(tx, context.step.id, DEFAULT_SUBMITTAL_OUTCOME_CODES[outcome]);
    }
    if (context.cause.kind !== 'person') return;
    const [revision] = await tx
      .select({
        contributorIds: submittalRevisions.contributorIds,
        tenantId: submittalRevisions.tenantId,
        projectId: submittalRevisions.projectId,
        kind: submittals.kind,
      })
      .from(submittalRevisions)
      .innerJoin(submittals, eq(submittals.id, submittalRevisions.submittalId))
      .where(
        and(
          eq(submittalRevisions.workflowInstanceId, context.instanceId),
          eq(submittalRevisions.workflowCycle, context.cycle),
        ),
      );
    // Fails closed: a decision with no revision under it is not recorded.
    if (revision === undefined) throw notFound();
    const { userId } = context.cause;
    if (revision.contributorIds.includes(userId)) throw ownWork();
    const { key } = context.step;
    if (isConsultantStep(key) && isReviewStepKey(key)) {
      const { tenantId, projectId, kind } = revision;
      const seat = { tenantId, projectId, userId };
      if (!(await this.reviewers.mayStillTake(tx, seat, kind as SubmittalKind, key))) {
        throw noLongerTheReviewer();
      }
    }
    if (isSubmittalOutcome(outcome)) await this.markup.seal(tx, context.step.id, outcome);
    // In the decision's transaction: the sheet is asked for if and only if the decision stands.
    // Only the consultant's answer that sends the submittal back keeps a date (`recordTerms`).
    const kept = isConsultantStep(context.step.key) && sendsBack(context.step.outcome);
    await this.sheets.request(tx, context, kept ? context.cause.resubmissionDueOn : undefined);
  }

  proposeResubmissionDate(
    tx: TenantTransaction,
    decision: { readonly instanceId: string; readonly stepKey: string; readonly outcome: string },
  ): Promise<string | undefined> {
    return proposedTerms(tx, this.days, decision);
  }

  recordTerms(tx: TenantTransaction, terms: DecisionTerms): Promise<void> {
    return keepTerms(tx, this.days, terms);
  }

  async onReturned(tx: TenantTransaction, event: ReturnedEvent): Promise<void> {
    await this.sendBack(tx, event);
    await this.settle(
      tx,
      event,
      stateAfterEngine({
        status: 'awaiting_resubmission',
        closeOutcome: null,
        decisiveOutcome: event.outcome,
      }),
    );
  }

  async onClosed(tx: TenantTransaction, event: ClosedEvent): Promise<undefined> {
    // Its author's own withdrawal of a round under review is a recall; the module's is not.
    const recall = event.outcome === 'withdrawn' && event.closedBy === 'user';
    if (recall && (await this.backToAuthor(tx, event))) return;
    if (event.outcome !== 'withdrawn') await this.sendBack(tx, event);
    const state = stateAfterEngine({
      status: 'closed',
      closeOutcome: event.outcome,
      decisiveOutcome: event.decisiveOutcome,
    });
    await this.settle(tx, event, state);
    if (workMayProceed(state) && (await this.current(tx, event.record.id)).kind === SAMPLE) {
      const { instanceId, cycle } = event;
      await this.samples.publishApproved(tx, { submittalId: event.record.id, instanceId, cycle });
    }
  }

  private async sendBack(tx: TenantTransaction, event: ReturnedEvent | ClosedEvent) {
    const decided = event.decisions.at(-1);
    if (decided === undefined) return;
    await this.transmittals.roundEnded(tx, {
      revision: await this.current(tx, event.record.id),
      cycle: event.cycle,
      cause: event.cause,
      decidedStepId: decided.stepId,
    });
  }

  /**
   * A chain withdrawn while its revision is under review is a recall: the revision is a draft of
   * its author again, and the next submit starts a new instance that follows this one.
   */
  private async backToAuthor(
    tx: TenantTransaction,
    at: { readonly instanceId: string; readonly cycle: number },
  ): Promise<boolean> {
    const updated = await tx
      .update(submittalRevisions)
      .set({
        state: 'draft',
        submittedAt: null,
        reviewDueOn: null,
        workflowInstanceId: null,
        workflowCycle: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(submittalRevisions.workflowInstanceId, at.instanceId),
          eq(submittalRevisions.workflowCycle, at.cycle),
          inArray(submittalRevisions.state, ['submitted', 'in_review']),
        ),
      )
      .returning({ id: submittalRevisions.id });
    return updated.length === 1;
  }

  /**
   * The revision on this instance and cycle takes the state the chain ended in. A withdrawal that
   * closes the chain of a revision already sent back leaves it so: its read still shows the code,
   * and `withdrawn_at` is what says the submittal is withdrawn.
   */
  private async settle(
    tx: TenantTransaction,
    at: { readonly instanceId: string; readonly cycle: number },
    state: SubmittalState,
  ): Promise<void> {
    const updated = await tx
      .update(submittalRevisions)
      .set({
        state:
          state === 'withdrawn'
            ? sql`case when ${submittalRevisions.state} in ('returned', 'rejected')
                  then ${submittalRevisions.state} else ${state} end`
            : state,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(submittalRevisions.workflowInstanceId, at.instanceId),
          eq(submittalRevisions.workflowCycle, at.cycle),
        ),
      )
      .returning({ id: submittalRevisions.id });
    if (updated.length !== 1) {
      throw new Error(
        `No revision of a submittal runs on instance ${at.instanceId}, cycle ${String(at.cycle)}.`,
      );
    }
  }

  private async current(tx: TenantTransaction, submittalId: string) {
    const [row] = await tx
      .select({
        revisionId: submittalRevisions.id,
        revisionNo: submittalRevisions.revisionNo,
        kind: submittals.kind,
        ownerOrgId: submittalRevisions.ownerOrgId,
        tenantId: submittalRevisions.tenantId,
        projectId: submittalRevisions.projectId,
        disciplineCode: submittalRevisions.disciplineCode,
        contributorIds: submittalRevisions.contributorIds,
        locationPath: locationNodes.path,
      })
      .from(submittalRevisions)
      .innerJoin(submittals, eq(submittals.id, submittalRevisions.submittalId))
      .leftJoin(locationNodes, eq(locationNodes.id, submittalRevisions.locationNodeId))
      .where(
        and(
          eq(submittalRevisions.submittalId, submittalId),
          ne(submittalRevisions.state, 'discarded'),
        ),
      )
      .orderBy(desc(submittalRevisions.revisionNo))
      .limit(1);
    if (row === undefined) throw notFound();
    return row;
  }
}
