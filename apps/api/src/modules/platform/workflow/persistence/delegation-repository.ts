import { and, eq, isNull, sql } from 'drizzle-orm';
import type { CivilDate } from '../../../../platform/calendar/index.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { DelegationLink } from '../domain/delegation.js';
import { workflowDelegation } from './schema/delegation-table.js';

export type DelegationRow = typeof workflowDelegation.$inferSelect;
export type NewDelegation = Omit<DelegationRow, 'id' | 'createdAt' | 'revokedAt'>;

/** An open work item of one person, as far as a copy of it needs. */
export interface OpenStepItem {
  readonly instanceClass: 'wsh' | 'grt' | 'con';
  readonly instanceId: string;
  readonly stepId: string;
  readonly stepKey: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly contractId: string | null;
  readonly dueAt: Date | null;
}

/** Delegations, and what granting or ending one reads of the work already handed out. */
export class DelegationRepository {
  /**
   * The delegations of a company that cover a workflow of the bound project on a day. Read through
   * a definer function: the transaction may belong to another company, such as the one that submits.
   */
  async inForce(
    tx: TenantTransaction,
    organisationId: string,
    on: CivilDate,
    /** Null asks for the delegations of every workflow. */
    templateKey: string | null,
  ): Promise<readonly DelegationLink[]> {
    const result = await tx.execute<{ from: string; to: string; templateKey: string | null }>(sql`
      select delegator_user_id as "from", delegate_user_id as "to", template_key as "templateKey"
        from workflow_delegations_in_force(${organisationId}::uuid, ${on}::date)
    `);
    return result.rows
      .filter(
        (row) =>
          templateKey === null || row.templateKey === null || row.templateKey === templateKey,
      )
      .map(({ from, to }) => ({ from, to }));
  }

  /** Whether the user is a member of the project, and for which company. */
  async memberOrganisation(
    tx: TenantTransaction,
    projectId: string,
    userId: string,
  ): Promise<readonly string[]> {
    const result = await tx.execute<{ organisationId: string }>(sql`
      select p.organisation_id as "organisationId"
        from project_members m
        join participants p on p.tenant_id = m.tenant_id and p.id = m.participant_id
        join users u on u.tenant_id = m.tenant_id and u.id = m.user_id
       where m.project_id = ${projectId} and m.user_id = ${userId}
         and m.deleted_at is null and u.deleted_at is null
         and p.status = 'active' and p.access_mode = 'user' and p.deleted_at is null
    `);
    return result.rows.map((row) => row.organisationId);
  }

  async insert(tx: TenantTransaction, values: NewDelegation): Promise<DelegationRow> {
    const [row] = await tx.insert(workflowDelegation).values(values).returning();
    if (row === undefined) {
      throw new Error('The delegation was not stored.');
    }
    return row;
  }

  /** Ends the delegator's own delegation, or null when there is none of theirs still running. */
  async revoke(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    delegatorUserId: string,
    at: Date,
  ): Promise<DelegationRow | null> {
    const [row] = await tx
      .update(workflowDelegation)
      .set({ revokedAt: at })
      .where(
        and(
          eq(workflowDelegation.id, id),
          eq(workflowDelegation.projectId, projectId),
          eq(workflowDelegation.delegatorUserId, delegatorUserId),
          isNull(workflowDelegation.revokedAt),
        ),
      )
      .returning();
    return row ?? null;
  }

  /** The open items of one person on the bound project. RLS gives the caller's company only. */
  async openItemsOf(tx: TenantTransaction, userId: string): Promise<readonly OpenStepItem[]> {
    const result = await tx.execute(sql`
      select instance_class, instance_id, step_id, step_key, record_type, record_id,
             null::uuid as contract_id, due_at
        from work_item where owner_user_id = ${userId} and status = 'open'
      union all
      select instance_class, instance_id, step_id, step_key, record_type, record_id,
             contract_id, due_at
        from con_work_item where owner_user_id = ${userId} and status = 'open'
      order by step_id
    `);
    return result.rows.map((row) => ({
      instanceClass: row['instance_class'] as OpenStepItem['instanceClass'],
      instanceId: row['instance_id'] as string,
      stepId: row['step_id'] as string,
      stepKey: row['step_key'] as string,
      recordType: row['record_type'] as string,
      recordId: row['record_id'] as string,
      contractId: row['contract_id'] as string | null,
      dueAt: row['due_at'] === null ? null : new Date(row['due_at'] as string),
    }));
  }
}
