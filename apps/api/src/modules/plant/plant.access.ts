/**
 * Who may do what with plant. The permission comes from the person's roles; which company a
 * machine is recorded for is `plant.companies.ts`.
 */
import { decide, type DecideOptions, type Permission, type Principal } from '@pm/policy';
import { readProjectStage } from '../../platform/authz/project-stage-reader.js';
import { assertStageAllows } from '../../platform/authz/stage-check.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { plantForbidden } from './plant.errors.js';

export interface PlantCaller {
  readonly principal: Principal;
  readonly projectId: string;
  readonly participantId: string;
}

export interface PlantDecisionLogger {
  info(fields: object, message: string): void;
  debug(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

/**
 * Either opens the register: who verifies certificates must see the machine they certify, and the
 * catalogue gives some of them only the certificate permission.
 */
const VIEW: readonly Permission[] = ['plant:view', 'plant_certificate:view'];

export class PlantAccess {
  constructor(
    private readonly policy: DecideOptions,
    private readonly logger: PlantDecisionLogger,
  ) {}

  /** A machine has no trade and no area (`TYPES_WITHOUT_DIMENSIONS`). */
  may(caller: PlantCaller, permission: Permission): boolean {
    const { principal, projectId } = caller;
    const resource = {
      tenantId: principal.tenantId,
      projectId,
      ownerOrgId: principal.orgId,
      resourceType: 'plant_asset' as const,
      dimensions: 'none' as const,
    };
    return decide({ principal, permission, resource, options: this.policy }).effect === 'allow';
  }

  maySee(caller: PlantCaller): boolean {
    return VIEW.some((permission) => this.may(caller, permission));
  }

  requireSee(tx: TenantTransaction, caller: PlantCaller): Promise<void> {
    const held = VIEW.find((permission) => this.may(caller, permission));
    return this.require(tx, caller, held ?? 'plant:view');
  }

  /** `403` unless the roles give `permission` and the project's stage lets it be used. */
  async require(tx: TenantTransaction, caller: PlantCaller, permission: Permission): Promise<void> {
    const allowed = this.may(caller, permission);
    const resourceType = permission.split(':')[0] ?? permission;
    const line = {
      principalId: caller.principal.userId,
      permission,
      resourceType,
      effect: allowed ? 'allow' : 'deny',
    };
    if (!allowed) {
      this.logger.info(line, 'Authorization decision');
      throw plantForbidden();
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
