import { type DecisionComment, decisionComment } from './decision-comment.js';
import type { WorkflowDecision } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import {
  assertDecisionAllowed,
  decideStep,
  type EngineDeps,
  fireTimer as fireTimerTransition,
  answerClarification,
  reassignStep,
  requestClarification,
  recallWorkflow,
  resubmitWorkflow,
  startWorkflow,
  type Transition,
  withdrawBySystem,
  withdrawReturned,
} from './domain/index.js';
import { actingForOf } from './domain/delegation.js';
import { flattenSteps } from './domain/definition.js';
import { barredFrom } from './domain/rules.js';
import type { DeemedWithheldReason, StepState, WorkflowState } from './domain/state.js';
import type { StepDefinition } from './domain/definition.js';
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import type { ActorContext } from './ports.js';
import { dubaiDateOf } from '../../../platform/calendar/index.js';
import { DelegationRepository } from './persistence/delegation-repository.js';
import { WORKFLOW_RULES, WorkflowRuleError, WorkflowUsageError } from './domain/errors.js';
import type {
  DecideCommand,
  ClarificationReplyCommand,
  ClarificationRequestCommand,
  InstanceCommand,
  ReassignCommand,
  ResubmitCommand,
  SubmitCommand,
  SystemWithdrawCommand,
  TimerOutcome,
  WorkflowEngineOptions,
  WorkflowSnapshot,
} from './commands.js';
import { EffectApplier } from './effects.js';
import { assertOutsideHook } from './hook-guard.js';
import { assertFollows } from './instance-chain.js';
import { type AuditDetail, TransitionFinisher } from './transition-finisher.js';
import {
  InstanceBusyError,
  type InstanceRef,
  type LoadedInstance,
} from './persistence/instance-repository.js';
import { assertClassKey } from './persistence/tables.js';
import type { StoredTemplate } from './persistence/template-repository.js';
import {
  boundSetting,
  databaseTime,
  engineDeps,
  readTimer,
  timerScope,
  userActor,
} from './service-support.js';

export type {
  DecideCommand,
  ClarificationReplyCommand,
  ClarificationRequestCommand,
  InstanceCommand,
  ReassignCommand,
  ResubmitCommand,
  SubmitCommand,
  SystemWithdrawCommand,
  TimerOutcome,
  WorkflowEngineOptions,
  WorkflowSnapshot,
} from './commands.js';

/**
 * The approval and workflow engine's service layer (ADR-0014). It wraps the pure core in the
 * transactional shell: load and lock, run the core, persist, hand out work items, emit events,
 * run the module hook, record the audit entry.
 *
 * The caller opens the transaction with `withScope` (the verified session's tenant, project,
 * organisation and participant), so every statement runs under the class policies of the
 * instance's table family. This service never opens, commits or retries a transaction.
 *
 * Lock order, the same on every path (ADR-0014 D8), so decide, recall, resubmit and the timer
 * tick cannot deadlock: 1 the record (`module.lockRecord`), 2 the instance row, 3 its timers,
 * 4 work items (inside the definer functions), 5 outbox rows, 6 the audit chain, last. The tick
 * takes the instance with NOWAIT and skips a busy one; the next sweep retries.
 *
 * Authorisation (403) and the idempotency key belong to the route layer of slice 2. The service
 * checks what the data decides: the actor is a candidate of the step, maker-checker, signature,
 * the allowed outcomes, the row versions.
 */
export class WorkflowEngineService {
  private readonly finisher: TransitionFinisher;
  private readonly clock: Clock;
  private readonly delegations = new DelegationRepository();
  private readonly newId: () => string;

  constructor(private readonly options: WorkflowEngineOptions) {
    this.clock = options.clock ?? systemClock;
    this.finisher = new TransitionFinisher(
      new EffectApplier(options.outbox, options.workItems),
      options.audit,
      options.logger,
    );
    this.newId = options.newId ?? randomUUID;
  }

  async submit(tx: TenantTransaction, command: SubmitCommand): Promise<WorkflowSnapshot> {
    assertOutsideHook();
    const module = this.options.modules.forRecordType(command.record.type);
    await module.lockRecord(tx, command.record);
    await module.assertCanRead(tx, command.record, command.actor);
    const key = await module.classify(tx, command.record);
    assertClassKey(key);
    if (command.commercial !== undefined && key.recordClass !== 'con') {
      throw new WorkflowUsageError(
        'A commercial block is accepted only for a record of class CON (R7): amounts never sit on a WSH or GRT instance.',
      );
    }
    const previous = await assertFollows(tx, this.options.instances, command, key);
    // Always the current published version: a caller cannot pick an older, weaker one.
    const template = await this.options.templates.load(tx, command.templateKey);
    const now = this.clock.now();
    const deps = await engineDeps(tx, now, this.options, this.newId);
    const tenantId = await boundSetting(tx, 'app.tenant_id');
    const projectId = await boundSetting(tx, 'app.project_id');
    const transition = await startWorkflow(
      {
        id: this.newId(),
        tenantId,
        projectId,
        recordType: command.record.type,
        recordId: command.record.id,
        templateKey: template.templateKey,
        templateVersion: template.version,
        submitterId: (command.submitter ?? command.actor).userId,
        submitterOrganisationId: (command.submitter ?? command.actor).organisationId,
        actingId: command.actor.userId,
        priorSubmitterIds: previous?.submitterIds,
        priorActors: previous === null ? [] : await this.options.instances.actorsOf(tx, previous),
        factsPublic: command.factsPublic,
        commercial: command.commercial,
        extraConstraints: command.extraConstraints,
        deemedProvision: command.deemedProvision,
        previousInstanceId: command.previousInstanceId,
      },
      template.definition,
      deps,
    );
    await this.options.instances.create(tx, key, transition.state, timerScope(command.actor));
    await this.finisher.finish(tx, {
      module,
      definition: template.definition,
      key,
      before: null,
      transition,
      actor: userActor(command.actor),
      action: 'workflow.submit',
    });
    return { recordClass: key.recordClass, state: transition.state };
  }

  /**
   * Takes the locks a decision takes, in the engine's order: the record, then the instance. For a
   * caller that must lock something of its own for the same decision, such as a signature
   * challenge, so that it locks after these and a recall cannot deadlock with it.
   */
  async lockForDecision(
    tx: TenantTransaction,
    command: Pick<InstanceCommand, 'instanceId' | 'actor'>,
  ): Promise<void> {
    assertOutsideHook();
    const ref = await this.requireRef(tx, command.instanceId);
    const module = this.options.modules.forRecordType(ref.recordType);
    const record = { type: ref.recordType, id: ref.recordId };
    await module.lockRecord(tx, record);
    await module.assertCanRead(tx, record, command.actor);
    await this.options.instances.loadForUpdate(tx, ref, { wait: true });
  }

  /**
   * Refuses what `decide` would refuse for this person and outcome with a signature in hand, and
   * writes nothing: for a challenge, so that nobody signs in again only to be told no.
   */
  async assertDecidable(
    tx: TenantTransaction,
    command: Pick<DecideCommand, 'instanceId' | 'actor' | 'stepId' | 'outcome' | 'comment'>,
  ): Promise<void> {
    const comment = this.checkedComment(command.comment);
    const ref = await this.requireRef(tx, command.instanceId);
    const module = this.options.modules.forRecordType(ref.recordType);
    await module.assertCanRead(tx, { type: ref.recordType, id: ref.recordId }, command.actor);
    const { state } = await this.options.instances.load(tx, ref);
    const template = await this.options.templates.load(
      tx,
      state.templateKey,
      state.templateVersion,
    );
    assertDecisionAllowed(
      state,
      template.definition,
      {
        stepId: command.stepId,
        actorId: command.actor.userId,
        actingForId: await this.actingFor(
          tx,
          state,
          state.steps.find((step) => step.id === command.stepId),
          command.actor,
          command.outcome,
        ),
        actorOrganisationId: command.actor.organisationId,
        outcome: command.outcome,
        comment,
        signed: true,
      },
      await engineDeps(tx, this.clock.now(), this.options, this.newId),
    );
  }

  /**
   * Whose step this person takes as their delegate today, or null when they are a candidate
   * themselves or nobody's delegate. The person acted for is judged as of now, by the rule that
   * hands steps out: whoever may no longer decide lends nobody their step (ADR-0014 Q-3, R-7).
   * With an outcome, they must be able to record that one. A step of an earlier cycle carries the
   * template version it ran on, and is judged by it.
   */
  async actingFor(
    tx: TenantTransaction,
    state: WorkflowState,
    step:
      (Pick<StepState, 'key' | 'candidates'> & { readonly templateVersion?: number }) | undefined,
    actor: Pick<ActorContext, 'userId' | 'organisationId'>,
    outcome?: WorkflowDecisionOutcome,
  ): Promise<string | null> {
    const candidateIds = (step?.candidates ?? [])
      .filter((candidate) => candidate.organisationId === actor.organisationId)
      .map((candidate) => candidate.userId);
    if (candidateIds.length === 0 || candidateIds.includes(actor.userId)) {
      return null;
    }
    const today = dubaiDateOf(this.clock.now());
    const { delegations, options } = this;
    const links = await delegations.inForce(tx, actor.organisationId, today, state.templateKey);
    if (links.length === 0) {
      return null;
    }
    const { definition } = await options.templates.load(
      tx,
      state.templateKey,
      step?.templateVersion ?? state.templateVersion,
    );
    const entry = flattenSteps(definition).find((found) => found.step.key === step?.key);
    if (entry === undefined) {
      return null;
    }
    const isBarred = barredFrom(state, entry);
    // Cheap first: most people are nobody's delegate, and the eligibility read is not free.
    if (actingForOf(links, candidateIds, actor.userId, isBarred) === null) {
      return null;
    }
    const narrowed = outcome === undefined ? entry.step : onlyOutcome(entry.step, outcome);
    const eligible = await options.resolver.resolve(tx, narrowed, {
      recordType: state.recordType,
      instanceId: state.id,
      projectId: state.projectId,
      cycle: state.cycle,
      factsPublic: state.factsPublic,
    });
    const stillAllowed = new Set(eligible.map((candidate) => candidate.userId));
    return actingForOf(
      links,
      candidateIds.filter((id) => stillAllowed.has(id)),
      actor.userId,
      isBarred,
    );
  }

  /** Whether maker-checker keeps this person off the step, in whoever's name they would act. */
  async isBarred(
    tx: TenantTransaction,
    state: WorkflowState,
    stepKey: string,
    userId: string,
  ): Promise<boolean> {
    const { definition } = await this.options.templates.load(
      tx,
      state.templateKey,
      state.templateVersion,
    );
    const entry = flattenSteps(definition).find((found) => found.step.key === stepKey);
    return entry === undefined || barredFrom(state, entry)(userId);
  }

  async decide(tx: TenantTransaction, command: DecideCommand): Promise<WorkflowSnapshot> {
    const comment = this.checkedComment(command.comment);
    let detail: AuditDetail | undefined;
    const run = async (loaded: LoadedInstance, template: StoredTemplate, deps: EngineDeps) => {
      const step = loaded.state.steps.find((candidate) => candidate.id === command.stepId);
      const actingForId = await this.actingFor(
        tx,
        loaded.state,
        step,
        command.actor,
        command.outcome,
      );
      detail =
        actingForId === null
          ? undefined
          : { before: {}, after: { stepId: command.stepId, actingFor: actingForId } };
      return decideStep(
        loaded.state,
        template.definition,
        {
          stepId: command.stepId,
          actorId: command.actor.userId,
          actingForId,
          actorOrganisationId: command.actor.organisationId,
          outcome: command.outcome,
          signatureEventId: command.signatureEventId,
          expectedStepRowVersion: command.expectedStepRowVersion,
          comment,
        },
        deps,
      );
    };
    return this.mutate(tx, command, 'workflow.decide', run, 'pinned', () => detail);
  }

  /**
   * An assignee asks the submitter something (ADR-0014 D3). Not a decision. The module calls this
   * from its own route, which has authorised the assignee as for a decision.
   */
  async requestClarification(
    tx: TenantTransaction,
    command: ClarificationRequestCommand,
  ): Promise<WorkflowSnapshot> {
    const question = this.checkedText('comment', command.comment);
    let actingForId: string | null = null;
    const ask = async (loaded: LoadedInstance, template: StoredTemplate, deps: EngineDeps) => {
      const step = loaded.state.steps.find((candidate) => candidate.id === command.stepId);
      actingForId = await this.actingFor(tx, loaded.state, step, command.actor);
      return requestClarification(
        loaded.state,
        template.definition,
        {
          stepId: command.stepId,
          actorId: command.actor.userId,
          actingForId,
          actorOrganisationId: command.actor.organisationId,
          expectedStepRowVersion: command.expectedStepRowVersion,
          comment: question.text,
        },
        deps,
      );
    };
    return this.mutate(tx, command, 'workflow.clarification_requested', ask, 'pinned', () => ({
      before: {},
      after: {
        stepId: command.stepId,
        questionSha256: question.sha256,
        ...(actingForId === null ? {} : { actingFor: actingForId }),
      },
    }));
  }

  /** The module calls this when the submitter answers: the same step and cycle go on. */
  async reply(
    tx: TenantTransaction,
    command: ClarificationReplyCommand,
  ): Promise<WorkflowSnapshot> {
    return this.mutate(
      tx,
      command,
      'workflow.clarification_answered',
      (loaded, template, deps) =>
        Promise.resolve(
          answerClarification(
            loaded.state,
            {
              stepId: command.stepId,
              actorId: command.actor.userId,
              actorOrganisationId: command.actor.organisationId,
              expectedStepRowVersion: command.expectedStepRowVersion,
              replyRef: command.replyRef,
            },
            template.definition,
            deps,
          ),
        ),
      'pinned',
      () => ({ before: {}, after: { stepId: command.stepId, replyRef: command.replyRef } }),
    );
  }

  /**
   * Resolves the role of one open or unassignable step again (ADR-0014 D2): whoever holds it now
   * takes the step. Nobody is picked by hand. The caller authorises `approval_step:reassign`.
   */
  async reassign(tx: TenantTransaction, command: ReassignCommand): Promise<WorkflowSnapshot> {
    const reason = this.checkedText('reason', command.reason);
    let detail: AuditDetail | undefined;
    return this.mutate(
      tx,
      command,
      'workflow.reassigned',
      async (loaded, template, deps) => {
        const transition = await reassignStep(
          loaded.state,
          template.definition,
          {
            stepId: command.stepId,
            expectedStepRowVersion: command.expectedStepRowVersion,
            neutral: command.neutral,
          },
          deps,
        );
        const usersOf = (state: typeof loaded.state): string[] =>
          state.steps
            .find((step) => step.id === command.stepId)
            ?.candidates.map((candidate) => candidate.userId) ?? [];
        const [from, to] = [usersOf(loaded.state), usersOf(transition.state)];
        await this.options.instances.appendReassignment(tx, loaded.key, command.stepId, {
          at: deps.now.toISOString(),
          by: command.actor.userId,
          organisationId: command.actor.organisationId,
          reason: reason.text,
          from,
          to,
        });
        detail = {
          before: { candidates: from },
          after: { stepId: command.stepId, candidates: to, reasonSha256: reason.sha256 },
        };
        return transition;
      },
      'pinned',
      () => detail,
    );
  }

  /** Every decision of every cycle of an instance, oldest first, for a module's own response. */
  async decisionsOf(tx: TenantTransaction, instanceId: string): Promise<WorkflowDecision[]> {
    const { state } = await this.get(tx, instanceId);
    return state.decisions.map((decision) => ({
      stepId: decision.stepId,
      stepKey: decision.stepKey,
      cycle: decision.cycle,
      outcome: decision.outcome,
      actorUserId: decision.actorId,
      organisationId: decision.actorOrganisationId,
      decidedAt: decision.decidedAt.toISOString(),
      hasComment: decision.comment !== null,
      comment: decision.comment,
    }));
  }

  /** The route has checked this already; a module's call is checked here. */
  private checkedComment(comment: string | undefined): string | undefined {
    return comment === undefined ? undefined : this.checkedText('comment', comment).text;
  }

  /** Free text as it is stored: the one form, its hash, and no amount of money. */
  private checkedText(field: 'comment' | 'reason', raw: string): DecisionComment {
    const checked = decisionComment(raw);
    this.options.moneyGuard.check(field, checked.text);
    return checked;
  }

  async recall(tx: TenantTransaction, command: InstanceCommand): Promise<WorkflowSnapshot> {
    return this.mutate(tx, command, 'workflow.recall', (loaded, template, deps) =>
      Promise.resolve(recallWorkflow(loaded.state, template.definition, command.actor, deps)),
    );
  }

  async withdraw(tx: TenantTransaction, command: InstanceCommand): Promise<WorkflowSnapshot> {
    return this.mutate(tx, command, 'workflow.withdraw', (loaded, template, deps) =>
      Promise.resolve(withdrawReturned(loaded.state, template.definition, command.actor, deps)),
    );
  }

  /**
   * Opens cycle n+1 on the THEN-CURRENT published template version (ADR-0014 D3): a record returned
   * for days follows today's rules, and the caller cannot pick an older, weaker version. Only a
   * member of the submitting organisation may resubmit; whoever does becomes the cycle's submitter.
   */
  async resubmit(tx: TenantTransaction, command: ResubmitCommand): Promise<WorkflowSnapshot> {
    return this.mutate(
      tx,
      command,
      'workflow.resubmit',
      (loaded, template, deps) => {
        if (command.actor.organisationId !== loaded.state.submitterOrganisationId) {
          throw new WorkflowRuleError(
            WORKFLOW_RULES.notSubmitter,
            'Only the submitting organisation can resubmit this record.',
          );
        }
        return resubmitWorkflow(
          loaded.state,
          template.definition,
          {
            templateVersion: template.version,
            submitterId: command.actor.userId,
            submitterOrganisationId: command.actor.organisationId,
            factsPublic: command.factsPublic,
            commercial: command.commercial,
            extraConstraints: command.extraConstraints,
            deemedProvision: command.deemedProvision,
          },
          deps,
        );
      },
      'latest',
    );
  }

  /**
   * Closes an open or returned instance as `withdrawn` by the system (ADR-0014 D1): no person's
   * decision is faked. Only the module that registered the record type calls this. It records who
   * asked, and why, in its own audit event.
   */
  async systemWithdraw(
    tx: TenantTransaction,
    command: SystemWithdrawCommand,
  ): Promise<WorkflowSnapshot> {
    assertOutsideHook();
    const ref = await this.requireRef(tx, command.instanceId);
    const module = this.options.modules.forRecordType(ref.recordType);
    await module.lockRecord(tx, { type: ref.recordType, id: ref.recordId });
    const loaded = await this.options.instances.loadForUpdate(tx, ref, { wait: true });
    const template = await this.options.templates.load(
      tx,
      loaded.state.templateKey,
      loaded.state.templateVersion,
    );
    const now = this.clock.now();
    const transition = withdrawBySystem(
      loaded.state,
      template.definition,
      command.reasonCode,
      await engineDeps(tx, now, this.options, this.newId),
    );
    await this.options.instances.save(tx, loaded.key, loaded.state, transition.state, null, now);
    await this.finisher.finish(tx, {
      module,
      definition: template.definition,
      key: loaded.key,
      before: loaded.state,
      transition,
      actor: { type: 'system' },
      action: 'workflow.withdrawn_by_system',
    });
    return { recordClass: loaded.key.recordClass, state: transition.state };
  }

  /**
   * Fires one due timer as the scope it was created under (`withScope` of the timer's own scope
   * columns). Idempotent: a timer that already fired or was cancelled changes nothing. A timer
   * whose scope has lost access to the instance fails closed (`no_access`) and is left alone.
   * `held.accessLost` says an earlier try was refused that way; the tick's queue reports it, because
   * the application cannot read the bookkeeping. It is required, so no caller can leave it out and
   * have a deemed outcome granted that should be withheld.
   */
  async fireTimer(
    tx: TenantTransaction,
    timerId: string,
    held: {
      readonly accessLost: boolean;
      /** Reads the mark again once the record is locked, so that a newer one is not missed. */
      readonly recheck?: () => Promise<boolean>;
      /** Told why, when a deemed outcome is withheld. */
      readonly onWithheld?: (reason: DeemedWithheldReason) => void;
    },
  ): Promise<TimerOutcome> {
    assertOutsideHook();
    const timer = await readTimer(tx, timerId);
    if (timer === null) {
      return 'no_access';
    }
    if (timer.status !== 'pending') {
      return 'not_pending';
    }
    const now = await (this.options.timerTime ?? databaseTime)(tx);
    if (timer.fireAt.getTime() > now.getTime()) {
      return 'not_due';
    }
    const ref = await this.options.instances.findById(tx, timer.instanceId);
    if (ref === null) {
      return 'no_access';
    }
    const module = this.options.modules.forRecordType(ref.recordType);
    await module.lockRecord(tx, { type: ref.recordType, id: ref.recordId });
    let loaded: LoadedInstance;
    try {
      loaded = await this.options.instances.loadForUpdate(tx, ref, { wait: false });
    } catch (error) {
      if (error instanceof InstanceBusyError) {
        return 'busy';
      }
      throw error;
    }
    // A concurrent call may have fired it while this one waited for the record lock.
    if (!loaded.state.timers.some((held) => held.id === timerId && held.status === 'pending')) {
      return 'not_pending';
    }
    const template = await this.options.templates.load(
      tx,
      loaded.state.templateKey,
      loaded.state.templateVersion,
    );
    const accessLost = held.accessLost || (await held.recheck?.()) === true;
    const transition = await fireTimerTransition(
      loaded.state,
      template.definition,
      timerId,
      await engineDeps(tx, now, this.options, this.newId),
      { accessLost, withheldBefore: this.options.deemedWithheldBefore },
    );
    const withheld = transition.effects.find((effect) => effect.type === 'deemed_withheld');
    await this.options.instances.save(
      tx,
      loaded.key,
      loaded.state,
      transition.state,
      timer.scope,
      now,
    );
    await this.finisher.finish(tx, {
      module,
      definition: template.definition,
      key: loaded.key,
      before: loaded.state,
      transition,
      actor: { type: 'system' },
      action: withheld === undefined ? 'workflow.timer_fired' : 'workflow.deemed_withheld',
      lateBySeconds: Math.floor((now.getTime() - timer.fireAt.getTime()) / 1000),
    });
    if (withheld === undefined) {
      return 'fired';
    }
    held.onWithheld?.(withheld.reason);
    return 'deemed_withheld';
  }

  /** The instance as the caller may see it (404 when hidden by RLS). */
  async get(tx: TenantTransaction, instanceId: string): Promise<WorkflowSnapshot> {
    const ref = await this.requireRef(tx, instanceId);
    const loaded = await this.options.instances.load(tx, ref);
    return { recordClass: loaded.key.recordClass, state: loaded.state };
  }

  private async mutate(
    tx: TenantTransaction,
    command: InstanceCommand,
    action: string,
    run: (
      loaded: LoadedInstance,
      template: StoredTemplate,
      deps: EngineDeps,
    ) => Promise<Transition> | Transition,
    templates: 'pinned' | 'latest' = 'pinned',
    detail?: () => AuditDetail | undefined,
  ): Promise<WorkflowSnapshot> {
    assertOutsideHook();
    const ref = await this.requireRef(tx, command.instanceId);
    const module = this.options.modules.forRecordType(ref.recordType);
    await module.lockRecord(tx, { type: ref.recordType, id: ref.recordId });
    await module.assertCanRead(tx, { type: ref.recordType, id: ref.recordId }, command.actor);
    const loaded = await this.options.instances.loadForUpdate(tx, ref, { wait: true });
    if (
      command.expectedRowVersion !== undefined &&
      command.expectedRowVersion !== loaded.state.rowVersion
    ) {
      throw new WorkflowRuleError(
        WORKFLOW_RULES.staleVersion,
        'The workflow changed since you read it.',
        {
          currentRowVersion: loaded.state.rowVersion,
        },
      );
    }
    // `pinned`: the version the cycle started on. `latest`: a resubmission, which opens a new cycle.
    const template = await this.options.templates.load(
      tx,
      loaded.state.templateKey,
      templates === 'pinned' ? loaded.state.templateVersion : undefined,
    );
    const now = this.clock.now();
    const transition = await run(
      loaded,
      template,
      await engineDeps(tx, now, this.options, this.newId),
    );
    await this.options.instances.save(
      tx,
      loaded.key,
      loaded.state,
      transition.state,
      timerScope(command.actor),
      now,
    );
    await this.finisher.finish(tx, {
      module,
      definition: template.definition,
      key: loaded.key,
      before: loaded.state,
      transition,
      actor: userActor(command.actor),
      resubmissionDueOn: (command as Partial<DecideCommand>).resubmissionDueOn,
      action,
      detail: detail?.(),
    });
    return { recordClass: loaded.key.recordClass, state: transition.state };
  }

  private async requireRef(tx: TenantTransaction, instanceId: string): Promise<InstanceRef> {
    const ref = await this.options.instances.findById(tx, instanceId);
    if (ref === null) {
      throw new WorkflowRuleError(WORKFLOW_RULES.notFound, 'The workflow instance was not found.');
    }
    return ref;
  }
}

/** The step as if it offered one outcome, to ask who may record that one. */
function onlyOutcome(step: StepDefinition, outcome: WorkflowDecisionOutcome): StepDefinition {
  const outcomes = step.outcomes.filter(
    (entry) => (typeof entry === 'string' ? entry : entry.outcome) === outcome,
  );
  // An outcome the step never offers is refused by name further on, not as a missing step.
  return outcomes.length === 0 ? step : { ...step, outcomes };
}
