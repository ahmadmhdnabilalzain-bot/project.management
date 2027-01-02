import { Inject, Injectable } from '@nestjs/common';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ActorContext } from '../domain/actor-context.js';
import { CompanyRoleRepository } from '../repositories/company-role.repository.js';

/**
 * Roles leave with the person, in the same transaction, each with its audit entry: a removed
 * person keeps no staff role (RULINGS 29), and an ended membership keeps no role at all.
 */
@Injectable()
export class StaffRoleRemoval {
  constructor(
    @Inject(CompanyRoleRepository) private readonly repository: CompanyRoleRepository,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  async removeAllOf(tx: TenantTransaction, context: ActorContext, userId: string): Promise<void> {
    const removed = await this.repository.deleteStaffRolesOf(tx, userId, context.actorUserId);
    await this.record(tx, context, userId, removed);
  }

  /** Before one membership ends, which the database refuses while it holds a staff role. */
  async removeAllOfMembership(
    tx: TenantTransaction,
    context: ActorContext,
    membershipId: string,
    userId: string,
  ): Promise<void> {
    const removed = await this.repository.deleteRolesOfMembership(
      tx,
      membershipId,
      context.actorUserId,
    );
    await this.record(tx, context, userId, removed);
  }

  private async record(
    tx: TenantTransaction,
    context: ActorContext,
    userId: string,
    removed: readonly { membershipId: string; roleKey: string }[],
  ): Promise<void> {
    for (const { membershipId, roleKey } of removed) {
      await this.audit.record(tx, {
        actorType: context.actorUserId === null ? 'system' : 'user',
        actorId: context.actorUserId,
        action: 'company_role.removed',
        recordType: 'membership',
        recordId: membershipId,
        after: { userId, role: roleKey, reason: 'member_removed' },
      });
    }
  }
}
