/**
 * Who may do what in handover. The permission comes from the person's roles; whose record it is,
 * and the company's place on the project, are the service's.
 */
import { decide, type DecideOptions, type Permission, type Principal } from '@pm/policy';
import { readProjectStage } from '../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../platform/authz/stage-check.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { handoverForbidden } from './handover.errors.js';

export interface HandoverCaller {
  readonly principal: Principal;
  readonly projectId: string;
  readonly participantId: string;
}

export interface HandoverDecisionLogger {
  info(fields: object, message: string): void;
  debug(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export class HandoverAccess {
  constructor(
    private readonly policy: DecideOptions,
    private readonly logger: HandoverDecisionLogger,
  ) {}

  /** Whether the roles give `permission`, on a record of `ownerOrgId` (their own unless named). */
  may(
    caller: HandoverCaller,
    permission: Permission,
    ownerOrgId = caller.principal.orgId,
  ): boolean {
    const { principal, projectId } = caller;
    const resource = { tenantId: principal.tenantId, projectId, ownerOrgId };
    return decide({ principal, permission, resource, options: this.policy }).effect === 'allow';
  }

  /** `403` unless the roles give `permission` and the project's stage lets it be used. */
  async require(
    tx: TenantTransaction,
    caller: HandoverCaller,
    permission: Permission,
    ownerOrgId?: string,
  ): Promise<void> {
    const allowed = this.may(caller, permission, ownerOrgId);
    const resourceType = permission.split(':')[0] ?? permission;
    const line = {
      principalId: caller.principal.userId,
      permission,
      resourceType,
      effect: allowed ? 'allow' : 'deny',
    };
    if (!allowed) {
      this.logger.info(line, 'Authorization decision');
      throw handoverForbidden();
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
