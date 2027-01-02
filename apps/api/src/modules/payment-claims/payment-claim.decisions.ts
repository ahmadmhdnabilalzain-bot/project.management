/**
 * The tracker's authorisation. Permissions come from the person's roles; which claims exist for
 * their company is row security's, and the place on the contract is the service's.
 */
import { decide, type DecideOptions, type Permission, type Principal } from '@pm/policy';
import { readProjectStage } from '../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../platform/authz/stage-check.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { claimForbidden } from './payment-claim.errors.js';

export interface ClaimCaller {
  readonly principal: Principal;
  readonly projectId: string;
  readonly participantId: string;
}

export interface ClaimDecisionLogger {
  info(fields: object, message: string): void;
  debug(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

/** Whether the roles give `permission` on a claim record of `ownerOrgId`. */
export function claimPermitted(
  principal: Principal,
  projectId: string,
  permission: Permission,
  ownerOrgId: string,
  options: DecideOptions,
): boolean {
  const resource = { tenantId: principal.tenantId, projectId, ownerOrgId };
  return decide({ principal, permission, resource, options }).effect === 'allow';
}

export class ClaimDecisions {
  constructor(
    private readonly policy: DecideOptions,
    private readonly logger: ClaimDecisionLogger,
  ) {}

  /** Whether the roles give `permission`, on a record of `ownerOrgId` (their own unless named). */
  may(caller: ClaimCaller, permission: Permission, ownerOrgId = caller.principal.orgId): boolean {
    const { principal, projectId } = caller;
    return claimPermitted(principal, projectId, permission, ownerOrgId, this.policy);
  }

  /** `403` unless the roles give `permission` and the project's stage lets it be used. */
  async require(
    tx: TenantTransaction,
    caller: ClaimCaller,
    permission: Permission,
    ownerOrgId?: string,
  ): Promise<void> {
    const allowed = this.may(caller, permission, ownerOrgId);
    const line = {
      principalId: caller.principal.userId,
      permission,
      resourceType: 'payment_claim',
      effect: allowed ? 'allow' : 'deny',
    };
    if (!allowed) {
      this.logger.info(line, 'Authorization decision');
      throw claimForbidden();
    }
    this.logger.debug(line, 'Authorization decision');
    await assertStageAllows({
      principalId: caller.principal.userId,
      permission,
      resource: { projectId: caller.projectId, resourceType: 'payment_claim' },
      readStage: (projectId) =>
        readProjectStage(tx, { tenantId: caller.principal.tenantId, projectId }),
      logger: this.logger,
    });
  }
}
