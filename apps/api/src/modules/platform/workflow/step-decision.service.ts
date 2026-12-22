import { forbidden, notFound } from '../../../platform/authz/authz-errors.js';
import type { readProjectStage } from '../../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../../platform/authz/stage-check.js';
import { type ModuleSwitches, PROBLEM_CODES } from '@pm/contracts';
import { decide, type Permission, type Principal } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import { ModuleDisabledError } from '../../../platform/modules/module-disabled.error.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import { stepOutcomePermissions, type StepDefinition } from './domain/definition.js';
import { WorkflowRuleError } from './domain/errors.js';
import type { StepState, WorkflowState } from './domain/state.js';
import type { InstanceRef, InstanceRepository } from './persistence/instance-repository.js';
import type { TemplateRepository } from './persistence/template-repository.js';
import type { ActorContext, ModuleRegistry } from './ports.js';
import type { WorkflowEngineService } from './workflow-engine.service.js';

/**
 * Outcomes that may not be recorded without a written reason. Nothing stores that text yet, so they
 * are refused rather than recorded without it (ADR-0014 D1 amendment).
 */
const OUTCOMES_NEEDING_TEXT: ReadonlySet<WorkflowDecisionOutcome> = new Set([
  'approved_with_comments',
  'revise_and_resubmit',
  'rejected',
]);

export interface StepDecisionRequest {
  readonly principal: Principal;
  readonly actor: ActorContext;
  /** From the path: the step must belong to this project. */
  readonly projectId: string;
  readonly stepId: string;
  readonly outcome: WorkflowDecisionOutcome;
  /** `If-Match`: the step `row_version` the caller last saw. */
  readonly expectedStepRowVersion: number;
  readonly signatureEventId?: string | undefined;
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
   * Returns the instance that holds the step.
   */
  async assertMayDecide(tx: TenantTransaction, request: StepDecisionRequest): Promise<string> {
    const { engine, instances } = this.dependencies;
    const instanceId = await instances.findInstanceIdByStep(tx, request.projectId, request.stepId);
    const ref = instanceId === null ? null : await instances.findById(tx, instanceId);
    if (ref === null) {
      this.logRefusal(request, 'RESOURCE_NOT_FOUND');
      throw notFound();
    }
    const { state } = await engine.get(tx, ref.id);
    await this.authorise(tx, request, ref, state);
    return ref.id;
  }

  async decide(tx: TenantTransaction, request: StepDecisionRequest): Promise<StepState> {
    const instanceId = await this.assertMayDecide(tx, request);
    try {
      const decided = await this.dependencies.engine.decide(tx, {
        actor: request.actor,
        instanceId,
        stepId: request.stepId,
        outcome: request.outcome,
        expectedStepRowVersion: request.expectedStepRowVersion,
        signatureEventId: request.signatureEventId,
        // The engine asks after its own checks, so a decided step is reported as such first.
        assertRecordable: () => {
          assertReasonNotNeeded(request.outcome);
        },
      });
      return currentStep(decided.state, request.stepId);
    } catch (error) {
      if (error instanceof WorkflowRuleError) {
        this.logRefusal(request, error.rule);
      }
      throw error;
    }
  }

  private async authorise(
    tx: TenantTransaction,
    request: StepDecisionRequest,
    ref: InstanceRef,
    state: WorkflowState,
  ): Promise<void> {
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
    const permission = (stepOutcomePermissions(definition).get(request.outcome) ??
      definition.permission) as Permission;
    const decision = decide({
      principal: request.principal,
      permission,
      resource: {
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
              .map((candidate) => candidate.userId),
            assigneeRoleIds: [],
          },
        },
      },
    });
    const fields = {
      principalId: request.principal.userId,
      permission,
      resourceType: permission.split(':')[0],
      resourceId: step.id,
      effect: decision.effect,
      visibility: decision.visibility,
      reason: decision.reason,
    };
    const { logger, switches } = this.dependencies;
    const hidden = decision.effect !== 'allow' && decision.visibility === 'hidden';
    // Only a caller who may know of the record learns that its module is off.
    if (!hidden && !switches.isRecordTypeEnabled(state.recordType)) {
      logger.info(
        { ...fields, effect: 'deny', reason: 'MODULE_DISABLED' },
        'Authorization decision',
      );
      throw new ModuleDisabledError();
    }
    logger[decision.effect === 'allow' ? 'debug' : 'info'](fields, 'Authorization decision');
    if (decision.effect !== 'allow') {
      throw hidden ? notFound() : forbidden();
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
  }

  /** A refusal that no policy decision produced, in the same shape as one that did. */
  private logRefusal(request: StepDecisionRequest, reason: string): void {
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

function assertReasonNotNeeded(outcome: WorkflowDecisionOutcome): void {
  if (OUTCOMES_NEEDING_TEXT.has(outcome)) {
    throw new DomainError(
      PROBLEM_CODES.decisionCommentUnavailable,
      422,
      'This outcome needs a written reason, and decision comments are not available yet.',
    );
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
