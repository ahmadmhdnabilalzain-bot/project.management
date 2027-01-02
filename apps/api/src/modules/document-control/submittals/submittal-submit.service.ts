import { and, eq, ne } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import {
  grtAttachments,
  submittalRevisions,
  submittals,
} from '../../../platform/database/schema/index.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { NumberingService } from '../../../platform/numbering/numbering.service.js';
import type { PartyShortCodes } from '../../../platform/numbering/party-short-codes.js';
import type { ActorContext } from '../../platform/workflow/ports.js';
import type {
  InstanceRepository,
  WorkflowEngineService,
  WorkflowSnapshot,
} from '../../platform/workflow/index.js';
import { specSectionIdOf } from '../spec-sections/spec-section.reference.js';
import { seriesOf } from '../document-control.numbering.js';
import {
  type ReviewStepKey,
  twoCanAnswer,
  REVIEW_STEPS,
  type ReviewChain,
  reviewChainOf,
  takesStep,
} from './domain/review-chain.js';
import { conversionNotConfirmed } from '../register/drawing.errors.js';
import { missingFields } from './domain/submittal-requirements.js';
import { checkCommand, stateAfterEngine } from './domain/submittal-state.js';
import {
  badReference,
  notAllowed,
  noReviewer,
  noReviewerForLocation,
  routeUnresolved,
  notFound,
  oneDrawingFile,
  SUBMITTAL_ERROR_REASONS,
  SubmittalError,
  submittalIncomplete,
} from './submittal.errors.js';
import { ensureReviewChain } from './review-chain.publish.js';
import { toAuditSnapshot } from './submittal.mapper.js';
import type { Submittal, SubmittalAccess, SubmittalCaller } from './submittal.model.js';
import type {
  ReviewingParty,
  SubmittalReviewersRepository,
} from './submittal-reviewers.repository.js';
import type { SubmittalRepository } from './submittal.repository.js';
import { SUBMITTAL_RECORD_TYPE, SUBMITTAL_REVISION_RECORD_TYPE } from './submittal.schema.js';
import type { SubmittalWorkflow } from './submittal.workflow.js';
import { latestInstance } from './submittal-instance.js';
import { positionOf } from './submittal-position.js';
import {
  assertCopiesMade,
  assertDrawingConverted,
  assertNamesItsSheets,
  assertPointsAnswered,
} from './submittal-submit.checks.js';
import type { CheckedDraft } from './precheck/checked-draft.js';
import { TYPE_CODES } from './domain/type-codes.js';

export interface SubmitTarget {
  readonly id: string;
  readonly expectedRowVersion: number;
  /** What the checks run just before looked at. */
  readonly checked: CheckedDraft;
}

export interface SubmitDependencies {
  readonly repository: Pick<SubmittalRepository, 'find' | 'activityExists'>;
  readonly reviewers: Pick<SubmittalReviewersRepository, 'party' | 'routed' | 'eligible'>;
  readonly workflow: Pick<SubmittalWorkflow, 'lockRecord'>;
  readonly engine: Pick<WorkflowEngineService, 'submit' | 'resubmit'>;
  readonly instances: Pick<InstanceRepository, 'listByRecord'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly shortCodes: Pick<PartyShortCodes, 'issue'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
  readonly logger: { info(fields: Record<string, unknown>, message: string): void };
}

const reviewDueOf = ({ state }: WorkflowSnapshot): string | null => {
  const due = state.steps.find((step) => step.key === 'consultantReview')?.dueAt;
  return due ? dubaiDateOf(due) : null;
};

/** Sends a complete draft for review: number, chain, state and grants in one transaction. */
export class SubmittalSubmitService {
  constructor(private readonly dependencies: SubmitDependencies) {}

  /** Kept above `submitIn`: a number is taken before the audit entry, and a test reads the order. */
  /** The number is issued at the first submit and never changes. */
  private async number(tx: TenantTransaction, projectId: string, draft: Submittal): Promise<void> {
    if (draft.ref !== null) return;
    const originatorCode = await this.dependencies.shortCodes.issue(tx, {
      projectId,
      organisationId: draft.ownerOrgId,
    });
    const { formatted } = await this.dependencies.numbering.allocateNumber(tx, {
      projectId,
      series: seriesOf(SUBMITTAL_RECORD_TYPE),
      values: {
        originatorCode,
        typeCode: TYPE_CODES[draft.kind],
        ...(draft.disciplineCode === null ? {} : { disciplineCode: draft.disciplineCode }),
      },
    });
    await tx.update(submittals).set({ ref: formatted }).where(eq(submittals.id, draft.id));
  }

  /** May this caller send this submittal? Asked before a stored answer is replayed to them. */
  async assertMaySubmit(
    tx: TenantTransaction,
    projectId: string,
    access: SubmittalAccess,
    id: string,
  ): Promise<Submittal> {
    const found = await this.dependencies.repository.find(tx, projectId, id);
    if (found === null || !access.mayView(found)) throw notFound();
    if (!access.maySubmit(found)) throw notAllowed();
    return found;
  }

  async submitIn(
    tx: TenantTransaction,
    caller: SubmittalCaller,
    actor: ActorContext,
    projectId: string,
    access: SubmittalAccess,
    target: SubmitTarget,
  ): Promise<Submittal> {
    const { workflow, audit, clock, logger } = this.dependencies;
    // The record lock first, as on every path: an edit or a second submit queues here.
    await workflow.lockRecord(tx, { type: SUBMITTAL_RECORD_TYPE, id: target.id });
    // An edit, a file change and an upload all take the revision's row. Holding it before the draft
    // is read means what is checked here is what goes to review.
    await tx
      .select({ id: submittalRevisions.id })
      .from(submittalRevisions)
      .where(eq(submittalRevisions.submittalId, target.id))
      .for('update');
    const draft = await this.draft(tx, projectId, access, target);
    const [revision] = await tx
      .select({
        preparedBy: submittalRevisions.createdBy,
        contributorIds: submittalRevisions.contributorIds,
      })
      .from(submittalRevisions)
      .where(eq(submittalRevisions.id, draft.revisionId));
    if (revision === undefined) throw notFound();
    await this.assertComplete(tx, draft);
    target.checked.assertStands(draft);
    // Chosen when it was written; the programme may have archived it since.
    const { activityNodeId } = draft;
    if (
      activityNodeId &&
      !(await this.dependencies.repository.activityExists(tx, projectId, activityNodeId))
    ) {
      throw badReference('activity');
    }
    // Resolved again: the index may have gained or retired the section since the draft was saved.
    const specSectionId = await specSectionIdOf(tx, projectId, draft.kind, draft.specSection);
    // Whoever prepared, edited or sends it never approves it, in this cycle or a later one.
    const preparer = revision.preparedBy ?? actor.userId;
    const makers = [actor.userId, preparer, ...revision.contributorIds];
    await ensureReviewChain(tx, caller.tenantId, reviewChainOf(draft.kind));
    const facts = await this.chooseReviewers(tx, caller.tenantId, draft, makers);
    await this.number(tx, projectId, draft);
    const at = clock.now();
    const snapshot = await this.startRound(tx, actor, draft, facts);
    const updated = await tx
      .update(submittalRevisions)
      .set({
        state: stateAfterEngine(snapshot.state),
        specSectionId,
        submittedAt: at,
        // Set only when the chain starts with the consultant; otherwise the date waits for them.
        reviewDueOn: reviewDueOf(snapshot),
        workflowInstanceId: snapshot.state.id,
        workflowCycle: snapshot.state.cycle,
        updatedBy: caller.userId,
        updatedAt: at,
      })
      .where(
        and(
          eq(submittalRevisions.id, draft.revisionId),
          eq(submittalRevisions.rowVersion, draft.rowVersion),
          eq(submittalRevisions.state, 'draft'),
        ),
      )
      .returning({ id: submittalRevisions.id });
    // The lock above should make this impossible; a submit that slipped past it is undone.
    if (updated.length !== 1) {
      throw new StaleVersionError(draft.rowVersion, draft.rowVersion + 1);
    }
    const sent = await this.dependencies.repository.find(tx, projectId, draft.id);
    if (sent === null) throw new Error('The submittal just sent cannot be read back.');
    await audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'submittal.submit',
      recordType: SUBMITTAL_RECORD_TYPE,
      recordId: sent.id,
      before: toAuditSnapshot(draft),
      after: toAuditSnapshot(sent),
    });
    logger.info(
      { projectId, submittalId: sent.id, instanceId: snapshot.state.id },
      'Submittal sent for review',
    );
    return sent;
  }

  /**
   * The first submit starts an instance. After a return the same instance opens its next cycle;
   * after a recall, which closed it, a new one follows it.
   */
  private async startRound(
    tx: TenantTransaction,
    actor: ActorContext,
    draft: Submittal,
    factsPublic: Record<string, string>,
  ): Promise<WorkflowSnapshot> {
    const { engine, instances } = this.dependencies;
    const previous = await latestInstance(tx, instances, draft.id);
    const chain: ReviewChain = reviewChainOf(draft.kind);
    const round = { actor, factsPublic, extraConstraints: chain.constraints };
    if (previous?.status === 'awaiting_resubmission') {
      return engine.resubmit(tx, { ...round, instanceId: previous.id });
    }
    return engine.submit(tx, {
      ...round,
      record: { type: SUBMITTAL_RECORD_TYPE, id: draft.id },
      templateKey: chain.templateKey,
      // Who sends it may recall it. The preparer and editors are barred as makers on their own.
      submitter: { userId: actor.userId, organisationId: draft.ownerOrgId },
      ...(previous === null ? {} : { previousInstanceId: previous.id }),
    });
  }

  private async draft(
    tx: TenantTransaction,
    projectId: string,
    access: SubmittalAccess,
    { id, expectedRowVersion }: SubmitTarget,
  ): Promise<Submittal> {
    const draft = await this.assertMaySubmit(tx, projectId, access, id);
    if (draft.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, draft.rowVersion);
    }
    if (!checkCommand('submit', positionOf(draft)).ok) {
      throw new SubmittalError(SUBMITTAL_ERROR_REASONS.stateInvalid, 'Only a draft can be sent.');
    }
    return draft;
  }

  /** Every file is ready and named, and every field the kind needs is filled in. */
  private async assertComplete(tx: TenantTransaction, draft: Submittal): Promise<void> {
    const files = await tx
      .select({ id: grtAttachments.id, status: grtAttachments.status })
      .from(grtAttachments)
      .where(
        and(
          eq(grtAttachments.recordType, SUBMITTAL_REVISION_RECORD_TYPE),
          eq(grtAttachments.recordId, draft.revisionId),
          // The canonical copy the system made of an upload is not a second file of the draft.
          eq(grtAttachments.origin, 'uploaded'),
          ne(grtAttachments.status, 'deleted'),
          ne(grtAttachments.status, 'rejected'),
        ),
      );
    // Fails closed: only a scanned, clean file goes to a reviewer.
    if (files.some((file) => file.status !== 'clean')) {
      throw new SubmittalError(
        SUBMITTAL_ERROR_REASONS.filesNotReady,
        'A file is still being checked, or did not pass. Wait, or remove it and upload it again.',
      );
    }
    const ready = new Set(files.map((file) => file.id));
    const named = draft.files.filter((file) => ready.has(file.attachmentId));
    const namedIds = new Set(named.map((file) => file.attachmentId));
    const missing = [
      ...missingFields(draft.kind, { ...draft, fileRoles: named.map((file) => file.role) }),
      ...[...ready].filter((id) => !namedIds.has(id)).map((id) => `files.${id}`),
    ];
    if (missing.length > 0) throw submittalIncomplete(missing);
    if (named.filter((file) => file.role === 'primary').length > 1) throw oneDrawingFile();
    await assertNamesItsSheets(tx, draft);
    await assertDrawingConverted(tx, draft);
    // A file that is sent as it is waits for no PDF.
    await assertCopiesMade(
      tx,
      named.filter((file) => file.copyState !== 'not_needed').map((file) => file.attachmentId),
    );
    if (named.some((file) => file.drawing?.confirmedAt === null)) throw conversionNotConfirmed();
    await assertPointsAnswered(tx, draft);
  }

  /** The consultant of the discipline by the project's rules, else the usual party. */
  private async consultantOf(
    tx: TenantTransaction,
    { projectId, disciplineCode }: Submittal,
    usual: string,
  ): Promise<ReviewingParty | null> {
    const { reviewers } = this.dependencies;
    const rule =
      disciplineCode === null ? null : await reviewers.routed(tx, projectId, disciplineCode);
    if (rule === null) return reviewers.party(tx, projectId, usual);
    if (rule.party === null) throw routeUnresolved(disciplineCode ?? '');
    return rule.party;
  }

  /** The company of each step, kept with the instance. No step is ever left without a person. */
  private async chooseReviewers(
    tx: TenantTransaction,
    tenantId: string,
    draft: Submittal,
    makers: readonly string[],
  ): Promise<Record<string, string>> {
    const { reviewers } = this.dependencies;
    const { projectId } = draft;
    const facts: Record<string, string> = { submittalId: draft.id };
    const answerers = new Map<ReviewStepKey, readonly string[]>();
    for (const stepKey of reviewChainOf(draft.kind).stepKeys) {
      const step = REVIEW_STEPS[stepKey];
      const party =
        step.party === 'submitter'
          ? { organisationId: draft.ownerOrgId, name: draft.ownerOrgName }
          : // A routing rule moves the consultant's review only; the safety review stays.
            stepKey === 'consultantReview'
            ? await this.consultantOf(tx, draft, step.party)
            : await reviewers.party(tx, projectId, step.party);
      if (party === null) {
        throw noReviewer(`The project's ${step.party.replace('_', ' ')}`, step.decidedWith);
      }
      const search = {
        tenantId,
        projectId,
        organisationId: party.organisationId,
        permissions: step.decidedWith,
        record: draft,
        takes: (roles: readonly string[]) => takesStep(draft.kind, stepKey, roles),
      };
      const holders = await reviewers.eligible(tx, search);
      const notTheirOwn = (userId: string) => !makers.includes(userId);
      if (!holders.some(notTheirOwn)) {
        const elsewhere = await reviewers.eligible(tx, { ...search, anyLocation: true });
        throw elsewhere.some(notTheirOwn)
          ? noReviewerForLocation(party.name, draft.locationPath !== null)
          : noReviewer(party.name, step.decidedWith);
      }
      facts[step.fact] = party.organisationId;
      answerers.set(
        stepKey,
        holders.filter((userId) => !makers.includes(userId)),
      );
    }
    assertTwoReviewers(answerers);
    return facts;
  }
}

/** One person never answers both reviews, so a round that only one could answer is not started. */
function assertTwoReviewers(answerers: ReadonlyMap<ReviewStepKey, readonly string[]>): void {
  if (twoCanAnswer(answerers.get('consultantReview'), answerers.get('hseReview'))) return;
  throw noReviewer(
    'The consultant, beside its HSE adviser,',
    REVIEW_STEPS.consultantReview.decidedWith,
  );
}
