/**
 * Authorisation of subcontracts and back-charges. Permissions come from the person's roles; that the
 * record is their company's own is row security's and the service's employer check.
 */
import { decide, type DecideOptions, type Permission, type Principal } from '@pm/policy';
import { readProjectStage } from '../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../platform/authz/stage-check.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { subcontractForbidden } from './subcontracts.errors.js';

export interface SubcontractCaller {
  readonly principal: Principal;
  readonly projectId: string;
  readonly participantId: string;
}

export interface SubcontractDecisionLogger {
  info(fields: object, message: string): void;
  debug(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export class SubcontractDecisions {
  constructor(
    private readonly policy: DecideOptions,
    private readonly logger: SubcontractDecisionLogger,
  ) {}

  may(caller: SubcontractCaller, permission: Permission): boolean {
    const { principal, projectId } = caller;
    const resource = { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
    return decide({ principal, permission, resource, options: this.policy }).effect === 'allow';
  }

  /** `403` unless the roles give `permission` and the project's stage lets it be used. */
  async require(
    tx: TenantTransaction,
    caller: SubcontractCaller,
    permission: Permission,
  ): Promise<void> {
    const resourceType = permission.slice(0, permission.indexOf(':'));
    const allowed = this.may(caller, permission);
    const line = {
      principalId: caller.principal.userId,
      permission,
      resourceType,
      effect: allowed ? 'allow' : 'deny',
    };
    if (!allowed) {
      this.logger.info(line, 'Authorization decision');
      throw subcontractForbidden();
    }
    this.logger.debug(line, 'Authorization decision');
    await assertStageAllows({
      principalId: caller.principal.userId,
      permission,
      resource: { projectId: caller.projectId, resourceType },
      readStage: (projectId) =>
        readProjectStage(tx, { tenantId: caller.principal.tenantId, projectId }),
      logger: this.logger,
    });
  }
}
