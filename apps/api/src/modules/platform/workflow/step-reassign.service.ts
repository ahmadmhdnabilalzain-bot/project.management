import { forbidden, notFound } from '../../../platform/authz/authz-errors.js';
import type { readProjectStage } from '../../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../../platform/authz/stage-check.js';
import type { ModuleSwitches } from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import { companyRolesFor, decide, type Permission, type Principal } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import type { ParticipationRepository } from '../../auth-session/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { recordPartyGrant } from '../../../platform/grants/record-party-grant.schema.js';
import { ModuleDisabledError } from '../../../platform/modules/module-disabled.error.js';
import { WorkflowRuleError } from './domain/errors.js';
import type { StepState, WorkflowState } from './domain/state.js';
import type { InstanceRef, InstanceRepository } from './persistence/instance-repository.js';
import type { TemplateRepository } from './persistence/template-repository.js';
import type { ActorContext, AssigneeResolver, ModuleRegistry } from './ports.js';
import type { WorkflowEngineService } from './workflow-engine.service.js';

const PERMISSION: Permission = 'approval_step:reassign';

/** The principal with the company role the host's administrator holds outside any seat. */
const asHostAdmin = (principal: Principal): Principal => ({
  ...principal,
  hostTenant: true,
  assignments: [
    ...principal.assignments,
    { roleId: 'tenant_admin', scope: { level: 'tenant' as const } },
  ],
});

export interface StepReassignRequest {
  readonly principal: Principal;
  readonly actor: ActorContext;
  /** From the path: the step must belong to this project. */
  readonly projectId: string;
  readonly stepId: string;
  readonly reason: string;
  /** `If-Match`: the step `row_version` the caller last saw. */
  readonly expectedStepRowVersion: number;
}

export interface StepReassignDependencies {
  readonly engine: WorkflowEngineService;
  readonly instances: InstanceRepository;
  readonly templates: TemplateRepository;
  readonly modules: ModuleRegistry;
  readonly resolver: AssigneeResolver;
  readonly companies: Pick<ParticipationRepository, 'findCompanyGrant'>;
  readonly switches: Pick<ModuleSwitches, 'isRecordTypeEnabled'>;
  readonly stageOf: typeof readProjectStage;
  readonly logger: Pick<PinoLogger, 'debug' | 'info' | 'error'>;
}

/** Who may reassign, as `assertMayReassign` found them. */
export interface Reassigner {
  readonly instanceId: string;
  /** Not of the step's company: the host's administrator, who learns nothing about its staff. */
  readonly outsider: boolean;
}

/**
 * Resolving a step's role again (ADR-0014 D2). A step is reassigned only by its own company, by a
 * holder of `approval_step:reassign`, or by the host's administrator, who restarts a stuck step and
 * never for a record the host submitted or holds now. So the company whose record is under review never touches
 * another company's step. The engine then checks the version and the rules under its locks.
 */
export class StepReassignService {
  constructor(private readonly dependencies: StepReassignDependencies) {}

  /** Also asked before a stored answer is replayed. */
  async assertMayReassign(
    tx: TenantTransaction,
    request: StepReassignRequest,
  ): Promise<Reassigner> {
    const { engine, instances, switches, modules, logger } = this.dependencies;
    const instanceId = await instances.findInstanceIdByStep(tx, request.projectId, request.stepId);
    const ref = instanceId === null ? null : await instances.findById(tx, instanceId);
    if (ref === null) {
      this.logRefusal(request, 'RESOURCE_NOT_FOUND');
      throw notFound();
    }
    const { state } = await engine.get(tx, ref.id);
    if (!switches.isRecordTypeEnabled(state.recordType)) {
      this.logRefusal(request, 'MODULE_DISABLED');
      throw new ModuleDisabledError();
    }
    const module = modules.forRecordType(state.recordType);
    const record = { type: state.recordType, id: state.recordId };
    try {
      await module.assertCanRead(tx, record, request.actor);
    } catch (error) {
      this.logRefusal(request, 'RECORD_NOT_READABLE');
      throw error instanceof DomainError && error.status === 404 ? notFound() : error;
    }
    if (await this.holdsCopyOnly(tx, record, request.actor.organisationId)) {
      // A `copy` grant reads and never writes (row policies), whatever the person's role.
      this.logRefusal(request, 'COMPANY_ONLY_READS_THE_RECORD');
      throw forbidden();
    }
    const step = await this.findStep(tx, ref, state, request.stepId);
    const organisationId = await this.organisationOf(tx, state, step);
    const { ownerOrgId: recordOwner, ...attributes } = await module.policyResource(tx, record);
    const hostAdmin = await this.isHostAdmin(tx, request, state, recordOwner);
    const decision = decide({
      principal: hostAdmin ? asHostAdmin(request.principal) : request.principal,
      permission: PERMISSION,
      resource: {
        ...attributes,
        // The own-organisation limit is read against the company of the step: it is what is managed.
        ...(organisationId === undefined ? {} : { ownerOrgId: organisationId }),
        tenantId: state.tenantId,
        projectId: state.projectId,
        id: step.id,
        makerUserIds: state.submitterIds,
      },
    });
    const fields = {
      principalId: request.principal.userId,
      permission: PERMISSION,
      resourceType: 'approval_step',
      resourceId: step.id,
      effect: decision.effect,
      visibility: decision.visibility,
      reason: decision.reason,
    };
    logger[decision.effect === 'allow' ? 'debug' : 'info'](fields, 'Authorization decision');
    if (decision.effect !== 'allow') {
      throw decision.visibility === 'hidden' ? notFound() : forbidden();
    }
    const outsider = request.actor.organisationId !== organisationId;
    if (outsider && !hostAdmin) {
      this.logRefusal(request, 'NOT_THE_COMPANY_OF_THE_STEP');
      throw forbidden();
    }
    await assertStageAllows({
      principalId: request.principal.userId,
      permission: PERMISSION,
      resource: { projectId: state.projectId, resourceType: state.recordType },
      readStage: (projectId) =>
        this.dependencies.stageOf(tx, { tenantId: state.tenantId, projectId }),
      logger,
    });
    return { instanceId: ref.id, outsider };
  }

  async reassign(tx: TenantTransaction, request: StepReassignRequest): Promise<StepState> {
    const { instanceId, outsider } = await this.assertMayReassign(tx, request);
    try {
      const { state } = await this.dependencies.engine.reassign(tx, {
        actor: request.actor,
        instanceId,
        stepId: request.stepId,
        expectedStepRowVersion: request.expectedStepRowVersion,
        reason: request.reason,
        neutral: outsider,
      });
      const step = state.steps.find((candidate) => candidate.id === request.stepId);
      if (step === undefined) throw notFound();
      return step;
    } catch (error) {
      if (error instanceof WorkflowRuleError) {
        this.logRefusal(request, error.rule);
      }
      throw error;
    }
  }

  /** Only a GRT record has grants; a company holds at most one on it. */
  private async holdsCopyOnly(
    tx: TenantTransaction,
    record: { readonly type: string; readonly id: string },
    organisationId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ role: recordPartyGrant.grantRole })
      .from(recordPartyGrant)
      .where(
        and(
          eq(recordPartyGrant.recordType, record.type),
          eq(recordPartyGrant.recordId, record.id),
          eq(recordPartyGrant.orgId, organisationId),
        ),
      );
    return rows[0]?.role === 'copy';
  }

  /**
   * The `tenant_admin` of the host company, acting for it, on a record the host neither submitted
   * nor holds: a hand-over moves the record and not the cycle's submitter. A company role is held
   * in the company and never on a seat, so it is read here.
   */
  private async isHostAdmin(
    tx: TenantTransaction,
    request: StepReassignRequest,
    state: WorkflowState,
    recordOwnerOrgId: string | undefined,
  ): Promise<boolean> {
    const { organisationId, userId } = request.actor;
    if (organisationId === state.submitterOrganisationId) return false;
    if (organisationId === recordOwnerOrgId) return false;
    const grant = await this.dependencies.companies.findCompanyGrant(tx, userId, organisationId);
    return companyRolesFor(grant?.tenantOwned === true, grant?.roleKeys ?? []).includes(
      'tenant_admin',
    );
  }

  private async findStep(
    tx: TenantTransaction,
    ref: InstanceRef,
    state: WorkflowState,
    stepId: string,
  ): Promise<StepState> {
    const current = state.steps.find((candidate) => candidate.id === stepId);
    // A step of an earlier cycle is found for the check of who asks; the engine then answers 404.
    const found =
      current ?? (await this.dependencies.instances.findStep(tx, ref, stepId))?.step ?? null;
    if (found === null) throw notFound();
    return found;
  }

  /**
   * The one company the step is for, or undefined when it cannot be told. A step that opened for
   * nobody is asked of the module again.
   */
  private async organisationOf(
    tx: TenantTransaction,
    state: WorkflowState,
    step: StepState,
  ): Promise<string | undefined> {
    const organisations = new Set(step.candidates.map((candidate) => candidate.organisationId));
    if (organisations.size > 0) {
      return organisations.size === 1 ? [...organisations][0] : undefined;
    }
    const template = await this.dependencies.templates.load(
      tx,
      state.templateKey,
      state.templateVersion,
    );
    const definition = template.definition.stages
      .flatMap((stage) => ('step' in stage ? [stage.step] : stage.group.steps))
      .find((candidate) => candidate.key === step.key);
    if (definition === undefined) return undefined;
    const context = {
      recordType: state.recordType,
      instanceId: state.id,
      projectId: state.projectId,
      cycle: state.cycle,
      factsPublic: state.factsPublic,
    };
    const { resolver } = this.dependencies;
    const [candidate] = await resolver.resolve(tx, definition, context);
    return (
      candidate?.organisationId ??
      (await resolver.organisationOf?.(tx, definition, context)) ??
      undefined
    );
  }

  private logRefusal(request: StepReassignRequest, reason: string): void {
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
}
