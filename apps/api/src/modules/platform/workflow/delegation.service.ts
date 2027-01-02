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
import type { DelegationRepository, DelegationRow } from './persistence/delegation-repository.js';
import type { TemplateRepository } from './persistence/template-repository.js';
import type { ActorContext } from './ports.js';
import type { WorkflowRegistry } from './workflow-registry.js';

const HTTP_UNPROCESSABLE = 422;

export interface DelegationDependencies {
  readonly delegations: DelegationRepository;
  readonly registry: Pick<WorkflowRegistry, 'runs'>;
  readonly templates: Pick<TemplateRepository, 'isPublished'>;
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
 * granting gives nothing they could not be given. Nothing is copied: what waits for the delegate is
 * read when asked (`DelegatedWork`), so a start date, an end date or a revocation needs no job.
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
    await this.assertWorkflow(tx, body.templateKey);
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
  }

  /** A mistyped key would be stored and then never apply, with nothing to show for it. */
  private async assertWorkflow(tx: TenantTransaction, templateKey?: string): Promise<void> {
    const { registry, templates } = this.dependencies;
    if (templateKey === undefined || registry.runs(templateKey)) {
      return;
    }
    if (!(await templates.isPublished(tx, templateKey))) {
      throw refused(PROBLEM_CODES.referenceInvalid, 'The workflow was not found.');
    }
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
}

const refused = (
  code: ConstructorParameters<typeof DomainError>[0],
  message: string,
): DomainError => new DomainError(code, HTTP_UNPROCESSABLE, message);
