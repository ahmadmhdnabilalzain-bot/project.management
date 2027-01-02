/**
 * Authorisation of terms, notices and events. Permissions come from the person's roles; whether the
 * company is a party of the contract, and on its money side, is read from the register.
 */
import { decide, type DecideOptions, type Permission, type Principal } from '@pm/policy';
import { readProjectStage } from '../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../platform/authz/stage-check.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { contractParties } from '../contracts/index.js';
import { MONEY_SIDE_ROLES } from '../contracts/contract-values.js';
import { termsForbidden, termsNotFound } from './commercial-terms.errors.js';

export interface TermsCaller {
  readonly principal: Principal;
  readonly projectId: string;
  readonly participantId: string;
}

export interface TermsDecisionLogger {
  info(fields: object, message: string): void;
  debug(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export interface Standing {
  /** Every company on the contract. */
  readonly participantIds: ReadonlySet<string>;
  readonly moneySide: boolean;
}

export class TermsDecisions {
  constructor(
    private readonly policy: DecideOptions,
    private readonly logger: TermsDecisionLogger,
  ) {}

  may(caller: TermsCaller, permission: Permission): boolean {
    const { principal, projectId } = caller;
    const resource = { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
    return decide({ principal, permission, resource, options: this.policy }).effect === 'allow';
  }

  /** `403` unless the roles give `permission` and the project's stage lets it be used. */
  async require(tx: TenantTransaction, caller: TermsCaller, permission: Permission): Promise<void> {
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
      throw termsForbidden();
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

  standing(tx: TenantTransaction, caller: TermsCaller, contractId: string): Promise<Standing> {
    return contractStanding(tx, caller, contractId);
  }
}

/** The caller's company on the contract; `404` when it is no party, or there is no contract. */
export async function contractStanding(
  tx: TenantTransaction,
  caller: TermsCaller,
  contractId: string,
): Promise<Standing> {
  const parties = await contractParties(tx, contractId);
  const mine = parties.filter((party) => party.participantId === caller.participantId);
  if (mine.length === 0) throw termsNotFound();
  return {
    participantIds: new Set(parties.map((party) => party.participantId)),
    moneySide: mine.some((party) => (MONEY_SIDE_ROLES as readonly string[]).includes(party.role)),
  };
}
