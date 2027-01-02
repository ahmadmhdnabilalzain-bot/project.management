/**
 * The module's authorisation. Permissions come from the person's roles; which rows exist for their
 * company is row security's, and the place on the contract is the service's.
 */
import { decide, type DecideOptions, type Permission } from '@pm/policy';
import { readProjectStage } from '../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../platform/authz/stage-check.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ContractCaller } from '../contracts/index.js';
import { variationForbidden } from './variation.errors.js';

export interface VariationDecisionLogger {
  info(fields: object, message: string): void;
  debug(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

/** The decision alone, for who could take a step: nothing is logged, for nobody is refused. */
export function allows(
  policy: DecideOptions,
  { principal, projectId }: Pick<ContractCaller, 'principal' | 'projectId'>,
  permission: Permission,
): boolean {
  const resource = { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
  return decide({ principal, permission, resource, options: policy }).effect === 'allow';
}

export class VariationDecisions {
  constructor(
    readonly policy: DecideOptions,
    private readonly logger: VariationDecisionLogger,
    private readonly recordType: 'variation' | 'eot_claim' = 'variation',
  ) {}

  /** Whether the caller's roles give `permission`. Logs nothing: the refusing side does. */
  may(caller: ContractCaller, permission: Permission): boolean {
    return allows(this.policy, caller, permission);
  }

  /** `403` unless the roles give `permission` and the project's stage lets it be used. */
  async require(tx: TenantTransaction, caller: ContractCaller, permission: Permission) {
    const allowed = this.may(caller, permission);
    const line = {
      principalId: caller.principal.userId,
      permission,
      resourceType: this.recordType,
      effect: allowed ? 'allow' : 'deny',
    };
    if (!allowed) {
      this.logger.info(line, 'Authorization decision');
      throw variationForbidden();
    }
    this.logger.debug(line, 'Authorization decision');
    await assertStageAllows({
      principalId: caller.principal.userId,
      permission,
      resource: { projectId: caller.projectId, resourceType: this.recordType },
      readStage: (projectId) =>
        readProjectStage(tx, { tenantId: caller.principal.tenantId, projectId }),
      logger: this.logger,
    });
  }
}
