/**
 * Who may do what with a bill. The permission comes from the person's roles; which bills exist for
 * their company is row security's.
 */
import { decide, type DecideOptions, type Permission, type Principal } from '@pm/policy';
import { readProjectStage } from '../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../platform/authz/stage-check.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { boqForbidden } from './boq.errors.js';
import { BOQ_RECORD_TYPE } from './persistence/schema.js';

export interface BoqCaller {
  readonly principal: Principal;
  readonly projectId: string;
  readonly participantId: string;
}

export interface BoqDecisionLogger {
  info(fields: object, message: string): void;
  debug(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export class BoqAccess {
  constructor(
    private readonly policy: DecideOptions,
    private readonly logger: BoqDecisionLogger,
  ) {}

  /** Whether the roles give `permission` on a bill of the caller's own company. */
  may(caller: BoqCaller, permission: Permission): boolean {
    const { principal, projectId } = caller;
    const resource = { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
    return decide({ principal, permission, resource, options: this.policy }).effect === 'allow';
  }

  /** `403` unless the roles give `permission` and the project's stage lets it be used. */
  async require(tx: TenantTransaction, caller: BoqCaller, permission: Permission): Promise<void> {
    const allowed = this.may(caller, permission);
    const line = {
      principalId: caller.principal.userId,
      permission,
      resourceType: BOQ_RECORD_TYPE,
      effect: allowed ? 'allow' : 'deny',
    };
    if (!allowed) {
      this.logger.info(line, 'Authorization decision');
      throw boqForbidden();
    }
    this.logger.debug(line, 'Authorization decision');
    await assertStageAllows({
      principalId: caller.principal.userId,
      permission,
      resource: { projectId: caller.projectId, resourceType: 'boq' },
      readStage: (projectId) =>
        readProjectStage(tx, { tenantId: caller.principal.tenantId, projectId }),
      logger: this.logger,
    });
  }
}
