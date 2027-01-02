import { decide, type DecideOptions, type Permission, stageAllows } from '@pm/policy';
import { StageGateClosedError } from '../../platform/authz/stage-gate-closed.error.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { tenderForbidden, tenderNotFound } from './tendering.errors.js';
import { KIND_RULES } from './tendering.kind-rules.js';
import type { TenderCaller, TenderKind } from './tendering.model.js';
import type { StageLock, TenderRepository } from './tendering.repository.js';

export interface TenderAccessLogger {
  info(fields: object, message: string): void;
  debug(fields: object, message: string): void;
}

/**
 * The module's own authorisation. It is decided in the service because a tender the caller is not
 * on must answer `404` whatever the caller's permissions say: read the tender first, decide after.
 */
export class TenderAccess {
  constructor(
    private readonly policy: DecideOptions,
    private readonly repository: TenderRepository,
    private readonly logger: TenderAccessLogger,
  ) {}

  /** `403` unless the caller's roles give `permission`. */
  require(caller: TenderCaller, permission: Permission, tenderId?: string): void {
    const { principal, projectId } = caller;
    const decision = decide({
      principal,
      permission,
      resource: {
        tenantId: principal.tenantId,
        projectId,
        ownerOrgId: principal.orgId,
        resourceType: 'tender',
        dimensions: 'none',
      },
      options: this.policy,
    });
    const allowed = decision.effect === 'allow';
    const line = {
      principalId: principal.userId,
      permission,
      resourceType: 'tender',
      resourceId: tenderId,
      effect: decision.effect,
      reason: decision.reason,
    };
    if (allowed) this.logger.debug(line, 'Authorization decision');
    else {
      this.logger.info(line, 'Authorization decision');
      throw tenderForbidden();
    }
  }

  /** `422 STAGE_GATE_CLOSED` while the project's stage keeps writes to this kind closed. */
  async requireStage(
    tx: TenantTransaction,
    { projectId }: TenderCaller,
    permission: Permission,
    kind: TenderKind,
    lock: StageLock = 'share',
  ): Promise<void> {
    const state = await this.repository.stage(tx, projectId, lock);
    if (state === null) throw tenderNotFound();
    const { stages } = KIND_RULES[kind];
    if (
      !stageAllows(permission, state.stage, state.earlyWorks) ||
      (stages !== null && !stages.includes(state.stage))
    ) {
      throw new StageGateClosedError(permission.slice(0, permission.indexOf(':')), state.stage);
    }
  }
}
