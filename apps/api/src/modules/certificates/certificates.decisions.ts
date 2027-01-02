/**
 * Authorisation of payment certificates. Permissions come from the person's roles; that a record is
 * their company's own is row security's.
 */
import { decide, type DecideOptions, type Permission, type Principal } from '@pm/policy';
import { readProjectStage } from '../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../platform/authz/stage-check.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { certificateForbidden } from './certificates.errors.js';

export interface CertificateCaller {
  readonly principal: Principal;
  readonly projectId: string;
  readonly participantId: string;
}

export interface CertificateDecisionLogger {
  info(fields: object, message: string): void;
  debug(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export class CertificateDecisions {
  constructor(
    private readonly policy: DecideOptions,
    private readonly logger: CertificateDecisionLogger,
  ) {}

  may(caller: CertificateCaller, permission: Permission): boolean {
    const { principal, projectId } = caller;
    const resource = { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
    return decide({ principal, permission, resource, options: this.policy }).effect === 'allow';
  }

  /** `403` unless the roles give `permission` and the project's stage lets it be used. */
  async require(
    tx: TenantTransaction,
    caller: CertificateCaller,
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
      throw certificateForbidden();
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
