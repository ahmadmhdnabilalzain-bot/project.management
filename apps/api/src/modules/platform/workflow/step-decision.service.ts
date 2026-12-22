import { PROBLEM_CODES } from '@pm/contracts';
import { decide, type Permission, type Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import { stepOutcomePermissions } from './domain/definition.js';
import type { StepState, WorkflowState } from './domain/state.js';
import type { InstanceRepository } from './persistence/instance-repository.js';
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
}

const notFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');
const forbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

/**
 * A person's decision on one step (ADR-0014 D1, D6). The step names the permission, so the policy
 * is asked here, per outcome, and not by the route guard. A step the caller may not see answers
 * 404, exactly like one that does not exist. The engine then checks assignee, maker-checker and
 * version under its locks, in the same transaction.
 */
export class StepDecisionService {
  constructor(private readonly dependencies: StepDecisionDependencies) {}

  /**
   * Whether this caller may see the step and record this outcome on it, now. Also asked before a
   * stored answer is replayed, so a key outlives no role. Returns the instance that holds the step.
   */
  async assertMayDecide(tx: TenantTransaction, request: StepDecisionRequest): Promise<string> {
    const { engine, instances } = this.dependencies;
    const instanceId = await instances.findInstanceIdByStep(tx, request.projectId, request.stepId);
    if (instanceId === null) {
      throw notFound();
    }
    const { state } = await engine.get(tx, instanceId);
    await this.authorise(tx, request, state);
    return instanceId;
  }

  async decide(tx: TenantTransaction, request: StepDecisionRequest): Promise<StepState> {
    const { engine } = this.dependencies;
    const instanceId = await this.assertMayDecide(tx, request);
    // After authorisation, so that the answer tells an outsider nothing about the step.
    if (OUTCOMES_NEEDING_TEXT.has(request.outcome)) {
      throw new DomainError(
        PROBLEM_CODES.decisionCommentUnavailable,
        422,
        'This outcome needs a written reason, and decision comments are not available yet.',
      );
    }
    const decided = await engine.decide(tx, {
      actor: request.actor,
      instanceId,
      stepId: request.stepId,
      outcome: request.outcome,
      expectedStepRowVersion: request.expectedStepRowVersion,
      signatureEventId: request.signatureEventId,
    });
    return stepOf(decided.state, request.stepId);
  }

  private async authorise(
    tx: TenantTransaction,
    request: StepDecisionRequest,
    state: WorkflowState,
  ): Promise<void> {
    const module = this.dependencies.modules.forRecordType(state.recordType);
    const record = { type: state.recordType, id: state.recordId };
    await module.assertCanRead(tx, record, request.actor);
    const step = stepOf(state, request.stepId);
    const template = await this.dependencies.templates.load(
      tx,
      state.templateKey,
      state.templateVersion,
    );
    const definition = template.definition.stages
      .flatMap((stage) => ('step' in stage ? [stage.step] : stage.group.steps))
      .find((candidate) => candidate.key === step.key);
    if (definition === undefined) {
      throw new Error(`Step ${step.key} is not in template ${state.templateKey}.`);
    }
    const decision = decide({
      principal: request.principal,
      // The engine refuses an outcome the step does not allow; the step's own permission guards that answer.
      permission: (stepOutcomePermissions(definition).get(request.outcome) ??
        definition.permission) as Permission,
      resource: {
        ...(await module.policyResource(tx, record)),
        tenantId: state.tenantId,
        projectId: state.projectId,
        id: step.id,
        makerUserIds: state.submitterIds,
        workflow: {
          openStep: {
            assigneeUserIds: step.candidates.map((candidate) => candidate.userId),
            assigneeRoleIds: [],
          },
        },
      },
    });
    if (decision.effect !== 'allow') {
      throw decision.visibility === 'hidden' ? notFound() : forbidden();
    }
  }
}

/** A step of an earlier cycle is history: only the current cycle's steps can be decided. */
function stepOf(state: WorkflowState, stepId: string): StepState {
  const step = state.steps.find((candidate) => candidate.id === stepId);
  if (step === undefined) {
    throw notFound();
  }
  return step;
}
