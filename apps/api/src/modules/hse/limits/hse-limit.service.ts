/**
 * Gas test limits come from the project's own documents, so a person sets them with their source.
 * Until they are set, a gas test fails closed.
 */
import type { HseLimitKey, HseLimitList, PutHseLimits } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { may } from '../permits/permit.access.js';
import { permitForbidden } from '../permits/permit.errors.js';
import type { HseLimitRepository } from './hse-limit.repository.js';

export interface LimitDependencies {
  readonly repository: HseLimitRepository;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export class HseLimitService {
  constructor(private readonly deps: LimitDependencies) {}

  async list(tx: TenantTransaction, projectId: string): Promise<HseLimitList> {
    return { items: await this.deps.repository.list(tx, projectId) };
  }

  async put(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    input: PutHseLimits,
  ): Promise<HseLimitList> {
    const { repository, moneyGuard, audit, clock } = this.deps;
    // They bind every company's permits, so only the main contractor's authoriser for the whole
    // project sets them: a person limited to some places does not loosen them for all.
    const wholeProject = may(principal, projectId, 'ptw:authorise', {
      ownerOrgId: principal.orgId,
      locationPath: null,
    });
    if (!wholeProject || principal.partyTypeId !== 'main_contractor') throw permitForbidden();
    const keys = input.limits.map((limit) => limit.key);
    const repeated = keys.findIndex((key, index) => keys.indexOf(key) !== index);
    if (repeated >= 0) {
      throw new RequestValidationError([
        { path: `limits.${String(repeated)}.key`, message: 'This limit is given twice.' },
      ]);
    }
    for (const limit of input.limits) {
      moneyGuard.checkAll({ sourceNote: limit.sourceNote });
      await repository.put(tx, {
        tenantId: principal.tenantId,
        projectId,
        limitKey: limit.key,
        value: limit.value,
        sourceNote: limit.sourceNote,
        setBy: principal.userId,
        setAt: clock.now(),
      });
    }
    const stored = await repository.list(tx, projectId);
    const of = (key: HseLimitKey) => stored.find((limit) => limit.key === key)?.value;
    const min = of('gas.oxygen.min');
    const max = of('gas.oxygen.max');
    if (min !== undefined && max !== undefined && min >= max) {
      throw new RequestValidationError([
        { path: 'limits', message: 'The lowest oxygen level has to be below the highest.' },
      ]);
    }
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'ptw.limits_set',
      recordType: 'project',
      recordId: projectId,
      after: { limits: input.limits.map(({ key, value }) => ({ key, value })) },
    });
    return { items: stored };
  }
}
