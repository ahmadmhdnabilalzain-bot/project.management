/**
 * The register's authorisation. Permissions come from the person's roles; which risks exist for
 * their company is row security's, and only the owning company changes one.
 */
import { decide, type DecideOptions, type Permission, type Principal } from '@pm/policy';
import { readProjectStage } from '../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../platform/authz/stage-check.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { riskForbidden } from './risk.errors.js';

export interface RiskCaller {
  readonly principal: Principal;
  readonly projectId: string;
  readonly participantId: string;
}

export interface RiskDecisionLogger {
  info(fields: object, message: string): void;
  debug(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export class RiskDecisions {
  constructor(
    private readonly policy: DecideOptions,
    private readonly logger: RiskDecisionLogger,
  ) {}

  may(caller: RiskCaller, permission: Permission): boolean {
    const { principal, projectId } = caller;
    const resource = { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
    return decide({ principal, permission, resource, options: this.policy }).effect === 'allow';
  }

  /** `403` unless the roles give `permission` and the project's stage lets it be used. */
  async require(tx: TenantTransaction, caller: RiskCaller, permission: Permission): Promise<void> {
    const allowed = this.may(caller, permission);
    const line = {
      principalId: caller.principal.userId,
      permission,
      resourceType: 'risk',
      effect: allowed ? 'allow' : 'deny',
    };
    if (!allowed) {
      this.logger.info(line, 'Authorization decision');
      throw riskForbidden();
    }
    this.logger.debug(line, 'Authorization decision');
    await assertStageAllows({
      principalId: caller.principal.userId,
      permission,
      resource: { projectId: caller.projectId, resourceType: 'risk' },
      readStage: (projectId) =>
        readProjectStage(tx, { tenantId: caller.principal.tenantId, projectId }),
      logger: this.logger,
    });
  }
}
