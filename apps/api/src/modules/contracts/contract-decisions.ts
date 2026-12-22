/**
 * The register's own authorisation: its routes are decided in the service, because whether a caller
 * gets 404 or 403 depends on the contract. Every decision writes the guard's "Authorization decision"
 * line, with identifiers and the reason only: never an amount, nor whether one exists.
 */
import { decide, type DecideOptions, type Permission } from '@pm/policy';
import type { ContractCaller } from './contract-caller.js';
import { contractForbidden, type ContractError } from './contract-errors.js';

export interface DecisionLogger {
  info(fields: object, message: string): void;
  debug(fields: object, message: string): void;
}

export class ContractDecisions {
  constructor(
    private readonly policy: DecideOptions,
    private readonly logger: DecisionLogger,
  ) {}

  /** Whether the caller's roles give `permission`. Logs nothing: the refusing side does. */
  may({ principal, projectId }: ContractCaller, permission: Permission): boolean {
    const resource = { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
    const options = this.policy;
    return decide({ principal, permission, resource, options }).effect === 'allow';
  }

  /** `403` unless the caller's roles give `permission`. */
  require(caller: ContractCaller, permission: Permission, contractId?: string): void {
    const allowed = this.may(caller, permission);
    if (!allowed) throw this.refuse(caller, permission, 'NOT_PERMITTED', contractId);
    this.logger.debug(line(caller, permission, contractId, 'allow', 'PERMITTED'), MESSAGE);
  }

  /** Logs a refusal and returns the error to throw: `403` unless another is given. */
  refuse(
    caller: ContractCaller,
    permission: Permission,
    reason: string,
    contractId?: string,
    error: ContractError = contractForbidden(),
  ): ContractError {
    this.logger.info(line(caller, permission, contractId, 'deny', reason), MESSAGE);
    return error;
  }
}

const MESSAGE = 'Authorization decision';

const line = (
  { principal }: ContractCaller,
  permission: Permission,
  contractId: string | undefined,
  effect: 'allow' | 'deny',
  reason: string,
) => ({
  principalId: principal.userId,
  permission,
  resourceType: 'contract',
  resourceId: contractId,
  effect,
  reason,
});
