import type { ModuleSwitches } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import { forbidden, notFound } from '../../../platform/authz/authz-errors.js';
import type { readProjectStage } from '../../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../../platform/authz/stage-check.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { ModuleDisabledError } from '../../../platform/modules/module-disabled.error.js';
import type { StepState } from './domain/state.js';
import type { InstanceRepository } from './persistence/instance-repository.js';
import type { ActorContext, ModuleRegistry, RecordRef, StepRedating } from './ports.js';
import type { WorkflowEngineService } from './workflow-engine.service.js';

export interface StepRedateRequest {
  readonly principal: Principal;
  readonly actor: ActorContext;
  /** From the path: the step must belong to this project. */
  readonly projectId: string;
  readonly stepId: string;
  readonly dueOn: string;
  readonly reason: string;
  /** `If-Match`: the step `row_version` the caller last saw. */
  readonly expectedStepRowVersion: number;
}

export interface StepRedateDependencies {
  readonly engine: Pick<WorkflowEngineService, 'get' | 'redate'>;
  readonly instances: Pick<InstanceRepository, 'findInstanceIdByStep' | 'findById'>;
  readonly modules: ModuleRegistry;
  readonly switches: Pick<ModuleSwitches, 'isRecordTypeEnabled'>;
  readonly stageOf: typeof readProjectStage;
  readonly logger: Pick<PinoLogger, 'debug' | 'info' | 'error'>;
}

interface Redatable {
  readonly instanceId: string;
  readonly record: RecordRef;
  readonly redating: StepRedating;
}

/**
 * Moving the due date of a step (engine request E-1). The engine knows no rule for who may: the
 * module of the record answers that, and a record type without such a rule keeps its dates.
 */
export class StepRedateService {
  constructor(private readonly dependencies: StepRedateDependencies) {}

  /** Also asked before a stored answer is replayed. */
  async assertMayRedate(tx: TenantTransaction, request: StepRedateRequest): Promise<Redatable> {
    const { engine, instances, switches, modules, logger } = this.dependencies;
    const instanceId = await instances.findInstanceIdByStep(tx, request.projectId, request.stepId);
    const ref = instanceId === null ? null : await instances.findById(tx, instanceId);
    if (ref === null) throw notFound();
    const { state } = await engine.get(tx, ref.id);
    if (!switches.isRecordTypeEnabled(state.recordType)) throw new ModuleDisabledError();
    const module = modules.forRecordType(state.recordType);
    const record = { type: state.recordType, id: state.recordId };
    try {
      await module.assertCanRead(tx, record, request.actor);
    } catch (error) {
      throw error instanceof DomainError && error.status === 404 ? notFound() : error;
    }
    const step = state.steps.find((candidate) => candidate.id === request.stepId);
    if (step === undefined) throw notFound();
    const organisations = new Set(step.candidates.map((candidate) => candidate.organisationId));
    const [organisationId] = organisations;
    const { redating } = module;
    if (redating === undefined || organisationId === undefined || organisations.size > 1) {
      logger.info(
        { principalId: request.principal.userId, resourceId: step.id, effect: 'deny' },
        'Authorization decision',
      );
      throw forbidden();
    }
    const permission = await redating.assertMayRedate(
      tx,
      record,
      { key: step.key, projectId: state.projectId, organisationId },
      request.principal,
    );
    await assertStageAllows({
      principalId: request.principal.userId,
      permission,
      resource: { projectId: state.projectId, resourceType: state.recordType },
      readStage: (projectId) =>
        this.dependencies.stageOf(tx, { tenantId: state.tenantId, projectId }),
      logger,
    });
    return { instanceId: ref.id, record, redating };
  }

  /** The engine moves the date under its locks; the module then keeps the change, or refuses it. */
  async redate(tx: TenantTransaction, request: StepRedateRequest): Promise<StepState> {
    const { instanceId, record, redating } = await this.assertMayRedate(tx, request);
    const { actor, stepId, dueOn, reason, expectedStepRowVersion } = request;
    const change = { actor, instanceId, stepId, dueOn, reason };
    const { state } = await this.dependencies.engine.redate(tx, {
      ...change,
      expectedStepRowVersion,
    });
    await redating.recordRedate(tx, { ...change, record });
    const step = state.steps.find((candidate) => candidate.id === stepId);
    if (step === undefined) throw notFound();
    return step;
  }
}
