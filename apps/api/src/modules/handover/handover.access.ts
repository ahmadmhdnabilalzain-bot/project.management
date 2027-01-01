/**
 * Who may do what in handover. The permission comes from the person's roles; whose record it is,
 * and the company's place on the project, are the service's.
 */
import {
  decide,
  type DecideOptions,
  type DimensionlessType,
  type Permission,
  type Principal,
} from '@pm/policy';
import { readProjectStage } from '../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../platform/authz/stage-check.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { handoverForbidden } from './handover.errors.js';

export interface HandoverCaller {
  readonly principal: Principal;
  readonly projectId: string;
  readonly participantId: string;
}

/** What a decision is about. A write carries the discipline of the item; a view has none. */
export interface HandoverRecord {
  /** The company that provides it; the caller's own when not named. */
  readonly ownerOrgId?: string;
  readonly disciplineCode?: string | null | undefined;
}

/**
 * Every party reads the whole package, so a discipline or place limit does not narrow these two
 * reads (`TYPES_WITHOUT_DIMENSIONS`). It narrows every write.
 */
const WHOLE_PROJECT_VIEWS: Partial<Record<Permission, DimensionlessType>> = {
  'closeout:view': 'closeout_item',
  'toc:view': 'toc',
};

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

  /** Whether the roles give `permission` on the record. */
  may(caller: HandoverCaller, permission: Permission, record: HandoverRecord = {}): boolean {
    const { principal, projectId } = caller;
    const { ownerOrgId = principal.orgId, disciplineCode } = record;
    const resourceType = WHOLE_PROJECT_VIEWS[permission];
    const resource = {
      tenantId: principal.tenantId,
      projectId,
      ownerOrgId,
      ...(resourceType === undefined
        ? { ...(disciplineCode == null ? {} : { discipline: disciplineCode }) }
        : { resourceType, dimensions: 'none' as const }),
    };
    return decide({ principal, permission, resource, options: this.policy }).effect === 'allow';
  }

  /** `403` unless the roles give `permission` and the project's stage lets it be used. */
  async require(
    tx: TenantTransaction,
    caller: HandoverCaller,
    permission: Permission,
    record?: HandoverRecord,
  ): Promise<void> {
    const allowed = this.may(caller, permission, record);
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
