import type { RoutingRuleChange, RoutingRules } from '@pm/contracts';
import type { AuditWriter } from '../../../../platform/audit/audit-writer.js';
import type { Database } from '../../../../platform/database/database.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { badReference } from '../submittal.errors.js';
import * as repository from './routing-rule.repository.js';

export interface RoutingCaller {
  readonly caller: {
    readonly tenantId: string;
    readonly userId: string;
    readonly orgId: string;
  };
  readonly projectId: string;
}

export class RoutingRuleService {
  constructor(
    private readonly database: Database,
    private readonly audit: Pick<AuditWriter, 'record'>,
  ) {}

  list(target: RoutingCaller): Promise<RoutingRules> {
    return this.scoped(target, async (tx) => ({
      data: await repository.listRules(tx, target.projectId),
    }));
  }

  save(target: RoutingCaller, change: RoutingRuleChange): Promise<RoutingRules> {
    const { caller, projectId } = target;
    const { disciplineCode, consultantOrganisationId } = change;
    return this.scoped(target, async (tx) => {
      const before = (await repository.listRules(tx, projectId)).find(
        (rule) => rule.disciplineCode === disciplineCode,
      );
      const scope = { ...caller, projectId };
      if (consultantOrganisationId === null) {
        await repository.removeRule(tx, scope, disciplineCode);
      } else {
        const appointment = await repository.consultantAppointment(
          tx,
          projectId,
          consultantOrganisationId,
        );
        if (appointment === null) throw badReference('consultant');
        await repository.setRule(tx, scope, disciplineCode, appointment);
      }
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: caller.userId,
        action: 'review_routing_rule.saved',
        recordType: 'project',
        recordId: projectId,
        before,
        after: change,
      });
      return { data: await repository.listRules(tx, projectId) };
    });
  }

  private scoped<T>(
    { caller, projectId }: RoutingCaller,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const { tenantId, orgId: partyOrgId } = caller;
    return this.database.withScope({ tenantId, projectId, partyOrgId }, work);
  }
}
