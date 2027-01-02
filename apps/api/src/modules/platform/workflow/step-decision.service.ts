import { forbidden, notFound } from '../../../platform/authz/authz-errors.js';
import type { readProjectStage } from '../../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../../platform/authz/stage-check.js';
import type { ModuleSwitches } from '@pm/contracts';
import { decide, type Permission, type Principal, type ResourceContext } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import { ModuleDisabledError } from '../../../platform/modules/module-disabled.error.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { ReviewDrafts, WorkflowDecisionOutcome } from '@pm/contracts';
import { stepOutcomePermissions, type StepDefinition } from './domain/definition.js';
import { WorkflowRuleError } from './domain/errors.js';
import type { StepState, WorkflowState } from './domain/state.js';
import type { InstanceRef, InstanceRepository } from './persistence/instance-repository.js';
import type { TemplateRepository } from './persistence/template-repository.js';
import type { ActorContext, ModuleRegistry, RecordRef } from './ports.js';
import type { WorkflowEngineService } from './workflow-engine.service.js';

export interface StepDecisionRequest {
  readonly principal: Principal;
  readonly actor: ActorContext;
  /** From the path: the step must belong to this project. */
  readonly projectId: string;
  readonly stepId: string;
  readonly outcome: WorkflowDecisionOutcome;
  readonly comment?: string | undefined;
  /** `If-Match`: the step `row_version` the caller last saw. */
  readonly expectedStepRowVersion: number;
  readonly signatureEventId?: string | undefined;
  readonly resubmissionDueOn?: string | undefined;
  /** The review drafts the dialog showed. */
  readonly reviewDrafts?: ReviewDrafts | undefined;
}

/** Who asks to act on which step. Without an outcome the step's own permission decides. */
export type StepActionRequest = Pick<
  StepDecisionRequest,
  'principal' | 'actor' | 'projectId' | 'stepId'
> & { readonly outcome?: WorkflowDecisionOutcome | undefined };

/** A step this caller may decide with this outcome, and what the policy read to say so. */
export interface DecidableStep {
  readonly instanceId: string;
  readonly record: RecordRef;
  readonly step: StepState;
  readonly definition: StepDefinition;
  /** The permission the outcome needs. */
  readonly permission: Permission;
  readonly resource: ResourceContext;
  /** Whose step the caller takes as their delegate, or null in their own name. */
  readonly actingForUserId: string | null;
}

export interface StepDecisionDependencies {
  readonly engine: WorkflowEngineService;
  readonly instances: InstanceRepository;
  readonly templates: TemplateRepository;
  readonly modules: ModuleRegistry;
  readonly switches: Pick<ModuleSwitches, 'isRecordTypeEnabled'>;
  /** The stage of a project, read in the transaction of the decision. */
  readonly stageOf: typeof readProjectStage;
  readonly logger: Pick<PinoLogger, 'debug' | 'info' | 'error'>;
}

/**
 * A person's decision on one step (ADR-0014 D1, D6). The step names the permission, so the policy
 * is asked here, per outcome, and not by the route guard. A step the caller may not see answers
 * 404, exactly like one that does not exist. The engine then checks assignee, maker-checker and
 * version under its locks, in the same transaction.
 */
export class StepDecisionService {
  constructor(private readonly dependencies: StepDecisionDependencies) {}

  /**
   * Whether this caller may see the step and record this outcome on it. Also asked before a stored
   * answer is replayed, so a key outlives no role; a replayed step may belong to an earlier cycle.
   */
  async assertMayDecide(
    tx: TenantTransaction,
    request: StepDecisionRequest,
  ): Promise<DecidableStep> {
    return this.assertMayAct(tx, request);
  }

  /** As a decision, for a question to the submitter: whoever may decide the step may ask. */
  async assertMayAsk(tx: TenantTransaction, request: StepActionRequest): Promise<DecidableStep> {
    return this.assertMayAct(tx, request);
  }

  private async assertMayAct(
    tx: TenantTransaction,
    request: StepActionRequest,
  ): Promise<DecidableStep> {
    const { engine, instances } = this.dependencies;
    const instanceId = await instances.findInstanceIdByStep(tx, request.projectId, request.stepId);
    const ref = instanceId === null ? null : await instances.findById(tx, instanceId);
    if (ref === null) {
      this.logRefusal(request, 'RESOURCE_NOT_FOUND');
      throw notFound();
    }
    const { state } = await engine.get(tx, ref.id);
    return this.authorise(tx, request, ref, state);
  }

  /**
   * Whether a delegate could record some outcome on an open step today: their own permission and
   * the delegator's both allow it, and maker-checker keeps neither off. Asked to list work, so a
   * "no" is neither logged nor thrown.
   */
  async delegateMayRecord(
    tx: TenantTransaction,
    {
      state,
      step,
      actor,
      principal,
    }: {
      readonly state: WorkflowState;
      readonly step: StepState;
      readonly actor: Pick<ActorContext, 'userId' | 'organisationId'>;
      readonly principal: Principal;
    },
  ): Promise<boolean> {
    const { engine, modules } = this.dependencies;
    if (await engine.isBarred(tx, state, step.key, actor.userId)) return false;
    const record = { type: state.recordType, id: state.recordId };
    const attributes = await modules.forRecordType(state.recordType).policyResource(tx, record);
    const resource: ResourceContext = {
      ...attributes,
      tenantId: state.tenantId,
      projectId: state.projectId,
      id: step.id,
      makerUserIds: state.submitterIds,
      workflow: { openStep: { assigneeUserIds: [actor.userId], assigneeRoleIds: [] } },
    };
    const definition = await this.definitionOf(
      tx,
      state.templateKey,
      state.templateVersion,
      step.key,
    );
    for (const [outcome, permission] of stepOutcomePermissions(definition)) {
      const own = decide({ principal, permission: permission as Permission, resource });
      if (own.effect !== 'allow') continue;
      const lent = await engine.actingFor(
        tx,
        state,
        step,
        actor,
        outcome as WorkflowDecisionOutcome,
      );
      // The engine applies maker-checker to the person acted for too.
      if (lent !== null && !(await engine.isBarred(tx, state, step.key, lent))) return true;
    }
    return false;
  }

  /**
   * As `assertMayDecide`, and the caller may sign this decision too: `signature:create` on the same
   * step. The decision permission is the write action on the record that rule asks for.
   */
  async assertMaySign(tx: TenantTransaction, request: StepDecisionRequest): Promise<DecidableStep> {
    const decidable = await this.assertMayDecide(tx, request);
    const signing = decide({
      principal: request.principal,
      permission: 'signature:create',
      resource: decidable.resource,
    });
    this.logDecision(request, 'signature:create', decidable.step.id, signing);
    if (signing.effect !== 'allow') {
      throw signing.visibility === 'hidden' ? notFound() : forbidden();
    }
    return decidable;
  }

  /**
   * Refuses a decision that would close drafts its maker did not see. A signed decision asks this
   * under the engine's locks, before the signature is made.
   */
  async assertDraftsSeen(
    tx: TenantTransaction,
    request: StepDecisionRequest,
    { record }: Pick<DecidableStep, 'record'>,
  ): Promise<void> {
    const module = this.dependencies.modules.forRecordType(record.type);
    await module.assertDraftsSeen?.(tx, {
      record,
      stepId: request.stepId,
      seen: request.reviewDrafts,
    });
  }

  async decide(tx: TenantTransaction, request: StepDecisionRequest): Promise<StepState> {
    const decidable = await this.assertMayDecide(tx, request);
    const { instanceId } = decidable;
    await this.dependencies.engine.lockForDecision(tx, { instanceId, actor: request.actor });
    await this.assertDraftsSeen(tx, request, decidable);
    // One date for the hooks and the record: a second reading of the clock could give another.
    const module = this.dependencies.modules.forRecordType(decidable.record.type);
    const resubmissionDueOn =
      request.resubmissionDueOn ??
      (await module.proposeResubmissionDate?.(tx, {
        stepKey: decidable.step.key,
        outcome: request.outcome,
      }));
    try {
      const decided = await this.dependencies.engine.decide(tx, {
        actor: request.actor,
        instanceId,
        stepId: request.stepId,
        outcome: request.outcome,
        expectedStepRowVersion: request.expectedStepRowVersion,
        signatureEventId: request.signatureEventId,
        comment: request.comment,
        resubmissionDueOn,
      });
      const step = currentStep(decided.state, request.stepId);
      await this.recordTerms(tx, decided.state, step, { ...request, resubmissionDueOn });
      return step;
    } catch (error) {
      if (error instanceof WorkflowRuleError) {
        this.logRefusal(request, error.rule);
      }
      throw error;
    }
  }

  private async recordTerms(
    tx: TenantTransaction,
    state: WorkflowState,
    step: StepState,
    request: StepDecisionRequest,
  ): Promise<void> {
    const { outcome, resubmissionDueOn } = request;
    const module = this.dependencies.modules.forRecordType(state.recordType);
    if (module.recordTerms === undefined) {
      if (resubmissionDueOn === undefined) return;
      throw new RequestValidationError([
        { path: 'resubmissionDueOn', message: 'NOT_ASKED_FOR_THIS_RECORD' },
      ]);
    }
    await module.recordTerms(tx, {
      instanceId: state.id,
      cycle: state.cycle,
      stepKey: step.key,
      outcome,
      resubmissionDueOn,
    });
  }

  private async authorise(
    tx: TenantTransaction,
    request: StepActionRequest,
    ref: InstanceRef,
    state: WorkflowState,
  ): Promise<DecidableStep> {
    // Before the module is looked up: a switched-off module is not loaded and cannot be asked.
    if (!this.dependencies.switches.isRecordTypeEnabled(state.recordType)) {
      this.logRefusal(request, 'MODULE_DISABLED');
      throw new ModuleDisabledError();
    }
    const module = this.dependencies.modules.forRecordType(state.recordType);
    const record = { type: state.recordType, id: state.recordId };
    try {
      await module.assertCanRead(tx, record, request.actor);
    } catch (error) {
      this.logRefusal(request, 'RECORD_NOT_READABLE');
      // A module words its own 404: this one must read like that of a step that does not exist.
      throw error instanceof DomainError && error.status === 404 ? notFound() : error;
    }
    const found = await this.findStep(tx, ref, state, request.stepId);
    if (found === null) {
      this.logRefusal(request, 'RESOURCE_NOT_FOUND');
      throw notFound();
    }
    const { step, templateVersion } = found;
    const definition = await this.definitionOf(tx, state.templateKey, templateVersion, step.key);
    // The engine refuses an outcome the step does not allow; the step's own permission guards that answer.
    const outcomePermission =
      request.outcome === undefined
        ? undefined
        : stepOutcomePermissions(definition).get(request.outcome);
    const permission = (outcomePermission ?? definition.permission) as Permission;
    const actingFor = await this.dependencies.engine.actingFor(
      tx,
      state,
      { key: step.key, candidates: step.candidates, templateVersion },
      request.actor,
      // A question has no outcome; the step's own permission guards it.
      request.outcome,
    );
    const resource: ResourceContext = {
      ...(await module.policyResource(tx, record)),
      tenantId: state.tenantId,
      projectId: state.projectId,
      id: step.id,
      makerUserIds: state.submitterIds,
      workflow: {
        openStep: {
          // A person is assigned for one company, and may hold seats in others.
          assigneeUserIds: step.candidates
            .filter((candidate) => candidate.organisationId === request.actor.organisationId)
            .map((candidate) => candidate.userId)
            // A delegate is assigned for as long as the delegation runs; their own permissions decide.
            .concat(actingFor === null ? [] : [request.actor.userId]),
          assigneeRoleIds: [],
        },
      },
    };
    const decision = decide({ principal: request.principal, permission, resource });
    this.logDecision(request, permission, step.id, decision);
    const { logger } = this.dependencies;
    if (decision.effect !== 'allow') {
      throw decision.visibility === 'hidden' ? notFound() : forbidden();
    }
    // Only now: a caller who may not decide learns nothing about the stage.
    await assertStageAllows({
      principalId: request.principal.userId,
      permission,
      resource: { projectId: state.projectId, resourceType: state.recordType },
      readStage: (projectId) =>
        this.dependencies.stageOf(tx, { tenantId: state.tenantId, projectId }),
      logger,
    });
    return {
      instanceId: ref.id,
      record,
      step,
      definition,
      permission,
      resource,
      actingForUserId: actingFor,
    };
  }

  private logDecision(
    request: StepActionRequest,
    permission: Permission,
    stepId: string,
    decision: ReturnType<typeof decide>,
  ): void {
    this.dependencies.logger[decision.effect === 'allow' ? 'debug' : 'info'](
      {
        principalId: request.principal.userId,
        permission,
        resourceType: permission.split(':')[0],
        resourceId: stepId,
        effect: decision.effect,
        visibility: decision.visibility,
        reason: decision.reason,
      },
      'Authorization decision',
    );
  }

  /** A refusal that no policy decision produced, in the same shape as one that did. */
  private logRefusal(request: StepActionRequest, reason: string): void {
    this.dependencies.logger.info(
      {
        principalId: request.principal.userId,
        resourceType: 'workflow_step',
        resourceId: request.stepId,
        effect: 'deny',
        reason,
      },
      'Authorization decision',
    );
  }

  /** A step of the current cycle, or of an earlier one, with the template version it ran on. */
  private async findStep(
    tx: TenantTransaction,
    ref: InstanceRef,
    state: WorkflowState,
    stepId: string,
  ): Promise<{ readonly step: StepState; readonly templateVersion: number } | null> {
    const current = state.steps.find((candidate) => candidate.id === stepId);
    return current === undefined
      ? this.dependencies.instances.findStep(tx, ref, stepId)
      : { step: current, templateVersion: state.templateVersion };
  }

  private async definitionOf(
    tx: TenantTransaction,
    templateKey: string,
    version: number,
    stepKey: string,
  ): Promise<StepDefinition> {
    const template = await this.dependencies.templates.load(tx, templateKey, version);
    const definition = template.definition.stages
      .flatMap((stage) => ('step' in stage ? [stage.step] : stage.group.steps))
      .find((candidate) => candidate.key === stepKey);
    if (definition === undefined) {
      throw new Error(`Step ${stepKey} is not in template ${templateKey} v${String(version)}.`);
    }
    return definition;
  }
}

/** The step the engine has just decided, which is one of the current cycle. */
function currentStep(state: WorkflowState, stepId: string): StepState {
  const step = state.steps.find((candidate) => candidate.id === stepId);
  if (step === undefined) {
    throw notFound();
  }
  return step;
}
