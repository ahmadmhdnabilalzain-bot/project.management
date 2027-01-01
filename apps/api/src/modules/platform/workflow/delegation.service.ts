import {
  PROBLEM_CODES,
  type WorkflowDelegationCreateBody,
  type WorkflowDelegations,
} from '@pm/contracts';
import { decide, type Principal } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { forbidden, notFound } from '../../../platform/authz/authz-errors.js';
import { dubaiDateOf } from '../../../platform/calendar/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { Clock } from '../../../platform/events/clock.js';
import { actingForOf, delegatesOf } from './domain/delegation.js';
import { flattenSteps } from './domain/definition.js';
import { barredFrom } from './domain/rules.js';
import type { StepState, WorkflowState } from './domain/state.js';
import type {
  DelegationRepository,
  DelegationRow,
  OpenStepItem,
} from './persistence/delegation-repository.js';
import type { TemplateRepository } from './persistence/template-repository.js';
import type { WorkItemGateway } from './persistence/work-item-gateway.js';
import type { ActorContext } from './ports.js';
import type { WorkflowEngineService } from './workflow-engine.service.js';

const HTTP_UNPROCESSABLE = 422;

export interface DelegationDependencies {
  readonly engine: Pick<WorkflowEngineService, 'get'>;
  readonly delegations: DelegationRepository;
  readonly templates: TemplateRepository;
  readonly workItems: WorkItemGateway;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly logger: Pick<PinoLogger, 'info'>;
  readonly clock: Clock;
}

export interface DelegationRequest {
  readonly principal: Principal;
  readonly actor: ActorContext;
  readonly projectId: string;
}

/**
 * Hands a person's steps to a colleague of the same company, and takes them back (ADR-0014 D2).
 * Only one's own. What the delegate may do is judged when they act, with their own permissions, so
 * granting gives nothing they could not be given; the work items only show them what waits.
 */
export class DelegationService {
  constructor(private readonly dependencies: DelegationDependencies) {}

  /** Also asked before a stored answer is replayed, so a key outlives no role. */
  assertMayDelegate({ principal, projectId }: DelegationRequest): void {
    const resource = { tenantId: principal.tenantId, projectId, confidential: false };
    const decision = decide({ principal, permission: 'approval_step:delegate', resource });
    if (decision.effect !== 'allow') {
      this.dependencies.logger.info(
        { principalId: principal.userId, permission: 'approval_step:delegate', projectId },
        'Delegation refused',
      );
      throw forbidden();
    }
  }

  async list(tx: TenantTransaction, request: DelegationRequest): Promise<WorkflowDelegations> {
    this.assertMayDelegate(request);
    const { actor, projectId } = request;
    const { delegations, clock } = this.dependencies;
    const colleagues = await delegations.colleaguesOf(
      tx,
      projectId,
      actor.organisationId,
      actor.userId,
    );
    const running = await delegations.runningOf(
      tx,
      projectId,
      actor.userId,
      dubaiDateOf(clock.now()),
    );
    const given = running.filter((row) => row.delegatorUserId === actor.userId);
    const received = running.filter((row) => row.delegatorUserId !== actor.userId);
    const view =
      (other: 'delegateUserId' | 'delegatorUserId') => (row: (typeof running)[number]) => ({
        id: row.id,
        otherUserId: row[other],
        otherName: row.otherName,
        startsOn: row.startsOn,
        endsOn: row.endsOn,
      });
    return {
      colleagues: [...colleagues],
      given: given.map(view('delegateUserId')),
      received: received.map(view('delegatorUserId')),
    };
  }

  async create(
    tx: TenantTransaction,
    request: DelegationRequest,
    body: WorkflowDelegationCreateBody,
  ): Promise<DelegationRow> {
    this.assertMayDelegate(request);
    const { principal, actor, projectId } = request;
    const { delegations, audit, clock } = this.dependencies;
    await this.assertColleague(tx, request, body.delegateUserId);
    const today = dubaiDateOf(clock.now());
    if (body.endsOn < today) {
      throw refused(PROBLEM_CODES.delegationNotEligible, 'The delegation ends before today.');
    }
    const row = await delegations.insert(tx, {
      tenantId: principal.tenantId,
      ownerOrgId: actor.organisationId,
      delegatorUserId: actor.userId,
      delegateUserId: body.delegateUserId,
      startsOn: body.startsOn,
      endsOn: body.endsOn,
      templateKey: body.templateKey ?? null,
      projectId,
    });
    await audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action: 'workflow.delegated',
      recordType: 'project',
      recordId: projectId,
      after: {
        delegationId: row.id,
        delegateUserId: row.delegateUserId,
        startsOn: row.startsOn,
        endsOn: row.endsOn,
        templateKey: row.templateKey,
      },
    });
    if (row.startsOn <= today) {
      await this.handOutWaiting(tx, actor, row);
    }
    return row;
  }

  async revoke(tx: TenantTransaction, request: DelegationRequest, id: string): Promise<void> {
    this.assertMayDelegate(request);
    const { actor, projectId } = request;
    const { delegations, audit, clock } = this.dependencies;
    const row = await delegations.revoke(tx, projectId, id, actor.userId, clock.now());
    if (row === null) {
      throw notFound();
    }
    await audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action: 'workflow.delegation_revoked',
      recordType: 'project',
      recordId: projectId,
      after: { delegationId: row.id, delegateUserId: row.delegateUserId },
    });
    await this.takeBack(tx, actor, row.delegateUserId);
  }

  private async assertColleague(
    tx: TenantTransaction,
    { actor, projectId }: DelegationRequest,
    delegateUserId: string,
  ): Promise<void> {
    const companies = await this.dependencies.delegations.memberOrganisation(
      tx,
      projectId,
      delegateUserId,
    );
    if (companies.length === 0) {
      throw refused(PROBLEM_CODES.referenceInvalid, 'The delegate was not found.');
    }
    if (delegateUserId === actor.userId || !companies.includes(actor.organisationId)) {
      throw refused(
        PROBLEM_CODES.delegationNotEligible,
        'You can delegate to a colleague of your own company only.',
      );
    }
  }

  /** The steps that already wait for the delegator appear for the delegate too. */
  private async handOutWaiting(
    tx: TenantTransaction,
    actor: ActorContext,
    row: DelegationRow,
  ): Promise<void> {
    const { delegations, workItems } = this.dependencies;
    const items = await delegations.openItemsOf(tx, actor.userId);
    for (const userId of await this.standIns(tx, actor, row.delegateUserId)) {
      const held = new Set((await delegations.openItemsOf(tx, userId)).map((item) => item.stepId));
      for (const item of items) {
        if (held.has(item.stepId)) continue;
        const { state, step } = await this.stepOf(tx, item);
        if (step === undefined || !(await this.holdsStep(tx, actor, state, step))) continue;
        if (row.templateKey !== null && row.templateKey !== state.templateKey) continue;
        if (!(await this.mayTake(tx, actor, state, step.key, userId))) {
          continue;
        }
        await workItems.open(tx, {
          key: classKey(item),
          instanceId: item.instanceId,
          stepId: item.stepId,
          stepKey: item.stepKey,
          recordType: item.recordType,
          recordId: item.recordId,
          ownerOrganisationId: actor.organisationId,
          ownerUserId: userId,
          dueAt: item.dueAt,
        });
      }
    }
  }

  /**
   * Whether the delegator holds the step, in their own right or for somebody who delegated to
   * them. Another work item, such as a question to answer, is not handed on.
   */
  private async holdsStep(
    tx: TenantTransaction,
    actor: ActorContext,
    state: WorkflowState,
    step: StepState,
  ): Promise<boolean> {
    const candidateIds = step.candidates.map((candidate) => candidate.userId);
    if (candidateIds.includes(actor.userId)) return true;
    const today = dubaiDateOf(this.dependencies.clock.now());
    const links = await this.dependencies.delegations.inForce(
      tx,
      actor.organisationId,
      today,
      state.templateKey,
    );
    const isBarred = barredFrom(state, await this.entryOf(tx, state, step.key));
    return actingForOf(links, candidateIds, actor.userId, isBarred) !== null;
  }

  /** Whether a chain to this person passes nobody who is barred, and they are not barred. */
  private async mayTake(
    tx: TenantTransaction,
    actor: ActorContext,
    state: WorkflowState,
    stepKey: string,
    userId: string,
  ): Promise<boolean> {
    const today = dubaiDateOf(this.dependencies.clock.now());
    const links = await this.dependencies.delegations.inForce(
      tx,
      actor.organisationId,
      today,
      state.templateKey,
    );
    const isBarred = barredFrom(state, await this.entryOf(tx, state, stepKey));
    return delegatesOf(links, actor.userId, isBarred).includes(userId);
  }

  /** The delegate, and whoever the delegate has in turn delegated to (R-36). */
  private async standIns(
    tx: TenantTransaction,
    actor: ActorContext,
    delegateUserId: string,
  ): Promise<readonly string[]> {
    const { delegations, clock } = this.dependencies;
    const today = dubaiDateOf(clock.now());
    const links = await delegations.inForce(tx, actor.organisationId, today, null);
    const onward = delegatesOf(links, delegateUserId).filter((id) => id !== actor.userId);
    return [delegateUserId, ...onward];
  }

  /** Closes the items the former delegate holds only because of a delegation that has ended. */
  private async takeBack(
    tx: TenantTransaction,
    actor: ActorContext,
    delegateUserId: string,
  ): Promise<void> {
    const { delegations, workItems, clock } = this.dependencies;
    const today = dubaiDateOf(clock.now());
    for (const userId of await this.standIns(tx, actor, delegateUserId)) {
      for (const item of await delegations.openItemsOf(tx, userId)) {
        const { state, step } = await this.stepOf(tx, item);
        if (step === undefined) continue;
        const candidateIds = step.candidates.map((candidate) => candidate.userId);
        if (candidateIds.includes(userId)) continue;
        const links = await delegations.inForce(tx, actor.organisationId, today, state.templateKey);
        const isBarred = barredFrom(state, await this.entryOf(tx, state, step.key));
        if (!isBarred(userId) && actingForOf(links, candidateIds, userId, isBarred) !== null) {
          continue;
        }
        // A submitter's own item, such as a question to answer, stays.
        if (state.submitterId === userId) continue;
        await workItems.close(tx, item.stepId, 'cancelled', userId);
      }
    }
  }

  /** The step in its definition, which holds who maker-checker keeps off it. */
  private async entryOf(tx: TenantTransaction, state: WorkflowState, stepKey: string) {
    const template = await this.dependencies.templates.load(
      tx,
      state.templateKey,
      state.templateVersion,
    );
    const entry = flattenSteps(template.definition).find((found) => found.step.key === stepKey);
    if (entry === undefined) {
      throw new Error(`Template ${state.templateKey} has no step ${stepKey}.`);
    }
    return entry;
  }

  private async stepOf(tx: TenantTransaction, item: OpenStepItem) {
    const { state } = await this.dependencies.engine.get(tx, item.instanceId);
    return { state, step: state.steps.find((candidate) => candidate.id === item.stepId) };
  }
}

const classKey = (item: OpenStepItem) => ({
  recordClass: item.instanceClass,
  contractId: item.contractId,
});

const refused = (
  code: ConstructorParameters<typeof DomainError>[0],
  message: string,
): DomainError => new DomainError(code, HTTP_UNPROCESSABLE, message);
