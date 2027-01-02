/**
 * Gas test limits come from the project's own documents, so a person sets them with their source.
 * Until they are set, a gas test fails closed.
 */
import type { HseLimitList, PutHseLimits } from '@pm/contracts';
import type { Permission, Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { may } from '../permits/permit.access.js';
import { permitForbidden } from '../permits/permit.errors.js';
import { effectiveLimits, isAsStrict } from './domain.js';
import type { HseLimitRepository } from './hse-limit.repository.js';

export interface LimitDependencies {
  readonly repository: HseLimitRepository;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export class HseLimitService {
  constructor(private readonly deps: LimitDependencies) {}

  async list(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
  ): Promise<HseLimitList> {
    return { items: await this.deps.repository.list(tx, projectId, principal.orgId) };
  }

  /** The project’s limits bind every company: the host’s safety role sets them. */
  async put(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    input: PutHseLimits,
  ): Promise<HseLimitList> {
    const host = await this.deps.repository.hosts(tx, projectId, principal.orgId);
    if (!host || !wholeProject(principal, projectId, 'ptw:suspend')) throw permitForbidden();
    await this.deps.repository.lock(tx, projectId);
    return this.write(tx, principal, { projectId, ownerOrgId: null, input });
  }

  /** A contractor may only be stricter than the project, and only for its own permits. */
  async putOwn(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    input: PutHseLimits,
  ): Promise<HseLimitList> {
    // Only contractors’ roles hold `ptw:authorise`.
    if (!wholeProject(principal, projectId, 'ptw:authorise')) throw permitForbidden();
    await this.deps.repository.lock(tx, projectId);
    const stored = await this.deps.repository.list(tx, projectId, principal.orgId);
    input.limits.forEach((limit, index) => {
      const project = stored.find((one) => one.key === limit.key && !one.own);
      if (!project || !isAsStrict(limit.key, limit.value, project.value)) {
        throw invalid(
          `limits.${String(index)}.value`,
          project
            ? 'A company’s limit is not looser than the project’s.'
            : 'The project has no limit for this yet.',
        );
      }
    });
    return this.write(tx, principal, { projectId, ownerOrgId: principal.orgId, input });
  }

  private async write(
    tx: TenantTransaction,
    principal: Principal,
    { projectId, ownerOrgId, input }: Written,
  ): Promise<HseLimitList> {
    const { repository, moneyGuard, audit, clock } = this.deps;
    const keys = input.limits.map((limit) => limit.key);
    const repeated = keys.findIndex((key, index) => keys.indexOf(key) !== index);
    if (repeated >= 0)
      throw invalid(`limits.${String(repeated)}.key`, 'This limit is given twice.');
    for (const limit of input.limits) {
      moneyGuard.checkAll({ sourceNote: limit.sourceNote });
      await repository.put(tx, {
        tenantId: principal.tenantId,
        projectId,
        ownerOrgId,
        limitKey: limit.key,
        value: limit.value,
        sourceNote: limit.sourceNote,
        setBy: principal.userId,
        setAt: clock.now(),
      });
    }
    const stored = await repository.list(tx, projectId, principal.orgId);
    const holds = effectiveLimits(
      stored.filter((one) => !one.own),
      stored.filter((one) => one.own),
    );
    const min = holds['gas.oxygen.min'];
    const max = holds['gas.oxygen.max'];
    if (min !== undefined && max !== undefined && min >= max) {
      throw invalid('limits', 'The lowest oxygen level has to be below the highest.');
    }
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: ownerOrgId === null ? 'ptw.limits_set' : 'ptw.company_limits_set',
      recordType: 'project',
      recordId: projectId,
      after: { limits: input.limits.map(({ key, value }) => ({ key, value })) },
    });
    return { items: stored };
  }
}

interface Written {
  readonly projectId: string;
  readonly ownerOrgId: string | null;
  readonly input: PutHseLimits;
}

const invalid = (path: string, message: string): RequestValidationError =>
  new RequestValidationError([{ path, message }]);

/** A right that is limited to some places does not set what holds in all of them. */
const wholeProject = (principal: Principal, projectId: string, permission: Permission): boolean =>
  may(principal, projectId, permission, { ownerOrgId: principal.orgId, locationPath: null });
